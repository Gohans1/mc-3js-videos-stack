# WebGPU porting guide

For anyone porting a WebGL file in this repo to three.js r188 on WebGPU. Every rule here comes from code that runs in this repo; the file that proves it is named beside it.

## Draw a frame

```ts
import * as THREE from "three/webgpu"; // never "three" for a renderer or a node material
import { createFilmRenderer } from "film-stage/renderer";

const renderer = await createFilmRenderer(canvas, 1080, 1920); // throws WebGpuError, never falls back
function draw(t: number) {
  renderer.beginFrame(t);                       // TSL `time` = t, once-a-frame nodes may run again
  renderer.setRenderTarget(linear);
  renderer.render(scene, camera);               // linear HDR
  renderer.setRenderTarget(null);
  renderer.picture.pass(developQuad);           // full-frame quad writes the finished picture
  renderer.picture.over(titles, titlesCamera);  // blends in display space, like the old canvas
  renderer.picture.present();                   // copy to the canvas, once, last
}
const rgba = await renderer.picture.read();     // top row first; throws the GPU errors so far
await renderer.settled();                       // the same check without reading
```

Working page: `packages/film-stage/test/gpu/renderer-page.ts`.

- Call `beginFrame` before **every** full draw, including each motion-blur sample. Since r188 three also uploads the bones of a skeleton once per frame, so a person would keep the pose of the previous sample. `BloomNode`, `PassNode` and other nodes that update once per frame otherwise keep the picture of the previous sample.
- `picture.node` always samples the newest version. A pass may read it while writing the next one, so `copyFramebufferToTexture` is not needed.
- A transition draws each shot with `renderer.drawInto(otherPicture, () => draw(t))`.
- Do not read the canvas with `gl.readPixels` thinking: there is no `preserveDrawingBuffer`. `picture.read()` works at any time.
- `read()` copies the picture before it returns its promise, so you may draw the next frame without awaiting it. The read-back buffers are used again; there are as many as you had reads in flight.
- Awaiting every `read()` before the next draw leaves the GPU idle while the CPU waits, and costs about 11 ms a frame at 1920×1080. A render pipeline must keep 2 to 4 frames in flight: draw, keep the promise in a queue, and await the oldest one when the queue is full. Hand the bytes to the encoder in that order, and await the whole queue at the end.
- `createFilmRenderer` warns in the console when the adapter is a software one. Treat that warning as an error in a render job.

## Which Chrome gives a WebGPU adapter

Measured on the RTX 3060 (driver 610.88), Windows 11.

| Browser and flags | Result |
| --- | --- |
| Installed Chrome 158, `--headless` | Hardware adapter |
| Installed Chrome 158, `--headless --enable-unsafe-webgpu --use-webgpu-adapter=swiftshader` | Software adapter. Same frame every run, no GPU lock needed: used by `packages/film-stage/test/gpu.ts` |
| Installed Chrome 158, `--headless --use-angle=swiftshader --enable-unsafe-swiftshader` | No adapter |
| Any of the above plus `--disable-gpu` | Adapter appears, then the GPU process dies: `A valid external Instance reference no longer exists` |
| Vault `chrome-headless-shell` (reports 157.0.8103.38), `--headless` | No adapter |
| Vault shell, `--headless --enable-gpu` | Adapter, but `requestDevice` fails: `DynamicLib.Open: dxcompiler.dll Windows Error: 87` |
| Vault shell, `--headless --enable-gpu --disable-dawn-features=use_dxc` | Hardware adapter through FXC; the first probe took 1162 ms |
| Vault shell with `dxcompiler.dll` from a full Chrome beside the exe, `--headless --enable-gpu` | Hardware adapter, as fast as full Chrome (6-10 ms probe) |

`Bun.WebView` always passes `--disable-gpu`. Start Chrome yourself with `--remote-debugging-port=0`, read `DevToolsActivePort`, and connect with `backend: { type: "chrome", url }`, as `packages/film-stage/test/gpu.ts` does.

