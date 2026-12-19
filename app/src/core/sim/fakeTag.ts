// A simulated badge that speaks the same protocol as the firmware. Port of
// devtool/inktag_devtool/fake_device.py, which follows firmware/main/main.c:
// one command at a time (commands sent during a refresh wait), BEGIN erases
// then notifies READY, data outside an upload is dropped, END checks length
// and CRC, then RECEIVED, a refresh, and DISPLAYED.

import { Inflate } from 'fflate';

import { compareVersions, parseFirmwareImage } from '../firmware/image';
import { lockAnswer } from '../protocol/client';
import { crc32 } from '../protocol/crc32';
import {
  BEGIN_DEFLATE,
  BEGIN_SHOW,
  Chip,
  Cmd,
  ErrorCode,
  Evt,
  FEATURE_DEFLATE,
  FMT_NATIVE_4BPP,
  FRAME_BYTES,
  LOCK_KEY_BYTES,
  PANEL_HEIGHT,
  PANEL_WIDTH,
  PROTOCOL_VERSION,
  SLOT_DEFAULT,
  SLOT_NONE,
  TEMP_UNKNOWN,
  UPDATE_ROLLED_BACK,
  UPDATE_RUNNING_SLOT1,
} from '../protocol/constants';
import { sleep } from '../util/async';

export type Timing = 'instant' | 'fast' | 'realistic';

const DELAYS: Record<Timing, { erase: number; refresh: number; coldRefresh: number; restart: number }> = {
  instant: { erase: 0, refresh: 5, coldRefresh: 5, restart: 5 },
  fast: { erase: 600, refresh: 3_000, coldRefresh: 3_000, restart: 500 },
  realistic: { erase: 2_000, refresh: 30_000, coldRefresh: 45_000, restart: 500 },
};

/** The app partition size on the badge (firmware/partitions.csv). */
export const FAKE_MAX_FIRMWARE = 0x130000;
/** Picture slots a 0.6 badge reports. */
const SLOT_COUNT = 7;

export interface FakeTagOptions {
  timing?: Timing;
  firmware?: [number, number, number];
  /** Made up: the UC8279E's real answer is unknown. */
  panelId?: Uint8Array;
  sensorTemp?: number;
  mtu?: number;
  /** Chip id (Chip.*); reported in INFO from 0.6.1. ESP32-C3 by default. */
  chip?: number;
  log?: (line: string) => void;
}

export class FakeTag {
  timing: Timing;
  firmware: [number, number, number];
  panelId: Uint8Array;
  sensorTemp: number;
  mtu: number;
  log: (line: string) => void;
  /** Called with the frame the panel now shows. */
  onDisplay: ((frame: Uint8Array) => void) | null = null;

  // Fault injection
  /** Flip one byte of the next upload, so END fails with CRC mismatch. */
  corruptNextUpload = false;
  /** Fail the next refresh with "panel timeout", as a badge without a panel does. */
  failNextRefresh = false;
  /** The next installed firmware crashes at boot: the badge rolls back to the old one. */
  failNextBoot = false;

  chip: number;
  /** Firmware updates (0.6+): which app slot runs, and whether the last update rolled back. */
  runningSlot: 0 | 1 = 0;
  rolledBack = false;
  /** Called when the badge restarts after an update; SimLink drops the connection. */
  onRestart: (() => void) | null = null;
  private updating = false;
  private update: Uint8Array | null = null;

  /** Owner key (fw 0.4+), kept across connections like the badge's NVS. */
  ownerKey: Uint8Array | null = null;
  /** This connection answered a CHALLENGE correctly. Reset on disconnect. */
  authorized = false;
  private nonce: Uint8Array | null = null;

  /** Picture slots (one before firmware 0.6), kept across connections like the badge's flash. */
  readonly slots: (Uint8Array | null)[] = Array.from({ length: SLOT_COUNT }, () => null);
  /** The slot drawn last, or null. */
  current: number | null = null;
  shown: Uint8Array | null = null;
  private target = 0;
  private drawAfter = true;
  tempOverride = TEMP_UNKNOWN;
  lastTemp = TEMP_UNKNOWN;
  receiving = false;
  private buf = new Uint8Array(FRAME_BYTES);
  private received = 0;
  private overflow = false;
  /** Fw 0.7+: this upload arrives deflated and is decoded as it comes, like the badge does. */
  private inflate: Inflate | null = null;
  private corrupt = false;
  /** Bytes that came over the air in the last upload (compressed or not). */
  wireBytes = 0;

