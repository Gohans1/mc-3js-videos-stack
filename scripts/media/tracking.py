"""The models behind bun run media tapir|track, on frames `mc media` has cut: python tracking.py tapir|track <run folder>
with one JSON object on standard input: {model, threads, frames, queryFrame, points, fps, threshold, classes}.
Each frame's row goes to tracks.jsonl as soon as it is known."""
import json
import sys
from pathlib import Path

import cv2
import numpy as np
import torch


def pictures(out, frames, points):
    """All frames as the 256x256 squares TAPIR reads, and the size they had."""
    resized = np.empty((len(frames), 256, 256, 3), dtype=np.uint8)
    height = width = None
    for i, row in enumerate(frames):
        bgr = cv2.imread(str(out / row["file"]))
        if bgr is None:
            raise ValueError(f"could not read decoded frame {row['file']}")
        if height is None:
            height, width = bgr.shape[:2]
            if any(x >= width or y >= height for x, y in points):
                raise ValueError("query frame/point falls outside the decoded frames")
        resized[i] = cv2.resize(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB), (256, 256))
    return resized, height, width


def tapir(ask, out):
    from tapnet.torch import tapir_model
    frames, points, query = ask["frames"], ask["points"], ask["queryFrame"]
    resized, height, width = pictures(out, frames, points)
    model = tapir_model.TAPIR(pyramid_level=1)
    model.load_state_dict(torch.load(ask["model"], map_location="cpu", weights_only=True))
    model.eval()
    values = torch.from_numpy(resized).float()[None] / 255 * 2 - 1
    del resized
    queries = torch.tensor([[[query, y / height * 256, x / width * 256] for x, y in points]])
    with torch.inference_mode():
        output = model(values, queries)
    tracks = output["tracks"][0].numpy()
    tracks[:, :, 0] *= width / 256
    tracks[:, :, 1] *= height / 256
    visibility = ((1 - torch.sigmoid(output["occlusion"])) * (1 - torch.sigmoid(output["expected_dist"])))[0].numpy()
    for i, frame in enumerate(frames):
        yield {**frame, "points": [{"point": p, "x": float(x), "y": float(y), "visibilityScore": float(visibility[p, i]),
                                   "visible": bool(visibility[p, i] > 0.5)} for p, (x, y) in enumerate(tracks[:, i])]}


def track(ask, out):
    from rfdetr import RFDETRNano
    from trackers import ByteTrackTracker
    model = RFDETRNano(device="cpu", pretrain_weights=ask["model"]).inference(compile=False)
    tracker = ByteTrackTracker(frame_rate=ask["fps"])
    for frame in ask["frames"]:
        image = cv2.cvtColor(cv2.imread(str(out / frame["file"])), cv2.COLOR_BGR2RGB)
        detections = model.predict(image, threshold=ask["threshold"])
        if ask["classes"]:
            detections = detections[np.isin(detections.class_id, ask["classes"])]
        tracked = tracker.update(detections, timestamp=frame["sourceSecond"])
        yield {**frame, "boxes": [{"xyxy": box.tolist(), "classId": int(cls), "score": float(score),
                                  "trackId": int(identity) if identity >= 0 else None}
                                 for box, cls, score, identity in zip(tracked.xyxy, tracked.class_id, tracked.confidence, tracked.tracker_id)]}


if __name__ == "__main__":
    out = Path(sys.argv[2])
    ask = json.loads(sys.stdin.buffer.read())
    try:
        torch.set_num_threads(ask["threads"])
        torch.manual_seed(0)
        with (out / "tracks.jsonl").open("w", encoding="utf-8") as stream:
            for row in {"tapir": tapir, "track": track}[sys.argv[1]](ask, out):
                stream.write(json.dumps(row, allow_nan=False) + "\n")
                stream.flush()
    except Exception as error:
        raise SystemExit(str(error)) from error