Limits of the hardware adapter that three.js code can hit: 48 sampled textures and 16 samplers per stage, **8 vertex buffers**, 30 vertex attributes, 28 varyings, 64 KB per uniform buffer, 16 storage buffers per stage.

Two side effects of those flags: `--use-angle=swiftshader` turns the WebGPU adapter off, so one browser cannot draw an old WebGL page and a new WebGPU page in software. To compare old with new in one page, run it on the hardware adapter under the GPU lock.

## Replace `onBeforeCompile`: material hooks

`film-stage/material-hooks` keeps its job and its names (`addMaterialHook`, `removeMaterialHook`, `hasMaterialHook`, `getMaterialHookUniforms`). A hook no longer edits shader text: `nodes` returns functions, one per stage of the material, and each gets a value and returns the next.

```ts
import { mix, positionWorld, vec4 } from "three/tsl";
import { addMaterialHook } from "film-stage/material-hooks";

const wet = { value: 0 };
addMaterialHook(material, {
  id: "wet-foot",                 // the same id twice is one hook
  key: "wet-foot",                // names the shader: change it when the nodes differ, not when a number does
  priority: 10,                   // low runs first; equal ones run in the order they were added
  uniforms: { uWet: wet },        // a number, vector, colour, matrix, array or texture
  nodes(u, { depthOnly, object }) {
    const low = positionWorld.y.smoothstep(0, 0.3).oneMinus().mul(u.uWet);
    return {
      color: (c) => vec4(c.rgb.mul(low.mul(-0.6).add(1)), c.a),
      roughness: (r) => mix(r, 0.08, low),
    };
  },
});
wet.value = 0.7;                  // live, no recompile
```

Uniforms belong to their hook. Two hooks may both name one `uAmount` and each keeps its own value. To share a uniform, pass the same object to both. `handle.uniforms` and `getMaterialHookUniforms(material, id)` give the uniforms of one hook. Without an id you get those of all hooks, and a name that is already taken by a different object appears as `id.name`. `material.clone()` copies the values and keeps the sharing.

| GLSL chunk or variable | Stage |
| --- | --- |
| `begin_vertex`, `transformed` | `position` (before skinning and instancing) or `positionPlaced` (after them) |
| `beginnormal_vertex`, `objectNormal` | `normalLocal` |
| `project_vertex`, `gl_Position` | `clip` |
| `vMapUv` and the other map UVs | `uv(uv, mapName)` |
| `texture2D(map, uv)` replaced by your own sampling | `sample(map, uv, mapName, next)` |
| `discard` | `mask` returning a bool; it cuts the shadow too |
| `map_fragment`, `color_fragment`, `diffuseColor` | `color` |
| `roughnessmap_fragment`, `metalnessmap_fragment` | `roughness`, `metalness` |
| `normal_fragment_maps` | `normal` (view space) |
| `emissivemap_fragment` | `emissive` |
| `aomap_fragment` | `ao` |
| `getIBLRadiance` direction | `environment` |
| `RE_Direct`, one light | `direct(light, next)`; `unshadowedLightColor(light, context)` gives the colour before the shadow |
| `RE_IndirectDiffuse`, `RE_IndirectSpecular` | `indirect(light, next)` |
| `reflectedLight` after all lights | `lights` |
| `opaque_fragment`, `gl_FragColor` | `output` |

Tests with one shot per stage: `packages/film-stage/test/material-hooks-gpu.test.ts`. Real effects written this way: `packages/film-stage/src/shaders.ts`.

- Vertex, `mask` and alpha changes reach the shadow by themselves. Delete `customDepthMaterial` and `customDistanceMaterial`; WebGPU ignores them.
- Several GLSL hooks on one chunk used to run last-added first, because each inserted itself right after the chunk. Now they run in the order they were added. Set `priority` where the order shows.
- Materials with the same keys share one pipeline and keep their own uniform values. A `key` that contains a number compiles once per number.
- The hook can be asked for a depth-only pass (`depthOnly`): skip work there that only changes colour.
- `HookContext.instanceMatrix` takes a vertex buffer. WebGPU allows 8, so an instanced mesh with many attributes throws by name.

