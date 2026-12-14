// Compressed uploads (firmware 0.7+): the frame goes as a raw deflate stream
// and the badge decodes it into the slot. Older firmware never gets one.

import { inflateRawSync } from 'zlib';

import {
  BEGIN_DEFLATE,
  compareUploads,
  crc32,
  deflateFrame,
  encodeBegin,
  FakeTag,
  FRAME_BYTES,
  InkTag,
  MemoryStorage,
  parseInfo,
  SLOT_DEFAULT,
  supportsDeflate,
  type UploadSample,
} from '../src/core';
import { golden, simBadge } from './helpers';

const photo = golden('photo_frame');

describe('deflate', () => {
  test('a dithered photo shrinks about 4x and inflates back exactly (as zlib, like the badge)', () => {
    const z = deflateFrame(photo);
    expect(photo.length / z.length).toBeGreaterThan(3.5);
    expect(new Uint8Array(inflateRawSync(z))).toEqual(photo);
  });

  test('a flat template frame shrinks to almost nothing', () => {
    const z = deflateFrame(new Uint8Array(FRAME_BYTES).fill(0x11));
    expect(z.length).toBeLessThan(2_000);
  });
});

describe('INFO features', () => {
  test('0.7 reports compression; older firmware does not', () => {
    expect(supportsDeflate(parseInfo(new FakeTag({ firmware: [0, 7, 0] }).info()))).toBe(true);
    expect(parseInfo(new FakeTag({ firmware: [0, 7, 0] }).info()).firmware).toBe('0.7.0');
    for (const fw of [[0, 6, 1], [0, 6, 0], [0, 4, 0], [0, 1, 0]] as [number, number, number][])
      expect(supportsDeflate(parseInfo(new FakeTag({ firmware: fw }).info()))).toBe(false);
  });

  test('BEGIN with the deflate flag and the default slot', () => {
    expect([...encodeBegin(FRAME_BYTES, 1, SLOT_DEFAULT, 1 | BEGIN_DEFLATE)]).toEqual([
      0x01, 0x01, 0xc0, 0x30, 0x03, 0x00, 0xff, 0x03,
    ]);
  });
});

describe('compressed upload on the simulated badge', () => {
  test('stores the same frame, with a quarter of the bytes over the air', async () => {
    const { client, tag } = await simBadge({ firmware: [0, 7, 0] });
    const up = await client.upload(photo, { slot: 2, compress: true });
    expect(await up.displayed).toMatchObject({ status: 'displayed' });
    expect(tag.slots[2]).toEqual(photo);
    expect(tag.shown).toEqual(photo);
    expect(up).toMatchObject({ compressed: true, frameBytes: FRAME_BYTES, wireBytes: tag.wireBytes });
    expect(up.wireBytes).toBeLessThan(FRAME_BYTES / 3.5);
    expect((await client.slot(2)).crc32).toBe(crc32(photo));
  });

  test('without a slot it replaces the current picture, like an uncompressed one', async () => {
    const { client, tag } = await simBadge({ firmware: [0, 7, 0] });
    await (await client.upload(photo, { slot: 4 })).displayed;
    const other = photo.slice().reverse();
    await (await client.upload(other, { compress: true })).displayed;
    expect(tag.slots[4]).toEqual(other);
    expect(tag.current).toBe(4);
  });

  test('uncompressed uploads still work on 0.7', async () => {
    const { client, tag } = await simBadge({ firmware: [0, 7, 0] });
    const up = await client.upload(photo, { slot: 0 });
    await up.displayed;
    expect(up).toMatchObject({ compressed: false, wireBytes: FRAME_BYTES, compressMs: 0 });
    expect(tag.slots[0]).toEqual(photo);
  });

  test('a mangled byte fails the stream (CRC), and the retry gets it there', async () => {
    const { client, tag, log } = await simBadge({ firmware: [0, 7, 0] });
    tag.corruptNextUpload = true;
    const up = await client.upload(photo, { slot: 1, compress: true });
    await up.displayed;
    expect(up.attempts).toBe(2);
    expect(up.compressed).toBe(true);
    expect(tag.slots[1]).toEqual(photo);
    expect(log.some((l) => l.includes('CRC mismatch'))).toBe(true);
  });

  test('a stream that stops short is a bad length', async () => {
    const { client, tag } = await simBadge({ firmware: [0, 7, 0] });
    await client.upload(photo, { slot: 0 }).then((u) => u.displayed);
    // Talk to the fake directly: BEGIN compressed, half the stream, END.
    const z = deflateFrame(photo);
    const notes: Uint8Array[] = [];
    await tag.handle(encodeBegin(FRAME_BYTES, 1, 3, 1 | BEGIN_DEFLATE), (d) => notes.push(d));
    tag.data(z.subarray(0, z.length >> 1));
    const end = new Uint8Array(5);
    end[0] = 0x02;
    new DataView(end.buffer).setUint32(1, crc32(photo), true);
    await tag.handle(end, (d) => notes.push(d));
    expect([...notes[notes.length - 1].subarray(0, 2)]).toEqual([0x8f, 2]);
    expect(tag.slots[3]).toBeNull();
  });

  test('compress on older firmware is the caller’s mistake: the CRC catches it', async () => {
    const { client } = await simBadge({ firmware: [0, 6, 1] });
    await expect(client.upload(photo, { slot: 0, compress: true })).rejects.toBeTruthy();
  });
});

