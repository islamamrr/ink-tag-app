#!/bin/sh
# Builds and runs inflate_test.c on this computer (needs cc, curl, python3).
# Fetches miniz 3.0.2's tinfl (MIT) into a temporary folder; nothing is kept.
set -e
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
for f in miniz_tinfl.c miniz_tinfl.h miniz_common.h; do
    curl -sfL -o "$work/$f" "https://raw.githubusercontent.com/richgel999/miniz/3.0.2/$f"
done
printf '#define MINIZ_EXPORT\n' > "$work/miniz_export.h"
printf '#include "miniz_tinfl.h"\n' > "$work/miniz.h"
printf '#pragma once\ntypedef int esp_err_t;\n#define ESP_OK 0\n#define ESP_ERR_NO_MEM 0x101\n#define ESP_ERR_INVALID_STATE 0x103\n#define ESP_ERR_INVALID_SIZE 0x104\n#define ESP_ERR_INVALID_RESPONSE 0x108\n' > "$work/esp_err.h"
cc -O2 -Wall -Wextra -I"$work" -I"$here/../main" -o "$work/inflate_test" \
    "$here/inflate_test.c" "$here/../main/inflate_stream.c" "$work/miniz_tinfl.c"
python3 "$here/make_inflate_vectors.py" "$work"
set --
for z in "$work"/*.z; do set -- "$@" "${z%.z}.bin" "$z"; done
"$work/inflate_test" "$@"
