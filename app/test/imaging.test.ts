import {
  applyTone,
  colorShares,
  computeFit,
  convert,
  convertCompare,
  QUAD_HEIGHT,
  QUAD_WIDTH,
  convertFitted,
  convertFittedAsync,
  ditherSteps,
  runSteps,
  styleSpec,
  STYLE_NAMES,
  STYLES,
  TEST_STYLE_NAMES,
  crc32,
  dither,
  fitImage,
  frameToRgba,
  FRAME_BYTES,
  packFrame,
  PALETTE,
  PANEL_HEIGHT,
  PANEL_WIDTH,
  PORTRAIT_HEIGHT,
  PORTRAIT_WIDTH,
  SCREEN_PALETTE,
} from '../src/core';
import { golden, goldenMeta, rgbToRgba } from './helpers';

// Full-frame conversions are slow on shared CI runners.
jest.setTimeout(60_000);

const W = PORTRAIT_WIDTH;
const H = PORTRAIT_HEIGHT;

test('the palette matches firmware/tools/inktag.py', () => {
  expect(PALETTE.map((p) => [p.name, p.rgb, p.code])).toEqual(goldenMeta.palette);
});

describe('golden files from the Python pipeline', () => {
  const indices = golden('photo_indices_portrait');
  const frame = golden('photo_frame');

  test('rotate + pack matches byte for byte', () => {
    const ours = packFrame(indices, 'portrait', 'ccw');
    expect(ours.length).toBe(FRAME_BYTES);
    expect(Buffer.from(ours).equals(Buffer.from(frame))).toBe(true);
    expect(crc32(ours)).toBe(goldenMeta.photo.crc32);
  });

  test('preview decodes to the same picture as inktag.preview', () => {
    const preview = frameToRgba(frame, 'portrait', 'ccw');
    const expected = rgbToRgba(golden('photo_preview_rgb'), W, H);
    expect(preview.width).toBe(W);
    expect(Buffer.from(preview.data).equals(Buffer.from(expected.data))).toBe(true);
  });

  test("RGB-metric dithering lands within 2 points of Pillow's color shares", () => {
    const fitted = rgbToRgba(golden('photo_fitted_rgb'), W, H);
    const ours = colorShares(dither(fitted, { metric: 'rgb', serpentine: false }));
    for (const [name, share] of Object.entries(goldenMeta.photo.shares as Record<string, number>)) {
      expect(Math.abs(ours[name as keyof typeof ours] - share)).toBeLessThan(0.02);
    }
  });

  test('the vendor sample frame survives decode and re-pack', () => {
    const dtm1 = golden('vendor_dtm1');
    expect(crc32(dtm1)).toBe(goldenMeta.vendor_dtm1.crc32);
    const codes = new Set<number>();
    dtm1.forEach((b) => codes.add(b >> 4).add(b & 15));
    const known = PALETTE.map((p) => p.code);
    // Re-pack from the decoded colors; only exact if every code is a known color.
    const img = frameToRgba(dtm1, 'landscape');
    const idx = dither(img, { method: 'none', metric: 'rgb' });
    const again = packFrame(idx, 'landscape');
    if ([...codes].every((c) => known.includes(c))) {
      expect(Buffer.from(again).equals(Buffer.from(dtm1))).toBe(true);
    } else {
      expect(again.length).toBe(FRAME_BYTES);
    }
  });
});

describe('rotation', () => {
  // A portrait picture with a single black pixel at its top-left corner.
  const marker = () => {
    const idx = new Uint8Array(W * H).fill(1); // white
    idx[0] = 0; // black
    return idx;
  };
  const scanPixel = (frame: Uint8Array, x: number, y: number) => {
    const b = frame[(y * PANEL_WIDTH + x) >> 1];
    return x & 1 ? b & 15 : b >> 4;
  };

  test("ccw puts the portrait top-left at the scan's bottom-left", () => {
    const f = packFrame(marker(), 'portrait', 'ccw');
    expect(scanPixel(f, 0, PANEL_HEIGHT - 1)).toBe(0);
    expect(scanPixel(f, 0, 0)).toBe(1);
  });

  test("cw puts it at the scan's top-right", () => {
    const f = packFrame(marker(), 'portrait', 'cw');
    expect(scanPixel(f, PANEL_WIDTH - 1, 0)).toBe(0);
  });

  test('frameToRgba undoes either rotation', () => {
    for (const rot of ['ccw', 'cw'] as const) {
      const img = frameToRgba(packFrame(marker(), 'portrait', rot), 'portrait', rot);
      expect([...img.data.slice(0, 3)]).toEqual(PALETTE[0].rgb);
      expect([...img.data.slice(4, 7)]).toEqual(PALETTE[1].rgb);
    }
  });
});

