# maxliebscher/FireyJS

1. **Verdict:** `take parts`. The best fire in this survey for everything from a match to a campfire, and for embers, lava and hot metal.
2. **What it is:** a three.js library of fire made from the time value alone: flames cut into slices and integrated in a shader, glowing charcoal, lava, hot metal, sparks and jet exhaust.

## What we take

| Part | Upstream paths | Goes to | Why |
| --- | --- | --- | --- |
| Flames: match, lighter, candle, lamp, torch, campfire, stove, gas ring, wall | `src/fire.js` `createFire`; `src/flame-field.js` `flameBody`; `src/volume.js` `makeVolume`; `src/combustion.js` `createFuelField`, `splitAt`; `src/presets.js`, `src/field.js`, `src/wicks.js` | new `packages/film-stage/src/fire/` | Attached flame base, tongues that split and die, blue root, correct brightness from any side. Ours are cards (`createFlame`), a noise box (`createVolumetricFire`) or ray-marched layers (`createCampfire`). |
| Embers, burning logs, ash bed | `src/charcoal.js` `prepareCarbon`, `hearth`; `src/hearths.js`; `src/charcoal.webp` | `packages/film-stage/src/fire/embers.ts`; used by `createCampfire` in `packages/film-props/src/outdoor-kit.ts` | Holds up in a full-frame close shot. We have charred logs and glowing coals (`createBurningLogMaterial`, `createCoalBedMesh`); these must beat them. |
| Lava flow and magma pool | `src/lava.js` `createLava`; `src/lava-field.js`; `src/channel.js` | `packages/film-stage/src/fire/lava.ts` | Ours is `WATER_PRESETS.lava` in `surfaces.ts`: moving water with an orange glow, without crust or cooling. It goes when this wins. |
| Hot metal: heating, cooling, temper colours, poured metal | `src/thermal.js` `createThermalBody`, `sampleThermalColor`; `src/hot-metal.js` `billet`, `pouringMetal` | `packages/film-stage/src/fire/hot-metal.ts` | We have blackbody colour helpers and heaters of one fixed glow in the buffet. Nothing heats up or cools down. |
| Jet and rocket exhaust with shock diamonds | `src/exhaust.js`; `src/combustion.js` `jetSupply` | `packages/film-stage/src/fire/exhaust.ts` | Ours is `FLAME_PRESETS.thruster` in `surfaces.ts`: crossed cards without shock diamonds. The heat shimmer in `post-optics.ts` stays. |
| Sparks and light smoke belonging to these fires | `src/particles.js` `createParticles`, `makeCloud` | same folder | They share the fire's draft, so they rise with it. |

Each part also needs its helpers `src/math.js`, `src/shader.js` and `src/batch.js`. `src/workshop.js` (plain CG props) is replaced by ours.

