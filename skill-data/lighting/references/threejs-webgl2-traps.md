# Three.js r187, EffectComposer & WebGL2 Traps

Exact engine hazards verified in `three@0.187.0`, `postprocessing@6.39.6`, `n8ao@2.0.1`, and Windows ANGLE WebGL2. `setupLookdev`, `film-stage/lights`, `film-stage/post`, and `film-stage/bounce` handle most of these automatically — avoid bypassing them.

## 1. WebGL2 16-Texture-Sampler Hard Limit (Vanished Meshes!)

Windows ANGLE WebGL2 exposes `MAX_TEXTURE_IMAGE_UNITS = 16`. Exceeding 16 active samplers in a single material's fragment shader fails shader linking (`INVALID_OPERATION: useProgram: program not valid`) and causes walls, floors, or characters to vanish silently.

| Sampler Consumer | Units | Notes |
| --- | --- | --- |
| `dfgLUT` (always on PBR) | `1` | Bound by `MeshStandardMaterial` / `MeshPhysicalMaterial` even when `scene.environment === null` |
| `envMap` (`scene.environment` or per-material `envMap`) | `1` | `1` unit whenever IBL environment is bound |
| Directional shadow (`key.castShadow`) | `0` or `1` | `1` when key casts shadows |
| Active `RectAreaLight`s (any visible count > 0) | `0` or `2` | `ltc_1` + `ltc_2` LUTs whenever any `area` light is `visible = true` |
| Active `LightProbeGridWebGL` (`bakeBounceLight`) | `1` each | Each visible `LightProbeGrid` binds a `probesSH` sampler — never mount multiple grids at once |
| Active shadow-casting `SpotLight`s | `1` each | Every `visible && castShadow` spot burns 1 unit even at `intensity = 0` |
| Active `SpotLight.map` gobos | `1` each | Projects regardless of `castShadow` (`+1` map unit; `+2` total if `castShadow: true`) |
| Active shadow-casting `PointLight`s | `1` each | Cube/octahedral shadow sampler |
| Heaviest PBR mesh material | `4–5` | Fragment maps (`map`, `normalMap`, `roughnessMap`, `metalnessMap`, `aoMap`, etc.; `displacementMap` is vertex-only) |

**Hard Budget Rule**: Keep `engineSamplers <= 10` (`total <= 15`) so 5-map PBR materials always link:
- **No shared-texture deduplication**: WebGL2 counts every distinct active `uniform sampler*` variable in the compiled program (including injected `addMaterialHook` samplers and `ShaderMaterial.uniforms`), WITHOUT deduplicating shared `THREE.Texture` references (`auditWebGLSamplerBudget` enforces this exact count).
- When `area` lights (`+2`) + `LightProbeGrid` (`+1`) + `dirShadow` (`+1`) are active (`base 2 + 4 = 6` engine units), you have **at most 4 units left** for shadow-casting practicals + gobos (`1–2` spots max!).
- `lights.ts` pools retired `area` and shadow-casting `spot`/`point` lights with `visible = false` and clears `spot.map = null` so inactive shots pay 0 units.
- Never mount multiple `LightProbeGridWebGL` grids simultaneously — call `indoorGI.activate(scene)` / `.deactivate(scene)` on set switches.

## 2. `scene.environmentIntensity` Overwrite & Compile-Time Physical Thresholds

In `three@0.187.0` (`WebGLRenderer`), whenever `material.envMap === null && scene.environment !== null`, the renderer overwrites `m_uniforms.envMapIntensity = scene.environmentIntensity` every frame. Setting `material.envMapIntensity = 1.4` on an object is a silent no-op!
- **Interior fix**: Never rely on per-material `envMapIntensity` to block outdoor sky leaks. Either lower `world.environmentIntensity` (`0.05–0.18`) or swap `scene.environment` per set via `setupIndoorGI` / `bakeSceneProbe` / `createEnvironment(renderer, { preset: "room" })`.
- **`sheen` / `anisotropy` compile threshold**: `sheen` and `anisotropy` on `MeshPhysicalMaterial` must be `>= 0.0001` at first compile time so Three.js defines `USE_SHEEN` / `USE_ANISOTROPY` — starting at `0` and animating upward later silently omits the shader branch.

## 3. `BloomEffect` Blend Mode & Threshold Scaling

