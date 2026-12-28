"""The text reader behind `bun run media ocr`: RapidOCR on CPU, one JSON line a time over standard input and output.
It first says its versions, then takes {config, params} and answers {modelRoot}. After that each {image} is answered with
{text: [{text, score, box}], secondsElapsed, config}, boxes in the image's own pixels. {error} ends it."""
import importlib.metadata
import json
import os
import sys
import time

answers = os.fdopen(os.dup(1), "w", encoding="utf-8")
os.dup2(2, 1)  # What the packages print goes to the log.


def say(answer):
    print(json.dumps(answer), file=answers, flush=True)


try:
    say({"version": importlib.metadata.version("rapidocr"), "onnxruntime": importlib.metadata.version("onnxruntime")})
    ask = json.loads(sys.stdin.readline())
    from omegaconf import OmegaConf
    from rapidocr import RapidOCR
    engine = RapidOCR(config_path=ask["config"], params=ask["params"])
    say({"modelRoot": str(engine.cfg.Global.model_root_dir)})
    for line in sys.stdin:
        started = time.monotonic()
        read = engine(json.loads(line)["image"])
        boxes = read.boxes if read.boxes is not None else ()
        text = [{"text": words, "score": float(score), "box": box.tolist()}
                for words, score, box in zip(read.txts or (), read.scores or (), boxes)]
        say({"text": text, "secondsElapsed": round(time.monotonic() - started, 4),
             "config": OmegaConf.to_container(engine.cfg, resolve=True, enum_to_str=True)})
except Exception as error:
    say({"error": str(error)})
