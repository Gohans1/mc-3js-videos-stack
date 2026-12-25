import { createPhysicalMaterial } from "film-stage/surfaces";
import { drawScene } from "golden/side";
import * as THREE from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";

import type { Scene, Stage } from "./stage";

export type V3 = [number, number, number];
export const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** `scene("sky/moon", ["createCelestialDisc"], build)` inside `area("film-stage", "sky")` covers `film-stage/sky#createCelestialDisc`. */
export const area =
  (pkg: string, module: string) =>
  (id: string, names: string[], build: Scene["build"], times?: number[], still?: string): Scene => ({
    id: `${pkg}/${module}/${id}`.replace(/[^\w./-]/g, "-"),
    covers: names.map((name) => (name.includes("#") ? name : `${pkg}/${module}#${name}`)),
    build,
    times,
    still,
  });

export function look(camera: THREE.PerspectiveCamera, from: V3, at: V3, fov?: number) {
  camera.position.set(...from);
  if (fov) camera.fov = fov;
  camera.lookAt(...at);
}

/** Puts the camera where the whole object fills the picture. */
export const frameOn = (camera: THREE.PerspectiveCamera, object: THREE.Object3D, room?: number, from?: V3) => frameBox(camera, boundsOf(object), room, from);

export function frameBox(camera: THREE.PerspectiveCamera, box: THREE.Box3, room = 1.15, from: V3 = [0.62, 0.35, 0.75]) {
  const ball = box.getBoundingSphere(new THREE.Sphere());
  if (!(ball.radius > 0) || !Number.isFinite(ball.radius)) throw new Error("the object has nothing visible to frame");
  const away = (ball.radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))) * room;
  camera.near = away / 200;
  camera.far = away * 20;
  camera.position.copy(ball.center).addScaledVector(v(...from).normalize(), away);
  camera.lookAt(ball.center);
}

export function boundsOf(object: THREE.Object3D): THREE.Box3 {
  const box = new THREE.Box3();
  const own = new THREE.Box3();
  object.updateMatrixWorld(true);
  object.traverseVisible((child) => {
    const mesh = child as THREE.InstancedMesh & THREE.SkinnedMesh;
    if (!mesh.geometry) return;
    // Strands of fur grow in the shader; their bounds say nothing.
    if (mesh.isSkinnedMesh && (mesh.geometry as unknown as THREE.InstancedBufferGeometry).isInstancedBufferGeometry) return;
    if (mesh.isInstancedMesh || mesh.isSkinnedMesh) {
      mesh.computeBoundingBox();
      own.copy(mesh.boundingBox!);
    } else {
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      own.copy(mesh.geometry.boundingBox!);
    }
    if (!own.isEmpty() && Number.isFinite(own.min.x + own.max.x)) box.union(own.applyMatrix4(mesh.matrixWorld));
  });
  return box;
}

export function shadowed<T extends THREE.Object3D>(root: T): T {
  root.traverse((child) => void (child.castShadow = child.receiveShadow = true));
  return root;
}

export const mesh = (geometry: THREE.BufferGeometry, material: THREE.Material, at: V3 = [0, 0, 0]) => {
  const made = shadowed(new THREE.Mesh(geometry, material));
  made.position.set(...at);
  return made;
};

export const plain = (color: THREE.ColorRepresentation, roughness = 0.7, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });

export function floor(material: THREE.Material = plain(0xb6b2aa, 0.8), size = 16) {
  const made = mesh(new THREE.PlaneGeometry(size, size), material);
  made.rotation.x = -Math.PI / 2;
  return made;
}

export function sunlight(color: THREE.ColorRepresentation = 0xfff1dc, power = 2.8, at: V3 = [4.5, 5.5, 3.5], reach = 5) {
  const sun = new THREE.DirectionalLight(color, power);
  sun.position.set(...at);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, far: 60 });
  sun.shadow.mapSize.setScalar(2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  return sun;
}

/** Floor, orange box, blue ball, sun and sky light: enough to see any light or screen effect act. */
export function yard({ scene, camera }: Stage) {
  scene.background = new THREE.Color(0x1f2834);
  const sun = sunlight();
  const sky = new THREE.HemisphereLight(0xb8d4f5, 0x3b2f26, 0.85);
  const ground = floor();
  const box = mesh(new THREE.BoxGeometry(1.1, 1.1, 1.1), plain(0xd45b3a, 0.45), [-1.05, 0.55, 0]);
  box.rotation.y = 0.4;
  const ball = mesh(new THREE.SphereGeometry(0.62, 64, 48), plain(0x3d8fd6, 0.25, 0.35), [0.95, 0.65, 0.2]);
  scene.add(sun, sky, ground, box, ball);
  look(camera, [0, 1.5, 5.2], [0, 0.75, 0]);
  return { sun, sky, ground, box, ball };
}

const once = <T>(make: () => Promise<T>) => {
  let kept: Promise<T> | undefined;
  return () => (kept ??= make());
};

