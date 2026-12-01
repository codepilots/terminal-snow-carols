# Terminal Snow Village — tape deck

A retro cassette player for [*Terminal Snow Village*](https://github.com/codepilots/omarchy-terminal-snow/releases/tag/album-1),
the 12-track elf carol album from **Terminal Snow**, the Omarchy plugin that lets it snow on your terminal windows.

Put the cassette in, press play, and watch the tape wind from one reel to the other.

**Live:** https://codepilots.github.io/terminal-snow-carols/

## What it does

- **A 3D cassette deck** (three.js / react-three-fiber). The cassette hovers above the well
  until you put it in, then drops in and levels out.
- **Mechanical noises** — an insert clunk, the transport keys, the eject. Generated with
  ElevenLabs' sound-generation API and normalised to a common loudness.
- **Tape that actually winds.** Each reel's tape pack is sized from the area of tape wound onto
  it, so the pack radius follows a real area-conserving curve rather than a linear animation.
  Reels spin at a constant *linear* tape speed, so the full reel turns slower than the empty one.
- **Two sides, balanced with leader.** A cassette holds the same length of tape on each side, so
  the album is split at the point that leaves the two sides closest in duration, and the shorter
  side is padded with blank leader:

  | Side | Tracks | Music | Leader | Total |
  |------|--------|-------|--------|-------|
  | A | 1–6 · Morning & Afternoon | 29:45 | 0:30 | 30:15 |
  | B | 7–12 · The Forest, Dusk & Evening | 30:15 | — | 30:15 |

  Both sides are 30:15 of tape, so the reels start and finish in the same positions. The leader is
  visible: the reels keep turning through the blank tape at the end of side A.
- **Auto-reverse**, like a deck that has it: when a side ends, the cassette flips and the other
  side starts. Toggle it off to stop instead.
- **Counter, VU meters, transport keys**, plus keyboard shortcuts (`space`, `←`/`→`, `n`/`p`).
- Track list for the current side, with per-track notes, lyrics and MP3 downloads.

## Where the audio lives

The album audio and artwork ship **with this site**, under `public/album/`, and are fetched
by `tools/fetch-album.sh` from the album's release on the Terminal Snow repo, verifying every
file against the canonical `sha256` in `album.json`.

They are deliberately not streamed from the release at runtime. Release assets are served as
`application/octet-stream` with `content-disposition: attachment`, and **iOS Safari refuses to
play a media element served that way**. Served same-origin from GitHub Pages the identical
files arrive as `audio/mpeg`, so the player works on a phone. Cost: ~64 MB in the repo.

## Data pipeline

`src/data/album.ts` is **generated**, not hand-written:

```
tools/build-album-data.py
```

It reads the canonical sources and emits the typed album data:

- `~/projects/carols/NN-*.md` — per-track lyrics and style captions
- the release's `album.json` — durations, filenames, checksums
- the release's `NOTES.md` — track descriptions, BPM/key/time signature, side groupings

It also computes the side split and the leader padding described above. Re-run it after the album
changes rather than editing the generated file.

## Sound effects

```
tools/gen-sfx.py        # ElevenLabs sound generation -> public/sfx/
```

## Running it

```bash
npm install
npm run dev            # local development
npm run build          # production build into dist/
npm run preview        # serve the production build
```

## Deploying

Push to `main`. `.github/workflows/deploy.yml` builds the site and publishes it to GitHub Pages.

## Credits

The album — music, words, artwork and notes — is from **Terminal Snow** and is MIT licensed, like
the rest of the plugin. Lyrics by Gemini 4 Neon (Google); music and vocals by ACE-Step 1.5 run
locally; artwork by OpenAI GPT Image 2. See the
[album notes](https://github.com/codepilots/omarchy-terminal-snow/releases/tag/album-1) for the
full account.

The deck's studio lighting uses the **studio_small_03** HDRI from
[Poly Haven](https://polyhaven.com/a/studio_small_03), which is CC0. Surface detail (brushed
aluminium, moulded plastic, chrome, dust) is generated procedurally at load in
`src/scene/surfaceTextures.ts` — no texture downloads.

This player is MIT licensed too.
