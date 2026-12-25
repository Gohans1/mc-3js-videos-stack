# Coverage: every folder of the seven repositories

Made by comparing `git ls-tree` of each clone, at the commit named below, with this list. It covers folders at the first and second level. The script `coverage.py` in `E:\mc-webgpu\scratch\refs\refs-engines` stops if a folder has no row or a row names a folder that does not exist, and it passed: **353 folders, none without a verdict.**

"Basis" says how closely a folder was read:

- **read**: the files that decide the verdict were read
- **part**: the opening notes of the main file or files, or a few named functions
- **names**: judged by its name and file list only (tests, build files, pages, assets)

A **part** row says what a folder is for. It does not prove that nothing better hides deeper in it.

| Repository | Folders | Without a verdict |
| --- | --- | --- |
| dimforge/rapier | 53 | 0 |
| voyager-so/physika | 40 | 0 |
| ycwdjb599-hub/ThreadFit | 12 | 0 |
| IanCadle/Gelatin | 39 | 0 |
| maxliebscher/gelatin-ultra-water-native | 15 | 0 |
| Simon8425/Bacuch-1565 | 48 | 0 |
| meshy-dev/ThreeRT | 146 | 0 |
| **Together** | **353** | **0** |

## dimforge/rapier

Commit `475caa3f`, 53 folders. Details: [dimforge__rapier.md](../../../reference-repos/dimforge__rapier.md).

| Folder | Verdict | Basis | Why |
| --- | --- | --- | --- |
| `bindings` with `typescript` | **use** | read | The package we already install. Its soft-body calls are the part to start using |
| `src` with `dynamics` | **use** | part | `soft_body/` holds cloth, ripping and cutting. It reaches us inside the WebAssembly file |
| `src/geometry`; `src/pipeline` | **have** | part | Colliders, contacts and events, used through the package today |
| `src/control` | **leave** | part | Walking characters, vehicles and PID control. No film need found |
| `src/counters`; `src/data`; `src/utils` | **leave** | part | Timers and inner containers |
| `examples3d` with `stress_tests`, `utils` | **read again when building** | part | `soft_cloth3.rs`, `soft_dress3.rs` and `soft_tearing3.rs` show working settings |
| `examples2d` with `stress_tests`, `utils`; `examples3d-f64` | **leave** | part | The same engine in 2D and in double precision |
| `crates` with `rapier3d`, `rapier2d` | **leave** | part | Build settings and tests of the engine. `tests/soft_bodies.rs` is a good list of what cloth must do |
| `crates/rapier2d-f64`; `crates/rapier3d-f64`; `crates/rapier_testbed2d`; `crates/rapier_testbed2d-f64`; `crates/rapier_testbed3d`; `crates/rapier_testbed3d-f64` | **leave** | names | Build settings for the other versions |
| `crates/rapier3d-meshloader`; `crates/rapier3d-urdf`; `crates/rapier3d-mjcf`; `crates/mjcf-rs` | **leave** | part | Load robot files |
| `src_testbed` with `graphics`, `testbed`, `physics` | **leave** | part | The demo window |
| `bindings/bevy_rapier`; `bindings/python`; `bindings/c` | **leave** | part | The same engine for other languages |
| `website` with `docs`, `docs-examples`, `plugins`, `src`, `static` | **leave** | part | Manual and its examples |
| `website/scripts`; `website/community`; `assets` with `3d`; `.github` with `workflows`, `scripts`, `actions`; `.cargo`; `.run` | **leave** | names | Pages, test models and build settings |

## voyager-so/physika

Commit `fd519669`, 40 folders. Details: [voyager-so__physika.md](../../../reference-repos/voyager-so__physika.md).

