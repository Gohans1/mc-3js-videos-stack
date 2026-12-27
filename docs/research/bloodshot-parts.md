# Which parts of Bloodshot we use

Bloodshot 0.1.0 (MIT, commit 240b6f8), without its picture side. Read and measured on 2026-12-26 with Blood 0.0.23, before the camera tools were written in Blood. What was taken since: the point tracker and the camera pose, in `blood/lib/tracking`, with the changes this page asks for. The flash scanner is not taken yet. "Ours" below is the Python code of that time.

Three parts are worth taking. None touches the sound or picture of a finished film. All of Bloodshot's `src/` is one package linked with wgpu, FFmpeg and C files, so nothing can be added as a dependency: a part is copied file by file, with the MIT notice.

| Part | Verdict | Why | Who takes it |
| --- | --- | --- | --- |
| Point tracker (`src/stage/tracking`) | **take the code** | Blood has no OpenCV; this does the corners, tracking and RANSAC of `media camera motion`, about 860 lines we need not write | scripts-sound (`scripts/media/camera.py`) |
| Camera pose (`src/host/measure/measure_fit.blood:204`, `fit_camera_points`, with `src/core/math/linalg*.blood`) | **take as a base** | Pure Blood, its 8 tests pass alone. As good as ours on level cameras; roll and a first guess must be added | scripts-sound (`camera solve`) |
| Flash and picture scanner (`src/verify/picture/picture_qa.blood`, `flash_qa.blood`) | **take the code, later, as a check that only reports** | Finds red and small flashes that nothing of ours finds; but it is an addition, 841 lines, not needed to finish the port | live-checks |
| Loudness meter (`src/audio/meter.blood`) | leave | A thin cover over Blood's own `audio` package, whose numbers differ from ours (below) | - |
| FFmpeg loudness and master (`src/project/media/loudness.blood`) | leave | Same FFmpeg filter as ours, but measures the peak differently and masters through a limiter; ours only turns the volume | - |
| Ducking (`src/audio/mix_duck.blood`), mixer (`mix.blood`) | leave | Follows the signal (6 ms down, 130 ms up); ours follows the spoken words (0.3 s, 0.8 s). It would change every mix | - |
| Beats (`src/audio/audio_analysis_beats.blood`) | leave | Another method than librosa's `beat_track` in `scripts/sound/beats.py`, so other beat times | - |
| Sound checks (`src/verify/audio/audio_qa.blood`) | take the idea | One check is new to us: a sudden step of more than 6 dB in the quiet hiss, as when two voice takes are joined. `listen.py` already finds abrupt ends | scripts-sound, after parity |
| Loop, flicker, deflicker, captions, timeline edits, encoders, native trackers | leave | We have the check already, or it changes pixels, or it is tied to its project file, macOS or C | - |

## Point tracker

**What it is.** Six files, 2,063 lines with tests, pure Blood, no package and no C. It loads alone after changing only the namespace, and its 22 tests pass. Keep the rule of `support.blood` that the whole tracking window must be free of masked pixels (`covers`), over our mask per pixel: with a mask per pixel alone, a large still caption is followed instead of the picture, in both trackers (an existing fault of ours). About 860 lines remain besides it (`pyramid`, `corners`, `klt`, `estimate`).

**Differences from ours** (`camera.py:34-75`). Tracking window 11x11 against 21x21. Each point is also tracked back and dropped if it misses its start (ours does not check). Similarity by RANSAC at 2 px in both; its random draw has a fixed seed.

**Measured** on 37 made frame pairs of 360x202 with known motion, against our own `follow`:

| Frames | OpenCV, largest error | Bloodshot, largest error |
| --- | --- | --- |
| Sharp or soft, moves up to 12% of the width, zoom 6%, turn 3.4 degrees | 0.060 px, zoom 0.0004, 0.008 degrees | 0.060 px, zoom 0.0003, 0.019 degrees |
| The same, very faint picture | 0.076 px, 0.0005, 0.021 degrees | 0.133 px, 0.0006, 0.146 degrees |
| A subject moving its own way; caption masked; motion blur | 0.103 px | 0.098 px |
| Pan of 20% of the width in one frame | found, all three | **lost** in two of three, 0.18 px in the third |
| Cut to another picture | reports a motion (3% of the points agree) | says lost, which is right |

**Before it is used:**

- **Fast pans:** neither one more level nor a larger window alone finds the lost 20% pans. Mirror 96 pixels around each frame before building the pyramid and use a 21x21 window: then every sharp and soft 20% pan was found within 0.05 px. A very faint wide picture at 20%, and some at 30%, stay lost although OpenCV finds them.
- **Too few points:** ask for a minimum number of agreeing points. A faint 30% pan came back 85 px wrong with 3 of 8 agreeing.
- **Numbers change:** motions in the third to fifth decimal, but `inliers` clearly (0.62 to 0.76 in one case) and `lost` too. `motion.json` only describes reference videos, so no film changes; the category must say so.
- **`scripts/media/shot_look.py:31` uses the same functions** (`follow`, `track`) for `bun run reference compare`, and rejects a fit below 0.5 inliers, so its answers can change. It also needs a 4x4 grid of corners, the list of agreeing points, Canny, Sobel, Gaussian blur, histograms and Lab colour. Do not delete `camera.py` before it is ported.
- **`camera motion`** also needs video decoding, area resize and grey conversion.
- **`camera solve`** also needs `projectPoints`, `Rodrigues`, SciPy's `least_squares`, decoding, and a JPEG sheet with circles and text. The pose fit above lacks roll (up to 1.22 off with 0.5 to 7 degrees of roll, ours 0.067), a first guess, `rollPrior`, `aim` and the position-only solve, and returns 32-bit numbers. Over 24 made frames the padded tracker held the same 42 points as OpenCV, worst error 9.9 px against 41.8.

## Flash and picture scanner

**What it is.** Two files plus one 27-line number formatter, pure Blood. It takes RGB frames one by one. Its 4 tests pass alone. Its black and frozen frame lists repeat `framecheck`; switch those off.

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

- 48 kHz stereo: the loudness equals our JavaScript meter to 0.01 and FFmpeg to its one printed decimal.
- 44.1 kHz: 0.05 too low every time, because one filter is scaled differently (`dynamics.blood`, `k_weight_stage2`). Already fixed on Blood's `dev`.
- One channel: 3.01 too high, because `decode_wav` copies it to both sides, as its documentation says.
- Silence gives -120 instead of "none"; files under 0.4 s get a number where FFmpeg gives none (our JavaScript meter gives one too).
- True peak is up to 0.06 dB off our JavaScript meter.

Our gains are computed from these numbers. So mix, listen and deliver keep FFmpeg, and the category that owns `audio-dsp.mjs` (live-server) ports our own meter.

**Seen on the way, a fault in what we have:** FFmpeg's peak misses a peak in the last samples of a file. Noise whose loudest sample (-3.0 dB) was the second to last read -3.6; with 0.1 s of silence added on both sides it read -1.9. In a WAV it concerns the last 15 samples or so. AAC fills its last frame, so a finished film usually reads right; the fault stays when the sound is a whole number of 1,024-sample frames (at 30 fps, every length divisible by 16 frames). Our JavaScript meter also skips the last samples, so porting it does not cure this. Keep it for the port (the numbers must stay), and decide afterwards.

## Not checked

- Real footage: `films/` was off limits, so all signals and frames were made, and I averaged our flash grid in Python, not in FFmpeg. How many warnings the scanner gives on our finished films is unknown.
- Speed and memory of both parts, also at 1080p.
- `shot_look.py` on the new tracker.
- The parts marked "leave" were read, not run. "Leave" there rests on the formulas and on what they are tied to.