describe('fit', () => {
  test('cover crops a landscape photo to the centre', () => {
    const r = computeFit(900, 600, 528, 792, 'cover');
    expect(r.src.height).toBe(600);
    expect(r.src.width).toBeCloseTo(400);
    expect(r.src.x).toBeCloseTo(250);
    expect(r.dst).toEqual({ x: 0, y: 0, width: 528, height: 792 });
  });

  test('contain pads with white', () => {
    const r = computeFit(900, 600, 528, 792, 'contain');
    expect(r.dst.width).toBe(528);
    expect(r.dst.height).toBe(352);
    expect(r.dst.y).toBe(220);
    const src = { width: 90, height: 60, data: new Uint8Array(90 * 60 * 4) }; // black
    const out = fitImage(src, 528, 792, 'contain');
    expect(out.data[0]).toBe(255); // padding
    const mid = (396 * 528 + 264) * 4;
    expect(out.data[mid]).toBe(0);
  });

  test('a flat color stays flat after resampling', () => {
    const src = { width: 1000, height: 700, data: new Uint8Array(1000 * 700 * 4).fill(77) };
    const out = fitImage(src, 528, 792, 'cover');
    expect(new Set(out.data.filter((_, i) => (i & 3) !== 3))).toEqual(new Set([77]));
  });
});

test('neutral tone is a no-op and saturation 0 gives grey', () => {
  const img = rgbToRgba(golden('photo_fitted_rgb'), W, H);
  expect(applyTone(img, {}).data).toEqual(new Uint8Array(img.data));
  const grey = applyTone(img, { saturation: 0 });
  expect(grey.data[0]).toBe(grey.data[1]);
  expect(grey.data[1]).toBe(grey.data[2]);
});

test('panel colors map to themselves without dithering', () => {
  const data = new Uint8Array(PALETTE.length * 4);
  PALETTE.forEach((p, i) => data.set([...p.rgb, 255], i * 4));
  const idx = dither({ width: PALETTE.length, height: 1, data }, { method: 'none' });
  expect([...idx]).toEqual(PALETTE.map((_, i) => i));
});

test('full pipeline on a photo, with timings', () => {
  const src = rgbToRgba(golden('photo_fitted_rgb'), W, H);
  for (const method of ['floyd-steinberg', 'atkinson'] as const) {
    const r = convertFitted(src, { tone: { saturation: 1.2 }, dither: { method } });
    expect(r.frame.length).toBe(FRAME_BYTES);
    expect(r.crc32).toBe(crc32(r.frame));
    expect(r.preview.width).toBe(W);
    const total = Object.values(r.shares).reduce((a, b) => a + b, 0);
    expect(total).toBeCloseTo(1);
    console.log(`${method}: ${JSON.stringify(r.timings)} ms on Node`);
  }
  const big = { width: 1200, height: 900, data: new Uint8Array(1200 * 900 * 4).fill(200) };
  expect(convert(big, { fit: 'cover' }).frame.length).toBe(FRAME_BYTES);
});

