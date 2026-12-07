from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
sys.path.insert(0, os.path.join(REPO_ROOT, "scripts", "sound"))

import ir
import spatial


class TestSpatialAudioParity(unittest.TestCase):
    def test_ir_spatial_camera_and_placed_parity_with_typescript(self) -> None:
        script = r"""
import { generateImpulseResponse, REVERB_SPACES } from "./packages/live-studio/app/sound/ir.ts";
import { computeSpatialParams } from "./packages/live-studio/app/sound/spatial.ts";
import { cameraAt } from "./packages/film-stage/src/camera.ts";
import { poseAt } from "./packages/mc-assets/src/placed-math.ts";

const irOut: Record<string, any> = {};
for (const space of REVERB_SPACES) {
  const res = generateImpulseResponse(space, 48000);
  const idx = [0, 500, 10000, Math.min(res.left.length - 1, 45000)].filter((i) => i < res.left.length);
  irOut[space] = {
    length: res.left.length,
    sumSqL: res.left.reduce((a, b) => a + b * b, 0),
    samplesL: idx.map((i) => res.left[i]),
    samplesR: idx.map((i) => res.right[i]),
    idx,
  };
}
const spCases = [
  [{"p": [0, 1.6, 5], "l": [0, 1.6, 0], "roll": 0}, [3, 1.6, 2], {"at": [3, 1.6, 2], "refDistance": 2, "maxDistance": 30, "rolloff": 1.2, "occlusion": 0.25}],
  [{"p": [-2, 3, -4], "l": [1, 1.5, 2], "roll": 0.4}, [-12, 5, -9], {"at": [-12, 5, -9], "refDistance": 1.5, "maxDistance": 50, "rolloff": 0.8, "occlusion": 0.7}],
  [{"p": [1, 2, 3], "l": [1, 2, 3]}, [1, 2, 3], {"at": [1, 2, 3], "occlusion": 0.5}],
];
const camKeys = [
  {"t": 0.0, "p": [0, 2, 10], "l": [0, 1.5, 0], "ease": "inOut", "roll": 0},
  {"t": 2.0, "p": [6, 3, 6], "l": [1, 1.5, 0], "ease": "linear", "roll": 0.35},
  {"t": 6.0, "p": [-5, 4, 8], "l": [0, 1.6, 0], "cut": true, "ease": "out", "roll": 0},
  {"t": 9.0, "p": [-2, 2, 4], "l": [0, 1.6, 0], "roll": 0},
];
const camTimes = [0.0, 0.7, 3.5, 6.0, 7.5];
const placedKeys = [
  {"t": 0.0, "at": [0, 1, 0]},
  {"t": 2.0, "at": [6, 3, -4], "ease": "inout"},
  {"t": 5.0, "at": [-4, 2, 8], "ease": "linear"},
];
const placedTimes = [-0.2, 0.5, 3.2, 7.0];

console.log(JSON.stringify({
  ir: irOut,
  spCases,
  spOut: spCases.map(([c, s, p]: any) => computeSpatialParams(c, s, p)),
  camKeys,
  camTimes,
  camOut: camTimes.map((t) => { const c = cameraAt(t, camKeys); const s = c.base ?? c; return { p: [s.p.x, s.p.y, s.p.z], l: [s.l.x, s.l.y, s.l.z], roll: s.roll }; }),
  placedKeys,
  placedTimes,
  placedOut: placedTimes.map((t) => { const a = poseAt(placedKeys, t).at; return [a.x, a.y, a.z]; }),
}));
"""
        data = json.loads(subprocess.run(["bun", "-e", script], cwd=REPO_ROOT, capture_output=True, text=True, check=True).stdout)

        for space, ts_info in data["ir"].items():
            py_l, py_r = ir.generate_impulse_response(space, 48000)
            self.assertEqual(len(py_l), ts_info["length"])
            self.assertAlmostEqual(float(np.sum(py_l.astype(np.float64) ** 2)), ts_info["sumSqL"], places=4)
            for k, i in enumerate(ts_info["idx"]):
                self.assertAlmostEqual(float(py_l[i]), ts_info["samplesL"][k], places=5)
                self.assertAlmostEqual(float(py_r[i]), ts_info["samplesR"][k], places=5)

        for (cam, src, spec), ts_res in zip(data["spCases"], data["spOut"]):
            py_res = spatial.compute_spatial_params(cam, src, spec)
            for field in ("pan", "gain", "cutoffHz", "distance", "frontDot"):
                self.assertAlmostEqual(py_res[field], ts_res[field], places=5)

        for ts_pose, py_pose in zip(data["camOut"], spatial.sample_camera_poses(data["camKeys"], data["camTimes"])):
            for ax in range(3):
                self.assertAlmostEqual(py_pose["p"][ax], ts_pose["p"][ax], places=3)
                self.assertAlmostEqual(py_pose["l"][ax], ts_pose["l"][ax], places=3)
            self.assertAlmostEqual(py_pose["roll"], ts_pose["roll"], places=3)

        placed = {"mob": {"keys": data["placedKeys"]}}
        for t, ts_pt in zip(data["placedTimes"], data["placedOut"]):
            py_pt = spatial.placed_at(placed, "mob", t)
            for ax in range(3):
                self.assertAlmostEqual(py_pt[ax], ts_pt[ax], places=5)

        self.assertEqual(spatial.resolve_source_position({"target": "missing", "at": [10, 1, 0], "offset": [1, 2, 3]}, 1.0, {}), (11.0, 3.0, 3.0))

    def test_convolution_spatial_dsp_cut_stability_and_ir_traversal_guard(self) -> None:
        sr = 48000
        dry = np.zeros((sr // 2, 2), dtype=np.float32)
        burst = (0.5 * np.sin(2.0 * np.pi * 880.0 * np.arange(int(0.15 * sr)) / sr)).astype(np.float32)
        dry[int(0.05 * sr) : int(0.20 * sr)] = np.column_stack((burst, burst))
        ir_l, ir_r = ir.generate_impulse_response("hall", sr)
        wet = ir.apply_convolution_reverb(dry, ir_l, ir_r, wet=0.5, pre_delay_ms=15, sample_rate=sr)
        self.assertTrue(np.all(np.isfinite(wet)) and len(wet) > len(dry))

        t = np.arange(int(1.6 * sr)) / sr
        sig = np.tile((0.4 * np.sin(2.0 * np.pi * 440.0 * t))[:, None], (1, 2)).astype(np.float32)
        cam_keys = [
            {"t": 0.0, "p": [0, 1.6, 5], "l": [0, 1.6, 10]},
            {"t": 0.8, "p": [0, 1.6, 5], "l": [0, 1.6, 0], "cut": True},
        ]
        out = spatial.apply_spatial_audio(sig, 0.0, sr, {"at": [6, 1.6, 5], "refDistance": 2, "maxDistance": 40}, cam_keys)
        self.assertTrue(np.all(np.isfinite(out)))
        self.assertLessEqual(float(np.max(np.abs(out))), float(np.max(np.abs(sig))) * 1.6)

        with self.assertRaises(ValueError):
            ir.resolve_custom_ir_file("../outside.wav", REPO_ROOT, lambda p, l: None)
        with tempfile.TemporaryDirectory(prefix="ir-guard-") as d:
            os.makedirs(os.path.join(d, "assets/ir/folder.wav"), exist_ok=True)
            with self.assertRaises(ValueError):
                ir.resolve_custom_ir_file("assets/ir/folder.wav", d, lambda p, l: None)
            vault_wav = os.path.join(d, "sound/sfx/step.v2.wav")
            os.makedirs(os.path.dirname(vault_wav), exist_ok=True)
            Path(vault_wav).write_bytes(b"RIFF")
            self.assertEqual(os.path.abspath(ir.resolve_custom_ir_file("step.v2", d, lambda p, l: None, lambda p: vault_wav if p == "step.v2" else None)), os.path.abspath(vault_wav))


class TestMixPyEndToEnd(unittest.TestCase):
    MIX_PY = os.path.join(REPO_ROOT, "scripts", "sound", "mix.py")

    def _write_wav(self, path: str, samples: np.ndarray, sr: int = 48000) -> None:
        from scipy.io import wavfile
        os.makedirs(os.path.dirname(path), exist_ok=True)
        wavfile.write(path, sr, np.asarray(samples, dtype=np.float32))

    def _read_wav_f32(self, path: str) -> tuple[int, np.ndarray]:
        from scipy.io import wavfile
        sr, data = wavfile.read(path)
        arr = data.astype(np.float32) / float(max(abs(np.iinfo(data.dtype).min), np.iinfo(data.dtype).max)) if np.issubdtype(data.dtype, np.integer) else data.astype(np.float32)
        return int(sr), arr

    def test_mix_py_spatial_hold_reverb_occlusion_and_timing_keyfiles(self) -> None:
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
            res = subprocess.run([sys.executable, self.MIX_PY, "--raw", "sound/out.wav"], cwd=root, capture_output=True, text=True)
            self.assertEqual(res.returncode, 0, res.stderr)
            out_sr, out = self._read_wav_f32(str(root / "sound/out.wav"))
            self.assertEqual(out_sr, 48000)
            rms = lambda a, b, ch: float(np.sqrt(np.mean(out[int(a * sr) : int(b * sr), ch] ** 2)))
            self.assertGreater(rms(0.55, 1.35, 0), rms(0.55, 1.35, 1) * 1.5)
            self.assertGreater(rms(1.85, 2.20, 1), rms(1.85, 2.20, 0) * 1.5)

            (tl / "audio.json").write_text(json.dumps({"beds": [], "sfx": [{"at": 0.2, "name": "tone", "reverb": {"space": "../outside.wav"}}]}))
            self.assertNotEqual(subprocess.run([sys.executable, self.MIX_PY], cwd=root, capture_output=True).returncode, 0)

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
            run = subprocess.run([sys.executable, self.MIX_PY, "--raw", "sound/out.wav"], cwd=root, capture_output=True, text=True, timeout=120)
            self.assertEqual(run.returncode, 0, run.stderr)
            rate, out = self._read_wav_f32(str(root / "sound/out.wav"))
            l1, r1 = np.mean(out[int(0.15 * rate):int(0.35 * rate)] ** 2, axis=0)
            self.assertGreater(l1, r1 * 4)


if __name__ == "__main__":
    unittest.main()
