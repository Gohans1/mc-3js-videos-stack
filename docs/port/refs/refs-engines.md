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

| Order | Category | Waits for |
| --- | --- | --- |
| 1 | path-trace | Materials moved to standard, physical or node materials |
| 2 | baked-cloth | `film-physics` and `cloth.ts` ported |
| 3 | forest-light | The joint decision with refs-nature-vfx on which tree picture stays; then forest and shadow code as shader nodes |
| 4 | break-solids | `film-physics` ported. Its second step also waits for the first |
| 5 | waterfall | One picture of the upstream fall; then `river` from the water survey |
| 6 | three-r187 | `bounce.ts` and `post.ts` moving to `WebGPURenderer`. What replaces a WebGL-only part, such as `GTAONode.js` for `n8ao`, has to come together with that move, not after it |

**Changed in review round 2:** forest-light and break-solids changed places. Bonded walls need a way of breaking that we do not have at all, so they cost more than we first wrote. Forest light repairs faults that show in every shot of a distant forest today.

### 1. path-trace: path-traced reference stills, inside Chrome

- **Gain:** a true picture of our own scene to judge the fast renderer against. Glass, focused light, soft contact shadows and colour bouncing between objects come out right without tuning.
- **Stills only.** Final film frames stay closed until the check with two lamps under "Must pass" succeeds.
- **Evidence:** `$S\sheets\pt.jpg` shows plain drawing, 64 samples and 512 samples. The glass ball and the shadows under the feet are clearly better. The plain picture had none of our post effects, so this does not show how much better it is than a finished film frame. At 64 samples the light under the glass is still grainy.
- **Source:** `gkjohnson/three-gpu-pathtracer` 0.0.31, commit `398074a75a0c3ea91d87579c518eb99082c49d4b`, 2026-12-09, `src/webgpu/`. Found on the way; better for us than both path tracers in the surveyed repositories. Gelatin's (`src/gpu/pathtrace.mjs`) has no glass and no lamps.
- **Goes to:** a new `packages/film-stage/src/path-trace.ts` and a still command in live-studio.
- **New dependency:** 749 KB unpacked. It asks for three.js 0.187.0 and `three-mesh-bvh` 0.10.1 or newer, which we pin. Optional noise removal: `oidn-webgpu` 0.7.1, 2.3 MB unpacked. Not tested. Do not use it for reference pictures: it guesses.
- **Licence:** code MIT. We take no assets from it. `oidn-webgpu` is MIT too, but the network weights it needs are **Apache-2.0** and **not in the npm package**. They are Intel's, in `weights/` of `pissang/oidn-webgpu` and in `RenderKit/oidn-weights`, 0.6 to 7.7 MB a file. If we ever use one, store it with its licence text.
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

- **Useful inputs** (from the same `API.md`, not tried):

  | Input | Use |
  | --- | --- |
  | `Material.matte` | Leaves an object out as a hole, to put the traced picture together with another |
  | `SpotLight.radius`, `RectAreaLight.isCircular` | The size of a lamp, for true soft shadows. Without a size, a spotlight's shadow is hard, so give the reference the size our lamp is meant to have |
  | `scatterStrength`, `multiscatterColor`, `scatterAnisotropy` on a physical material | Light scattered inside a see-through material. This is what a reference for skin or wax needs; without it they look like paint |
  | `FogVolumeNodeMaterial` | Fog in a box. `maxFogBounces` starts at 0, one scatter only |

