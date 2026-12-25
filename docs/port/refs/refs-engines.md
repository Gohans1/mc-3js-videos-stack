# Survey: physics and render engines

Seven repositories, read on 2026-12-25. Details and versions are in `reference-repos/`; every folder has a verdict in [refs-engines-coverage.md](refs-engines-coverage.md). Scripts and pictures are in `E:\mc-webgpu\scratch\refs\refs-engines`, called `$S` below. No product code was changed.

"Measured" means run on this computer: Chrome 158, RTX 3060, i5-14600KF, three.js 0.187.0, while other agents worked, so times are rough. Everything else is read from code or claimed by its authors, and says so.

Each category ends with **Must pass**: checks that nobody has run yet. The worker who builds the category runs them before the category counts as done.

## Answer on ThreeRT

**Do not change the plan. Films stay in Chrome with three.js `WebGPURenderer`.** ThreeRT has three desktop renderers, and each has its own reason:

| Renderer | Why not for our films | How we know |
| --- | --- | --- |
| `path`, its own path tracer | Our post effects and most custom shader nodes do nothing in it | Read |
| `hybrid`, three.js plus ray-traced shadows and reflections | It keeps three.js post effects and shader nodes, and its pictures are better than plain drawing. But it reuses earlier frames by default, so a frame does not stand alone | Read |
| `webgpu`, plain three.js on native WebGPU | The same three.js renderer as in Chrome, so the same picture | Read |
| All three | They need three.js r188; we are on r187. They must be built with Rust and Visual Studio tools, which are not here and must not be installed. So nothing was run | Read |

It **can** already write picture files on Windows, without a window: `--shot` for one, and in `hybrid` `--sequence` for many. That is not what is missing.

| Question | Finding | How we know |
| --- | --- | --- |
| Is it faster than Chrome on the RTX 3060? | Unknown. Its numbers are from Apple M4 and M5 computers and a handheld with an Adreno 740. Its guide calls Windows with Vulkan "the measured desktop target", but we found no number for an RTX 3060 | Its own documents |
| Can Chrome use the ray-tracing hardware? | No. None of the 17 WebGPU features Chrome offers on this card is ray tracing | Measured |
| Can Chrome path trace anyway? | Yes, in software: 1080×1920, 79,203 triangles, one lamp, `maxBounces` 6: 6.9 s at 64 samples per pixel, 76 s at 512 | Measured |
| Is that repeatable? | Within one page: two 64-sample renders gave the same hash, `cf86d87d44936a42`. After a restart of Chrome, or with two lamps: **not shown** | Measured; the hash was read from the screen, no log was kept |

ThreeRT would win if we needed ray tracing in real time. For reference pictures a few seconds each is acceptable.

## Categories to build, best first

### 1. path-trace: path-traced reference stills, inside Chrome

- **Gain:** a true picture of our own scene to judge the fast renderer against. Glass, focused light, soft contact shadows and colour bouncing between objects come out right without tuning.
- **Stills only.** Final film frames stay closed until the check with two lamps under "Must pass" succeeds.
- **Evidence:** `$S\sheets\pt.jpg` shows plain drawing, 64 samples and 512 samples. The glass ball and the shadows under the feet are clearly better. The plain picture had none of our post effects, so this does not show how much better it is than a finished film frame. At 64 samples the light under the glass is still grainy.
- **Source:** `gkjohnson/three-gpu-pathtracer` 0.0.31, commit `398074a75a0c3ea91d87579c518eb99082c49d4b`, 2026-12-09, `src/webgpu/`. Found on the way; better for us than both path tracers in the surveyed repositories. Gelatin's (`src/gpu/pathtrace.mjs`) has no glass and no lamps.
- **Goes to:** a new `packages/film-stage/src/path-trace.ts` and a still command in live-studio.
- **New dependency:** 749 KB unpacked. It asks for three.js 0.187.0 and `three-mesh-bvh` 0.10.1 or newer, which we pin. Optional noise removal: `oidn-webgpu` 0.7.1, 2 MB plus network weights. Not tested. Do not use it for reference pictures: it guesses.
- **Licence:** code MIT. We take no assets from it.
- **Ours:** the repository already has one path tracer, **Baku with Blender's Cycles**. `scripts/baku.ts lightmap-bake` writes a script that bakes indirect light into a texture, and `loadBakedLightmap` and `attachBakedLightmap` in `film-stage/src/bounce.ts` put it on a set. It needs an export of the scene and a separate program. **Keep apart, with one owner each:**

  | Job | Owner | Why |
  | --- | --- | --- |
  | Reference picture of our own scene | `three-gpu-pathtracer` | Traces the same three.js scene, camera and materials, without an export |
  | Lightmaps: bounced light stored on walls and sets that do not move | Baku with Cycles | Already has the recipe and the loader |
  | Quick bounced light on people and moving things | `bakeBounceLight`, `bakeRoomField` in `bounce.ts` | A lightmap cannot light something that moves. See category 6 |

  Baku's recipe bakes only the first object it finds in the file, and was not run here: Baku is not installed on this computer. A set of many objects needs that recipe extended first.