export const gltf = (url: string) => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url);

export const daySky = once(async () => {
  const sky = await new HDRLoader().loadAsync("demo/sky.hdr");
  sky.mapping = THREE.EquirectangularReflectionMapping;
  return sky;
});

/** Turns a T-pose into arms at rest, for skeletons with Mixamo bone names. */
export function relaxArms(root: THREE.Object3D) {
  const [from, to] = [v(0, 0, 0), v(0, 0, 0)];
  const [turn, parent] = [new THREE.Quaternion(), new THREE.Quaternion()];
  for (const [side, sign] of [["Left", 1], ["Right", -1]] as const)
    for (const [bone, child, x, z] of [["Arm", "ForeArm", 0.17, 0], ["ForeArm", "Hand", 0.09, 0.16]] as const) {
      const joint = root.getObjectByName(`mixamorig${side}${bone}`);
      const end = root.getObjectByName(`mixamorig${side}${child}`);
      if (!joint?.parent || !end) continue;
      root.updateMatrixWorld(true);
      end.getWorldPosition(to).sub(joint.getWorldPosition(from)).normalize();
      turn.setFromUnitVectors(to, v(sign * x, -1, z).normalize());
      joint.parent.getWorldQuaternion(parent);
      joint.quaternion.premultiply(parent).premultiply(turn).premultiply(parent.invert());
    }
}

export const PERSON = "cast/Male_Adult_08.glb";

export const demo = once(async () => {
  const [barrel, person, sky] = await Promise.all([gltf("demo/barrel.glb"), gltf(PERSON), daySky()]);
  relaxArms(person.scene);
  const box = new THREE.Box3().setFromObject(barrel.scene);
  barrel.scene.position.set(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
  const keg = shadowed(new THREE.Group().add(barrel.scene));
  keg.scale.setScalar(0.95 / (box.max.y - box.min.y));
  keg.position.set(-0.68, 0, -0.15);
  const ball = mesh(new THREE.SphereGeometry(0.17, 64, 48), createPhysicalMaterial("polished-steel"), [-0.68, 1.12, -0.15]);
  const man = shadowed(new THREE.Group().add(person.scene));
  man.position.set(0.22, 0, 0.1);
  man.rotation.y = -0.18;
  return { barrel: keg, person: man, ball, sky };
});

export const roomView = (camera: THREE.PerspectiveCamera) => look(camera, [0.3, 1.32, 2.75], [-0.08, 1.12, 0]);

/** A man, a barrel and a steel ball in front of a plaster wall, with no light yet. */
export async function room({ scene, camera }: Stage) {
  const { barrel, person, ball } = await demo();
  const ground = mesh(new THREE.PlaneGeometry(14, 10), createPhysicalMaterial("polished-wood"));
  ground.rotation.x = -Math.PI / 2;
  const wall = mesh(new THREE.PlaneGeometry(14, 6), createPhysicalMaterial("matte-plaster", { color: 0xb9b2a6 }), [0, 3, -1.2]);
  scene.add(ground, wall, barrel, person, ball);
  roomView(camera);
}

export async function daylightRoom(stage: Stage) {
  await room(stage);
  stage.scene.environment = (await demo()).sky;
  stage.scene.environmentIntensity = 0.55;
  stage.scene.add(sunlight(0xfff0dc, 3, [-3, 3.4, 4], 4));
}

/** One material on a ball and a knot under the demo sky. */
export const onBall = (material: (stage: Stage) => THREE.Material | Promise<THREE.Material>): Scene["build"] => async (stage) => {
  const { scene, camera } = stage;
  const light = await daySky();
  scene.environment = light;
  scene.background = light;
  scene.backgroundBlurriness = 0.55;
  scene.backgroundIntensity = 0.6;
  const made = await material(stage);
  const ball = mesh(new THREE.SphereGeometry(0.92, 128, 96), made, [-0.95, 0, 0]);
  const knot = mesh(new THREE.TorusKnotGeometry(0.56, 0.21, 256, 48), made, [1.2, 0, 0]);
  scene.add(ball, knot, sunlight(0xfff4e2, 2.2, [-3, 4, 4]));
  look(camera, [0, 0.35, 5.4], [0.1, 0, 0]);
};

/** Any object alone under soft daylight, framed whole. */
export async function showcase(stage: Stage, object: THREE.Object3D, from?: V3, roomy = 1.05) {
  const { scene, camera } = stage;
  scene.background = new THREE.Color(0x8fa3b5);
  scene.environment = await daySky();
  scene.environmentIntensity = 0.7;
  scene.add(object, sunlight(0xfff2dc, 2.5, [-3, 5, 4]));
  frameOn(camera, object, roomy, from);
}

/** Checked colours with a mark in one corner, so a flipped or shifted texture shows. */
export function checker(cells = 8, size = 256, light = "#ebe1d2", dark = "#202630") {
  const sheet = document.createElement("canvas");
  sheet.width = sheet.height = size;
  const pen = sheet.getContext("2d")!;
  const step = size / cells;
  for (let y = 0; y < cells; y++)
    for (let x = 0; x < cells; x++) {
      pen.fillStyle = (x + y) % 2 ? dark : light;
      pen.fillRect(x * step, y * step, step, step);
    }
  pen.fillStyle = "#d8452e";
  pen.fillRect(0, 0, step, step);
  const texture = new THREE.CanvasTexture(sheet);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

/** A small texture of one colour. */
export function swatch(color: string, colorSpace: THREE.ColorSpace = THREE.SRGBColorSpace) {
  const sheet = document.createElement("canvas");
  sheet.width = sheet.height = 8;
  const pen = sheet.getContext("2d")!;
  pen.fillStyle = color;
  pen.fillRect(0, 0, 8, 8);
  const texture = new THREE.CanvasTexture(sheet);
  texture.colorSpace = colorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

/** A texture seen flat, unlit. */
export function pinned({ renderer, scene, camera }: Stage, texture: THREE.Texture, wide = 1, paper?: number) {
  renderer.toneMapping = THREE.NoToneMapping;
  scene.background = new THREE.Color(paper ?? 0x1d1e22);
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2 * wide, 2), new THREE.MeshBasicMaterial({ map: texture, transparent: paper !== undefined })));
  look(camera, [0, 0, 3.6], [0, 0, 0]);
}

