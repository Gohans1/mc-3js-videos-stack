# Survey: physics and render engines

Seven repositories, read on 2026-12-25. Details and versions are in `reference-repos/`. Scripts and pictures are in `E:\mc-webgpu\scratch\refs\refs-engines`, called `$S` below. No product code was changed.

## Answer on ThreeRT

**Do not change the plan. Films stay in Chrome with three.js `WebGPURenderer`.**

| Question | Finding | How we know |
| --- | --- | --- |
| Can ThreeRT render our films on Windows? | No. Its path tracer ignores our post effects and most custom shader nodes. Windows is only a "development host" that must be built with Rust and Visual Studio tools | Read. Not run, because those tools are not here and must not be installed |
| Is it faster than Chrome on the RTX 3060? | Unknown. All its numbers are from an Apple M5 | Its own documents |
| Can Chrome use the ray-tracing hardware? | No. None of the 17 WebGPU features Chrome 158 offers on this card is ray tracing | Measured |
| Can Chrome path trace anyway? | Yes, in software: 1080×1920, 79,203 triangles, 6.9 s at 64 samples per pixel, 76 s at 512 | Measured |
| Is that repeatable? | Yes. Two 64-sample renders gave the same hash, `cf86d87d44936a42` | Measured |

ThreeRT would win if we needed ray tracing in real time. We render films offline, so a few seconds a frame is acceptable for the shots that need it.

## Categories to build, best first

### 1. Path-traced shots and reference pictures, inside Chrome

**Gain.** Glass, focused light, soft contact shadows and colour bouncing between objects are correct without tuning. Two uses: a true picture to judge our fast renderer against, and final frames for a few hero shots.

**Evidence.** `$S\sheets\pt.jpg`: plain drawing, 64 samples, 512 samples. The glass ball and the shadows under the feet are clearly better. The plain picture had none of our ambient occlusion or other post effects, so this does not show how much better it is than a finished film frame. At 64 samples the light under the glass is still grainy.

- **Source:** npm `three-gpu-pathtracer` 0.0.31, entry `three-gpu-pathtracer/webgpu`, commit `398074a75a0c3ea91d87579c518eb99082c49d4b`, 2026-12-09, by gkjohnson. It was found on the way and is better than both path tracers in the surveyed repositories. Gelatin's (`src/gpu/pathtrace.mjs`) has no glass and no lamps.
- **Goes to:** a new `packages/film-stage/src/path-trace.ts`, a still command, and a render option in live-studio.
- **New dependency:** 749 KB unpacked, MIT. It asks for three.js 0.187.0 or newer and `three-mesh-bvh` 0.10.1 or newer, which are the versions we pin. Optional noise removal: `oidn-webgpu` 0.7.1, 2 MB, MIT, plus network weights. Not tested.
- **Compare:** the same frame drawn normally with full post effects and path traced at 1,024 samples, side by side, with a colour-difference number beside `packages/live-studio/checks/photometric-diff.ts`.
- **Cost:** a 30-second film at 30 frames a second would take about 1.7 hours at 64 samples, before noise removal, so use it for single shots. Moving people need their search structure rebuilt every frame; the first setup took 0.4 s.
- **Depends on:** materials already ported to standard, physical or node materials.
- **Replaces:** nothing.
- **Doubts:** its README says the WebGPU version is not stable. It ignores `positionNode`, `aoNode` and per-instance data, so wind, grass and water shaders will not match. Skinned people posed by a film were not tested; the person in the picture stood still.

### 2. Simulated cloth, baked

**Gain.** Tablecloths, flags, curtains, sheets, capes and skirts that hang, blow, slide and rip because something touched them. Today `film-props/cloth` shapes them with formulas and `real-actor/wardrobe` skins clothes tightly to the body.

**Evidence.** Pictures: `$S\sheets\cloth.jpg`, `$S\sheets\skirt.jpg` and `$S\view\shots\tear-0.png`. The folds and the rip look believable. Results repeat exactly. A 1,800-point skirt never entered walking legs and costs 2.6 s of processor time for each second of film. The full table is in `reference-repos/dimforge__rapier.md`.

