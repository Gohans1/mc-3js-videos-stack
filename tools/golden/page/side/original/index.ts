import { createFilmRenderer } from "film-stage/post";
import * as THREE from "three";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

export type StageRenderer = THREE.WebGLRenderer;

let linear: THREE.WebGLRenderTarget | undefined;
const develop = new OutputPass();
develop.renderToScreen = true;

export async function createStageRenderer(canvas: HTMLCanvasElement, width: number, height: number): Promise<StageRenderer> {
  return createFilmRenderer(canvas, width, height, { antialias: true });
}

export function beginFrame(_renderer: StageRenderer, _t: number): void {}

/** Draws in linear light and develops the result, as films do and as WebGPURenderer always does. Drawn straight to
 * the canvas, WebGL would blend glass, smoke and sparks in display values, which no port should copy. */
export function drawScene(renderer: StageRenderer, scene: THREE.Scene, camera: THREE.Camera): void {
  if (renderer.getRenderTarget()) return renderer.render(scene, camera);
  const { x, y } = renderer.getDrawingBufferSize(new THREE.Vector2());
  linear ??= new THREE.WebGLRenderTarget(x, y, { type: THREE.HalfFloatType, samples: 4 });
  const { autoClear } = renderer;
  renderer.autoClear = true;
  renderer.setRenderTarget(linear);
  renderer.render(scene, camera);
  develop.render(renderer, linear, linear, 0, false);
  renderer.autoClear = autoClear;
}

/** The canvas with everything drawn since `beginFrame`. */
export const present = (renderer: StageRenderer): HTMLCanvasElement => renderer.domElement;

/** Resolves when the GPU has drawn `picture`, by whichever renderer: some scenes bring their own. */
export async function finished(renderer: StageRenderer, picture: HTMLCanvasElement): Promise<void> {
  const gl = picture.getContext("webgl2") ?? (renderer.getContext() as WebGL2RenderingContext);
  const [frame, pack] = [gl.getParameter(gl.READ_FRAMEBUFFER_BINDING), gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING)] as [WebGLFramebuffer | null, WebGLBuffer | null];
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, frame);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack);
}