## Replace `ShaderMaterial`

Use a `NodeMaterial`. `positionNode` is the vertex shader, in local space; `fragmentNode` is `gl_FragColor`, with no lights or colour conversion added. Scene fog is added unless you set `fog = false`, which was the default of a `ShaderMaterial`.

```ts
import { positionLocal, texture, uniform, uv, vec3, vertexStage } from "three/tsl";
import * as THREE from "three/webgpu";
import { samplerOf, wgslLibrary } from "film-stage/wgsl-library";

const flag = wgslLibrary(`
fn paintFlag(map: texture_2d<f32>, mapSampler: sampler, at: vec2f, lift: f32, tint: vec3f) -> vec4f {
  let cloth = textureSample(map, mapSampler, at).rgb;
  return vec4f(cloth * tint * (0.5 + lift), 1.0);
}`);

const seconds = uniform(0);                              // uniforms: { uTime: { value: 0 } }
const tint = uniform(new THREE.Color(1, 1, 1));
const cloth = texture(map);
const lift = positionLocal.x.mul(3).add(seconds).sin();
const material = new THREE.NodeMaterial();
material.fog = false;
material.side = THREE.DoubleSide;                        // side, blending, depthWrite… as before
material.positionNode = positionLocal.add(vec3(0, lift.mul(0.2), 0));
material.fragmentNode = flag.paintFlag(
  cloth, samplerOf(cloth), uv(),
  vertexStage(lift.mul(0.5).add(0.5)),                   // a varying: worked out per vertex
  tint,
);
seconds.value = t;                                       // in draw(t); no recompile
```

Working code: `flag()` in `packages/film-stage/test/gpu/recipes-page.ts`.

| `ShaderMaterial` | `NodeMaterial` |
| --- | --- |
| `gl_Position` worked out by hand | `vertexNode`; the shadow pass does not see it |
| `projectionMatrix * modelViewMatrix * vec4(p, 1.0)` | leave it out: `positionNode` only gives `p` |
| `varying` | `vertexStage(node)` |
| `attribute float aSeed` | `attribute("aSeed", "float")` |
| `cameraPosition`, `modelMatrix`, `normalMatrix * normal` | `cameraPosition`, `modelWorldMatrix`, `normalView` |
| `gl_FragCoord.xy` | `screenCoordinate`, which counts from the top |
| `discard` | `discard;` in the WGSL body. Beside a `fragmentNode`, `maskNode` cuts only the shadow: set it to the same test |
| `lights: true`, `fog: true` | start from `MeshStandardNodeMaterial` or `MeshBasicNodeMaterial` and set `colorNode` |
| A full-screen `ShaderMaterial` | `new THREE.QuadMesh(material)` and `renderer.drawScene(quad, quad.camera, target)`, or `ScreenEffect` below |

If the old material is a normal one with a few extra lines, use a material hook instead.

## Replace `Points`

WebGPU draws every point of a `THREE.Points` as 1 pixel; `size` and `gl_PointSize` do nothing. Draw one `Sprite` many times:

```ts
import { instancedBufferAttribute, step, uv } from "three/tsl";

const each = (values: Float32Array, size: number, type: "vec3" | "float") =>
  instancedBufferAttribute(new THREE.InstancedBufferAttribute(values, size), type);
const material = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false });
material.positionNode = each(places, 3, "vec3");
material.scaleNode = each(sizes, 1, "float");             // width in world units
material.colorNode = each(colors, 3, "vec3");
material.opacityNode = step(uv().sub(0.5).length(), 0.5); // round; uv() replaces gl_PointCoord
const sparks = new THREE.Sprite(material);
sparks.count = sizes.length;
sparks.frustumCulled = false;                             // its bounds cover one sprite only
```

