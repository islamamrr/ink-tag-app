// Picture styles, named by how they look rather than by algorithm, and the
// Adjust sliders. Each style is a dithering choice plus a small tone nudge.

import type { DitherOptions } from '../imaging/dither';
import type { Look } from '../imaging/look';
import { BRIGHT_PALETTE } from '../imaging/palette';
import { NEUTRAL_TONE, type Tone } from '../imaging/tone';

/** The three everyday styles, then the techniques under test (see TEST_STYLE_NAMES). */
export type PictureStyle =
  | 'smooth'
  | 'poster'
  | 'sketch'
  | 'boost'
  | 'strong'
  | 'fit'
  | 'fit-curve'
  | 'punch'
  | 'jarvis'
  | 'stucki'
  | 'sierra'
  | 'burkes'
  | 'jarvis-oklab'
  | 'smooth-oklab'
  | 'less-white'
  | 'bright-inks';

export interface StyleSpec {
  label: string;
  description: string;
  dither: DitherOptions;
  /** Multiplied into the person's own adjustments. */
  tone: Tone;
  /** How tones are mapped onto the panel before dithering (see imaging/look). Default 'today'. */
  look?: Look;
  /** Sharpening before dithering, 0..1. */
  sharpen?: number;
  /** Under test: listed under "Techniques to test", not in Settings. */
  test?: boolean;
}

const FS = { method: 'floyd-steinberg', metric: 'oklab', serpentine: true } as const;

const EVERYDAY: Record<'smooth' | 'poster' | 'sketch', StyleSpec> = {
  smooth: {
    label: 'Smooth',
    description: 'Fine dots blend the six colours. Best for photos.',
    dither: { method: 'floyd-steinberg', metric: 'oklab', serpentine: true },
    tone: NEUTRAL_TONE,
  },
  poster: {
    label: 'Poster',
    description: 'Flat areas of solid colour. Best for text, logos and drawings.',
    dither: { method: 'none', metric: 'oklab' },
    tone: { brightness: 1, contrast: 1.15, saturation: 1.3 },
  },
  sketch: {
    label: 'Sketch',
    description: 'Crisp, grainy and high-contrast, like a print.',
    dither: { method: 'atkinson', metric: 'oklab' },
    tone: { brightness: 1.05, contrast: 1.1, saturation: 1 },
  },
};

const T = (label: string, description: string, spec: Partial<StyleSpec> & { dither?: DitherOptions }): StyleSpec => ({
  label,
  description,
  dither: spec.dither ?? FS,
  tone: NEUTRAL_TONE,
  test: true,
  ...spec,
});

// Techniques under test. Everything here is an option for choosing between on real
// photos; the ones that lose get removed. "Boost" won on the first astronaut test.
const TESTING: Record<Exclude<PictureStyle, keyof typeof EVERYDAY>, StyleSpec> = {
  boost: T('Boost', 'Smooth with more colour and contrast. Won the first test on the tag.', { look: 'boost' }),
  strong: T('Strong', 'Much more colour (×1.8) and a little more contrast.', { look: 'strong' }),
  fit: T('Fit', 'Squeezes brightness into the range the panel can show, then more colour. Looks good on screen, flatter on the tag.', { look: 'fit' }),
  'fit-curve': T('Fit + curve', 'Fit, plus a gentle S-curve, with dither error carried in perceptual colour.', { look: 'fit-curve' }),
  punch: T('Punch', 'Strong colour with sharpening. May look harsh or noisy.', { look: 'strong', sharpen: 0.6 }),
  jarvis: T('Jarvis', 'Boost with the Jarvis-Judice-Ninke kernel: smoother, softer detail.', { look: 'boost', dither: { ...FS, method: 'jarvis' } }),
  stucki: T('Stucki', 'Boost with the Stucki kernel: like Jarvis, slightly crisper.', { look: 'boost', dither: { ...FS, method: 'stucki' } }),
  sierra: T('Sierra', 'Boost with the Sierra kernel: between Floyd-Steinberg and Jarvis.', { look: 'boost', dither: { ...FS, method: 'sierra' } }),
  burkes: T('Burkes', 'Boost with the Burkes kernel: a lighter Stucki.', { look: 'boost', dither: { ...FS, method: 'burkes' } }),
  'smooth-oklab': T('Smooth, Oklab error', 'Boost, with the dither error carried in perceptual colour instead of sRGB.', { look: 'boost', dither: { ...FS, errorSpace: 'oklab' } }),
  'jarvis-oklab': T('Jarvis, Oklab error', 'Jarvis kernel and Oklab error: the smoothest. Colours may drift yellow.', { look: 'boost', dither: { ...FS, method: 'jarvis', errorSpace: 'oklab' } }),
  'less-white': T('Less white', 'Boost, using white sparingly in coloured areas so colours are not diluted by speckle.', {
    look: 'boost',
    dither: { ...FS, whitePenalty: 0.005, chromaWeight: 2, errorScale: 0.85 },
  }),
  'bright-inks': T('Brighter inks', 'Boost, assuming the panel inks are brighter than measured. Tests our panel against the reference.', {
    look: 'boost',
    dither: { ...FS, palette: BRIGHT_PALETTE },
  }),
};

export const STYLES: Record<PictureStyle, StyleSpec> = { ...EVERYDAY, ...TESTING };

/** Styles in Settings and for templates: the three everyday ones. */
export const STYLE_NAMES = (Object.keys(STYLES) as PictureStyle[]).filter((n) => !STYLES[n].test);

/** Techniques under test, listed in the photo editor under "Techniques to test". */
export const TEST_STYLE_NAMES = (Object.keys(STYLES) as PictureStyle[]).filter((n) => STYLES[n].test);

/** A style's spec; a removed or unknown name falls back to Smooth, so old saved pictures still open. */
export const styleSpec = (name: PictureStyle | string): StyleSpec => STYLES[name as PictureStyle] ?? STYLES.smooth;

/** The Adjust sliders, each −50…+50, 0 = unchanged. */
export interface Adjustments {
  brightness: number;
  contrast: number;
  /** "Colour boost": saturation. */
  colour: number;
}

export const NO_ADJUSTMENTS: Adjustments = { brightness: 0, contrast: 0, colour: 0 };

const clampSlider = (v: number) => Math.max(-50, Math.min(50, Number.isFinite(v) ? v : 0));

/** Slider values → tone factors: ±50 is ×0.5…×1.5 (×0…×2 for colour). */
export function toneFor(adj: Partial<Adjustments>, style: PictureStyle = 'smooth'): Tone {
  const base = styleSpec(style).tone;
  const b = clampSlider(adj.brightness ?? 0);
  const c = clampSlider(adj.contrast ?? 0);
  const s = clampSlider(adj.colour ?? 0);
  return {
    brightness: base.brightness * (1 + b / 100),
    contrast: base.contrast * (1 + c / 100),
    saturation: base.saturation * (1 + s / 50),
  };
}
