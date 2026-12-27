"""The tempo and the beats of a finished clip, by librosa. `mc sound:beats` calls it: python beats.py <clip.wav> <seconds>"""
import json
import sys

import librosa
import numpy as np

clip, duration = sys.argv[1], float(sys.argv[2])
samples, rate = librosa.load(clip, sr=22050, mono=True)
if len(samples) == 0:
    print(json.dumps({"bpm": 0.0, "beats": []}))
    raise SystemExit
tempo, beats = librosa.beat.beat_track(y=samples, sr=rate, hop_length=256, units="time")
print(json.dumps({"bpm": round(float(np.asarray(tempo).reshape(-1)[0]), 2), "beats": [round(float(t), 4) for t in beats if 0 <= t < duration]}))
