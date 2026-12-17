# Camera: discipline, voice-first pacing and framing

Distilled from 283+ creator Studio notes across photoreal films. Camera moves serve readability and spoken rhythm first; smooth, readable framing always beats flashy motion.

## Camera discipline

| Rule                                        | Why and how                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Single-axis ease-in/out moves               | Move along one clean axis per beat with smooth ease-in/out; never rubber-band (overshoot and snap back) or stack dizzying multi-axis rotations.                                                                                                                                                                                                                 |
| Continuous moves over hard cuts             | Within one location or ongoing action, keep the frame or glide smoothly (or pass behind a foreground wipe) instead of cutting. Cut straight only to an unrelated subject or location, and let moving subjects exit or settle before cutting.                                                                                                                    |
| Wide context and readable holds             | Frame wide enough to show the whole subject and its surroundings (never zoom blind into flat walls). Hold still for 1–2 s on key props, text, or reveals so viewers can read them; freeze camera motion when pointing at a specific keyword.                                                                                                                    |
| Duplicate consecutive `cam.json` `t`        | Never place two consecutive `cam.json` keys at the same timestamp `t` (without a single valid `"cut": true` boundary): zero-length spans produce `NaN` camera matrices and black frames (`bun run check` rejects them; offset by `>= 0.001 s` or use a single `"cut": true`).                                                                                   |
| Impact-only shake (`shakeAt` vs `handheld`) | Keep the camera rock-steady during exposition and reading beats. Use `shakeAt(events, t)` in `film-stage/camera` for discrete impulse bursts (`{ t, d, amp }[]`), or set `"handheld"` in `cam.json` (`true`, a `ShakeName`, or `{ kind, amount, move, speed, ... }` / `{ mix: [...] }`, evaluated by `applyCameraFeel`) for continuous procedural camera noise. |
| Object-relative `CameraAnchor`              | In `cam.json` `p`/`l` (and `compileOrbitKeys` targets), pass `{ target, offset, space?: "world" \| "local" }` instead of copying coordinates so shots track moving props or actors automatically.                                                                                                                                                               |

## Voice-first pacing

- **Voice is source of truth**: Never speed up ElevenLabs voiceover, pause narration, insert dead air, or pad `voice:tighten` gaps to wait for slow camera travel or character walks.
- **Speed up visuals instead**: When camera travel, a set change, or a transition runs longer than the spoken beat, shorten the camera path, tighten its `ease`, accelerate the visuals / use a progressive timelapse, or adjust `beats` / `cameraClock: "output"` so the frame lands with or slightly before the spoken word.
- **Match picture to the spoken word**: Show what the narrator names as it is said, without spoiling the reveal before the line arrives or leaving the picture idle past ~0.7 s.

## Off-center rule-of-thirds framing (`film-stage/orbit`)

Avoid locking every hero or prop dead-center (`(0, 0)`). Use `film-stage/orbit` to place subjects on rule-of-thirds intersections (typical `screen: [u, v]` around `±0.33` in normalized NDC `-1..1`):

| Helper                                                                     | Purpose                                                                                                                                                      |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `see(target, dist, azDeg, pitchDeg, screenU?, screenV?, fovDeg?, aspect?)` | Returns `{ p, l, fov }` placing `target` at NDC `(screenU, screenV)` from an orbit offset.                                                                   |
| `framePoint(pos, target, screenU?, screenV?, fovDeg?, aspect?)`            | Solves exact camera look-at `l` from a fixed camera position `pos` so `target` projects to `(screenU, screenV)`.                                             |
| `compileOrbitKeys(specs)` (`screen: [u, v]`, `aspect?`)                    | Expands spherical orbit keys (world tuple or `{ target, offset }` look anchors) into canonical `cam.json` keys while preserving off-center `screen` framing. |
| `screenToWorldRay(camPose, u, v, dist?, aspect?)`                          | Converts an NDC screen coordinate `(u, v)` back into `{ origin, direction, point }` in world space for prop staging or look-at placement.                    |
