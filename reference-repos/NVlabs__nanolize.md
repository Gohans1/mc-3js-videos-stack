# NVlabs/nanolize

**Verdict: take parts.** Its findings on why a picture looks rendered are the best thing in this whole survey. Its model of small real cameras comes second. The system itself cannot run here.

## What it is

Three things in one repository: a skill that asks for shorter code, a tool that shrinks Python repositories, and a large system in which many AI agents make a film in Blender on a cluster. The craft knowledge is in 24 short texts, called cards, and 11 more like them in other folders.

## What we take

Paths are under `nano-code2video/harness/`. Apache-2.0. The verdict for every card, every program in `kit/`, the other folders and the seven film branches is in [the nanolize table](../docs/port/refs/refs-tools-nanolize-cards.md), which also says what its authors measured and what is only their opinion.

| Upstream | Gives | Goes to |
| --- | --- | --- |
| `SCENE.md` (the reasons, ranked over six films), `kit/cards/real.md`, `density.md`, `lens.md`, `motion.md`, `frame.md`, `light.md` | The list of reasons why a frame looks rendered, and the votes that limit it | `skill-data/core/references/film.md`, `review.md`, `camera.md` |
| `kit/cards/food.md`, `paving.md`, `assets.md`, `wet.md`, `nature.md` | Short rules for food, roads, scans, rain and forests | `film.md` |
| `kit/fitout/CARD_wear.md` | Where age shows on a thing, how large the marks are, and which light shows them | `film.md`, `review.md` |
| `kit/cards/lensfilm.md`, `qc.md`, `sim.md` | Three checks for finishing effects, two checks for the finished film, and what a simulated set should show | `packages/film-stage/src/post.ts`, `review.md`, `film.md` |
| `kit/fitout/CARD_panels.md` | Letter sizes and switch spacing on real panels | `packages/film-props/src/electronics.ts` |
| `kit/flora/CARD_trees.md`, `CARD_under.md` | How deep a wood must be planted, and three mistakes on the ground | `packages/film-stage/src/forest.ts`, `film.md` |
| `kit/people/CARD.md`, `kit/closeup/README.md` | How much feet may slide in a bend; how far finger joints go | `packages/real-actor/src/crowd.ts`, `natural-hands.ts` |
| `kit/graphic/facts.py` | Check the numbers in a graphic or script against a list of facts | `rewrite-script` |
| `judge/TELLS.md`, `LINEUP.md`, `COLDREAD.md`, `close/` | Ways to look: beside three photographs, among four pictures, and retold by somebody new to it | `qa-workflow.md`, `review.md` |
| `roles/READINGS.md`, `DP.md`, `MOTION.md`, `SHOT.md` | Four lines: clocks do not run backwards over a cut; the camera's height has a reason; air, light, machines and distance move with loop lengths that never line up; a long take needs something new every four to five seconds | `film.md`, `camera.md` |
| `docs/PHOTO.md`, `docs/LIMITATIONS.md` | A judge must first tell known photographs from known renders. One picture against one picture proves little: the same brief run twice was preferred 85:15, 5:95 and 78:22 | `.claude/skills/compare-video/references/qa-workflow.md` |
| `kit/camlike.py`, `kit/cards/camlike.md` | Pictures that look filmed by a phone, news crew, action camera, dash camera or security camera | new `packages/film-stage/src/small-camera.ts`, with `post.ts` and `post-meta.ts` |
| `kit/tremble.py`, its test only | Finds camera shake that repeats like a machine | `packages/film-kit` tests |

**Small camera, compared with ours.** It is four parts: lens, shutter and focus, exposure, finish. Shutter, focus, grain, vignette and sharpening already exist in our renderer, so a preset only sets them. New are an exposure that reacts late, and noise that grows in shadows.

- **First: `phone` and `broadcast`.** Their lines are straight, so our normal camera is enough.
- **Second: `action`, `dash` and `security`.** Their lens is truly bent. The film has to be drawn wider and larger first: 1.8, 2.5 and 4.0 times the pixels of 4K, calculated from the lens formula.

The hooks and the table are in `../docs/port/refs/refs-tools.md`, category `small-camera`. `security` replaces our `cctv` screen effect once it exists.

## What we leave out

