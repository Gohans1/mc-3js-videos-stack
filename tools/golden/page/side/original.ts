import { createFilmRenderer } from "film-stage/post";
import type * as THREE from "three";

export type StageRenderer = THREE.WebGLRenderer;

export async function createStageRenderer(canvas: HTMLCanvasElement, width: number, height: number): Promise<StageRenderer> {
  return createFilmRenderer(canvas, width, height, { antialias: true });
}

/** Resolves when the GPU has finished everything sent so far. */
export async function finished(renderer: StageRenderer): Promise<void> {
  const gl = renderer.getContext();
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  renderer.resetState();
}
