# CG, VFX & Real-Time PBR Lighting Rules

Actionable rules distilled from Chris Brejon (*CG Cinematography*), Jeremy Birn (*Digital Lighting & Rendering*), Sharon Calahan (Pixar SIGGRAPH Course #30), James Gurney (*Color and Light*), Sebastien Lagarde (*Moving Frostbite to PBR*), Marmoset PBR Guide, CAVE Academy, and Don McCurdy.

## 1. Color Management, Scene-Linear & EV100 Exposure

- **Linear math + picture formation**: All lighting, shadows, IBL, and bloom run in linear HDR. Color textures (`map`, `emissiveMap`, `sheenColorMap`) use `THREE.SRGBColorSpace`; data textures (`roughnessMap`, `metalnessMap`, `normalMap`, `aoMap`) use `THREE.NoColorSpace`.
- **AgX Base vs Look**: Three.js `AgXToneMapping` is Blender's low-contrast AgX Base. Punch belongs in post-tonemap grading (`agxLook: "punchy"` or `adjust.json`), NEVER in cranked lights or clipped textures.
- **Additive Linear Bloom**: `post.ts` uses `BlendFunction.ADD` with post-exposure threshold scaling (`threshold / exposure`). Keep `luminanceThreshold >= 2.5` (`2.8` in `photoreal`) and `intensity <= 0.25` so only genuine emitters and specular glints bloom.
- **Stops & EV100 Math**:
  - `exposure_new = stopsToExposure(stops, base)` (`base * 2^stops`: `+1 stop = 2x`, `-1 stop = 0.5x`).
  - Adjust global shot brightness with per-key `exposure` instead of piling on lights or breaking quadratic decay.

## 2. PBR Material & Albedo Discipline

Breakage in PBR materials reads instantly as plastic, chalk, or glowing cardboard.

| Material Class | `metalness` | Safe sRGB Albedo (`color`) | Linear Albedo | Safe `roughness` Floor | Extra Real-Time Notes |
| --- | --- | --- | --- | --- | --- |
| Matte Plaster / Concrete / Paper | `0` | `#606060`–`#d8d8d8` (96–216) | `0.12–0.70` | `0.72–0.90` | Never `#ffffff` (`>216` sRGB clips/blooms under AgX) |
| Charcoal / Dark Asphalt / Night Prop | `0` | `>= #282828` (40) | `>= 0.021` | `0.55–0.85` | Wet asphalt drops roughness to `0.15–0.35`; never `#000000` |
| Cloth / Fabric | `0` | `35–210` sRGB | `0.02–0.65` | `0.78–0.92` | `dressPerson` adds fabric `sheen: 0.25`, `diffuseRoughness: 0.50` |
| Human Skin | `0` | Natural tone map | `0.08–0.55` | `0.52–0.62` | `dressPerson` sets floor `0.58`, `sheen: 0.18`, `diffuseRoughness: 0.35`, `specularIntensity <= 0.35` |
| Hair / Brows / Lashes | `0` | Natural tone map | `0.02–0.35` | `0.58–0.68` | `dressPerson` sets floor `0.62`, `alphaToCoverage: true, alphaTest: 0.35` (MakeHuman) / `alphaTest: 0.55` (Rocketbox); `alphaHash: true` is opt-in via `look.cutoutMode: "alphaHash"` |
| Eyes / Cornea | `0` | Iris map | — | `<= 0.08` | `dressPerson` sets `clearcoat >= 0.9`, `clearcoatRoughness <= 0.05` for crisp catchlights |
| Varnished Wood / Painted Metal | `0` | `40–210` sRGB | `0.02–0.65` | `0.25–0.45` | Painted metal is dielectric (`metalness = 0`, F0 `~4%`) |
| Bare Metal (Steel/Chrome/Gold) | `1` | `180–255` sRGB | `0.50–1.00` | `0.02–0.45` | Dark-looking metal is high roughness or dirty dielectric coat |
| Architectural Glass | `0` | Near white/tint | `0.85–0.98` | `0.02–0.12` | Use `transmission > 0` with `transparent: false` (never combine both!) |

**GLB & Actor Hygiene**:
- Third-party GLBs frequently ship with baked structural `emissive`, `KHR_materials_unlit`, or mirror `roughness: 0`. Always pass `{ sanitize: true }` or `{ sanitize: DEFAULT_REAL_SANITIZE }` to `loadModel` (or call `sanitizeMaterials`).
- Never leave `new THREE.MeshStandardMaterial({ color: 0xffffff })` or `0x000000` on opaque scene geometry (`bun run check` flags both).

## 3. Light Physics, Inverse-Square Law & Units

- **Three Light Categories (Brejon Ch4)**: Natural (sun/sky/moon), Practical (fixtures/windows/screens), Dramatic (key/wrap/bounce/kicker/volumetrics).
- **Inverse-Square Decay (`decay = 2`)**: Never set `decay = 0` or `1`. Distance shapes depth: close light = rapid falloff = isolated moody pools; distant light = gentle falloff = compressed broad space.
- **Units (`Point`/`Spot` vs `Area`)**:
  - `point` and `spot` use **candela** (typically `4–25` indoors, `40–140` streetlamps).
  - `area` (`THREE.RectAreaLight`) uses **nits (`cd/m²`)**, typically **`1–12`** indoors (`L_nits = lumens / (width * height * PI)`). Passing `100` to an `area` light blows out the room (`bun run check` warns at `> 25`).
- **PointLight Hotspot Law (`I / d²`)**: A `PointLight` placed `0.1m` from a ceiling (`intensity = 4`) delivers `4 / 0.01 = 400` irradiance -> instant white bloom blob! Always keep `PointLight` clearance `>= 0.45 m` from ceilings/walls, or replace ceiling lights with downward `kind: "area"` panels.

## 4. Shadow Mapping & Soft Sun Penumbra

- **Texel-Scaled Bias (`computeDirectionalShadowBias`)**:
  - `texel = (2 * shadowExtent) / mapSize`
  - `normalBias = clamp(1.25 * texel, 0.001, 0.08)` for `extent > 2` (or macro floor `0.0002` when `extent <= 2`)
  - `bias = -clamp(0.025 / (far - near), 0.00008, 0.0012)` for `extent > 2` (or macro floor `-0.000005` when `extent <= 2`; avoid `< -0.002` peter-panning)
- **Tight Frustum**: `templates/real-film` follows the view by itself (`followSunShadow`), so set no `shadowExtent` there; a film that pins one keeps it `<= 36 m` (`<= 12–18 m` for tight character/room scenes) tracking the camera `lookAt`.
- **Soft Sun (`0.53°`)**: Multi-sample renders pass `SubFrameSample` to `softenSunShadow` automatically inside `lookdev.updateLighting`.
- **RectAreaLight casts ZERO shadows**: Every room lit by `area` ceiling panels MUST include 1 shadow-casting directional `key` or `spot` + N8AO so props and feet stay grounded.

## 5. Painterly Light, Bounce & Lookdev Calibration

- **Gurney Form Principle**: Highlight -> Light halftone -> Dark halftone (raking angle reveals texture) -> Terminator -> Core shadow -> Reflected bounce light -> Occlusion shadow. **Do not over-fill and erase the core shadow.**
- **Warm/Cool Polarity**: Warm key -> cool shadow/sky bounce (`sun-sky`); cool key -> warm interior bounce (`office-cool-warm`). Assign one temperature family per side so opposite lights never neutralize into flat gray mud (`KELVIN_PAIRS`).
- **Brejon Warm Edge (`warmEdgeLight`)**: Add a soft, shadowless warmer secondary light (`-1.5 stops`, `+22°` offset, `-8°` elevation) past the sun terminator to warm shadow transitions.
- **Architectural Surface Breakup**: Never leave huge empty walls uniformly lit. Break flat planes with `SpotLight` gobos (`"window" | "blinds" | "foliage" | "grate" | "ies-cone" | "ies-wallwash" | "soft-spot"`), practical pools, or `createCausticsPlane`.
- **Cloudy-Day & Isolation Test**: Temporarily disable the sun/key; remaining sky/bounce/practicals must still read cleanly. Toggle each light individually; delete any light whose removal barely changes the frame.
- **18% Gray & Chrome Calibration (`createLookdevBalls`)**: Drop the `#767676` matte (`r=0.85, m=0`) and `#e0e0e0` chrome (`r=0.02, m=1`) calibration spheres into any test still to verify key direction, contrast ratio, exposure, and IBL reflections immediately.
- **Character Eyes & Dark Skin**: Corneas (`r <= 0.08`, `clearcoat >= 0.9`) catch natural specular eye-lights unless the character is dead/defeated. Dark skin tones separate through controlled specular kickers and warm/cool rims, never by raising diffuse albedo unnaturally.
