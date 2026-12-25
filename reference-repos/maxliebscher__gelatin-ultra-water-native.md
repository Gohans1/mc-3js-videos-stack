# maxliebscher/gelatin-ultra-water-native

1. **Verdict:** `take parts`: the waterfall, once a picture proves that it looks real.

2. **What it is.** A tropical island you can fly around, with sea, foam, spray, wet sand and waterfalls. It is a copy of `IanCadle/gelatin-ultra-water-native` with **no changes of its own**: GitHub reports it 0 commits ahead of the original and 3 behind. Follow the original.

3. **What we take.**

   | Part | Upstream | Goes to | How |
   | --- | --- | --- | --- |
   | A waterfall: three thin curtains, 15 spouts, 4,096 drops and mist, joined to the stream above and the pool below | `src/water/Falls.js`, with `src/scene/headwaters.js` and, in `src/water/`, `waterWgsl.js`, `bakeTextures.js`, `RiverSurface.js`, `riverField.js` | `packages/film-stage/src/waterfall.ts` | Adapted: rewritten as shader nodes, fixed sizes turned into settings |
   | A thin spring running over a ledge | `scripts/island/grotto-falls.mjs` | same | Adapted |

   The lip, the waves where the water lands and the foam at the foot belong to `waterfall.ts`; the river of the water survey receives them as inputs.

   Every bit of water is placed by the time since it left the edge, so any frame can be drawn alone. Our present waterfall mode (`createAnalyticWater` in `packages/film-stage/src/surfaces.ts`) only slides a flat sheet.

4. **What we leave out.** The native Windows program (`native/`, C++ on Dawn and Direct3D 12): it is a second renderer, needs Visual Studio, and draws only this scene. The island's own path-traced light bake (`native/photo/raytrace.mjs`, `raybake.mjs`): made for this scene; `three-gpu-pathtracer` does the job for any three.js scene. Sea, spray, shore foam, underwater and light patterns (`OceanSim.js`, `CoastalMemory.js`, `Spray.js`, `UnderwaterPass.js`, `Caustics.js`): the water and sky survey already has a winner for each, and the shore foam here keeps a history of earlier steps. Rocks, plants, reef, gulls and jet ski: made for this island.

5. **Weight.** Clone 54 MB. The web page with its materials is 32 MB.

6. **Fit.** Code MIT, plus `THIRD_PARTY_NOTICES.md` (Gelatin, three.js, Hash without Sine, Unreal sky; all MIT). Two borrowed parts reach the waterfall: `fSch` from Gelatin's `src/gpu/pbr-include.mjs` (MIT, © Ian Cadle / Gelatin Contributors) and `hash12`, `hash22` by Dave Hoskins (shadertoy.com/view/4djSRW, MIT, © 2014). three.js has its own versions of both; use those, or keep the notices. No assets taken. WebGPU with its own WGSL, not three.js, so the waterfall has to be rewritten as shader nodes. The original has 64 stars and was last changed on 2026-12-19.

7. **Evidence.** Ran the page `docs/index.html` in our own browser session on the RTX 3060. The opening beach looks like a good video game, not like a filmed place: the plants are too clean and evenly lit. The counter showed 38 frames a second with 1,984,616 triangles in a window of about 1600×900, 30 seconds after opening, while other agents used the computer. The authors claim 185.57 frames a second for their native program on the same card; that was not tested. Picture: `E:\mc-webgpu\scratch\refs\refs-engines\ultra-water.png`. Only this one view was seen live. **Not captured:** the waterfall, the river, breaking waves and underwater, because work on the graphics card was stopped. `Falls.js` was read; its speed was not measured.

## Following upstream

- Read here: `https://github.com/maxliebscher/gelatin-ultra-water-native`, branch `main`, commit `b65fd6de6ed5cb34e34c9e109b7c2a8f0b7ce17b`, 2026-12-19. This commit is release v2.0.2 of the original.
- Original: `https://github.com/IanCadle/gelatin-ultra-water-native`, branch `main`, head `4f11734cd73b21addfb4a523631e9d019a16d1d4`, 2026-12-19. That is release v2.0.3. Its three newer commits fix rounding in `src/engine/mipgen.js` and change `src/main.js`, `scripts/island/canopy-pass.mjs` and release files. The waterfall files are the same.
- Our own changes to keep: shader nodes, settings instead of fixed sizes, the pool drawn by our river, no jet ski code (`waterWgsl.js` imports `JetWake.js`). `RiverSurface.js`, with `valley.js`, `mipgen.js` and `frustum.js` behind it, is read only for the join.
- To update: in the original, read `git diff b65fd6de..HEAD -- src/water src/scene/headwaters.js scripts/island/grotto-falls.mjs`. The check is one fall drawn in order and shuffled, with equal pixels.
