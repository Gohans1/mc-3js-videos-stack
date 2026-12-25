# kevintngo/vfx-forge

1. **Verdict:** `take parts`. The most promising explosions, smoke and lightning in this survey, but judged from its own stills only: it did not run on this PC.
2. **What it is:** fifteen short effect scenes in one web page, with a real gas simulation on the GPU, ray-marched smoke and its own small renderer. No three.js.

## What we take

| Part | Upstream paths | Goes to | Why |
| --- | --- | --- | --- |
| Gas simulation: fuel burns to heat, soot and flame, hot gas rises and curls | `engine/05_fluid.js` `Fluid`, `makeGrid` | new `packages/film-stage/src/gas/solver.ts` as WGSL compute | Smoke that rolls and folds because it is computed, not noise in a box. |
| Smoke and fire drawing: self-shadow, glow through soot, fine detail carried along by the flow | `engine/06_volume.js` `VolumeRenderer`, `FX.glsl.flame`; the light and radiance passes at the end of `05_fluid.js` | `packages/film-stage/src/gas/volume.ts`, shared with `vdb.ts` | One volume renderer for simulated and imported smoke. |
| Recipes: fuel blast, dirt plume, coloured smoke, fire, mist | `SOURCE` and `MEDIUM` in `effects/explosion.js`, `meteor.js`, `smoke.js`, `fire.js`, `water.js` | `packages/film-stage/src/gas/recipes.ts` | Numbers somebody already tuned. |
| Lightning: branching bolt with flicker and light on cloud and rain | `effects/lightning.js` `buildBolt`, `buildDendrite` | `createElectricalArc` in `volumetric-fx.ts` | Ours is a short electric arc, not a storm strike. |
| Water column from an underwater blast | `effects/water.js` `WATER_UPDATE`, `SPRAY_UPDATE`, mist recipe | `createWaterSplashes` in `particles.ts` | Our splashes are drops only. |
| Blast details: light on the ground, shock ring, sparks with motion blur, flying fragments | `effects/explosion.js` `SPARK_UPDATE`, `EMBER_UPDATE`, `GRIT_UPDATE`; `engine/07_geometry.js` `Particles` | `packages/film-stage/src/gas/blast.ts` | What makes a blast feel heavy. |

It **replaces** `createVolumetricExplosion` (`volumetric-fx.ts`). `vdb.ts` keeps its loader and loses its own ray march. Small flames come from `maxliebscher__FireyJS.md`, which needs no simulation; use this solver only when smoke or a blast is the subject.

## How it fits a timeline

The simulation steps forward at a fixed 60 Hz, so frame 300 needs frames 0 to 299 first. Upstream restarts and replays when you jump back. We need a bake:

- An offline step runs the solver once and stores density, heat and flame per film frame. The film reads two frames and blends.
- A grid of 128 × 128 × 112 has 1.8 million cells. Three channels at one byte are 5.5 MB per frame, or 1.5 GB for 9 seconds at 30 fps before compression. Most cells are empty, so blocks must be stored sparsely. **Measure the real size first; it decides whether this works.**
- For the preview, a coarse grid and a few key frames are enough.

## What we leave out

- **Sky, terrain, rocks, plants and sea** (`engine/11` to `17`): thousands of lines tied to its renderer. The water and sky survey, GeoloJS and ProcThreeTree are better matches.
- **Portal, shield, teleport, warp, frost, beam, black hole, dancing swords:** fantasy scenes, 4,400 to 6,800 lines each, one-off. Ideas for a film that needs one, not parts. `shader-art-coding` already has a black hole.
- Its renderer, camera, post-processing, page and `tools/render.mjs`.

## Weight

- Clone 14 MB without history; 95,000 lines in total, of which the parts above are about 3,000 plus the recipes. No dependency.
- GPU memory for a 128 × 128 × 112 grid: about 250 MB, calculated from its texture list.
- Upstream claims 8 to 13 ms per frame for its worlds on an Apple M5 Max at 1280 × 720.
- GPU time on the RTX 3060: not measured, see Evidence.

## Fit

- **Licence:** MIT, © 2026 Kevin Ngo. No picture or model files; everything is computed.
- **WebGPU:** no, WebGL 2 with GLSL. The solver becomes compute shaders with real 3D textures, which removes its trick of packing slices into one flat picture. This is the largest port in this survey.
- **Pure function of time:** after the bake, yes. **Seeds:** fixed steps and seeded random numbers; no `Math.random` in `engine` or `effects`.
- **Windows:** it starts, but no effect became ready on this PC. **Alive:** new (2026-12-22), one author.

## Evidence

Read `engine/05`, `06`, `07`, `09`, `docs/ENGINE.md`, `docs/WORLD.md`, `tools/render.mjs` and the set-up of eight effects.

**It did not run here.** On the RTX 3060 with Chrome on Windows, `tools/render.mjs` was tried under the GPU lock for explosion, smoke, lightning, water and fire at 1280 × 720, and for explosion at 640 × 360, one sample, low quality. Each try got 8 to 10 minutes and produced no picture: the page never became ready. Log: `E:\mc-webgpu\scratch\refs\refs-nature-vfx\vf2.log`. The cause is not known; very slow shader compilation through Direct3D is a guess. The author's tool sets a graphics backend only for macOS, and the claims are from a Mac.

What we judged are the author's stills in `renders/stills/`: `E:\mc-webgpu\scratch\refs\refs-nature-vfx\sheets\forge.jpg`. Explosion, coloured smoke, lightning and the water column look close to photographs. They may be chosen moments, and motion is unseen.

## Following upstream

- Repository https://github.com/kevintngo/vfx-forge, branch `main`, commit `52b2b79fe2ae3464f216405b782e8b49acbca236`, 2026-12-21T21:42:39-08:00, no release.
- Solver, volume and recipes would be **adapted** to WGSL; the bake is ours.
- Read updates: `git diff 52b2b79fe2ae3464f216405b782e8b49acbca236..HEAD -- engine/05_fluid.js engine/06_volume.js engine/07_geometry.js effects/explosion.js effects/meteor.js effects/smoke.js effects/fire.js effects/water.js effects/lightning.js`
- Check: bake twice and compare hashes; total smoke must fall slowly and never jump (upstream's `stats()` prints it); compare our blast with `renders/stills/explosion.jpg`.
