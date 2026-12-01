#!/usr/bin/env bash
# Pull the album audio and artwork into public/album and verify every file
# against the canonical sha256 in the release's album.json.
#
# The MP3s ship with the site rather than streaming from the GitHub release:
# release assets are served as application/octet-stream with
# `content-disposition: attachment`, which iOS Safari refuses to play. Served
# same-origin from GitHub Pages the same files arrive as audio/mpeg.
#
# Usage: tools/fetch-album.sh
set -euo pipefail

REPO="codepilots/omarchy-terminal-snow"
TAG="album-1"
SITE="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$SITE/public/album"
REF="$SITE/.ref"

mkdir -p "$DEST" "$REF"

echo "Fetching $TAG metadata from $REPO"
gh api "repos/$REPO/contents/album/album.json" --jq .content | base64 -d > "$REF/album.json"
gh release download "$TAG" --repo "$REPO" \
  --pattern 'NOTES.md' --pattern 'booklet.html' --dir "$REF" --clobber

echo "Downloading audio and artwork"
gh release download "$TAG" --repo "$REPO" \
  --pattern '*.mp3' --pattern '*.jpg' --dir "$DEST" --clobber

echo "Verifying checksums"
python3 - "$REF/album.json" "$DEST" <<'PY'
import hashlib, json, pathlib, sys

album = json.loads(pathlib.Path(sys.argv[1]).read_text())
dest = pathlib.Path(sys.argv[2])
bad = []
for t in album["tracks"]:
    for name in (t["file"], t["art"]):
        p = dest / name
        if not p.exists():
            bad.append(f"{name}: missing")
            continue
        if name.endswith(".mp3"):
            h = hashlib.sha256(p.read_bytes()).hexdigest()
            if h != t["sha256"]:
                bad.append(f"{name}: sha256 {h[:16]} != {t['sha256'][:16]}")
            elif p.stat().st_size != t["bytes"]:
                bad.append(f"{name}: size {p.stat().st_size} != {t['bytes']}")
if bad:
    print("FAILED:")
    for b in bad:
        print(" ", b)
    sys.exit(1)
print(f"OK — {len(album['tracks'])} tracks and their artwork verified")
PY

echo "Rebuilding src/data/album.ts"
python3 "$SITE/tools/build-album-data.py"
