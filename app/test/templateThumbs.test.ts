// Template thumbnails are drawn once and shown from their files on the next launch.

import { type CatalogEntry, type Design, pickCatalog } from '../src/core';
import { hashText, type ThumbFiles, TemplateThumbs } from '../src/services/templateThumbs';

function memFiles() {
  const store = new Map<string, Uint8Array | string>();
  const files: ThumbFiles = {
    readIndex: async () => (store.get('index.json') as string | undefined) ?? null,
    writeIndex: async (t) => void store.set('index.json', t),
    writePng: async (name, png) => (store.set(name, png), `file:///${name}`),
    uriOf: (name) => (store.has(name) ? `file:///${name}` : null),
    remove: (name) => void store.delete(name),
  };
  return { files, store };
}

const catalog = pickCatalog(null);
const [a, b] = catalog.entries;

function make(files: ThumbFiles, sample: Record<string, string> = {}) {
  const drawn: string[] = [];
  const thumbs = new TemplateThumbs({
    files,
    design: (e: CatalogEntry, orientation, layout) => ({ scene: { orientation }, title: e.id, layout, ...sample }) as unknown as Design,
    draw: async (d) => {
      drawn.push((d as unknown as { title: string }).title);
      return { png: new Uint8Array([1, 2, 3]), shares: { red: 0.5 } };
    },
    toDataUri: () => 'data:',
    version: '1.0.0',
  });
  return { thumbs, drawn };
}

test('draws each thumbnail once, then a new launch reads them from files', async () => {
  const { files, store } = memFiles();
  const first = make(files);
  await first.thumbs.ready;
  expect(first.thumbs.peek(a, 'portrait')).toBeNull();
  const [ta, tb, ta2] = await Promise.all([first.thumbs.get(a, 'portrait'), first.thumbs.get(b, 'portrait'), first.thumbs.get(a, 'portrait')]);
  expect(first.drawn).toEqual([a.id, b.id]);
  expect(ta?.uri).toMatch(/^file:\/\/\//);
  expect(ta2).toBe(ta);
  expect(tb?.shares).toEqual({ red: 0.5 });
  await first.thumbs.flush();

  const second = make(files);
  await second.thumbs.ready;
  expect(second.thumbs.peek(a, 'portrait')?.uri).toBe(ta?.uri);
  expect(second.thumbs.shares(b)).toEqual({ red: 0.5 });
  await second.thumbs.get(a, 'portrait');
  expect(second.drawn).toEqual([]);
  expect([...store.keys()].filter((k) => k.endsWith('.png'))).toHaveLength(2);
});

test('redraws when the design changes, and drops the old file', async () => {
  const { files, store } = memFiles();
  const first = make(files);
  await first.thumbs.get(a, 'portrait');
  await first.thumbs.flush();
  const changed = make(files, { extra: 'new sample' });
  await changed.thumbs.ready;
  expect(changed.thumbs.peek(a, 'portrait')).toBeNull();
  await changed.thumbs.get(a, 'portrait');
  expect(changed.drawn).toEqual([a.id]);
  expect([...store.keys()].filter((k) => k.endsWith('.png'))).toHaveLength(1);
});

test('a missing file or a broken index means drawing again, not failing', async () => {
  const { files, store } = memFiles();
  const first = make(files);
  await first.thumbs.get(a, 'portrait');
  await first.thumbs.flush();
  for (const k of [...store.keys()]) if (k.endsWith('.png')) store.delete(k);
  const again = make(files);
  expect(await again.thumbs.get(a, 'portrait')).not.toBeNull();
  expect(again.drawn).toEqual([a.id]);

  store.set('index.json', '{not json');
  const broken = make(files);
  expect(await broken.thumbs.get(b, 'portrait')).not.toBeNull();
});

test('without files, thumbnails stay in memory', async () => {
  const { thumbs, drawn } = make(null as unknown as ThumbFiles);
  const t = await thumbs.get(a, 'landscape');
  expect(t?.uri).toBe('data:');
  expect(thumbs.peek(a, 'landscape')).toBe(t);
  expect(drawn).toEqual([a.id]);
});

test('hashText tells designs apart', () => {
  expect(hashText('a')).not.toBe(hashText('b'));
  expect(hashText('same')).toBe(hashText('same'));
  expect(hashText('x')).toMatch(/^[0-9a-f]{8}$/);
});