- **The system.** It needs Slurm, Linux, CUDA and two paid AI subscriptions. Its own report gives $4 to $17 for one of the two model families on a ten-second scene, and far more for films.
- `nano-skill` and `nanolize`. They push for the fewest tokens, with no README or command line, which is against how this repository works. The useful half, simple code, is already in `AGENTS.md`.
- `nano-code2video/skill`: one short guide per renderer. `mc-films`, `cinetic` and `threejs-cinematic-scenes` go further.
- `kit/cammount.py` and `kit/wet.py`: the first needs tracked reference footage, the second builds in Blender.
- `kit/photostats.py`: doubtful, see the survey.
- `soundcheck.py`: checks sounds made in code. We use recordings and `earshot`.
- The code of seven films, each on its own branch. Their file lists were compared with `kit/`: only one shared program is missing in main, a flame and smoke simulation for Blender (`kit/gas.py` in `code2video-apollo-11`). We have `volumetric-fx.ts`.
- `kit/cards/fitout.md` and `kit/graphic/CARD.md`: counts of screws and cables in working rooms, and the vote on graphics. Cut from `film.md` so that the list stays short.
- `sky.md`: handed to the survey refs-water-sky, `docs/port/refs/refs-water-sky.md`.

## Weight

The craft notes are a few pages of text. The straight cameras add one small brightness reading per metered moment, once per shot, and one small shader step. The bent ones add the larger picture above; the security camera needs about 267 MB for one layer of it in half-float colour. No speed was measured. No dependency. The source is 96 MB.

## Fit

A late exposure depends on earlier frames. To keep each frame a function of time, measure the shot's brightness once, store the exposure curve with the film, and read it by time. Upstream does much the same with a file per shot. Noise is seeded. The source calls its camera numbers estimates, not measurements of real cameras. A research preview, 2,500 stars, active.

## Evidence

Read commit `1eabee60`: README, all 24 cards and the 11 further texts (of the two `operate` guides only the opening), the photograph document and parts of the limitations, four judge texts and three role texts, and parts of two more, the camera program, and `tremble.py`, `cammount.py`, `wet.py`, `photostats.py`, `animatic/measure.py` and `closeup/perform.py`. The other programs were judged from their own description. The film branches: README files, file lists and four files. Only the shake test was run, on our nine recorded shakes: eight pass, `BIKE_ON_GRAVEL_2D` just misses. No finished film was watched. Its own document says reviewers took none of 126 frames for a photograph at first sight.

## Following upstream

- Repository: https://github.com/NVlabs/nanolize, branch `main`
- Judged: `1eabee609a29f047d9212e2050ff4a72708984c3`, 2026-12-24, harness version 0.1.0

| Upstream path | Our path | Kind |
| --- | --- | --- |
| `nano-code2video/harness/kit/cards/*.md`, those marked "take", and `SCENE.md`, except `lensfilm.md`, `qc.md`, `fitout.md` and `camlike.md`; `fitout/CARD_wear.md`, `flora/CARD_under.md`; one vote each from `people/CARD.md` and `closeup/README.md` | `skill-data/core/references/film.md`, `camera.md` | idea only, in the repository |
| `nano-code2video/harness/kit/graphic/facts.py` | `.claude/skills/rewrite-script/SKILL.md` | idea only, in the repository |
| `nano-code2video/harness/judge/`, `roles/`, `kit/animatic/measure.py`: the files named above | `review.md`, `qa-workflow.md`; `film.md`, `camera.md` | idea only, in the repository |
| `nano-code2video/harness/docs/PHOTO.md`, `LIMITATIONS.md` | `.claude/skills/compare-video/references/qa-workflow.md` | idea only, in the repository |
| `cards/lensfilm.md`, `cards/qc.md`, `CARD_panels.md`, `CARD_trees.md`, and the numbers in `people/CARD.md` and `closeup/README.md`, all under `nano-code2video/harness/kit/` | the files named above | idea only, proposed |
| `nano-code2video/harness/kit/fitout/CARD_wear.md`, wear by place and in millimetres | `packages/film-stage/src/shaders.ts` | idea only, proposed |
| `nano-code2video/harness/kit/camlike.py` | `packages/film-stage/src/small-camera.ts`, `post.ts`, `post-meta.ts` | to be adapted, proposed |
| `nano-code2video/harness/kit/tremble.py` | `packages/film-kit` tests | idea only, proposed |

**Changed on purpose in the notes:** things sink 1 to 3 mm only into soft ground, because `--check clearance` reports clipping above 0.5 mm; the pixel size uses our vertical `fov`; the card's black and white limits are left out, because ours are stricter; the working f-stops come before the card's limits; its advice that no camera stands perfectly still is left out, because the creator wants it still.

**Keep:** the difference between measured and opinion; exposure read from a stored curve; presets that set our existing effects instead of new copies of them; TSL.

**Update:** `git diff 1eabee60..HEAD -- nano-code2video/harness/kit/camlike.py nano-code2video/harness/kit/tremble.py nano-code2video/harness/kit/graphic/facts.py nano-code2video/harness/SCENE.md nano-code2video/harness/judge nano-code2video/harness/roles nano-code2video/harness/docs ':(glob)nano-code2video/harness/kit/**/*.md'`. Check the cameras by drawing the same frames in a different order: the pictures must be identical. Check the notes with the kitchen table test in category `craft-notes`.
