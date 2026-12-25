# ThreeRT

**Recommendation: skip for now.** Look again when it has an official Windows release that renders a three.js scene to image files, and this repository is on three.js r188 or newer.

## What it does and who uses it

ThreeRT runs three.js scenes outside the browser. It has a path tracer that uses the ray-tracing hardware of the graphics card, a plain native WebGPU renderer, and a mix of the two. An AI would use it to make a very realistic still or an offline shot.

## Why we do not need it

- It cannot draw our films. Its path tracer ignores our post effects, GLSL and most custom shader nodes, and it cannot bend instanced or skinned meshes with a shader. Its other renderers need three.js r188; we are on r187.
- Chrome can already path trace our scenes on this graphics card with `three-gpu-pathtracer`, using our exact versions and no install. See `docs/port/refs/refs-engines.md`, category 1.
- On Windows it is only a "development host" that you build yourself. The Windows app on threert.dev plays published games. It does not render films, and its page says testing on real graphics cards is "still pending".

## Size, cost, licence

- Source 232 MB. The build tools below take several gigabytes. Not measured.
- Free, MIT. The optional DLSS, FSR and Open Image Denoise parts have their own licences.

## Install on Windows (not run)

From the repository's own instructions:

1. Install Node 24, Rust 1.100, and Visual Studio Build Tools with the C++ workload. Its Windows script needs `dumpbin` and `lib`.
2. Clone the repository, then run `npm ci` and `npm run build:hybrid`. The build downloads a WebKit runtime from Playwright.
3. Start `out\hybrid\threert-hybrid.exe`.

None of these tools except Node is on this computer, so nothing was built.

## Check

Render the same scene in ThreeRT and in Chrome's path tracer, with the same number of samples, and compare time and picture.

## Remove

Delete the clone. Uninstall Rust and Visual Studio Build Tools if nothing else uses them. If the Windows app was installed, uninstall it and delete `%LOCALAPPDATA%\ThreeRT`. These steps were not run.

## What it changes, and risks

- Visual Studio Build Tools and Rust change the user's `Path` and environment. The Windows app installer is unsigned.
- The build downloads and loads a pinned WebKit binary.
- Its hybrid renderer reuses earlier frames, so two runs can differ by a few pixels unless that is turned off.

## Following upstream

`https://github.com/meshy-dev/ThreeRT`, branch `main`, judged at `de6141d664c7e45f95bad572c1a9f9fd4c02d53f` (2026-12-24), no release or tag, package version 0.2.1, `@threert/three` 0.2.0 on npm. Read `git diff de6141d6..HEAD -- README.md docs/RENDERING-METHODS.md packages/three/README.md webgpu/HYBRID.md` and look for a Windows release and a newer list of supported nodes.