describe('looks', () => {
  const photo = () => {
    const img = { width: W, height: H, data: new Uint8Array(W * H * 4) };
    for (let i = 0; i < W * H; i++) {
      const x = i % W;
      img.data.set([x % 256, (x * 2) % 256, 255 - (x % 256), 255], i * 4);
    }
    return img;
  };

  test("'today' is exactly the default pipeline", () => {
    const a = convertFitted(photo());
    const b = convertFitted(photo(), { look: 'today' });
    expect(b.crc32).toBe(a.crc32);
  });

  test('other looks differ from today and keep the frame size', () => {
    const today = convertFitted(photo(), { look: 'today' });
    for (const look of ['boost', 'fit', 'fit-curve'] as const) {
      const c = convertFitted(photo(), { look });
      expect(c.frame.length).toBe(FRAME_BYTES);
      expect(c.crc32).not.toBe(today.crc32);
    }
  });

  test("'fit' draws a light tone with less of the panel's grey white", () => {
    const img = photo();
    img.data.fill(225); // light, flat
    const today = convertFitted(img, { look: 'today' }).shares.white;
    const fit = convertFitted(img, { look: 'fit' }).shares.white;
    expect(fit).toBeLessThan(today);
  });
});

test('compare screen builds one full frame from a 264 x 396 picture', () => {
  const small = { width: QUAD_WIDTH, height: QUAD_HEIGHT, data: new Uint8Array(QUAD_WIDTH * QUAD_HEIGHT * 4).fill(128) };
  const c = convertCompare(small);
  expect(c.frame.length).toBe(FRAME_BYTES);
  expect(c.preview.width).toBe(W);
  expect(() => convertCompare({ ...small, width: 10 })).toThrow();
});

describe('dither options', () => {
  const ramp = () => {
    const img = { width: 64, height: 64, data: new Uint8Array(64 * 64 * 4) };
    for (let i = 0; i < 64 * 64; i++) img.data.set([100 + (i % 64), 90 + (i % 64), 140, 255], i * 4);
    return img;
  };
  test.each(['jarvis', 'stucki', 'sierra', 'burkes'] as const)('%s runs and uses several colours', (method) => {
    const out = dither(ramp(), { method });
    expect(new Set(out).size).toBeGreaterThan(1);
    expect(out.length).toBe(64 * 64);
  });
  test('whitePenalty uses less white', () => {
    const count = (o: number[]) => o.filter((v) => v === 1).length;
    const base = count(Array.from(dither(ramp(), { method: 'floyd-steinberg' })));
    const pen = count(Array.from(dither(ramp(), { method: 'floyd-steinberg', whitePenalty: 0.01 })));
    expect(pen).toBeLessThan(base);
  });
  test('sharpen 0 leaves the frame alone; more changes it', () => {
    const img = ramp();
    for (let i = 0; i < 64 * 64; i += 3) img.data[i * 4] = 250;
    const a = convertFitted(photoFull(), {}).crc32;
    expect(convertFitted(photoFull(), { sharpen: 0 }).crc32).toBe(a);
    expect(convertFitted(photoFull(), { sharpen: 1 }).crc32).not.toBe(a);
  });
});

function photoFull() {
  const img = { width: W, height: H, data: new Uint8Array(W * H * 4) };
  for (let i = 0; i < W * H; i++) {
    const x = i % W;
    const y = Math.floor(i / W);
    const v = (x + y) % 40 < 20 ? 60 : 200;
    img.data.set([v, 120, 255 - v, 255], i * 4);
  }
  return img;
}

test('the app shows pictures in the screen inks, and the frame is unchanged by that', () => {
  const src = rgbToRgba(golden('photo_fitted_rgb'), W, H);
  const r = convertFitted(src);
  expect(Buffer.from(r.display.data).equals(Buffer.from(frameToRgba(r.frame, 'portrait', undefined, SCREEN_PALETTE).data))).toBe(true);
  // Every display pixel is one of the six screen inks, never a measured panel colour.
  const screen = new Set(SCREEN_PALETTE.map((p) => p.rgb.join(',')));
  for (let i = 0; i < r.display.data.length; i += 4 * 97) expect(screen.has(`${r.display.data[i]},${r.display.data[i + 1]},${r.display.data[i + 2]}`)).toBe(true);
  // Same codes as the measured palette, so the decoded picture means the same thing.
  expect(SCREEN_PALETTE.map((p) => [p.name, p.code])).toEqual(PALETTE.map((p) => [p.name, p.code]));
});