  constructor(opts: FakeTagOptions = {}) {
    this.timing = opts.timing ?? 'fast';
    this.firmware = opts.firmware ?? [0, 4, 0];
    this.panelId = opts.panelId ?? Uint8Array.of(0x00, 0x00, 0x66);
    this.sensorTemp = opts.sensorTemp ?? 22;
    this.mtu = opts.mtu ?? 247;
    this.chip = opts.chip ?? Chip.ESP32C3;
    this.log = opts.log ?? (() => {});
  }

  /** The current picture (what SHOW without a slot draws). */
  get stored(): Uint8Array | null {
    return this.current === null ? null : this.slots[this.current];
  }

  set stored(frame: Uint8Array | null) {
    const slot = this.current ?? 0;
    this.slots[slot] = frame;
    this.current = frame ? slot : null;
  }

  get slotCount() {
    return this.atLeast(0, 6) ? SLOT_COUNT : 1;
  }

  private atLeast(major: number, minor: number, patch = 0) {
    return compareVersions(this.firmware, [major, minor, patch]) >= 0;
  }

  private readTemp() {
    if (this.tempOverride !== TEMP_UNKNOWN) {
      this.log(`W epd: temperature override: ${this.tempOverride} C`);
      return this.tempOverride;
    }
    const t = this.sensorTemp + [-1, 0, 0, 1][Math.floor(Math.random() * 4)];
    this.log(`I epd: temperature byte 0x${(t & 0xff).toString(16).padStart(2, '0')}`);
    return t;
  }

  /** Returns false if the refresh failed (panel timeout). */
  private async refresh(frame: Uint8Array): Promise<boolean> {
    this.lastTemp = this.readTemp();
    const d = DELAYS[this.timing];
    const ms = this.lastTemp >= 10 ? d.refresh : d.coldRefresh;
    this.log(`I epd: panel ${this.lastTemp} C, refreshing (${ms / 1000} s simulated)`);
    await sleep(ms);
    if (this.failNextRefresh) {
      this.failNextRefresh = false;
      this.log('E epd: BUSY timeout');
      return false;
    }
    this.log('I epd: refresh done');
    this.shown = frame;
    this.onDisplay?.(frame);
    return true;
  }

  /** A write to the Data characteristic. */
  data(chunk: Uint8Array) {
    if (this.updating && this.update) {
      if (this.received + chunk.length > this.update.length) {
        this.overflow = true;
        return;
      }
      this.update.set(chunk, this.received);
      this.received += chunk.length;
      return;
    }
    if (!this.receiving) return;
    this.wireBytes += chunk.length;
    if (this.inflate) {
      if (this.corrupt) return;
      if (this.corruptNextUpload) {
        this.corruptNextUpload = false;
        chunk = chunk.slice();
        chunk[chunk.length >> 1] ^= 0x55;
        this.log('W sim: corrupted one byte on purpose');
      }
      try {
        this.inflate.push(chunk);
      } catch {
        this.corrupt = true;
      }
      return;
    }
    if (this.received + chunk.length > FRAME_BYTES) {
      this.overflow = true;
      return;
    }
    if (this.corruptNextUpload && this.received === 0) {
      this.corruptNextUpload = false;
      chunk = chunk.slice();
      chunk[0] ^= 0x55;
      this.log('W sim: corrupted one byte on purpose');
    }
    this.buf.set(chunk, this.received);
    this.received += chunk.length;
  }

  /** The link dropped: an upload in progress is cancelled, as on the badge. */
  disconnected() {
    this.receiving = false;
    this.inflate = null;
    this.stopUpdate();
    this.authorized = false;
    this.nonce = null;
  }

  /** The badge's button held for 10 s: forgets the owner key. */
  resetLock() {
    this.ownerKey = null;
    this.authorized = false;
    this.log('W lock: owner key erased (button reset)');
  }

