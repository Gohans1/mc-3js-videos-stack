# Zicore/swash

**Verdict: take parts.** The best beach and underwater view of all the repositories in this survey, already WGSL on the three.js version we are moving to. Take the shore, the sea with its foam, the underwater view, and two notes that help the port today. For the open sea its waves need longer tiles, and a swell that we add ourselves.

## What it is

A beach in the browser that you can walk on, dive from and dig in. Waves break, run up the sand, soak it, leave foam and drain back, all from one simulation.

## What we take

Our paths are proposals. The film side does not exist yet.

| Upstream | Goes to | Why |
| --- | --- | --- |
| `src/sim/water.wgsl`, `src/sim/surf.wgsl`, `src/sim/Water.ts` | `packages/film-stage/src/shore/` | Shallow water that breaks, throws a roller forward and runs up the sand. Ours moves a flat line with a sine (`shoreY` in `water-fft.ts`) |
| foam in `src/sim/water.wgsl`, drawn with `foam.wgsl` from `sea` | same folder | Foam that is made where water breaks, is carried by the current, and dies. Ours appears wherever the surface is folded at that moment, so it has no past |
| wetting parts of `src/sim/Sand.ts`, `src/sim/sand/`, `src/shaders/sand.wgsl`, `src/render/materials/sand.wgsl`, `water.wgsl` | same folder | Sand darkens, shines while a film lies on it, and dries. Read them for the wetness; leave the digging |
| `src/ocean/spectrum.ts`, `WindWaves.ts`, `windwaves.wgsl`, `mips.wgsl` | `packages/film-stage/src/ocean.ts` | Wave height and steepness follow measured seas (Elfouhaily, Cox and Munk). Whitecap cover follows measured data (Monahan) and foam lives 3.85 s. Has a seed and a 1024 s loop. As shipped it holds **only waves shorter than 8 m**: at 8 m/s of wind about 7 % of the energy, at 15 m/s about 1.5 %. With a first tile of 400 m and `cutoff` 400, or 2,400 m and 1000 for swell, the same code holds them all, and no wave twice; numbers in the survey. Swell from far away is added by us inside `windwaves.wgsl`. `longwaves.ts` is not for the open sea: it makes the swell of the beach and goes to `shore` |
| `src/render/Patches.ts` | same file | The mesh of the sea: vertices at fixed places in the world, fine near the camera, coarse far away. Ours is one flat grid |
| `lab/ocean/main.ts`, `lab/ocean/sea.wgsl` | same file | The only place where swash draws an open sea: how the wave functions are put together into a surface, its light, and a view straight down for checking repetition. Its sky, sand, foam and long waves are stand-ins; ours or other files replace them |
| `src/shaders/foam.wgsl`, `src/render/foam/`, `src/render/underwater/optics.wgsl` | same file | How foam looks close up, and the colour of the water. `sea` needs both, and does not wait for `shore` |
| `src/shaders/ocean.wgsl` | same file, and again in `packages/film-physics/src/float.ts` | `ocean_blend` hides that the tiles repeat: random triangles, each moved and blended. The reader for boats must do exactly the same |
| wetting in `src/world/rocks/rock.wgsl` | `packages/film-stage/src/shore/` | Stones darken up to the line the water reached, keep a film that runs off, and dry in patches. We have nothing that knows how high the water came |
| tests `lab/ocean/steps/{statistics,slopes}.mjs`, `lab/water/tests.ts` | beside the ported parts | Wave height, slopes and foam cover against measured laws; the light's slopes against the drawn surface; stones in the solver against known solutions |
| `src/render/underwater/` | `packages/film-stage/src/underwater.ts` | The line where water crosses the lens, a draining film and drops on the glass, light shafts and bubbles. We have nothing for the waterline or the draining film. Drops of rain on glass we do have (`RainGlassEffect`), and those stay. Its shafts win under water; they need one more test so that objects cut them |
| `src/render/Caustics.ts` | same file | Light patterns made from the same waves that are seen above |
| `src/physics/waterForces.ts`, `hull.ts` | `packages/film-physics/src/float.ts` | Push of water on small bodies from the volume that is under water, face by face. Ours, `bakeBuoyancy`, tests one point |
| `docs/notes/look-targets.md` | `skill-data/lighting/references/` | Measured beach numbers for checking a picture: damp sand 0.72 of dry brightness, soaked sand 0.50, foam 1.3, drained sand roughness 0.55 |
| `docs/notes/three-cookbook.md` | read now, by whoever ports `film-stage`; do not copy | How r187's WebGPU renderer really behaves: own textures in materials, WGSL inside materials, compute, shadows, temporal anti-aliasing, timestamps, and a table of traps |

## What we leave out

