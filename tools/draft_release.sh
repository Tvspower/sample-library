#!/usr/bin/env bash
# Drafts a GitHub release from the programs that the Windows checks built. Run by release.yml.
set -euo pipefail
built=$1

version=$(jq -r .version frontend/src-tauri/tauri.conf.json)
collector=$(sed -n 's/^version = "\(.*\)"/\1/p' tools/collect_sounds/pyproject.toml)
if gh release view "v$version" >/dev/null 2>&1; then
  echo "::error::Version $version already has a page. Raise the version in frontend/src-tauri/tauri.conf.json."
  exit 1
fi

changes=$(awk -v heading="## $version" '/^## / { found = $0 == heading; next } found' CHANGELOG.md)
if ! grep -q '^- ' <<< "$changes"; then
  echo "::error::CHANGELOG.md says nothing about version $version. Add what changed under \"## $version\"."
  exit 1
fi

files=$(mktemp -d)
cp "$built/klank-installer/Klank Setup.exe" "$files/Klank-Setup-$version.exe"
# Unlike the zip command, Python marks names such as "Café Kick.wav" in a way that Windows reads.
(cd "$built/klank-windows" && python3 -m zipfile -c "$files/Klank-$version.zip" "Klank")
(cd "$built/sound-collector-windows" && python3 -m zipfile -c "$files/Sound-Collector-$collector.zip" "Sound Collector")

# The app only installs an update that is signed for exactly this version. The key is in the
# TAURI_SIGNING_ variables.
setup="Klank-Setup-$version.exe"
npm --prefix frontend exec -- tauri signer sign --app-version "$version" "$files/$setup" >/dev/null
python3 - "$files/$setup.sig" frontend/src-tauri/tauri.conf.json <<END
import base64, json, sys
from pathlib import Path

def key_number(text):
    # Public keys and signatures have it in the same place, after two letters for their kind.
    lines = base64.b64decode(text).splitlines()
    return base64.b64decode(lines[1])[2:10] if lines else None

public_key = json.loads(Path(sys.argv[2]).read_text())["plugins"]["updater"]["pubkey"]
if key_number(Path(sys.argv[1]).read_text()) != key_number(public_key):
    sys.exit("::error::The secret key does not belong to the public key in tauri.conf.json. No app would accept this update.")
END
# The app reads this file to find its newest version. With the analysis version, it can say
# beforehand that an update tags every sound again.
analysis=$(sed -n 's/^ANALYSIS_VERSION = "\(.*\)"/\1/p' backend/app/analysis/results.py)
jq -n --arg version "$version" --arg analysis "${analysis:?not found}" --rawfile signature "$files/$setup.sig" \
  --arg notes "$changes" \
  --arg url "https://github.com/$GITHUB_REPOSITORY/releases/download/v$version/$setup" \
  '{version: $version, notes: $notes, analysis_version: $analysis, platforms: {"windows-x86_64": {$url, $signature}}}' > "$files/latest.json"
rm "$files/$setup.sig"

notes=$(mktemp)
cat > "$notes" <<END
Klank $version finds, tags and plays the sounds on your PC, and drags them into your DAW. It is free, and needs Windows 10 or 11.

## What's new
$changes

## Downloads

| File | What it is |
|---|---|
| \`Klank-Setup-$version.exe\` | **Most people need only this.** It installs the app, without an administrator. |
| \`Klank-$version.zip\` | The same app without an installer. Unzip it and open \`Klank.exe\`. |
| \`Sound-Collector-$collector.zip\` | Optional. Downloads free sounds to fill your library. |
| \`latest.json\` | Not for you. The app reads it to find updates. |

Windows does not know who made them, so your browser or Windows may warn about an unknown publisher. These are their SHA-256 checksums:

\`\`\`
$(cd "$files" && sha256sum -- *)
\`\`\`

Klank can also listen to sounds and find their kind, tempo and key. It asks before it downloads what that needs (740 MB, once).

The code is under the MIT License. \`Licenses.txt\` in the app's folder has the licenses of the free software inside. The app also contains Microsoft's Visual C++ files, under [Microsoft's terms](https://learn.microsoft.com/visualstudio/releases/2026/redistribution).
END

gh release create "v$version" --draft --target "$GITHUB_SHA" --title "Klank $version" --notes-file "$notes" "$files"/*
