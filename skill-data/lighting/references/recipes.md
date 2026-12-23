# Scene Archetype Recipes & Channel Benchmarks

Verified recipes built from the repo's 7 `photoreal-*` presets, `computeUpstageRig`, `createMotivatedPractical`, `sunStateAt`, `setupIndoorGI`, and the channel's proven real-film benchmarks.

## Proven Channel Visual Benchmarks

- **`films/speed-cushions-real` (630K+ views — Daytime Outdoor Gold Standard)**:
  - Single dominant sun key (`intensity: 3.2`, `#fff1dc`, `4:1` ratio vs `environmentIntensity: 1.0`), zero synthetic fill/rim.
  - Opening hero framing sits at `deltaAz = -77°..-92°` (**upstage cross-side key**).
  - `shadowMapSize: 4096`, sun shadow window kept on `lookAt` (that film pinned `shadowExtent: 36`; `templates/real-film` now fits it itself), subtle `exp2` fog (`0.0018`), and post-tonemap display punch (`adjust.json` `contrast: 24, blacks: -24, highlight: -14, saturation: 16, clarity: 18, vignette: 12` or `agxLook: "punchy"`).
- **`films/escape-thief` (Night Street Pool-Hopping Benchmark)**:
  - Silvery-cool low raking moon (`#f0f5ff`, `elevation: 17°`, `intensity: 1.42`, `environmentIntensity: 0.5`), zero fake cyan wash (`p05 = 2.75, p10 = 3.92`).
  - Downward sodium streetlamp `SpotLight` pools (`#ffb468`, `angle ~1.15 rad`, `penumbra: 0.7`) alternating with dark troughs against cool `#eef7ff` store windows (**Salt & Pepper** + **Pool Hopping**).
  - Indoor room switch ramps cleanly over `0.15s` at `t=18.788s` (`0 -> 14`).

## 1. Sunlit Outdoor / Golden Hour / Overcast

- **Presets**: `photoreal-sunlit` (`5400K` crisp day, `4:1`), `photoreal-golden-hour` (`3400K`, `el: 14°`, `env: 0.75`), `photoreal-overcast` (`6400K`, `shadowRadius: 3.5`, `env: 1.05`).
- **Sky rule**: Always load HDRI via `loadSky(renderer, url, { backdrop: "grounded" })` (`sun: "auto"` default strips hard sun spike so `lights.json` key is the only sun). Use `backdrop: "sphere"` on `_puresky` HDRIs under custom ground.
- **Shadow window**: `templates/real-film` follows the view by itself (`followSunShadow`, one size per shot), so set no `shadowExtent` and use `shadowMapSize: 4096`; a film that pins one (macro close-ups) keeps it `<= 36 m` and calls `lookdev.trackShadowTarget(camTarget)` itself.
- **CLI quick setup**:
```bash
bun run film lights preset preset=photoreal-sunlit applyState=true at=0
bun run film lights upstage at=0 side=right pattern=upstage ratio=4 pair=sun-sky warmEdge=true
```

## 2. Luxury Bright Office (Zero Milky Glare)

- **Preset**: `photoreal-office` (`env: 0.14`, `ambientIntensity: 0`, `key: 1.4` soft shadow caster).
- **Why old rooms looked milky**: Ceiling `PointLight`s `< 0.45 m` from ceiling, `environmentIntensity: 1.0` HDRI sky leak, `bloom` threshold `1.2`, `#ffffff` paper/wall albedos, and `> 8` stacked practicals.
- **Fix**:
  1. Replace ceiling `PointLight`s with 1–2 downward `ceiling-panel` `area` lights (`nits 3–6`), plus optional `window-portal` with `gobo: "blinds"` or `"window"` (watch `<= 2` active shadow spots for WebGL2 16-sampler limit).
  2. Keep 1 shadow-casting directional `key` (`intensity: 1.2–1.6`) so desks and chairs never float.
  3. Apply target room lights first, hide actors/moving doors, then run `setupIndoorGI(renderer, scene, { center, size, inset: 0, reflection: center, hide: [actor] })` (or outward padding — never `inset > 0`, which causes Three.js r187 `isInsideLightProbeGrid()` dark tide-line seams) so polished mahogany/metal/glass reflects the real office instead of outdoor blue sky.
  4. Keep paper/wall diffuse albedos `<= #d8d8d8` and load props via `loadRealModel` (`DEFAULT_REAL_SANITIZE`).
- **CLI quick setup**:
```bash
bun run film lights preset preset=photoreal-office applyState=true at=0
bun run film lights practical.carry at=0 kind=ceiling-panel id=office-panel-1 practicalAt=[0,2.7,0] width=2.4 height=1.2 kelvin=4800 intensity=4.5
```

