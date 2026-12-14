// Host test for main/inflate_stream.c: decodes deflate streams made by
// Python's zlib (the same format the app's fflate makes), fed in pieces of
// random sizes the way BLE writes arrive, and checks the result byte for
// byte. Also checks that corrupt, truncated and over-long streams fail.
//
// The badge uses the tinfl in the chip's ROM; on a PC this links miniz's
// own copy of the same decoder. Run: ./run_inflate_test.sh

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "esp_err.h"
#include "inflate_stream.h"

static uint8_t *s_out;
static size_t s_out_len, s_out_cap;

static esp_err_t sink(const uint8_t *data, size_t len)
{
    if (s_out_len + len > s_out_cap) {
        return ESP_ERR_INVALID_SIZE;  // like image_store_append past the frame
    }
    memcpy(s_out + s_out_len, data, len);
    s_out_len += len;
    return ESP_OK;
}

static uint8_t *read_file(const char *path, size_t *len)
{
    FILE *f = fopen(path, "rb");
    if (!f) {
        perror(path);
        exit(2);
    }
    fseek(f, 0, SEEK_END);
    *len = (size_t)ftell(f);
    fseek(f, 0, SEEK_SET);
    uint8_t *b = malloc(*len);
    if (fread(b, 1, *len, f) != *len) {
        exit(2);
    }
    fclose(f);
    return b;
}

// Feeds `z` in random pieces of 1..max bytes. Returns the first error, or ESP_OK.
static esp_err_t run(const uint8_t *z, size_t zlen, size_t max_piece, unsigned seed)
{
    srand(seed);
    s_out_len = 0;
    if (inflate_stream_begin() != ESP_OK) {
        return ESP_ERR_NO_MEM;
    }
    esp_err_t first = ESP_OK;
    for (size_t off = 0; off < zlen;) {
        size_t n = 1 + (size_t)rand() % max_piece;
        if (n > zlen - off) {
            n = zlen - off;
        }
        esp_err_t err = inflate_stream_feed(z + off, n, sink);
        if (err != ESP_OK && first == ESP_OK) {
            first = err;
        }
        off += n;
    }
    return first;
}

static int failures;
#define CHECK(cond, ...) do { if (!(cond)) { printf("FAIL: " __VA_ARGS__); printf("\n"); failures++; } } while (0)

int main(int argc, char **argv)
{
    if (argc < 3) {
        fprintf(stderr, "usage: %s frame.bin frame.deflate [...pairs]\n", argv[0]);
        return 2;
    }
    for (int a = 1; a + 1 < argc; a += 2) {
        size_t flen, zlen;
        uint8_t *frame = read_file(argv[a], &flen);
        uint8_t *z = read_file(argv[a + 1], &zlen);
        s_out_cap = flen;
        s_out = malloc(flen);
        const size_t pieces[] = {1, 7, 244, 512, 4096, 1 << 20};
        for (size_t i = 0; i < sizeof(pieces) / sizeof(pieces[0]); i++) {
            esp_err_t err = run(z, zlen, pieces[i], 1234 + (unsigned)i);
            CHECK(err == ESP_OK, "%s pieces %zu: error %d", argv[a + 1], pieces[i], err);
            CHECK(inflate_stream_done(), "%s pieces %zu: not done", argv[a + 1], pieces[i]);
            CHECK(s_out_len == flen && memcmp(s_out, frame, flen) == 0,
                  "%s pieces %zu: got %zu of %zu bytes, or different", argv[a + 1], pieces[i], s_out_len, flen);
            inflate_stream_end();
        }

        // Truncated: decodes without error but never finishes, and is short.
        esp_err_t err = run(z, zlen - zlen / 3, 512, 1);
        CHECK(err == ESP_OK && !inflate_stream_done() && s_out_len < flen,
              "%s truncated: err %d done %d len %zu", argv[a + 1], err, inflate_stream_done(), s_out_len);
        inflate_stream_end();

        // Bytes past the end of the stream.
        uint8_t *longer = malloc(zlen + 5);
        memcpy(longer, z, zlen);
        memset(longer + zlen, 0xAA, 5);
        err = run(longer, zlen + 5, 512, 2);
        CHECK(err == ESP_ERR_INVALID_RESPONSE, "%s trailing bytes: err %d", argv[a + 1], err);
        inflate_stream_end();

        // A mangled stream fails, or at least doesn't produce the frame (the CRC catches that).
        uint8_t *bad = malloc(zlen);
        memcpy(bad, z, zlen);
        for (size_t i = 100; i < zlen; i += 997) {
            bad[i] ^= 0x5A;
        }
        err = run(bad, zlen, 512, 3);
        CHECK(err != ESP_OK || !inflate_stream_done() || s_out_len != flen || memcmp(s_out, frame, flen) != 0,
              "%s mangled stream decoded to the frame", argv[a + 1]);
        inflate_stream_end();

        // Feeding after an error keeps failing until the next begin.
        CHECK(inflate_stream_feed(z, 1, sink) == ESP_ERR_INVALID_STATE, "feed without begin");

        printf("%s: %zu -> %zu bytes ok\n", argv[a + 1], zlen, flen);
        free(frame); free(z); free(longer); free(bad); free(s_out);
    }
    printf(failures ? "%d FAILED\n" : "all passed\n", failures);
    return failures ? 1 : 0;
}
