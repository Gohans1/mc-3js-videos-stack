# IanCadle/Gelatin

1. **Verdict:** `skip`. It covers almost everything a render engine needs, but for each part we would want, three.js or a more proven library fits us better.

2. **What it is.** A complete WebGPU engine written from scratch in JavaScript: scenes, shadows, bounced light, fog, hair, terrain, streaming, physics glue and a path tracer.

3. **What we take.** Nothing directly. The waterfall from Ultra Water uses one small function of it, `fSch` in `src/gpu/pbr-include.mjs`; use three.js's own instead, or keep the notice. The hair light in `src/gpu/strands.mjs` is a second source for the category `hair-light` in refs-tools.

4. **What we leave out.**

   | Part | Upstream | Why not |
   | --- | --- | --- |
   | Breaking solids | `src/geom/hull.mjs`, `voronoiFracture` | It promises closed pieces. We measured 21 of 129 pieces with holes on a ring and 4.45% wrong volume. `@dgreenheck/three-pinata` had none on the same cuts |
   | Path tracer | `src/gpu/pathtrace.mjs`, `scene-buffers.mjs` | No glass, and no lamps other than glowing surfaces and the sky. Needs its own scene format. `three-gpu-pathtracer` reads three.js scenes and does both |
   | Soft occlusion, bounced light, clustered lamps, reflections | `src/gpu/xegtao.mjs`, `ddgi-cascade.mjs`, `gi-probes.mjs`, `shadow-light-grid.mjs` | three.js r187 ships its own versions. See category 6 in `docs/port/refs/refs-engines.md` |
   | Lamp profiles from IES files | `src/gpu/light-cookies.mjs` | `packages/film-stage/src/gobo.ts` has `iesToSpotMap` |
   | Skin blur, hair strands | `src/gpu/ssss.mjs`, `strands.mjs` | `packages/real-actor` has skin, hair and fur. Its hair light is better than ours on paper: three highlights, light passed on between hairs, stored hair depth. `hair-light` in refs-tools owns that subject. No side-by-side was made |
   | Cloth | `src/sim/xpbd.mjs` | Rapier does it, and works with our other physics |
   | Fog in 3D boxes | `src/gpu/froxel-fog.mjs` | Doubtful, listed in the survey |
   | Clustered meshes, streaming, terrain levels | `src/meshlet/`, `src/world/`, `src/gpu/terrain-cdlod.mjs` | Made for open-world games. Our frames are drawn offline |
   | Colour-difference check against a path tracer | `scripts/verify-pathtrace-oracle.mjs` | Good habit, no need for its code. Run without a graphics card, the script only compares a picture with itself |

5. **Weight.** Clone 20 MB. Using it would add a second renderer and scene format.

6. **Fit.** Code MIT with a `NOTICE` for borrowed parts (MIT and Apache-2.0). Nothing is taken. WebGPU. It has seeds and tests. Created on 2026-12-13, 82 stars: too young to depend on.

7. **Evidence.** Read at the commit below: the files above. `voronoiFracture` was run in Node and Bun on a wall, a ring and a hollow vase; every count and volume is in `docs/port/refs/refs-engines.md`, category 3. Its path tracer was read, not run. Its demo "Beacon Cove" was run in our browser session: the counter showed 56 frames a second with 990,000 triangles, and the picture looks like a toy world, not like film. The other folders were read by their opening notes only.

## Following upstream

- `https://github.com/IanCadle/Gelatin`, branch `main`, commit `afe7b618dd68ed2f199fd55ac905035bc4973d23`, 2026-12-24. This commit is release v1.9.0, npm `@gelatin/engine` 1.9.0.
- Nothing taken directly; `fSch` arrives through Ultra Water, which was built with Gelatin 1.7.3.
- Look again if we need lit fog or hair strands: `git diff afe7b618..HEAD -- src/gpu/froxel-fog.mjs src/gpu/strands.mjs src/geom/hull.mjs`.
