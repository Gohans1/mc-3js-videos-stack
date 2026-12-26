# Which parts of Bloodshot we use

Bloodshot 0.1.0 (MIT, commit 240b6f8), without its picture side. Read and measured on 2026-12-26 with Blood 0.0.23. The copies, tests and tables are in `E:/mc-webgpu/scratch/bloodshot-parts` (`run.sh`, `data/*.table`).

Two parts are worth taking. Neither touches the sound or picture of a finished film. All of Bloodshot's `src/` is one package linked with wgpu, FFmpeg and C files, so nothing can be added as a dependency: a part is copied file by file, with the MIT notice.

| Part | Verdict | Why | Who takes it |
| --- | --- | --- | --- |
| Point tracker (`src/stage/tracking`) | **take the code** | Blood has no OpenCV; this does the corners, tracking and RANSAC of `media camera motion`, about 860 lines we need not write | scripts-sound (`scripts/media/camera.py`) |
| Flash and picture scanner (`src/verify/picture/picture_qa.blood`, `flash_qa.blood`) | **take the code, later, as a check that only reports** | Finds red and small flashes that nothing of ours finds; but it is an addition, 841 lines, not needed to finish the port | live-checks |
| Loudness meter (`src/audio/meter.blood`) | leave | A thin cover over Blood's own `audio` package, whose numbers differ from ours (below) | - |
| FFmpeg loudness and master (`src/project/media/loudness.blood`) | leave | Same FFmpeg filter as ours, but measures the peak differently and masters through a limiter; ours only turns the volume | - |
| Ducking (`src/audio/mix_duck.blood`), mixer (`mix.blood`) | leave | Follows the signal (6 ms down, 130 ms up); ours follows the spoken words (0.3 s, 0.8 s). It would change every mix | - |
| Beats (`src/audio/audio_analysis_beats.blood`) | leave | Another method than librosa's `beat_track` in `scripts/sound/beats.py`, so other beat times | - |
| Sound checks (`src/verify/audio/audio_qa.blood`) | take the idea | One check is new to us: a sudden step of more than 6 dB in the quiet hiss, as when two voice takes are joined. `listen.py` already finds abrupt ends | scripts-sound, after parity |
| Loop seam, pops, flicker (`seam_qa`, `flicker_qa`) | leave | `framecheck` and the QC skill already have a frame and a loop check | - |
| Deflicker (`deflicker.blood`) | leave | Changes pixels | - |
| Captions (`src/project/text`) | leave | Tied to its project file, and breaks lines by other rules than `src/captions.mjs` | - |
| Timeline edits (`src/edit`), project, encoders, ProRes, x265 delivery | leave | Work on its own project format or macOS; our FFmpeg arguments must stay identical | - |
| Surface, plane and cylinder trackers | leave | Objective-C and C | - |

## Point tracker

**What it is.** Six files, 2,063 lines with tests, pure Blood, no package and no C. It loads alone after changing only the namespace, and its 22 tests pass. `support.blood` (367 lines without tests) serves polygon masks; we need a mask per pixel instead, so replace it. Then about 860 lines remain (`pyramid`, `corners`, `klt`, `estimate`).

**Differences from ours** (`camera.py:34-75`). Tracking window 11x11 against 21x21. Each point is also tracked back and dropped if it misses its start (ours does not check). Similarity by RANSAC at 2 px in both; its random draw has a fixed seed.

**Measured** on 37 made frame pairs of 360x202 with known motion, against our own `follow`:

| Frames | OpenCV, largest error | Bloodshot, largest error |
| --- | --- | --- |
| Sharp or soft, moves up to 12% of the width, zoom 6%, turn 3.4 degrees | 0.060 px, zoom 0.0004, 0.008 degrees | 0.060 px, zoom 0.0003, 0.019 degrees |
| The same, very faint picture | 0.076 px, 0.0005, 0.021 degrees | 0.133 px, 0.0006, 0.146 degrees |
| A subject moving its own way; caption masked; motion blur | 0.103 px | 0.098 px |
| Pan of 20% of the width in one frame | found, all three | **lost** in two of three, 0.18 px in the third |
| Cut to another picture | reports a motion (3% of the points agree) | says lost, which is right |

