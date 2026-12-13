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
- When `area` lights (`+2`) + `LightProbeGrid` (`+1`) + `dirShadow` (`+1`) are active (`base 2 + 4 = 6` engine units), you have **at most 4 units left** for shadow-casting practicals + gobos (`1–2` spots max!).
- `lights.ts` pools retired `area` and shadow-casting `spot`/`point` lights with `visible = false` and clears `spot.map = null` so inactive shots pay 0 units.
- Never mount multiple `LightProbeGridWebGL` grids simultaneously — call `indoorGI.activate(scene)` / `.deactivate(scene)` on set switches.

## 2. `scene.environmentIntensity` Silently Overwrites `material.envMapIntensity`

In `three@0.187.0` (`WebGLRenderer`), whenever `material.envMap === null && scene.environment !== null`, the renderer overwrites `m_uniforms.envMapIntensity = scene.environmentIntensity` every frame. Setting `material.envMapIntensity = 1.4` on an object is a silent no-op!
- **Interior fix**: Never rely on per-material `envMapIntensity` to block outdoor sky leaks. Either lower `world.environmentIntensity` (`0.05–0.18`) or swap `scene.environment` per set via `setupIndoorGI` / `bakeSceneProbe` / `createEnvironment(renderer, { preset: "room" })`.

## 3. `BloomEffect` Blend Mode & Threshold Scaling

`postprocessing`'s `BloomEffect` defaults to `BlendFunction.SCREEN`, which in linear HDR before `ToneMappingEffect` subtracts from bright cores and smears milky haze over midtones.
- `post.ts` forces `BlendFunction.ADD`, defaults `photoreal` to `luminanceThreshold: 2.8, intensity: 0.22`, and scales `luminanceThreshold / exposure` inside `post.setExposure(ev)` so lowering exposure does not drop bloom thresholds onto midtone walls.
- Never lower `luminanceThreshold < 2.0` on photoreal scenes (`bun run check` warns).

## 4. `N8AOPostPass` 3x Render-Pass Bomb & Emissives

`N8AOPostPass` defaults `autoDetectTransparency = true`, which traverses the entire scene every frame; any alpha-blended hair/lash material flips `transparencyAware = true` and triggers **2 extra full-scene renders per frame**.
- `post.ts` sets `autoDetectTransparency = false` and `transparencyAware = false` (hair/brows use `alphaHash: true` in `dressPerson`).
- Interior AO works best tight: `aoRadius: 0.45`, `distanceFalloff: 0.85`, `intensity: 1.6` (`photoreal` profile).

## 5. `LightProbeGridWebGL` (`bakeBounceLight`) Traps

- **Thin-wall light leak & black interior probes**: `getLightProbeGridIrradiance` offsets samples by `0.5 * spacing` along normal. Inset bounds `>= 0.25 m` inside walls (`inset: 0.25`), keep `spacing: 1.0–2.0`, `bounces: 1–2`, `cubemapSize: 8–16`.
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