Working code: `sparks()` in `packages/film-stage/test/gpu/recipes-page.ts`.

- An old `PointsMaterial` of `size` S with `sizeAttenuation` is `S * Math.tan(fov / 2)` wide in world units, with `fov` in radians.
- For sizes in pixels use `PointsNodeMaterial` with `sizeNode` on the same `Sprite`. It measures against `renderer.getSize()`, so its share of the picture changes when you draw into a target of another size. World units do not.
- Particles that move by a formula put it in `positionNode` with a `seconds` uniform; ones that need a compute pass read their storage buffer with `spots.toAttribute()`.

## GLSL to WGSL

Use TSL nodes for short maths, and WGSL text for anything with a loop or more than a few lines. `wgslLibrary` turns WGSL text into typed functions that pull in what they call:

```ts
import { wgslLibrary } from "./wgsl-library";
import { hash } from "./shader-functions";

const dirt = wgslLibrary(`
fn dirtAt(p: vec3f, amount: f32) -> f32 {
  return smoothstep(1.0 - amount, 1.0, fsHash13(floor(p * 40.0)));
}`, hash);
// in a hook: dirt.dirtAt(positionWorld, u.uDirt)
```

`bun docs/port/glsl-to-wgsl.ts < old.glsl` rewrites most of a GLSL function. Read its result: the list below is what it cannot decide. `packages/film-stage/test/shaders-gpu.test.ts` checks every shared function against numbers recorded from WebGL; record yours the same way before you delete the GLSL.

| GLSL | WGSL |
| --- | --- |
| `mod(x, y)` | `fsMod` from `shader-functions`; WGSL `%` keeps the sign of `x` |
| `a ? b : c` | `select(c, b, a)`; both sides run, so it does not guard a division or a slow call |
| `v.xy = …` | not allowed: write each component or build a new vector |
| `clamp(v, 0.0, 1.0)` on a vector | `saturate(v)` or vector bounds |
| `dFdy(x)` | `-dpdy(x)`; TSL `dFdy` already has the sign |
| `texture2D` inside a branch or loop | `textureSampleLevel` or `textureSampleGrad`: implicit derivatives are only valid in uniform control flow |
| `isnan`, `isinf` | `isBad` in `screen-effect.ts` tests the exponent bits; compilers may drop a float comparison |
| names `from`, `target`, `filter`, `ref`, `sample`, `final` | reserved: rename |

TSL traps:

- Import `mix`, `select` and friends and call them as functions: the method `t.mix(a, b)` means `mix(a, b, t)`.
- The result of a `wgslFn` call is not cached. Add `.toVar()` when you use it twice.
- `select(on, change(color), color)` generates `color` in both branches. Chained, the shader doubles with every step: seven effects made 138,000 characters that took 2.5 s to compile, and longer chains killed the GPU process. Inside an `Fn`, make one `toVar()` and change it with `If(on, () => color.assign(change(color)))`, as `EffectStep` in `screen-effect.ts` does; the same shader is 14,400 characters.
- Code in an `Fn` runs when the shader is built, not when you call it. Create uniforms and anything you keep a reference to outside of it.
- `mix(bad, good, 1)` is still NaN, because NaN × 0 is NaN. Replace a bad pixel; never blend over it.
- `MeshBasicNodeMaterial` is not `instanceof MeshBasicMaterial`.

## Uniforms and textures

