---
name: lighting
description: Master CG/PBR and live-action DP lighting workflow, 60-second decision tree, scene recipes, Kelvin/Zone/WebGL2 tables, film-stage APIs, and QC gates for real-film and 3D scenes.
---

# Photoreal Lighting Mastery (`mc-films`)

Use this guide before lighting any new scene or fixing lighting notes. Defaults in `templates/real-film` (`profile: "photoreal"`, `prewarmShaders(renderer, scene, camera, { flushReadback: !draft })` in `src/scene.ts`, pre-bloom `NanScrubEffect` + `ContactShadowEffect` synced via `post.setContactShadowSun` / `post.setTime`, `PhysicalHalationEffect`, `AgxCdlToneMappingEffect`, AMD CAS `SharpenEffect`, `OpticalFinishEffect`, `blend: ADD`, `loadRealModel` w/ `DEFAULT_REAL_SANITIZE` + `applyRealismDefaults` + quartic Toksvig `applySpecularAA`, and `dressPerson` Tier-1 Skin/Eyes/Hair/Weave + Hair `alphaToCoverage`) already protect against milky glare, Frame-1 compile stalls, and plastic assets — build on them with disciplined DP order of operations. See `.claude/skills/shader-art-coding/references/ecosystem-catalog.md` for hardware weight tiers (`LIGHT`/`MEDIUM`/`HEAVY`/`OFFLINE`), and `lab/photoreal-loop.ts` renders a clean still with sampler/PBR telemetry.

## 60-Second DP + CG Decision Tree

Execute in this exact order on every shot (never scatter PointLights first):

