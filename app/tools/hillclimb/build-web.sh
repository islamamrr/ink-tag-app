#!/bin/bash
# Screenshots only (design-hillclimb): export the app for web, with CanvasKit
# loaded before the bundle and an in-memory file system. Needs react-dom and
# react-native-web, installed without saving:
#   npm i --no-save react-dom@19.3.0 react-native-web
# Then: tools/hillclimb/build-web.sh /tmp/web && python3 -m http.server 8765 -d /tmp/web
#       node tools/hillclimb/capture-print.js .hillclimb/print/shots-N   (from the repo root)
set -e
OUT=${1:-/tmp/web}
HERE=$(cd "$(dirname "$0")" && pwd)
cd "$HERE/../.."
rm -rf "$OUT"
cp metro.config.js metro.config.real.js
trap 'mv -f metro.config.real.js metro.config.js' EXIT
cp "$HERE/metro.web.js" metro.config.js
sed -i "s#require('../../metro.config.real.js')#require('./metro.config.real.js')#; s#path.join(__dirname, 'expo-file-system.web-shim.js')#path.join(__dirname, 'tools/hillclimb/expo-file-system.web-shim.js')#" metro.config.js
CI=1 EXPO_OFFLINE=1 npx expo export --platform web --output-dir "$OUT" > /tmp/hillclimb-export.log 2>&1
cp node_modules/canvaskit-wasm/bin/canvaskit.js node_modules/canvaskit-wasm/bin/canvaskit.wasm "$OUT"/
python3 - "$OUT" <<'PY'
import re, sys
p = sys.argv[1] + '/index.html'; s = open(p).read()
m = re.search(r'<script src="([^"]+)" defer></script>', s)
boot = f'<script src="/canvaskit.js"></script><script>CanvasKitInit({{locateFile:f=>"/"+f}}).then(ck=>{{globalThis.CanvasKit=ck;var s=document.createElement("script");s.src="{m.group(1)}";document.body.appendChild(s);}});</script>'
open(p, 'w').write(s.replace(m.group(0), boot))
PY
echo "built $OUT"