- **Source:** Rapier's soft bodies, already installed (`@dimforge/rapier3d-compat` 0.21.0). Fabric values: ThreadFit `ThreadFit/threadfit_materials/materials.json`, commit `ac950bb2`, MIT.
- **Goes to:** `packages/film-physics/src/bake.ts` and `play.ts`, with a new kind of track that stores points instead of whole objects; then `packages/film-props/src/cloth.ts`; actors last, in `packages/real-actor`.
- **New dependency:** none. A 1,600-point cloth needs about 288 KB for each second.
- **Compare:** the present tablecloth and flag beside the simulated ones, same material and camera.
- **Depends on:** `film-physics` and `cloth.ts` being ported. The normals should be computed on the graphics card.
- **Replaces:** the formula tablecloth, wherever the simulated one looks better. Keep one of them, not both. Background flags and curtains can stay on formulas.
- **Doubts:** ripping at high detail is slow (one step took 6.7 s at 6,400 points). Collision of the cloth with itself costs seven to ten times more on a skirt. No real actor or existing garment was tested.

### 3. Solid things that break

**Gain.** Walls, vases, statues and furniture that break into solid pieces. Today `shatterMesh` in `packages/film-stage/src/decals.ts` only breaks flat panes.

**Evidence.** `$S\sheets\wall.jpg`: a ball punches a hole and rubble piles up. This looks right, and used 120 pieces at 0.6 ms a step.

- **Source for cutting:** npm `@dgreenheck/three-pinata` 2.0.1, commit `f3a218ec75aa7b6afa4ab1835dfa92989a489223`, 2025-11-11, MIT, 339 KB. Also found on the way. It beat Gelatin's `voronoiFracture` (`src/geom/hull.mjs`) on the same shapes and the same cut points:

  | Shape, pieces asked | three-pinata: pieces with holes, volume error | Gelatin: the same |
  | --- | --- | --- |
  | Wall, 150 | 0 of 150, 0.00% | 2 of 150, 0.07% |
  | Ring, 150 | 0 of 129, 0.00% | 21 of 129, 4.45% |
  | Hollow vase, 150 | 4 of 109, 0.07% | 12 of 107, 8.96% |

  Gelatin is about three to five times faster, which does not matter offline.
- **Source for behaviour:** Physika's ideas, commit `fd519669`: bonds sized by shared area (`engine/solvers/fracture/glue.cpp`), rough break faces (`surface.cpp`), and dust and chips from each broken bond (`engine/solvers/dust/event.h`, `engine/solvers/debris/chips.cpp`).
- **Goes to:** `packages/film-physics/src/`, with dust and sound through the existing event and cue code (`audio.ts`).
- **Compare:** the same wall hit with loose pieces, with bonds, and with rough faces and dust.
- **Depends on:** `film-physics` being ported.
- **Replaces:** nothing. `shatterMesh` stays for glass, where its cracks look more like real glass.
- **Doubts:** bonds need work. In our quick test the glued wall stood still for two seconds and gave the same hash in Bun and Node. After the hit, 328 of 687 bonds broke, but the ball bounced off and only a few chips fell, because loose pieces stayed wedged (`$S\sheets\bonds.jpg`). A weaker setting let bonds fail before the ball arrived. Start with "pieces near the hit come loose", which already looks good. Thin, hollow shapes need a check for holes.

### 4. Forests lit like real forests

**Gain.** Dark gaps between trees, dark inner leaves and light only where the sun really reaches. Bacuch-1565 does this very well.

- **Two faults in our code now.** Both can be fixed in the port of `packages/film-stage/src/forest.ts` and need no new system:
  1. Line 422 adds light shining through leaves without asking whether the tree is in shadow. The grass in `nature.ts:6420` does ask.
  2. Line 474 sets `receiveShadow = false`, so a distant tree never lies in the shadow of a hill or another tree.
- **Then add,** from Bacuch-1565 commit `03ddbff7`, MIT:
  - `src/core/06f-crown-bricks.js`: a 20×28×20 block for each kind of tree that stores how much sun and sky reaches each part of the crown.
  - `src/core/06a-crest.js`: one map of how high the shade stands, so distant hills and trees throw shadows for kilometres.
  - `docs/plans/VEGETATION-LIGHT.md`: 13 common faults and target brightness numbers, as a check list for `skill-data/lighting`.