**Before it is used:** the third to fifth decimals in `motion.json` will change. It only describes reference videos, so no film changes, but the category must say so. The lost 20% pans must be solved (a larger window or one more level), or a very fast whip can be missed. `camera solve` also needs a camera-pose solver (`solvePnP`), which Bloodshot does not have.

## Flash and picture scanner

**What it is.** Two files plus one 27-line number formatter, pure Blood. It takes RGB frames one by one. Its 4 tests pass alone. It also lists black starts and ends, very dark stretches and frozen frames, which `framecheck` already does; switch those off.

**Differences from ours** (`third-party/qc-skill/.../temporal.py`). Ours follows ITU-R BT.1702: more than 25% of the whole screen, no red flashes, and it runs only when asked. Bloodshot follows WCAG 2.3.1: also 25% of a window about a third of the frame wide and high, plus saturated red, plus a warning for small patches with their place. Results on 16 made clips (limit: 3 flashes a second):

| Clip | Ours | Bloodshot |
| --- | --- | --- |
| Whole screen at 2, 3, 4 and 12 a second; slow fade; one lightning burst; bright on bright | pass, pass, fail, fail; pass; pass; pass | the same |
| 24% or 8% of the screen at 4 a second | pass | fail |
| Black to dark grey (95 of 255) at 4 a second | pass | fail |
| 1% of the screen at 4 a second | pass | pass, with a warning and the place |
| Red against a grey of equal brightness | fail, counted as a brightness change | fail, named as red |

Where ours fails a clip, Bloodshot does too. It is stricter, so it **cannot replace** `temporal.py`, which has to give the same answers as today. As a new check it must only report; otherwise a finished film could suddenly fail.

## Loudness: why Blood's `audio` package is not enough

Measured on 28 made files: five EBU test signals, noise, one channel, silence, short files, each at 48 and 44.1 kHz. Compared with FFmpeg (`listen.py:115`, what mix and deliver use) and our JavaScript meter (`audio-dsp.mjs:397`).

- 48 kHz stereo: the loudness equals our JavaScript meter to 0.01 and FFmpeg to its one printed decimal. All five EBU signals are right.
- 44.1 kHz: 0.05 too low every time, because one filter is scaled differently (`dynamics.blood`, `k_weight_stage2`).
- One channel: 3.01 too high, because `decode_wav` copies it to both sides.
- Silence gives -120 instead of "none"; files under 0.4 s get a number where FFmpeg gives none (our JavaScript meter gives one too).
- True peak differs from our JavaScript meter by up to 0.06 dB.

Our gains are computed from these numbers. So mix, listen and deliver keep FFmpeg, and the category that owns `audio-dsp.mjs` (live-server) ports our own meter.

**Seen on the way, a fault in what we have:** FFmpeg's peak misses a peak in the last samples of a file. Noise whose loudest sample (-3.0 dB) was the second to last read -3.6; with 0.1 s of silence added on both sides it read -1.9. A film that ends on a hard loud cut can therefore pass the -1.5 limit and still be above it. Keep it for the port (the numbers must stay), and decide afterwards.

## Not checked

- Real footage: `films/` was off limits, so all signals and frames were made. How many warnings the scanner gives on our finished films is unknown.
- Speed and memory of both parts, also at 1080p.
- The point tracker on `camera solve`, whose test allows an error of 0.01.
- `audio` came from the Blood checkout at efa5782; I could not compare it with the 0.0.23 release, whose commit is not in that checkout.
- The parts marked "leave" were read, not run. "Leave" there rests on the formulas and on what they are tied to.
