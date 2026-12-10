"""Word timings for voice takes with Cohere Transcribe 2 Nano (GPU, or CPU), plus the pitch range of each take as a rough
check that the acting is not flat. Run through bun run voice:align in a film (ASR_PYTHON, INSTALL.md the ASR row).
Writes FILE.words.json beside each take. Unprimed on purpose: no script is given, so a mumbled word shows up as wrong text."""
from __future__ import annotations

import json
import math
import os
import re
import subprocess
import sys
import warnings
from pathlib import Path

for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        _stream.reconfigure(encoding="utf-8", errors="replace")

MODEL_ID = "CohereLabs/cohere-transcribe-2.0-nano"
MODEL_REVISION = "5c711e69110b7a9759876fe2e1ad4d831ab7bdc8"
LANGS = ("ar", "de", "el", "en", "es", "fr", "it", "ja", "ko", "nl", "pl", "pt", "vi", "zh")
SAMPLE_RATE = 16000

HELP = f"""Writes word timings (FILE.words.json) beside each audio take with {MODEL_ID}.
Usage: words.py [--lang <code>] <audio-file> [<audio-file> ...]
Options:
  --lang <code>   Language for all files (else ASR_LANGS / src/edit.json / en): {" ".join(LANGS)}
  -h, --help      Show this help and exit
Environment:
  ASR_LANGS    Optional JSON object mapping audio path -> language code
  ASR_DEVICE   cuda or cpu (auto-detected if unset)
"""

_VIET_RE = re.compile(
    r"[ăâđêôơưĂÂĐÊÔƠƯáàãíìĩóòõúùũýỳỹÁÀÃÍÌĨÓÒÕÚÙŨÝỲỸ\u1EA0-\u1EF9]|[\u0306\u0309\u031B\u0323]"
)
_AUDIO_TAG_RE = re.compile(r"\[[^\]\r\n]{1,400}\]")


def _normalize_lang(code: object) -> str | None:
    if not isinstance(code, str):
        return None
    base = code.strip().lower().split("-")[0].split("_")[0]
    return base if base.isalpha() and 2 <= len(base) <= 3 else None


def _parse_args(argv: list[str]) -> tuple[str | None, list[str]]:
    if "-h" in argv or "--help" in argv or (argv and argv[0] == "help"):
        print(HELP.rstrip())
        sys.exit(0)
    forced_lang: str | None = None
    files: list[str] = []
    i = 0
    while i < len(argv):
        arg = argv[i]
        if arg == "--":
            files.extend(argv[i + 1 :])
            break
        if arg.startswith("-") and len(arg) > 1:
            if "=" in arg:
                sys.stderr.write(
                    f"write {arg.replace('=', ' ', 1)}: a space between an option and its value, not =\n"
                )
                sys.exit(2)
            if arg == "--lang":
                if i + 1 >= len(argv) or (argv[i + 1].startswith("-") and len(argv[i + 1]) > 1):
                    sys.stderr.write("--lang needs a value: --lang <code> (--help for everything)\n")
                    sys.exit(2)
                lang = _normalize_lang(argv[i + 1])
                if lang not in LANGS:
                    sys.stderr.write(f"invalid --lang {argv[i + 1]!r}: one of {' '.join(LANGS)}\n")
                    sys.exit(2)
                forced_lang = lang
                i += 2
                continue
            sys.stderr.write(
                f"unknown option {arg}: this command takes --lang <code> (--help for everything)\n"
            )
            sys.exit(2)
        files.append(arg)
        i += 1
    if not files:
        sys.stderr.write("need at least one audio file (--help for everything)\n")
        sys.exit(2)
    return forced_lang, files


def _load_lang_map() -> dict[str, str]:
    raw = os.environ.get("ASR_LANGS")
    if not raw:
        return {}
    try:
        parsed = json.loads(raw)
    except Exception:
        return {}
    if not isinstance(parsed, dict):
        return {}
    out: dict[str, str] = {}
    for k, v in parsed.items():
        lang = _normalize_lang(v)
        if isinstance(k, str) and lang:
            out[os.path.normcase(os.path.abspath(k))] = lang
    return out