- **One frame alone:** each picture starts from zero, so nothing carries over from an earlier frame. Settings that must be fixed: `stableNoise` on, `maxSamples` set, `adaptiveFrameBudget` and `dynamicLowRes` off, and the same `maxBounces` and `frameBudget`.
- **Cost (measured):**

  | Samples | Time | Settings |
  | --- | --- | --- |
  | 64, first render | 16.0 s | 1080×1920, 79,203 triangles, one lamp and an open sky picture, `maxBounces` 6 (the library starts with 15), `frameBudget` 4,000,000. Includes building the shaders |
  | 64, second render | 6.9 s | The same |
  | 512 | 76.5 s | The same |
  | Loading the scene | 0.4 s | |

  Fifteen bounces, a closed room or more triangles will take longer; not measured. For comparison: 30 seconds of film at 30 frames a second would take about 1.7 hours at 64 samples and 19 hours at 512.
- **What it cannot draw** (from its `API.md` and code):

  | Subject | Limit |
  | --- | --- |
  | Materials | Only standard and physical materials, and node materials based on them. `onBeforeCompile` changes are not read, so today's skin, leaves, water and cloth look plain until they are ported to nodes |
  | Ignored nodes | `positionNode`, `vertexNode`, `fragmentNode`, `outputNode`, `maskNode`, `alphaTestNode`, `aoNode`, `lightsNode`, `envNode`, `thicknessNode`, `attenuationDistanceNode`, `attenuationColorNode`, `retroreflectivityNode` and the shadow nodes. So wind and waves made in a shader stand still |
  | See-through parts | `opacityNode`, the alpha of `colorNode` and `Discard` do not change shadows. Leaves cut out by a node throw solid shadows |
  | Data in nodes | No custom attributes, no uv sets past `uv1`, no `instanceIndex`, no values from the vertex stage. Instance positions and `instanceColor` **do** work |
  | Nodes that need neighbouring pixels | Slopes are zero, so for example `mx_heighttonormal` gives no relief |
  | Textures | Bias, gradients and chosen levels are ignored |
  | Light | Glow made by nodes becomes clean more slowly. Glass made by nodes is not a solid volume. Ambient and hemisphere lights are not in its list of lamps |
  | Hair and fur | Our strands are one ribbon copied by instanced geometry (`fur.ts:469, 599, 669`). We found no code for `InstancedBufferGeometry` in the tracer or in `three-mesh-bvh`. Expect missing hair |
  | Skin | Skinned bodies work: the code builds their search structure in the current pose. The skin shader itself is an `onBeforeCompile` change today |

- **Plan for stills:**
  - **Noise.** With `stableNoise` the seed is 0 for every render (`WaveFrontPathTracer.js:503`) and there is no public setting for another. Good for a still. In a moving shot the grain would stick to the screen like a dirty lens.
  - **Motion blur.** Take the reference at one instant, with the shutter closed, on both sides. Our shutter uses up to 64 moments a frame, and each would need the scene loaded again.
  - **Post effects.** Compare before them: bloom, blur, fog and grading off on both sides, then the same tone mapping on both. Nothing feeds the traced picture into our depth effects, and stills do not need it.
  - **Hair and skin.** Leave people out of the number, or compare only the parts without hair, until a person has been tried.
- **Compare:** the same frame drawn normally and path traced at 1,024 samples, side by side, with a colour-difference number beside `packages/live-studio/checks/photometric-diff.ts`.
- **Needs from the port:** materials already moved to standard, physical or node materials.
- **Replaces:** nothing.
- **Doubts:** its README says the WebGPU version is not stable.
- **Must pass:**
  1. One still, rendered in two separate Chrome processes, gives equal pixels. Save the log with the hash and all settings.
  2. **Before any final frame:** a scene with two or more lamps gives equal pixels in separate Chrome processes and in shuffled frame order. This may fail: `getLights` in `sceneUpdateUtils.js` sorts lamps by `uuid`, which three.js draws at random. Giving every lamp a fixed `uuid` is the first thing to try.
  3. One posed Rocketbox person with hair, to see what is missing.

### 2. baked-cloth: simulated cloth

- **Gain:** tablecloths, sheets, capes and skirts that hang, blow and slide because something touched them.
- **Version one does not rip.** See "Ripping, later" below.
- **Evidence:** `$S\sheets\skirt.jpg` and the first two pictures in `$S\sheets\cloth.jpg`. The folds look believable. The rip in `$S\view\shots\tear-0.png` looks like confetti, and the third picture in `cloth.jpg` shows almost no cloth, so neither proves quality.
  - **The skirt test:** 1,800 points over four seconds of walking, 2.6 s of processor time for each second of film. None of its points went more than 2 mm into the legs. It checked points only, 30 times a second, below the top 12 cm, against simple capsule legs. It did not check the triangles between points.
  - The flag was pushed by a changing force that is equal on every point. That is not wind: real wind pushes by angle.
  - Full table: [dimforge__rapier.md](../../../reference-repos/dimforge__rapier.md).
