"""The models behind bun run media beat|vad|melody|separate|locate|effects. `mc media` decodes the sound and calls
python audio_sdk.py <tool> <input.wav> <run folder> with one JSON object on standard input:
{start, model, config, threads, queries, threshold, tail, layout}. The answer goes to details.json in that folder."""
import json
import sys
from pathlib import Path


def note_rows(notes, start):
    return [{"start": start + float(n[0]), "end": start + float(n[1]),
             "midiPitch": int(n[2]), "amplitude": float(n[3]),
             "pitchBends": [int(value) for value in n[4]] if n[4] is not None else None} for n in notes]


def beat(ask, audio, rate, wav, out):
    from beat_this.inference import Audio2Beats
    tracker = Audio2Beats(checkpoint_path=ask["model"], device="cpu", float16=False, **ask["config"])
    beats, downbeats = tracker(audio[:, 0], rate)
    return {"beats": [ask["start"] + float(t) for t in beats], "downbeats": [ask["start"] + float(t) for t in downbeats]}


def vad(ask, audio, rate, wav, out):
    import sherpa_onnx as sherpa
    settings = sherpa.VadModelConfig()
    settings.silero_vad.model = ask["model"]
    settings.sample_rate, settings.num_threads = rate, ask["threads"]
    for key, value in ask["config"].items():
        setattr(settings.silero_vad, key, value)
    detector = sherpa.VoiceActivityDetector(settings, buffer_size_in_seconds=30)
    segments = []

    def drain():
        while not detector.empty():
            segment = detector.front
            segments.append({"start": ask["start"] + segment.start / rate,
                             "end": ask["start"] + min((segment.start + len(segment.samples)) / rate, len(audio) / rate)})
            detector.pop()
            (out / "speech.json").write_text(json.dumps(segments))

    for offset in range(0, len(audio), settings.silero_vad.window_size):
        detector.accept_waveform(audio[offset:offset + settings.silero_vad.window_size, 0])
        drain()
    detector.flush()
    drain()
    return {"speech": segments}


def melody(ask, audio, rate, wav, out):
    import numpy as np
    from basic_pitch.inference import predict
    outputs, midi, notes = predict(wav, **({"model_or_model_path": ask["model"]} if ask["model"] else {}), **ask["config"])
    midi.write(str(out / "melody.mid"))
    np.savez_compressed(out / "model-output.npz", **outputs)
    return {"notes": note_rows(notes, ask["start"])}


def effects(ask, audio, rate, wav, out):
    import numpy as np
    import pedalboard
    import soundfile as sf
    board = []
    for plugin in ask["config"]:
        cls = getattr(pedalboard, plugin["name"], None)
        if not isinstance(cls, type) or not issubclass(cls, pedalboard.Plugin):
            raise ValueError(f"unknown Pedalboard plugin: {plugin['name']}")
        board.append(cls(**plugin.get("parameters", {})))
    frames = len(audio) + round(ask["tail"] * rate)
    # Pedalboard infers channels from the smaller axis, including when the buffer is very short.
    padded = np.pad(audio.T, ((0, 0), (0, max(frames, audio.shape[1] + 1) - len(audio))))
    processed = pedalboard.Pedalboard(board)(padded, rate, reset=True)[:, :frames]
    named = ask["layout"] in ("mono", "stereo")
    sf.write(out / "effect.wav", processed.T, rate, subtype="PCM_24", **({"format": "WAVEX"} if named else {}))
    return {"audio": "effect.wav", "tailSeconds": ask["tail"], "verification": "effect rendering; inspect audio for intent and artifacts"}


def separate(ask, audio, rate, wav, out):
    from audio_separator.separator import Separator
    model = Path(ask["model"])
    separator = Separator(model_file_dir=str(model.parent), output_dir=str(out), sample_rate=rate, **ask["config"])
    separator.load_model(model.name)
    stems = separator.separate(str(wav))
    if not stems:
        raise ValueError("separator returned no stems; the requested stem may be unavailable for this model")
    return {"stems": stems}


def locate(ask, audio, rate, wav, out):
    import numpy as np
    import torch
    from transformers import AutoProcessor, PeAudioFrameLevelModel
    processor = AutoProcessor.from_pretrained(ask["model"], local_files_only=True)
    network = PeAudioFrameLevelModel.from_pretrained(ask["model"], local_files_only=True, dtype=torch.float32).eval()
    inputs = {**processor.feature_extractor(audio[:, 0], sampling_rate=rate, return_tensors="pt"),
              **processor.tokenizer(ask["queries"], padding=True, return_tensors="pt")}
    with torch.inference_mode():
        logits = network(**inputs).logits_audio_text[0].float().cpu().numpy()
    np.savez_compressed(out / "raw-logits.npz", logits=logits)
    return {"logits": logits.tolist()}


if __name__ == "__main__":
    tool, wav, out = sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3])
    ask = json.loads(sys.stdin.buffer.read())
    try:
        import soundfile
        audio, rate = soundfile.read(wav, dtype="float32", always_2d=True)
        if tool in ("beat", "locate", "separate"):
            import torch
            torch.set_num_threads(ask["threads"])
        tools = {"beat": beat, "vad": vad, "melody": melody, "effects": effects, "separate": separate, "locate": locate}
        (out / "details.json").write_text(json.dumps(tools[tool](ask, audio, rate, wav, out), allow_nan=False), encoding="utf-8")
    except Exception as error:
        raise SystemExit(str(error)) from error
