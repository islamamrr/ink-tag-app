// The six panel colors: measured RGB used to pick colors and draw previews,
// and the code written into the frame. Same values as PALETTE in
// firmware/tools/inktag.py (measured on a Spectra 6 panel). Replace both with
// measurements of our own panel once it runs.

import { Color, type ColorName } from '../protocol/constants';

export interface PaletteEntry {
  name: ColorName;
  rgb: [number, number, number];
  code: number;
}

export const PALETTE: readonly PaletteEntry[] = [
  { name: 'black', rgb: [26, 13, 35], code: Color.black },
  { name: 'white', rgb: [185, 202, 205], code: Color.white },
  { name: 'yellow', rgb: [202, 184, 0], code: Color.yellow },
  { name: 'red', rgb: [121, 9, 0], code: Color.red },
  { name: 'blue', rgb: [0, 69, 139], code: Color.blue },
  { name: 'green', rgb: [40, 82, 57], code: Color.green },
];

/**
 * A test palette halfway between the measured inks and pure colours. Dithering against
 * it assumes the panel is brighter than measured. Used only by the "Brighter inks"
 * technique, to find out whether our panel's real colours are closer to this.
 */
export const BRIGHT_PALETTE: readonly PaletteEntry[] = [
  { name: 'black', rgb: [15, 10, 20], code: Color.black },
  { name: 'white', rgb: [230, 235, 235], code: Color.white },
  { name: 'yellow', rgb: [230, 215, 0], code: Color.yellow },
  { name: 'red', rgb: [180, 20, 10], code: Color.red },
  { name: 'blue', rgb: [20, 90, 180], code: Color.blue },
  { name: 'green', rgb: [50, 120, 70], code: Color.green },
];

/**
 * The same six inks as the app paints them on screen: bright and clean, like
 * the badge looks in daylight, not the dull measured values above. Only for
 * showing pictures in the app. Picking colours, dithering and everything sent
 * to the badge use PALETTE. The debug screen keeps PALETTE to check the panel.
 */
export const SCREEN_PALETTE: readonly PaletteEntry[] = [
  { name: 'black', rgb: [24, 24, 27], code: Color.black },
  { name: 'white', rgb: [244, 241, 234], code: Color.white },
  { name: 'yellow', rgb: [245, 204, 0], code: Color.yellow },
  { name: 'red', rgb: [216, 57, 43], code: Color.red },
  { name: 'blue', rgb: [36, 80, 200], code: Color.blue },
  { name: 'green', rgb: [46, 139, 87], code: Color.green },
];

// ------------------------------------------------------------ Oklab

/** sRGB byte → linear light, 0..1. */
export const SRGB_TO_LINEAR = (() => {
  const t = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const c = i / 255;
    t[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  return t;
})();

/** Writes the Oklab coordinates of an sRGB color (0..255 each) into out[0..2]. */
export function rgbToOklab(r: number, g: number, b: number, out: Float32Array | number[]) {
  const lr = SRGB_TO_LINEAR[r];
  const lg = SRGB_TO_LINEAR[g];
  const lb = SRGB_TO_LINEAR[b];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  out[0] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  out[1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  out[2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
}

/** Oklab → sRGB bytes (clamped, rounded) written into out[0..2]. */
export function oklabToRgb(L: number, a: number, b: number, out: Uint8Array | number[]) {
  let l = L + 0.3963377774 * a + 0.2158037573 * b;
  let m = L - 0.1055613458 * a - 0.0638541728 * b;
  let s = L - 0.0894841775 * a - 1.291485548 * b;
  l = l * l * l;
  m = m * m * m;
  s = s * s * s;
  const enc = (c: number) => {
    c = c <= 0 ? 0 : c >= 1 ? 1 : c;
    return Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055));
  };
  out[0] = enc(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  out[1] = enc(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  out[2] = enc(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
}
