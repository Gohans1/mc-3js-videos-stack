# Library WGSL in Three.js r187

## Contents

- [From library to material](#from-library-to-material)
- [A working example](#a-working-example)
- [Nodes or WGSL](#nodes-or-wgsl)
- [Built-in film-stage APIs first](#built-in-film-stage-apis-first)
- [Hard mc-films rules](#hard-mc-films-rules)

Films draw with `WebGPURenderer`. `ShaderMaterial` and `onBeforeCompile` do not run there: write node materials with TSL, and bring library functions in as WGSL.

## From library to material

```sh
shader search marble vein                        # find exact names
shader snippet warpedFbm ridgedFbm --tsl > library.js
```

`library.js` exports `library`, a `wgsl()` node with every function and constant the requested ones need, and one `wgslFn` for each requested function. Call it with an object of its WGSL parameter names:

```js
import { positionWorld } from 'three/tsl';
import { ridgedFbm } from './library.js';
material.roughnessNode = ridgedFbm({ p_in: positionWorld.xz, octaves: 5 });
```

For a function with a `ptr<function, T>` parameter, the tool says so and exports no node. Call it from a `wgslFn` of your own that includes `library`:

```js
const marble = wgslFn(`
fn marble(p: vec2f, strength: f32) -> vec3f {
    var q: vec2f;
    var r: vec2f;
    let height = warpedFbm(p, strength, 5, &q, &r);
    return vec3f(height, length(q), r.y);
}`, [library]);
```

`raymarch`, `calcNormal`, `softShadow` and `calcAO` call your scene: put `fn map(p: vec3f) -> vec2f` in a `wgsl()` node and include it beside `library`.

A whole library shader is not a material. Take the functions that make the surface, and let three.js light it.

## A working example

[examples/three-tsl](../examples/three-tsl/material.js) is a lit, clear-coated marble whose colour, roughness and metalness come from library noise. Serve the repository root and open `/.claude/skills/shader-art-coding/examples/three-tsl/`.

## Nodes or WGSL

- Write TSL nodes for what three.js already has: `positionWorld`, `normalView`, `uv()`, `texture()`, `mix`, `mx_noise_float`, `triplanarTexture`. They join the material's lighting, fog and shadows.
- Write `wgslFn` for loops, integer hashes and library functions.
- `.toVar()` a node that several others read, or its code is written out for each of them.
- Sample textures in TSL and pass the colour in. In `wgslFn`, use `textureSampleLevel` inside loops and branches.
- Displace in `positionNode`: the shadow pass runs it too.
- Drive uniforms from the film's `t`: `const time = uniform(0)`, then `time.value = t`. Never add up `dt`, and never use TSL's own `time` node in a film.

## Built-in film-stage APIs first

A tested builder is better than a new shader. [ecosystem-catalog.md](ecosystem-catalog.md) lists where each came from; `CAPABILITIES.md` has the current exports.

| Need | Use built-in API | When to write your own nodes or WGSL |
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

## Hard mc-films rules

1. **Stop when the backend is not WebGPU.** After `await renderer.init()`, throw if `renderer.backend.isWebGPUBackend` is false: three.js falls back to WebGL without an error.
2. **Never tone-map twice.** `film-stage/post` owns AgX, colour encoding and dither. Materials return scene-linear light: leave out `tonemapAgX`, `tonemapACES`, `tonemapNeutral`, `linearToSrgb` and `ditherTPDF`. `shader snippet` warns when you ask for one.
3. **Never use sine hashes.** `fract(sin(...))` differs between GPUs and breaks far from the origin. Use `hash12`, `hash22` or `hash33`.
4. **Guard `pow`.** Write `pow(max(x, 0.0), y)` and `pow(1.0 - saturate(dot(n, v)), 5.0)`. One NaN pixel turns into a black or white square in bloom.
5. **Every frame depends on `t` alone.** No feedback from the frame before, or seeking and parallel rendering give another picture.
6. **Freeze still shadows by hand.** `light.shadow.autoUpdate = false` needs `light.shadow.needsUpdate = true` whenever something moves.
