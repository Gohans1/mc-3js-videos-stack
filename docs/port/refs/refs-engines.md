# Survey: physics and render engines

Seven repositories, read on 2026-12-25. Details and versions are in `reference-repos/`; every folder has a verdict in [refs-engines-coverage.md](refs-engines-coverage.md). Scripts and pictures are in `E:\mc-webgpu\scratch\refs\refs-engines`, called `$S` below. No product code was changed.

"Measured" means run on this computer: Chrome 158, RTX 3060, i5-14600KF, three.js 0.187.0, while other agents worked, so times are rough. Everything else is read from code or claimed by its authors, and says so.

## Answer on ThreeRT

**Do not change the plan. Films stay in Chrome with three.js `WebGPURenderer`.**

| Question | Finding | How we know |
| --- | --- | --- |
| Can ThreeRT render our films on Windows? | No. Its path tracer ignores our post effects and most custom shader nodes. Windows is only a "development host" that must be built with Rust and Visual Studio tools | Read. Not run: those tools are not here and must not be installed |
| Is it faster than Chrome on the RTX 3060? | Unknown. All its numbers are from an Apple M5 | Its own documents |
| Can Chrome use the ray-tracing hardware? | No. None of the 17 WebGPU features Chrome offers on this card is ray tracing | Measured |
| Can Chrome path trace anyway? | Yes, in software: 1080×1920, 79,203 triangles, 6.9 s at 64 samples per pixel, 76 s at 512 | Measured |
| Is that repeatable? | Yes. Two 64-sample renders gave the same hash, `cf86d87d44936a42` | Measured |

ThreeRT would win if we needed ray tracing in real time. We render films offline, so a few seconds a frame is acceptable for the shots that need it.

## Categories to build, best first

### 1. path-trace: path-traced shots and reference pictures, inside Chrome

- **Gain:** glass, focused light, soft contact shadows and colour bouncing between objects are correct without tuning. Two uses: a true picture to judge our fast renderer against, and final frames for a few hero shots.
- **Evidence:** `$S\sheets\pt.jpg` shows plain drawing, 64 samples and 512 samples. The glass ball and the shadows under the feet are clearly better. The plain picture had none of our post effects, so this does not show how much better it is than a finished film frame. At 64 samples the light under the glass is still grainy.
- **Source:** `gkjohnson/three-gpu-pathtracer` 0.0.31, commit `398074a75a0c3ea91d87579c518eb99082c49d4b`, 2026-12-09, `src/webgpu/`. Found on the way; better for us than both path tracers in the surveyed repositories. Gelatin's (`src/gpu/pathtrace.mjs`) has no glass and no lamps.
- **Goes to:** a new `packages/film-stage/src/path-trace.ts`, a still command, and a render option in live-studio.
- **New dependency:** 749 KB unpacked. It asks for three.js 0.187.0 and `three-mesh-bvh` 0.10.1 or newer, which we pin. Optional noise removal: `oidn-webgpu` 0.7.1, 2 MB plus network weights. Not tested.
- **Licence:** code MIT. We take no assets from it.
- **Ours:** nothing traces paths today. `bakeBounceLight`, `bakeRoomField` and `createSpotBounceRSM` in `bounce.ts` approximate bounced light for the fast renderer. **Keep apart**: this one checks them.
- **One frame alone:** yes. Each frame starts from zero with a fixed number of samples and a fixed seed. Cost: 6.9 s at 64 samples (measured). The first render took 16.0 s, because shaders are built once for each run. Loading the scene took 0.4 s.
- **Compare:** the same frame drawn normally with full post effects and path traced at 1,024 samples, side by side, with a colour-difference number beside `packages/live-studio/checks/photometric-diff.ts`.
- **Needs from the port:** materials already moved to standard, physical or node materials.
- **Replaces:** nothing.
- **Doubts:** its README says the WebGPU version is not stable. It ignores `positionNode`, `aoNode` and per-instance data, so wind, grass and water shaders will not match. Moving people need their search structure rebuilt every frame; people posed by a film were not tested. A 30-second film at 30 frames a second would take about 1.7 hours at 64 samples, so use it for single shots.

### 2. baked-cloth: simulated cloth