describe('the app', () => {
  const renderer = { measure: () => ({ width: 0, height: 0 }), draw: async () => ({ width: 1, height: 1, data: new Uint8Array(4) }) };
  let k = 0;
  const randomBytes = (n: number) => Uint8Array.from({ length: n }, () => k++ & 0xff);

  async function setup() {
    const app = new InkTag({
      storage: new MemoryStorage(),
      renderer: renderer as never,
      randomBytes,
      demoTiming: 'instant',
      autoUpdate: false,
    });
    await app.init();
    const { badge } = await app.addDemoBadge({ hello: false });
    const item = await app.library.add({ kind: 'photo', title: 'Photo', crc32: crc32(photo) } as never, photo);
    return { app, id: badge.id, tag: app.demoTag(badge.id)!, item };
  }

  test('sends compressed by default, uncompressed when turned off, and compares the two', async () => {
    const { app, id, tag, item } = await setup();
    expect(app.compressUploads()).toBe(true);
    await (await app.send(id, { itemId: item.id }, { slot: 0 })).displayed;
    expect(tag.wireBytes).toBeLessThan(FRAME_BYTES / 3.5);

    await app.setCompressUploads(false);
    await (await app.send(id, { itemId: item.id }, { slot: 1 })).displayed;
    expect(tag.wireBytes).toBe(FRAME_BYTES);
    expect(tag.slots[0]).toEqual(photo);
    expect(tag.slots[1]).toEqual(photo);

    const c = app.uploadComparison();
    expect(c.compressed!.count).toBe(1);
    expect(c.uncompressed!.count).toBe(1);
    expect(c.ratio!).toBeGreaterThan(3.5);
    expect(c.speedup).not.toBeNull();
    expect(c.last!.compressed).toBe(false);

    await app.clearUploadLog();
    expect(app.uploadComparison()).toMatchObject({ compressed: null, uncompressed: null, speedup: null });
  });
});

describe('compareUploads', () => {
  const s = (compressed: boolean, uploadSeconds: number, wireBytes: number): UploadSample => ({
    at: 0,
    compressed,
    frameBytes: FRAME_BYTES,
    wireBytes,
    sendSeconds: uploadSeconds - 1,
    uploadSeconds,
    compressMs: compressed ? 200 : 0,
    attempts: 1,
  });

  test('averages each mode and counts compressing time against it', () => {
    const c = compareUploads([s(false, 11, FRAME_BYTES), s(false, 13, FRAME_BYTES), s(true, 3.8, 52272)]);
    expect(c.uncompressed!.uploadSeconds).toBe(12);
    expect(c.speedup).toBeCloseTo(12 / 4, 5);
    expect(c.ratio).toBeCloseTo(4, 5);
  });
});
