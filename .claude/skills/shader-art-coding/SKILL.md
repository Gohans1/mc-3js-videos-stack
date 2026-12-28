---
name: shader-art-coding
description: >-
  Create, debug, optimize, port and explain procedural WGSL fragment shaders for WebGPU and three.js
  (TSL, wgslFn). Use for .wgsl code, SDF raymarching, procedural textures, terrain, water, volumetric
  clouds, generative graphics, lighting and multipass feedback, and to bring in a Shadertoy or GLSL
  (.frag, .glsl) shader. Includes a tested shader library, porter, bundler, checker and offline preview.
  Excludes HLSL, Unity ShaderLab, CSS-only graphics and non-graphics compute tasks.
license: MIT
metadata:
  hermes:
    tags:
      - shader
      - wgsl
      - webgpu
      - shadertoy
      - procedural-art
      - raymarching
      - sdf
    category: development
---

# Shader Art Coding

Start from the intended image and the target host. For a repair, reproduce the failure with the original
camera and inputs. For an explanation, trace the relevant function and caller. Preserve the user's interface,
including existing uniforms and texture bindings, unless a port requires changing them.

## The tool

Every command below is `bun run shader`, written `shader` in these documents. It works from the repo root and from any film folder. Build it once, from the repo root:

```sh
.\mc.cmd blood build shader shader_geometry
bun run shader --help
```

It is written in Blood (`blood/`) and needs an installed Chrome.

| Command | Does |
|---|---|
| `search`, `examples`, `modules` | find library functions and the shaders that call them |
| `snippet <names>`, `snippet --tsl` | print functions with everything they use, as WGSL or as a three.js module |
| `port` | rewrite a GLSL or Shadertoy shader as WGSL |
| `check` | static rules, then a compile by Chrome's WebGPU. Without files: the whole skill |
| `bundle`, `bundle --host` | add the library code a shader uses, and uniforms and entry points for another host |
| `shoot` | draw scenes into PNG files: `--mode all`, `--time`, `--steps`, `--set NAME=VALUE`, `--bench 60` |
| `view` | build one HTML file with live scenes and controls |
| `sdf` | bake a closed mesh into a distance field |
| `studies list`, `search`, `show`, `source` | read the 547 MIT GLSL studies in `vault/glsl-studies`; `port` brings one here |
| `salt-marsh`, `bake-leaf` | solve one marsh of the `salt-marsh` scene; compare tables of light transport for a leaf |

`shoot` waits for its turn on the graphics card, as every render does; `check` does not draw and takes no lock.

## Workflow

1. **Choose a representation.** For a new visual, identify its subject, framing, material, lighting and motion.
   Match it with [the bundled examples](references/example-selection.md). For more, look in
   the GLSL studies (`shader studies search <words>`), check the source, licence and dependencies, and port
   what you take.
2. **Find the working code.** Run `shader search <words>` and `shader examples <exactName>`. Read the closest
   implementation and its actual debug branches. Call the library helpers by name.
3. **Render early.** Establish aspect ratio, silhouette and lighting first. Inspect a diagnostic for the
   changed feature, then check the final image at the target resolution. Compare multiple frames for motion,
   including resets and camera cuts for history effects.
4. **Measure changes.** For performance work, fix camera, time, resolution and quality. Warm up each version,
   compare median and p95 frame time, and check the same views for lost detail or shimmer. Identify the GPU,
   pass and timing method. Report any check you could not run.

## A shader, checked and drawn

```wgsl
// @render time=1.5
const DEBUG_MODE: i32 = 0;
// @knob GLOW 0 2 0.05 Glow
const GLOW: f32 = 0.8;

fn mainImage(fragCoord: vec2f) -> vec4f {
    let uv = (2.0 * fragCoord - frame.resolution) / frame.resolution.y;
    let d = sdStar(uv, 0.6, 5, 3.0);
    if (DEBUG_MODE == 1) { return vec4f(debugDistance(d), 1.0); }
    var col = mix(vec3f(0.02, 0.03, 0.06), srgbToLinear(vec3f(1.0, 0.75, 0.3)), fillAAPx(d, 2.0 / frame.resolution.y));
    col += GLOW * vec3f(0.9, 0.4, 0.1) * exp(-6.0 * max(d, 0.0)) * (0.8 + 0.2 * sin(frame.time));
    return vec4f(linearToSrgb(tonemapAgX(col)) + ditherTPDF(fragCoord, frame.index), 1.0);
}
```

```sh
shader check star.wgsl
shader shoot star.wgsl --size 1280x720 --mode all -o out
shader view star.wgsl -o star.html
```

