import * as THREE from "three/webgpu";

import type { Picture } from "../../src/picture";
import type { PostPipeline, PostRenderOptions } from "../../src/post";
import { createFilmRenderer, type FilmRenderer } from "../../src/renderer";

export const W = 320;
export const H = 180;

export function makeCanvas(width = W, height = H): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export const bed = createFilmRenderer(makeCanvas(), W, H, { pixelRatio: 1 });

export async function readRgb(renderer: FilmRenderer, picture: Picture = renderer.picture) {
  const rgba = await picture.read();
  await renderer.settled();
  let text = "";
  for (let i = 0; i < rgba.length; i += 4)
    text += String.fromCharCode(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!);
  return btoa(text);
}

export async function shoot(
  renderer: FilmRenderer,
  pipeline: PostPipeline,
  camera: THREE.Camera,
  options: PostRenderOptions = {},
): Promise<string> {
  renderer.beginFrame(options.time ?? 0);
  pipeline.render(camera, options);
  return readRgb(renderer);
}

export function perspective(
  fov: number,
  at: THREE.Vector3Tuple,
  look: THREE.Vector3Tuple,
  near = 0.1,
  far = 50,
) {
  const camera = new THREE.PerspectiveCamera(fov, W / H, near, far);
  camera.position.set(...at);
  camera.lookAt(...look);
  camera.updateMatrixWorld();
  return camera;
}

export function orthographic(
  halfHeight: number,
  at: THREE.Vector3Tuple,
  look: THREE.Vector3Tuple,
  near = 0.1,
  far = 50,
) {
  const halfWidth = (halfHeight * W) / H;
  const camera = new THREE.OrthographicCamera(
    -halfWidth,
    halfWidth,
    halfHeight,
    -halfHeight,
    near,
    far,
  );
  camera.position.set(...at);
  camera.lookAt(...look);
  camera.updateMatrixWorld();
  return camera;
}

export function litRoom() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x3b4856);
  const key = new THREE.DirectionalLight(0xfff4e0, 2.4);
  key.position.set(4, 6, 4);
  key.castShadow = true;
  key.shadow.mapSize.set(512, 512);
  key.shadow.bias = -0.0005;
  key.shadow.normalBias = 0.02;
  scene.add(key, new THREE.HemisphereLight(0xdce8f8, 0x3a322c, 0.9));

  const put = (
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    at: THREE.Vector3Tuple,
    casts = false,
  ) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(...at);
    mesh.castShadow = casts;
    mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  };
  const plain = (color: number, roughness: number) =>
    new THREE.MeshStandardMaterial({ color, roughness });
  put(new THREE.PlaneGeometry(8, 8), plain(0xc8c8c8, 0.8), [0, 0, 0]).rotation.x = -Math.PI / 2;
  put(new THREE.PlaneGeometry(8, 4), plain(0xd0d0d0, 0.85), [0, 2, -1.6]);
  put(new THREE.BoxGeometry(1.4, 1.4, 1.4), plain(0xe6e0d6, 0.7), [0, 0.7, -0.8], true);
  const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 3, 1) });
  put(new THREE.BoxGeometry(0.4, 0.4, 0.4), glow, [1.5, 1.1, -0.4]).receiveShadow = false;
  return { scene, key };
}

export function empty(scene: THREE.Scene): void {
  scene.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.geometry.dispose();
      for (const material of [mesh.material].flat()) material.dispose();
    }
    if ((object as THREE.Light).isLight) (object as THREE.DirectionalLight).dispose();
  });
  scene.clear();
}

export function bentCylinder(
  [radius, height, segments, rings]: readonly [number, number, number, number],
  bend: number,
  material: THREE.Material,
) {
  const geometry = new THREE.CylinderGeometry(radius, radius, height, segments, rings);
  const { position } = geometry.attributes;
  const bones = new Uint16Array(position!.count * 4);
  const weights = new Float32Array(position!.count * 4);
  for (let i = 0; i < position!.count; i++) {
    const t = THREE.MathUtils.clamp(position!.getY(i) / height + 0.5, 0, 1);
    bones[i * 4 + 1] = 1;
    weights.set([1 - t, t], i * 4);
  }
  geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(bones, 4));
  geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
  const root = new THREE.Bone();
  const tip = new THREE.Bone();
  tip.position.set(0, height / 2, 0);
  tip.rotation.z = bend;
  root.add(tip);
  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.add(root);
  mesh.bind(new THREE.Skeleton([root, tip]));
  return mesh;
}