- `uniform(value)` replaces `{ value }`; change `.value` and the next draw has it.
- Two texture nodes that hold the same texture when a material is first built become one binding, for good. A slot you will fill later must be `uniformTexture()` (or `textureSlot()` in film-stage): it never merges.
- A texture whose `minFilter` and `magFilter` are both `NearestFilter`, or whose format cannot be filtered, is bound without a sampler. `DataTexture` is nearest by default. A WGSL function with a `sampler` parameter then fails with `unresolved value 'nodeUniform6_sampler'`. Pass `samplerOf(textureNode)` from `wgsl-library.ts`; `screenShader` does it for you.
- Parameter types are `texture_2d<f32>`, `texture_2d_array<f32>`, `texture_cube<f32>` or `texture_depth_2d`, each followed by `sampler`. A depth texture takes an integer level: `textureSampleLevel(t, s, uv, 0)`.
- Cube lookups need the x of the direction negated.
- `iridescenceThicknessRange` is now `iridescenceThicknessMinimum` and `iridescenceThicknessMaximum`.

## Render targets, Y and readback

- WebGPU has v = 0 at the **top** of a render target. A target that a mesh uses as its map must be written upside down: `bakeToStaticTexture` in `canvas.ts` and the bake in `contact.ts` do it. A quad that reads one target and writes another needs no flip.
- `uv()` on a `QuadMesh` and `screenUV` point down. `screenShader` hands you `uv` and `pixel` that point up, like the old effects.
- Reading back is asynchronous: `await renderer.readRenderTargetPixelsAsync(target, x, y, w, h)`. Rows come top first and without padding. Call it before the next draw into that target.
- Depth is 0 at the near plane and 1 at the far one, and clip space z runs 0 to 1. Drop every `* 2.0 - 1.0` on depth. Light shadow matrices already return 0 to 1.
- `MeshDepthMaterial` does not work as an override. Use a `MeshBasicNodeMaterial` that writes `depth`, with `NoBlending` when the target has one or two channels.
- The first `render` with a camera sets `camera.coordinateSystem` and calls `updateProjectionMatrix()`, which wipes edits made to `projectionMatrix` by hand (the oblique near plane of a mirror camera). Set `camera.coordinateSystem = renderer.coordinateSystem` when you create the camera, and derive the edit for depth 0 to 1. `setViewOffset` survives.
- Give `Frustum.setFromProjectionMatrix` the camera's `coordinateSystem` as its second argument; the default is WebGL's near plane.
- `scene.overrideMaterial` and shadow passes take `positionNode` from the mesh's own material, never `vertexNode`. Move vertices with the `position` or `positionPlaced` hook stage.
- Clipping planes are read only from a `THREE.ClippingGroup` above the mesh. `material.clippingPlanes` and `renderer.localClippingEnabled` do nothing.
- `PCFSoftShadowMap` is gone; `createFilmRenderer` uses `PCFShadowMap`. There is no `renderer.shadowMap.autoUpdate`: set it on each `light.shadow`.

## Colour and tone mapping

Scenes draw linear HDR into half-float targets. The post chain tone maps once, encodes sRGB once and writes the 8-bit `renderer.picture`. After that, everything (velocity, grade layers, fades, transitions, titles) reads and writes encoded sRGB, as before.

- `renderer.toneMapping` stays `NoToneMapping`. Do not put `renderOutput` or `toneMapping()` in a material.
- Render targets never get the renderer's output transform. `picture.over` adds the sRGB encoding for a normal material, but not for one with its own `fragmentNode`: write encoded colour there.

## What r188 changes in the light, in WebGL too

These come from three.js itself, so a WebGL r188 build shows them as well. The whole release is judged in `docs/port/webgpu/three-releases.md`. Compare against WebGL r187 and WebGL r188 before you call one a port fault. None has a switch in three, and film-stage has no setting for them yet: `light-truth` decides which ones go back to today's look.