**After a side-by-side picture has shown that it is better,** it replaces `createFlame`, `FLAME_PRESETS` and `WATER_PRESETS.lava` (`film-stage/src/surfaces.ts`), the flame meshes inside `createCampfire` and `createFlickeringCandles`, and `createVolumetricFire` (`film-stage/src/volumetric-fx.ts`) for small fires. Until then the old code is what the port must match. Then delete it; do not keep both. The four grill flames of the buffet (`grand-buffet/sets/kitchen.ts`) use `createFlame` and change with it. `wildfire` is a large fire: its users get `createVolumetricFire` until `baku-sims` has a better one. All users are listed in [refs-nature-vfx.md](../docs/port/refs/refs-nature-vfx.md#who-uses-what-would-be-replaced).

## What we leave out

- **The WebGL half.** `src/shader.js` writes each effect in a small common language and turns it into GLSL or WGSL. Keep only the finished WGSL.
- **Sound** (`src/sound.js`, `src/acoustics.js`): synthesised. This repository uses recorded sound.
- **Forest fire, city fire and pyroclastic flow** (`src/area.js`, `src/ash-flow.js`, `src/spread.js`): fine flames, but in the live demo the forest, the town and the ash cloud read as computer graphics. Large smoke belongs to `baku-sims` in refs-tools.
- **Fixtures, anvil, crucible, stands, rocket engines** (`src/fixtures.js`, `src/metalwork.js`, `src/propulsion.js`): plain CG props. Use scanned or our own props around the fire.
- `src/host.js` and the demo UI.

## Weight

- Clone 65 MB without history, mostly demo media. Source: 9,768 lines of JavaScript, the files directly in `src/`.
- Measured with `bun build --minify`, three.js left out: whole library 293 kB (121 kB gzip); `fire.js` alone 85 kB (35 kB); `volcanic.js` 134 kB (55 kB); `thermal.js` 8 kB (3 kB). `charcoal.webp` 406 kB, `steel.webp` 136 kB.
- CPU, measured here: the fuel field at 30 × 42 × 30 cells takes 0.92 ms per frame.
- GPU cost on the RTX 3060 was **not** measured. Upstream claims a steady 30 fps at 1080p on an RTX 3080 laptop; that is a claim. Our films render offline, so this matters for the preview only.
- No dependency except three.js (declared range `>=0.185.1 <0.188`).

## Fit

- **Licence:** MIT, "Copyright (c) 2026 Max Liebscher and FireyJS contributors". The six source pictures were generated with an image model and are given under MIT, as `docs/design.md` says. Before landing `charcoal.webp`, consider a CC0 scan in its place, so that no generated picture enters the repository.
- **WebGPU:** native path with WGSL; the live demo ran on it here.
- **One frame alone:**
  - Flames, sparks, embers and exhaust: yes, `update(seconds)` takes absolute seconds. The fuel field was the same in any order (tested).
  - Wind: no. `windHistory` in `src/math.js` remembers changes. The same moment gave 0.467 after playing and 0.6 when opened directly (tested). Ours reads the shared `wind.ts`.
  - Lighting and putting out: must be times given by the shot.
  - Hot metal (`src/thermal.js`): steps forward. Bake a small table for each shot; a 20 s track takes 0.15 ms (measured).
  - Lava (`src/lava.js`): steps forward, with steps that depend on how often it is called. At most 1,200 steps for one call, so a jump of more than 80 s uses coarser ones. Bake the same kind of table with a fixed step. Cost not measured.
- **Seeds:** `seed` option; no `Math.random`, `Date.now` or `performance.now` in `src`.
- **Windows:** yes. **Alive:** very; first published this month and still 0.x, so expect API changes. That is a reason to adapt the parts and not to depend on the package.

## Evidence

Read `src/`, `docs/design.md`, `docs/rendering.md`. Ran `cpu.mjs` (fuel field seek test). Opened 15 scenes of the hosted demo with the WebGPU path on the RTX 3060, Chrome 158, 1600 × 900: `E:\mc-webgpu\scratch\refs\refs-nature-vfx\sheets\live-f1.jpg` and `shots\f-*.png`.

Judged by eye: ember bed, gas ring, lava, magma, match flame and engine plumes are near photoreal. The campfire is good at medium distance. The torch is good but a little stringy. The candle flame is good, its wax is not.

## Following upstream

- Repository https://github.com/maxliebscher/FireyJS, branch `main`, commit `96dcbcbe48241fcd2c877cfee1449dab2148247b`, 2026-12-24T19:36:08+01:00, package version 0.2.0, no release.
- All parts above would be **adapted**: WGSL only, wind as a function of time, no sound, TypeScript handles in our style.
- Read updates: `git diff 96dcbcbe48241fcd2c877cfee1449dab2148247b..HEAD -- src/fire.js src/flame-field.js src/volume.js src/combustion.js src/presets.js src/field.js src/wicks.js src/hearths.js src/shader.js src/charcoal.js src/lava.js src/lava-field.js src/channel.js src/thermal.js src/hot-metal.js src/exhaust.js src/particles.js src/math.js src/batch.js`
- Check for our version: render one frame at t = 5 directly and again after playing 0 to 5; both files must be identical. Then compare against upstream's `?scene=embers&t=16&gpu` and `?scene=match&t=2&gpu` views.
