import * as THREE from "three/webgpu";

import type { Painter } from "./painter.ts";
import type { FilmRenderer } from "./renderer.ts";

export type WarmUpProgress = (ready: number, total: number, seconds: number) => void;

export interface WarmUpReport {
  ahead: number;
  late: number;
}

export class Compiler implements Painter {
  readonly #started = performance.now();
  readonly #work: Promise<void>[] = [];
  readonly #counts: { loaded: number; total: number }[] = [];
  readonly #failures: unknown[] = [];

  constructor(
    readonly renderer: FilmRenderer,
    readonly onProgress?: WarmUpProgress,
  ) {}

  drawScene(scene: THREE.Object3D, camera: THREE.Camera, target: THREE.RenderTarget | null): void {
    const { renderer } = this;
    if (scene instanceof THREE.Scene && scene.overrideMaterial)
      throw new Error(
        "three.js cannot compile a scene with an override material ahead: leave it to the first draw",
      );
    const { depth, stencil } = renderer;
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    if (target) {
      renderer.depth = target.depthBuffer;
      renderer.stencil = target.stencilBuffer;
    }
    this.#add((progress) => renderer.compileAsync(scene, camera, null, progress));
    renderer.depth = depth;
    renderer.stencil = stencil;
    renderer.setRenderTarget(before);
  }

  compute(nodes: THREE.ComputeNode | THREE.ComputeNode[]): void {
    this.#add((progress) => this.renderer.compileComputeAsync(nodes, progress));
  }

  async settled(): Promise<void> {
    await Promise.all(this.#work);
    if (this.#failures.length > 0) throw this.#failures[0];
  }

  #add(start: (progress: (event: ProgressEvent) => void) => Promise<void>): void {
    const count = { loaded: 0, total: 0 };
    this.#counts.push(count);
    const work = start(({ loaded, total }) => {
      Object.assign(count, { loaded, total });
      this.#report();
    });
    this.#work.push(work.catch((error: unknown) => void this.#failures.push(error)));
  }

  #report(): void {
    const sum = (key: "loaded" | "total") => this.#counts.reduce((n, count) => n + count[key], 0);
    this.onProgress?.(sum("loaded"), sum("total"), (performance.now() - this.#started) / 1000);
  }
}

function useFirstRenderId(renderer: FilmRenderer): void {
  if (renderer.info.calls > 0) return;
  const before = renderer.getRenderTarget();
  const blank = new THREE.RenderTarget(1, 1);
  renderer.drawScene(new THREE.Scene(), new THREE.PerspectiveCamera(), blank);
  renderer.setRenderTarget(before);
  blank.dispose();
}

export async function warmUp(
  renderer: FilmRenderer,
  draw: () => void,
  plan: (ahead: Compiler) => void | Promise<void>,
  onProgress?: WarmUpProgress,
): Promise<WarmUpReport> {
  renderer.assertSound();
  useFirstRenderId(renderer);
  const { memory } = renderer.info;
  const before = memory.programs;
  const compiler = new Compiler(renderer, onProgress);
  await renderer.whileCompiling(async () => {
    await plan(compiler);
    await compiler.settled();
  });
  await renderer.settled();
  const ahead = memory.programs - before;
  draw();
  const late = memory.programs - before - ahead;
  await renderer.settled();
  return { ahead, late };
}
