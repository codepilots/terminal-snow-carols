#!/usr/bin/env python3
"""Build src/data/album.ts for the Terminal Snow Village player site.

Sources (all canonical, none hand-copied):
  ~/projects/carols/NN-slug.md      -> lyrics + style caption
  .ref/album.json                   -> duration, mp3/art filenames, sha256
  .ref/NOTES.md                     -> prose description, BPM, key, time sig, sections
"""
import json
import re
from pathlib import Path

HOME = Path.home()
CAROLS = HOME / "projects/carols"
SITE = HOME / "projects/terminal-snow-carols"
REF = SITE / ".ref"

album_json = json.loads((REF / "album.json").read_text())
# The audio ships with the site rather than streaming from the GitHub release.
# Release assets come back as application/octet-stream with
# `content-disposition: attachment`, which iOS Safari will refuse to play; served
# same-origin from Pages the same files arrive as audio/mpeg. tools/fetch-album.sh
# pulls them and checks them against album.json's sha256.
BASE = "album"

notes = (REF / "NOTES.md").read_text()

# --- parse NOTES.md: sections, per-track description + musical metadata ---
SECTION_RE = re.compile(r"^## (Morning|Afternoon|Dusk|Evening)\s*$")
TRACK_RE = re.compile(r"^### (\d+)\.\s+(.+?)\s+·\s+(\d+:\d\d)\s*$")

sections = []          # [{"name": "Morning", "tracks": [n, ...]}]
descriptions = {}      # n -> prose
musical = {}           # n -> "118 BPM · G Major · 4/4"
current_section = None
current_track = None
lines = notes.splitlines()
i = 0
while i < len(lines):
    line = lines[i]
    ms = SECTION_RE.match(line)
    if ms:
        current_section = ms.group(1)
        sections.append({"name": current_section, "tracks": []})
        current_track = None
        i += 1
        continue
    mt = TRACK_RE.match(line)
    if mt:
        current_track = int(mt.group(1))
        if sections:
            sections[-1]["tracks"].append(current_track)
        i += 1
        continue
    if current_track is not None:
        stripped = line.strip()
        # the musical line is the italic "*118 BPM · G Major · 4/4*"
        mm = re.match(r"^\*(.+?)\*$", stripped)
        if mm and ("BPM" in mm.group(1)):
            musical[current_track] = mm.group(1)
        elif stripped and not stripped.startswith("![") and not stripped.startswith("#"):
            if stripped.startswith("##"):
                pass
            elif current_track not in descriptions:
                descriptions[current_track] = stripped
    i += 1

# --- parse per-track md files for lyrics ---
LYR_RE = re.compile(r"^## ACE-Step 1\.5 Lyrics\s*$", re.M)
CAP_RE = re.compile(r"^## ACE-Step 1\.5 Caption\s*\n(.*?)(?=\n## |\Z)", re.M | re.S)

def parse_lyrics(text):
    """-> list of {section: str|None, lines: [str]}"""
    m = LYR_RE.search(text)
    if not m:
        return []
    body = text[m.end():]
    blocks = []
    cur = {"section": None, "lines": []}
    for raw in body.splitlines():
        s = raw.strip()
        if not s:
            continue
        tag = re.match(r"^\[(.+?)\]$", s)
        if tag:
            if cur["lines"] or cur["section"]:
                blocks.append(cur)
            cur = {"section": tag.group(1), "lines": []}
        else:
            cur["lines"].append(s)
    if cur["lines"] or cur["section"]:
        blocks.append(cur)
    return [b for b in blocks if b["lines"] or b["section"]]

tracks = []
for t in album_json["tracks"]:
    n = t["track"]
    md_file = sorted(CAROLS.glob(f"{n:02d}-*.md"))[0]
    md = md_file.read_text()
    cm = CAP_RE.search(md)
    caption = " ".join(cm.group(1).split()) if cm else ""
    tracks.append({
        "n": n,
        "title": t["title"],
        "duration": t["seconds"],
        "file": t["file"],
        "art": t["art"],
        "sha256": t["sha256"],
        "bytes": t["bytes"],
        "bpm": musical.get(n, ""),
        "description": descriptions.get(n, ""),
        "caption": caption,
        "lyrics": parse_lyrics(md),
    })

# --- side split ---------------------------------------------------------
# A cassette has two sides of equal physical length, so the split point is the
# one that leaves the two sides closest in duration; the shorter side is then
# padded with leader (silence) so both reels run for exactly the same time.
total = sum(t["duration"] for t in tracks)
best_n, best_diff = None, None
for n in range(1, len(tracks)):
    a = sum(t["duration"] for t in tracks[:n])
    diff = abs(total - 2 * a)
    if best_diff is None or diff < best_diff:
        best_n, best_diff = n, diff

a_tracks = tracks[:best_n]
b_tracks = tracks[best_n:]
a_secs = sum(t["duration"] for t in a_tracks)
b_secs = sum(t["duration"] for t in b_tracks)
side_len = max(a_secs, b_secs)

def side(id_, title, subtitle, group, secs):
    return {
        "id": id_,
        "title": title,
        "subtitle": subtitle,
        "tracks": [t["n"] for t in group],
        "musicSeconds": secs,
        "padSeconds": round(side_len - secs, 3),
        "totalSeconds": round(side_len, 3),
    }

sides = [
    side("A", "Side A", "Morning & Afternoon", a_tracks, a_secs),
    side("B", "Side B", "The Forest, Dusk & Evening", b_tracks, b_secs),
]

album = {
    "title": album_json["album"],
    "artist": "The Terminal Snow Elves",
    "tagline": "One winter's day in the elf village from Terminal Snow",
    "blurb": ("One winter's day in the elf village from Terminal Snow, the Omarchy plugin that lets it "
              "snow on your terminal windows. It starts before breakfast with the brooms and shovels and "
              "ends at night with the whole village singing round the tree, the song the elves sing on "
              "your screen. Each song borrows a different sound from ten years of the pop charts, from "
              "stomp-clap folk to funk, synth-pop, neo-soul and gospel, and every one of them is sung by "
              "the village choir and its soloists."),
    "base": BASE,
    "licence": album_json["licence"],
    "made_with": album_json["made_with"],
    "sections": sections,
    "sides": sides,
    "tracks": tracks,
}

out = SITE / "src/data/album.ts"
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(
    "// GENERATED by tools/build-album-data.py — do not edit by hand.\n"
    "// Sources: ~/projects/carols/*.md, .ref/album.json, .ref/NOTES.md\n"
    "import type { Album } from '../types';\n\n"
    "export const album: Album = " + json.dumps(album, indent=2, ensure_ascii=False) + ";\n"
)

print(f"tracks: {len(tracks)}")
print(f"sections: {[(s['name'], s['tracks']) for s in sections]}")
print(f"total duration: {sum(t['duration'] for t in tracks)/60:.1f} min")
for s in sides:
    print(f"  {s['title']}: {s['tracks']} music={s['musicSeconds']/60:.2f}min "
          f"pad={s['padSeconds']/60:.2f}min total={s['totalSeconds']/60:.2f}min")
missing = [t['n'] for t in tracks if not t['description'] or not t['bpm'] or not t['lyrics'] or not t['caption']]
print(f"incomplete tracks: {missing}")
print(f"lyric blocks track1: {len(tracks[0]['lyrics'])}")
print(f"wrote {out}")
