import { partsSheet } from "live-studio/lab";
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

import { loadRealModel } from "../src/lookdev";

const PARTS: Record<string, () => Promise<THREE.Object3D>> = {
  barrel: () => loadRealModel("demo/barrel.glb", "Barrel"),
  rocks: () => loadRealModel("demo/rocks.glb", "Rocks"),
};

await partsSheet(Object.keys(PARTS), async (id: string) => {
  const canvas = document.getElementById("gl") as HTMLCanvasElement;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(480, 360, false);
  renderer.toneMapping = THREE.AgXToneMapping;
  const part = await PARTS[id]!();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#8c949c");
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  scene.add(part);
  const box = new THREE.Box3().setFromObject(part);
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const camera = new THREE.PerspectiveCamera(30, 4 / 3, sphere.radius / 100, sphere.radius * 40);
  const distance = (sphere.radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))) * 1.08;
  camera.position.copy(sphere.center).addScaledVector(new THREE.Vector3(0.7, 0.5, 1).normalize(), distance);
  camera.lookAt(sphere.center);
  renderer.render(scene, camera);
  const size = box.getSize(new THREE.Vector3()).toArray().map((v) => Number(v.toFixed(2)));
  return { picture: canvas, note: `${size.join(" x ")} m`, data: { size } };
});
