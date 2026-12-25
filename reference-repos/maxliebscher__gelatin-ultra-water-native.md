# maxliebscher/gelatin-ultra-water-native

1. **Verdict:** `skip` in this survey. The water itself is judged by the water and sky survey.

2. **What it is.** A tropical island you can fly around, with sea, foam, spray, wet sand and waterfalls. It is a copy of `IanCadle/gelatin-ultra-water-native` with **no changes of its own**: GitHub reports it 0 commits ahead of the original and 3 behind. Follow the original.

3. **What we take.** Nothing from the engine side.

4. **What we leave out.** The native Windows program (`native/`, C++ on Dawn and Direct3D 12): it is a second renderer, needs Visual Studio, and draws only this scene. The island's own path-traced light bake (`native/photo/raytrace.mjs`, `raybake.mjs`): made for this scene; `three-gpu-pathtracer` does the job for any three.js scene. The water shaders are left to the water survey.

5. **Weight.** Clone 54 MB. The web page with its materials is 32 MB.

6. **Fit.** MIT, plus third-party notices. WebGPU with its own WGSL, not three.js, so any part would have to be rewritten as shader nodes. The original has 64 stars and was last changed on 2026-12-19.

7. **Evidence.** Ran the page `docs/index.html` in our own browser session on the RTX 3060. The opening beach looks like a good video game, not like a filmed place: the plants are too clean and evenly lit. The counter showed 38 frames a second with 1,984,616 triangles in a window of about 1600×900, 30 seconds after opening, while other agents used the computer. The authors claim 185.57 frames a second for their native program on the same card; that was not tested. Picture: `E:\mc-webgpu\scratch\refs\refs-engines\ultra-water.png`. Only this one view was seen.

## Following upstream

- Judged: `https://github.com/maxliebscher/gelatin-ultra-water-native`, branch `main`, commit `b65fd6de6ed5cb34e34c9e109b7c2a8f0b7ce17b`, 2026-12-19, version 2.0.2.
- Original: `https://github.com/IanCadle/gelatin-ultra-water-native`, branch `main`, head `4f11734cd73b21addfb4a523631e9d019a16d1d4`, 2026-12-19. Its three newer commits were not read.
- Nothing taken.
