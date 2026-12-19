#include "inflate_stream.h"

#include <stdlib.h>
#include <string.h>
#include "miniz.h"

#define DICT_BYTES TINFL_LZ_DICT_SIZE  // 32 KB, a power of two: tinfl wraps around it

static tinfl_decompressor *s_dec;
static uint8_t *s_dict;
static size_t s_ofs;  // where the next output goes in s_dict
static bool s_done;
static bool s_failed;

esp_err_t inflate_stream_begin(void)
{
    inflate_stream_end();
    s_dec = malloc(sizeof(*s_dec));
    s_dict = malloc(DICT_BYTES);
    if (!s_dec || !s_dict) {
        inflate_stream_end();
        return ESP_ERR_NO_MEM;
    }
    tinfl_init(s_dec);
    s_ofs = 0;
    s_done = false;
    s_failed = false;
    return ESP_OK;
}

esp_err_t inflate_stream_feed(const uint8_t *in, size_t len, inflate_sink_t sink)
{
    if (!s_dec || s_failed) {
        return ESP_ERR_INVALID_STATE;
    }
    if (s_done) {
        // Bytes after the final block: not what the phone meant to send.
        s_failed = len > 0;
        return len > 0 ? ESP_ERR_INVALID_RESPONSE : ESP_OK;
    }
    for (;;) {
        size_t in_size = len;
        size_t out_size = DICT_BYTES - s_ofs;
        tinfl_status st = tinfl_decompress(s_dec, in, &in_size, s_dict, s_dict + s_ofs, &out_size,
                                           TINFL_FLAG_HAS_MORE_INPUT);
        in += in_size;
        len -= in_size;
        if (out_size > 0) {
            esp_err_t err = sink(s_dict + s_ofs, out_size);
            if (err != ESP_OK) {
                s_failed = true;
                return err;
            }
            s_ofs = (s_ofs + out_size) & (DICT_BYTES - 1);
        }
        if (st < TINFL_STATUS_DONE) {
            s_failed = true;
            return ESP_ERR_INVALID_RESPONSE;
        }
        if (st == TINFL_STATUS_DONE) {
            s_done = true;
            if (len > 0) {
                s_failed = true;
                return ESP_ERR_INVALID_RESPONSE;
            }
            return ESP_OK;
        }
        // NEEDS_MORE_INPUT once this piece is used up; HAS_MORE_OUTPUT when
        // the window filled up and there is more to decode from what we have.
        if (st == TINFL_STATUS_NEEDS_MORE_INPUT && len == 0) {
            return ESP_OK;
        }
        if (in_size == 0 && out_size == 0 && st == TINFL_STATUS_NEEDS_MORE_INPUT) {
            return ESP_OK;  // can't happen with input left, but never spin
        }
    }
}

bool inflate_stream_done(void)
{
    return s_done;
}

void inflate_stream_end(void)
{
    free(s_dec);
    free(s_dict);
    s_dec = NULL;
    s_dict = NULL;
    s_done = false;
    s_failed = false;
}
