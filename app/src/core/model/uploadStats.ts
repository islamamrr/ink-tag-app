// TEMPORARY (TEMP-UPLOAD-METRIC): compressed vs uncompressed upload timings,
// so compression can be compared on a real badge. Shown under Settings ›
// Upload speed test. Remove this file and every line tagged
// TEMP-UPLOAD-METRIC once the comparison is done (search for the tag).

import type { UploadResult } from '../protocol/client';

export interface UploadSample {
  at: number;
  compressed: boolean;
  frameBytes: number;
  /** Bytes that went over the air. */
  wireBytes: number;
  /** Streaming the data only. */
  sendSeconds: number;
  /** BEGIN to RECEIVED: erasing, streaming, checking. */
  uploadSeconds: number;
  compressMs: number;
  /** Attempts: 2 when a CRC or write retry was needed. */
  attempts: number;
}

export interface UploadModeSummary {
  count: number;
  /** Averages. */
  wireBytes: number;
  sendSeconds: number;
  uploadSeconds: number;
  compressMs: number;
  /** Over-the-air bytes per second. */
  bytesPerSecond: number;
  retries: number;
}

export interface UploadComparison {
  compressed: UploadModeSummary | null;
  uncompressed: UploadModeSummary | null;
  /** Uncompressed average upload time ÷ compressed; null until both have samples. */
  speedup: number | null;
  /** Frame bytes ÷ over-the-air bytes, averaged over compressed sends. */
  ratio: number | null;
  last: UploadSample | null;
}

/** Samples kept: enough for a fair average, small enough for the settings file. */
export const UPLOAD_LOG_MAX = 40;

export const sampleOf = (r: UploadResult, at: number): UploadSample => ({
  at,
  compressed: r.compressed,
  frameBytes: r.frameBytes,
  wireBytes: r.wireBytes,
  sendSeconds: r.sendSeconds,
  uploadSeconds: r.uploadSeconds,
  compressMs: r.compressMs,
  attempts: r.attempts,
});

const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

function summarize(samples: UploadSample[]): UploadModeSummary | null {
  if (!samples.length) return null;
  return {
    count: samples.length,
    wireBytes: avg(samples.map((s) => s.wireBytes)),
    sendSeconds: avg(samples.map((s) => s.sendSeconds)),
    uploadSeconds: avg(samples.map((s) => s.uploadSeconds)),
    compressMs: avg(samples.map((s) => s.compressMs)),
    bytesPerSecond: avg(samples.map((s) => s.wireBytes / Math.max(s.sendSeconds, 1e-3))),
    retries: samples.filter((s) => s.attempts > 1).length,
  };
}

export function compareUploads(log: UploadSample[]): UploadComparison {
  const on = log.filter((s) => s.compressed);
  const compressed = summarize(on);
  const uncompressed = summarize(log.filter((s) => !s.compressed));
  return {
    compressed,
    uncompressed,
    // Total time as seen by the person: compressing on the phone counts too.
    speedup:
      compressed && uncompressed
        ? uncompressed.uploadSeconds / (compressed.uploadSeconds + compressed.compressMs / 1000)
        : null,
    ratio: on.length ? avg(on.map((s) => s.frameBytes / s.wireBytes)) : null,
    last: log.length ? log[log.length - 1] : null,
  };
}