| Folder | Verdict | Basis | Why |
| --- | --- | --- | --- |
| `engine` with `solvers` | **take ideas** | read | `fracture`, `dust`, `debris` and the parts of `rigid` they use, for category 4. The gas, liquid, cloth and soft-body solvers were read in part: they need Vulkan and a native build |
| `engine/core` | **take ideas** | part | `philox.h`: random numbers that depend only on a seed and a counter. `effects.h`: numbers for chips, MIT or Apache-2.0 |
| `engine/kernels`; `engine/gpu` | **leave** | part | Vulkan compute shaders of the gas, liquid and cloth solvers, and the code that runs them |
| `engine/world`; `engine/capi` | **leave** | part | Scene bookkeeping and the C interface |
| `engine/export` | **later** | part | Writes the VDB files that a later install would give us |
| `engine/third_party`; `engine/tests` | **leave** | part | Borrowed code; tests |
| `engine/cmake` | **leave** | names | Build settings |
| `python` with `physika` | **take idea** | part | `scene.py` holds the rule for bond strength. The rest is the program for `install-later/physika.md` |
| `python/physika_cli` | **later** | part | The same program, for the command line |
| `blender` with `physika` | **leave** | part | Blender add-on, GPL-3.0-or-later: do not copy. `schema.py` holds the material numbers |
| `examples` with `standalone`, `vat` | **later** | part | The scripts to follow after an install |
| `examples/tower-split`; `examples/implosion`; `examples/avalanche`; `examples/jenga`; `examples/supermarket`; `examples/earthquake`; `examples/bowling`; `examples/dominoes`; `examples/dominoes-logo`; `examples/million-dominoes`; `examples/galton`; `examples/rube-goldberg`; `examples/agent-demo`; `examples/godot` | **leave** | part | Demo scenes for Blender and Godot. Good shot ideas; six were watched as clips |
| `examples/flipbook` | **leave** | names | Demo of a picture-strip export |
| `skills` with `physika` | **leave** | names | Instructions for AI programs, not followed |
| `docs` with `images`; `.github` with `workflows` | **leave** | names | Manual pictures and build settings. Three manual pages were read |

## ycwdjb599-hub/ThreadFit

Commit `ac950bb2`, 12 folders. Details: [ycwdjb599-hub__ThreadFit.md](../../../reference-repos/ycwdjb599-hub__ThreadFit.md).

| Folder | Verdict | Basis | Why |
| --- | --- | --- | --- |
| `ThreadFit` with `threadfit_materials` | **take** | read | `materials.json`, nine fabrics. `pattern.py` (`link_pattern`) ties a fine garment to a coarse net: read again when building |
| `ThreadFit/docs` | **take idea** | read | Inner layers push outer layers |
| `ThreadFit/runtime` | **take idea** | part | `OrderedLayers.inl`, `Surfaces.cpp` and `layers.py` hold that rule and its correction step. The solver itself stays out: Rapier does the job |
| `ThreadFit/cut` | **doubtful** | part | Clean cut edges. Try Rapier's own cut first |
| `ThreadFit/inspection` | **read again when building** | part | `dress.py` and `run_dress.py` are the test of layered clothes |
| `ThreadFit/threadfit_wardrobe`; `ThreadFit/optional`; `ThreadFit/unity` | **leave** | part | Game glue, streaming and Unity |
| `examples` with `ac03` | **leave** | part | Sample outfit and motion: local study only |
| `.github` | **leave** | names | Issue settings |

## IanCadle/Gelatin

Commit `afe7b618`, 39 folders. Details: [IanCadle__Gelatin.md](../../../reference-repos/IanCadle__Gelatin.md).

| Folder | Verdict | Basis | Why |
| --- | --- | --- | --- |
| `src` with `gpu` | **leave** | part | The renderer. `pathtrace.mjs` was read; lit fog, hair strands, skin blur, soft occlusion and probes by their openings. `strands.mjs` is a second source for `hair-light` |
| `src/geom` | **leave** | part | `hull.mjs` was read and measured: `three-pinata` beat it. The rest builds simple shapes |
| `src/sim` | **leave** | part | Rapier glue and a small cloth solver |
| `src/anim` | **leave** | part | Mixing and moving clips between skeletons: `real-actor` does it |
| `src/field`; `src/bake` | **leave** | part | Node language that writes shaders, and texture bakes: three.js shader nodes do it |
| `src/meshlet`; `src/world` | **leave** | part | Mesh clusters and streamed worlds, for games |
| `src/fx` | **leave** | part | Ribbon trails only |
| `src/constraints`; `src/ir` | **leave** | part | Places objects by rules ("on top of", "beside") and checks the scene. Useful habit, tied to its own scene format |
| `src/core`; `src/gltf`; `src/viewer`; `src/react`; `src/agent`; `src/wasm` | **leave** | part | The engine's scene, loader, viewer and tool server |
| `crates` with `gelatin-solid`, `gelatin-terrain`, `gelatin-spatial`, `gelatin-bvh`, `gelatin-meshlet`, `gelatin-abi` | **leave** | part | Rust versions of its solids, erosion, scattering, search trees and clusters. Rocks and land belong to the nature survey |
| `bench` with `styles`; `scripts` | **leave** | part | Speed and picture checks |
| `examples`; `test` with `helpers`, `shared`; `types` | **leave** | part | Demo pages, tests and type files |
| `docs`; `.agents` with `skills`; `.github` with `workflows`; `.githooks` | **leave** | names | Manual, AI instructions and build settings |

