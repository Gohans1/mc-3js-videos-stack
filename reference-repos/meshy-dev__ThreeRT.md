# meshy-dev/ThreeRT

1. **Verdict:** `skip` for the renderer. Keep the plan: Chrome with three.js `WebGPURenderer`. See `install-later/threert.md` for when to look again.

2. **What it is.** A program that runs three.js scenes without a browser. It has three desktop renderers: `path`, its own path tracer in Rust; `webgpu`, ordinary three.js drawing on native WebGPU; and `hybrid`, ordinary drawing plus ray-traced shadows, soft occlusion, one bounce of light and reflections.

3. **What we take.** No code. One habit: judge the realism of a fast picture against a path-traced picture of the same scene, with a number for the colour difference (`docs/COMPARE.md`). We get the path-traced picture from Chrome instead; see `docs/port/refs/refs-engines.md`, category 1.

4. **What we leave out.** Everything else, for these reasons:

   | Question | Answer |
   | --- | --- |
   | Can it draw our films on Windows with an RTX 3060? | Not as they are. On Windows it is a "development host" built from source, for all three renderers. That host **can** write picture files without a window (`--shot`, `--sequence`). But it needs three.js r188, `path` drops our effects, and `hybrid` reuses earlier frames by default. The separate Windows app only plays published games. We could not run anything, because building needs Rust and Visual Studio tools that are not on this computer |
   | Does `path` support what our films use? | No. No GLSL or `onBeforeCompile`. Render targets and multi-pass effects do nothing. It has its own bloom, vignette and tone mapping in place of ours. Shader nodes work only for some surface inputs. `positionNode` works only on plain meshes, not instanced, skinned or morphed ones. Shaders cannot read buffers written by compute shaders. Screen-space nodes behave differently |
   | Does `webgpu` look or run better than Chrome? | It is the same three.js renderer, so the same picture. No speed number for Windows or an RTX 3060 was found |
   | Does `hybrid` look better? | In the authors' pictures, yes: reflections and contact shadows are clearly better. It keeps three.js post effects and shader nodes. It allows one diffuse bounce and four mirror steps, reuses earlier frames, and falls back to plain drawing for some cameras and materials. Two runs may differ by a few pixels |
   | Does it need another three.js version? | Yes, r188. We are on r187 |

   **Can Chrome do the same?** Not with ray-tracing hardware: the WebGPU device on this RTX 3060 in Chrome 158 lists 17 features and none is ray tracing. In software, yes. `three-gpu-pathtracer` 0.0.31 drew a 79,203-triangle scene at 1080×1920 with 64 samples per pixel in 6.9 s, with the same hash twice, on our exact three.js version.

5. **Weight.** Clone 232 MB: about 34,000 lines of Rust and 35,000 of TypeScript. The build tools were not measured.

6. **Fit.** Code MIT, with other licences listed in its third-party notices. `tools/city` is MIT by Yong Su; its map data is CC BY 4.0 and ODbL. Nothing is taken. Very active: 991 stars, created on 2026-11-10. Its speed numbers are from Apple M4 and M5 computers and a handheld with an Adreno 740. `HYBRID.md` calls Windows x64 with Vulkan "the measured desktop target", but no number for an RTX 3060 was found. On an M5 the Bistro street at 720p takes 15.5 ms live, or 278 s for 4,096 samples. They say nothing about this computer.

7. **Evidence.** Read at the commit below: `README.md`, `docs/RENDERING-METHODS.md`, `docs/COMPARE.md`, `packages/three/README.md`, `webgpu/HYBRID.md`, `packages/three/src/hybrid*.ts` and `tools/windows-jsc.ts`. The other folders were read by their opening notes only. Looked at its comparison pictures. **It was not run.** The only ready-made Windows download is an unsigned binary that writes to `%LOCALAPPDATA%` and does not render films, so running it would not answer the question.

## Following upstream

- `https://github.com/meshy-dev/ThreeRT`, branch `main`, commit `de6141d664c7e45f95bad572c1a9f9fd4c02d53f`, 2026-12-24. No release or tag; package version 0.2.1, `@threert/three` 0.2.0 on npm.
- Nothing copied.
- Look again when this repository is on three.js r188 and the owner accepts the Rust and Visual Studio tools. Read `git diff de6141d6..HEAD -- README.md docs/RENDERING-METHODS.md packages/three/README.md webgpu/HYBRID.md`.
