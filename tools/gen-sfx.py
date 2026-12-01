#!/usr/bin/env python3
"""Generate the mechanical sound effects for the tape deck UI via ElevenLabs."""
import json
import subprocess
import urllib.error
import urllib.request
from pathlib import Path

OUT = Path.home() / "projects/terminal-snow-carols/public/sfx"
OUT.mkdir(parents=True, exist_ok=True)

token = subprocess.run(
    ["op", "item", "get", "bhmf5olx4nvf37mpcsiyjy3odi", "--vault", "Hermes Agent",
     "--fields", "credential", "--reveal"],
    capture_output=True, text=True, check=True
).stdout.strip()

SFX = [
    ("insert", "A plastic cassette tape pushed into a retro cassette deck and clicking home, "
               "a dry mechanical clack, close perspective, no music, no reverb tail", 2.0),
    ("play", "A chunky mechanical transport key on a vintage cassette deck pressed down hard, "
             "a solid satisfying clunk, close and dry, no music", 1.5),
    ("stop", "A vintage cassette deck transport key releasing with a mechanical clack, "
             "dry and close, no music", 1.5),
    ("eject", "A cassette tape springing out of a retro deck with a plastic mechanical clack, "
              "close and dry, no music", 2.0),
    ("flip", "A cassette tape being flipped over by hand, plastic shell handling noise, "
             "a short dry mechanical shuffle, no music", 2.0),
]

for name, prompt, dur in SFX:
    req = urllib.request.Request(
        "https://api.elevenlabs.io/v1/sound-generation",
        data=json.dumps({
            "text": prompt,
            "duration_seconds": dur,
            "prompt_influence": 0.55,
            "loop": False,
        }).encode(),
        headers={"xi-api-key": token, "Content-Type": "application/json"},
        method="POST",
    )
    dest = OUT / f"{name}.mp3"
    try:
        with urllib.request.urlopen(req, timeout=90) as resp:
            data = resp.read()
            dest.write_bytes(data)
            print(f"{name:8s} OK {resp.status} {len(data):>7d} bytes -> {dest.name}")
    except urllib.error.HTTPError as e:
        print(f"{name:8s} HTTP {e.code}: {e.read().decode(errors='replace')[:300]}")
    except Exception as e:
        print(f"{name:8s} ERROR {type(e).__name__}: {e}")

token = None
print("done")
