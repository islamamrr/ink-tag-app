// Picture → frame, end to end. The input is RGBA already fitted to the
// target size (Skia does that on the phone; fitImage() in tests and tools).

import { FRAME_BYTES } from '../protocol/constants';
import { crc32 } from '../protocol/crc32';
import { colorShares, ditherSteps, runSteps, type DitherOptions } from './dither';
import { fitImage, type FitMode } from './fit';
import {
  frameToRgba,
  packFrame,
  PANEL_ROTATION,
  PORTRAIT_HEIGHT,
  PORTRAIT_WIDTH,
  type Orientation,
  type Rotation,
} from './frame';
import { SCREEN_PALETTE } from './palette';
import type { RgbaImage } from './rgba';
import { applyLookSteps, lookDither, sharpen, type Look } from './look';
import { applyTone, type Tone } from './tone';

export interface ConvertOptions {
  orientation?: Orientation;
  rotation?: Rotation;
  tone?: Partial<Tone>;
  /** How tones are mapped onto the panel before dithering. Default 'today'. */
  look?: Look;
  /** Unsharp mask on lightness before dithering, 0 (off) to 1. */
  sharpen?: number;
  dither?: DitherOptions;
}

export interface Converted {
  frame: Uint8Array;
  crc32: number;
  /** Exactly what the badge will draw, decoded back from the frame, in the measured panel colours. */
  preview: RgbaImage;
  /** The same picture in the app's bright screen inks (SCREEN_PALETTE): what the UI shows. */
  display: RgbaImage;
  shares: ReturnType<typeof colorShares>;
  /** Milliseconds per step, for tuning on slow phones. */
  timings: { tone: number; dither: number; pack: number; preview: number };
}

export const targetSize = (orientation: Orientation = 'portrait') =>
  orientation === 'portrait'
    ? { width: PORTRAIT_WIDTH, height: PORTRAIT_HEIGHT }
    : { width: PORTRAIT_HEIGHT, height: PORTRAIT_WIDTH };

const now = () => (globalThis.performance ?? Date).now();

/** `img` must already be targetSize(orientation). */
export function convertFitted(img: RgbaImage, opts: ConvertOptions = {}): Converted {
  return runSteps(convertSteps(img, opts));
}

export interface AsyncOptions {
  /** Stops the work between steps; the promise then rejects with an AbortError. */
  signal?: AbortSignal;
  /** Lets the app breathe between steps. Defaults to a zero-delay timeout. */
  pause?: () => Promise<void>;
}

const defaultPause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * convertFitted that gives the JS thread back every few rows, so touches and
 * animations stay smooth while a picture is being dithered, and that can be
 * stopped when the picture changes again. The result is byte for byte the same.
 */
export async function convertFittedAsync(img: RgbaImage, opts: ConvertOptions = {}, run: AsyncOptions = {}): Promise<Converted> {
  const { signal, pause = defaultPause } = run;
  const gen = convertSteps(img, opts);
  for (;;) {
    if (signal?.aborted) throw abortError();
    const r = gen.next();
    if (r.done) return r.value;
    await pause();
  }
}

const abortError = () => Object.assign(new Error('Stopped: the picture changed.'), { name: 'AbortError' });

/** The conversion as a generator: pauses between stages and every few rows inside the slow ones. */
function* convertSteps(img: RgbaImage, opts: ConvertOptions): Generator<void, Converted, void> {
  const { orientation = 'portrait', rotation = PANEL_ROTATION } = opts;
  const size = targetSize(orientation);
  if (img.width !== size.width || img.height !== size.height)
    throw new Error(`expected ${size.width}×${size.height}, got ${img.width}×${img.height}`);

  let t = now();
  const lap = () => {
    const n = now();
    const d = n - t;
    t = n;
    return Math.round(d);
  };
  const look = opts.look ?? 'today';
  const adjusted = opts.tone ? applyTone(img, opts.tone) : img;
  yield;
  const sharp = sharpen(adjusted, opts.sharpen ?? 0);
  yield;
  const toned = yield* applyLookSteps(sharp, look);
  const tTone = lap();
  const indices = yield* ditherSteps(toned, lookDither(look, opts.dither));
  const tDither = lap();
  yield;
  const frame = packFrame(indices, orientation, rotation);
  const crc = crc32(frame);
  const tPack = lap();
  yield;
  const preview = frameToRgba(frame, orientation, rotation);
  const display = frameToRgba(frame, orientation, rotation, SCREEN_PALETTE);
  const tPreview = lap();
  if (frame.length !== FRAME_BYTES) throw new Error('internal: bad frame size');
  return {
    frame,
    crc32: crc,
    preview,
    display,
    shares: colorShares(indices),
    timings: { tone: tTone, dither: tDither, pack: tPack, preview: tPreview },
  };
}

/** Any size picture → frame, fitting in TypeScript. */
export function convert(
  img: RgbaImage,
  opts: ConvertOptions & { fit?: FitMode; crop?: { x: number; y: number } } = {},
): Converted {
  const { width, height } = targetSize(opts.orientation);
  return convertFitted(fitImage(img, width, height, opts.fit ?? 'cover', opts.crop), opts);
}