| Change in r188 | What you see | Where film-stage meets it |
| --- | --- | --- |
| Ambient and hemisphere light are also reflected by `MeshStandardMaterial` and `MeshPhysicalMaterial`, clearcoat included | Metal, smooth surfaces and grazing angles get brighter; metal under a hemisphere light alone is no longer black. With an HDRI both are reflected, so the fill counts twice | `hemisphere` and `ambient` of `createLightingRig` in `lights.ts`, with every preset in `lights-meta.ts` whose `ambientIntensity` is above 0. The presets that set `environmentIntensity` have it at 0, so the double fill appears when a film adds an HDRI to one of the others. `grass.ts` lights its sprite bake with an `AmbientLight` |
| `aoMap` and `aoNode` let light bounce (`computeMultiBounceOcclusion`) | Corners on pale surfaces and metal are clearly less dark; dark surfaces hardly change. Occlusion now also dims reflections without an HDRI | The `ao` hook stage and hex tiling of `aoMap` in `assets.ts`. Not touched: screen-space `ao.ts`, contact shadow, and occlusion a hook multiplies itself in the `lights` stage (`shaders.ts`, and the GLSL in `forest.ts`, `nature.ts`) |
| HDRI diffuse goes into the one `irradiance`; `iblIrradiance` is gone. Light scattered many times follows the reflection, not the diffuse light | Rough metal and rough bright surfaces take a different tint and brightness under an HDRI | `applyIblDiffuseScale` and `createPolishedProbe` in `bounce.ts` write to `iblIrradiance`, so their GLSL does not compile in WebGL r188 |
| `LightProbe` lights nothing and warns once | The fill it gave is missing | film-stage never makes one; `bake-digest.ts` only knows its name |
| A `LightProbeGridWebGL` has an intensity, and an axis with one probe no longer shifts the lookup along the normal | Bounce light changes only in grids that are one probe thick | `bounce.ts`. `LightProbeGrid` is the WebGPU one |
| WebGL ambient occlusion and reflection passes, `Refractor` and `Water2` are gone | Imports fail | None used. `ao.ts` is the port of `n8ao` |

- The change in ambient occlusion is in the material. If the whole picture has weaker corners, look at `ao.ts` first: that one must match r187.
- To scale only the HDRI's share of `irradiance`, add `(scale - 1) * getIBLIrradiance(geometryNormal)` after `lights_fragment_maps` in WebGL r188. The `indirect` hook stage sees `irradiance` with all fill lights already in it, so multiplying there also dims the hemisphere light, probe grid and light map.

## Post effects

`createPostPipeline` and `setupLookdev` are now async; the rest of the call is the same. The order is ADR 0005: ambient occlusion, SMAA with NaN scrub and contact shadow, skin, fog, depth of field, god rays, then one fused pass for bloom, halation, flare, streak, finish, tone mapping, saturation, sharpening, and `afterToneMap`.

```ts
const post = await createPostPipeline(renderer, scene, camera, { profile: "photoreal", afterToneMap: [new Posterize()] });
function draw(t: number) {
  renderer.beginFrame(t);
  post.render(camera, { time: t });
  renderer.picture.present();
}
```

An effect is a class with one WGSL body:

```ts
import { ScreenEffect, screenShader, type ScreenPixel } from "film-stage/screen-effect";

const posterize = screenShader("posterize", `
  return vec4f(floor(color.rgb * uSteps + 0.5) / uSteps, color.a);
`);
export class Posterize extends ScreenEffect {
  declare steps: number;
  constructor(steps = 6) {
    super("posterize");
    this.knobs({ steps: [steps, 6, 2, 64, "whole"] }); // value, fallback, low, high → uSteps
  }
  color(pixel: ScreenPixel) {
    return posterize(pixel, this.inputs);
  }
}
```