- **Gain:** tablecloths, sheets, capes and skirts that hang, blow, slide and rip because something touched them.
- **Evidence:** `$S\sheets\cloth.jpg`, `$S\sheets\skirt.jpg`, `$S\view\shots\tear-0.png`. The folds and the rip look believable. A 1,800-point skirt never entered walking legs and costs 2.6 s of processor time for each second of film. Full table: [dimforge__rapier.md](../../../reference-repos/dimforge__rapier.md).
- **Source:**
  - Rapier's soft bodies, already installed as `@dimforge/rapier3d-compat` 0.21.0, built from commit `b716d375efc0201003f0cd9ef7168eee0b62c177`: `soft_body.ts` and `event_queue.ts` in `bindings/typescript/src.ts/`.
  - Nine fabrics from ThreadFit commit `ac950bb2507a61a7285b34988dc88287b870fdaa`: `ThreadFit/threadfit_materials/materials.json`.
  - The rule for layered clothes, also from ThreadFit: inner layers push outer layers, never the reverse. In the authors' own test of 300 steps, separate solving left cloth crossing cloth in 227 to 248 steps, and ordered solving in none.
- **Goes to:** `packages/film-physics/src/bake.ts` and `play.ts`, with a new kind of track that stores points; `fabrics.ts` for the table; then `packages/film-props/src/cloth.ts`; actors last, in `packages/real-actor`.
- **New dependency:** none. A 1,600-point cloth needs about 288 KB for each second.
- **Licence:** Rapier Apache-2.0. ThreadFit code and table MIT; its sample outfit and motion are for local study only and are **not** taken.
- **Ours:**

  | Our function | What it does | Verdict |
  | --- | --- | --- |
  | `bakeSim` in `film-physics/src/bake.ts` | Bakes rigid objects only | **extend** with point tracks |
  | `createDrapedTablecloth` in `film-props/src/cloth.ts` | Shapes folds with a formula; touches nothing | **replace** where the simulated one looks better |
  | `createWovenDrape`, same file | Formula folds, with weave and hem | **extend**: keep its material, swap the shape |
  | `createFlagCloth`, `createCurtains`, `createMastFlag`, `createWallFlag`, `createVerticalBanner`, same file | Formula flags and curtains | **keep apart** for things that touch nothing |
  | `bakeModalWindTrack` in `real-actor/src/actor-fx.ts` | One swinging part, baked, no contact | **keep apart** for small hanging parts |
  | `createSkinnedShell`, `drapeLap`, `dropHems` in `real-actor/src/wardrobe.ts` | Clothes that follow the skin | **keep apart** for tight clothes; loose skirts and capes move to the bake |

- **One frame alone:** yes. The simulation runs once before the film, and a frame reads two stored moments and mixes them. Three test scenes gave the same hash on every run. Reading the track was not timed. Normals should be computed on the graphics card.
- **Compare:** the present tablecloth beside the simulated one, same material and camera.
- **Needs from the port:** `film-physics` and `cloth.ts`.
- **Doubts:** ripping at high detail is slow: one step took 6.7 s at 6,400 points. Cloth that collides with itself costs seven to ten times more. No real actor or existing garment was tested.

### 3. break-solids: solid things that break

- **Gain:** walls, vases, statues and furniture that break into solid pieces, with dust and sound at the right place and moment.
- **Evidence:** `$S\sheets\wall.jpg`: a ball punches a hole and rubble piles up. It looks right, with 120 loose pieces at 0.6 ms a step.
- **Source for cutting:** `dgreenheck/three-pinata`, npm 2.0.1, commit `f3a218ec75aa7b6afa4ab1835dfa92989a489223`, 2025-11-11, `lib/src/`. Also found on the way. It beat Gelatin's `voronoiFracture` (`src/geom/hull.mjs`) on the same shapes and cut points (measured):

  | Shape, pieces asked | three-pinata: pieces with holes, volume error | Gelatin: the same |
  | --- | --- | --- |
  | Wall, 150 | 0 of 150, 0.00% | 2 of 150, 0.07% |
  | Ring, 150 | 0 of 129, 0.00% | 21 of 129, 4.45% |
  | Hollow vase, 150 | 4 of 109, 0.07% | 12 of 107, 8.96% |

  Gelatin is three to five times faster, which does not matter offline.
- **Source for behaviour:** ideas from Physika v0.3.0, commit `fd5196690951ca2f7f37dbda4e9d7b92daf68116`:
  - bonds as strong as the area two pieces share: `engine/solvers/fracture/glue.cpp`, `equilibrium.h`
  - rough break faces that still match, and smaller pieces near the hit: `surface.cpp`, `cut.cpp`, `impact.h`
  - each broken bond is an event that starts chips, dust and sound: `engine/solvers/dust/event.h`, `solids.cpp`, `powder.h`, `engine/solvers/debris/chips.cpp`
