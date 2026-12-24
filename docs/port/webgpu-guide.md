# WebGPU porting guide

For anyone porting a WebGL file in this repo to three.js r188 on WebGPU. Every rule here comes from code that runs in this repo; the file that proves it is named beside it.

## Draw a frame

```ts
import * as THREE from "three/webgpu"; // never "three" for a renderer or a node material
import { createFilmRenderer } from "film-stage/renderer";

const renderer = await createFilmRenderer(canvas, 1080, 1920); // throws WebGpuError, never falls back
function draw(t: number) {
  renderer.beginFrame(t);                       // TSL `time` = t, once-a-frame nodes may run again
  renderer.setRenderTarget(linear);
  renderer.render(scene, camera);               // linear HDR
  renderer.setRenderTarget(null);
  renderer.picture.pass(developQuad);           // full-frame quad writes the finished picture
  renderer.picture.over(titles, titlesCamera);  // blends in display space, like the old canvas
  renderer.picture.present();                   // copy to the canvas, once, last
}
const rgba = await renderer.picture.read();     // top row first
await renderer.settled();                       // throws the GPU errors since the last call
```

Working page: `packages/film-stage/test/gpu/renderer-page.ts`.

- Call `beginFrame` before **every** full draw, including each motion-blur sample. `BloomNode`, `PassNode` and other nodes that update once per frame otherwise keep the picture of the previous sample.
- `picture.node` always samples the newest version. A pass may read it while writing the next one, so `copyFramebufferToTexture` is not needed.
- A transition draws each shot with `renderer.drawInto(otherPicture, () => draw(t))`.
- Do not read the canvas with `gl.readPixels` thinking: there is no `preserveDrawingBuffer`. `picture.read()` works at any time.

## Which Chrome gives a WebGPU adapter

Measured on the RTX 3060 (driver 610.88), Windows 11.

| Browser and flags | Result |
| --- | --- |
| Installed Chrome 158, `--headless` | Hardware adapter |
| Installed Chrome 158, `--headless --enable-unsafe-webgpu --use-webgpu-adapter=swiftshader` | Software adapter. Same frame every run, no GPU lock needed: used by `packages/film-stage/test/gpu.ts` |
| Installed Chrome 158, `--headless --use-angle=swiftshader --enable-unsafe-swiftshader` | No adapter |
| Any of the above plus `--disable-gpu` | Adapter appears, then the GPU process dies: `A valid external Instance reference no longer exists` |
| Vault `chrome-headless-shell` (reports 157.0.8103.38), `--headless` | No adapter |
| Vault shell, `--headless --enable-gpu` | Adapter, but `requestDevice` fails: `DynamicLib.Open: dxcompiler.dll Windows Error: 87` |
| Vault shell, `--headless --enable-gpu --disable-dawn-features=use_dxc` | Hardware adapter through FXC; the first probe took 1162 ms |
| Vault shell with `dxcompiler.dll` from a full Chrome beside the exe, `--headless --enable-gpu` | Hardware adapter, as fast as full Chrome (6-10 ms probe) |

`Bun.WebView` always passes `--disable-gpu`. Start Chrome yourself with `--remote-debugging-port=0`, read `DevToolsActivePort`, and connect with `backend: { type: "chrome", url }`, as `packages/film-stage/test/gpu.ts` does.

Limits of the hardware adapter that three.js code can hit: 48 sampled textures and 16 samplers per stage, **8 vertex buffers**, 30 vertex attributes, 28 varyings, 64 KB per uniform buffer, 16 storage buffers per stage.