- **Source:**
  - Rapier's soft bodies, already installed as `@dimforge/rapier3d-compat` 0.21.0, built from commit `b716d375efc0201003f0cd9ef7168eee0b62c177`: `bindings/typescript/src.ts/dynamics/soft_body.ts`. Start woven cloth from `clothAnisotropic`, which has its own softness along, across and on the diagonal.
  - Nine fabrics from ThreadFit commit `ac950bb2507a61a7285b34988dc88287b870fdaa`: `ThreadFit/threadfit_materials/materials.json`. **The numbers belong to ThreadFit's own solver.** Rapier wants a frequency and a damping ratio, and nobody gives a conversion. Weight in g/m² and the order of the fabrics from soft to stiff carry over; stretch, shear, bend and drag must be tuned by eye against video of the real fabric.
  - The method for layered clothes, also from ThreadFit. See "Layered clothes" below.
- **Goes to:** `packages/film-physics/src/bake.ts` and `play.ts`; `fabrics.ts` for the table; then `packages/film-props/src/cloth.ts`; actors last, in `packages/real-actor`.
- **New dependency:** none.
- **Storage:** a new kind of track that stores points, **in a binary file**. `PhysicsTrack` stores poses as lists of numbers in JSON, which is far too large for cloth. A 1,600-point cloth in 16-bit numbers needs about 288 KB for each second (calculated).
- **Licence:** Rapier Apache-2.0. ThreadFit code and table MIT; its sample outfit and motion are for local study only and are **not** taken.
- **Ours:**

  | Our function | What it does | Verdict |
  | --- | --- | --- |
  | `bakeSim` in `film-physics/src/bake.ts` | Bakes rigid objects only | **extend** with point tracks |
  | `bakeVatActor`, `createVatCrowd` in `real-actor/src/crowd.ts` | Stores moving points of a person in a texture and plays them on the graphics card | **reuse the playing side** if it fits; it already solves reading a point track by time |
  | `createDrapedTablecloth` in `film-props/src/cloth.ts` | Shapes folds with a formula; touches nothing | **replace** where the simulated one looks better |
  | `createWovenDrape`, same file | Formula folds, with weave, hem and three looks: linen, silk, wool | **extend**: keep its looks, swap the shape. The new fabric table adds the way cloth moves, not a second set of looks |
  | `createFlagCloth`, `createCurtains`, `createMastFlag`, `createWallFlag`, `createVerticalBanner`, same file | Formula flags and curtains | **keep apart** for things that touch nothing |
  | `bakeModalWindTrack` in `real-actor/src/actor-fx.ts` | One swinging part, baked, no contact | **keep apart** for small hanging parts |
  | `createSkinnedShell`, `drapeLap`, `dropHems` in `real-actor/src/wardrobe.ts` | Clothes that follow the skin | **keep apart** for tight clothes; loose skirts and capes move to the bake |

- **Layered clothes.** ThreadFit's own test, 300 steps, counts the steps in which cloth crosses cloth (`ThreadFit/docs/ORDERED.md`; its numbers, not ours):

  | Method | Standard outfit | Variant |
  | --- | --- | --- |
  | Clothes only follow the skin | 51 | 53 |
  | Each garment solved separately | 227 | 248 |
  | Pushed apart only at the end | 110 | 198 |
  | Solved from inside to outside, no check afterwards | 42 | 20 |
  | Solved from inside to outside, **then checked and corrected** | **0** | **0** |

  - **The last step makes the zero.** After every garment is solved, each layer is tested again against the corrected layers inside it and pushed out: `Panel::apply` in `ThreadFit/runtime/src/OrderedLayers.inl`, using `inspect` and `advance` in `Surfaces.cpp`, called through `ThreadFit/runtime/layers.py` (`solve`).
  - **Its limits, from the same page:** contact goes one way; the inner layer never feels the outer one. There is no promise about cloth touching itself. Open edges, layers that change order, and a long skirt caught between the legs need other tests. The example has no arms, hands or hair.
  - **In Rapier:** `SoftBodyDesc.setDominanceGroup` should let an inner layer push an outer one without being pushed back. **Untested.** The check and correction step is our own code either way.
- **Clothes on actors:** no surveyed source gives this ready-made.
  - Body shapes: capsules placed on the bones of a Rocketbox person, to be written and fitted by us.
  - A fine garment on a coarse simulated net: try Rapier's own `SoftMeshBinding` with mode `Skinned` first. ThreadFit's `control_map` (`ThreadFit/threadfit.py`) and `link_pattern` (`threadfit_materials/pattern.py`) solve the same problem for panels cut flat, and are worth reading.
- **One frame alone:** yes. The simulation runs once before the film, and a frame reads two stored moments and mixes them. Three test scenes gave the same hash on every run. Reading the track was not timed. Normals should be computed on the graphics card.
- **Cost of cloth that touches itself (measured):** it depends on the scene.

  | Scene | Without | With | Factor |
  | --- | --- | --- | --- |
  | Tablecloth, 1,600 points | 1.8 to 2.4 s | 3.7 s | about 2 |
  | Tablecloth, 3,136 points | 2.8 s, in a reviewer's later run | 16.6 s | about 6 |
  | Skirt, 1,800 points | 2.6 s | 24.6 s | about 9 |