- **Goes to:** a new `packages/film-physics/src/fracture.ts`.
- **New dependency:** `@dgreenheck/three-pinata`, 339 KB.
- **Licence:** three-pinata MIT. Physika `engine/` MIT or Apache-2.0, and only ideas are used; its `blender/` folder is GPL-3.0-or-later and must not be copied. No assets taken.
- **Ours:** `createSim` and `bakeSim` have joints that break by force, hit or distance (`breakAt`, `breakOnImpact`, `breakDistance`), but nothing cuts a shape: **extend**. `extractAudioCues` in `audio.ts`: **extend** with break events. `shatterMesh` in `film-stage/src/decals.ts` breaks flat panes: **keep apart** for glass, where its cracks look more like real glass. `createImpactVfxBridge` in the same file: **extend**, it receives the events.
- **One frame alone:** yes. Cutting and moving are baked. Chips and dust start from an event's time, place and seed. The bonded wall gave the same hash in Bun and Node. Drawing cost not measured.
- **Compare:** the same wall hit with loose pieces, with bonds, and with rough faces and dust.
- **Needs from the port:** `film-physics`.
- **Replaces:** nothing.
- **Doubts:** bonds need work. In our quick test the glued wall stood still for two seconds. After the hit, 328 of 687 bonds broke, but the ball bounced off and only a few chips fell, because loose pieces stayed wedged (`$S\sheets\bonds.jpg`). A weaker setting let bonds fail before the ball arrived. Start with "pieces near the hit come loose", which already looks good. Thin, hollow shapes need a check for holes.

### 4. forest-light: forests lit like real forests

- **Gain:** dark gaps between trees, dark inner leaves, and light only where the sun really reaches.
- **Evidence:** Bacuch-1565 ran here without errors at 17.7 ms a frame, 1600×900. Its woods look close to real: `$S\sheets\bacuch.jpg`.
- **Two faults in our code now,** in `buildImpostorForest`, `packages/film-stage/src/forest.ts`. They need no new system:
  1. Line 422 adds light shining through leaves without asking whether the tree is in shadow. The grass in `nature.ts:6420` does ask.
  2. Line 474 sets `receiveShadow = false`, so a distant tree never lies in the shadow of a hill or another tree.
- **Then add,** in this order, from Bacuch-1565 commit `03ddbff79ea4b946e4ae0f37df170e9a0f136f20`:
  1. **Light lost inside the crown:** `tr_body` and `tr_leafLight` in `src/core/07b-evaluate.js`. Each crown is an egg shape with a leaf density read from the tree model (`src/scene/25b-trees.js`). Sun and sky fade with the length of the way through it.
  2. **Shade over kilometres:** `src/core/06a-crest.js`, one map of how high the shade of hills and trees stands.
  3. **Sun pools on the ground:** `src/core/05f-pools.js`.
  4. `docs/plans/VEGETATION-LIGHT.md`: 13 common faults and target brightness numbers, as a check list for `skill-data/lighting`.
- **Not first:** `src/core/06f-crown-bricks.js`, blocks of stored light for each kind of tree. Upstream has it **switched off** (`src/core/05d-desk-prevod.js`), so the good pictures were made without it.
- **Goes to:** `forest.ts` and `shadows.ts`.
- **New dependency:** none.
- **Licence:** code MIT, Simon8425. `07-lighting.js` also credits `iso-rpg-engine`, MIT, SamG-Coder: keep both notices. Assets are mixed CC BY 4.0, CC0 and OFL; none taken.
- **Ours:** the crown light in `forest.ts` is a round normal and a baked facing mask, with no loss through the crown: **replace** its light, keep its pictures. `bakeCanopySkylightVertexColors` in `impostor-octahedral.ts` stores sky light in the corners of near trees: **keep apart**, it covers near trees and sky only. `applyLeafLighting` in `nature.ts`: **extend** with the same crown loss, so near and far trees match. `createCascadedSun` in `shadows.ts`: **extend** with the shade map beyond its last ring.
- **One frame alone:** yes. The crown light is a formula. The shade map depends only on the place of the sun, the land and the trees, so it is built again when the sun moves. Cost in our renderer not measured.
- **Compare:** the same forest from outside and inside, before and after, beside a photograph.
- **Needs from the port:** the forest and shadow code as shader nodes.
- **Doubts:** Bacuch is WebGL 2, so its shaders must be rewritten. Its light settings were tuned for one valley.

### 5. waterfall: water that really falls

