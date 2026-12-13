# mc-films / Three.js r187 Bridge

## Contents

- [CLI workflow](#cli-workflow)
- [Built-in film-stage APIs vs custom GLSL](#built-in-film-stage-apis-vs-custom-glsl)
- [Three.js r187 WebGL2 gotchas](#threejs-r187-webgl2-gotchas)
- [Hard mc-films rules](#hard-mc-films-rules)

## CLI workflow

Run `bun run shader` from the repo root or any `films/<name>/` folder (never `cd` into the skill folder):

```sh
bun run shader modules [--json]                 # list all 25 GLSL modules + function counts
bun run shader search <words...>                # search by name, summary, or @use tags
bun run shader examples <exactName>             # locate template/multipass call sites
bun run shader snippet <fn1> [fn2...] [--json]  # extract transitive GLSL helpers for Three.js
bun run shader bundle <file.glsl> [-o out.glsl] # inline dependencies into standalone GLSL
bun run shader check [file.glsl...] [--standalone] [--variants] [--defs] [--require-compiler]
bun run shader studies list [category] [--json] # browse 547 MIT GLSL studies in vault/glsl-studies/
bun run shader studies search <words...> [--json]
bun run shader studies show <id> [--json]
bun run shader studies source <id> [--live] [--json]
```

`bun run shader snippet` resolves transitive dependencies in declaration order, strips the Shadertoy wrapper, and warns if any display/tonemap function (`tonemapAgX`, `linearToSrgb`, `ditherTPDF`, etc.) is requested. `bun run shader check --require-compiler` runs `glslangValidator` / `glslang` (auto-resolving Scoop `glslang.exe` on Windows) and enforces the `shader_unbounded_cosine_pow` lint rule (`pow(max(dot(N, L), 0.0), exp)` so negative dot products never emit `NaN`).

## Built-in film-stage APIs vs custom GLSL

Prefer built-in `film-stage`, `real-actor`, and `live-studio` builders before authoring raw GLSL (full hardware-tiered inventory in [sota-webgl2-ecosystem-catalog.md](sota-webgl2-ecosystem-catalog.md)):

| Need | Use built-in API | When to write custom GLSL (`bun run shader snippet` + `createShaderMaterial`) |
|---|---|---|
| Sky dome, sun, moon & day-night | `film-stage/sky` (`createPhysicalSkyDome`, `PHYSICAL_SKY_PRESETS`, `createCelestialDisc`), `film-stage/day-night` (`createDayNightCycle`, `createSkyProbeCache`, `createStormLightning`) | Non-Earth/stylized sky or custom astronomical phenomena |
| Volumetric clouds & OpenVDB | `film-stage/sky` (`createVolumetricCloudDome`), `film-stage/vdb` (`createVdbVolume` via `three-vdb-loader`) | Custom localized fog/smoke/aurora raymarching |
| Physical sky PMREM & box-projected IBL | `film-stage/lights` (`createPhysicalSkyEnvironment`, `bakeBoxProbe`, `loadCinemaEnvironment`, `mixOklabHex`), `film-stage/shaders` (`applyBoxProjectedIBL`) | Custom IBL probe synthesis |
| Shadows & gobos / IES | `film-stage/shadows` (`createCascadedSun`, `snapShadowCamera`, `installStablePCF`, `enablePCSS`, `configureShadowLight`), `film-stage/gobo` (`iesToSpotMap`, `loadIesSpotMap`, `createAnimatedGobo`) | Custom shadow filtering beyond Vogel PCF/PCSS |
| Water surface, FFT ocean & waves | `film-stage/surfaces` (`createAnalyticWater` w/ `flowMode` & `addImpactRing`, `createCausticsPlane`), `film-stage/water-fft` (`createFftOcean` w/ Jerlov profiles) | Custom fluid/waterfall effects not covered by presets |
| Volumetric fire, explosions, arcs & godrays | `film-stage/volumetric-fx` (`createVolumetricFire`, `createVolumetricExplosion`, `createElectricalArc`, `createUnderwaterGodRays`, `createProceduralVfxTextures`), `film-stage/surfaces` (`createFlame`) | Custom volumetric combustion plumes |
| Grass fields, trees & forests | `film-stage/grass` (`createGrassField`, `createProceduralTree`, `createForest`, `createTreeImpostorAtlas`) | Custom foliage beyond blade LODs + `ez-tree` |
| Decals, impact VFX & fracture | `film-stage/decals` (`createDecalGeometry`, `createDecalPool`, `createImpactVfxBridge`, `shatterMesh`) | Custom projection or destruction |
| Anti-tiling, POM & triplanar splat | `film-stage/shaders` (`applyStochasticTiling`, `applyPatchyAntiTiling`, `applyParallaxOcclusion`, `applyTriplanarSplat`) & `film-stage/assets` (`applyHexTiling`, `loadSurface`) | Custom UV projection or domain-warped material sampling |
| Weathering, rain glass & interior rooms | `film-stage/shaders` (`applySurfaceWeathering`, `updateSurfaceWeatheringTime`), `film-stage/surfaces` (`createRainGlassMaterial`, `createInteriorWindowMaterial`), `film-stage/particles` (`createCurlNoiseTexture3D`, `createRainSheet`) | Custom world-space masks or procedural damage |
| Calibrated PBR, car paint & stackable hooks | `film-stage/pbr-presets` (`createCalibratedMaterial`, `getJerlovWaterData`, `createCarPaintMaterial`, `createMacroMaterial`), `film-stage/material-hooks` (`addMaterialHook`, `shadowLike`, `keepOutOfDepthPasses`), `film-stage/shaders` (`patchIridescence`) | Custom BSDF lobes beyond `MeshPhysicalMaterial` |
| Exponential height fog & underwater | `film-stage/shaders` (`applyHeightFog`, `applyWaterAbsorption`, `applyWaterCaustics`) | Custom localized volumetric shafts or SDF media |
| Micro-relief & overhang AO | `film-stage/shaders` (`applyProceduralRelief`, `applyUnderFurnitureAO`) | Custom anisotropic or specialized surface normal perturbation |
| Foliage wind & subsurface SSS | `film-stage/shaders` (`applyFoliageWind` w/ `syncShadows`, `applySubsurfaceTranslucency`, `SSS_PRESETS`) | Custom vertex bend or multi-scatter tissue shaders |
| Digital humans (skin, eyes, hair, weave) | `real-actor/skin` (`applyRealisticSkin`), `real-actor/eyes` (`applyRealisticEyes`), `real-actor/hair` (`applyRealisticHair`, `configureHairTransparency`), `real-actor/actor-fx` (`applyFabricWeave`, `applyWetSkinAndRain`, `createColdBreath`) | Custom creature shading |
| Cinema post optics, bokeh, LUTs & cuts | `film-stage/post` + `film-stage/post-optics` (`NanScrubEffect`, `ContactShadowEffect`, `PhysicalHalationEffect`, `AgxCdlToneMappingEffect`, `SharpenEffect`, `OpticalFinishEffect`, `LensFlareEffect`, `AnamorphicStreakEffect`, `HeatHazeEffect`, `RainGlassEffect`, `SkinSSSPass`, `VolumetricFogPass`), `film-stage/dof` (`CinemaBokehEffect`), `film-stage/grade` (`LensEffect`), `film-stage/looks` (`SPECTRAL_FILM_LOOK_IDS`), `film-stage/lut` (`ShaperLutEffect`), `film-stage/transition-extension` (`CINEMA_TRANSITION_IDS`), `live-studio/shutter` (`subPixelJitter`, `cinemaApertureSamples`) | Custom postprocessing `Effect` after tone mapping |
| Whole-scene realism pass | `film-stage/shaders` (`applyRealismDefaults`) | Per-material custom lookdev beyond defaults |
| Reusable GLSL chunks / custom shader | `film-stage/shaders` (`GLSL_CHUNKS`, `ALL_GLSL_CHUNK_IDS`, `createShaderMaterial`) | Compose all 15 `ALL_GLSL_CHUNK_IDS` (`common`, `pcgHash`, `noise`, `water`, `sdf`, `atmosphere`, `color`, `shading`, `pattern`, `debug`, `psrdnoise`, `periodicNoise`, `wangHashWind`, `mikkelsenBump`, `astraNormalTransform`) or paste `bun run shader snippet <fn...>` output |

```ts
import { createShaderMaterial, GLSL_CHUNKS, ALL_GLSL_CHUNK_IDS } from "film-stage/shaders";
```

## Three.js r187 WebGL2 gotchas

- **`ENVMAP_TYPE_PMREM` anchor**: `envmap_physical_pars_fragment` samples PMREM via `vec4 envMapColor = textureLod( envMap, envMapRotation * reflectVec, roughnessToMip( roughness ) );` — patch before this line for `applyBoxProjectedIBL`.
- **Iridescence & view-space transforms**: `lights_physical_fragment` uses `iridescenceThicknessMinimum` / `iridescenceThicknessMaximum` (not `Range`); `common.glsl.js` replaces deprecated `inverseTransformDirection` with `transformNormalByInverseViewMatrix` / `transformDirectionByInverseViewMatrix`.
- **`RGBA32F` vs `EXT_float_blend`**: WebGL2 `RGBA32F`/`R32F` targets cannot blend without `EXT_float_blend` — prefer `RGBA16F` (`THREE.HalfFloatType`) for blendable HDR render targets.
- **`BasicShadowMap` for PCSS**: `enablePCSS` reads raw `.r` depth (`THREE.BasicShadowMap`), not `sampler2DShadow` (`THREE.PCFShadowMap`). Validate with `validatePCSSRenderer(renderer)` and keep `createFilmRenderer`'s `PCFShadowMap` when PCSS is off.
- **Static shadow freeze**: Set `light.shadow.autoUpdate = false` (via `configureShadowLight(..., { staticShadow: true })`) and trigger `needsUpdate = true` only when geometry/lights move.
- **Pre-bloom `NanScrubEffect`**: Keep `NanScrubEffect` before `BloomEffect` so negative/NaN/Inf radiance never smears black or white 8x8 mipmap squares across the frame.
- **`prune({ keepLeaves: true })`**: Always pass `{ keepLeaves: true }` to `@gltf-transform/functions` `prune()` (wired in `scripts/real-asset/glb.ts`) so named part hierarchy (`pickPart`) is preserved.

## Hard mc-films rules

1. **NEVER double-tonemap.** `film-stage/post` owns `AgxCdlToneMappingEffect`, `HueSaturationEffect`, and `DitherEffect` (TPDF). Output scene-linear HDR from every Three.js material and **omit** `#include <tonemapping_fragment>`, `#include <colorspace_fragment>`, `tonemapAgX`, `tonemapACES`, `tonemapNeutral`, `linearToSrgb`, and `ditherTPDF` inside scene materials.
2. **NEVER use `sin()` hashes.** `fract(sin(...))` varies across GPUs and breaks at large world coordinates. Use integer PCG hashes (`fsPcg2d`/`fsHash12`/`fsHash22`/`fsHash33` via `GLSL_CHUNKS.pcgHash` or `bun run shader snippet hash12 hash22`).
3. **NEVER exceed the WebGL2 16-sampler budget.** Prefer zero-sampler procedural GLSL helpers (`applySurfaceWeathering`, `applyHeightFog`, `applyProceduralRelief`, `createAnalyticWater`, `createPhysicalSkyDome`, `createVolumetricCloudDome`).
4. **ALWAYS guard `pow(x, y)` bases.** Keep `pow(max(x, 0.0), y)` (`shader_unbounded_cosine_pow` lint rule) so negative dot products never produce `NaN`.
5. **ALWAYS drive time from film `t`.** Every shader uniform update (`update(t)` / `uTime.value = t`) must be 100% pure and seek-independent inside `draw(t)` — never accumulate `+= dt` across frames.
6. **ALWAYS compose `onBeforeCompile` + `customProgramCacheKey`.** Use `addMaterialHook` (`film-stage/material-hooks`) or `attachMaterialShaderHook` (`real-actor/skin`) instead of overwriting `mat.onBeforeCompile` directly.
