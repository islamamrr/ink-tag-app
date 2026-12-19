"""Writes test frames and their raw deflate streams for inflate_test.c."""
import gzip
import os
import random
import sys
import zlib

out = sys.argv[1]
here = os.path.dirname(os.path.abspath(__file__))
FRAME = 209_088
RNG = random.Random(7)
frames = {
    "white": bytes([0x11]) * FRAME,
    "noise": bytes(RNG.choice(b"\x00\x01\x02\x03\x05\x06\x10\x11\x23\x56") for _ in range(FRAME)),
}
photo = os.path.join(here, "..", "..", "app", "test", "golden", "photo_frame.gz")
if os.path.exists(photo):
    frames["photo"] = gzip.open(photo).read()
for name, frame in frames.items():
    for level in (1, 9):
        c = zlib.compressobj(level, zlib.DEFLATED, -15)
        z = c.compress(frame) + c.flush()
        base = os.path.join(out, f"{name}-{level}")
        open(base + ".bin", "wb").write(frame)
        open(base + ".z", "wb").write(z)
