# Coverage: every folder of the water and sky sources

Belongs to [refs-water-sky.md](refs-water-sky.md). It lists the first two folder levels of the seven repositories and the two worlds, with one verdict each.

**How sure a verdict is:**

- **read**: I opened the files the verdict rests on
- **part**: I read the files named, and only the opening lines or the notes of the rest
- **names**: judged from folder and file names only. Treat it as "nothing obvious here".

A script compared this list with `git ls-files` of each clone: no folder is missing, and none is listed that does not exist. That proves only that nothing was forgotten, not that a verdict is right.

## Zicore/swash

| Folder | Verdict | Basis |
| --- | --- | --- |
| `src/ocean` | take for `sea` and `shore`; `SeaField.ts`, `SeaFloor.ts` and their shaders are not used by the page itself | read |
| `src/sim` | take for `shore`; leave digging, `Probes.ts` and `SurfSense.ts` (surf sound) | read |
| `src/shaders` | take `foam`, `ocean`, `sand`, `noise`; leave `island`, `sky` | read |
| `src/render` | take `underwater`, `foam`, `materials`, `sand`, `Caustics.ts`; `sky` as example; judge `spray` after the shore works; leave `post`, view, pail, body pool | part |
| `src/physics` | take `waterForces.ts`, `hull.ts`, `math.ts` for `float`; the rest is ours already (`film-physics`) | part |
| `src/gpu` | leave; `gpu-core` does this job | part |
| `src/app` | leave: page, controls, settings, camera of a visitor | part |
| `src/audio` | leave: made-up sound; we use recordings | part |
| `src/ui` | leave: interface | names |
| `src/world` | leave: island, plants, stones of this one place | names |
| `src` | leave: `main.ts` starts the page | read |
| `docs/notes` | use `three-cookbook.md` and `look-targets.md`; `ocean-scales.md` is the plan for joining sea and shore; the rest explains parts we leave | part |
| `docs/images` | leave: pictures | names |
| `lab` | leave: `harness.ts` for the test pages | names |
| `lab/audio` | leave | names |
| `lab/controls` | leave | names |
| `lab/foam` | leave; a page to look at foam alone | names |
| `lab/hello` | leave | names |
| `lab/life` | leave | names |
| `lab/ocean` | read `steps/statistics.mjs` when setting foam cover in `sea` | names |
| `lab/physics` | leave | names |
| `lab/resolution` | leave | names |
| `lab/rocks` | leave | names |
| `lab/sand` | leave | names |
| `lab/sandsim` | leave | names |
| `lab/sea` | leave; checks for the unused sea field | part |
| `lab/sky` | leave; `truth.json` may help to check an air model | names |
| `lab/spray` | leave | names |
| `lab/three` | leave; the tests behind the cookbook, look here when a claim in it is in doubt | names |
| `lab/ui` | leave | names |
| `lab/underwater` | leave | names |
| `lab/water` | leave; its tests are a model for ours | names |
| `public` | leave: icons | names |
| `public/assets` | leave: CC0 stones and shells, plants | names |
| `tools` | leave: picture and timing scripts | names |
| `tools/assets` | leave: builds the stones and plants | names |

## karanganesan/ocean-live

| Folder | Verdict | Basis |
| --- | --- | --- |
| `src` | two ideas from `plume.hex`, `earline.hex`, `waterline.hex`; the code is for Apple chips | part |
| `docs` | leave: explains the above | part |
| `LICENSES` | leave | names |
| `deps` | leave: another project's code | names |
| `helpers` | leave | names |
| `helpers/mac` | leave: macOS only | names |
| `helpers/tests` | leave | names |
| `helpers/tools` | leave | names |

## apekshik/anywater

| Folder | Verdict | Basis |
| --- | --- | --- |
| `shoreline` | idea for `shore`: `bake.py`, `retention.js`, the channel table | read |
| `shoreline/impact` | leave: water hitting one rock, solved for that rock | names |
| `web` | leave: the ocean page; swash and WateryJS are better | part |
| `web/vendor` | leave: other people's code | names |
| `interactions` | leave: WateryJS `hull.js` does the same and has tests | read |
| `film` | leave: cutting scripts and logos | names |
| `film/recordings` | take the three sounds from their first source | read |
| `film/encounter` | leave the orca and beluga film; the two CC0 models lie here, see the repository file | part |
| `dive` | leave: Blender version of the dive | names |
| `blender` | leave | names |
| `blender/scripts` | leave | names |
| `unreal` | leave | names |
| `media` | leave | names |
| `shot` | leave: one camera path and its sound | names |
| `tests` | leave: tests of what we leave | names |
| `verification` | leave: compares the three programs | names |
| `verification/crests` | leave | names |

## lovisdotio/cloud-lab

| Folder | Verdict | Basis |
| --- | --- | --- |
| `engine` | idea for `cloud-light-cache`; `trace.glsl` as picture target | read |
| `examples` | leave | names |
| `tests` | leave | names |

## Michalogene/cloud-atlas

