# NVlabs/nanolize

**Verdict: take parts.** The system cannot run here. Its model of a small real camera and its test against photographs are both worth having.

## What it is

Three things in one repository: a skill that asks for shorter code, a tool that shrinks Python repositories, and a large system in which many AI agents make a film in Blender on a cluster.

## What we take

Paths are under `nano-code2video/harness/`. Apache-2.0.

| Upstream | Gives | Goes to |
| --- | --- | --- |
| `kit/camlike.py` (`KINDS`, `settle`, `respond`, `finish`) and `kit/cards/camlike.md` | Pictures that look filmed by a phone, dash camera, action camera, security camera or news crew: a bent lens, everything sharp, a short shutter, noise in lifted shadows, a sharpening line, and an exposure that reacts late | new `packages/film-stage/src/small-camera.ts`, one preset per kind |
| `docs/PHOTO.md` | A judge must first tell known photographs from known renders before its opinion of our frames counts | `.claude/skills/compare-video/references/qa-workflow.md` |
| `docs/LIMITATIONS.md`, one finding | Two runs of the same brief were preferred 85:15, 5:95 and 78:22. One picture against one picture proves little | same |
| `kit/photostats.py`, idea | Numbers that tell a render from photographs: edges one pixel wide, noise in shadows, flat areas, corner fall-off | doubtful, see the survey |

**Compared with ours.** `film-stage` has a `cctv` screen effect: scan lines, grain, vignette and a green tint. A search of `film-stage` found no exposure that adapts, and a search of all packages found no rolling shutter. The new security preset should replace `cctv`, not stand beside it.

## What we leave out

- **The system.** It needs Slurm, Linux, CUDA and two paid AI subscriptions. Its own report gives $4 to $17 for one of the two model families on a ten-second scene, and far more for films.
- `nano-skill` and `nanolize`. They push for the fewest tokens, with no README or command line, which is against how this repository works. The useful half, simple code, is already in `AGENTS.md`.
- `nano-code2video/skill`: one short guide per renderer. `mc-films`, `cinetic` and `threejs-cinematic-scenes` go further.
- The other cards, such as `light.md` and `figure.md`. `skill-data/lighting` covers light, and `figure.md` itself says it has no acting face and no approved close hand.
- `soundcheck.py`: checks sounds made in code. We use recordings and `earshot`.

## Weight

A few hundred lines and one post pass. Upstream states 6.8 seconds per 4K frame on the processor. Ours would run on the graphics card and is not measured. No dependency.

## Fit

A late exposure depends on earlier frames. To keep each frame a function of time, measure the shot's brightness once, store the exposure curve with the film, and read it by time. Upstream does much the same with a file per shot. Noise is seeded. The source calls its preset numbers estimates, not measurements of real cameras. A research preview, 2,500 stars, active.

## Evidence

Read commit `1eabee60`: README, parts of the limitations and photograph documents, the camera, light and figure cards, the camera presets and the heads of several checking programs. Nothing was run, and no finished film was watched. Its own document says reviewers took none of 126 frames for a photograph at first sight.

## Following upstream

- Repository: https://github.com/NVlabs/nanolize, branch `main`
- Judged: `1eabee609a29f047d9212e2050ff4a72708984c3`, 2026-12-24, harness version 0.1.0

| Upstream path | Our path | Kind |
| --- | --- | --- |
| `nano-code2video/harness/kit/camlike.py` | `packages/film-stage/src/small-camera.ts` | to be adapted, proposed |
| `nano-code2video/harness/docs/PHOTO.md`, `LIMITATIONS.md` | `.claude/skills/compare-video/references/qa-workflow.md` | idea only, proposed |

**Keep:** exposure read from a stored curve, and one TSL pass.

**Update:** `git diff 1eabee60..HEAD -- nano-code2video/harness/kit/camlike.py nano-code2video/harness/docs/PHOTO.md`. Check by drawing the same frames in a different order: the pictures must be identical.
