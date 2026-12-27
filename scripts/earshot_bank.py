"""Earshot's sound bank for `mc sound_vault build`: its synth is Python on NumPy.
earshot_bank.py <earshot folder> list      prints every recipe as JSON
earshot_bank.py <earshot folder> render    writes the recipes of {"<id>": "<file.wav>"} on stdin as 16-bit WAVs"""
import json
import os
import sys
import wave

import numpy as np

folder, what = sys.argv[1:]
sys.path.insert(0, os.path.abspath(folder))
from earshot.forge import bank  # noqa: E402

if what == "list":
    print(json.dumps([dict(row) for row in bank.list_sounds()]))
    raise SystemExit
for sound, target in json.load(sys.stdin).items():
    y, meta = bank.render(sound, checks=False)
    y = np.clip(np.asarray(y, dtype=np.float32), -1.0, 1.0)
    part = f"{target}.{os.getpid()}.part"
    with wave.open(part, "wb") as out:
        out.setnchannels(1 if y.ndim == 1 else y.shape[1])
        out.setsampwidth(2)
        out.setframerate(int(meta.get("sr", 48000)))
        out.writeframes(np.round(y * 32767.0).astype("<i2").tobytes())
    os.replace(part, target)
print("{}")