- **Gain:** a fall with curtains, separate spouts, drops and mist. The water survey left this gap open.
- **Evidence:** read only. **Picture: not captured**, because work on the graphics card was stopped. So the first step is one picture of the upstream fall, and the category is dropped if it does not look real. The authors' own still of the island (`$S\uw-island-authors.png`) looks like a polished game, not like film.
- **Source:** Ultra Water v2.0.2, commit `b65fd6de6ed5cb34e34c9e109b7c2a8f0b7ce17b`: `src/water/Falls.js` (573 lines), `src/scene/headwaters.js`, `waterWgsl.js`, `bakeTextures.js` and `scripts/island/grotto-falls.mjs` for a thin spring over a ledge.
- **Goes to:** a new `packages/film-stage/src/waterfall.ts`. The pool and the stream above it use `river` from the water survey.
- **New dependency:** none. 45 × 88 points for each of three curtains, 15 spouts and 4,096 drops.
- **Licence:** code MIT, plus the notices in its `THIRD_PARTY_NOTICES.md` that apply to copied lines. The foam picture is made by code. No assets taken.
- **Ours:** `createAnalyticWater` with `flowMode: "waterfall"` in `surfaces.ts` slides a flat sheet with streaks; nothing falls. **Replace** that mode and remove it.
- **One frame alone:** yes, as written. Each bit of water knows when it left the edge, and its place follows from gravity and the time since then. Nothing is stored between frames. Cost not measured.
- **Compare:** today's waterfall mode, the new one and a filmed waterfall of the same height.
- **Needs from the port:** scene colour and depth, the sun shadow map, and the river's flow map.
- **Doubts:** the size of this one fall is written into the code (15 fixed spouts, two fixed stones). It has to become settings. WateryJS `droplets.js`, which the water survey noted, is a second base for the drops.

### 6. three-r187: better use of what three.js already ships

- **Gain:** fewer things to write in the port.
- **Source:** installed three.js 0.187.0, commit `7e89746a687bb88271253698fa108b1dd59825d0`, under `examples/jsm`.

  | Need | File | One frame alone |
  | --- | --- | --- |
  | Light bouncing around rooms | `lighting/LightProbeGrid.js`, `lighting/vxgi/` | The probe grid is baked, then fixed. `vxgi` was not checked |
  | Hundreds of lamps | `lighting/ClusteredLighting.js` | Yes, no history |
  | Soft occlusion | `tsl/display/GTAONode.js` | Yes: history is off by default |
  | One bounce on screen | `tsl/display/SSGINode.js` | Only after setting `useTemporalFiltering = false`; it is on by default |
  | Contact shadows | `tsl/display/SSSNode.js` | Yes: history is off by default |
  | Reflections | `tsl/display/SSRNode.js` | Yes, with `stochastic` left at `false` |
  | Smooth edges | `tsl/display/TRAANode.js`, `TAAUNode.js` | **No.** Both always reuse earlier frames. Do not use them in films; draw more samples instead |

- **Goes to:** `packages/film-stage/src/bounce.ts` first, then `post-optics.ts`.
- **New dependency:** none. **Licence:** MIT, already in the repository; no assets.
- **Ours:** `bakeBounceLight` and `bakeRoomField` use the WebGL probe grid: **replace** the grid under them, keep their calls. `createSpotBounceRSM`: **keep apart**.
- **Cost:** not measured. None of these was run in this survey.
- **Compare:** the rooms `bounce.ts` lights today, before and after.
- **Needs from the port:** `bounce.ts` moving to `WebGPURenderer`.

## One owner for each subject

| Subject | Owner | What the others do |
| --- | --- | --- |
| Cloth, ropes and soft props | **this survey, 2** | `baku-sims` in refs-tools keeps cloth for "later". It becomes the reserve for heavy folds and writes the same point track |
| Solid things that break, bonds, chips | **this survey, 3** | refs-nature-vfx supplies stones and rocks that are already separate parts |
| Smoke, dust clouds, fire, liquids | refs-tools `baku-sims`; refs-nature-vfx for small fire and what surrounds a blast | Category 3 only sends events. It brings **no gas or liquid solver** |
| Tree shapes, moss, grain, rocks | refs-nature-vfx | Category 4 only lights them. Both must agree on where a tree stores its leaf density |
| Light inside a forest, shade over kilometres | **this survey, 4** | refs-nature-vfx names this category as the owner |
| Sea, shore, river, underwater, sky, clouds, fog, light shafts, wind | refs-water-sky | Category 5 meets their `river`. Cloth and trees read their `wind` |
| Waterfall | **this survey, 5** | refs-water-sky left the gap open |
| Bounced light and screen effects | **this survey, 6** | Neither of the other surveys has a category for it |

## Doubtful, not recommended now

