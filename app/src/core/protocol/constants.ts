// Ink Tag BLE protocol v1. Mirrors firmware/main/protocol.h and
// firmware/docs/PROTOCOL.md; keep the three in step.

export const PROTOCOL_VERSION = 1;

const uuid = (short: number) =>
  `b5a1${short.toString(16).padStart(4, '0')}-6e6b-4a7a-9c3e-1f2a3b4c5d6e`;

export const UUID_SERVICE = uuid(0x0000);
export const UUID_CONTROL = uuid(0x0001); // write, notify
export const UUID_DATA = uuid(0x0002); // write, write without response

// The panel in controller scan order (landscape). The badge hangs in portrait.
export const PANEL_WIDTH = 792;
export const PANEL_HEIGHT = 528;
export const FRAME_BYTES = (PANEL_WIDTH * PANEL_HEIGHT) / 2; // 209,088

/**
 * Largest value one GATT write may carry (Bluetooth Core spec, Vol 3 Part F
 * 3.2.9). Android refuses longer writes outright, and NimBLE on the badge
 * would reject them too, so chunks are capped here even when MTU − 3 is
 * larger (MTU 517 would allow 514).
 */
export const MAX_ATTR_LEN = 512;

export const FMT_NATIVE_4BPP = 0x01;

export const Cmd = {
  BEGIN: 0x01, // u8 format, u32 length, then (fw 0.6+) optional u8 slot and u8 flags
  END: 0x02, // u32 crc32
  SHOW: 0x03,
  CLEAR: 0x04, // u8 color
  INFO: 0x05,
  ABORT: 0x06,
  TEMP: 0x07, // i8 °C, or TEMP_UNKNOWN to read the panel (fw 0.2+)
  LOCK: 0x08, // 16-byte owner key: locks the badge to this phone (fw 0.4+)
  AUTH: 0x09, // no args: asks for a CHALLENGE; 16 bytes: the answer (fw 0.4+)
  UNLOCK: 0x0a, // forgets the owner key (fw 0.4+)
  DELETE: 0x0c, // u8 slot: empties a picture slot, then INFO (fw 0.6+)
  SLOT: 0x0d, // u8 slot: answers SLOT (fw 0.6+)
  UPDATE_BEGIN: 0x0e, // u32 firmware size: erases the update slot, then READY (fw 0.6+)
  UPDATE_END: 0x0f, // u32 crc32: checks and installs, UPDATED, then the badge restarts (fw 0.6+)
} as const;
export type CmdCode = (typeof Cmd)[keyof typeof Cmd];

export const Evt = {
  READY: 0x81,
  RECEIVED: 0x82,
  DISPLAYED: 0x83, // i8 panel temperature
  INFO: 0x84,
  CHALLENGE: 0x85, // 16-byte nonce to answer with AUTH (fw 0.4+)
  UPDATED: 0x87, // firmware installed; the badge restarts into it about 0.5 s later (fw 0.6+)
  SLOT: 0x88, // u8 slot, u8 used, u8 format, u32 length, u32 crc32 (fw 0.6+)
  ERROR: 0x8f, // status = error code, then u8 failing opcode
} as const;
export type EvtCode = (typeof Evt)[keyof typeof Evt];

export const ErrorCode = {
  BAD_COMMAND: 1,
  BAD_LENGTH: 2,
  BAD_STATE: 3,
  OVERFLOW: 4,
  CRC: 5,
  FLASH: 6,
  PANEL_TIMEOUT: 7,
  NO_IMAGE: 8,
  BAD_FORMAT: 9,
  /** Locked to another phone, or a wrong AUTH answer (fw 0.4+). */
  LOCKED: 10,
  /** No such picture slot (fw 0.6+). */
  BAD_SLOT: 11,
  /** The update isn't valid firmware for this badge (wrong chip or project, damaged) (fw 0.6+). */
  BAD_FIRMWARE: 12,
} as const;

export const ERROR_NAMES: Record<number, string> = {
  1: 'bad command',
  2: 'bad length',
  3: 'bad state',
  4: 'overflow',
  5: 'CRC mismatch',
  6: 'flash error',
  7: 'panel timeout',
  8: 'no stored image',
  9: 'bad format',
  10: 'locked',
  11: 'bad slot',
  12: 'bad firmware',
};

export const COMMAND_NAMES: Record<number, string> = {
  [Cmd.BEGIN]: 'BEGIN',
  [Cmd.END]: 'END',
  [Cmd.SHOW]: 'SHOW',
  [Cmd.CLEAR]: 'CLEAR',
  [Cmd.INFO]: 'INFO',
  [Cmd.ABORT]: 'ABORT',
  [Cmd.TEMP]: 'TEMP',
  [Cmd.LOCK]: 'LOCK',
  [Cmd.AUTH]: 'AUTH',
  [Cmd.UNLOCK]: 'UNLOCK',
  [Cmd.DELETE]: 'DELETE',
  [Cmd.SLOT]: 'SLOT',
  [Cmd.UPDATE_BEGIN]: 'UPDATE_BEGIN',
  [Cmd.UPDATE_END]: 'UPDATE_END',
};

export const EVENT_NAMES: Record<number, string> = {
  [Evt.READY]: 'READY',
  [Evt.RECEIVED]: 'RECEIVED',
  [Evt.DISPLAYED]: 'DISPLAYED',
  [Evt.INFO]: 'INFO',
  [Evt.CHALLENGE]: 'CHALLENGE',
  [Evt.UPDATED]: 'UPDATED',
  [Evt.SLOT]: 'SLOT',
  [Evt.ERROR]: 'ERROR',
};

/** Pixel values the panel understands. Anything else draws as white. */
export const Color = {
  black: 0,
  white: 1,
  yellow: 2,
  red: 3,
  blue: 5,
  green: 6,
} as const;
export type ColorName = keyof typeof Color;

/** "No temperature": unknown in INFO, "read the panel" in TEMP. */
export const TEMP_UNKNOWN = -128;
export const TEMP_MIN = -20;
export const TEMP_MAX = 60;

/** Owner key, CHALLENGE nonce and AUTH answer are all this long. */
export const LOCK_KEY_BYTES = 16;

/** INFO update flags (fw 0.6+). */
/** BEGIN flags (fw 0.6+), bit 0: draw the picture once it has arrived. Without it, only store it. */
export const BEGIN_SHOW = 0x01;
/**
 * BEGIN flags (fw 0.7+), bit 1: the data is the frame as a raw deflate stream
 * (RFC 1951). BEGIN's length and END's CRC stay the frame's own. Only for
 * badges whose INFO has FEATURE_DEFLATE.
 */
export const BEGIN_DEFLATE = 0x02;
/** BEGIN slot (fw 0.7+): the current picture, or slot 0. Lets flags go without choosing a slot. */
export const SLOT_DEFAULT = 0xff;
/** INFO features (fw 0.7+), bit 0: BEGIN takes BEGIN_DEFLATE. */
export const FEATURE_DEFLATE = 0x01;
/** INFO's "no current slot" (fw 0.6+). */
export const SLOT_NONE = 0xff;

export const UPDATE_RUNNING_SLOT1 = 0x01;
export const UPDATE_ROLLED_BACK = 0x02;

/** Chip ids, as in byte 12 of a firmware image and INFO byte 30 (fw 0.6.1+). */
export const Chip = {
  ESP32C3: 5,
  ESP32C6: 13,
} as const;
export const CHIP_NAMES: Record<number, string> = { 5: 'ESP32-C3', 13: 'ESP32-C6' };