- `src/audio/dsp/`: the surf is synthesised. We use real recordings.
- `src/render/sky/`: a good sky model in WGSL, but cloud-atlas gives sky and clouds from one model. Use this one as the WGSL example while porting that; its `atmosphere.ts` also shows how to get the sun's colour on the CPU.
- Digging, sand castles, pail, sand balls, walking visitor, photo mode, interface, island plants. A film does not play with sand; footprints would be the one reason to return to `src/sim/sand/`.
- `src/ocean/SeaField.ts` and `sea.wgsl`: the author writes "Not used by the app yet".
- Seagrass, seaweed and dune grass in `src/world/life/`: good, bent by the simulated current; on the doubtful list. They step forward with the beach.
- `src/render/spray/`: judge again after the shore works. We have spray (`createWaterSpray`), and this one calls `Math.random`.

## Files that hold the behaviour

| Subject | Files |
| --- | --- |
| Shore water | `src/sim/{Water.ts,water.wgsl,surf.wgsl}`, `src/shaders/foam.wgsl`, `src/ocean/{seaSample,longwaves}.ts` |
| Wet stones | `src/world/rocks/rock.wgsl`; `src/world/rocks/rockMaterial.ts` shows its inputs |
| Wet sand | `src/sim/{Sand,SolidMap,World}.ts`, `src/sim/sand/{SandNext,DetailField,BodyMaps,BindCache}.ts`, and `Tools.ts` with `law.ts`, which must come along with an empty list, `src/sim/sand/{common,detail,grid,ground,sample,shapes}.wgsl`, `src/shaders/{sand,noise}.wgsl` |
| Drawing the shore | `src/render/materials/`, `src/render/foam/`, `src/render/sand/`, `src/render/{common.wgsl,wgsl.ts,SkyOcclusion.ts,FarMap.ts}`, and `src/render/Caustics.ts` for the bed. The full list with its inputs is in `shore` in the survey |
| Sea | `src/ocean/{WindWaves,spectrum}.ts`, `src/ocean/{windwaves,mips}.wgsl`, `src/shaders/{ocean,foam}.wgsl`, `src/render/Patches.ts`, `src/render/foam/`, `src/render/underwater/optics.wgsl`, `lab/ocean/{main.ts,sea.wgsl}` |
| Underwater | all of `src/render/underwater/`, `src/render/Caustics.ts`, the branch `face < 0` in `src/render/materials/water.wgsl`; `src/render/View.ts` shows the two hooks and the order of the passes |
| Small bodies | `src/physics/{waterForces,hull,math}.ts` |
| Replaced by ours | `src/gpu/` (by `gpu-core`), `src/app/contracts.ts`, `src/app/quality.ts`, `src/physics/{Rigid,Ground}.ts` (by `film-physics`), `src/render/{View,Solids,SunShadow,Frame,BodyPool}.ts` |
| Replaced, but the text is joined into the shaders, so ours must offer the same functions | `src/world/scenes/` (the ground, and `scene_shelter`, how much swell reaches a spot; the water solver needs it), `src/shaders/sky.wgsl` (by our sky), `src/render/spray/landing-sample.wgsl` (`spray_landing`: where drops fell; return zero until we have spray) |

Found by following the imports from each part. The whole chain is 129 files, but most of it is reached only through the settings and the page.

## Weight

- Clone: 7.6 MB without the large files.
- Source text of the parts: water and sand 313 KB, spray 137 KB, underwater 119 KB, sea 101 KB, foam 85 KB. Much less after the unused parts go.
- GPU, measured by the page's own timers on our RTX 3060, headless Chrome, 1280 × 720, quality `high`: **20.9 ms a frame**. Scene 6.2, sand 4.5, surf 3.0, water 2.9, shadow 0.8, sand detail 0.7, caustics 0.6, sea waves 0.2.
- Dependencies: three 0.187 and Rapier 0.21, both already ours.

## Fit

- **Licence:** code MIT. Stones and shells come from Poly Haven scans, CC0; plants from TreeGen Studio, MIT. We take no assets.
- **WebGPU:** yes, three.js r187 with raw WGSL compute.
- **Picture depends only on time:** no. Only the shape of the sea waves does. A film needs saved states and replay; the survey gives the plan and its cost. What to change:
  - Shore, sand, foam and spray step forward at 1/60 s. After a reset the swell grows for 6 s (`ramp` in `World.ts`), so a shot needs a run-in of fixed length. `World.advance(seconds, dt)` repeats a run in fixed steps.
  - `Water.step()` picks its number of small steps from numbers the graphics card returns some frames late (`deepestAhead`, `fastest`). Fix that number.
  - Sea foam fades slowly: 35 % after 4 s, 1 % after about 18 s. The movement of gusts is added up step by step.
  - `Underwater.ts` learns the water level at the camera from the graphics card about 0.06 s late. The film on the lens lives 3 s, drops up to about 6 s with their wait.
  - The noise of the shafts counts drawn frames.