def _lang_from_edit_json(audio_path: Path) -> str | None:
    resolved = audio_path.resolve()
    if resolved.parent.name != "takes" or resolved.parent.parent.name != "voice":
        return None
    edit_file = resolved.parent.parent.parent / "src" / "edit.json"
    if not edit_file.is_file():
        return None
    try:
        takes = json.loads(edit_file.read_text(encoding="utf-8-sig")).get("takes")
    except Exception:
        return None
    if not isinstance(takes, list):
        return None
    stem = resolved.stem
    matched: dict | None = None
    best_len = -1
    for take in takes:
        if not isinstance(take, dict) or not isinstance(take.get("id"), str):
            continue
        tid = take["id"]
        if stem == tid or (
            len(tid) > best_len
            and any(stem.startswith(f"{tid}{sep}") for sep in (".", "_", "-"))
        ):
            matched = take
            best_len = len(tid)
    if not matched:
        return None
    explicit = _normalize_lang(matched.get("language"))
    if explicit:
        return explicit
    text = matched.get("text")
    if isinstance(text, str):
        clean = _AUDIO_TAG_RE.sub(" ", text)
        if _VIET_RE.search(clean):
            return "vi"
    return None


def _validate_paths(audio_arg: str) -> None:
    src = Path(audio_arg)
    if not src.exists():
        raise FileNotFoundError(f"audio file not found: {audio_arg}")
    if src.is_symlink() or not src.is_file():
        raise ValueError(f"not a regular audio file: {audio_arg}")
    dst = Path(f"{audio_arg}.words.json")
    if dst.is_symlink():
        raise ValueError(f"refusing to overwrite symlink: {dst}")