`postprocessing`'s `BloomEffect` defaults to `BlendFunction.SCREEN`, which in linear HDR before `ToneMappingEffect` subtracts from bright cores and smears milky haze over midtones.
- `post.ts` forces `BlendFunction.ADD`, defaults `photoreal` to `luminanceThreshold: 2.8, intensity: 0.22`, and scales `luminanceThreshold / exposure` inside `post.setExposure(ev)` so lowering exposure does not drop bloom thresholds onto midtone walls.
- Never lower `luminanceThreshold < 2.0` on photoreal scenes (`bun run check` warns).

## 4. `N8AOPostPass` 3x Render-Pass Bomb & Emissives

`N8AOPostPass` defaults `autoDetectTransparency = true`, which traverses the entire scene every frame; any alpha-blended hair/lash material flips `transparencyAware = true` and triggers **2 extra full-scene renders per frame**.
- `post.ts` sets `autoDetectTransparency = false` and turns `transparencyAware` on only for a scene that holds `userData.cannotReceiveAO` (flipbooks, volumetric fire and explosions), so cut-out hair never pays for it (`dressPerson` sets `alphaToCoverage: true, alphaTest: 0.35` on MakeHuman and `alphaTest: 0.55` on Rocketbox; `alphaHash: true` is opt-in via `look.cutoutMode: "alphaHash"`).
- Set `userData.cannotReceiveAO` (or `transparencyAware: true`) when your own smoke or fire cards show AO or contact-shadow edges from behind them: it masks both passes by `depthWrite: false` materials and that flag; `transparencyAware: false` opts out.
- Interior AO works best tight: `aoRadius: 0.45`, `distanceFalloff: 0.85`, `intensity: 1.6` (`photoreal` profile).

## 5. `LightProbeGridWebGL` (`bakeBounceLight`) Traps

- **Zero-bounce tide-line seam on inward `inset > 0`**: In Three.js r187, `isInsideLightProbeGrid()` returns `0` bounce irradiance for any fragment outside the probe bounding box. Keep **`inset: 0` (or outward padding)** — never inset bounds inward (`inset >= 0.25` leaves wall/floor strips outside the box and produces razor-sharp dark tide-line seams). Keep `spacing: 1.0–2.0`, `bounces: 1–2`, `cubemapSize: 8–16`, `plainSurfaces: true`.
- **Macro shadow bias floor**: `computeDirectionalShadowBias` supports `normalBias` down to `0.0002` (and `bias` down to `-0.000005`) when `extent <= 2` so `< 2 cm` tabletop/macro props keep crisp contact shadows; use per-practical `shadowMapSize`/`shadowBias`/`shadowNormalBias`/`shadowRadius` overrides on `SpotLight`/`PointLight` practicals when tight contact is needed.
- **Bake-time state mismatch**: Always apply the room's target lighting and sky first, hide dynamic actors and moving doors (`hide: [actor, door]`), and pass `{ sky }` so `capSkySun` clamps HDRI sun spikes during the bake.
- **Shader loop cost**: Deactivate inactive room grids when cutting between sets (`indoorGI.deactivate(scene)`).

## 6. `RectAreaLight` Traps

- **Infinite front-hemisphere bleed**: `LTC_Evaluate` only culls the back plane (`dot(N, P - rect) < 0`) with NO distance cutoff. Horizontal/tilted wall panels bleed light straight through adjacent room walls! Aim ceiling panels straight down (`[0, -1, 0]`) or use a distance-bounded `SpotLight` for directional throws.
- **Zero shadows**: Always pair with 1 shadow-casting directional/spot key + N8AO.
- **Init & pooling**: Call `RectAreaLightUniformsLib.init()` once before first render and pool idle lights at `visible = false` (`lights.ts` handles both).

## 7. Double-Sun HDRI Trap & Glass Anti-Pattern

- **Double Sun**: `loadSky(renderer, url)` defaults `sun: "auto"` (`split.sun.hard ? "key" : "sky"`), stripping hard HDRI sun spikes into the `lights.json` key. Never force `sun: "sky"` while a directional sun key (`intensity > 0.5`) is active — `bun run check` warns and `keyOffSun` flags mismatches.
- **Glass (`transmission + transparent`)**: Never combine `transmission > 0` with `transparent: true` on `MeshPhysicalMaterial` — it breaks refraction and adds an extra render pass (`bun run check` flags it).
- **`SpotLight.map` (Gobos)**: In Three.js r187 and `lights.ts`, `SpotLight.map` projects **regardless of `castShadow`** (`numSpotLightCoords` computes UV coords independently of `USE_SHADOWMAP`). Always count gobo spotlights against your 16-sampler budget: `castShadow: false` still burns `+1` map sampler (`+2` total when `castShadow: true`).