- **Goes to:** `packages/film-stage/src/forest.ts`, `impostor-octahedral.ts`, `shadows.ts`.
- **New dependency:** none. Copied or adapted code needs its MIT notice. `06f` also credits `iso-rpg-engine` by SamG-Coder, MIT.
- **Compare:** the same forest from outside and inside, before and after, beside a photograph.
- **Depends on:** the forest and shadow code being ported to shader nodes.
- **Replaces:** the round-crown guess in `forest.ts`. `bakeCanopySkylightVertexColors` in `impostor-octahedral.ts` does part of the same job: keep only one.
- **Doubts:** Bacuch is WebGL 2, so its shaders must be rewritten.

### 5. Better use of what three.js r187 already ships

**Gain.** Fewer things to write in the port. These files are in our installed three.js and cover most of what the surveyed engines offer:

| Need | three.js file under `examples/jsm` |
| --- | --- |
| Hundreds of lamps | `lighting/ClusteredLighting.js` |
| Light bouncing around rooms | `lighting/LightProbeGrid.js`, `lighting/vxgi/` |
| Soft occlusion and one bounce on screen | `tsl/display/GTAONode.js`, `SSGINode.js` |
| Reflections, contact shadows, smooth edges | `tsl/display/SSRNode.js`, `SSSNode.js`, `TRAANode.js`, `TAAUNode.js` |

- **Goes to:** `packages/film-stage/src/bounce.ts` first. It uses the WebGL probe grid today, and the WebGPU one is its direct replacement.
- **Compare:** the rooms `bounce.ts` lights today, before and after.
- **New dependency:** none.
- **Doubts:** none of these was run in this survey. Effects that reuse earlier frames give a different picture when a film jumps to a frame, so prefer the ones that do not.

## Doubtful, not recommended now

| Idea | Source | Doubt |
| --- | --- | --- |
| Lit fog in 3D boxes | Bacuch `src/core/09a-air.js`, Gelatin `src/gpu/froxel-fog.mjs` | Beautiful in forests. Bacuch's gathers earlier frames, which breaks "a frame depends only on time". Compare with the nature survey first |
| Real hair strands | Gelatin `src/gpu/strands.mjs` | 2,102 lines for its own engine. `real-actor/fur.ts` already makes strands |
| Skin light blur | Gelatin `src/gpu/ssss.mjs` | `real-actor/skin.ts` already has a skin light model. No side-by-side was made |
| Huge meshes cut into clusters, streamed worlds | Gelatin `src/meshlet/`, `src/world/` | Helps games. Our shots are short and frames are drawn offline |
| Clean cloth cutting | ThreadFit `ThreadFit/cut/` | Looks very good, but few films cut cloth. Try Rapier's `cutSoftBody` first |
| Whole building collapses | Physika | `install-later/physika.md` |
| Water | Ultra Water | Belongs to the water and sky survey |

## What could move to Blood later

- Bake loops, bond breaking and piece cutting: plain number work with exact, testable results. Rapier would stay WebAssembly.
- Building the search structure for path tracing, if category 1 is used on many frames.
- Crown blocks from category 4: one-off number work on triangles.

Move them only when a measurement shows they are slow. Today none of the small bakes takes more than about ten seconds for each second of film.

@@DEMOS@@
## Report

- **What now works:** nothing in the product. The survey, seven repository files and two install files are written.
- **Evidence:** the numbers and pictures above. Chrome 158, RTX 3060, driver 610.88, i5-14600KF, three.js 0.187.0. Other agents were using the processor, so times are rough. The graphics lock was held for every timed render.
- **What does not work or was not done:** ThreeRT, Physika and the ThreadFit runtime were not run. A second ripped-cloth picture failed: Chrome fell back to WebGL and timed out. No category was compared with a finished film frame.
- **Ledger rows changed:** none.
- **Friction logged:** none.
- **Commits:** one on `t3/survey-physics-render-engines`. `reference-repos/upstream.json` is unchanged, because the brief says workers fill it when a part lands.

| Repository | Verdict |
| --- | --- |
| dimforge/rapier | `use in repo`: already installed; start using its cloth |
| voyager-so/physika | `take parts`: ideas for breaking; `install later` for whole collapses |
| ycwdjb599-hub/ThreadFit | `take parts`: the fabric table |
| IanCadle/Gelatin | `skip`: three.js, `three-pinata` or `three-gpu-pathtracer` does each job better for us |
| maxliebscher/gelatin-ultra-water-native | `skip` here: the water survey decides |
| Simon8425/Bacuch-1565 | `take parts`: forest light |
| meshy-dev/ThreeRT | `skip`: look again after a Windows release that renders files |