describe('dithering in small steps (keeps the screen smooth while inking)', () => {
  test.each([
    ['floyd-steinberg', {}],
    ['jarvis, Oklab error', { method: 'jarvis', errorSpace: 'oklab' }],
    ['none', { method: 'none' }],
  ] as const)('%s gives exactly the same dots as the one-shot version', async (_name, dither) => {
    const opts = { look: 'boost', dither } as const;
    const a = convertFitted(photoFull(), opts);
    const b = await convertFittedAsync(photoFull(), opts, { pause: async () => {} });
    expect(b.crc32).toBe(a.crc32);
  });

  test('it gives the screen back many times while it works', async () => {
    let pauses = 0;
    await convertFittedAsync(photoFull(), { look: 'boost' }, { pause: async () => void pauses++ });
    expect(pauses).toBeGreaterThan(H / 16); // at least once per chunk of rows
  });

  test('a stopped job stops, instead of finishing an old picture', async () => {
    const ctl = new AbortController();
    let pauses = 0;
    const job = convertFittedAsync(photoFull(), {}, {
      signal: ctl.signal,
      pause: async () => {
        if (++pauses === 5) ctl.abort();
      },
    });
    await expect(job).rejects.toMatchObject({ name: 'AbortError' });
    expect(pauses).toBe(5);
  });

  test('steps pause every 16 rows', () => {
    const gen = ditherSteps(photoFull());
    let steps = 0;
    while (!gen.next().done) steps++;
    expect(steps).toBe(Math.floor(H / 16));
    expect(runSteps(ditherSteps(photoFull())).length).toBe(W * H);
  });
});

describe('dither tuning options', () => {
  const small = () => {
    const img = { width: 64, height: 64, data: new Uint8Array(64 * 64 * 4) };
    for (let i = 0; i < 64 * 64; i++) img.data.set([180, 120 + (i % 64), 60, 255], i * 4);
    return img;
  };
  test('chromaWeight 1 and errorScale 1 change nothing', () => {
    const a = dither(small());
    const b = dither(small(), { chromaWeight: 1, errorScale: 1 });
    expect(Buffer.from(b).equals(Buffer.from(a))).toBe(true);
  });
  test('chromaWeight and errorScale do change the dots', () => {
    const a = dither(small());
    expect(Buffer.from(dither(small(), { chromaWeight: 2 })).equals(Buffer.from(a))).toBe(false);
    expect(Buffer.from(dither(small(), { errorScale: 0.85 })).equals(Buffer.from(a))).toBe(false);
  });
});

describe('picture styles', () => {
  test('the everyday three stay in Settings; the rest are listed for testing', () => {
    expect(STYLE_NAMES).toEqual(['smooth', 'poster', 'sketch']);
    expect(TEST_STYLE_NAMES.length).toBe(13);
    for (const n of [...STYLE_NAMES, ...TEST_STYLE_NAMES]) {
      expect(STYLES[n].label.length).toBeGreaterThan(0);
      expect(STYLES[n].description.length).toBeGreaterThan(10);
    }
  });
  test('an unknown (removed) style falls back to Smooth, so old pictures still open', () => {
    expect(styleSpec('retired-style')).toBe(STYLES.smooth);
  });
  test('the old three keep the old frame', () => {
    expect(convertFitted(photoFull(), { dither: STYLES.smooth.dither, look: STYLES.smooth.look }).crc32).toBe(convertFitted(photoFull(), { dither: STYLES.smooth.dither }).crc32);
  });
  test.each(['boost', 'strong', 'fit', 'fit-curve', 'punch', 'jarvis', 'stucki', 'sierra', 'burkes', 'smooth-oklab', 'jarvis-oklab', 'less-white', 'bright-inks'] as const)(
    '%s makes a full frame that differs from Smooth',
    async (name) => {
      const spec = STYLES[name];
      const c = await convertFittedAsync(photoFull(), { look: spec.look, sharpen: spec.sharpen, dither: spec.dither }, { pause: async () => {} });
      expect(c.frame.length).toBe(FRAME_BYTES);
      expect(c.crc32).not.toBe(convertFitted(photoFull(), { dither: STYLES.smooth.dither }).crc32);
    },
  );
});
