import { createCanvas } from "film-stage/canvas";
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

import type { Avatars } from "./screens";

const SIZE = 320;
const encode = (x: number) => {
  const v = Math.min(1, Math.max(0, x));
  const s = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
  return Math.round(s * 255);
};

export function takePortraits(renderer: THREE.WebGLRenderer, people: Record<string, THREE.Object3D>): Avatars {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#b9c9d8");
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(new RoomEnvironment(), 0.03);
  pmrem.dispose();
  scene.environment = env.texture;
  scene.environmentIntensity = 0.75;
  const sun = new THREE.DirectionalLight("#fff3e2", 1.9);
  sun.position.set(1.2, 2.6, 3);
  scene.add(sun);
  const target = new THREE.WebGLRenderTarget(SIZE, SIZE, { type: THREE.FloatType, samples: 4 });
  const camera = new THREE.PerspectiveCamera(21, 1, 0.1, 10);
  const before = { target: renderer.getRenderTarget(), shadows: renderer.shadowMap.enabled };
  renderer.shadowMap.enabled = false;
  const faces: Avatars = {};
  const px = new Float32Array(SIZE * SIZE * 4);
  for (const [name, person] of Object.entries(people)) {
    const parent = person.parent;
    const shown = person.visible;
    person.visible = true;
    scene.add(person);
    person.updateMatrixWorld(true);
    const eye = person.getObjectByName("mixamorigHead")!.getWorldPosition(new THREE.Vector3());
    camera.position.set(eye.x + 0.16, eye.y + 0.06, eye.z + 1.45);
    camera.lookAt(eye.x, eye.y + 0.015, eye.z);
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(target, 0, 0, SIZE, SIZE, px);
    const canvas = createCanvas(SIZE, SIZE) as unknown as HTMLCanvasElement;
    const ctx = canvas.getContext("2d")!;
    const image = ctx.createImageData(SIZE, SIZE);
    for (let y = 0; y < SIZE; y++)
      for (let x = 0; x < SIZE; x++) {
        const from = ((SIZE - 1 - y) * SIZE + x) * 4;
        const to = (y * SIZE + x) * 4;
        for (let k = 0; k < 3; k++) image.data[to + k] = encode(px[from + k]!);
        image.data[to + 3] = 255;
      }
    ctx.putImageData(image, 0, 0);
    faces[name] = canvas;
    person.visible = shown;
    if (parent) parent.add(person);
    else scene.remove(person);
  }
  renderer.setRenderTarget(before.target);
  renderer.shadowMap.enabled = before.shadows;
  target.dispose();
  env.dispose();
  return faces;
}
