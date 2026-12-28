// The phone's side of templateThumbs.ts: PNGs in the app's cache folder
// (the system may clear it; they are drawn again then), drawn with Skia.

import { ImageFormat } from '@shopify/react-native-skia';
import Constants from 'expo-constants';
import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import { type InkTag, toBase64 } from '../core';
import { templateDesign } from './app';
import { toSkImage } from './render';
import { type ThumbFiles, TemplateThumbs } from './templateThumbs';

const DIR = 'template-thumbs';

const files: ThumbFiles = {
  async readIndex() {
    const f = new File(Paths.cache, DIR, 'index.json');
    return f.exists ? f.text() : null;
  },
  async writeIndex(text) {
    await this.writePng('index.json', new TextEncoder().encode(text));
  },
  async writePng(name, png) {
    const dir = new Directory(Paths.cache, DIR);
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    const f = new File(dir, name);
    await f.write(png);
    return f.uri;
  },
  uriOf(name) {
    const f = new File(Paths.cache, DIR, name);
    return f.exists ? f.uri : null;
  },
  remove(name) {
    try {
      const f = new File(Paths.cache, DIR, name);
      if (f.exists) f.delete();
    } catch {
      // Left behind: harmless.
    }
  },
};

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const started = Date.now();

export function createTemplateThumbs(app: InkTag): TemplateThumbs {
  return new TemplateThumbs({
    // The web screenshot build has no real files: keep them in memory there.
    files: Platform.OS === 'web' ? null : files,
    design: (e, orientation, layout) => templateDesign(e, e.sample, { orientation, layout }),
    async draw(design) {
      // In small steps (smooth), so scrolling and taps keep going while it draws.
      const p = await app.prepare(design, { smooth: true });
      const img = toSkImage(p.converted.display);
      if (!img) throw new Error("Couldn't draw the thumbnail.");
      return { png: img.encodeToBytes(ImageFormat.PNG), shares: p.converted.shares };
    },
    toDataUri: (png) => `data:image/png;base64,${toBase64(png)}`,
    // Let the first screen settle before drawing, then give each frame back between thumbnails.
    idle: () => wait(Math.max(16, 1200 - (Date.now() - started))),
    version: Constants.expoConfig?.version,
  });
}