  /** A write to the Control characteristic; replies go through notify. */
  async handle(cmd: Uint8Array, notify: (data: Uint8Array) => void) {
    const op = cmd[0];
    const error = (code: number) => {
      this.log(`W inktag: command 0x${op.toString(16).padStart(2, '0')} failed: ${code}`);
      notify(Uint8Array.of(Evt.ERROR, code, op));
    };
    const displayed = () => notify(Uint8Array.of(Evt.DISPLAYED, 0, this.lastTemp & 0xff));
    const v = new DataView(cmd.buffer, cmd.byteOffset, cmd.byteLength);

    const hasLock = this.atLeast(0, 4);
    const open = !this.ownerKey || this.authorized;
    const gated = [
      Cmd.BEGIN,
      Cmd.END,
      Cmd.SHOW,
      Cmd.CLEAR,
      Cmd.TEMP,
      Cmd.LOCK,
      Cmd.UNLOCK,
      Cmd.DELETE,
      Cmd.UPDATE_BEGIN,
      Cmd.UPDATE_END,
    ];
    if (hasLock && !open && (gated as number[]).includes(op)) return error(10);

    switch (op) {
      case Cmd.BEGIN: {
        if (cmd.length < 6) return error(1);
        if (cmd[1] !== FMT_NATIVE_4BPP) return error(9);
        const length = v.getUint32(2, true);
        // fw 0.6: optional slot and flags; without them the current picture is replaced and drawn.
        const withSlot = this.atLeast(0, 6) && cmd.length >= 7;
        // fw 0.7: SLOT_DEFAULT is the same as leaving the slot out.
        const slotByte = withSlot && !(this.atLeast(0, 7) && cmd[6] === SLOT_DEFAULT) ? cmd[6] : null;
        const slot = slotByte ?? this.current ?? 0;
        const deflate = this.atLeast(0, 7) && cmd.length >= 8 && (cmd[7] & BEGIN_DEFLATE) !== 0;
        if (slot >= this.slotCount) return error(ErrorCode.BAD_SLOT);
        if (length !== FRAME_BYTES) return error(2);
        this.receiving = false; // a new BEGIN discards an unfinished upload
        this.stopUpdate();
        this.slots[slot] = null; // erasing loses that slot's picture, as on the badge
        if (this.current === slot) this.current = null;
        this.target = slot;
        this.drawAfter = !withSlot || cmd.length < 8 || (cmd[7] & BEGIN_SHOW) !== 0;
        await sleep(DELAYS[this.timing].erase);
        this.received = 0;
        this.wireBytes = 0;
        this.overflow = false;
        this.corrupt = false;
        this.inflate = null;
        if (deflate) {
          this.inflate = new Inflate((out) => {
            if (this.received + out.length > FRAME_BYTES) {
              this.corrupt = true; // decodes to more than a frame
              return;
            }
            this.buf.set(out, this.received);
            this.received += out.length;
          });
        }
        this.receiving = true;
        this.log(`I inktag: receiving ${length} bytes${deflate ? ', compressed' : ''}`);
        return notify(Uint8Array.of(Evt.READY, 0));
      }
      case Cmd.END: {
        if (cmd.length < 5) return error(1);
        if (!this.receiving) return error(3);
        this.receiving = false;
        if (this.overflow) return error(4);
        const inflate = this.inflate;
        this.inflate = null;
        if (inflate) {
          if (this.corrupt) return error(ErrorCode.CRC);
          try {
            inflate.push(new Uint8Array(0), true); // throws if the stream stopped short
          } catch {
            this.log(`W inktag: compressed upload ended early, ${this.received} bytes decoded`);
            return error(ErrorCode.BAD_LENGTH);
          }
          if (this.corrupt) return error(ErrorCode.CRC);
        }
        if (this.received !== FRAME_BYTES) {
          this.log(`W store: got ${this.received} of ${FRAME_BYTES} bytes`);
          return error(2);
        }
        const crc = crc32(this.buf);
        if (crc !== v.getUint32(1, true)) {
          this.log(`E store: CRC mismatch, computed ${crc.toString(16).padStart(8, '0')}`);
          return error(5);
        }
        const frame = this.buf.slice();
        this.slots[this.target] = frame;
        notify(Uint8Array.of(Evt.RECEIVED, 0));
        if (!this.drawAfter) return notify(this.slotInfo(this.target));
        this.current = this.target;
        return (await this.refresh(frame)) ? displayed() : error(7);
      }
      case Cmd.SHOW: {
        if (this.receiving) return error(3);
        const slot = this.atLeast(0, 6) && cmd.length >= 2 ? cmd[1] : this.current;
        if (slot !== null && slot >= this.slotCount) return error(ErrorCode.BAD_SLOT);
        const frame = slot === null ? null : this.slots[slot];
        if (!frame) return error(8);
        this.current = slot;
        return (await this.refresh(frame)) ? displayed() : error(7);
      }
      case Cmd.DELETE: {
        if (!this.atLeast(0, 6) || cmd.length < 2) return error(ErrorCode.BAD_COMMAND);
        if (cmd[1] >= this.slotCount) return error(ErrorCode.BAD_SLOT);
        if (this.receiving || this.updating) return error(ErrorCode.BAD_STATE);
        this.slots[cmd[1]] = null;
        if (this.current === cmd[1]) this.current = null; // the screen keeps showing it
        return notify(this.info());
      }
      case Cmd.SLOT:
        if (!this.atLeast(0, 6) || cmd.length < 2) return error(ErrorCode.BAD_COMMAND);
        if (cmd[1] >= this.slotCount) return error(ErrorCode.BAD_SLOT);
        return notify(this.slotInfo(cmd[1]));
      case Cmd.CLEAR: {
        if (this.receiving) return error(3);
        const c = cmd.length > 1 ? cmd[1] & 0x0f : 1;
        return (await this.refresh(new Uint8Array(FRAME_BYTES).fill((c << 4) | c)))
          ? displayed()
          : error(7);
      }
      case Cmd.INFO:
        return notify(this.info());
      case Cmd.ABORT:
        this.receiving = false;
        this.inflate = null;
        this.stopUpdate();
        this.log('I inktag: upload aborted');
        return;
      case Cmd.TEMP:
        if (!this.atLeast(0, 2)) return error(1);
        if (cmd.length < 2) return error(1);
        this.tempOverride = v.getInt8(1);
        this.log(
          `I epd: temperature override ${this.tempOverride === TEMP_UNKNOWN ? 'off' : `${this.tempOverride} C`}`,
        );
        return notify(this.info());
      case Cmd.LOCK:
        if (!hasLock || cmd.length !== 1 + LOCK_KEY_BYTES) return error(1);
        this.ownerKey = cmd.slice(1);
        this.authorized = true;
        this.log('I lock: owner key set');
        return notify(this.info());
      case Cmd.AUTH: {
        if (!hasLock) return error(1);
        if (cmd.length === 1) {
          this.nonce = Uint8Array.from({ length: LOCK_KEY_BYTES }, () =>
            Math.floor(Math.random() * 256),
          );
          const msg = new Uint8Array(2 + LOCK_KEY_BYTES);
          msg[0] = Evt.CHALLENGE;
          msg.set(this.nonce, 2);
          return notify(msg);
        }
        if (cmd.length !== 1 + LOCK_KEY_BYTES) return error(1);
        const nonce = this.nonce;
        this.nonce = null; // one answer per challenge
        if (!this.ownerKey) {
          this.authorized = true;
          return notify(this.info());
        }
        if (!nonce) return error(3);
        const want = lockAnswer(this.ownerKey, nonce);
        if (!want.every((b, i) => b === cmd[1 + i])) {
          this.log('W lock: wrong answer');
          return error(10);
        }
        this.authorized = true;
        this.log('I lock: authorized');
        return notify(this.info());
      }
      case Cmd.UNLOCK:
        if (!hasLock) return error(1);
        this.ownerKey = null;
        this.log('I lock: owner key erased');
        return notify(this.info());
      case Cmd.UPDATE_BEGIN: {
        if (!this.atLeast(0, 6) || cmd.length < 5) return error(ErrorCode.BAD_COMMAND);
        const size = v.getUint32(1, true);
        if (size === 0 || size > FAKE_MAX_FIRMWARE) return error(ErrorCode.BAD_LENGTH);
        this.receiving = false;
        this.inflate = null;
        this.stopUpdate();
        await sleep(DELAYS[this.timing].erase);
        this.update = new Uint8Array(size);
        this.received = 0;
        this.overflow = false;
        this.updating = true;
        this.log(`I inktag: receiving a ${size}-byte firmware update`);
        return notify(Uint8Array.of(Evt.READY, 0));
      }
      case Cmd.UPDATE_END: {
        if (!this.atLeast(0, 6) || cmd.length < 5) return error(ErrorCode.BAD_COMMAND);
        if (!this.updating || !this.update) return error(ErrorCode.BAD_STATE);
        const image = this.update;
        const got = this.received;
        const overflow = this.overflow;
        this.stopUpdate();
        if (overflow) return error(ErrorCode.OVERFLOW);
        if (got !== image.length) return error(ErrorCode.BAD_LENGTH);
        if (crc32(image) !== v.getUint32(1, true)) return error(ErrorCode.CRC);
        let parsed;
        try {
          parsed = parseFirmwareImage(image);
        } catch {
          return error(ErrorCode.BAD_FIRMWARE);
        }
        if (parsed.chip !== this.chip) return error(ErrorCode.BAD_FIRMWARE);
        this.log(`I ota: firmware ${parsed.versionText} installed, restarting`);
        notify(Uint8Array.of(Evt.UPDATED, 0));
        setTimeout(() => this.restartInto(parsed.version), DELAYS[this.timing].restart);
        return;
      }
      default:
        return error(1);
    }
  }

