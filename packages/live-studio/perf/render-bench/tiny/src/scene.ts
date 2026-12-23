import { bakeBounceLight } from "film-stage/bounce";
import * as THREE from "three";

export const DURATION = 4,
  SHOTS_OUT = [];

export const buildScene = async (canvas: HTMLCanvasElement, W: number, H: number) => {
  const renderer = new THREE.WebGLRenderer({ canvas });
  renderer.setSize(W, H, false);
  const scene = new THREE.Scene(),
    camera = new THREE.PerspectiveCamera(70, W / H, 0.1, 20);
  camera.position.set(0, 1.5, 1.9);
  const wall = (await (await fetch("/wall.txt")).text()).trim();
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, color: string) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color }));
    mesh.position.set(x, y, z);
    scene.add(mesh);
    return mesh;
  };
  box(4, 0.2, 4, 0, -0.1, 0, "#d8d8d8");
  box(4, 3, 0.2, 0, 1.5, -2, "#d8d8d8");
  box(0.2, 3, 4, -2, 1.5, 0, wall);
  const cube = box(0.5, 0.5, 0.5, 0.4, 0.25, -0.6, "#4060c0");
  const lamp = new THREE.PointLight(0xffffff, 12);
  lamp.position.set(0.5, 2.2, 0);
  scene.add(lamp);
  bakeBounceLight(renderer, scene, { center: [0, 1.5, 0], size: [4, 3, 4], spacing: 2, bounces: 1, cubemapSize: 8 });
  return (t: number) => {
    cube.rotation.y = t;
    renderer.render(scene, camera);
  };
};
