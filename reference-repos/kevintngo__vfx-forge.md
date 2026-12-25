# kevintngo/vfx-forge

1. **Verdict:** `take parts`: ideas for what surrounds a blast and for a water column. Its gas solver is a reserve. Judged from its own stills only: it did not run on this PC.
2. **What it is:** fifteen short effect scenes in one web page, with a real gas simulation on the GPU, ray-marched smoke and its own small renderer. No three.js.

## What we take

| Part | Upstream paths | Goes to | Why |
| --- | --- | --- | --- |
| Blast details: light on the ground, shock ring, sparks with motion blur, flying fragments | `effects/explosion.js` `SPARK_UPDATE`, `EMBER_UPDATE`, `GRIT_UPDATE`; `effects/meteor.js`; `engine/07_geometry.js` `Particles` | `createVolumetricExplosion` in `volumetric-fx.ts` | What makes a blast feel heavy. `createVolumetricExplosion` has a noise ball, a ring and embers, but no light on the ground and no debris. Debris, sparks and dust exist apart from it, as presets of `createParticleEmitter`; use those first. |
| Water column from an underwater blast | `effects/water.js` `WATER_UPDATE`, `SPRAY_UPDATE` | a blast mode beside the small splash of `createWaterSplashes` in `particles.ts` | Ours is a stone dropped in water: 2.8 m/s, drops of 3 to 9 mm, one solid jet. A blast needs a column metres high, of many thin jets. The small splash stays. |
| **Reserve:** gas simulation, smoke drawing and recipes | `engine/05_fluid.js`, `engine/06_volume.js`, `effects/smoke.js`, `effects/fire.js` | `packages/film-stage/src/gas/` | Only if Baku's smoke files cannot be used. |

Both ideas extend our functions. Nothing is replaced until a side-by-side picture says so. Small flames come from `maxliebscher__FireyJS.md`.

**Who owns the rest.** Simulated smoke and fire: `baku-sims` in refs-tools, played by `vdb.ts`. Lightning: `storm` in refs-water-sky. The first version of this file said that we only have a short electric arc. That was wrong: `createStormLightning` in `day-night.ts` draws a branching bolt with 2 to 4 flashes and thunder delay. `buildBolt` and `buildDendrite` in `effects/lightning.js` may serve as a second look at the path.

## One frame alone

**The two ideas:** upstream moves its particles forward step by step and lets the gas carry them. Ours are worked out from birth time, start speed, gravity and drag, so any frame can be drawn alone, in the same pass. Cost not measured.

**The reserve:** the simulation steps forward at a fixed 60 Hz, so frame 300 needs frames 0 to 299 first. Upstream restarts and replays when you jump back. We would need a bake:

- An offline step runs the solver once and stores density, heat and flame per film frame. The film reads two frames and blends.
- A grid of 128 × 128 × 112 has 1.8 million cells. Three channels at one byte are 5.5 MB per frame, or 1.5 GB for 9 seconds at 30 fps before compression. Most cells are empty, so blocks must be stored sparsely. **Measure the real size first; it decides whether this works.**
- For the preview, a coarse grid and a few key frames are enough.

## What we leave out

- **Sky, terrain, rocks, plants and sea** (`engine/11` to `17`): thousands of lines tied to its renderer. The water and sky survey, GeoloJS and ProcThreeTree are better matches.
- **Portal, shield, teleport, warp, frost, beam, black hole, dancing swords:** fantasy scenes, 4,400 to 6,800 lines each, one-off. Ideas for a film that needs one, not parts. `shader-art-coding` already has a black hole.
- **Autocannon** (`effects/autocannon.js`): `already have`. A firing loop with muzzle flash, brass and chipped plates, tied to its own scene. `gunfire.ts` (`createTracers`, `createCasings`) and `createMuzzleFlash` give the same parts for any shot. Compared by reading, not by picture.
- Its renderer, camera, post-processing, page and `tools/render.mjs`.

## Weight

- Clone 14 MB without history; 95,000 lines in total, of which the parts above are about 3,000 plus the recipes. No dependency.
- GPU memory for a 128 × 128 × 112 grid: about 250 MB, calculated from its texture list.
- Upstream claims 8 to 13 ms per frame for its worlds on an Apple M5 Max at 1280 × 720.
- GPU time on the RTX 3060: not measured, see Evidence.

## Fit

- **Licence:** MIT, © 2026 Kevin Ngo. No picture or model files; everything is computed.
- **WebGPU:** no, WebGL 2 with GLSL. The solver becomes compute shaders with real 3D textures, which removes its trick of packing slices into one flat picture. This is the largest port in this survey.
- **Seeds:** fixed steps and seeded random numbers; no `Math.random` in `engine` or `effects`.
- **Windows:** it starts, but no effect became ready on this PC. **Alive:** new (2026-12-22), one author.

## Evidence

Read `engine/05`, `06`, `07`, `09`, `docs/ENGINE.md`, `docs/WORLD.md`, `tools/render.mjs` and the set-up of eight effects.

**It did not run here.** On the RTX 3060 with Chrome on Windows, `tools/render.mjs` was tried under the GPU lock for explosion, smoke, lightning, water and fire at 1280 × 720, and for explosion at 640 × 360, one sample, low quality. Each try got 8 to 10 minutes and produced no picture: the page never became ready. Log: `E:\mc-webgpu\scratch\refs\refs-nature-vfx\vf2.log`. The cause is not known; very slow shader compilation through Direct3D is a guess. The author's tool sets a graphics backend only for macOS, and the claims are from a Mac.

What we judged are the author's stills in `renders/stills/`: `E:\mc-webgpu\scratch\refs\refs-nature-vfx\sheets\forge.jpg`. Explosion, coloured smoke, lightning and the water column look close to photographs. They may be chosen moments, and motion is unseen.

## Following upstream

- Repository https://github.com/kevintngo/vfx-forge, branch `main`, commit `52b2b79fe2ae3464f216405b782e8b49acbca236`, 2026-12-21T21:42:39-08:00, no release.
- Blast details and water column are **ideas**. The reserve would be **adapted** to WGSL.
- Read updates: `git diff 52b2b79fe2ae3464f216405b782e8b49acbca236..HEAD -- engine/05_fluid.js engine/06_volume.js engine/07_geometry.js effects/explosion.js effects/meteor.js effects/smoke.js effects/fire.js effects/water.js`
- Check: shuffled frames equal ordered frames. For the reserve: bake twice and compare hashes; total smoke must fall slowly and never jump (upstream's `stats()` prints it); compare our blast with `renders/stills/explosion.jpg`.
