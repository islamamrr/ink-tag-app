// Template thumbnails, kept between launches.
//
// Every template card shows its sample drawn and dithered into the badge's
// inks. Doing that for every template each time the app opened kept the
// phone busy for seconds after launch (a full-size render and dither per
// template, on the JS thread), so the app lagged. Now each thumbnail is drawn
// once, saved as a PNG with its ink shares, and shown from the file on every
// later launch. A thumbnail is drawn again only when its design changes (a
// template update, or a live template's clock) or THUMBS_VERSION goes up.
//
// Plain TypeScript with the files and the drawing passed in, so it's tested
// on Node (test/templateThumbs.test.ts).

import type { CatalogEntry, Design, Orientation } from '../core';

/** Bump when the drawing or dithering of thumbnails changes, to redraw them all. */
export const THUMBS_VERSION = 1;

/** Shares of the six inks in a thumbnail, 0..1 each. */
export type Shares = Partial<Record<string, number>>;

export interface Thumb {
  /** Something an <Image> can show: a file:// URI, or a data URI where nothing is saved. */
  uri: string;
  shares: Shares;
}

/** Where thumbnails live. */
export interface ThumbFiles {
  readIndex(): Promise<string | null>;
  writeIndex(text: string): Promise<void>;
  /** Saves a PNG and returns its URI. */
  writePng(name: string, png: Uint8Array): Promise<string>;
  /** The URI of a saved PNG, or null if it's gone (the system can clear caches). */
  uriOf(name: string): string | null;
  remove(name: string): void;
}

export interface ThumbDeps {
  /** Null keeps thumbnails in memory only (the web screenshot build). */
  files: ThumbFiles | null;
  /** The template's sample, as a design. */
  design(e: CatalogEntry, orientation: Orientation, layout: number): Design;
  /** Draws and dithers a design without holding the screen up for long. */
  draw(design: Design): Promise<{ png: Uint8Array; shares: Shares }>;
  /** For the in-memory fallback. */
  toDataUri(png: Uint8Array): string;
  /** Resolves when the app has finished starting up and drawing can begin. */
  idle?(): Promise<void>;
  /** Part of every hash: the app's version, so an update redraws. */
  version?: string;
}

interface Saved {
  hash: string;
  file: string;
  shares: Shares;
}

/** FNV-1a, 32 bits, in hex: enough to tell one design from the next. */
export function hashText(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

const keyOf = (id: string, orientation: Orientation, layout: number) => `${id}:${orientation}:${layout}`;
const fileOf = (key: string, hash: string) => `${key.replace(/[^a-zA-Z0-9_-]+/g, '_')}-${hash}.png`;

export class TemplateThumbs {
  private saved = new Map<string, Saved>();
  private hashes = new Map<string, string>();
  private shown = new Map<string, Thumb>();
  private waiting = new Map<string, Promise<Thumb | null>>();
  private queue: Promise<unknown>;
  private listeners = new Set<() => void>();
  private indexTimer: ReturnType<typeof setTimeout> | null = null;
  /** Resolves once saved thumbnails are known. */
  readonly ready: Promise<void>;

  constructor(private deps: ThumbDeps) {
    this.ready = this.load();
    this.queue = this.ready;
  }

  private async load() {
    const { files } = this.deps;
    if (!files) return;
    try {
      const text = await files.readIndex();
      const index = text ? (JSON.parse(text) as { v?: number; thumbs?: Record<string, Saved> }) : null;
      if (index?.v !== THUMBS_VERSION || !index.thumbs) return;
      for (const [key, s] of Object.entries(index.thumbs)) if (s && typeof s.hash === 'string' && typeof s.file === 'string') this.saved.set(key, s);
    } catch {
      // A broken index only means drawing them again.
    }
  }

  /** The hash of a template's sample design, worked out once a session. */
  private hash(e: CatalogEntry, orientation: Orientation, layout: number, key: string): { hash: string; design: Design } | null {
    try {
      const design = this.deps.design(e, orientation, layout);
      const hash = this.hashes.get(key) ?? hashText(`${THUMBS_VERSION}|${this.deps.version ?? ''}|${JSON.stringify(design)}`);
      this.hashes.set(key, hash);
      return { hash, design };
    } catch {
      return null;
    }
  }

  /** A thumbnail that's ready to show now, without drawing anything. */
  peek(e: CatalogEntry, orientation: Orientation, layout = 0): Thumb | null {
    const key = keyOf(e.id, orientation, layout);
    const hit = this.shown.get(key);
    if (hit) return hit;
    const s = this.saved.get(key);
    if (!s || !this.deps.files) return null;
    const h = this.hash(e, orientation, layout, key);
    if (!h || h.hash !== s.hash) return null;
    const uri = this.deps.files.uriOf(s.file);
    if (!uri) return null;
    const thumb = { uri, shares: s.shares };
    this.shown.set(key, thumb);
    return thumb;
  }

  /** A template's inks, from its sample upright in its first layout, if known. */
  shares(e: CatalogEntry): Shares | null {
    return this.peek(e, 'portrait', 0)?.shares ?? null;
  }

  /** Called whenever a thumbnail arrives. */
  onChange(l: () => void): () => void {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  }

  /** The thumbnail, from its file or drawn now. Drawing happens one at a time, after start-up. */
  get(e: CatalogEntry, orientation: Orientation, layout = 0): Promise<Thumb | null> {
    const key = keyOf(e.id, orientation, layout);
    const pending = this.waiting.get(key);
    if (pending) return pending;
    const run = this.ready.then(async () => {
      const hit = this.peek(e, orientation, layout);
      if (hit) return hit;
      // Wait for the ones asked for earlier: the top of the screen first.
      const turn = this.queue.then(() => this.drawOne(e, orientation, layout, key));
      this.queue = turn.catch(() => {});
      return turn;
    });
    this.waiting.set(key, run);
    void run.finally(() => this.waiting.delete(key));
    return run;
  }

  private async drawOne(e: CatalogEntry, orientation: Orientation, layout: number, key: string): Promise<Thumb | null> {
    const again = this.peek(e, orientation, layout);
    if (again) return again;
    await this.deps.idle?.();
    const h = this.hash(e, orientation, layout, key);
    if (!h) return null;
    let thumb: Thumb;
    try {
      const { png, shares } = await this.deps.draw(h.design);
      thumb = { uri: this.deps.toDataUri(png), shares };
      const { files } = this.deps;
      if (files) {
        const file = fileOf(key, h.hash);
        try {
          thumb = { uri: await files.writePng(file, png), shares };
          const old = this.saved.get(key);
          if (old && old.file !== file) files.remove(old.file);
          this.saved.set(key, { hash: h.hash, file, shares });
          this.saveIndexSoon();
        } catch {
          // Not saved: show it from memory this time.
        }
      }
    } catch {
      return null;
    }
    this.shown.set(key, thumb);
    this.listeners.forEach((l) => l());
    return thumb;
  }

  private saveIndexSoon() {
    if (this.indexTimer) return;
    this.indexTimer = setTimeout(() => {
      this.indexTimer = null;
      void this.flush();
    }, 400);
  }

  /** Writes the index now (tests, and the debounce). */
  async flush() {
    if (this.indexTimer) {
      clearTimeout(this.indexTimer);
      this.indexTimer = null;
    }
    const thumbs = Object.fromEntries(this.saved);
    await this.deps.files?.writeIndex(JSON.stringify({ v: THUMBS_VERSION, thumbs })).catch(() => {});
  }
}
