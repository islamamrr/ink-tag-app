// Compressed uploads (fw 0.7+). A dithered six-colour frame packs two pixels
// per byte but uses only a handful of byte values and repeats a lot, so plain
// deflate shrinks a photo about 4x and a template far more. The badge decodes
// the stream as it arrives (firmware/main/inflate_stream.c), straight into
// flash, so fewer bytes go over the air and nothing else changes.

import { deflateSync } from 'fflate';

/**
 * Level 4: within a few percent of level 9's size at a fraction of the time,
 * which matters on the phone's JavaScript engine (it blocks the UI meanwhile).
 */
export const DEFLATE_LEVEL = 4;

/** The frame as a raw deflate stream (RFC 1951, no zlib or gzip header). */
export const deflateFrame = (frame: Uint8Array, level: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 = DEFLATE_LEVEL) =>
  deflateSync(frame, { level });