- **Limits a real scene will meet:** every different node graph is built into the kernels, so a set with many materials takes longer to start. 3D, cube and array textures use up the kernels' few texture places. Our timings had one simple scene, so neither shows in them.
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
  | `bakeVatActor`, `createVatCrowd` in `real-actor/src/crowd.ts` | Stores moving points of a person in a texture and plays them on the graphics card | **reuse the playing side** if it fits; it already solves reading a point track by time. It uses one texture column for each point, so expect a limit near 8,192 points |
  | `createDrapedTablecloth` in `film-props/src/cloth.ts` | Shapes folds with a formula; touches nothing | **replace** where the simulated one looks better |
  | `createWovenDrape`, same file | Formula folds, with weave, hem and three looks: linen, silk, wool | **extend**: keep its looks, swap the shape. The new fabric table adds the way cloth moves, not a second set of looks |
  | `createQuilt`, same file | A bed cover whose folds follow a grip and a body by formula | **extend**: keep its look and stitching, take the shape from the bake. The sheet, quilt and comforter rows of the fabric table fit it |
  | `createClothTable` in `outdoor-kit.ts`, a second name for `createPleatedTableclothMeshes` in `cloth.ts` | A pleated tablecloth by formula | **keep apart** for tables that nobody touches. Drop the second name in the port |
  | `createFlagCloth`, `createCurtains`, `createMastFlag`, `createWallFlag`, `createVerticalBanner` in `cloth.ts` | Formula flags and curtains | **keep apart** for things that touch nothing |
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
  - **In Rapier: bake the layers one after another.** First the inner layer alone. Then the outer one, with the inner layer as a moving shape that nothing can push: its stored points are played back through `setParticleKinematicTarget`. That is ThreadFit's order, and it costs one bake for each layer. The check and correction step is our own code. Untested.
  - **Do not count on `SoftBodyDesc.setDominanceGroup`.** The setting reaches only the stand-in body that meets rigid things (`soft_body_set_proxies.rs:180`, read in `soft_contact_assembly_body_contacts.rs:231`). The two files for cloth against cloth, `soft_contact_assembly_vertex_contacts.rs` and `soft_contact_assembly_edge_contacts.rs`, never ask for it and take the weight of the points from both sides. So between two cloths it probably does nothing (read, not run).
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

### 3. forest-light: forests lit like real forests

- **Gain:** dark gaps between trees, dark inner leaves, and light only where the sun really reaches.
- **Evidence:** Bacuch-1565 ran here without errors at 17.7 ms a frame, 1600×900. Its woods look close to real: `$S\sheets\bacuch.jpg`.
- **Three faults in our code now,** in `buildImpostorForest`, `packages/film-stage/src/forest.ts`:

  | Fault | Repair |
  | --- | --- |
  | Line 422 adds light shining through leaves without asking whether the tree is in shadow. The grass in `nature.ts:6420` does ask | Small: hold it down by the shadow, once the tree receives one. For the sun on the crown itself see "Own crown and shadow" below: there it must not be a product |
  | Line 474 sets `receiveShadow = false`, so a distant tree never lies in any shadow | The switch alone helps only where something already throws a shadow into the shadow maps, which reach 120 m by default |
  | Line 473 sets `castShadow = false`, so distant trees **never shade each other** | A shadow caster for tree pictures, with its own depth material |

- **We have such a caster, but only for the other kind of tree picture.** `buildOctahedralImpostorForest` in `impostor-octahedral.ts` has a `customDepthMaterial` that turns the tree picture to the lamp and cuts out its leaves (lines 709 to 740 and 928). It reads an **octahedral** atlas: pictures from all directions, with depth. `buildImpostorForest` uses a **turntable** atlas: by default eight pictures around at three heights, colour and normal only. So the caster cannot be moved across; one of these two has to be built:

  | | A. Write a caster for the turntable atlas | B. Move forests to the octahedral pictures |
  | --- | --- | --- |
  | To write | A new vertex and depth shader that picks the turntable picture from the sun's side | One mesh for each kind of tree in each 260 m piece of land; the fade by distance for each tree, in the picture and in its shadow; tests moved over |
  | Lost | Nothing of today | Several kinds in one mesh, 260 m pieces, fade by distance, light in the crown and through leaves. Today it has one kind, one mesh and one fade for the whole forest |
  | Already there | Nothing | Shadow for sun and lamps, depth in the picture, wind in the shadow |
  | Weak point | No depth is stored, so each tree throws the shadow of a flat board through its own middle, and half of the crown lies behind that board. Storing depth means changing the bake too. The highest picture is taken at 58°, so a higher sun gets the wrong outline | More draw calls: kinds times pieces instead of pieces. One atlas for each kind |
  | At the end | Two kinds of tree pictures stay in the repository | One kind stays |

  **Recommended: B.** The largest loss, the light in the crown, is no loss: this category replaces that light anyway. The other three are loops and one fade. A also has to change the bake before its shadows are any good, and the flat board is what makes the double darkening below worst. Bacuch stores depth for the same purpose (`FS_CARD_SUN` in `src/scene/25b-trees.js`). refs-nature-vfx owns the tree models and says "keep" for both kinds, so this is a joint decision; nothing here starts before it. All of this was read in the code, not drawn. Films were not searched for uses of either kind.
