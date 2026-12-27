"""OpenTimelineIO handoff for bun run media timeline: python timeline.py <checked .json or .otio> <run folder>.
It writes timeline.otio and details.json. Frame ranges, references and metadata only; no scene code is rendered."""
import json
import sys
from pathlib import Path

import opentimelineio as otio

source, out = Path(sys.argv[1]), Path(sys.argv[2])
if source.suffix.lower() == ".otio":
    timeline = otio.adapters.read_from_file(str(source))
else:
    data = json.loads(source.read_text(encoding="utf-8"))
    timeline = otio.schema.Timeline(name=data.get("name", "Media handoff"), metadata=data.get("metadata", {}))
    rt, tr = otio.opentime.RationalTime, otio.opentime.TimeRange
    for item in data["tracks"]:
        track = otio.schema.Track(name=item.get("name", ""), kind=item.get("kind", "Video"), metadata=item.get("metadata", {}))
        timeline.tracks.append(track)
        for row in item["clips"]:
            about = {"name": row.get("name", ""), "metadata": row.get("metadata", {}),
                     "source_range": tr(rt(row.get("start", 0), data["fps"]), rt(row["duration"], data["fps"]))}
            if row.get("gap"):
                track.append(otio.schema.Gap(**about))
            else:
                track.append(otio.schema.Clip(**about, media_reference=otio.schema.ExternalReference(target_url=row["url"])))
path = out / "timeline.otio"
otio.adapters.write_to_file(timeline, str(path))
loaded = otio.adapters.read_from_file(str(path))
if otio.adapters.write_to_string(timeline, "otio_json") != otio.adapters.write_to_string(loaded, "otio_json"):
    raise SystemExit("OTIO roundtrip changed data")
(out / "details.json").write_text(json.dumps({"durationSeconds": loaded.duration().to_seconds()}), encoding="utf-8")