## maxliebscher/gelatin-ultra-water-native

Commit `b65fd6de`, 15 folders. Details: [maxliebscher__gelatin-ultra-water-native.md](../../../reference-repos/maxliebscher__gelatin-ultra-water-native.md).

| Folder | Verdict | Basis | Why |
| --- | --- | --- | --- |
| `src` with `water` | **take** | read | `Falls.js`, for category 5. Sea, spray, foam memory and underwater were read in part and left |
| `src/scene` | **take** | part | `headwaters.js` feeds the waterfall. The rest is this one island: rocks, plants, reef, pier, jet ski |
| `src/engine` | **leave** | part | Post effects, mirror pass and timers |
| `scripts` with `island` | **take idea** | part | `grotto-falls.mjs`, a thin spring over a ledge. The rest builds and checks the island |
| `native` with `photo`, `realism` | **leave** | part | A Windows program that draws only this island, and its light bake with hardware rays |
| `native/licenses`; `docs`; `.claude`; `.github` with `workflows` | **leave** | names | Licence texts, the built page, settings |
| `test` | **leave** | part | Tests |

## Simon8425/Bacuch-1565

Commit `03ddbff7`, 48 folders. Details: [Simon8425__Bacuch-1565.md](../../../reference-repos/Simon8425__Bacuch-1565.md).

| Folder | Verdict | Basis | Why |
| --- | --- | --- | --- |
| `src` with `core` | **take** | read | Forest light, for category 3: `tr_body`, `tr_crownFar`, the shade map, sun pools and the light under leaves. The other files, such as lit air and bounced light, were read in part |
| `src/scene` | **take** | part | `25b-trees.js` measures the size and colour of the crowns; their leaf density is a rule set by hand. The rest builds this valley |
| `docs` with `plans` | **take** | read | `VEGETATION-LIGHT.md`; `BAKED-GI.md` and `FOREST.md` were read for understanding |
| `docs/history`; `docs/perf`; `docs/timelapse`; `docs/issues` | **leave** | names | Project diary |
| `rust` with `src`; `rust-light` with `src` | **leave** | part | Paint leaf pictures; cloud noise and light sums for this valley |
| `tools` with `bake` | **leave** | part | Bakes room light on the graphics card. three.js probes are the simpler choice |
| `tools/trees`; `tools/plants`; `tools/shrubs`; `tools/veg` | **leave** | part | Grow plants with ProcThreeTree, which the nature survey owns |
| `tools/rocks` | **leave** | part | One C program that splits stone along joints. The nature survey owns rocks |
| `tools/realism`; `tools/look`; `tools/lod_lab`; `tools/checks`; `tools/lod`; `tools/shaderlab` | **leave** | part | Picture checks tied to its own views |
| `tools/perf`; `tools/routes`; `tools/research`; `tools/book`; `tools/land`; `tools/landscape` | **leave** | part | Timing, terrain, book page and picture search |
| `tools/gpu` | **leave** | names | Timing |
| `notes` with `parked` | **leave** | part | An unused castle rock |
| `game-data` with `fonts`, `loading`, `kostol`; `bake`; `book`; `fonts`; `icons`; `photos` | **leave** | names | Assets with their own licences, listed in `CREDITS.md` |
| `research` with `interiery`; `progress`; `screenshots` | **leave** | names | Reference photographs and progress pictures. Several were looked at |

## meshy-dev/ThreeRT