- The body can use `color`, `uv`, `pixel`, `texel`, `aspect`, `source`, your inputs, and the functions of `screen` (`tap`, `depthAt`, `viewPosition`, `viewDistance`, `encodeSrgb`…). Scene depth is `pixel.view.depth`.
- An input of `screenShader` is a number, vector, colour, matrix or texture. Arrays and storage buffers cannot be passed: put a list in a small float `DataTexture` and read it with `textureLoad`.
- Effects are fused into one pass. One that reads its neighbours must say so with `super(name, true)`; it then gets the finished picture of the effects before it as `source`.
- Extra targets: `frame.take(w, h)` in `prepare`. They go back to the pool after the step, and an effect that rests frees its memory at the end of the frame. Do not keep a target between frames.
- Tone mapping, saturation, grade, dither and SMAA are ours. `postprocessing`, `n8ao` and `three-good-godrays` have no WebGPU version, and three's `GodraysNode` starts its march in the wrong place when the camera is inside the light's box.
- God rays differ from the old ones along the border of the picture, by 3 to 4 levels in the outer band. This is accepted. The old blur read outside the picture without a clamp and averaged in black, which drew a darker line there; ours stays inside.
- God rays use your settings from the first frame, and `DEFAULT_LIGHTS.godrays` holds the values that were really drawn (density 0.0078125, `maxDensity` 0.5, `edgeStrength` 2). The old library drew its own defaults until a setting changed, so constant settings never showed. To keep such a picture, set `density = 0.0078125 / weight`, `maxDensity = 0.5 / weight` and `edgeStrength = 2`; the four presets with god rays already do. Settings that change over time did show: keep them.
- `setDebugMode("false-color")` and `setFalseColor(true)` are now `post.debugMode = "false-color"`, and `"off"` ends it. `syncCamera(camera)` is gone: `post.render(camera)` hands that camera to every step.
- The matrix for the fog's `setShadowMap` or `solarMatrix` must give x and y from -1 to 1 and depth from 0 to 1, as every camera of a WebGPU renderer does. A matrix with depth from -1 to 1 puts the shadow in the wrong place.
- A blur into a smaller target steps by the size of the target, in both directions. Stepping by the source in one of them makes an oval glow.

GPU time of each step at 1920×1080 on the RTX 3060, measured with timestamp queries:

| Step | ms |
| --- | --- |
| Small room with 4× MSAA, resolved | 0.24 |
| Ambient occlusion, `High`, full size (gather 3.76, denoise 0.76, blend 0.08) | 4.60 |
| SMAA, NaN scrub and contact shadow | 0.53 |
| Bloom chain | 0.18 |
| Fog | 0.70 |
| Depth of field | 0.74 |
| God rays | 0.77 |
| Fused pass of the `photoreal` profile, then sharpening | 0.23 |

The steps of the `photoreal` frame add up to about 6.0 ms, but the GPU needs 7.9 to 10.9 ms from the first to the last: the rest is time between passes. Adding a pass therefore costs more than its own time, so fuse effects and draw many objects in one `render` call. Sending all commands of a frame in one submit gained little on the GPU (7.52 to 7.24 ms) and halved the CPU time (3.8 to 1.8 ms).

Look at ambient occlusion first when a film renders slowly: its 64 depth reads per pixel are the cost, so `halfRes` or `qualityMode: "Medium"` helps and rewriting the maths does not.

A whole frame against the WebGL version, same scenes, average over 60 frames sent without waiting:

| Scene | WebGL ms | WebGPU ms |
| --- | --- | --- |
| No effects | 0.87 | 0.86 |
| `photoreal` | 6.98 | 8.56 |
| Depth of field | 1.74 | 2.09 |
| God rays | 1.39 | 1.84 |
| Grade | 2.02 | 1.64 |
| Fog | 1.33 | 1.78 |
| Everything at once | 10.20 | 12.59 |

Compare timings only from runs on an idle computer: the same scene measured 11.7 ms and 7.5 ms on the same day because of other jobs.

Effects that keep a history (TRAA, SSGI with accumulation, `AfterImage`) break `draw(t)`: the same second would depend on the frame before. Use enough samples in one frame, or accumulate sub-frames of the same `t` as ADR 0012 does.

## Shadows once a frame

Shadow maps are drawn once per `beginFrame`. `post.render` also shares them with every pre-render hook (reflections, refractions) through `withSharedShadows`. A hook that moves a light must set `light.shadow.needsUpdate = true`.

## Instancing

