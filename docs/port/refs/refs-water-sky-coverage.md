# Coverage: every folder of the water and sky sources

Belongs to [refs-water-sky.md](refs-water-sky.md). It lists the first two folder levels of the seven repositories and the two worlds, with one verdict each.

**How sure a verdict is:**

- **read**: I opened the files the verdict rests on
- **part**: I read the files named, and only the opening lines or the notes of the rest
- Folders that hold code were first judged by name. Now their files' opening notes were read, and the main file was opened where it deals with water, sky, light or movement. These are "part" too. What is left under "names" is pages, pictures, tests, build files, licences and data
- **names**: judged from folder and file names only. Treat it as "nothing obvious here".

A script compared this list with `git ls-files` of each clone: no folder is missing, and none is listed that does not exist. That proves only that nothing was forgotten, not that a verdict is right.

## Zicore/swash

| Folder | Verdict | Basis |
| --- | --- | --- |
| `src/ocean` | take for `sea` and `shore`; `SeaField.ts`, `SeaFloor.ts` and their shaders are not used by the page itself | read |
| `src/sim` | take for `shore`; `Tools.ts` and `law.ts` come along with an empty list, because the sand does not build without them; leave `Rills.ts`, `Probes.ts` and `SurfSense.ts` (surf sound) | read |
| `src/shaders` | take `foam`, `ocean`, `sand`, `noise`; leave `island`, `sky` | read |
| `src/render` | take `underwater`, `foam`, `materials`, `sand`, `Caustics.ts`, `SkyOcclusion.ts`, `FarMap.ts`, and `Patches.ts` as the mesh of `sea`; `View.ts` as example for the hooks; `sky` as example; judge `spray` after the shore works; leave `post`, pail, body pool | part |
| `src/physics` | take `waterForces.ts`, `hull.ts`, `math.ts` for `float`; the rest is ours already (`film-physics`) | part |
| `src/gpu` | leave; `gpu-core` does this job | part |
| `src/app` | leave: page, controls, settings, camera of a visitor | part |
| `src/audio` | leave: made-up sound; we use recordings | part |
| `src/ui` | leave: interface | names |
| `src/world` | **take the wetting in `rocks/rock.wgsl` for `shore`**; `scenes/` gives the solver its ground and `scene_shelter()`, ours must do the same; seagrass and its field in `life/` are on the doubtful list; leave trees, camp and layout of this one island | part |
| `src` | leave: `main.ts` starts the page | read |
| `docs/notes` | use `three-cookbook.md` and `look-targets.md`; `ocean-scales.md` is the plan for joining sea and shore; the rest explains parts we leave | part |
| `docs/images` | leave: pictures | names |
| `lab` | leave: `harness.ts` opens the test pages | part |
| `lab/audio` | leave: a made-up beach to test the made-up sound | part |
| `lab/controls` | leave: tests of the visitor's hands and feet in a small beach of formulas | part |
| `lab/foam` | leave; its beach of formulas (`fields.wgsl`) shows foam without the solver, useful to judge the foam alone | part |
| `lab/hello` | leave: checks that the graphics card answers | part |
| `lab/life` | leave: page for the plants | part |
| `lab/ocean` | take `main.ts` and `sea.wgsl` for `sea`: the only place that draws an open sea; leave its stand-in sky and post. Bring `steps/statistics.mjs` and `steps/slopes.mjs` as tests | read |
| `lab/physics` | leave: tests of its own body solver; ours is Rapier | part |
| `lab/resolution` | leave: test of the automatic picture size, which a film must not have | part |
| `lab/rocks` | leave: checks its texture decoder | part |
| `lab/sand` | leave: page for a frozen beach with timings | part |
| `lab/sandsim` | leave: `checks.ts` measures digging and heaps | part |
| `lab/sea` | leave; checks for the unused sea field | part |
| `lab/sky` | use `truth.json` as check numbers for `atmosphere.ts`: sky brightness for several sun heights and hazes from a calculation over the whole spectrum | part |
| `lab/spray` | leave until spray is judged | part |
| `lab/three` | leave; `probes/p01` to `p11` are the tests behind the cookbook, look here when a claim in it is in doubt | part |
| `lab/ui` | leave | names |
| `lab/underwater` | leave: page with stand-in sand and sky; shows how the underwater part is fed | part |
| `lab/water` | bring `tests.ts` as model for tests of `shore`: water at, over and behind a stone against known solutions | part |
| `public` | leave: icons | names |
| `public/assets` | leave: CC0 stones and shells, plants; the clone holds only pointers to the large files | part |
| `tools` | leave: picture and timing scripts | names |
| `tools/assets` | leave: Blender and image scripts that build the stones and plants | part |

## karanganesan/ocean-live

| Folder | Verdict | Basis |
| --- | --- | --- |
| `src` | two ideas from `plume.hex`, `earline.hex`, `waterline.hex`; the code is for Apple chips | part |
| `docs` | leave: explains the above | part |
| `LICENSES` | leave | names |
| `deps` | leave: another project's code | names |
| `helpers` | leave | names |
| `helpers/mac` | leave: window, menus and sound output for macOS | names |
| `helpers/tests` | leave | names |
| `helpers/tools` | leave | names |

