import { createFilmRenderer } from "film-stage/post";
import { renderOutput, texture } from "three/tsl";
import * as THREE from "three/webgpu";

/** What this file uses of film-stage's WebGPU renderer; the types here still see the WebGL one. */
export type StageRenderer = THREE.WebGPURenderer & {
  picture: { pass(quad: THREE.QuadMesh): void; present(): void };
  beginFrame(t: number): void;
  settled(): Promise<void>;
};

let time = 0;
let linear: THREE.RenderTarget | undefined;
const develops = new Map<THREE.ToneMapping, THREE.QuadMesh>();

export async function createStageRenderer(canvas: HTMLCanvasElement, width: number, height: number): Promise<StageRenderer> {
  const renderer = (await createFilmRenderer(canvas, width, height)) as unknown as StageRenderer;
  if (!(renderer.backend as { isWebGPUBackend?: boolean } | undefined)?.isWebGPUBackend) throw new Error("film-stage/post createFilmRenderer in this checkout does not draw with WebGPU");
  return renderer;
}

export function beginFrame(renderer: StageRenderer, t: number): void {
  time = t;
  renderer.beginFrame(t);
}

function developed(target: THREE.RenderTarget, toneMapping: THREE.ToneMapping): THREE.QuadMesh {
  const known = develops.get(toneMapping);
  if (known) return known;
  const material = new THREE.NodeMaterial();
  material.depthTest = material.depthWrite = false;
  material.fragmentNode = renderOutput(texture(target.texture), toneMapping, THREE.SRGBColorSpace) as never;
  const quad = new THREE.QuadMesh(material);
  develops.set(toneMapping, quad);
  return quad;
}

/** Draws in linear light, then develops into the renderer's picture, where titles, fades and transitions go on top. */
export function drawScene(renderer: StageRenderer, scene: THREE.Scene, camera: THREE.Camera): void {
  if (renderer.getRenderTarget()) return void renderer.render(scene, camera);
  const { x, y } = renderer.getDrawingBufferSize(new THREE.Vector2());
  linear ??= new THREE.RenderTarget(x, y, { type: THREE.HalfFloatType, samples: 4 });
  const { autoClear } = renderer;
  renderer.beginFrame(time);
  renderer.autoClear = true;
  renderer.setRenderTarget(linear);
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  renderer.autoClear = autoClear;
  renderer.picture.pass(developed(linear, renderer.toneMapping));
}

/** The canvas with everything drawn since `beginFrame`. Read it in the same task: WebGPU empties it afterwards. */
export function present(renderer: StageRenderer): HTMLCanvasElement {
  renderer.picture.present();
  return renderer.domElement as HTMLCanvasElement;
}

/** Resolves when the GPU has drawn `picture`, by whichever renderer: some scenes bring their own. Throws the GPU
 * errors that the stage's renderer met. */
export async function finished(renderer: StageRenderer, picture: HTMLCanvasElement): Promise<void> {
  const own = picture === renderer.domElement ? undefined : (picture.getContext("webgpu") as GPUCanvasContext | null)?.getConfiguration()?.device;
  await own?.queue.onSubmittedWorkDone();
  await renderer.settled();
}
