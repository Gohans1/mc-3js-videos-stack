import type * as THREE from "three";

import type { StageRenderer } from "golden/side";

export const WIDTH = 720;
export const HEIGHT = 450;

/** What a scene draws with. The page makes a fresh one for every scene. */
export type Stage = {
  renderer: StageRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  width: number;
  height: number;
};

/** Draws the picture of second `t`. A returned canvas is the picture; otherwise the renderer's canvas is. */
export type Draw = (t: number) => void | HTMLCanvasElement | Promise<void | HTMLCanvasElement>;

export type Scene = {
  /** Folder-like and stable: it names the image files. */
  id: string;
  /** The exports this picture proves, as `<package>/<subpath>#<name>`. */
  covers: string[];
  /** Seconds to capture, in order. One picture at 0 when absent. */
  times?: number[];
  /** Why one moment is enough for a part that moves by itself. Without it such a scene needs `times`. */
  still?: string;
  /** Builds the scene. Without a returned `Draw` the page renders `stage.scene` once per time. */
  build(stage: Stage): void | Draw | Promise<void | Draw>;
};