- **Then add,** in this order, from Bacuch-1565 commit `03ddbff79ea4b946e4ae0f37df170e9a0f136f20`:
  1. **Light lost inside the crown:** `tr_body` in `src/core/07b-evaluate.js`. Each crown is an egg shape. Its **size, middle and colour** are measured from the leaves of the tree model (`src/scene/25b-trees.js:684`). Its **leaf density is not measured**: it is a rule set by hand, 7.0 for needle trees, otherwise from 2.6 for a tree of 1.5 m to 7.5 for one of 12 m. Start with that rule; counting the leaf area of our own models would be better and is our own idea. The **sun** fades with the length of its way through the egg. The **sky** does not: it depends only on how deep and how low a leaf sits in the crown. This function can be taken nearly as it is.
     - **Own crown and shadow: the smaller of the two, never the product.** Once trees throw shadows, a tree's own shadow falls on the crown that `tr_body` has already darkened. For crowns from 36 m on, fully from 50 m, Bacuch uses `tr_crownFar` (`07b-evaluate.js:169`, called in line 351, switched on in `05e-light-desk.js`): `t1 = min(sun, other)`, where `sun` is what the own crown lets through and `other` is the shadow at that spot. **The distant woods in our evidence picture are lit by this function**, not by `tr_leafLight`.
     - **`other` is not a yes-or-no shadow.** `tr_deep` (line 25) reads how many metres the spot lies behind the first thing in the sun's way, and lets the light fade over those metres. With our ordinary shadow, which answers only lit or dark, the smaller value would be "dark" for the whole far half of a tree standing alone. So the shadow map must be read as a depth. Should a lone tree still get darker, leave out what lies inside its own egg.
     - **The second light step.** `t2 = pow(sun, 0.35) * other`: light handed on from leaf to leaf. It fades more slowly than the sun and is dim green. It fills the depth of the crown, which is otherwise black.
  2. **Shade over kilometres:** `src/core/06a-crest.js`, one map of how high the shade of hills and trees stands.
  3. **Sun pools on the ground:** `src/core/05f-pools.js`. A pool is a hole in the leaves, so **the near trees must change too**: Bacuch also removes the leaves above a pool from the shadow pass (`sk_gapAt` in `06a-crest.js`, used in `FS_SUN` and `FS_CARD_SUN` in `25b-trees.js`). Our near trees throw their shadows through `customDepthMaterial` in `nature.ts:1189`, and that is where the same test goes.
  4. **Light through thin roofs of leaves:** two effects in `06a-crest.js`, both used in `src/core/07-lighting.js`. `sk_leaves` with `sk_canopy` gives a soft green light on the ground under thin crowns and next to none under thick ones. `sk_pinholes` draws the small round pictures of the sun that fall through holes too fine for any shadow map. **This category owns both.** They need one more layer in the map of step 2: how many leaves lie between a spot and the sun. The round spots are a formula of place and time, so a frame stands alone.
  5. `docs/plans/VEGETATION-LIGHT.md`: 13 common faults and target brightness numbers, as a check list for `skill-data/lighting`. Its fault 1 is the missing caster above.