1. **Pick Archetype & Preset**: Choose one of the 7 calibrated presets (`photoreal-sunlit`, `photoreal-golden-hour`, `photoreal-overcast`, `photoreal-office`, `photoreal-corridor`, `photoreal-thriller-interior`, `photoreal-night-street`) via `bun run film lights preset preset=<id> applyState=true at=<t>`.
2. **Anchor Point of Control (Exposure)**: Lock per-key `exposure` (`lights stops`) so the brightest uncontrollable element (sky, window, neon) stays in Zone VII–VIII (`<= 85 IRE`, below bloom `2.8`). Fix overall brightness via `exposure` stops, not 50 lights.
3. **Set Upstage Direction & Ratio**: Place key opposite the camera (`95°–125°` off camera axis, `el 25°–42°`) via `bun run film lights upstage at=<t> ratio=4 pair=<pair>`. Choose `4:1` for natural drama (`speed-cushions-real` benchmark) or `8:1` + `negativeFill` for thrillers/night (`escape-thief` benchmark).
4. **Lock Room Tone & Bounce**: Set `AmbientLight = 0` (automatic in `setupLookdev` / `lights.ts`). Outside: `loadSky(..., { sun: "auto" })`. Indoors: drop `environmentIntensity` to `0.06–0.18`, apply room lights, hide actors/moving doors, and bake `setupIndoorGI` (`inset: 0` or outward padding — Three.js r187 `isInsideLightProbeGrid()` returns `0` bounce outside the probe bounding box, so any inward `inset > 0` creates razor-sharp dark tide-line seams on walls and floors; include interior PMREM so wood/metal/glass don't reflect blue sky).
5. **Carry Motivated Practicals & Kelvin Polarity**: Keep fixture bulbs `emissiveIntensity <= 1.8` and pair physical carriers via `lights practical.carry` (`ceiling-panel` -> downward `area` in nits `1–12`; `street-lamp` -> downward `spot` pools; `table-lamp`/`window-portal`/`flashlight` -> directed carrier + `gobo`). Separate warm/cool directions by `1500K–3000K` (`KELVIN_PAIRS`).
6. **Verify Salt & Pepper, Continuity & Sampler Budget**: Separate foreground from background (bright-on-dark / dark-on-bright), ensure eye catchlights at 10–2 o'clock on close-ups, align `cut: true` within `±0.35s` of shot cuts (`lights sun-arc` for timelapses), and keep WebGL2 active samplers `<= 15/16` (max `1–2` shadow-casting practicals when `area` + `LightProbeGrid` are active).
7. **Pass QC**: Run `bun run check`, `bun run render stills --check lighting` (`--false-color`) and `bun run qc lighting <new video>` before reporting a draft or final.

## Baked Cycles Indirect GI + Dynamic Practicals

When an enclosed architectural set needs multi-bounce indirect GI beyond runtime `setupIndoorGI` / `bakeBounceLight`, bake an indirect-only UV2 lightmap via `bun run baku recipe lightmap-bake --write` (`C.scene.cycles.device = "GPU"`, `OPENIMAGEDENOISE`, `use_pass_direct = false`, `use_pass_indirect = true`, `use_pass_color = false`, 16-bit `raw: true` EXR), verify `TEXCOORD_1` via `bun run real-asset check`, shut down Baku (`bun run baku shutdown`), and attach it in Three.js with `loadBakedLightmap` + `attachBakedLightmap`:

- **Scalar EXR vs Dual-Half**: `loadBakedLightmap` normalizes `EXRLoader` (`flipY = true`) vs PNG/HDR/KTX2 (`flipY = false`), binds `channel = 1`, and guards Float/HalfFloat mipmaps. `attachBakedLightmap(setRoot, lm, { iblDiffuseScale: 0.3 })` synthesizes `uv1` if missing and dims competing diffuse IBL while keeping dynamic key/practical lights live. Never combine `applyDirectionalLightMap` (stacked dual-half slope format) with scalar Cycles indirect EXRs (`attachBakedLightmap` throws on conflict).

## Quick Reference Catalogs

| Category | Exact Repo IDs (`film-stage`) |
| --- | --- |
| Photoreal Light Presets (7 of 33 `LIGHT_PRESETS`) | `photoreal-sunlit`, `photoreal-golden-hour`, `photoreal-overcast`, `photoreal-office`, `photoreal-corridor`, `photoreal-thriller-interior`, `photoreal-night-street` |
| Lookdev Post Profiles (`LOOKDEV_PROFILE_IDS`) | `photoreal` (default in `templates/real-film`: `AgxCdlToneMappingEffect` `agxLook: "base" \| "punchy" \| "golden" \| "needle"`, pre-bloom `NanScrubEffect` + `ContactShadowEffect` `0.45`, `PhysicalHalationEffect` `2.8`/`0.18`, `SharpenEffect` CAS `0.15`, `OpticalFinishEffect` grain + FOV `cos^4` vignette, ADD bloom `2.8`/`0.22`, N8AO `0.45`/`1.6`, `autoDetectTransparency: false`), `cinematic` (`2.5`/`0.24`), `outdoor-natural`, `explainer-clean`, + 9 specialized profiles; opt-in `LensFlareEffect`, `AnamorphicStreakEffect`, `HeatHazeEffect`, `RainGlassEffect`, `SkinSSSPass`, `VolumetricFogPass` |
| Kelvin Contrast Pairs (`KELVIN_PAIRS`) | `sun-sky` (`5400/7500K`), `tungsten-moon` (`2800/6500K`), `sodium-moon-urban` (`2500/6400K`), `office-cool-warm` (`4800/3400K`), `candle-twilight` (`2000/8500K`), `amber-teal` (`3200/7200K`), `clinical-neutral` (`5600/5800K`) |
| SpotLight Gobos & IES (`film-stage/gobo`) | Static `GOBO_PRESET_IDS`: `window`, `blinds`, `foliage`, `grate`, `ies-cone`, `ies-wallwash`, `soft-spot` (`+1` sampler `castShadow: false`, `+2` `true`); `iesToSpotMap` / `loadIesSpotMap` (`vault/ies/profile_01..12.ies`); 19 seek-independent `ANIMATED_GOBO_PRESET_IDS` via `createAnimatedGobo` |
| Motivated Fixtures (`MotivatedFixtureKind`) | `ceiling-panel`, `table-lamp`, `street-lamp`, `window-portal`, `neon-sign`, `screen`, `flashlight` |
| Contrast Ratios (`ContrastRatio`) | `2:1` (high-key/overcast), `3:1` (bright office), `4:1` (natural cinema drama), `8:1` (thriller/night + `negativeFill`), `16:1` (noir/horror) |

## Repo CLI & Engine API Cheat Sheet

| Job | Exact CLI Command or Code Export |
| --- | --- |
| Inspect presets, Kelvin pairs & gobos | `bun run film lights presets [photorealOnly=true] [search=<words>]` |
| Aim upstage key from `cam.json` | `bun run film lights upstage at=<t> [pattern=upstage\|rembrandt\|loop\|split\|butterfly\|silhouette] [side=left\|right] [ratio=4] [pair=sun-sky] [warmEdge=true] [indoor=true] [rim=true]` |
| Shift key exposure in stops (`2^stops`) | `bun run film lights stops at=<t> stops=-0.5` (or `lights edit at=<t> stops=-0.5`) |
| Continuous day/night timelapse | `bun run film lights sun-arc from=<t0> to=<t1> fromHour=14 toHour=22 [steps=9] [northAzimuth=0] [overcast=false]` |
| Place motivated fixture + carrier | `bun run film lights practical.carry at=<t> kind=<fixture> practicalAt=[x,y,z] [subjectPos=[x,y,z]] [kelvin=2700] [gobo=window] [castShadow=true]` |
| Add/edit raw practical (`area`, `spot`, `point`) | `bun run film lights practical.add\|edit at=<t> kind=area width=2 height=1 intensity=4.5` (or `kind=spot gobo=blinds castShadow=true`) |
| Adjust world IBL / fog / godrays | `bun run film lights world.set at=<t> environmentIntensity=0.14 ambientIntensity=0` (`lights fog.set`, `lights godrays.set`) |
| Scene code helpers (`src/lookdev.ts` / `film-stage/*`) | `setupLookdev`, `setupIndoorGI` (`inset: 0`, `bakeBoxProbe` + `boxBounds` + `boxProjected`), `loadBakedLightmap`, `attachBakedLightmap`, `prewarmShaders`, `loadRealModel`, `loadRealSurface`, `createPhysicalSkyEnvironment`, `loadCinemaEnvironment` (`.hdr`/`.exr`/UltraHDR/KTX2), `createCascadedSun`, `createDualCascadeSun`, `shareSkyLight`, `snapShadowCamera`, `installStablePCF`, `enablePCSS` (`BasicShadowMap`), `configureShadowLight`, `applyShadowCastHierarchy`, `createSplitShadowRig`, `createDayNightCycle`, `createSkyProbeCache`, `createStormLightning`, `createDuskDome`, `bakeRoomField`, `bakeStreetField`, `followRoomFields`, `applyIblDiffuseScale`, `createPolishedProbe`, `bakeSkyFadeProbe`, `applyRoomClampedProbe`, `applyDirectionalLightMap`, `createSpotBounceRSM`, `createStainedGlassLight`, `bakeContactShade`, `createSoftSpots`, `bakeLightWash`, `createFloorShade`, `iesToSpotMap`, `createAnimatedGobo`, `mixOklabHex`, `lookdev.trackShadowTarget`, `computeUpstageRig`, `createMotivatedPractical`, `sunStateAt`, `warmEdgeLight`, `stopsToExposure`, `exposureToStops`, `relativeKeyAngleDeg`, `KELVIN_PAIRS`, `createLookdevBalls`, `DEFAULT_REAL_SANITIZE`, `NanScrubEffect`, `ContactShadowEffect`, `PhysicalHalationEffect`, `AgxCdlToneMappingEffect`, `SharpenEffect`, `OpticalFinishEffect`, `FalseColorEffect` (`post.setFalseColor(bool)`), `post.setDebugMode(...)`, `computeDirectionalShadowBias` (macro `normalBias` down to `0.0002` when `extent <= 2`), `film-stage/{shaders,surfaces,procedural-pbr,material-hooks,pbr-presets,water-fft,volumetric-fx,grass,decals,vdb,contact,forest,nature,impostor-octahedral,foliage-mips}` (`applyBoxProjectedIBL`, `applySpecularAA`, `applyFoliageCutout`, `applyWeatherStreaks`, `applyJointedGrout`, `createWetGround`, `bakeBeamletCausticMap` via `film-stage/surfaces`, `applyWaterCaustics` / `createAnalyticWater` w/ `mode: "analytic"` GLSL `fsAnalyticCaustic`, `createFftOcean`, `createVolumetricFire`, `createGrassField`, `createForest`), `live-studio/shutter` (`subPixelJitter`, `cinemaApertureSamples`) |
| WGSL shader helpers, studies & validation | `bun run shader modules\|search\|examples\|snippet [--tsl]\|port\|bundle\|check\|shoot\|view` & `bun run shader studies list\|search\|show\|source` (25 MIT WGSL modules, 547 MIT GLSL studies in `vault/glsl-studies/` that `port` rewrites as WGSL; `check` compiles in Chrome's WebGPU) |
| Static, 3D & video Lighting QC | `bun run check`; `bun run render stills --check lighting [--false-color]`; `bun run qc lighting <file...> [--strict] [--json]`; `bun run film scopes read\|consistency <file> --json` |

## Hard Non-Negotiables

- **Never** put a `PointLight` within `< 0.45 m` of a ceiling/wall (`I/d²` bloom blob) — use downward `kind: "area"` (`1–12` nits).
- **Never** leave outdoor `environmentIntensity: 1.0` inside an enclosed room (`0.05–0.18` + `setupIndoorGI` / interior PMREM).
- **Never** combine `transmission > 0` with `transparent: true` on glass, or leave `#ffffff`/`#000000` opaque diffuse albedos (keep `#282828–#d8d8d8`).
- **Never** load third-party GLBs without `{ sanitize: true }` / `loadRealModel` (`DEFAULT_REAL_SANITIZE`).
- **Never** exceed 16 WebGL2 texture units (`engine <= 10`, max `1–2` shadow-casting practicals with `area` + `LightProbeGrid`; `auditWebGLSamplerBudget` counts every active `uniform sampler*` incl. `addMaterialHook` and `ShaderMaterial.uniforms` without deduplicating shared `THREE.Texture` refs).

## Load Deep References (`--ref`)

| Reference (`bun run skills get lighting --ref <stem>`) | What It Holds |
| --- | --- |
| `references/dp-cinematography.md` | 6-step DP order of operations, camera-relative key angle math, `2:1–16:1` ratios, EL Zone -> AgX IRE mapping, Kelvin night street rules, turnaround continuity |
| `references/cg-pbr-physics.md` | Scene-linear/AgX display prep, PBR albedo & roughness tables, inverse-square & nits vs candela, texel-scaled shadow bias, Gurney form, `createLookdevBalls` |
| `references/recipes.md` | Proven channel benchmarks (`speed-cushions-real`, `escape-thief`) + complete CLI & code recipes for all 7 scene archetypes, timelapses, and character eyes/skin |
| `references/threejs-webgl2-traps.md` | WebGL2 16-sampler accounting (`addMaterialHook`/`ShaderMaterial`), `ImageBitmap` flipY, `Reflector` GLSL3/mips, `dFdx(normal)` & `objectNormal` hook injection, `WebGLShadowMap.js` `shadowSide`/`gl_FragDepth`, `SkinnedMesh` `updateMatrixWorld(true)`, `envMapIntensity`/`sheen`/`anisotropy` thresholds, GLSL ES 3.00 UB, FFmpeg `fullrange=off`, `BloomEffect`, `N8AOPostPass`, `LightProbeGrid`, `RectAreaLight` |
| `references/qc-and-debugging.md` | `bun run check`, `--check lighting`, `bun run qc lighting` thresholds (`LIGHTING_QC`), False Color stop bands, and historical symptom -> fix table |
