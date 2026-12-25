import { screenCoordinate, vec4 } from "three/tsl";
import * as THREE from "three/webgpu";

import type { Painter } from "./painter";
import type { FilmRenderer } from "./renderer";
import { emptyTexture, type ScreenView, textureSlot } from "./screen-effect";

export type MaskScope = "marked" | "transparent";

const isGlassy = (object: THREE.Object3D) => {
  const { material } = object as THREE.Mesh;
  if (!material || object.userData.treatAsOpaque) return false;
  return [material].flat().every((one) => one.transparent && !one.depthWrite);
};

const collect = (node: THREE.Object3D, scope: MaskScope, found: THREE.Object3D[]) => {
  if (!node.visible) return found;
  if (node.userData.cannotReceiveAO || (scope === "transparent" && isGlassy(node)))
    found.push(node);
  else for (const child of node.children) collect(child, scope, found);
  return found;
};

export class EffectMask {
  readonly node = textureSlot();
  readonly #depth = new THREE.NodeMaterial();
  readonly #quad: THREE.QuadMesh;
  readonly #marked = new THREE.Object3D();
  #target: THREE.RenderTarget | null = null;

  constructor(
    readonly renderer: FilmRenderer,
    view: ScreenView,
  ) {
    const material = this.#depth;
    material.name = "effect mask depth";
    material.colorWrite = false;
    material.depthFunc = THREE.AlwaysDepth;
    material.fragmentNode = vec4(0);
    material.depthNode = view.depth.load(screenCoordinate.toIVec2()).r;
    this.#quad = new THREE.QuadMesh(material);
    this.#marked.matrixWorldAutoUpdate = false;
  }

  draw(
    painter: Painter,
    scene: THREE.Scene,
    camera: THREE.Camera,
    scope: MaskScope,
    width: number,
    height: number,
  ): void {
    const { renderer } = this;
    const objects = collect(scene, scope, []);
    if (objects.length === 0) {
      this.node.value = emptyTexture();
      return;
    }
    this.#target ??= new THREE.RenderTarget(width, height, { depthBuffer: true });
    this.#target.setSize(width, height);
    const before = renderer.getClearColor(new THREE.Color());
    const alpha = renderer.getClearAlpha();
    const { autoClear } = renderer;
    renderer.setClearColor(0x000000, 0);
    renderer.autoClear = true;
    try {
      painter.drawScene(this.#quad, this.#quad.camera, this.#target);
      renderer.autoClear = false;
      this.#marked.children = objects;
      painter.drawScene(this.#marked, camera, this.#target);
    } finally {
      this.#marked.children = [];
      renderer.autoClear = autoClear;
      renderer.setClearColor(before, alpha);
    }
    this.node.value = this.#target.texture;
  }

  dispose(): void {
    this.node.value = emptyTexture();
    this.#target?.dispose();
    this.#depth.dispose();
  }
}
