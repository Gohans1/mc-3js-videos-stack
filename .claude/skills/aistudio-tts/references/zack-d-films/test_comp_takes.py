import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
import soundfile as sf

HERE = Path(__file__).resolve().parent
SCRIPT = HERE / "comp-takes.py"


def make_voiced_take(sr: int, f0_hz: float, seg_durs=(0.8, 0.8), gap_dur=0.25) -> np.ndarray:
    chunks = []
    for i, dur in enumerate(seg_durs):
        t = np.arange(int(sr * dur), dtype=np.float32) / sr
        sig = (
            0.35 * np.sin(2 * np.pi * f0_hz * t)
            + 0.15 * np.sin(2 * np.pi * (2 * f0_hz) * t)
            + 0.08 * np.sin(2 * np.pi * (3 * f0_hz) * t)
        ).astype(np.float32)
        fade = int(sr * 0.01)
        ramp = 0.5 * (1 - np.cos(np.linspace(0, np.pi, fade, dtype=np.float32)))
        sig[:fade] *= ramp
        sig[-fade:] *= ramp[::-1]
        if i > 0:
            chunks.append(np.zeros(int(sr * gap_dur), dtype=np.float32))
        chunks.append(sig)
    return np.concatenate(chunks)


def run_cli(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(SCRIPT), *args],
        capture_output=True,
        text=True,
    )


