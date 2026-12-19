// TEMPORARY (TEMP-UPLOAD-METRIC): compressed vs uncompressed upload times,
// under Settings, so compression can be compared on a real badge. Delete
// this file and every line tagged TEMP-UPLOAD-METRIC when the test is done;
// the "Compress uploads" switch can go with it (compression stays on).

import type { UploadModeSummary } from '../core';
import { Group, Label, ListRow, ToggleRow } from './kit';
import { useServices } from './services';

const kb = (bytes: number) => `${(bytes / 1024).toFixed(bytes < 10_240 ? 1 : 0)} KB`;
const secs = (s: number) => `${s.toFixed(1)} s`;

function modeRow(label: string, m: UploadModeSummary | null, last = false) {
  if (!m) return <ListRow label={label} value="No sends yet" last={last} />;
  const parts = [
    `${m.count} send${m.count === 1 ? '' : 's'}`,
    `${secs(m.sendSeconds)} sending`,
    `${(m.bytesPerSecond / 1024).toFixed(1)} KB/s over the air`,
  ];
  if (m.compressMs > 0) parts.push(`${Math.round(m.compressMs)} ms compressing`);
  if (m.retries) parts.push(`${m.retries} retried`);
  return <ListRow label={label} value={`${secs(m.uploadSeconds)} · ${kb(m.wireBytes)}`} detail={parts.join(' · ')} last={last} />;
}

export function UploadSpeedTest() {
  const { app } = useServices();
  const c = app.uploadComparison();
  const last = c.last;
  return (
    <>
      <Label>Upload speed test (temporary)</Label>
      <Group>
        <ToggleRow
          label="Compress uploads"
          detail="Badges on firmware 0.7 or newer get pictures compressed. Turn it off to time the old way, then compare below."
          value={app.compressUploads()}
          onChange={(v) => void app.setCompressUploads(v)}
        />
        {modeRow('Compressed', c.compressed)}
        {modeRow('Uncompressed', c.uncompressed)}
        <ListRow
          label="Compressed is"
          value={c.speedup ? `${c.speedup.toFixed(1)}x faster` : 'Send both ways to compare'}
          detail={`Average upload time, from making room on the badge to the picture checked, compressing included${c.ratio ? `. Pictures were ${c.ratio.toFixed(1)}x smaller on average` : ''}.`}
        />
        {last && (
          <ListRow
            label="Last send"
            value={`${last.compressed ? 'Compressed' : 'Uncompressed'}, ${secs(last.uploadSeconds)}`}
            detail={`${kb(last.wireBytes)} of ${kb(last.frameBytes)} over the air in ${secs(last.sendSeconds)}${last.attempts > 1 ? ', after a retry' : ''}`}
          />
        )}
        <ListRow label="Clear the numbers" onPress={() => void app.clearUploadLog()} last />
      </Group>
    </>
  );
}