- **Idea only:** `tr_leafLight`, the colour of a lit leaf near by, and `tr_crownFar`, the light of a distant crown. Both lean on many functions and settings of that one valley. From `tr_crownFar` take the two rules above; read the rest, write ours.
- **Not first:** `src/core/06f-crown-bricks.js`, blocks of stored light for each kind of tree. Upstream has it **switched off** (`src/core/05d-desk-prevod.js`), so the good pictures were made without it.
- **Goes to:** `forest.ts`, `shadows.ts`, `impostor-octahedral.ts` and the near-tree caster in `nature.ts`.
- **New dependency:** none. **New work:** the forest on the other tree pictures, a shadow map read as depth, and the shade map with its leaf layer. These are new passes, not switches.
- **Licence:** code MIT, Simon8425. `07-lighting.js` also credits `iso-rpg-engine`, MIT, SamG-Coder: keep both notices. Assets are mixed CC BY 4.0, CC0 and OFL; none taken.
- **Ours:** the crown light in `forest.ts` is a round normal and a baked facing mask, with no loss through the crown: **replace** its light. Its turntable pictures go too if the joint decision is B. `bakeCanopySkylightVertexColors` in `impostor-octahedral.ts` stores sky light in the corners of near trees: **keep apart**, it covers near trees and sky only. `applyLeafLighting` in `nature.ts`: **extend** with the same crown loss, so near and far trees match. `createCascadedSun` in `shadows.ts`: **extend** with the shade map beyond its last ring. The `forestCanopy` pattern in `gobo.ts` paints false sun spots with a lamp: **keep apart** for shots without real trees. Where real trees stand, `sk_pinholes` and `sk_canopy` do it; never both.
- **One frame alone:** yes. The crown light is a formula. The shade map depends only on the place of the sun, the land and the trees, so it is built again when the sun moves. Cost in our renderer not measured, neither for the caster nor for the map.
- **Compare:** the same forest from outside and inside, before and after, beside a photograph.
- **Needs from the port:** the forest and shadow code as shader nodes.
- **Doubts:** Bacuch is WebGL 2, so its shaders must be rewritten. Its light settings were tuned for one valley.
- **Must pass:**
  1. Two distant trees in line with the sun: the second is darker with the first than without it.
  2. A tree seen near and then as a picture keeps its brightness and its shadow at the change.
  3. **A tree standing alone does not get darker when its own caster is switched on.**
  4. The time for one frame with and without the caster and the map.

### 4. break-solids: solid things that break

