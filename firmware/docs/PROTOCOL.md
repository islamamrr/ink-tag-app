# Ink Tag BLE protocol (v1, firmware 0.7)

This is the contract between the badge firmware and the phone app. The firmware side lives in `main/protocol.h`; `tools/inktag.py` is a working client.

## Discovery

The badge advertises the service UUID below and names itself `InkTag-XXXX` (last two bytes of its Bluetooth address). Scan for the service UUID, not the name.

| | UUID | Properties |
|---|---|---|
| Service | `b5a10000-6e6b-4a7a-9c3e-1f2a3b4c5d6e` | |
| Control | `b5a10001-6e6b-4a7a-9c3e-1f2a3b4c5d6e` | write, notify |
| Data | `b5a10002-6e6b-4a7a-9c3e-1f2a3b4c5d6e` | write, write without response |

Request the largest MTU the phone allows (the badge accepts up to 517). All multi-byte numbers are little endian.

## Image format `0x01` (native)

- 792 × 528 pixels, in the panel controller's scan order: 528 rows of 792 pixels, top row first.
- 4 bits per pixel, two pixels per byte, the left pixel in the high nibble. 209,088 bytes in total.
- Pixel values: `0` black, `1` white, `2` yellow, `3` red, `5` blue, `6` green. Other values draw as white.
- The badge is hung in portrait (528 × 792), so the app rotates the picture 90° counter-clockwise before packing. If it comes out upside down on the real badge, rotate the other way; this depends on how the panel is mounted.
- The app does all image work: crop/fit, dither to the six colors (Floyd–Steinberg works well), rotate, pack.
- Dither against the panel's measured colors, not pure RGB (the panel's white is light grey, its red dark): use `PALETTE` in `tools/inktag.py`. The same colors make an honest preview. `epdoptimize` (JavaScript, Apache-2.0) is a good library to do this in the app.

## Commands (write to Control)

