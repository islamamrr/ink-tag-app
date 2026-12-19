// Streaming decoder for compressed picture uploads (firmware 0.7+).
//
// The phone sends the frame as a raw deflate stream (RFC 1951, no zlib or
// gzip header). It arrives in BLE-sized pieces and is decoded as it comes,
// straight into flash, so the badge never holds the 209 KB frame in RAM: the
// decoder needs its 32 KB history window and about 11 KB of tables, taken
// from the heap for the length of one upload. The decoder itself (tinfl,
// from miniz) is in the chip's ROM.
#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include "esp_err.h"

// Receives each run of decoded bytes, in order.
typedef esp_err_t (*inflate_sink_t)(const uint8_t *data, size_t len);

// Allocates the decoder. ESP_ERR_NO_MEM if the heap can't spare it.
esp_err_t inflate_stream_begin(void);

// Decodes `len` more compressed bytes and passes the output to `sink`.
// ESP_ERR_INVALID_RESPONSE: the stream is corrupt (or has bytes past its end).
// Any error from `sink` is returned as is. After an error, every later call
// fails too, until inflate_stream_end().
esp_err_t inflate_stream_feed(const uint8_t *in, size_t len, inflate_sink_t sink);

// True once the stream's last block has been decoded.
bool inflate_stream_done(void);

// Frees the decoder. Safe to call when none is allocated.
void inflate_stream_end(void);