class TestCompTakes(unittest.TestCase):
    def test_inspect_measures_f0_troughs_and_flags_f0_outlier(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            sr = 24_000
            t1, t2, t3 = d / "take1.wav", d / "take2.wav", d / "take3.wav"
            sf.write(str(t1), make_voiced_take(sr, 148.0), sr, subtype="PCM_16")
            sf.write(str(t2), make_voiced_take(sr, 145.0), sr, subtype="PCM_16")
            sf.write(str(t3), make_voiced_take(sr, 165.0), sr, subtype="PCM_16")

            proc = run_cli("inspect", str(t1), str(t2), str(t3), "--json")
            self.assertEqual(proc.returncode, 0, proc.stderr)
            report = json.loads(proc.stdout)
            self.assertEqual(len(report["takes"]), 3)
            self.assertAlmostEqual(report["takes"][0]["f0_med_hz"], 148.0, delta=3.0)
            self.assertGreaterEqual(len(report["takes"][0]["troughs"]), 1)
            self.assertAlmostEqual(report["takes"][0]["troughs"][0]["mid_sec"], 0.925, delta=0.04)
            self.assertTrue(report["takes"][0]["f0_compatible"])
            self.assertTrue(report["takes"][1]["f0_compatible"])
            self.assertFalse(report["takes"][2]["f0_compatible"])

    def test_inspect_and_comp_agree_on_two_take_span_limit(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            sr = 24_000
            ta, tb = d / "a.wav", d / "b.wav"
            sf.write(str(ta), make_voiced_take(sr, 140.4), sr, subtype="PCM_16")
            sf.write(str(tb), make_voiced_take(sr, 151.9), sr, subtype="PCM_16")
            spec = d / "pair_spec.json"
            spec.write_text(
                json.dumps(
                    {
                        "segments": [
                            {"path": "a.wav", "start_sec": 0.0, "end_sec": 0.8},
                            {"path": "b.wav", "start_sec": 0.8, "end_sec": None},
                        ]
                    }
                ),
                encoding="utf-8",
            )

            ins_default = run_cli("inspect", str(ta), str(tb), "--json")
            self.assertEqual(ins_default.returncode, 0, ins_default.stderr)
            report_default = json.loads(ins_default.stdout)
            self.assertEqual(sum(1 for r in report_default["takes"] if r["f0_compatible"]), 1)

            comp_default = run_cli("comp", str(spec), "--out", str(d / "blocked.wav"))
            self.assertNotEqual(comp_default.returncode, 0)
            self.assertIn("F0 mismatch", comp_default.stderr)
            self.assertFalse((d / "blocked.wav").exists())

            ins_wide = run_cli("inspect", str(ta), str(tb), "--max-f0-st", "1.5", "--json")
            self.assertEqual(ins_wide.returncode, 0, ins_wide.stderr)
            report_wide = json.loads(ins_wide.stdout)
            self.assertEqual(sum(1 for r in report_wide["takes"] if r["f0_compatible"]), 2)

            comp_wide = run_cli("comp", str(spec), "--out", str(d / "allowed.wav"), "--max-f0-st", "1.5")
            self.assertEqual(comp_wide.returncode, 0, comp_wide.stderr)
            self.assertTrue((d / "allowed.wav").exists())

    def test_inspect_plain_text_handles_silent_wav_without_crashing(self):
        with tempfile.TemporaryDirectory() as td:
            silent = Path(td) / "silent.wav"
            sf.write(str(silent), np.zeros(24_000, dtype=np.float32), 24_000, subtype="PCM_16")
            proc = run_cli("inspect", str(silent))
            self.assertEqual(proc.returncode, 0, proc.stderr)
            self.assertIn("n/a", proc.stdout)

    def test_comp_splices_relative_paths_with_exact_gap(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            raw_dir = d / "raw"
            raw_dir.mkdir()
            sr = 24_000
            sf.write(str(raw_dir / "take1.wav"), make_voiced_take(sr, 148.0, (0.7, 0.7), 0.25), sr, subtype="PCM_16")
            sf.write(str(raw_dir / "take2.wav"), make_voiced_take(sr, 146.0, (0.7, 0.7), 0.25), sr, subtype="PCM_16")
            spec = d / "spec.json"
            out = d / "comped.wav"
            spec.write_text(
                json.dumps(
                    {
                        "segments": [
                            {"path": "raw/take1.wav", "start_sec": 0.0, "end_sec": 0.82},
                            {"path": "raw/take2.wav", "start_sec": 0.82, "end_sec": None},
                        ]
                    }
                ),
                encoding="utf-8",
            )
            proc = run_cli("comp", str(spec), "--out", str(out), "--gap-ms", "140")
            self.assertEqual(proc.returncode, 0, proc.stderr)
            data, out_sr = sf.read(str(out), dtype="float32")
            self.assertEqual(out_sr, sr)
            expected_dur = 0.82 + (1.65 - 0.82) + 0.14
            self.assertAlmostEqual(len(data) / out_sr, expected_dur, delta=0.03)
            self.assertLessEqual(float(np.max(np.abs(data))), 0.99)
            self.assertLess(abs(float(data[0])), 1e-3)
            self.assertLess(abs(float(data[-1])), 1e-3)

    def test_comp_forwards_post_process_timing_flags_to_output_audio(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            sr = 24_000
            # Three 310 ms internal gaps stay untrimmed under 320/220 ms but get trimmed under default 260/185 ms.
            t1 = d / "take1.wav"
            sf.write(
                str(t1),
                make_voiced_take(sr, 147.0, (0.5, 0.5, 0.5, 0.5), gap_dur=0.31),
                sr,
                subtype="PCM_16",
            )
            spec = d / "spec.json"
            spec.write_text(
                json.dumps({"segments": [{"path": "take1.wav", "start_sec": 0.0, "end_sec": None}]}),
                encoding="utf-8",
            )
            out_default = d / "post_default.wav"
            out_linger = d / "post_linger.wav"

            p_default = run_cli("comp", str(spec), "--out", str(out_default), "--post-preset", "rasalgethi")
            self.assertEqual(p_default.returncode, 0, p_default.stderr)
            p_linger = run_cli(
                "comp",
                str(spec),
                "--out",
                str(out_linger),
                "--post-preset",
                "rasalgethi",
                "--trim-over-ms",
                "320",
                "--target-gap-ms",
                "220",
            )
            self.assertEqual(p_linger.returncode, 0, p_linger.stderr)

            info_default = sf.info(str(out_default))
            info_linger = sf.info(str(out_linger))
            self.assertEqual(info_default.samplerate, 48_000)
            self.assertEqual(info_linger.samplerate, 48_000)
            self.assertGreaterEqual(info_linger.duration - info_default.duration, 0.15)

    def test_comp_rejects_f0_mismatch_and_allows_explicit_override(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            sr = 24_000
            t1, t2 = d / "low.wav", d / "high.wav"
            sf.write(str(t1), make_voiced_take(sr, 138.0), sr, subtype="PCM_16")
            sf.write(str(t2), make_voiced_take(sr, 165.0), sr, subtype="PCM_16")
            spec = d / "spec.json"
            out = d / "comped.wav"
            spec.write_text(
                json.dumps(
                    {
                        "segments": [
                            {"path": str(t1), "start_sec": 0.0, "end_sec": 0.85},
                            {"path": str(t2), "start_sec": 0.85, "end_sec": None},
                        ]
                    }
                ),
                encoding="utf-8",
            )

            blocked = run_cli("comp", str(spec), "--out", str(out))
            self.assertNotEqual(blocked.returncode, 0)
            self.assertIn("F0 mismatch", blocked.stderr)
            self.assertFalse(out.exists())

            allowed = run_cli("comp", str(spec), "--out", str(out), "--allow-f0-mismatch")
            self.assertEqual(allowed.returncode, 0, allowed.stderr)
            self.assertTrue(out.exists())

    def test_comp_rejects_sample_rate_mismatch(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            t24, t48 = d / "sr24k.wav", d / "sr48k.wav"
            sf.write(str(t24), make_voiced_take(24_000, 146.0), 24_000, subtype="PCM_16")
            sf.write(str(t48), make_voiced_take(48_000, 146.0), 48_000, subtype="PCM_16")
            spec = d / "sr_spec.json"
            spec.write_text(
                json.dumps(
                    {
                        "segments": [
                            {"path": str(t24), "start_sec": 0.0, "end_sec": 0.8},
                            {"path": str(t48), "start_sec": 0.0, "end_sec": 0.8},
                        ]
                    }
                ),
                encoding="utf-8",
            )
            err = run_cli("comp", str(spec), "--out", str(d / "sr_out.wav"))
            self.assertNotEqual(err.returncode, 0)
            self.assertIn("sample rate mismatch", err.stderr)

    def test_comp_rejects_invalid_and_non_finite_segment_bounds(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            t1 = d / "take1.wav"
            sf.write(str(t1), make_voiced_take(24_000, 146.0), 24_000, subtype="PCM_16")

            bad_bounds = d / "bounds_spec.json"
            bad_bounds.write_text(
                json.dumps({"segments": [{"path": str(t1), "start_sec": 1.0, "end_sec": 0.5}]}),
                encoding="utf-8",
            )
            err1 = run_cli("comp", str(bad_bounds), "--out", str(d / "b1.wav"))
            self.assertNotEqual(err1.returncode, 0)
            self.assertIn("invalid bounds", err1.stderr)

            nan_bounds = d / "nan_bounds.json"
            nan_bounds.write_text(
                '{"segments": [{"path": "take1.wav", "start_sec": 0.0, "end_sec": NaN}]}',
                encoding="utf-8",
            )
            err2 = run_cli("comp", str(nan_bounds), "--out", str(d / "b2.wav"))
            self.assertNotEqual(err2.returncode, 0)
            self.assertIn("finite number", err2.stderr)

    def test_comp_rejects_timing_flags_without_post_preset(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            t1 = d / "take1.wav"
            sf.write(str(t1), make_voiced_take(24_000, 146.0), 24_000, subtype="PCM_16")
            spec = d / "spec.json"
            spec.write_text(
                json.dumps({"segments": [{"path": "take1.wav", "start_sec": 0.0, "end_sec": 0.8}]}),
                encoding="utf-8",
            )
            err = run_cli("comp", str(spec), "--out", str(d / "out.wav"), "--trim-over-ms", "320")
            self.assertNotEqual(err.returncode, 0)
            self.assertIn("require --post-preset", err.stderr)

    def test_comp_and_inspect_reject_nan_negative_and_inverted_timing_flags(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            t1, t2 = d / "low.wav", d / "high.wav"
            sf.write(str(t1), make_voiced_take(24_000, 140.4), 24_000, subtype="PCM_16")
            sf.write(str(t2), make_voiced_take(24_000, 180.5), 24_000, subtype="PCM_16")
            spec = d / "pair.json"
            spec.write_text(
                json.dumps(
                    {
                        "segments": [
                            {"path": "low.wav", "start_sec": 0.0, "end_sec": 0.8},
                            {"path": "high.wav", "start_sec": 0.8, "end_sec": None},
                        ]
                    }
                ),
                encoding="utf-8",
            )

            nan_f0 = run_cli("comp", str(spec), "--out", str(d / "nan.wav"), "--max-f0-st", "nan")
            self.assertNotEqual(nan_f0.returncode, 0)
            self.assertIn("finite number", nan_f0.stderr)
            self.assertFalse((d / "nan.wav").exists())

            neg_gap = run_cli("comp", str(spec), "--out", str(d / "neg.wav"), "--gap-ms", "-50", "--allow-f0-mismatch")
            self.assertNotEqual(neg_gap.returncode, 0)
            self.assertIn(">= 0", neg_gap.stderr)

            inv_timing = run_cli(
                "comp",
                str(spec),
                "--out",
                str(d / "inv.wav"),
                "--allow-f0-mismatch",
                "--post-preset",
                "rasalgethi",
                "--trim-over-ms",
                "200",
                "--target-gap-ms",
                "250",
            )
            self.assertNotEqual(inv_timing.returncode, 0)
            self.assertIn("must be <=", inv_timing.stderr)

            bad_ins = run_cli("inspect", str(t1), "--max-f0-st", "nan")
            self.assertNotEqual(bad_ins.returncode, 0)
            self.assertIn("finite number", bad_ins.stderr)

    def test_comp_rejects_malformed_json_specs(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            list_spec = d / "list_spec.json"
            list_spec.write_text("[]", encoding="utf-8")
            bad_shape = run_cli("comp", str(list_spec), "--out", str(d / "shape.wav"))
            self.assertNotEqual(bad_shape.returncode, 0)
            self.assertIn("JSON object", bad_shape.stderr)

            str_seg_spec = d / "str_seg.json"
            str_seg_spec.write_text('{"segments": ["low.wav"]}', encoding="utf-8")
            bad_seg = run_cli("comp", str(str_seg_spec), "--out", str(d / "seg.wav"))
            self.assertNotEqual(bad_seg.returncode, 0)
            self.assertIn("JSON object", bad_seg.stderr)

    def test_comp_rejects_unmeasured_f0_in_multi_source_comp(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            voiced = d / "voiced.wav"
            silent = d / "silent.wav"
            sf.write(str(voiced), make_voiced_take(24_000, 146.0), 24_000, subtype="PCM_16")
            sf.write(str(silent), np.zeros(24_000, dtype=np.float32), 24_000, subtype="PCM_16")
            spec = d / "spec.json"
            spec.write_text(
                json.dumps(
                    {
                        "segments": [
                            {"path": "voiced.wav", "start_sec": 0.0, "end_sec": 0.8},
                            {"path": "silent.wav", "start_sec": 0.0, "end_sec": 0.5},
                        ]
                    }
                ),
                encoding="utf-8",
            )
            blocked = run_cli("comp", str(spec), "--out", str(d / "blocked.wav"))
            self.assertNotEqual(blocked.returncode, 0)
            self.assertIn("F0 could not be measured", blocked.stderr)

    def test_comp_downmixes_stereo_and_deduplicates_unnormalized_paths(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            sub = d / "sub"
            sub.mkdir()
            mono = make_voiced_take(24_000, 147.0)
            stereo = np.stack([mono, mono], axis=1)
            wav_path = d / "take_stereo.wav"
            sf.write(str(wav_path), stereo, 24_000, subtype="PCM_16")
            spec = d / "spec.json"
            spec.write_text(
                json.dumps(
                    {
                        "segments": [
                            {"path": str(sub / ".." / "take_stereo.wav"), "start_sec": 0.0, "end_sec": 0.8},
                            {"path": "take_stereo.wav", "start_sec": 0.8, "end_sec": None},
                        ]
                    }
                ),
                encoding="utf-8",
            )
            out = d / "out.wav"
            proc = run_cli("comp", str(spec), "--out", str(out))
            self.assertEqual(proc.returncode, 0, proc.stderr)
            res = json.loads(proc.stdout)
            self.assertEqual(res["sources"], 1)
            self.assertEqual(sf.info(str(out)).channels, 1)


if __name__ == "__main__":
    unittest.main()