Library functions need no import: `check`, `shoot`, `view` and `bundle` add what the shader calls. Then look at the
pictures. For a scene of several passes, add a folder to `multipass/` with a `scene.json`
([how](references/shadertoy-to-wgsl.md#several-passes)).

Comments the tools read: `// @render time=4.0` sets the first time, `// @mode 2 Normals` names a debug view,
`// @knob NAME min max step label` above a `const` makes a control, and `// @variant QUALITY=1` declares another
quality level.

## Conventions

- **Uniforms:** `frame.resolution`, `frame.time`, `frame.delta`, `frame.index`, `frame.mouse`, `frame.date`. Textures are
  `iChannel0` to `iChannel3`, each with a sampler `iChannel0Sampler`.
- **Coordinates:** `fragCoord` is in pixels with y up, and texture row 0 is the bottom.
  `let uv = (2.0 * fragCoord - frame.resolution) / frame.resolution.y;`, so one pixel is `2.0 / frame.resolution.y`.
- **Scene contract:** `fn map(p: vec3f) -> vec2f` returns `vec2f(distance, materialId)`. `raymarch`, `calcNormal`,
  `softShadow`, `calcAO` and `sdfThickness` all use it.
- **Debug:** `const DEBUG_MODE: i32 = 0;` with 0 final, 1 distance field, 2 normals, 3 ids, 4 steps, 5 masks,
  6 lighting terms.
- **Color pipeline:** light in linear and decode picked colors with `srgbToLinear`. Then exposure, then the
  tonemap (`tonemapAgX` by default, per AA sample), then the average, then `linearToSrgb` once, then
  `ditherTPDF`.
- **Distances:** respect the `@exact` / `@bound` / `@approx` tags. If a deformation pushes Lipschitz above 1,
  divide the distance or lower the `stepScale` of `raymarch`.

## WGSL rules that break shaders

- Sample with `textureSampleLevel(t, s, uv, 0.0)` in loops and branches. `textureSample`, `dpdx`, `dpdy` and `fwidth` need
  every pixel to arrive, or the shader does not compile.
- `rgba32float` cannot be filtered: load whole texels with `textureLoad`, or use `rgba16float`.
- Keep `smoothstep` edges increasing. Use `1.0 - smoothstep(lo, hi, x)` for a falling ramp.
- Hash whole-number cell ids with `hash12`, `hash22` or `hash33`. The checker rejects sine hashes.
- `%` keeps the sign of the left side. Use `floorMod` for repetition.
- `select(no, yes, condition)`: the false value comes first, and both sides run.
- Guard NaN sources: `atan2(0, 0)`, `pow` of negatives, `sqrt` of negatives, `normalize(vec3f(0))`.

More in [the modeling guide](references/sdf-library-guide.md#wgsl-pitfalls).

## A Shadertoy or GLSL shader

This skill writes no GLSL, but the web is full of it. Port it, then fix what `check` reports:

```sh
shader port image.glsl --licence "author, source link, licence" -o scene.wgsl && shader check scene.wgsl
```

Read [references/shadertoy-to-wgsl.md](references/shadertoy-to-wgsl.md) for licences, Common tabs, buffers, and what the
tool leaves to you.

## three.js and mc-films

Read `references/mc-films-threejs-bridge.md` before writing a material. In short: prefer a `film-stage` builder, take
library functions with `shader snippet <names> --tsl`, return scene-linear light without tone mapping, drive time from
the film's `t`, and stop when the backend is not WebGPU.

## Reference routing

Read only what the task needs:

| File | Read when |
|---|---|
| `references/subject-routing.md` | starting from a subject ("a jellyfish", "mountains"); maps formal names to subjects |
| `references/library-index.md` | choosing functions: every library function with signature, exactness and uses |
| `references/shadertoy-to-wgsl.md` | the source is GLSL, or the scene has several passes |
| `references/mc-films-threejs-bridge.md` | the shader goes into three.js or a film |
| `references/sdf-library-guide.md` | modeling: exactness tiers, blends, neighbor-checked repetition, deformation limits, WGSL pitfalls |
| `references/rendering-pipeline.md` | lighting rigs, shadows/AO, sky and fog, volumes, tonemapping, AA, performance |
| `references/noise-use-cases.md` | choosing Perlin/value/simplex/cellular noise, fBm/ridged/billow/warp/hybrid recipes, game use cases and primary-source code links |
| `references/procedural-buildings.md` | parcel IDs, building massing, setbacks/roofs, facade filtering, city repetition and game integration |
| `references/terrain-production.md` | terrain representations, designed valleys, slope/altitude materials, tracing limits, chunks and LOD |
| `references/research-studies.md` | optics, null geodesics, streamline engraving, reaction-diffusion, terrain caching and offline playback |
| `references/frame-budgets.md` | diagnosing low FPS, GPU timing, foliage culling, half-resolution shafts, cache invalidation, streaming budgets and adaptive resolution |
| `references/vegetation-habitats.md` | placing tree groves, wet-bank species and understory from shared fields |
| `references/forest-lod-temporal.md` | dual mesh/octahedral-atlas trees, parallax impostors, 2-band projected-error LOD, and motion-compensated shimmer/disocclusion metrics |
| `references/world-rendering.md` | kelp forests, sponges, shipwrecks, tides, foliage detail, room radiosity and full-world source navigation |
| `references/water-quality.md` | high-quality ocean/coastal water, wave derivatives, Fresnel/refraction/absorption, foam, presets and engine-side upgrades |
| `references/material-sampling.md` | breaking up tiled materials while preserving authored trim, layer masks, and relief |
| `references/shader-workflow.md` | planning a complex shader end to end; review checklist |
| `references/composition-and-debugging.md` | the image reads poorly, or something is visually wrong |
| `references/formula-cookbook.md` | multi-step recipes: modular cell lattices, terrain synthesis, organic composition |
| `references/formula-code-couples-sdf.md` | equation-to-code for organic and modular SDF features |
| `references/formula-code-couples-terrain.md` | heightfields, density fields, accumulation, atmosphere |
| `references/formula-code-couples-materials.md` | masks, palettes, lighting terms, polish, motion |
| `references/ecosystem-catalog.md` | a library or shader pack was audited before: licences, ratings, and what was rejected |

## Delivery

- Deliver bundled `fn mainImage(fragCoord: vec2f) -> vec4f` source, or the three.js module. For multipass work include
  each pass with its `scene.json`: textures, order, filtering, precision and reset behavior.
- Keep art controls near the top. Explain which settings change the look or cost and which features are
  approximations. Identify the source you adapted and any changed coordinates, material IDs or loop limits.
- Report what you inspected, compile status, visual differences and measured tradeoffs. For a template here,
  annotate important quality and debug variants so the tools compile and draw them.
