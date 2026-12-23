// Makes previews one at a time, most wanted first, and keeps the finished
// ones. The photo editor uses it to ink every look in the background while
// the selected one always jumps the queue.

import type { Design, Prepared } from './inkTag';

export interface Wanted {
  key: string;
  design: Design;
}

export interface PreviewQueueEvents {
  /** A picture was finished and kept. */
  onReady?: (key: string) => void;
  onError?: (key: string, error: unknown) => void;
}

export class PreviewQueue {
  private done = new Map<string, Prepared>();
  private failed = new Set<string>();
  private wanted: Wanted[] = [];
  private running: { key: string; ctl: AbortController; timer: ReturnType<typeof setTimeout> } | null = null;

  constructor(
    private make: (design: Design, signal: AbortSignal) => Promise<Prepared>,
    private events: PreviewQueueEvents = {},
    /** How many finished pictures to keep. Each is several MB; wanted ones are never dropped. */
    private keep = 16,
  ) {}

  get(key: string): Prepared | null {
    return this.done.get(key) ?? null;
  }

  /**
   * Replaces the list, most wanted first. The picture being made carries on if
   * it's still the next one needed; otherwise it stops and the next one starts
   * after `delay` ms, so quick changes don't each start one.
   */
  want(wanted: Wanted[], delay = 0) {
    this.wanted = wanted;
    this.failed.clear();
    if (this.running && this.next()?.key === this.running.key) return;
    this.cancel();
    this.start(delay);
  }

  /** Stops working; finished pictures are kept. */
  stop() {
    this.wanted = [];
    this.cancel();
  }

  private next() {
    return this.wanted.find((w) => !this.done.has(w.key) && !this.failed.has(w.key));
  }

  private cancel() {
    if (!this.running) return;
    clearTimeout(this.running.timer);
    this.running.ctl.abort();
    this.running = null;
  }

  private start(delay: number) {
    const next = this.next();
    if (!next) return;
    const ctl = new AbortController();
    const finish = (after: () => void) => {
      if (ctl.signal.aborted) return;
      this.running = null;
      after();
      // The callback may have asked for something else already.
      if (!this.running) this.start(0);
    };
    const timer = setTimeout(() => {
      this.make(next.design, ctl.signal).then(
        (p) =>
          finish(() => {
            this.done.set(next.key, p);
            this.trim();
            this.events.onReady?.(next.key);
          }),
        (e) =>
          finish(() => {
            this.failed.add(next.key);
            this.events.onError?.(next.key, e);
          }),
      );
    }, delay);
    this.running = { key: next.key, ctl, timer };
  }

  private trim() {
    const wanted = new Set(this.wanted.map((w) => w.key));
    for (const key of [...this.done.keys()]) {
      if (this.done.size <= this.keep) return;
      if (!wanted.has(key)) this.done.delete(key);
    }
  }
}
