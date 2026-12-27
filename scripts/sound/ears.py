"""Earshot's models for `bun run mix match-ref`, whose program is blood/cmd/sound/match. Runs in Earshot's own Python, because
the CLAP model exists only there. Each line on stdin is one question, each line on stdout its answer:
  {"open": [files]}                          -> {"model": [...], "ids": [...], "duration": seconds of the first file}
  {"like": file, "from", "to", "pool": [..], "name"}  -> {"scores": [cosine of each pool file to that part of the file]}
  {"measure": file, "from", "to"}            -> {"silent": bool, "peakAt", "peak": dBTP, "duration"}
A fault answers {"error": why}. The only argument is how many seconds it may live."""
import json
import os
import sys
import threading

LATE = 124
vectors = {}


def answer(ask):
    from earshot import api, audio, config, vocab

    if files := ask.get("open"):
        return {"model": [config.CLAP_MODEL, config.CLAP_REVISION, config.PRECISION], "ids": [audio.file_id(f) for f in files],
                "duration": audio.duration(files[0])}
    if file := ask.get("measure"):
        got = api.measure(file, start=ask.get("from"), end=ask.get("to"), light=True)
        return {"silent": got.get("digital_silence_frac", 1) >= 1, "peakAt": got.get("peak_at"), "peak": got.get("true_peak_dbtp"),
                "duration": got.get("duration")}
    missing = [f for f in ask["pool"] if f not in vectors]
    for i in range(0, len(missing), 24):
        batch = missing[i:i + 24]
        vectors.update(zip(batch, vocab.embed_files(batch)))
        print(f"{ask['name']}: {i + len(batch)}/{len(missing)} candidates ready", file=sys.stderr, flush=True)
    target = vocab.embed_file(ask["like"], start=ask["from"], end=ask["to"])
    return {"scores": [float(vectors[f] @ target) for f in ask["pool"]]}


threading.Timer(float(sys.argv[1]), lambda: os._exit(LATE)).start()
for line in sys.stdin:
    try:
        out = answer(json.loads(line))
    except Exception as e:  # noqa: BLE001
        out = {"error": str(e) or type(e).__name__}
    print(json.dumps(out), flush=True)
os._exit(0)
