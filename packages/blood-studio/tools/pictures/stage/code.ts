import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

import type { PictureRequest } from "./request";
import { settled } from "./settle";

const SAMPLES: Record<string, object> = {
  createSheepFlock: {
    spots: [
      { x: -0.9, z: 0.2, yaw: 0.6, pose: "graze" },
      { x: 0.5, z: -0.3, yaw: -0.5, pose: "alert" },
      { x: 0.9, z: 0.9, yaw: 0.9, pose: "graze" },
    ],
  },
  createInsectSwarm: { count: 90, radius: 0.5, bodyLength: 0.06, motionStreak: false },
  createFishSchool: { count: 60, heroCount: 24, heroScaleMin: 3, heroScaleMax: 5 },
};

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
  const code = (await import(new URL(module, location.href).href)) as Record<string, (options: object) => unknown>;
  const make = code[factory];
  if (!make) throw new Error(`${factory} is not exported`);
  const made = await make(SAMPLES[factory] ?? {});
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
  (made as Handle).update?.(1.2);
  await settled();
  const ball = boundsOf(object).getBoundingSphere(new THREE.Sphere());
  if (!(ball.radius > 0)) throw new Error(`${factory} made nothing visible`);
  camera.position.copy(ball.center).addScaledVector(new THREE.Vector3(0.62, 0.25, 0.75).normalize(), ball.radius / Math.sin(THREE.MathUtils.degToRad(15)) * 0.85);
  camera.lookAt(ball.center);
  camera.updateMatrixWorld();
  renderer.render(scene, camera);
  return renderer.domElement.toDataURL("image/png");
}
