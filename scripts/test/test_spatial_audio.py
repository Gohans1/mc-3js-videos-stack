from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

import numpy as np

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SOUND = os.path.join(REPO_ROOT, "dist", "bin", "sound.exe")


class TestMixEndToEnd(unittest.TestCase):
    def _write_wav(self, path: str, samples: np.ndarray, sr: int = 48000) -> None:
        from scipy.io import wavfile
        os.makedirs(os.path.dirname(path), exist_ok=True)
        wavfile.write(path, sr, np.asarray(samples, dtype=np.float32))

    def _read_wav_f32(self, path: str) -> tuple[int, np.ndarray]:
        from scipy.io import wavfile
        sr, data = wavfile.read(path)
        arr = data.astype(np.float32) / float(max(abs(np.iinfo(data.dtype).min), np.iinfo(data.dtype).max)) if np.issubdtype(data.dtype, np.integer) else data.astype(np.float32)
        return int(sr), arr

    def test_mix_spatial_hold_reverb_occlusion_and_timing_keyfiles(self) -> None:
        sr = 48000
        with tempfile.TemporaryDirectory(prefix="mix-spatial-e2e-") as tmp:
            root = Path(tmp)
            tl = root / "src/timeline"
            tl.mkdir(parents=True)
            (root / "package.json").write_text(json.dumps({
                "name": "spatial-fixture",
                "live-studio": {"duration": 5.0, "soundVault": False, "chrome": "no-chrome.exe", "keyFiles": {"src/timeline/objects.json": "placed"}},
            }), encoding="utf8")
            (root / "src/edit.json").write_text('{"end":5}', encoding="utf8")
            (tl / "cam.json").write_text(json.dumps([
                {"t": 0.0, "p": [0, 1.6, 5], "l": [0, 1.6, 0], "wave": 0},
                {"t": 5.0, "p": [0, 1.6, 5], "l": [0, 1.6, 0], "wave": 0},
            ]), encoding="utf8")
            (tl / "timing.json").write_text('{"speeds":[{"from":0,"to":2,"rate":2}],"freezes":[{"at":1,"duration":1,"frame":0.5}]}', encoding="utf8")
            (tl / "objects.json").write_text(json.dumps({
                "mob": {"keys": [{"t": 0, "at": [-8, 1.6, 5], "ease": "linear"}, {"t": 1, "at": [-8, 1.6, 5], "ease": "linear"}, {"t": 2, "at": [8, 1.6, 5]}]},
            }), encoding="utf8")
            tone = 0.5 * np.sin(2.0 * np.pi * 520.0 * np.arange(int(2.2 * sr)) / sr)
            self._write_wav(str(root / "sound/sfx/tone.wav"), np.column_stack((tone, tone)), sr)
            ir_t = np.arange(int(0.5 * sr)) / sr
            custom_ir = np.random.default_rng(7).normal(0, 1, (len(ir_t), 2)) * np.exp(-6 * ir_t)[:, None]
            self._write_wav(str(root / "assets/ir/custom.wav"), custom_ir, sr)
            (tl / "audio.json").write_text(json.dumps({
                "beds": [],
                "sfx": [{"at": 0.1, "name": "tone", "gain": -6, "reverb": {"space": "assets/ir/custom.wav", "wet": 0.3}, "spatial": {"target": "mob", "refDistance": 2, "maxDistance": 40}}],
            }), encoding="utf8")
            res = subprocess.run([SOUND, "mix", "--raw", "sound/out.wav"], cwd=root, capture_output=True, text=True)
            self.assertEqual(res.returncode, 0, res.stderr)
            out_sr, out = self._read_wav_f32(str(root / "sound/out.wav"))
            self.assertEqual(out_sr, 48000)
            rms = lambda a, b, ch: float(np.sqrt(np.mean(out[int(a * sr) : int(b * sr), ch] ** 2)))
            self.assertGreater(rms(0.55, 1.35, 0), rms(0.55, 1.35, 1) * 1.5)
            self.assertGreater(rms(1.85, 2.20, 1), rms(1.85, 2.20, 0) * 1.5)

            (tl / "audio.json").write_text(json.dumps({"beds": [], "sfx": [{"at": 0.2, "name": "tone", "reverb": {"space": "../outside.wav"}}]}))
            self.assertNotEqual(subprocess.run([SOUND, "mix"], cwd=root, capture_output=True).returncode, 0)

    def test_mix_tracks_scene_actor_through_retimed_frames_and_exclusive_end(self) -> None:
        chrome = next(
            (p for p in [os.environ.get("CHROME"), str(Path(REPO_ROOT) / "vault/tools/chrome-headless-shell/chrome-headless-shell.exe"), shutil.which("chromium"), shutil.which("google-chrome")] if p and Path(p).is_file()),
            None,
        )
        if chrome is None:
            self.skipTest("Chrome binary required for scene anchor sampling")
        sr = 48000
        with tempfile.TemporaryDirectory(prefix="mix-scene-anchor-", ignore_cleanup_errors=True) as folder:
            root = Path(folder)
            tl = root / "src/timeline"
            tl.mkdir(parents=True)
            (root / "package.json").write_text(json.dumps({"name": "scene-anchor", "live-studio": {"chrome": chrome, "soundVault": False, "timingTimeline": "src/timeline/timing.json"}}), encoding="utf8")
            (root / "src/edit.json").write_text('{"end":2}', encoding="utf8")
            (tl / "timing.json").write_text('{"speeds":[{"from":0,"to":0.8,"rate":2}]}', encoding="utf8")
            (root / "src/scene.ts").write_text("""
import { Object3D, PerspectiveCamera, Scene } from "three";
export const DURATION = 2; export const SHOTS = [{ t: 0 }]; export const SHOTS_OUT = SHOTS;
export function buildScene() {
  const scene = new Scene(), actor = new Object3D(), camera = new PerspectiveCamera();
  camera.position.set(0, 1.6, 5); camera.lookAt(0, 1.6, 0); scene.add(actor);
  return Object.assign((t) => { actor.position.set(12 * (t - 1), 1.6, 5); }, { tools: { scene, camera, objects: [[actor, "Elon"]] } });
}
""", encoding="utf8")
            samples = 0.25 * np.sin(2 * np.pi * 440 * np.arange(2 * sr) / sr)
            self._write_wav(str(root / "sound/sfx/tone.wav"), np.column_stack((samples, samples)), sr)
            (tl / "audio.json").write_text(json.dumps({"beds": [], "sfx": [{"at": 0, "name": "tone", "gain": -6, "spatial": {"target": "elon", "refDistance": 4}}]}), encoding="utf8")
            run = subprocess.run([SOUND, "mix", "--raw", "sound/out.wav"], cwd=root, capture_output=True, text=True, timeout=120)
            self.assertEqual(run.returncode, 0, run.stderr)
            rate, out = self._read_wav_f32(str(root / "sound/out.wav"))
            l1, r1 = np.mean(out[int(0.15 * rate):int(0.35 * rate)] ** 2, axis=0)
            self.assertGreater(l1, r1 * 4)


if __name__ == "__main__":
    unittest.main()
