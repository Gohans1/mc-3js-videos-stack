import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

import type { PictureRequest } from "./request";
import { settled } from "./settle";

const runner = { rootAt: () => new THREE.Vector3(), boneOf: () => new THREE.Object3D() };

const SAMPLES: Record<string, unknown[]> = {
  buildSwarm: [runner, { hoodieAt: () => null }],
};

const POSES: Record<string, (made: Handle) => void> = {
  makeSnake: (snake) =>
    (snake.set as (points: number[][], open: number) => void)(
      Array.from({ length: 12 }, (_, i) => [Math.sin(i * 0.95) * 0.17, 0.03 + (i > 9 ? (i - 9) * 0.07 : 0), i * 0.11]),
      0.6,
    ),
};

const MOMENTS: Record<string, number> = { buildSwarm: 12 };

const CLOSE: Record<string, THREE.Sphere> = { buildSwarm: new THREE.Sphere(new THREE.Vector3(0, 1.45, 0), 0.75) };

type Handle = { update?: (t: number) => void } & Record<string, unknown>;

function objectOf(made: unknown): THREE.Object3D {
  const found = [made, ...Object.values((made ?? {}) as Handle)].find((value) => (value as THREE.Object3D | null)?.isObject3D);
  if (!found) throw new Error("the factory returned no object to draw");
  return found as THREE.Object3D;
}

function boundsOf(object: THREE.Object3D): THREE.Box3 {
  const box = new THREE.Box3();
  object.updateMatrixWorld(true);
  object.traverse((child) => {
    const mesh = child as THREE.InstancedMesh;
    if (!mesh.isMesh) return;
    if (!mesh.isInstancedMesh) {
      box.expandByObject(mesh);
      return;
    }
    mesh.computeBoundingBox();
    box.union(mesh.boundingBox!.clone().applyMatrix4(mesh.matrixWorld));
  });
  return box;
}

let renderer: THREE.WebGLRenderer | null = null;

export async function drawCode(host: HTMLElement, { module, factory }: Extract<PictureRequest, { recipe: "code" }>): Promise<string> {
  const code = (await import(new URL(module, location.href).href)) as Record<string, (...sample: unknown[]) => unknown>;
  const make = code[factory];
  if (!make) throw new Error(`${factory} is not exported`);
  const made = await make(...(SAMPLES[factory] ?? []));
  const object = objectOf(made);
  const { clientWidth: width, clientHeight: height } = host;
  renderer ??= new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(width, height);
  renderer.toneMapping = THREE.NeutralToneMapping;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x8fa3b5);
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  const sun = new THREE.DirectionalLight(0xfff2dc, 2.5);
  sun.position.set(-3, 5, 4);
  scene.add(object, sun);
  const camera = new THREE.PerspectiveCamera(30, width / height, 0.001, 5000);
  POSES[factory]?.(made as Handle);
  (made as Handle).update?.(MOMENTS[factory] ?? 1.2);
  await settled();
  const ball = CLOSE[factory] ?? boundsOf(object).getBoundingSphere(new THREE.Sphere());
  if (!(ball.radius > 0)) throw new Error(`${factory} made nothing visible`);
  camera.position.copy(ball.center).addScaledVector(new THREE.Vector3(0.62, 0.25, 0.75).normalize(), ball.radius / Math.sin(THREE.MathUtils.degToRad(15)) * 0.85);
  camera.lookAt(ball.center);
  camera.updateMatrixWorld();
  renderer.render(scene, camera);
  return renderer.domElement.toDataURL("image/png");
}
