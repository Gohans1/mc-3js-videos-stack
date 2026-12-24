# Zicore/swash

**Verdict: take parts.** The best water of all the repositories in this survey, already WGSL on the three.js version we are moving to. Take the shore, the sea waves, the underwater view, and two notes that help the port today.

## What it is

A beach in the browser that you can walk on, dive from and dig in. Waves break, run up the sand, soak it, leave foam and drain back, all from one simulation.

## What we take

Our paths are proposals. The film side does not exist yet.

| Upstream | Goes to | Why |
| --- | --- | --- |
| `src/sim/water.wgsl`, `src/sim/surf.wgsl`, `src/sim/Water.ts` | `packages/film-stage/src/shore/` | Shallow water that breaks, throws a roller forward and runs up the sand. Ours moves a flat line with a sine (`shoreY` in `water-fft.ts`) |
| `src/shaders/foam.wgsl`, `src/render/foam/foamBake.wgsl`, `foamTextures.ts` | same folder | Foam that is made where water breaks, is carried by the current, and dies. Ours appears wherever the surface is folded at that moment, so it has no past |
| wetting parts of `src/sim/Sand.ts`, `src/sim/sand/`, `src/shaders/sand.wgsl`, `src/render/materials/sand.wgsl`, `water.wgsl` | same folder | Sand darkens, shines while a film lies on it, and dries. Read them for the wetness; leave the digging |
| `src/ocean/spectrum.ts`, `WindWaves.ts`, `windwaves.wgsl`, `mips.wgsl`, `longwaves.ts` | `packages/film-stage/src/ocean.ts` | Wave slopes match measured seas (Elfouhaily, Cox and Munk). Whitecap cover follows measured data (Monahan) and foam lives 3.85 s. Has a seed and a 1024 s loop |
| `src/render/underwater/` | `packages/film-stage/src/underwater.ts` | The line where water crosses the lens, a draining film and drops on the glass, light shafts and bubbles. We have nothing for the waterline or the wet lens |
| `src/render/Caustics.ts` | same file | Light patterns made from the same waves that are seen above |
| `src/physics/waterForces.ts`, `hull.ts` | `packages/film-physics/src/float.ts` | Push of water on small bodies from the volume that is under water, face by face. Ours, `bakeBuoyancy`, tests one point |
| `docs/notes/look-targets.md` | `skill-data/lighting/references/` | Measured beach numbers for checking a picture: damp sand 0.72 of dry brightness, soaked sand 0.50, foam 1.3, drained sand roughness 0.55 |
| `docs/notes/three-cookbook.md` | read now, by whoever ports `film-stage`; do not copy | How r187's WebGPU renderer really behaves: own textures in materials, WGSL inside materials, compute, shadows, temporal anti-aliasing, timestamps, and a table of traps |

## What we leave out

- `src/audio/dsp/`: the surf is synthesised. We use real recordings.
- `src/render/sky/`: a good sky model in WGSL, but cloud-atlas gives sky and clouds from one model. Use this one as the WGSL example while porting that; its `atmosphere.ts` also shows how to get the sun's colour on the CPU.
- Digging, sand castles, pail, sand balls, walking visitor, photo mode, interface, island plants. A film does not play with sand; footprints would be the one reason to return to `src/sim/sand/`.
- `src/ocean/SeaField.ts` and `sea.wgsl`: the author writes "Not used by the app yet".
- `src/render/spray/`: judge again after the shore works. We have spray (`createWaterSpray`), and this one calls `Math.random`.

## Weight

- Clone: 7.6 MB without the large files.
- Source text of the parts: water and sand 313 KB, spray 137 KB, underwater 119 KB, sea 101 KB, foam 85 KB. Much less after the unused parts go.
- GPU, measured by the page's own timers on our RTX 3060, headless Chrome, 1280 × 720, quality `high`: **20.9 ms a frame**. Scene 6.2, sand 4.5, surf 3.0, water 2.9, shadow 0.8, sand detail 0.7, caustics 0.6, sea waves 0.2.
- Dependencies: three 0.187 and Rapier 0.21, both already ours.

## Fit

- **Licence:** code MIT. Stones and shells come from Poly Haven scans, CC0; plants from TreeGen Studio, MIT. We take no assets.
- **WebGPU:** yes, three.js r187 with raw WGSL compute.
- **Picture depends only on time:** no. The sea waves do; shore, sand, foam and spray step forward at 1/60 s. `World.advance(seconds, dt)` repeats a run in fixed steps. A film needs either a bake of the shot, or saved states every few seconds with replay from the nearest one.
- **Seeds:** the sea has one. `Math.random` in `src/render/spray/splash.ts` and `src/render/underwater/drops.ts` must be replaced.
- **Windows:** runs.
- **Alive:** very young, 16 commits, 228 stars. No releases and no automated tests in the repository.

## Evidence

- Read commit `339d120f`. Source read for all parts above.
- Ran the author's hosted page on the RTX 3060. Pictures in `E:\mc-webgpu\scratch\refs\refs-water-sky\shots`: `swash-start.png`, `swash-start2.png`, `swash-low.png`, `swash-under.png`, `swash-line.png`, `swash-foam.png`, `swash-lagoon.png`; together in `sheets\swash-run2.jpg`.
- By eye: rolling foam, the wet band and wet stones look real at a glance. Small blocks show on the edge of the foam and roller at 720p. This is the most natural water in the survey.
- Under water it is just as good: light patterns on the sand, their reflection on the underside of the waves, foam seen from below.
- `swash-foam.png` missed the foam. The camera landed at water level, so it shows a clean half-in, half-out view, but also a bright green band at the horizon and grass that seems to hang in the air. Check that view early when porting.
- Not checked: that the same seed gives the same shore twice. The first worker must prove it.
- The author's own timings are from an RTX 5090.

## Following upstream

- Repository: https://github.com/Zicore/swash, branch `main`
- Judged: `339d120f44c268ef43c3d9b30b94b7cc63fcadc8`, 2026-12-18. No release; `package.json` says 0.1.0.

| Upstream path | Our path | Kind |
| --- | --- | --- |
| `src/sim/water.wgsl`, `src/sim/surf.wgsl`, `src/sim/Water.ts`, `src/shaders/foam.wgsl`, `src/render/foam/`, wetting in `src/sim/Sand.ts`, `src/sim/sand/`, `src/shaders/sand.wgsl`, `src/render/materials/` | `packages/film-stage/src/shore/` | to be adapted, proposed |
| `src/ocean/` without `SeaField.ts`, `sea.wgsl` | `packages/film-stage/src/ocean.ts` | to be adapted, proposed |
| `src/render/underwater/`, `src/render/Caustics.ts` | `packages/film-stage/src/underwater.ts` | to be adapted, proposed |
| `src/physics/waterForces.ts`, `src/physics/hull.ts` | `packages/film-physics/src/float.ts` | to be adapted, proposed |
| `docs/notes/look-targets.md` | `skill-data/lighting/references/` | to be adapted, proposed |

**Keep when updating:** seeded drops, drawing by saved states instead of a running clock, recorded sound instead of synthesis, and Jerlov water colours from `skill-data/pbr-tables/jerlov-water.json`.

**Update:** `git diff 339d120f44c268ef43c3d9b30b94b7cc63fcadc8..HEAD -- src/sim src/ocean src/shaders src/render/foam src/render/materials src/render/underwater src/render/Caustics.ts src/physics/waterForces.ts src/physics/hull.ts docs/notes`. Then draw the shore test shot in order and in shuffled order; frames must match, and the brightness ratios must stay inside the table.