## 8. `ImageBitmap` Ignores `UNPACK_FLIP_Y_WEBGL`

WebGL ignores `gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, ...)` when uploading an `ImageBitmap`. Setting `tex.flipY = true` on a bitmap texture uploads upside-down UVs without error.
- **Fix**: Pass `{ imageOrientation: "flipY" }` to `createImageBitmap(...)`, set `tex.flipY = false`, and call `bitmap.close()` after upload/disposal (`loadImageBitmap` / `loadTexture` in `film-stage/assets` handles this).

## 9. Three.js `Reflector` `glslVersion` & Mipmap Defaults

Three.js `Reflector` overwrites `material.onBeforeCompile` / shader fields in its constructor (dropping `shader.glslVersion`) and defaults its `WebGLRenderTarget` to `generateMipmaps = false`.
- **Fix**: Set `material.glslVersion = THREE.GLSL3` **after** constructing `Reflector` and force `multisample = 0` when enabling mip-blurred reflections (`createWetGround` in `film-stage/surfaces` handles both).

## 10. Shader Hook Injection Order (`dFdx(normal)`, `geometryViewDir`, `objectNormal`)

- **`dFdx(normal)` & `geometryViewDir`**: `dFdx(normal)` (e.g. Toksvig Specular AA) requires injecting **before** `#include <lights_physical_fragment>` (right after `#include <normal_fragment_maps>`, NOT inside `#include <roughnessmap_fragment>` where perturbed `normal` is not finalized). Conversely, `geometryViewDir` is not declared until `#include <lights_fragment_begin>`.
- **Screen-space geometric normal sign**: `cross(dFdx(vViewPosition), dFdy(vViewPosition))` in view space already points toward the viewer for both front and back faces — **never** multiply it by `faceDirection` or negate it (doing so flips grazing/back-face shading upside down).
- **`MeshBasicMaterial` omits `objectNormal`**: `objectNormal` is only declared on `MeshBasicMaterial` when `#if defined(USE_ENVMAP) || defined(USE_SKINNING)` is active; guard normal-reading hooks or skip on unlit `MeshBasicMaterial` (`applyJointedGrout` / `applyWeatherStreaks` guard this).

## 11. `WebGLShadowMap.js` Side Flipping & Hardware `gl_FragDepth`

- **Shadow culling flip**: `WebGLShadowMap.js` flips `THREE.FrontSide` `MeshStandardMaterial` shadow passes to `BackSide` (`renderSingleSided`) unless `material.shadowSide = THREE.DoubleSide` is set (critical for thin/open walls and doors).
- **Hardware depth comparison**: All Three.js r187 shadow types (including `PointLight` `CubeDepthTexture`) compare hardware `gl_FragDepth` rather than RGBA-packed distance.

## 12. `SkinnedMesh` `bindMatrixInverse` & Rocketbox `0.01` `Bip01` Scale

- `SkinnedMesh` recomputes `bindMatrixInverse` inside `updateMatrixWorld(true)` — calling `updateWorldMatrix(true, false)` leaves `bindMatrixInverse` stale!
- Microsoft Rocketbox rigs carry a `0.01` `Bip01` scale with `bindMatrix = I`; compute bone/world transforms using the skin-to-world similarity matrix `M_k` (`real-actor/ik` handles this).

## 13. GLSL ES 3.00 Undefined Behavior (§8.2 / §8.3) & FFmpeg `libx264` Range

- **GLSL ES 3.00 §8.2 (`pow`)**: `pow(x, y)` is undefined when `x < 0` (or `x == 0 && y <= 0`) — produces NaNs/black squares on Windows ANGLE/NVIDIA. Always clamp `pow(max(x, 0.0), y)` or `pow(max(x, 1e-5), y)`.
- **GLSL ES 3.00 §8.3 (`smoothstep`)**: `smoothstep(edge0, edge1, x)` is undefined if `edge0 >= edge1`. Keep `edge0 < edge1` (use `1.0 - smoothstep(lo, hi, x)` to invert).
- **FFmpeg `libx264` TV range**: `-x264-params` requires `fullrange=off` paired with `-color_range tv` (passing `range=tv` inside `-x264-params` is invalid/ignored by libx264).