Commit `de6141d6`, 146 folders. Details: [meshy-dev__ThreeRT.md](../../../reference-repos/meshy-dev__ThreeRT.md).

| Folder | Verdict | Basis | Why |
| --- | --- | --- | --- |
| `packages` with `three` | **leave** | read | The three.js side: decides which of our effects would work. Most would not |
| `renderer` with `src`, `shaders` | **leave** | part | The Rust path tracer. Live pictures reuse earlier frames |
| `renderer/voxel-core` | **leave, one idea noted** | part | "What has no chain to an anchor falls": a simple support check, in case Physika's is too much |
| `renderer/physics-core` | **have** | part | Rapier with a fixed step and a hash check, as we do |
| `renderer/examples`; `renderer/web`; `renderer/third_party` | **leave** | part | Checks, a browser build, and a changed copy of `wgpu` |
| `renderer/.config` | **leave** | names | Settings |
| `gpu` with `crates`, `shaders`, `examples` | **leave** | part | Shared shader code, and DLSS, FSR and MetalFX, which need native code |
| `path` with `src`, `js`, `sample`; `raster` with `src`, `js` | **leave** | part | Hosts for the path tracer and for plain drawing |
| `webgpu` with `src`, `js`, `entry`, `sample`, `tests`, `wallpaper` | **leave** | part | Native WebGPU host and the `hybrid` mode |
| `packages/scene`; `packages/gameplay`; `packages/voxel` | **leave** | part | Its own scene language, game rules and voxels |
| `runtime` with `js`, `dom`, `crates`, `third_party` | **leave** | part | Replaces the browser: canvas, sound, page parts |
| `tools` with `city`, `tokyo` | **doubtful** | part | Builds real Japanese city blocks from open data. See the doubtful list |
| `tools/compare`; `tools/three`; `tools/tests`; `tools/denoise-demo`; `tools/emission`; `tools/object-ghosting`; `tools/perf`; `tools/lib`; `tools/gpu`; `tools/runtime` | **leave** | part | Its own comparisons and tests. `tools/tests/furnace.ts` is the usual white-room check for lost light |
| `tools/quaternius`; `tools/orca`; `tools/milestone1`; `tools/voxel-level` | **leave** | part | Prepare its test scenes |
| `games` with `tokyo`, `mannequin`, `bistro-district`, `zero-day`, `bistro-slice`, `animation`, `showreel`, `physics`, `light-room`, `kaleido`, `bistro-crowd`, `sun-sweep`, `voxel-level`, `instancing`, `host`, `fps` | **leave** | part | Demo games on its own engine |
| `showcase` with `moon-phases`, `museum`, `refraction`, `hello`, `colour-lab`, `jewellery`, `daylight-home`; `scenes` with `khronos`; `compare` with `hello` | **leave** | part | Demo scenes |
| `tests` with `checks`, `render`, `three-compat` | **leave** | part | Its tests |
| `ue5` with `scripts` | **leave** | part | Draws the same scenes in Unreal for comparison |
| `cli` with `src`, `test`; `templates` with `game`; `scripts` | **leave** | part | Makes and packs games |
| `android` with `runtime`, `optimizer`, `ui`, `native`, `app`, `tools`, `tests`, `catalog`, `examples`, `bench` | **leave** | part | Phone app |
| `iphone` with `ThreeRT`; `ios` with `Shell`; `macos` with `ThreeRT`, `tests` | **leave** | part | Apple apps |
| `windows` with `app`, `tests` | **leave** | part | A player for published games. It does not write film frames |
| `windows/installer` | **leave** | names | Unsigned installer, not run |
| `console` with `showcase`, `ps3`, `vita`, `3ds`, `js` | **leave** | part | Old game consoles |
| `site` with `tools`, `media`, `js` | **leave** | part | Its web page |
| `site/docs`; `site/privacy`; `site/blog`; `site/brand`; `site/css`; `site/showcase`; `site/download` | **leave** | names | Its web page |
| `docs` with `img`, `images`; `presets`; `.agents` with `skills`; `.claude` with `skills`; `.github` with `workflows`, `ISSUE_TEMPLATE`, `actions` | **leave** | names | Manual pictures, settings and AI instructions. Four manual pages were read |