## apekshik/anywater

| Folder | Verdict | Basis |
| --- | --- | --- |
| `shoreline` | idea for `shore`: `bake.py`, `retention.js`, the channel table, filtering along the moving waterline (`front.py`), foam left on the sand (`drainage.py`) | read |
| `shoreline/impact` | **idea for spray at rocks in `shore`**: flights stored once, drawn at any moment; the solved rock itself is left | part |
| `web` | leave: the ocean page; swash and WateryJS are better | part |
| `web/vendor` | leave: `sea.js` is partly a port of Ultra Water (MIT), four tiles in WebGL; swash does the same in WGSL with measured heights | part |
| `interactions` | leave: WateryJS `hull.js` does the same and has tests | read |
| `film` | leave: cutting scripts and logos | names |
| `film/recordings` | take the three sounds from their first source | read |
| `film/encounter` | leave the orca and beluga film; the two CC0 models lie here, see the repository file; light at six depths in `photons.js` is on the doubtful list; the shafts in `shafts.glsl` take 32 steps and read made-up streaks, swash is better | part |
| `dive` | leave: puts the same dive into Blender from stored waves; the surface is not better than swash's | part |
| `blender` | leave: `profiles.py` holds settings for its Blender scenes | part |
| `blender/scripts` | leave: Blender versions of sea and spray; spray is start point plus time, which `createWaterSpray` has | part |
| `unreal` | leave: the same sea in HLSL, a sum of waves far away and stored waves near | part |
| `media` | leave | names |
| `shot` | leave: one camera path and its sound | names |
| `tests` | leave: tests of what we leave | names |
| `verification` | leave: compares the three programs | names |
| `verification/crests` | leave: test pictures and how they are compared | part |

## lovisdotio/cloud-lab

| Folder | Verdict | Basis |
| --- | --- | --- |
| `engine` | idea for `cloud-light-cache`; `trace.glsl` as picture target | read |
| `examples` | leave: camera paths through each cloud and the page | part |
| `tests` | leave | names |

## Michalogene/cloud-atlas

| Folder | Verdict | Basis |
| --- | --- | --- |
| `src/shaders` | take for `sky`; from `cloudShader.ts` only two helper texts, for full-screen passes and for the HDR file; leave its screen rays and single clouds | read |
| `src/weather` | take for `sky`; leave `SkyFluidLoader.ts` | read |
| `src/scene` | take the order of passes and the HDR capture from `CloudEngine.ts`; leave the rest | part |
| `src/sky` | take `deriveSeedParams` and the list of settings in `SkyRecipe.ts` | part |
| `src/export` | take for `sky`: writes the HDR file | read |
| `src` | leave: interface; `types.ts` holds only names for the page | part |
| `cli` | not taken; used by the optional tool in `install-later/cloud-atlas.md` | read |
| `mcp` | leave: the command line does the same | read |
| `colab` | leave: two notebooks that simulate clouds on a rented card (14 single clouds, and the three packs of `sky-fluid`). Only needed to make new ones | part |
| `scripts` | leave; `benchmark.mjs` shows how the author measures | part |
| `public` | leave: one picture | names |
| `public/sky-fluid` | leave for now: 3.4 MB of simulated cloud shapes that the hosted page uses in place of some noise; try the noise first, then compare | part |
| `public/volumes` | CC0 clouds for the asset shelf, when a film needs one | part |
| `docs/media` | leave: pictures, looked at | read |
| `.github/workflows` | leave | names |

## maxliebscher/WateryJS

| Folder | Verdict | Basis |
| --- | --- | --- |
| `src` | take nine files for `river`, with parts of `pass.js` and `textures.js`; `droplets.js`, `drainage.js`, `thicket.js` and `surf-zone.js` are listed as doubtful; `contact.js` is left, it needs earlier frames; `buoyancy.js` is an older, four-wave version of the boats; the rest is shore and shading, where swash is better | part |
| `src/offshore` | take ships (`vessel`, `hull`, `contact-field`, `spray`, `random`, `bow-wave`) and the method of `probes.js` for `float`, with two functions of `spectrum.js`; `ocean-shader.js` as example for the map around the hull; leave its waves and foam | part |
| `src/skiff` | take `craft.js`, `hull.js`, `voyage.js`, `wake.js` and three helpers of `waves.js` for small boats in `float`; `surface.js` as example for drawing the wake | part |
| `src/lagoon` | take `fft.js`, used by the reader; leave the reef | part |
| `src/swash` | idea for `shore`: fixed run-in, stored state, replay with a limit (`solver.js`, read in full); waves from the sea as a function of time (`waves.js`). Leave the solver and its drawing, swash is better | part |
| `src/ice` | leave; doubtful list. Mostly functions of time: falling ice, floes, icicles, puffs | part |
| `test` | bring along the tests of the parts we take | part |
| `docs` | leave | names |
| `docs/media` | leave: pictures, looked at | read |
| `demo` | leave: ground, stones, plants and pages of the demo scenes; `dive.js` and `wade.js` move a camera and probes | part |
| `demo/glacier` | leave: mountains and page | part |
| `demo/ice` | leave: a boot, its step and the winter sky | part |
| `demo/icicles` | leave: a rock shelter | part |
| `demo/lagoon` | leave: reef, plants and camera paths | part |
| `demo/land` | leave: builds rocks and holds packed plants, with their own licences | part |
| `demo/mangrove` | idea for `float`: `flotsam.js`, leaves that ride on paths traced once; leave trees and foam strips made for these roots | part |
| `demo/offshore` | leave; `sim.js` and `study.js` show how the boat parts are wired together, `camera.js` how a camera follows a ship's smoothed movement | part |
| `demo/pack` | leave: page for drifting ice | part |
| `demo/skiff` | leave: boat, channel and route; `sim.js` shows a voyage in fixed steps | part |
| `demo/swash` | leave: cove, reef plants and page | part |
| `examples` | leave: small pages; `spray.js` draws bow spray as a function of time for one boat | part |
| `promo` | leave | names |
| `tools` | leave: build, picture and check scripts; `foam-motion.mjs` checks that foam moves with the water, worth copying when `river` is tested | part |
| `.github/workflows` | leave | names |