## 3. Narrow Interior / Corridor / Apartment

- **Preset**: `photoreal-corridor` (`env: 0.10`, soft overhead shadow key `0.9`).
- **Thin-wall & bleed guards**:
  - Aim `area` ceiling tubes straight down (`[0, -1, 0]`) — never tilt `area` panels horizontally across thin `0.1 m` corridor walls (infinite front hemisphere bleeds into adjacent rooms).
  - Keep `setupIndoorGI` / `bakeBounceLight` at `inset: 0` (or slight outward padding; `spacing: 1.0–1.5`, `cubemapSize: 8–16`, `bounces: 1–2`, `plainSurfaces: true`) — Three.js r187 `isInsideLightProbeGrid()` returns `0` bounce outside the probe box, so inward `inset > 0` creates sharp dark seams along walls and floors.
  - Multi-set films: call `roomGI.activate(scene)` / `.deactivate(scene)` on shot cuts so only 1 `LightProbeGrid` is active at once (saves shader loop cost and 1 sampler per grid).
  - Break flat corridor walls with a doorway `spot` using `gobo: "ies-wallwash"` or `"grate"`.

## 4. Dark Interior / Thriller (`8:1` Low-Key)

- **Preset**: `photoreal-thriller-interior` (`env: 0.08`, `negativeFill: true`, `key.enabled: false` ready for motivated carrier).
- **Workflow ("Carry the Lamp")**:
  1. Start with `photoreal-thriller-interior` + `setupIndoorGI` (`environmentIntensity: 0.08–0.12`) so shadows stay in Zone II–III (readable, never crushed `p10 = 0`).
  2. Keep visible practical lamp shades/screens at `emissiveIntensity: 0.9–1.6` and place a `table-lamp`, `window-portal`, or `flashlight` via `lights.practical.carry` aimed at the subject's upstage side.
  3. Add subtle `exp2` haze (`density: 0.015–0.025`) only against dark backgrounds for depth separation.
```bash
bun run film lights preset preset=photoreal-thriller-interior applyState=true at=0
bun run film lights practical.carry at=0 kind=table-lamp id=desk-lamp practicalAt=[-1.2,1.1,0.4] subjectPos=[0,1.4,0] kelvin=2700 intensity=4.5 castShadow=true
```

## 5. Wet Neon & Sodium Night Street (`escape-thief` Style)

- **Preset**: `photoreal-night-street` (`env: 0.25`, cool silvery moonlight `#8ab0e0` / `6400K`, `fog exp2 0.012`).
- **Rules**:
  - Never wash the alley in flat cyan (`ambient/env >= 0.6` turns shadows muddy gray `p05 > 14 IRE`). Keep floor `p05` around `2–8 IRE`.
  - Space downward `street-lamp` `spot` pools (`2400–2700K`, `angle ~58°`, `penumbra: 0.72`) so characters walk through bright warm pools and dark silhouettes (**Salt & Pepper**).
  - Pair warm sodium pools with cool `5800–6800K` store windows or `neon-sign` `area` lights (`#ff4d94` / `#4de8ff`) — remember `neon-sign` is for signs, never `world.skyColor`.
  - Wet pavement: drop asphalt/stone roughness to `0.15–0.35` (or use `createWetGround`) so practicals reflect as vertical specular ribbons.

## 6. Continuous Day-to-Night Timelapse (`sunStateAt` / `lights.sun-arc`)

Never author manual discontinuous day/night keyframes or key `cut: true` mid-shot (causes lighting teleports):
```bash
bun run film lights sun-arc from=18 to=26 fromHour=14 toHour=22 steps=9 northAzimuth=20
```
- Uses `sunStateAt(hour)` to interpolate azimuth along shortest arc, elevation, blackbody Kelvin (`5600K -> 3100K -> 6500K`), intensity, sky/ground bounce, fog, and exposure smoothly.

## 7. Character Close-Ups, Eye Catchlights & Skin/Cloth

- **Angle**: Shift key upstage `95°–125°` (`elevation: 25°–40°`). Never blast primary key straight overhead (`el > 50°`, raccoon eyes) or flat frontal (`|deltaAz| < 20°`).
- **Catchlights**: `dressPerson` automatically polishes eye corneas (`roughness <= 0.08, clearcoat >= 0.9, clearcoatRoughness <= 0.05`) and adds `sheen` + EON `diffuseRoughness` to MakeHuman skin/cloth (and EON `diffuseRoughness` to Rocketbox merged atlases without washing hair). Ensure an eye-level window/key/soft fill card lands at 10–11 or 1–2 o'clock in the iris on close-ups.
- **Dark skin & dark clothes**: Separate against background with a `135°–165°` motivated rim/kicker and specular highlight control — never lift diffuse albedo unnaturally.