| Opcode | Name | Arguments | Result |
|---|---|---|---|
| `0x01` | BEGIN | u8 format, u32 length, then from firmware 0.6 optionally u8 slot and u8 flags | the slot is erased (≈1–3 s), then READY. Without a slot the picture replaces the current one (slot 0 on a new badge); from 0.7 slot `FF` means the same. Flags bit 0: draw it when it arrives; without flags it is always drawn. Flags bit 1 (0.7+): the data is compressed, see [Compressed uploads](#compressed-uploads-firmware-07). The length is always the frame's own, 209,088 |
| `0x02` | END | u32 CRC-32 of the whole image (zlib/IEEE) | RECEIVED, then DISPLAYED when the refresh finishes |
| `0x03` | SHOW | – , or u8 slot (firmware 0.6+) | draws that slot (default: the current one) and makes it current, then DISPLAYED |
| `0x04` | CLEAR | u8 color (pixel value) | fills the panel, then DISPLAYED (stored image kept) |
| `0x05` | INFO | – | INFO |
| `0x06` | ABORT | – | cancels an upload, no reply |
| `0x07` | TEMP | i8 °C, or −128 to read the panel again | sets a fixed temperature for the next refreshes (−20…60, not kept across reboots), then INFO. Firmware 0.2+; older firmware answers ERROR bad command |
| `0x08` | LOCK | 16-byte owner key | locks the badge to the phone holding the key (or changes the key), then INFO. Firmware 0.4+ |
| `0x09` | AUTH | none, or 16-byte answer | none: CHALLENGE. With an answer: INFO if it's right, ERROR locked if not. Firmware 0.4+ |
| `0x0A` | UNLOCK | – | erases the owner key, then INFO. Firmware 0.4+ |
| `0x0C` | DELETE | u8 slot | empties the slot, then INFO. Firmware 0.6+ |
| `0x0D` | SLOT | u8 slot | SLOT. Firmware 0.6+ |
| `0x0E` | UPDATE_BEGIN | u32 firmware size | erases the update slot (a few seconds), then READY. Firmware 0.6+, see [Wireless updates](#wireless-updates-firmware-06) |
| `0x0F` | UPDATE_END | u32 CRC-32 of the whole firmware image | checks and installs it, UPDATED, then the badge restarts. Firmware 0.6+ |
| `0x0B` | WINDOW | u16 x, u16 y, u16 w, u16 h, u8 fill, u8 code1, u8 code2, u8 flags | experimental: redraws one box over the stored image, then WINDOW. Firmware 0.5+, see [Window test](#window-test-firmware-05-experimental) |

## Notifications (from Control)

Every notification starts with `[event][status]`.

| Event | Name | Extra bytes |
|---|---|---|
| `0x81` | READY | – |
| `0x82` | RECEIVED | – |
| `0x83` | DISPLAYED | i8 panel temperature in °C |
| `0x84` | INFO | u8 protocol, u8 fw major, u8 minor, u8 patch, u16 width, u16 height, u8 native format, u8 has image, i8 temperature (−128 = unknown), u32 max upload length, then from firmware 0.2: i8 temperature override (−128 = off), then from firmware 0.3: 3 bytes panel id read at boot (all `FF` or all `00` = the panel didn't answer; show a wiring warning), then from firmware 0.4: u8 lock flags (bit 0 locked, bit 1 this connection may change the badge), then from firmware 0.6: u8 slot count, u8 used slots (bit n = slot n), u8 current slot (`FF` = none), u8 update flags (bit 0 running from the second app slot, bit 1 an update failed and the badge went back), u32 largest firmware image accepted, then from firmware 0.6.1: u8 chip id, the same number as byte 12 of a firmware image (5 = ESP32-C3, 13 = ESP32-C6; a 0.6.0 badge is an ESP32-C3), then from firmware 0.7: u8 features (bit 0: takes compressed uploads). "has image" means the current slot holds a picture |
| `0x85` | CHALLENGE | 16-byte nonce (firmware 0.4+) |
| `0x86` | WINDOW | i8 panel temperature, u8 code1, u8 code2 (as used), u32 pass 1 ms, u32 pass 2 ms (0 = skipped) (firmware 0.5+) |
| `0x87` | UPDATED | – the badge restarts into the new firmware about 0.5 s later (firmware 0.6+) |
| `0x88` | SLOT | u8 slot, u8 used (0/1), u8 format, u32 length, u32 CRC-32 of the stored picture (firmware 0.6+) |
| `0x8F` | ERROR | u8 opcode that failed; status holds the error |

Error codes: 1 bad command, 2 bad length, 3 bad state, 4 overflow, 5 CRC mismatch, 6 flash error, 7 panel timeout (the panel stayed busy too long, or, from firmware 0.3.1, never went busy at all, which means no panel is answering; nothing was drawn), 8 no stored image, 9 bad format, 10 locked, 11 no such slot (0.6+), 12 not a valid Ink Tag firmware for this chip (0.6+).

The protocol number in INFO stays 1: everything added since is optional, so apps built for 0.5 keep working, and new features are detected from the firmware version and INFO's length.

## Upload sequence

1. Subscribe to Control notifications.
2. Write BEGIN `01 01 C0 30 03 00` (format 1, 209,088 bytes). Wait for READY.
3. Write the image to Data in chunks of MTU − 3 bytes, in order. Write without response is fine; asking for a response every 32 chunks or so keeps the phone's queue from running far ahead.
4. Write END with the CRC-32. Expect RECEIVED, then DISPLAYED. A six-color refresh takes a long time (tens of seconds, longer in the cold), so give it up to two minutes.

On firmware 0.7+ send the image compressed instead (next section): the same steps, about a quarter of the bytes for a photo.

Disconnecting mid-upload cancels it; the picture that was in that slot is lost once BEGIN has been accepted. Commands sent during a refresh wait until it finishes.

## Compressed uploads (firmware 0.7+)

A dithered frame uses only six of the sixteen pixel values and repeats a lot, so plain deflate shrinks a photo about 4x (209 KB to roughly 47 KB) and a template or text picture far more. Fewer bytes over the air is a shorter upload.

- **Check first:** INFO is 32 bytes or longer and its last byte (features) has bit 0 set. Older firmware would store the compressed bytes as if they were the picture and fail the CRC, so never send it compressed without that bit.
- **BEGIN** with flags bit 1 set (`02`, plus `01` to draw it): `01 01 C0 30 03 00 FF 03` sends to the current slot and draws it. The length stays 209,088, the size of the frame once decoded.
- **Data:** the frame as one raw deflate stream (RFC 1951: no zlib or gzip header, no checksum trailer), in chunks as before. Any compression level and window size works; the badge decodes with a 32 KB window. zlib: `compressobj(level, DEFLATED, -15)`; JavaScript: `fflate.deflateSync`.
- **END** carries the CRC-32 of the *decoded* frame, as for an uncompressed upload, and the badge checks it the same way, over what landed in flash.
- **Errors at END:** `CRC mismatch` (5) when the stream doesn't decode (bytes were mangled or lost in the middle) or decodes to the wrong picture; `bad length` (2) when it stops short. Retry the same way as an uncompressed upload.

The badge decodes as the data arrives, straight into the slot, so it never holds the whole picture in RAM. Pictures are stored uncompressed, so slots, SHOW and SLOT's CRC-32 are the same either way.

## Picture slots (firmware 0.6+)

The badge keeps up to seven pictures (INFO says how many) in numbered slots, so it can change between them without the phone: playlists, schedules and the button build on this.

- **Store without drawing:** BEGIN `01 01 C0 30 03 00 03 00` (slot 3, flags 0), the data, END. The answer is RECEIVED, then SLOT for slot 3 instead of DISPLAYED.
- **Store and draw:** flags `01`: RECEIVED, then DISPLAYED, as before.
- **Draw a stored one:** SHOW `03 03`. The current slot is the one drawn last; it survives restarts.
- **Check before sending:** SLOT tells the length and CRC-32 of what a slot holds, so the app can skip uploading a picture the badge already has.
- **Empty a slot:** DELETE. Deleting the current slot leaves the panel as it is; INFO then reports no current slot.

## Wireless updates (firmware 0.6+)

1. Authorize on a locked badge (AUTH), as for any change.
2. Write UPDATE_BEGIN with the size of the app image (`build/inktag.bin`, not the merged image flashed over USB; it starts with byte `E9`). It must not be larger than INFO's last field. Wait for READY (erasing takes a few seconds; allow 30).
3. Write the image to Data in chunks, as for a picture.
4. Write UPDATE_END with its CRC-32. The badge checks the length and CRC (ERROR 2 or 5), then that it is a valid app for this chip and that it is Ink Tag firmware (ERROR 12), switches to it and answers UPDATED. It restarts half a second later, so the connection drops.
5. Reconnect and read INFO: the new firmware version, and update flag bit 1 clear. The new firmware confirms itself once Bluetooth is up; if it crashes before that, the bootloader goes back to the old firmware and bit 1 is set.

Disconnecting or ABORT before UPDATE_END drops the update; the running firmware is untouched. BEGIN cancels an update in progress, and UPDATE_BEGIN cancels a picture upload.

## Lock (firmware 0.4+)

A badge can be locked to one phone so a stranger nearby can't change it.

- **Locking.** The phone makes 16 random bytes, the owner key, keeps them, and writes LOCK with the key. The badge stores it in NVS (kept across reboots and reflashes of the app partition) and answers INFO with the locked flag set. This is the only time the key crosses the air, so the app does it when the badge is added, right next to the phone.
- **Every later connection** starts unauthorized. On a locked badge, BEGIN, END, SHOW, CLEAR, TEMP, LOCK, UNLOCK, WINDOW, DELETE, UPDATE_BEGIN and UPDATE_END then answer ERROR `locked` (10). INFO, SLOT, ABORT and AUTH always work.
- **Proving ownership.** Write AUTH with no arguments; the badge answers CHALLENGE with a fresh 16-byte nonce. Write AUTH with the first 16 bytes of HMAC-SHA-256(key, nonce). A right answer authorizes this connection until it disconnects (INFO, bit 1 set); a wrong one answers ERROR `locked`. Each nonce takes one answer, so a wrong guess needs a new CHALLENGE. AUTH with an answer but no CHALLENGE first answers `bad state`.
- **Changing the key:** LOCK again from an authorized connection. **Turning the lock off:** UNLOCK.
- **Lost phone:** holding the badge's button (BOOT on the dev boards) for 10 seconds while it is running erases the key, and the badge draws its colour bands to confirm. Don't hold it while powering on: that starts the chip's download mode.

The lock keeps strangers from changing a badge; it doesn't encrypt pictures in flight. A badge on firmware older than 0.4 has no lock: its INFO is shorter, and the app adds it unlocked.

The PC tools (`tools/inktag.py`, the devtool) don't know the key, so they can only talk to an unlocked badge: turn the lock off in the app first, or hold the button.

## Window test (firmware 0.5, experimental)

A development command for finding out whether the panel can redraw part of the screen, and whether it has a faster waveform than the six-color one (for a clock, for example). It isn't meant for the app yet.

- **Box:** x, y, w, h in the native frame (792 × 528, controller order, as in the image format). x and w must be multiples of 8, and the box must fit; otherwise ERROR `bad command`.
- **fill:** a pixel value (`0` black, `1` white, ...) or `0x10` for six color stripes. Outside the box the stored image is sent (white if none), so the rest of the frame matches what is on the panel.
- **code1, code2:** the value written to register `0xE6` before each pass. `0x00` uses the normal code for the panel temperature (2/7 ... 42/47), `0xFF` skips the pass, anything else is forced. Codes above 47 are outside what the vendor code uses: on sibling UltraChip chips that's where fast and partial waveforms live (ESPHome uses 90 and 110 on the UC8179), but nobody knows what this panel's memory holds there.
- **flags bit 0 set:** the window (`0x83`) is narrowed to the box first and only the box's pixels are sent. **Clear:** the whole frame is sent with a full-screen window, and the window is narrowed only for the refresh. Which of the two the controller wants is one of the things to find out.
- The WINDOW answer reports how long BUSY stayed low in each pass. Unlike a normal refresh, a very short pass is reported rather than treated as a missing panel; a pass that never goes busy is still ERROR `panel timeout`.
- The stored image isn't changed. SHOW redraws the whole picture, which also clears any ghosting a test leaves behind.