- **Ripping, later.** A tear changes the points themselves, so mixing two stored moments across it is undefined. Rapier's tear event names the `splitParticles`, the `insertedParticles` and the body of a piece that comes loose, and every body has a `topologyVersion()`. A later version needs:
  1. segments in which the points and triangles stay the same, with a new segment at each tear;
  2. at each tear, a map from old points to new ones;
  3. no mixing across a tear: the frame before uses the old segment, the frame after the new one.

  It is also slow at high detail: one step took 6.7 s at 6,400 points.
- **Compare:** the present tablecloth beside the simulated one, same material and camera.
- **Needs from the port:** `film-physics` and `cloth.ts`.
- **Must pass:**
  1. A film with cloth drawn in order and shuffled gives equal pixels.
  2. **Two layers** over walking legs, with the layer order and the correction step: no triangle of one crosses the other in any stored frame. Test triangles, not points.
  3. One real Rocketbox person with one loose garment, tested triangle against triangle.

### 3. break-solids: solid things that break

- **Gain:** walls, vases, statues and furniture that break into solid pieces, with dust and sound at the right place and moment.
- **Evidence:** `$S\sheets\wall.jpg`: a ball punches a hole and rubble piles up. It looks right, with 120 loose pieces at 0.6 ms a step.
- **Source for cutting:** `dgreenheck/three-pinata`, npm 2.0.1, commit `f3a218ec75aa7b6afa4ab1835dfa92989a489223`, 2025-11-11, `lib/src/`. Also found on the way. It beat Gelatin's `voronoiFracture` (`src/geom/hull.mjs`) on the same shapes and cut points (measured):

  | Shape, pieces asked | three-pinata: pieces with holes, volume error | Gelatin: the same |
  | --- | --- | --- |
  | Wall, 150 | 0 of 150, 0.00% | 2 of 150, 0.07% |
  | Ring, 150 | 0 of 129, 0.00% | 21 of 129, 4.45% |
  | Hollow vase, 150 | 4 of 109, 0.07% | 12 of 107, 8.96% |
  | Hollow vase, 40 (a reviewer's run of the same script) | 3 of 38, 1.10% | not reported |

  The test finds open edges. A piece that passes can still be wrong in other ways, so also check the volume. Gelatin is three to five times faster, which does not matter offline. **three-pinata picks a random seed unless it gets `seed` or `seedPoints`: always give one.**
- **Source for behaviour:** ideas from Physika v0.3.0, commit `fd5196690951ca2f7f37dbda4e9d7b92daf68116`:
  - **Bond strength grows with the shared area.** The rule is one line in `python/physika/scene.py`: strength × stress of the material × area. The shared area is worked out in `engine/solvers/fracture/cut.cpp`.
  - **Which bonds fail:** `engine/solvers/fracture/glue.cpp` and `equilibrium.h` balance force and turning over all pieces, and break the overloaded bonds.
  - **Rough break faces that still match, and smaller pieces near the hit:** `surface.cpp`, `cut.cpp`, `impact.h`.
  - **Each broken bond is an event** that starts chips, dust and sound: `engine/solvers/dust/event.h`, `solids.cpp`, `powder.h`, `engine/solvers/debris/chips.cpp`.
- **Goes to:** a new `packages/film-physics/src/fracture.ts`.
- **New dependency:** `@dgreenheck/three-pinata`, 339 KB.
- **Licence:** three-pinata MIT. Physika `engine/` and `python/` MIT or Apache-2.0, and only ideas are used. **Its `blender/` folder is GPL-3.0-or-later, and the numbers for each material live there**: `FRACTURE` (density and breaking stress), `SURFACE` (roughness) and `DEBRIS` in `blender/physika/schema.py`. Do not copy them, and do not use them to tune ours. Our breaking stresses come from an independent source, such as a building code or a materials handbook, and `fracture.ts` names that source beside each number. Roughness is tuned by eye against photographs. No assets taken.
- **Ours:**

  | Our function | What it does | Verdict |
  | --- | --- | --- |
  | `createSim`, `bakeSim` in `film-physics/src/bake.ts` | Joints that break by force, hit or distance (`breakAt`, `breakOnImpact`, `breakDistance`). Nothing in our packages cuts a solid shape | **extend** |
  | `extractAudioCues` in `audio.ts` | Sound cues from hits | **extend** with break events |
  | `shatterMesh` in `film-stage/src/decals.ts` | Breaks flat panes | **keep apart** for glass, where its cracks look more like real glass |
  | `createImpactVfxBridge`, same file | Marks and sparks from hits | **extend**: it receives the events |
  | `createKickedDust` in `film-props/src/outdoor-kit.ts`; `createParticleEmitter` with preset `debris` in `film-stage/src/particles.ts` | Puffs of dust and loose bits, each from a start time and a seed | **reuse** for dust and small chips. Do not write a second emitter |

- **One frame alone:** yes. Cutting and moving are baked. Chips and dust start from an event's time, place and seed. The bonded wall gave the same hash in Bun and Node. Drawing cost not measured.
- **Compare:** the same wall hit with loose pieces, with bonds, and with rough faces and dust.
- **Needs from the port:** `film-physics`.
- **Replaces:** nothing.
- **Doubts:** bonds need work. In our quick test the glued wall stood still for two seconds. After the hit, 328 of 687 bonds broke, but the ball bounced off and only a few chips fell, because loose pieces stayed wedged (`$S\sheets\bonds.jpg`). **That test did not try Physika's idea:** it simply halved the load from piece to piece, while Physika balances force and turning. So it says nothing against theirs. Start with "pieces near the hit come loose", which already looks good.
- **Must pass:**
  1. Every piece: no open edge, and the volumes add up to the whole within 0.1%. Pieces that fail are cut again with another seed.
  2. A bonded wall with balanced loads stands still, breaks near the hit, and gives the same hash twice.
  3. Every material number in `fracture.ts` names its source, and none comes from `blender/`.

### 4. forest-light: forests lit like real forests

- **Gain:** dark gaps between trees, dark inner leaves, and light only where the sun really reaches.
- **Evidence:** Bacuch-1565 ran here without errors at 17.7 ms a frame, 1600×900. Its woods look close to real: `$S\sheets\bacuch.jpg`.
- **Three faults in our code now,** in `buildImpostorForest`, `packages/film-stage/src/forest.ts`:

  | Fault | Repair |
  | --- | --- |
  | Line 422 adds light shining through leaves without asking whether the tree is in shadow. The grass in `nature.ts:6420` does ask | Small: multiply by the shadow, once the tree receives one |
  | Line 474 sets `receiveShadow = false`, so a distant tree never lies in any shadow | The switch alone helps only where something already throws a shadow into the shadow maps, which reach 120 m by default |
  | Line 473 sets `castShadow = false`, so distant trees **never shade each other** | A shadow caster for tree pictures, with its own depth material |

- **We already have such a caster, for the other tree pictures.** `buildOctahedralImpostorForest` in `impostor-octahedral.ts` has a `customDepthMaterial` that turns the tree picture to the lamp and cuts out its leaves (lines 709 to 740 and 928). `buildImpostorForest` does not use it. So: bring that caster over in the port, or move distant forests to the octahedral pictures and drop the older kind. Two kinds of tree pictures side by side is one too many; the nature survey owns the tree models, so decide it together. Bacuch does the same in `FS_CARD_SUN` (`src/scene/25b-trees.js`).
- **Then add,** in this order, from Bacuch-1565 commit `03ddbff79ea4b946e4ae0f37df170e9a0f136f20`:
  1. **Light lost inside the crown:** `tr_body` in `src/core/07b-evaluate.js`. Each crown is an egg shape with a leaf density read from the tree model (`src/scene/25b-trees.js`). The **sun** fades with the length of its way through the egg. The **sky** does not: it depends only on how deep and how low a leaf sits in the crown. This function can be taken nearly as it is.
  2. **Shade over kilometres:** `src/core/06a-crest.js`, one map of how high the shade of hills and trees stands.
  3. **Sun pools on the ground:** `src/core/05f-pools.js`. A pool is a hole in the leaves, so **the near trees must change too**: Bacuch also removes the leaves above a pool from the shadow pass (`sk_gapAt` in `06a-crest.js`, used in `FS_SUN` and `FS_CARD_SUN` in `25b-trees.js`). Our near trees throw their shadows through `customDepthMaterial` in `nature.ts:1189`, and that is where the same test goes.
  4. `docs/plans/VEGETATION-LIGHT.md`: 13 common faults and target brightness numbers, as a check list for `skill-data/lighting`. Its fault 1 is the missing caster above.
- **Idea only:** `tr_leafLight`, the colour of a lit leaf. It leans on many functions and settings of that one valley. Read it, write ours.
- **Not first:** `src/core/06f-crown-bricks.js`, blocks of stored light for each kind of tree. Upstream has it **switched off** (`src/core/05d-desk-prevod.js`), so the good pictures were made without it.
- **Goes to:** `forest.ts`, `shadows.ts`, `impostor-octahedral.ts` and the near-tree caster in `nature.ts`.
- **New dependency:** none. **New work:** the caster and the shade map are new passes, not switches.
- **Licence:** code MIT, Simon8425. `07-lighting.js` also credits `iso-rpg-engine`, MIT, SamG-Coder: keep both notices. Assets are mixed CC BY 4.0, CC0 and OFL; none taken.
- **Ours:** the crown light in `forest.ts` is a round normal and a baked facing mask, with no loss through the crown: **replace** its light, keep its pictures. `bakeCanopySkylightVertexColors` in `impostor-octahedral.ts` stores sky light in the corners of near trees: **keep apart**, it covers near trees and sky only. `applyLeafLighting` in `nature.ts`: **extend** with the same crown loss, so near and far trees match. `createCascadedSun` in `shadows.ts`: **extend** with the shade map beyond its last ring. The `forestCanopy` pattern in `gobo.ts` paints false sun spots with a lamp: **keep apart** for shots without real trees.
- **One frame alone:** yes. The crown light is a formula. The shade map depends only on the place of the sun, the land and the trees, so it is built again when the sun moves. Cost in our renderer not measured, neither for the caster nor for the map.
- **Compare:** the same forest from outside and inside, before and after, beside a photograph.
- **Needs from the port:** the forest and shadow code as shader nodes.
- **Doubts:** Bacuch is WebGL 2, so its shaders must be rewritten. Its light settings were tuned for one valley.
- **Must pass:**
  1. Two distant trees in line with the sun: the second is darker with the first than without it.
  2. A tree seen near and then as a picture keeps its brightness and its shadow at the change.
  3. The time for one frame with and without the caster and the map.

### 5. waterfall: water that really falls

- **Gain:** a fall with curtains, separate spouts, drops and mist. The water survey left this gap open.
- **Evidence:** read only. **Picture: not captured**, because work on the graphics card was stopped. The authors' own still of the island (`$S\uw-island-authors.png`) looks like a polished game, not like film.
- **Source:** Ultra Water v2.0.2, commit `b65fd6de6ed5cb34e34c9e109b7c2a8f0b7ce17b`: `src/water/Falls.js` (573 lines), `src/scene/headwaters.js`, `waterWgsl.js`, `bakeTextures.js` and `scripts/island/grotto-falls.mjs` for a thin spring over a ledge.
- **Goes to:** a new `packages/film-stage/src/waterfall.ts`.
- **Where the fall meets the river.** `river` in the water survey owns the stream and draws the pool. Upstream shares these parts between `Falls.js`, `headwaters.js` and `RiverSurface.js`; `river` supplies none of them:

  | Part | Upstream | Our owner |
  | --- | --- | --- |
  | The lip, where flat water bends over the edge | `FALL_LIP_WGSL` in `Falls.js`, used by both | `waterfall.ts` makes one shared lip function; the river's last row of points uses it |
  | Waves where the water hits the pool | `POOL_WAVE_WGSL` in `Falls.js` | `waterfall.ts` makes them; the river adds them to its water level |
  | Foam in the pool | foam value in `headwaters.js`, drawn in `RiverSurface.js` | `waterfall.ts` makes the foam at the foot; the river receives it in its foam map, carries it off and draws it |

- **New dependency:** none. 45 × 88 points for each of three curtains, 15 spouts and 4,096 drops.
- **Licence:** code MIT, © Humpalumps. Two borrowed parts come with their own notices:
  - `fSch`, the reflection at a flat angle, from **Gelatin** (`src/gpu/pbr-include.mjs`), MIT © Ian Cadle / Gelatin Contributors. Better: use three.js's own function for this and copy nothing.
  - `hash12` and `hash22`, random numbers, by **Dave Hoskins** (Hash without Sine, shadertoy.com/view/4djSRW), MIT © 2014. Keep the notice if they are copied; three.js has its own `hash`.

  The foam picture is made by code. No assets taken.
- **Ours:** `createAnalyticWater` with `flowMode: "waterfall"` in `surfaces.ts` slides a flat sheet with streaks; nothing falls. **Replace** that mode and remove it. `createWaterSplashes` and `createWaterSpray` in `particles.ts` already draw drops and mist from an age and a seed: **reuse** them for the foot of the fall if they look as good as upstream's drops.
- **One frame alone:** yes, as written. Each bit of water knows when it left the edge, and its place follows from gravity and the time since then. Nothing is stored between frames. Cost not measured.
- **Compare:** today's waterfall mode, the new one and a filmed waterfall of the same height.
- **Needs from the port:** scene colour and depth, the sun shadow map, and the river's flow map.
- **Doubts:** the size of this one fall is written into the code (15 fixed spouts, two fixed stones). It has to become settings. Upstream's `waterWgsl.js` also imports `JetWake.js` for a jet ski; leave that out. WateryJS `droplets.js`, which the water survey noted, is a second base for the drops.
- **Must pass:**
  1. **First step:** one picture of the upstream fall. If it does not look real, the category is dropped.
  2. The join seen from the side: no gap or jump at the lip and at the foot.
  3. Drawn in order and shuffled, equal pixels.

### 6. three-r187: better use of what three.js already ships

- **Gain:** fewer things to write in the port.
- **Source:** installed three.js 0.187.0, commit `7e89746a687bb88271253698fa108b1dd59825d0`, under `examples/jsm`. Read, none of it run.

  | Need | File | One frame alone | Ours, and what to do |
  | --- | --- | --- | --- |
  | Bounced light on moving things in rooms | `lighting/LightProbeGrid.js` | Yes: baked, then fixed | `bakeBounceLight`, `bakeRoomField` use the WebGL version: **replace** the grid under them, keep their calls |
  | Hundreds of lamps | `lighting/ClusteredLighting.js` | Yes, no history | Our rigs in `lights.ts` keep few lamps: **extend** when a film needs many |
  | Soft occlusion | `tsl/display/GTAONode.js` | Yes: history is off by default | `n8ao` in `post.ts` is WebGL only: **replace** |
  | Contact shadows | `tsl/display/SSSNode.js` | Yes: history is off by default | `ContactShadowEffect` in `post-optics.ts`: **replace** if it looks as good |
  | One bounce on screen | `tsl/display/SSGINode.js` | Only after setting `useTemporalFiltering = false` | None on screen today: **new**, optional |
  | Reflections | `tsl/display/SSRNode.js` | Yes, with `stochastic` left at `false` | Flat mirrors and wet floors use `Reflector` in `surfaces.ts`: **keep apart**, it is exact. Curved shapes have none: **new**, optional |
  | Blur of far and near things | `tsl/display/DepthOfFieldNode.js` | Yes, no history found | `makeDof` in `dof.ts` has a lens model: **compare** first |
  | Light shafts | `tsl/display/GodraysNode.js` | Yes, no history found | `three-good-godrays` in `post.ts`. **The water survey owns light shafts** and has chosen |
  | Sky picture sampled by brightness | `tsl/display/ImportanceSampledEnvironment.js` | Yes, no history found | Helper for screen effects such as `SSGINode`; only with it |

- **Not used:**

  | File | Why not |
  | --- | --- |
  | `tsl/display/TRAANode.js`, `TAAUNode.js` | Always reuse earlier frames. Draw more samples instead |
  | `tsl/display/RecurrentDenoiseNode.js` | Cleans noise with the help of earlier frames |
  | `tsl/display/MotionBlur.js` | Smears one picture along its motion. Our shutter draws several real moments, which is truer |
  | `lighting/LightMapper.js` | Bakes bounced light into a texture, but takes it from a probe grid or voxels, so it is never better than those. Lightmaps belong to Baku with Cycles, which traces the light |
  | `lighting/vxgi/` | Bounced light from voxels. Opened only to check history: `useTemporalFiltering` is on by default and must be off. Not judged further, so not proposed |
  | In r188: `lighting/RayTracedRadiosity.js`, `LightProbeGridVoxelBaker.js` | Not in our version; seen by name only. When we move to r188, compare the first one with Baku before keeping both |

- **Goes to:** `packages/film-stage/src/bounce.ts` first, then `post.ts` and `post-optics.ts`.
- **New dependency:** none. **Licence:** MIT, already in the repository; no assets.
- `createSpotBounceRSM` in `bounce.ts`: **keep apart**.
- **Cost:** not measured.
- **Compare:** the rooms `bounce.ts` lights today, before and after.
- **Needs from the port:** `bounce.ts` and `post.ts` moving to `WebGPURenderer`.
- **Must pass:** every part that is switched on, drawn in order and shuffled, gives equal pixels.

## One owner for each subject

| Subject | Owner | What the others do |
| --- | --- | --- |
| Reference pictures of our own scene | **this survey, 1**: `three-gpu-pathtracer` | Baku does not make them |
| Lightmaps and bounced light stored on sets that do not move | Baku with Cycles (`lightmap-bake`) | three.js `LightMapper` and the path tracer are not used for this |
| Bounced light on people and moving things; screen effects | **this survey, 6** | |
| Cloth, ropes and soft props | **this survey, 2** | `baku-sims` in refs-tools keeps cloth for "later". It becomes the reserve for heavy folds and writes the same point track |
| Solid things that break, bonds, chips | **this survey, 3** | refs-nature-vfx supplies stones and rocks that are already separate parts |
| Smoke, dust clouds, fire, liquids | refs-tools `baku-sims`; refs-nature-vfx for small fire and what surrounds a blast | Category 3 only sends events. It brings **no gas or liquid solver** |
| Tree shapes, moss, grain, rocks | refs-nature-vfx | Category 4 only lights them. Both must agree on where a tree stores its leaf density, and on which kind of tree picture stays |
| Light inside a forest, shade over kilometres | **this survey, 4** | refs-nature-vfx names this category as the owner |
| Sea, shore, river, underwater, sky, clouds, fog, light shafts, wind | refs-water-sky | Category 5 meets their `river`. Cloth and trees read their `wind` |
| Waterfall, with its lip, impact waves and the foam at its foot | **this survey, 5** | `river` receives them as inputs |
| Hair light | refs-tools, `hair-light` | Gelatin's `strands.mjs` is a second look for that worker |
| Skin | refs-tools, its skin category | Gelatin's `ssss.mjs` is a second look for that worker |

## Doubtful, not recommended now

| Idea | Source | Doubt |
| --- | --- | --- |
| Lit fog in 3D boxes | Bacuch `src/core/09a-air.js`, Gelatin `src/gpu/froxel-fog.mjs` | Both gather earlier frames, so a frame would not stand alone. `VolumetricFogPass` in `post-optics.ts` stays; the water survey owns fog |
| Real hair strands | Gelatin `src/gpu/strands.mjs` | 2,102 lines for its own engine. Its strength is light, not shape: three separate highlights, light passed on through many hairs, and a stored depth of hair for up to four lamps. `hairCardsToStrands` in `real-actor/src/fur.ts` only builds the shape, so it is no answer to that. The category `hair-light` in refs-tools is; its worker should read this file as a second source. Earlier frames are used only for its motion data |
| Skin light blur | Gelatin `src/gpu/ssss.mjs` | `applyRealisticSkin` and `SkinSSSPass` already do this, and the skin category in refs-tools improves it. No side-by-side was made |
| Huge meshes in clusters, streamed worlds | Gelatin `src/meshlet/`, `src/world/` | Helps games. Our frames are drawn offline |
| Ripping cloth | Rapier `tearStrain` | Left out of version one; what it needs is written in category 2 |
| Clean cloth cutting | ThreadFit `ThreadFit/cut/` | Looks very good, but few films cut cloth. Try Rapier's `cutSoftBody` first |
| Real Japanese city blocks | ThreeRT `tools/city`, from `jeantimex/tokyo` | Code MIT, but the map data is CC BY 4.0 and ODbL, which asks for credit and sharing alike. Needs large downloads. Look again when a film needs Tokyo |
| Whole building collapses | Physika | `install-later/physika.md` |
| Sea, spray and wet sand of Ultra Water | `src/water/OceanSim.js`, `CoastalMemory.js`, `Spray.js` | The foam keeps a history at 60 steps a second. The water survey already has a winner for each of these |

## What could move to Blood later

- Bake loops, bond breaking and piece cutting: plain number work with exact, testable results. Rapier would stay WebAssembly.
- Building the search structure for path tracing, if category 1 is used on many frames.
- The shade map and the leaf density of category 4: one-off number work on land and triangles.

Move them only when a measurement shows they are slow. Most bakes measured here took less than ten seconds for each second of film. The slow ones are ripping at high detail (30 to 63 s) and detailed cloth that collides with itself (17 to 25 s). That time is spent inside Rapier, where Blood would not help.

## Demos: what was run and what was not

| Program | Result |
| --- | --- |
| `three-gpu-pathtracer` | Run and timed in one Chrome session, with one lamp. No log was kept, only pictures and the script `page3.ts` |
| Rapier soft bodies and walls | Run and timed, in Bun and Node; drawn in Chrome |
| `three-pinata`, Gelatin `voronoiFracture` | Run and measured, without a screen |
| Bacuch-1565 | Run. Started on the third try, after two to three minutes. Six views, no errors |
| Gelatin "Beacon Cove" | Run. Its counter showed 56 frames a second and 990,000 triangles. Looks like a toy world. Its path tracer was read, not run |
| Ultra Water | Run, beach view only: 38 frames a second by its counter, 1,984,616 triangles. **Not captured:** waterfall, river, breaking waves, underwater |
| ThreadFit | Both demos run from the authors' page. The Windows program was not built |
| Physika | Not run: a downloaded program. Six of its clips were watched |
| ThreeRT | Not run: needs Rust and Visual Studio tools |
| Baku | Not run: not installed here |

Also **not captured**: a second ripped-cloth picture (Chrome fell back to WebGL and timed out), and any picture of category 6.

## Report

- **What now works:** nothing in the product. The survey, the coverage list, seven repository files, two install files and 16 entries in `reference-repos/upstream.json` are written.
- **Evidence:** the numbers and pictures above. `fill_upstream.py` checked 120 upstream paths at their commits: none missing. `coverage.py` checked 353 folders: none without a verdict. Both are in `$S`. The graphics lock was held for every timed render.
- **What does not work or was not done:** no category was compared with a finished film frame. The waterfall was only read. ThreeRT, Physika, Baku and the ThreadFit runtime were not run. Everything not yet shown is listed under "Must pass" in its category. Browser and graphics work stopped when the owner needed the computer.
- **Review round 1:** seven required findings from two reviewers, all taken. The main changes: path tracing is for stills only, ripping is out of version one, distant trees need a shadow caster, Baku keeps lightmaps, and Physika's material numbers are GPL.
- **Ledger rows changed:** none.
- **Friction logged:** none.
- **Commits:** on `t3/survey-physics-render-engines`, not pushed.

| Repository | Verdict |
| --- | --- |
| dimforge/rapier | `use in repo`: already installed; start using its cloth |
| voyager-so/physika | `take parts`: ideas for breaking, without its GPL material numbers; `install later` for whole collapses |
| ycwdjb599-hub/ThreadFit | `take parts`: the fabric table as a starting point, and the way it solves layers |
| IanCadle/Gelatin | `skip`: three.js, `three-pinata` or `three-gpu-pathtracer` does each job better for us. Its hair light is a second source for `hair-light` |
| maxliebscher/gelatin-ultra-water-native | `take parts`: the waterfall, once a picture proves it. Follow the original by IanCadle |
| Simon8425/Bacuch-1565 | `take parts`: forest light |
| meshy-dev/ThreeRT | `skip`: look again when we are on three.js r188 and accept the Rust and Visual Studio tools |