def _write_json_atomic(path: Path, data: dict[str, object]) -> None:
    if path.is_symlink():
        raise ValueError(f"refusing to overwrite symlink: {path}")
    tmp = path.with_name(f".{path.name}.{os.getpid()}.part")
    payload = json.dumps(data, indent=1, allow_nan=False, ensure_ascii=False)
    try:
        with open(tmp, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(payload)
        os.replace(tmp, path)
    except Exception:
        tmp.unlink(missing_ok=True)
        raise


def _pitch_spread_st(np_mod: object, audio: object, sr: int = SAMPLE_RATE, hop: int = 640) -> list[float]:
    n = int(len(audio))
    lo, hi = sr // 300, sr // 70
    if n < hop or hi <= lo:
        return [0.0, 0.0]
    f0: list[float] = []
    for i in range(0, n - hop + 1, hop):
        frame = audio[i : i + hop]
        if not np_mod.all(np_mod.isfinite(frame)):
            continue
        x = frame.astype(np_mod.float64) - float(frame.mean())
        if math.sqrt(float((x * x).mean())) < 0.02:
            continue
        ac = np_mod.correlate(x, x, "full")[hop - 1 :]
        if ac[0] <= 0:
            continue
        lag = lo + int(np_mod.argmax(ac[lo:hi]))
        if ac[lag] > 0.3 * ac[0]:
            f0.append(sr / lag)
    if not f0:
        return [0.0, 0.0]
    med = float(np_mod.median(f0))
    if not math.isfinite(med) or med <= 0:
        return [0.0, 0.0]
    st = 12.0 * np_mod.log2(np_mod.array(f0, dtype=np_mod.float64) / med)
    return [round(float(np_mod.percentile(st, 10)), 1), round(float(np_mod.percentile(st, 90)), 1)]


def _load_audio(np_mod: object, path: str) -> object:
    run = subprocess.run(
        ["ffmpeg", "-nostdin", "-v", "error", "-i", path, "-ac", "1", "-ar", str(SAMPLE_RATE), "-f", "f32le", "-"],
        capture_output=True,
    )
    if run.returncode != 0:
        raise ValueError(f"ffmpeg could not decode it: {run.stderr.decode(errors='replace').strip()[-300:]}")
    audio = np_mod.frombuffer(run.stdout, dtype=np_mod.float32)
    if len(audio) == 0:
        raise ValueError("decoded audio is empty (0 samples)")
    return np_mod.nan_to_num(audio, nan=0.0, posinf=0.0, neginf=0.0)


def _words_from_chunks(chunks: list[dict[str, object]]) -> list[dict[str, object]]:
    words: list[dict[str, object]] = []
    for chunk in chunks:
        text = str(chunk.get("text") or "").strip()
        if not text:
            continue
        start, end = chunk["timestamp"]
        s = round(max(0.0, float(start)), 3)
        words.append({"w": text, "s": s, "e": round(max(s, float(end)), 3)})
    return words


def main() -> None:
    forced_lang, files = _parse_args(sys.argv[1:])
    lang_map = _load_lang_map()

    def resolve_lang(path_str: str) -> str:
        key = os.path.normcase(os.path.abspath(path_str))
        return lang_map.get(key) or forced_lang or _lang_from_edit_json(Path(path_str)) or "en"

    valid_files: list[tuple[str, str]] = []
    failed = 0
    for f in files:
        try:
            _validate_paths(f)
            lang = resolve_lang(f)
            if lang not in LANGS:
                raise ValueError(f"{MODEL_ID} cannot hear language {lang!r}; it hears {' '.join(LANGS)}")
            valid_files.append((f, lang))
        except Exception as exc:
            sys.stderr.write(f"error {Path(f).name or f}: {exc}\n")
            failed += 1

    if not valid_files:
        sys.exit(1)

    import numpy as np

    lab_root = Path(os.environ.get("THREEJS_LAB") or "E:/threejs_lab")
    if lab_root.exists():
        os.environ.setdefault("HF_HOME", str(lab_root / ".hf"))
    os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS", "1")
    os.environ.setdefault("HF_HUB_DISABLE_PROGRESS_BARS", "1")
    warnings.filterwarnings("ignore", message=r".*forced_align has been deprecated")
    import torch
    from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor

    device = os.environ.get("ASR_DEVICE") or ("cuda" if torch.cuda.is_available() else "cpu")
    processor = AutoProcessor.from_pretrained(MODEL_ID, revision=MODEL_REVISION)
    model = AutoModelForSpeechSeq2Seq.from_pretrained(
        MODEL_ID,
        revision=MODEL_REVISION,
        dtype=torch.float16 if device == "cuda" else torch.float32,
        device_map=device,
        use_kernels=False,
    ).eval()

    for f, lang in valid_files:
        try:
            _validate_paths(f)
            audio = _load_audio(np, f)
            inputs = processor.apply_transcription_request(audio, language=lang).to(model.device, dtype=model.dtype)
            with torch.inference_mode():
                generated = model.generate(**inputs, return_alignment_logits=True)
            timed = processor.align_word_timestamps(
                processor.decode(generated.sequences, skip_special_tokens=True),
                generated.alignment_logits,
                inputs["attention_mask"],
                language=lang,
                audio_chunk_index=inputs["audio_chunk_index"],
            )[0]
            if timed.get("alignment_error") or timed.get("unaligned_words"):
                raise ValueError(f"{len(timed.get('unaligned_words') or [])} words could not be timed: {timed.get('alignment_error')}")
            words = _words_from_chunks(timed["chunks"])
            if not words:
                raise ValueError("no words heard (audio may be silent or unintelligible)")
            info = {
                "text": " ".join(str(w["w"]) for w in words),
                "dur": round(float(len(audio) / SAMPLE_RATE), 2),
                "pitch_p10_p90_st": _pitch_spread_st(np, audio),
                "words": words,
            }
            _write_json_atomic(Path(f"{f}.words.json"), info)
            print(f"  aligned {Path(f).name}: {len(words)} words", flush=True)
            print(Path(f).name, info["dur"], info["pitch_p10_p90_st"], "|", info["text"], flush=True)
        except Exception as exc:
            sys.stderr.write(f"error {Path(f).name or f}: {exc}\n")
            failed += 1

    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
