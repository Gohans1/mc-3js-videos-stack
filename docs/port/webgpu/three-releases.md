# What each three.js release brings

One section per release. Judged by reading the source in `node_modules/three` and the official example, not by drawing: a row marked "later" still has to prove itself in pictures. "Used" means that code on this branch draws with it.

Two rules decide most rows:

- **`draw(t)` depends on `t` only** (ADR 0002). An effect that mixes in the picture before it (`traa`, `taau`, `temporalReproject`, `temporalDenoise`, `reprojectedBeauty`) is not for films as it stands. It can only run if every frame builds its own history from the same `t`, which costs one full draw per step.
- **Today's look stays** until a blind comparison prefers another one (`CHARTER.md`, "Light comes first").

## r188 (0.188.0, 21 December 2026)

### Light

| New | Verdict | Why |
| --- | --- | --- |
| Ambient and hemisphere light reflect on physical materials, with a proper soft horizon on rough ones (#35580, #35612) | used, automatic | Metal under a fill light is no longer black. `light-truth` decides how much of it stays: `docs/port/webgpu-guide.md` lists the places it reaches |
| Occlusion with light bounces (#35586), and by angle for clearcoat (#35575) | used, automatic | Closer to real corners on pale surfaces. Weaker than today, so `light-truth` compares it |
| Light scattered many times follows the reflection (#35570) | used, automatic | Rough metal under an HDRI. Compared in `light-truth` |
| `LightProbeGrid` with its own `intensity` | later in film-stage lights | It is the WebGPU form of the grid `bounce.ts` bakes today. Its texture is half float now, see "What breaks" |
| `LightProbeGridVoxelBaker`: bounce light from a voxel copy of the scene, all on the graphics card | later in film-stage lights, beside `LightProbeGrid.bake()` | Fast bakes for sun and sky. It takes one directional light, no lamps, no hemisphere light, and a wall thinner than a voxel closes window bars and leaves. Rooms with lamps keep `bake()` |
| `LightMapper` with `RayTracedRadiosity`, `unwrapUVs`, `SeamStitchGenerator`, `GutterFillGenerator` | later in three-parts | Real bounce light and soft sky shadow baked into still sets, no Blender needed. Ignores texture maps and instanced meshes, needs `uv1`. The strongest candidate for rooms |
| `builtinIndirectDiffuseContext` and `builtinIndirectSpecularContext` (they replace `builtinGIContext`) | later in light-truth | The public way to give a material screen-space bounce light or reflections before its own shading |
| `builtinAOContext` with `GTAONode` | later in light-truth | Darkens only indirect light, as in reality; our `ao.ts` darkens everything, as `n8ao` does. A different look, and it needs a depth pass before the scene |
| `SSGINode` | later in light-truth, without its history | The class lists settings for use without it: 3 to 4 slices of 8 to 12 steps. The official example feeds the last frame back in, which breaks `draw(t)` |
| `SunLight`, `IESSpotLight`, `ProjectorLight` | later in film-stage lights | Not new; the last two replace GLSL in `lights.ts` and `gobo.ts` |
| Clustered lights | not for us yet | Pays off from dozens of lamps. Look again for city nights |

### Shadow

| New | Verdict | Why |
| --- | --- | --- |
| Transparent double-sided things are drawn once into the shadow map (#35444); only materials that use alpha take part with it (#35664) | used, automatic | Fewer draws, and a colour map with stray alpha no longer thins a shadow |
| Shadow maps carry no colour picture unless `shadowMap.transmitted` is on (#35912) | used, automatic | 16 MB less for each 2048 map. `shadow.map.texture` may be missing: read `shadow.map.depthTexture`, as `godrays.ts` does |
| A nested draw of the same scene shares the shadow maps (#35559) | used, automatic | Mirrors inside a draw. `withSharedShadows` stays: our hooks draw before the scene, not inside it |
| `light.shadow.filterNode` is an official property and can change live (#35808) | later in film-stage shadows | The clean way to bring back `enablePCSS` and `installStablePCF`, which rewrite shader text in WebGL |
| `light.shadow.shadowNode`, `CSMShadowNode` with its fade corrected (#35889), `TileShadowNode` | later in film-stage shadows | Replaces `CSM.js` and the hand-written cascades |
| `context.shadowFilter`: one shadow sample a step in fog (#36027) | later in film-stage volumetrics | Soft edges come from the many steps. Our `godrays.ts` already takes one sample a step |
| `SSSNode`, shadows in screen space | not for us yet | `contactShadow` does this job and must look as today. Its smooth result needs the frame before |
| Point shadow leak closed (#35760) | used, automatic | Long renders that rebuild lamps |

### Reflections

| New | Verdict | Why |
| --- | --- | --- |
| `SSRNode` gives light and coverage, shaded by the material itself (#35766, #35767) | later in light-truth, mirror mode only | Wet streets and polished floors, with the right strength for each material. Both official examples trace the frame before (`reprojectedBeauty`); we would draw the scene twice in one frame. The `stochastic` mode is noise without a history |
| `ReflectorNode` | later in film-stage surfaces | Exact mirrors for flat water, floors and glass; the port of `Reflector.js` |
| `Refractor`, `Water2`, `SSRPass` removed | nothing to do | Nothing here imports them |
| Better `backgroundBlurriness` (#36041) | used, automatic | Smooth blurred HDRI backdrops, no blocks. Blood Studio sets it |

### Volumes

| New | Verdict | Why |
| --- | --- | --- |
| `VolumeNodeMaterial`: physical absorption (#36019), forward scattering (#36023), rays that start at the volume and stop when it is opaque (#36015, #36025), steps by length (#36066), end at `depthNode` (#36014), glow without lights (#36021) | later in film-stage volumetrics and fire | Smoke, clouds and beams lit by every lamp with real shadow. The start offset must come from the pixel only, never from the frame |
| `GodraysNode`: distance corrected for the sun (#35308) | used before the release | `godrays.ts` already measures the sun's depth as a straight line, so nothing changes |
| `webgpu_loader_vdb` example | later in film-stage volumetrics | Fire colour from temperature, to compare with `vdb.ts` |
| `SkyMesh`: better clouds and sun, `sky()` by direction (#35438, #35638) | later in sky-air and sky-clouds | A baseline to beat, not the goal: still the Preetham model |

### Instancing and distance

| New | Verdict | Why |
| --- | --- | --- |
| `LOD.transition` with `lodDither` (#35956) | later in tree-distance | The soft change between near and far trees that our octahedral pictures lack, in the shadow too. The mask has a fixed pattern, so the same `t` gives the same picture |
| `ImpostorAtlas` and `Impostor` (#35803) | not for us | Views around one axis with a tilt. Our octahedral kind covers views from above, which drone shots need. Read its edge filling and mask blend for ours |
| `MeshletDrawingPipeline`, `VisibilityBufferDrawingPipeline` | later in tree-distance, as a trial | Forests and cities with millions of triangles. Large, new and marked experimental; material hooks have not been tried in them |
| Instanced mesh with instanced geometry counts right (#35341); tangents of instanced and batched meshes (#35653) | used, automatic | Grass and scattered props |
| Motion of morphs (#35816), of skins (#35888) and per camera (#35775) | later in film-stage velocity | Only matters if motion blur moves from many samples to motion vectors |

### Speed and building

| New | Verdict | Why |
| --- | --- | --- |
| `compileAsync` rewritten, and it no longer starts a new frame (#35359, #35907) | used in `warm-up.ts` | Everything is compiled before the first frame |
| `frameAutoUpdate` and `updateFrame()` (#35778) | used in `renderer.ts` | `beginFrame(t)` sets the clock of all nodes with it |
| `GPUTimer` (#35412) | used in the speed run | The card's own time for a frame, against WebGL's timer. Other programs disturb it less than a stopwatch |
| Bones go up once per frame (#35965) | used, automatic | Call `beginFrame` before each motion-blur sample, or the pose of the sample before is drawn |
| Fewer pipeline lookups and uniform updates (#35944, #35440), dead code removed from shaders (#35640) | used, automatic | Less work on the main thread |
| `renderer.dithering` (#35712) | not for us | The post chain adds its own noise after grading, where today's look has it |
| New `DenoiseNode` | later in three-parts | Cleans baked light maps once. Its screen form with history is not for films |
| `traa`, `taau` | not for us | They need the frames before |

### Files and pictures

| New | Verdict | Why |
| --- | --- | --- |
| `LUT3dlLoader` takes uneven grids (#35644) and divides by the highest value instead of one more | used in `lut.ts` | Real `.3dl` files, whose grids are often uneven, load now. A 12-bit table comes out 0.02 % brighter |

## What breaks from r187 to r188

Searched in all packages, templates and scripts on 2026-12-26. Every import from `three/addons` still exists. No file uses `LightProbe`, `builtinGIContext`, `SSRNode`, the removed WebGL passes, `Refractor`, `Water2`, `ProgressiveLightMap`, the `DEFAULT_MATRIX` flags or `trackTimestamp`. Every text that our WebGL hooks look for in three's shaders is still there, except `iblIrradiance`.

| Category | File | What happens |
| --- | --- | --- |
| film-stage lights | `bounce.ts`, `applyIblDiffuseScale` and `createPolishedProbe` | Write to `iblIrradiance`: the shader no longer compiles. The guide has the replacement |
| film-stage lights | `bounce.ts`, `writeAtlas` | Copies a 32-bit float table into the probe grid, which is half float in r188. Convert it first, and check bakes that are already stored |
| film-stage lights | `test/s1-r2-regressions.test.ts` | Expects `iblIrradiance *=` in the shader |
| film-stage shadows | `shadows.ts` with `CSM.js` | The fade margin now uses the nearer of `camera.far` and `maxFar`, before the farther: cascades with `fade` cover another area, so edges get sharper or softer |
| film-worlds | `grand-buffet/world.ts:66` | **Fails without a message.** The text to replace is gone, so polished steel takes the whole room light instead of 0.3 of it |
| film-props | `sets/living-room-home.ts`, and `aoMap` in `materials.ts` | The hemisphere light now also reflects; corners are weaker |
| film-worlds | `savanna-highway/parts.ts`; `aoMap` in `grand-buffet` and `office-tower` | The same |
| real-actor | `portraits.ts`; `aoMap` copied in `garment.ts` | Skin and cloth lit by the hemisphere light get brighter at the edges |
| camera-lab, clip-catalog | `engine/lighting.ts`, `mocap.ts`, `catalog_sheet.ts` | Previews get a little brighter |
| live-studio, blood-studio | `render/asset-preview.ts`, `PropModelPreview.tsx`, `tools/pictures/stage/preset.ts` | The same; stored thumbnails change |
| templates/real-film | `lab/clips.ts` | The same |

`postprocessing` and `three-good-godrays` do not allow r188. Only `eyelids.ts` (film-stage surfaces) and tests still import `postprocessing`; nothing imports the other.