| Idea | Source | Doubt |
| --- | --- | --- |
| Lit fog in 3D boxes | Bacuch `src/core/09a-air.js`, Gelatin `src/gpu/froxel-fog.mjs` | Both gather earlier frames, so a frame would not stand alone. `VolumetricFogPass` in `post-optics.ts` stays; the water survey owns fog |
| Real hair strands | Gelatin `src/gpu/strands.mjs` | 2,102 lines for its own engine. `hairCardsToStrands` in `real-actor/src/fur.ts` already makes strands. No side-by-side was made |
| Skin light blur | Gelatin `src/gpu/ssss.mjs` | `applyRealisticSkin` already has a skin light model. No side-by-side was made |
| Huge meshes in clusters, streamed worlds | Gelatin `src/meshlet/`, `src/world/` | Helps games. Our frames are drawn offline |
| Clean cloth cutting | ThreadFit `ThreadFit/cut/` | Looks very good, but few films cut cloth. Try Rapier's `cutSoftBody` first |
| Real Japanese city blocks | ThreeRT `tools/city`, from `jeantimex/tokyo` | Code MIT, but the map data is CC BY 4.0 and ODbL, which asks for credit and sharing alike. Needs large downloads. Look again when a film needs Tokyo |
| Whole building collapses | Physika | `install-later/physika.md` |
| Sea, spray and wet sand of Ultra Water | `src/water/OceanSim.js`, `CoastalMemory.js`, `Spray.js` | The foam keeps a history at 60 steps a second. The water survey already has a winner for each of these |

## What could move to Blood later

- Bake loops, bond breaking and piece cutting: plain number work with exact, testable results. Rapier would stay WebAssembly.
- Building the search structure for path tracing, if category 1 is used on many frames.
- The shade map and the leaf density of category 4: one-off number work on land and triangles.

Move them only when a measurement shows they are slow. Most bakes measured here took less than ten seconds for each second of film. The slow ones are ripping at high detail (30 to 63 s) and cloth that collides with itself (17 to 25 s). That time is spent inside Rapier, where Blood would not help.

## Demos: what was run and what was not

| Program | Result |
| --- | --- |
| `three-gpu-pathtracer` | Run and timed, in Chrome |
| Rapier soft bodies and walls | Run and timed, in Bun and Node; drawn in Chrome |
| `three-pinata`, Gelatin `voronoiFracture` | Run and measured, without a screen |
| Bacuch-1565 | Run. Started on the third try, after two to three minutes. Six views, no errors |
| Gelatin "Beacon Cove" | Run. Its counter showed 56 frames a second and 990,000 triangles. Looks like a toy world. Its path tracer was read, not run |
| Ultra Water | Run, beach view only: 38 frames a second by its counter, 1,984,616 triangles. **Not captured:** waterfall, river, breaking waves, underwater |
| ThreadFit | Both demos run from the authors' page. The Windows program was not built |
| Physika | Not run: a downloaded program. Six of its clips were watched |
| ThreeRT | Not run: needs Rust and Visual Studio tools |

Also **not captured**: a second ripped-cloth picture (Chrome fell back to WebGL and timed out), and any picture of category 6.

## Report

- **What now works:** nothing in the product. The survey, the coverage list, seven repository files, two install files and 16 entries in `reference-repos/upstream.json` are written.
- **Evidence:** the numbers and pictures above. `fill_upstream.py` checked 74 upstream paths at their commits: none missing. `coverage.py` checked 353 folders: none without a verdict. Both are in `$S`. The graphics lock was held for every timed render.
- **What does not work or was not done:** no category was compared with a finished film frame. The waterfall was only read. ThreeRT, Physika and the ThreadFit runtime were not run. Browser and graphics work stopped when the owner needed the computer.
- **Ledger rows changed:** none.
- **Friction logged:** none.
- **Commits:** on `t3/survey-physics-render-engines`, not pushed.

| Repository | Verdict |
| --- | --- |
| dimforge/rapier | `use in repo`: already installed; start using its cloth |
| voyager-so/physika | `take parts`: ideas for breaking; `install later` for whole collapses |
| ycwdjb599-hub/ThreadFit | `take parts`: the fabric table and the layer rule |
| IanCadle/Gelatin | `skip`: three.js, `three-pinata` or `three-gpu-pathtracer` does each job better for us |
| maxliebscher/gelatin-ultra-water-native | `take parts`: the waterfall, once a picture proves it. Follow the original by IanCadle |
| Simon8425/Bacuch-1565 | `take parts`: forest light |
| meshy-dev/ThreeRT | `skip`: look again after a Windows release that renders files |