  private stopUpdate() {
    this.updating = false;
    this.update = null;
  }

  /** The restart after UPDATED: the new firmware boots, or crashes and the bootloader goes back. */
  private restartInto(version: [number, number, number]) {
    this.onRestart?.();
    this.authorized = false;
    this.nonce = null;
    this.tempOverride = TEMP_UNKNOWN;
    if (this.failNextBoot) {
      this.failNextBoot = false;
      this.rolledBack = true;
      this.log('E boot: new firmware crashed, rolled back');
      return;
    }
    this.firmware = version;
    this.runningSlot = this.runningSlot === 0 ? 1 : 0;
    this.rolledBack = false;
    this.log(`I boot: running firmware ${version.join('.')} from app slot ${this.runningSlot}`);
  }

  private slotInfo(slot: number): Uint8Array {
    const frame = this.slots[slot];
    const b = new Uint8Array(13);
    const v = new DataView(b.buffer);
    b.set([Evt.SLOT, 0, slot, frame ? 1 : 0, frame ? FMT_NATIVE_4BPP : 0]);
    if (frame) {
      v.setUint32(5, frame.length, true);
      v.setUint32(9, crc32(frame), true);
    }
    return b;
  }

  info(): Uint8Array {
    const sizes: [[number, number, number], number][] = [
      [[0, 7, 0], 32],
      [[0, 6, 1], 31],
      [[0, 6, 0], 30],
      [[0, 4, 0], 22],
      [[0, 3, 0], 21],
      [[0, 2, 0], 18],
    ];
    const size = sizes.find(([v]) => this.atLeast(...v))?.[1] ?? 17;
    const b = new Uint8Array(size);
    const v = new DataView(b.buffer);
    b.set([Evt.INFO, 0, PROTOCOL_VERSION, ...this.firmware]);
    v.setUint16(6, PANEL_WIDTH, true);
    v.setUint16(8, PANEL_HEIGHT, true);
    b[10] = FMT_NATIVE_4BPP;
    b[11] = this.stored ? 1 : 0;
    v.setInt8(12, this.lastTemp);
    v.setUint32(13, FRAME_BYTES, true);
    if (size >= 18) v.setInt8(17, this.tempOverride);
    if (size >= 21) b.set(this.panelId, 18);
    if (size >= 22) b[21] = (this.ownerKey ? 1 : 0) | (this.authorized || !this.ownerKey ? 2 : 0);
    if (size >= 30) {
      b[22] = SLOT_COUNT;
      b[23] = this.slots.reduce((m, f, i) => (f ? m | (1 << i) : m), 0);
      b[24] = this.current ?? SLOT_NONE;
      b[25] = (this.runningSlot ? UPDATE_RUNNING_SLOT1 : 0) | (this.rolledBack ? UPDATE_ROLLED_BACK : 0);
      v.setUint32(26, FAKE_MAX_FIRMWARE, true);
    }
    if (size >= 31) b[30] = this.chip;
    if (size >= 32) b[31] = FEATURE_DEFLATE;
    return b;
  }
}