/** A white room, red on the left and green on the right, open towards the camera: shows any indirect light. */
export function cornell({ scene, camera }: Stage) {
  const [wide, tall, deep] = [4, 3, 4];
  const side = (color: number, at: V3, turn: V3, size: [number, number]) => {
    const made = mesh(new THREE.PlaneGeometry(...size), plain(color, 0.9), at);
    made.rotation.set(...turn);
    return made;
  };
  const half = Math.PI / 2;
  const walls = [
    side(0xd9d6cf, [0, 0, 0], [-half, 0, 0], [wide, deep]),
    side(0xd9d6cf, [0, tall, 0], [half, 0, 0], [wide, deep]),
    side(0xd9d6cf, [0, tall / 2, -deep / 2], [0, 0, 0], [wide, tall]),
    side(0xc23a2a, [-wide / 2, tall / 2, 0], [0, half, 0], [deep, tall]),
    side(0x3b9a48, [wide / 2, tall / 2, 0], [0, -half, 0], [deep, tall]),
  ];
  const block = mesh(new THREE.BoxGeometry(0.9, 1.6, 0.9), plain(0xe6e3dc), [-0.7, 0.8, -0.6]);
  block.rotation.y = 0.35;
  const ball = mesh(new THREE.SphereGeometry(0.5, 64, 48), plain(0xe6e3dc, 0.35), [0.8, 0.5, 0.3]);
  const lamp = new THREE.SpotLight(0xfff0d8, 60, 0, 0.9, 0.5);
  lamp.position.set(0, 2.9, 0.6);
  lamp.target.position.set(0, 0, 0);
  lamp.castShadow = true;
  scene.add(...walls, block, ball, lamp, lamp.target);
  look(camera, [0, 1.5, 6.6], [0, 1.45, 0]);
  return { walls, block, ball, lamp, bounds: { min: [-wide / 2, 0, -deep / 2] as V3, max: [wide / 2, tall, deep / 2] as V3, probe: [0, 1.5, 0.4] as V3 } };
}

export const materialOf = (object: THREE.Mesh) => object.material as THREE.MeshStandardMaterial;

export type Line = (u: number) => number;

/** Curves drawn as a chart: the picture of anything that is only a number over time. */
export function plotted({ width, height }: Stage, lines: { at: Line; color: string }[]): () => HTMLCanvasElement {
  const sheet = document.createElement("canvas");
  [sheet.width, sheet.height] = [width, height];
  const pen = sheet.getContext("2d")!;
  pen.fillStyle = "#1d1e22";
  pen.fillRect(0, 0, width, height);
  const samples = Array.from({ length: 401 }, (_, i) => i / 400);
  const values = lines.flatMap(({ at }) => samples.map(at));
  const low = Math.min(0, ...values);
  const high = Math.max(...values, low + 1e-6);
  const x = (u: number) => width * (0.1 + 0.8 * u);
  const y = (value: number) => height * (0.9 - (0.8 * (value - low)) / (high - low));
  pen.lineWidth = 4;
  for (const { at, color } of lines) {
    pen.strokeStyle = color;
    pen.beginPath();
    for (const u of samples) pen.lineTo(x(u), y(at(u)));
    pen.stroke();
  }
  return () => sheet;
}

/** Draws the stage after `act(t)` has moved it. */
export const eachTime = ({ renderer, scene, camera }: Stage, act: (t: number) => void) => (t: number) => {
  act(t);
  drawScene(renderer, scene, camera);
};

/** One scene per id. */
export const each = <T extends string>(ids: readonly T[], make: (id: T) => Scene) => ids.map(make);
