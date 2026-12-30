#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
app="${1:-../../outputs/RTLScope.app}"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
target="${RTL_SCOPE_TARGET:-$(uname -m)-apple-macos15.0}"
swiftc -target "$target" -module-cache-path "${TMPDIR:-/tmp}/rtlscope-swift-cache" main.swift Sources/*.swift -o "$app/Contents/MacOS/RTLScope"
icon_work="$(mktemp -d -t rtlscope-icon)"
trap 'rm -rf "$icon_work"' EXIT
for size in 16 32 64 128 256 512 1024; do
  sips -z "$size" "$size" Assets/AppIcon.png --out "$icon_work/$size.png" >/dev/null
done
# Package the resized PNGs in the macOS ICNS container.
python3 - "$icon_work" "$app/Contents/Resources/AppIcon.icns" <<'PYICON'
import struct
import sys
from pathlib import Path

source, destination = map(Path, sys.argv[1:])
chunks = []
for size, kind in [(16,b"icp4"),(32,b"icp5"),(64,b"icp6"),(128,b"ic07"),
                   (256,b"ic08"),(512,b"ic09"),(1024,b"ic10")]:
    png = (source / f"{size}.png").read_bytes()
    chunks.append(struct.pack(">4sI",kind,len(png)+8)+png)
body = b"".join(chunks)
destination.write_bytes(struct.pack(">4sI",b"icns",len(body)+8)+body)
PYICON
cp LICENSE viewer.html *.js *.css Sample/Control.v "$app/Contents/Resources/"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>RTLScope</string>
<key>CFBundleIdentifier</key><string>dev.rtlscope.mac</string>
<key>CFBundleIconFile</key><string>AppIcon</string>
<key>CFBundleName</key><string>RTL Scope</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.6.2</string>
<key>CFBundleVersion</key><string>8</string>
<key>UTExportedTypeDeclarations</key><array><dict>
<key>UTTypeIdentifier</key><string>dev.rtlscope.project</string>
<key>UTTypeDescription</key><string>RTL Scope Project</string>
<key>UTTypeConformsTo</key><array><string>public.json</string></array>
<key>UTTypeTagSpecification</key><dict><key>public.filename-extension</key><array><string>rtlscope</string></array></dict>
</dict></array>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
codesign --force --sign - "$app"