## maxliebscher/AllWeatherJS

| Folder | Verdict | Basis |
| --- | --- | --- |
| `src` | take `storm-front.js`, `directed-strikes.js`; leave near rain, sound and interface to games; `rain-skin.js`, `runoff.js`, `tornado.js` are on the doubtful list | part |
| `src/weather` | take `lightning.js`, `strikes.js`, `channel.js`, `column.js`; leave the forecast and sun | part |
| `src/clouds` | take `sunbeams.js`, `curtain.js`, `lightDischarge` and the rainbow in `march.js`; read `shadows.js` to see how the rain shares its map; leave the clouds themselves | part |
| `src/gpu` | leave: joins the GLSL parts and hands them to three.js as WGSL; `air.js` and `shadow.js` only look up the maps | part |
| `test` | bring along `channel`, `storm-front`, `directed-strikes`, `lightning` | part |
| `docs` | read `directed-strikes.md`; leave the rest | part |
| `docs/media` | leave: films and pictures, looked at | read |
| `demo` | leave: landscape, trees, a weather station and glass buttons. `lens.js` is a focus blur; we have our own | part |
| `demo/woodland` | leave: plants, their light and shadows at close range | part |
| `examples` | leave: two pages, directed strikes and a tornado, both functions of time | part |
| `tools` | leave: checks in a browser; `film.mjs` compares a direct jump with the full run, the test our rule 1 asks for | part |

## shader-skills, world `dive`

| Folder | Verdict | Basis |
| --- | --- | --- |
| `source/src` | idea from `W_RAYS` in `shaders.js`; leave the rest | part |
| `source` | leave: build files | names |
| `.github` | leave | names |
| `.github/screenshots` | leave: pictures, looked at | read |

## shader-skills, world `landscape-engine`

| Folder | Verdict | Basis |
| --- | --- | --- |
| `crates/solstice-render` | take wind, cloud shadow, rain rings; examples for air and wetness; leave the engine | part |
| `crates/solstice-procgen` | leave: seeded surfaces, bark, grass and trees; not a water or sky subject, not judged for quality | part |
| `crates/solstice-vehicle` | leave: car movement; `rut.rs` is behind the note on ruts | part |
| `crates/solstice-anim` | leave: plays animation clips | part |
| `crates/solstice-asset` | leave: its scene files | part |
| `crates/solstice-bake` | leave: builds its landscapes and race tracks, which look plain | part |
| `crates/solstice-builder` | leave: prepares its huge geometry; belongs to the rendering survey | part |
| `crates/solstice-game` | leave: driving and lap times | part |
| `crates/solstice-import` | leave: reads glTF; three.js does | part |
| `crates/solstice-physics` | leave: Rapier in its game world; we have Rapier | part |
| `crates/solstice-project` | leave: files of its editor | part |
| `crates/solstice-script` | leave: game scripts | part |
| `crates/solstice-world` | leave: game clock and events | part |
| `apps/bake` | leave: command that builds scenes | part |
| `apps/bake-web` | leave: the same scene builder in a browser | part |
| `apps/townkit` | leave: builds a harbour town from simple solids | part |
| `apps/viewer` | leave: window and page; `bob.rs` rocks a ship by formula, not by the sea | part |
| `characters` | leave: one script for a character | part |
| `characters/rigs` | leave | names |
| `docs` | read `wetness.md` when building wet sand; `ruts.md` noted; leave the rest | part |
| `docs/performance-results` | leave | names |
| `scenes` | leave | names |
| `scenes/cove` | leave | names |
| `scenes/walker` | leave | names |
| `scenes/zorah` | leave | names |
| `scripts` | leave: downloads and publishing | part |
| `tools/blender` | leave: exports a character | part |
| `tools/gameplay-bench` | leave: speed tests of game parts | part |
| `.github` | leave | names |
| `.github/workflows` | leave | names |

Folders that hold only other folders (for example `docs` in swash) have no line of their own. Files at the top of a repository are its readme, licence and build settings; readmes and licences were read.