- **Seeds:** the sea has one. `Math.random` in `src/render/spray/splash.ts` and `src/render/underwater/drops.ts` must be replaced. `src/sim/sand/Tools.ts` uses it too, for heaps of dug sand, which we leave.
- **Windows:** runs.
- **Alive:** very young, 16 commits, 228 stars. No releases and no automated tests in the repository.

## Evidence

- Read commit `339d120f`. Source read for all parts above.
- Ran the author's hosted page on the RTX 3060. Pictures in `E:\mc-webgpu\scratch\refs\refs-water-sky\shots`: `swash-start.png`, `swash-start2.png`, `swash-low.png`, `swash-under.png`, `swash-line.png`, `swash-foam.png`, `swash-lagoon.png`; together in `sheets\swash-run2.jpg`.
- By eye: rolling foam, the wet band and wet stones look real at a glance. Small blocks show on the edge of the foam and roller at 720p. This is the most natural water in the survey.
- Under water it is just as good: light patterns on the sand, their reflection on the underside of the waves, foam seen from below.
- `swash-foam.png` missed the foam. The camera landed at water level, so it shows a clean half-in, half-out view, but also a bright green band at the horizon and grass that seems to hang in the air. Check that view early when porting.
- Repeats itself, partly proven: a reviewer of this survey ran the water solver twice on this card. Grid 1024, 1,200 steps (20 s), swell 0.42 and 0.8 m, three different timings of the read-back. The final depth was the same in every cell. Not covered: sand, foam, spray, underwater, other cards, and starting again from a saved state.
- The author's own timings are from an RTX 5090.

## Following upstream

- Repository: https://github.com/Zicore/swash, branch `main`
- Judged: `339d120f44c268ef43c3d9b30b94b7cc63fcadc8`, 2026-12-18. No release; `package.json` says 0.1.0.

| Upstream path | Our path | Kind |
| --- | --- | --- |
| `src/sim/water.wgsl`, `src/sim/surf.wgsl`, `src/sim/Water.ts`, wetting in `src/sim/Sand.ts`, `src/sim/sand/`, `src/sim/SolidMap.ts`, `src/shaders/{sand,noise}.wgsl`, `src/render/materials/`, `src/render/sand/`, `src/ocean/{seaSample,longwaves}.ts` | `packages/film-stage/src/shore/` | to be adapted, proposed |
| `src/ocean/{WindWaves,spectrum}.ts`, `src/ocean/{windwaves,mips}.wgsl`, `src/shaders/{ocean,foam}.wgsl`, `src/render/Patches.ts`, `src/render/foam/`, `src/render/underwater/optics.wgsl`, `lab/ocean/{main.ts,sea.wgsl}` | `packages/film-stage/src/ocean.ts` | to be adapted, proposed |
| `src/render/underwater/`, `src/render/Caustics.ts` | `packages/film-stage/src/underwater.ts` | to be adapted, proposed |
| `src/world/rocks/rock.wgsl` | `packages/film-stage/src/shore/` | to be adapted, wetting only, proposed |
| `src/shaders/ocean.wgsl` (`ocean_hash`, `ocean_blend`), `src/physics/{waterForces,hull,math}.ts` | `packages/film-physics/src/float.ts` | to be adapted, proposed |
| `lab/ocean/steps/{statistics,slopes}.mjs`, `lab/water/tests.ts` | tests beside the parts | to be adapted, proposed |
| `lab/sky/truth.json` | test of `packages/film-stage/src/atmosphere.ts` | only as check numbers, proposed |
| `docs/notes/look-targets.md` | `skill-data/lighting/references/` | to be adapted, proposed |

**Keep when updating:** every value in the settings table of `sea` in the survey (two tile layouts with `cutoff` 400 and 1000, `depth` 200, `film` 0, `spread` 1, the fetch for each wind), our swell, foam from more than one tile, gusts in the light only, the curve of the earth, our boxes, 18 levels and an error for too many patches in `Patches.ts`, the drawn surface as the end of the water in `haze_at`, the sea column of the table in `underwater`, six steps in the waterline hook, the reader in `float.ts` changed together with `ocean_blend`, a fixed number of small steps, seeded drops, drawing by saved states instead of a running clock, recorded sound instead of synthesis, and Jerlov water colours from `skill-data/pbr-tables/jerlov-water.json`.

**Update:** `git diff 339d120f44c268ef43c3d9b30b94b7cc63fcadc8..HEAD -- src/sim src/ocean src/shaders src/render/foam src/render/materials src/render/sand src/render/common.wgsl src/render/wgsl.ts src/render/Patches.ts src/render/View.ts src/render/underwater src/render/Caustics.ts src/physics/waterForces.ts src/physics/hull.ts src/physics/math.ts src/world/rocks src/world/scenes src/sim/World.ts lab/ocean lab/water docs/notes`. Then draw the shore test shot in order and in shuffled order; frames must match. The height test in the survey's `float` must pass. The brightness ratios must stay inside the table.
