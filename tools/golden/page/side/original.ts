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

/** Resolves when the GPU has finished everything sent so far. */
export async function finished(renderer: StageRenderer): Promise<void> {
  const gl = renderer.getContext();
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  renderer.resetState();
}
