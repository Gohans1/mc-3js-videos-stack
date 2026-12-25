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
| A reason for the height                     | Low gives weight, high shows where things are, straight on gives order, three-quarter gives volume. Pick one for what the shot says (advice, NVlabs/nanolize). |
| A cut has to change the picture             | Two shots of one subject less than 30° apart and within 1.4 times the same size read as a jump: change the angle or the size more, or do not cut (the authors' default, not measured). A deliberate punch-in that carries the motion over the cut is the exception (1.16-2.5 times, `cinetic`). |
| Aperture (`fstop`, `focus`)                 | Without `fstop` in `cam.json` every edge is equally sharp, a frequent sign of a render. Work at f/4-11 in a wide shot (never wider than f/2.8), f/2.8-8 in a medium (f/2), f/4-11 in a close one (f/1.8). Keep the whole subject sharp and let only the far background go soft: put `focus` a little inside the subject, behind its nearest important surface, because about half of the sharp depth lies in front of it. Close up, about `2 × fstop × 0.024 × s² / mm²` mm is sharp in all (`s` the focus distance in mm): 19 mm with a 50 mm lens at f/4 and 0.5 m, 15 cm at f/8 and 1 m, so a bowl needs f/8-11 or more distance. That is a real lens, 36 mm across the picture like our `mm`, and holds only for a final or poster whose shot sets `shutter.apertureSamples` above 1 in `shots.json`. Stills, drafts and all other finals use a much milder depth effect (50 mm, f/4, 0.5 m: 0.5 px of blur 10 cm behind the focus, not 12, at 1920 wide), so a still cannot confirm it; `render stills --check "probe:<name>,<t>"` prints the real blur in px. A wide view with strong blur reads as a miniature. Measured by their AI judges: the open aperture won as film frame (4-2, 5-1) and lost fine detail (0-10, 1-9); closed down it won detail (6-1, 8-0) but looked less like a photograph (2-6, 0-8). |
| Lens finish last, no blur over the whole frame | Measured by the same judges: light grain, halation, faint colour fringes and a slight barrel won 8-0 as photograph and as film frame on three shots, for less fine detail (0-8); 1.5 px of blur over the whole frame lost detail (0-8) and won nothing. A little softness and darkening toward the corners is what a lens does: keep it. The photoreal profile has grain and halation, but its grain (0.005) is not the one they tested, so the vote does not prove our default. |
| Long takes                                  | In one long take give the viewer something new every 4-5 s: a thing enters, a light changes, the move reveals (advice). Shorts change faster, see Pace measurements in `--ref review`. |
| Through someone's eyes                      | The view turns a few frames before the body follows, and stays on its goal while the body settles.                                                                                                                                                                                                                                                                                                                                              |
| Transitions                                 | Watch the join once with the effect off: if direction, speed or eye position do not carry over, the effect only hides it. |

## Baked camera paths (`live-studio/camera-bake`)

Never write a per-film cam.json generator: a film's `tools/camera.ts` holds only its stops and flights, and `bun tools/camera.ts` (from the film folder, rerun after every retune or `beats` retime) bakes them.

```ts
import { bakeCamera, flight, stops } from "live-studio/camera-bake";

import { cue } from "../src/beats";

const door = cue("door");
bakeCamera({
  // [second, lens, looked-at point, vertical fov]: monotone cubic, two stops alike are a still
  open: stops([[0, [0, 2, 9], [0, 1, 0], 40], [1.2, [0, 2, 9], [0, 1, 0], 40], [door, [0, 1.8, 7.2], [0, 1, 0], 40]]),
  // one curve through `path` with speed kept through every point; speed [t, m/s] is scaled to cover it
  sweep: flight({ from: door, to: door + 4, path: [[0, 1.8, 7.2], [0.3, 1.75, 6.4], [0.5, 1.7, 5.6]], speed: [[door, 0], [door + 1.5, 0.6], [door + 4, 0]], look: [0, 1, 0], fov: [[door, 40], [door + 4, 36]] }),
});
```

- Every key time is a scene second (the clock of `from` and `to`). `look` is a point, `[t, point][]`, or `(t, lens, metresFlown) => point`; `fov` a number or `[t, deg][]`; `cut: true` makes a track start on a hard cut. A flight whose path points are all equal keeps the lens still (a pan or tilt).
- A stop may also be `[second, pose]` with the `{ p, l, fov }` that `see()` returns: `[2, see(target, dist, azDeg, pitchDeg)]`. `framePoint()` returns only the looked-at point, for the third value of a stop or for `look`.
- Optics ride in the same file: a stop's pose, `stops(rows, { ... })` for a whole track, and `flight` take `mm` (instead of `fov`), `fstop`, `focus`, `handheld`, `roll` (flights also `[t, value][]`). Numbers ease, a `focus` or `handheld` name switches at its row, and a track that names none is sharp, level and not handheld; a field the bake cannot carry is refused.
- `stops` come to rest at their first and last row; a flight without `speed` goes rest to rest.
- `bakeCamera(tracks, { shots: [[t, name, what]] })` writes shots.json too, ids from the names, so two shots cannot share a name.

What a rebake does (one film has one bake script; every row it writes carries `bake`):

- Camera keys belong to the script: each run replaces all baked keys. A key changed in Studio or by hand is listed under `WARNING` and saved in `.studio/bake-dropped.jsonl`; to change a move, change the script. Studio keying a frame that already has a baked row only edits that row, so it goes the same way.
- Shots merge field by field: a field the script changed wins, your other changes and added fields stay. A change the script overwrote, or made on a shot it removed or renamed, is listed and saved the same way.
- Rows added in Studio are kept. At a script cut (and a Studio shot at a script shot's second) the script wins: the Studio row, a cut's tail with it, is dropped and listed. A muted key is kept and moves nothing, unless it is the first row of cam.json, which is always read.
- The baked move bends 1 s either side of an added camera key, within its cut; an anchored key or `mm` on an `fov` track cannot be followed and is warned. A cut added in Studio (split shot) and its tail bend nothing, so inside a baked move it shows one frame of its angle (on a track's last baked key before a gap, the lens stays off the script until the next track starts): for a new angle end the running track there and start a `cut: true` track, or run the delete commands the warning names. A baked row deleted in Studio comes back.
- Rows neither the bake nor Studio wrote are never deleted: camera keys outside the tracks' spans stay and are counted in the output; one inside a span, or a shot not in `shots`, stops the bake, is named, and nothing is written. The template's untouched cam.json and shots.json rows are replaced. A row in the way that holds a person's edits returns even to a deleted file: remove it with `bun run film cam delete --id <id>` (`film shots delete`); the refusal says so.

The bake prints its report: speed, turn and fov in scene seconds, `GAP` where no track covers a stretch (the lens glides across it), `JOIN` where two tracks meet at different lens speeds; `bun run film cam.motion [--from s --to s]` prints the report for any cam.json without a browser (path only: spans on anchored keys are left out, and they and handheld need `--check motion:cam`).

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