`InstancedMesh`, `setMatrixAt` and `setColorAt` are unchanged. Own per-instance data is an `InstancedBufferAttribute` read with `attribute("name", "vec4")`, or a storage buffer for more than a few. Limits: 8 vertex buffers (the instance matrix takes one, the colour one) and 30 attributes. Pack values into one interleaved buffer when you pass that. Leave `DynamicDrawUsage` off and set `needsUpdate`: a dynamic attribute is uploaded again in every pass that draws it.

## Compute

```ts
const seconds = uniform(0);
const spots = instancedArray(count, "vec3");
const place = Fn(() => {
  const row = float(instanceIndex);
  spots.element(instanceIndex).assign(vec3(row.sub(2.5), seconds.mul(row), 0));
})().compute(count);

seconds.value = t;
renderer.compute(place);
const bytes = await renderer.getArrayBufferAsync(spots.value); // a vec3 takes 4 floats
```

Working code: `compute()` in `packages/film-stage/test/gpu/renderer-page.ts`. A compute pass must work out its result from `t` alone. A simulation that needs its previous step is baked ahead (ADR 0002) or run again from its start.

## Compile everything before the first frame

`warmUp(renderer, draw, plan, onProgress)` replaces `linkedTogether`, `linkEarly` and `shaderLinks`. In `plan` you name what the first frame draws; three.js compiles it in parallel with its public `compileAsync` and `compileComputeAsync`. Then `warmUp` calls `draw` exactly once, for real, so work that `draw` does only the first time (a baked texture, a compute pass that fills a buffer) is done.

```ts
const report = await warmUp(
  renderer,
  () => draw(0),
  async (ahead) => {
    await post.compile(ahead, camera); // the scene and every pass of the chain
    ahead.drawScene(mirror, mirrorCamera, mirrorTarget); // same arguments as renderer.drawScene
    renderer.picture.over(titles, titlesCamera, ahead);
    renderer.picture.present(ahead);
    ahead.compute(place);
  },
);
```

- Name the same scene, camera and render target that `draw` uses, because the target's format is part of a pipeline. Put what `draw` switches on (visible objects, active effects) in place before you call `warmUp`.
- What you leave out still draws right: it compiles synchronously inside `draw`. `report.ahead` and `report.late` count the shader programs of each kind. A program can serve several pipelines, so check a slow first frame with a clock too.
- three.js never compiles shadow maps ahead, so `late` holds the shadow shaders. It cannot compile a scene with `overrideMaterial` ahead either; `drawScene` throws for one.
- `post.compile` does not run the `addPreRender` hooks and leaves out `velocity` and layer adjustments.
- Call it again for every shot whose materials or lights differ, because both change the shader.

A broken shader in the plan makes `warmUp` throw before anything is drawn. Without `warmUp` the first frame of a scene with 40 kinds of material took 1160.6 ms on the RTX 3060. The time with this version is not measured yet.

## Errors

WebGPU reports a broken shader later and then draws nothing. The message names the material, the line and the word that failed. `beginFrame`, `picture.read()`, `warmUp` and `await renderer.settled()` throw every GPU error that arrived since the last one was thrown, as a `WebGpuError`. A render that reads its frames therefore cannot deliver a picture with a broken material in it. After a lost device every call throws. Each renderer reports only its own errors. Call `settled()` in a test that does not read.

`A valid external Instance reference no longer exists` means that the GPU process died. Look for a huge shader first.

## Test a port

- `packages/film-stage/test/gpu.ts` opens a page in software Chrome and closes it. No GPU lock is needed.
- `packages/film-stage/test/gpu/bed.ts` has the renderer, a lit room, cameras and `shoot`. `test/pixels.ts` reads boxes of the result.
- `packages/film-stage/test/still-renderer.ts` stands in for a renderer in tests that only read settings.
- Check with pixels: draw twice and expect the same bytes, switch the effect off and expect the plain picture back, and compare a box with the old number.
- Software pictures differ from hardware ones by a level here and there. Compare old with new on the same adapter.