- **Gain:** walls, vases, statues and furniture that break into solid pieces, with dust and sound at the right place and moment.
- **Evidence:** `$S\sheets\wall.jpg`: a ball punches a hole and rubble piles up. It looks right, with 120 loose pieces at 0.6 ms a step.
- **Source for cutting:** `dgreenheck/three-pinata`, npm 2.0.1, commit `f3a218ec75aa7b6afa4ab1835dfa92989a489223`, 2025-11-11, `lib/src/`. Also found on the way. It beat Gelatin's `voronoiFracture` (`src/geom/hull.mjs`) on the same shapes and cut points (measured):

  | Shape, pieces asked | three-pinata: pieces with holes, volume error | Gelatin: the same |
  | --- | --- | --- |
  | Wall, 150 | 0 of 150, 0.00% | 2 of 150, 0.07% |
  | Ring, 150 | 0 of 129, 0.00% | 21 of 129, 4.45% |
  | Hollow vase, 150 | 4 of 109, 0.07% | 12 of 107, 8.96% |
  | Hollow vase, 40 (a reviewer's run of the same script) | 3 of 38, 1.10% | not reported |

  The cutting code was read for round 2. Four things follow for `fracture.ts`:
  - **It gives no list of neighbours.** `DestructibleMesh.fracture` returns bare pieces. Which pieces touch, and over what area, we work out ourselves; bonds need it. The two sides of a cut are triangulated separately, so compare outlines, not triangles.
  - **The number of pieces is not the number asked for.** Cut points are thrown into the box around the shape, so some hit nothing, and a cell in several parts becomes several pieces.
  - **A failed cut is not reported as an error.** The code that fills a cut face can give up halfway. It writes the warning "Failed to find final triangle" and returns the piece all the same. That may be where the open pieces in the table come from.
  - **Smaller pieces near the hit are built in:** `impactPoint` and `impactRadius`. Leave `useApproximation` off: its own warning says that pieces may overlap. Every cell is cut from the whole shape by every other cut point, so the time grows with the square of the number.

  The test finds open edges. A piece that passes can still be wrong in other ways, so also check the volume. Gelatin is three to five times faster, which does not matter offline. **three-pinata picks a random seed unless it gets `seed` or `seedPoints`: always give one.**
- **Source for behaviour:** ideas from Physika v0.3.0, commit `fd5196690951ca2f7f37dbda4e9d7b92daf68116`:
  - **An unbroken object is one body.** Physika does not hold its pieces together with joints. It takes the bodies of all bonded pieces away and makes **one rigid body that carries all their shapes** ("weld their bodies into one rigid compound until failure", `docs/standalone.md`; `assemble`, `partition` and `build` in `engine/solvers/fracture/glue.cpp`). So a standing wall cannot sag, shake or wedge. A group that is bonded to the ground does not move at all.
  - **Loads are worked out on the bonds, beside the physics.** After each step, the forces of the contacts are handed to the pieces they touched. `equilibrium.h` then finds the force and the turning in every bond, so that every piece is in balance (`load` in `glue.cpp`).
  - **Bond strength grows with the shared area.** The rule is one line in `python/physika/scene.py`: strength × stress of the material × area. The shared area is worked out in `engine/solvers/fracture/cut.cpp`.
  - **Then the body is split.** Overloaded bonds go. The old body is removed, and every group that still holds together becomes a new body in the same place (`rebuild`). It gets the turning speed of the old one, and the speed the old one had at the new middle.
  - **What was fixed to the ground needs one more rule.** Such a body has no speed to hand on, and the ball has already bounced off it. `release` gives the freed pieces the push the ball lost, never more than the ball lost in momentum and energy.
  - **Rough break faces that still match, and smaller pieces near the hit:** `surface.cpp`, `cut.cpp`, `impact.h`.
  - **Each broken bond is an event** with place, time, speed and impulse (`rupture` in `glue.cpp`, `engine/solvers/dust/event.h`). It makes chips and dust only once the two sides really come apart; a bond can fail while others still hold the pieces together. The area is looked up from the bond.
  - **Chips** (`engine/solvers/debris/chips.cpp`): number, size and start speed come from the event and a seed. They fly step by step, bounce off the moving pieces and come to rest, but never push anything. No gas solver is involved.
  - **Dust:** `powder.h` only says **how much** dust: so many kg for each m² of new face and for each joule. Its movement is made by the gas solver (`engine/solvers/smoke/module.cpp`), which we do not take. `solids.cpp` is not dust: it holds the moving shapes that chips and smoke bump into.
- **In Rapier:** many colliders on one `RigidBody`, fixed if the group is bonded to the ground. After each step read the contacts of each collider (`World.contactPair`: place, push and friction). On a break: remove the body, make one body for each group with the same colliders in the same places, set `linvel` to v + ω × (new middle − old middle) and keep `angvel`. Read, not run.
- **Build it in two steps:**
  1. **One body, and bonds near the hit fail:** compound, split, handing on the motion, events. Our own shortcut: the strength is compared with the push on the piece that was hit and its neighbours. No balance over the whole object.
  2. **Balanced loads,** when a film needs a wall that falls because its foot was taken away. This is the costly part: upstream's `glue.cpp` and `equilibrium.h` have 1,929 lines, about 380 of them only to share the weight between the places an object rests on.
- **Goes to:** a new `packages/film-physics/src/fracture.ts`.
- **New dependency:** `@dgreenheck/three-pinata`, 339 KB.
- **Licence:** three-pinata MIT. Physika `engine/` and `python/` MIT or Apache-2.0, and only ideas are used. **Its `blender/` folder is GPL-3.0-or-later, and two sets of numbers live there**: `FRACTURE` (density and breaking stress) and `SURFACE` (roughness) in `blender/physika/schema.py`. Do not copy them, and do not use them to tune ours. The numbers for **chips** and **dust** may be used, with the notice: they also stand in `engine/core/effects.h` (`debris_profiles`) and `engine/solvers/dust/powder.h`, and both files say MIT or Apache-2.0. Our breaking stresses come from an independent source, such as a building code or a materials handbook, and `fracture.ts` names that source beside each number. Roughness is tuned by eye against photographs. No assets taken.
- **Ours:**

  | Our function | What it does | Verdict |
  | --- | --- | --- |
  | `bakeSim` in `film-physics/src/bake.ts` | One loop that steps the world and stores one track for each body named before the start. Nothing in our packages cuts a solid shape | **extend** with a new thing: a bonded group. During the bake its body is split and made again; it stores one track for each **piece**, through all splits. Not a second loop |
  | The joints that break in the same file (`breakAt`, `breakOnImpact`, `breakDistance`) | They hold two moving bodies together until a limit | **keep apart** for hinges, ropes and hanging things. **Do not build walls from them** |
  | `extractAudioCues` in `audio.ts` | Sound cues from hits | **extend** with break events |
  | `shatterMesh` in `film-stage/src/decals.ts` | Breaks flat panes | **keep apart** for glass, where its cracks look more like real glass |
  | `createImpactVfxBridge`, same file | Marks and sparks from hits | **extend**: it receives the events |
  | `createKickedDust` in `film-props/src/outdoor-kit.ts`; `createParticleEmitter` with preset `debris` in `film-stage/src/particles.ts` | Puffs of dust and loose bits, each from a start time and a seed | **reuse** for dust and small chips. Do not write a second emitter. They fly by formula and pass through rubble; if that shows, bake the paths of the larger chips in `fracture.ts` |

- **One frame alone:** yes. The whole break is baked: cutting, loads, every split and the way of every piece. A frame reads the stored places and calculates no load. Chips and dust start from an event's time, place and seed. Drawing cost not measured.
- **Compare:** the same wall hit with loose pieces, with bonds, and with rough faces and dust.
- **Needs from the port:** `film-physics`.
- **Replaces:** nothing.
- **Doubts:** we have not tried this method in Rapier. **Our own bond test is no evidence for or against it, because it tested a different mechanism:** 160 separate bodies held together by 687 fixed joints (`$S\rapier\bonds.mjs`), with the load simply halved from piece to piece. That wall came out soft and wedged: 328 bonds broke, the ball bounced off and a few chips fell (`$S\sheets\bonds.jpg`). For hollow shapes there is a second doubt: Rapier gets the rounded-out hull of each piece, hulls of curved pieces overlap, and after a split they push each other away.
- **Must pass:**
  1. Every piece: no open edge, and the volumes add up to the whole within 0.1%. Pieces that fail are cut again with another seed.
  2. **An unbroken group is one body:** one `RigidBody` in the world and no joints. Standing for ten seconds, no piece moves against another.
  3. **The split keeps momentum.** For a flying object, momentum and turning momentum are the same before and after within 0.1%. For one fixed to the ground, the freed pieces get no more than the ball lost, in momentum and in energy.
  4. **The whole break is baked:** frames drawn in shuffled order, also the ones around a split, equal those drawn in order. Two bakes give the same hash.
  5. The area of every bond, measured from both sides, agrees within 1%.
  6. For step 2: a wall stands under its own weight, and falls when its foot is taken away.
  7. Every material number in `fracture.ts` names its source, and none comes from `blender/`.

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
| Solid things that break, bonds, chips | **this survey, 4** | refs-nature-vfx supplies stones and rocks that are already separate parts |
| Smoke, dust clouds, fire, liquids | refs-tools `baku-sims`; refs-nature-vfx for small fire and what surrounds a blast | Category 4 only sends events. It brings **no gas or liquid solver** |
| Tree shapes, moss, grain, rocks | refs-nature-vfx | Category 3 only lights them. Both must agree on where a tree stores its crown (egg size, middle, leaf density), and on which kind of tree picture stays. We recommend the octahedral one |
| Light inside a forest, shade over kilometres, green light and round sun spots under leaves | **this survey, 3** | refs-nature-vfx names this category as the owner |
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

- Bake loops, splitting and piece cutting: plain number work with exact, testable results. Rapier would stay WebAssembly.
- Building the search structure for path tracing, if category 1 is used on many frames.
- The shade map of category 3, and measuring each crown from its leaves: one-off number work on land and triangles.
- The balance of loads in category 4, if we build its second step.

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
- **Evidence:** the numbers and pictures above. `fill_upstream.py` checked 150 upstream paths at their commits: none missing. `coverage.py` checked 353 folders: none without a verdict. Both are in `$S`. The graphics lock was held for every timed render.
- **What does not work or was not done:** no category was compared with a finished film frame. The waterfall was only read. ThreeRT, Physika, Baku and the ThreadFit runtime were not run. Everything not yet shown is listed under "Must pass" in its category. Browser and graphics work stopped when the owner needed the computer.
- **Review round 1:** seven required findings from two reviewers, all taken. The main changes: path tracing is for stills only, ripping is out of version one, distant trees need a shadow caster, Baku keeps lightmaps, and Physika's material numbers are GPL.
- **Review round 2:** two required findings, both taken after checking the source. Breaking follows Physika's real method, one body that is split, and not joints. The light of distant crowns follows `tr_crownFar`: the smaller of crown loss and shadow, plus a second light step. Forest-light and break-solids changed places. All smaller findings were taken as well.
- **Read for round 2, not opened by any reviewer:** three-pinata's cutting code, the licence of the `oidn-webgpu` weights, and Physika's dust and chips. Corrected: the weights are Apache-2.0 and not in the package; `solids.cpp` is not dust; a bond event does not carry its area; three-pinata gives no neighbours. Confirmed: chips need no gas solver.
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