| Folder | Verdict | Basis |
| --- | --- | --- |
| `src/shaders` | take for `sky`; from `cloudShader.ts` only the noise; leave its screen rays | read |
| `src/weather` | take for `sky`; leave `SkyFluidLoader.ts` | read |
| `src/scene` | take the order of passes and the HDR capture from `CloudEngine.ts`; leave the rest | part |
| `src/sky` | take the list of settings in `SkyRecipe.ts` | part |
| `src/export` | take for `sky`: writes the HDR file | read |
| `src` | leave: interface; `types.ts` belongs to the settings | part |
| `cli` | not taken; used by the optional tool in `install-later/cloud-atlas.md` | read |
| `mcp` | leave: the command line does the same | read |
| `colab` | leave: makes the simulated clouds | names |
| `scripts` | leave; `benchmark.mjs` shows how the author measures | part |
| `public` | leave: one picture | names |
| `public/sky-fluid` | leave; try without first | names |
| `public/volumes` | CC0 clouds for the asset shelf, when a film needs one | part |
| `docs/media` | leave: pictures, looked at | read |
| `.github/workflows` | leave | names |

## maxliebscher/WateryJS

| Folder | Verdict | Basis |
| --- | --- | --- |
| `src` | take six files for `river`; `droplets.js`, `drainage.js`, `thicket.js` and `surf-zone.js` are listed as doubtful; `buoyancy.js` is an older, four-wave version of the boats; the rest is shore and shading, where swash is better | part |
| `src/offshore` | take for `float` and the wave layout of `sea`; leave drawing, splash and spray | part |
| `src/skiff` | take `wake.js` and `waves.js` for `float` | part |
| `src/lagoon` | take `fft.js`, used by the wave table; leave the reef | part |
| `src/swash` | leave: swash does the shore better | names |
| `src/ice` | leave; doubtful list | names |
| `test` | bring along the tests of the parts we take | part |
| `docs` | leave | names |
| `docs/media` | leave: pictures, looked at | read |
| `demo` | leave: scenes of the demo | names |
| `demo/glacier` | leave | names |
| `demo/ice` | leave | names |
| `demo/icicles` | leave | names |
| `demo/lagoon` | leave | names |
| `demo/land` | leave: stones and plants with their own licences | names |
| `demo/mangrove` | leave | names |
| `demo/offshore` | leave; shows how the boat parts are wired together | names |
| `demo/pack` | leave | names |
| `demo/skiff` | leave | names |
| `demo/swash` | leave | names |
| `examples` | leave | names |
| `promo` | leave | names |
| `tools` | leave | names |
| `.github/workflows` | leave | names |

## maxliebscher/AllWeatherJS

| Folder | Verdict | Basis |
| --- | --- | --- |
| `src` | take `storm-front.js`, `directed-strikes.js`; leave near rain, sound and interface to games; `rain-skin.js`, `runoff.js`, `tornado.js` are on the doubtful list | part |
| `src/weather` | take `lightning.js`, `strikes.js`, `channel.js`, `column.js`; leave the forecast and sun | part |
| `src/clouds` | take `sunbeams.js`, `curtain.js`, `lightDischarge` in `march.js`; read `shadows.js` to see how the rain shares its map; leave the clouds themselves | part |
| `src/gpu` | leave: translates GLSL while running | names |
| `test` | bring along `channel`, `storm-front`, `directed-strikes`, `lightning` | part |
| `docs` | read `directed-strikes.md`; leave the rest | part |
| `docs/media` | leave: films and pictures, looked at | read |
| `demo` | leave | names |
| `demo/woodland` | leave | names |
| `examples` | leave | names |
| `tools` | leave | names |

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
| `crates/solstice-procgen` | leave: seeded noise and surface pictures; not a water or sky subject | names |
| `crates/solstice-vehicle` | leave: car movement, not a water or sky subject | names |
| `crates/solstice-anim` | leave | names |
| `crates/solstice-asset` | leave | names |
| `crates/solstice-bake` | leave: builds its landscapes, which look plain | names |
| `crates/solstice-builder` | leave | names |
| `crates/solstice-game` | leave | names |
| `crates/solstice-import` | leave | names |
| `crates/solstice-physics` | leave | names |
| `crates/solstice-project` | leave | names |
| `crates/solstice-script` | leave | names |
| `crates/solstice-world` | leave | names |
| `apps/bake` | leave | names |
| `apps/bake-web` | leave | names |
| `apps/townkit` | leave | names |
| `apps/viewer` | leave | names |
| `characters` | leave | names |
| `characters/rigs` | leave | names |
| `docs` | read `wetness.md` when building wet sand; `ruts.md` noted; leave the rest | part |
| `docs/performance-results` | leave | names |
| `scenes` | leave | names |
| `scenes/cove` | leave | names |
| `scenes/walker` | leave | names |
| `scenes/zorah` | leave | names |
| `scripts` | leave | names |
| `tools/blender` | leave | names |
| `tools/gameplay-bench` | leave | names |
| `.github` | leave | names |
| `.github/workflows` | leave | names |

Folders that hold only other folders (for example `docs` in swash) have no line of their own. Files at the top of a repository are its readme, licence and build settings; readmes and licences were read.
