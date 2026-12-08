import { BLINKS, blinks } from "film-kit/blinks";
import { mouthCues } from "live-studio/lips";
import { mouthFromCues, setFace } from "real-actor/face";
import { actOut, loadMotions, loadPerson } from "real-actor/person";
import * as THREE from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { GroundedSkybox } from "three/addons/objects/GroundedSkybox.js";

import { EDIT, fromSource } from "./edit";

export const SET_TARGET: [number, number, number] = [0, 0.5, 0];

const HDRI_CAMERA_HEIGHT_M = 1.8;
const HDRI_GROUND_RADIUS_M = 60;

const gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

export async function loadModel(url: string, name: string) {
  const { scene: root } = await gltf.loadAsync(url);
  root.name = name;
  root.traverse((o) => {
    if (o instanceof THREE.Mesh) o.castShadow = o.receiveShadow = true;
  });
  return root;
}

export function standModel(model: THREE.Object3D, heightMetres: number) {
  const box = new THREE.Box3().setFromObject(model);
  const scale = heightMetres / box.getSize(new THREE.Vector3()).y;
  const centre = box.getCenter(new THREE.Vector3());
  model.scale.multiplyScalar(scale);
  model.position.sub(new THREE.Vector3(centre.x, box.min.y, centre.z)).multiplyScalar(scale);
  const footprint = new THREE.Group();
  footprint.name = model.name;
  footprint.add(model);
  return footprint;
}

export async function loadHdriLightingAndBackdrop(renderer: THREE.WebGLRenderer, url: string) {
  const equirect = await new HDRLoader().loadAsync(url);
  equirect.mapping = THREE.EquirectangularReflectionMapping;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTarget = pmrem.fromEquirectangular(equirect);
  pmrem.dispose();
  const dome = new GroundedSkybox(equirect, HDRI_CAMERA_HEIGHT_M, HDRI_GROUND_RADIUS_M);
  dome.position.y = HDRI_CAMERA_HEIGHT_M - 0.01;
  dome.name = "Sky";
  return {
    dome,
    env: envTarget.texture,
    dispose() {
      dome.geometry.dispose();
      dome.material.dispose();
      envTarget.dispose();
      equirect.dispose();
    },
  };
}

type Placement = { p: [number, number, number]; ry?: number; s?: number };

const ROCK_KIT_PIECES_TO_KEEP: Record<string, Placement> = {
  rock_moss_set_01_rock02: { p: [0.5, 0, -2.1], ry: 0.3, s: 0.75 },
  rock_moss_set_01_rock04: { p: [-1.7, 0, -1.5], ry: 1.1, s: 0.7 },
  rock_moss_set_01_rock06: { p: [1.8, 0, -0.9], ry: -0.6, s: 0.5 },
};

function keepAndPlaceKitPieces(kit: THREE.Object3D, pieces: Record<string, Placement>) {
  kit.remove(...kit.children.filter((piece) => !(piece.name in pieces)));
  for (const piece of kit.children) {
    const at = pieces[piece.name]!;
    piece.position.set(...at.p);
    piece.rotation.y = at.ry ?? 0;
    piece.scale.setScalar(at.s ?? 1);
  }
  const missing = Object.keys(pieces).filter((name) => !kit.getObjectByName(name));
  if (missing.length) throw new Error(`${kit.name} has no ${missing.join(", ")}`);
}

export async function buildWorld(renderer: THREE.WebGLRenderer) {
  const group = new THREE.Group();
  group.name = "Field";
  const [sky, rocks, barrel, person, moves] = await Promise.all([
    loadHdriLightingAndBackdrop(renderer, "demo/sky.hdr"),
    loadModel("demo/rocks.glb", "Rocks"),
    loadModel("demo/barrel.glb", "Barrel"),
    loadPerson("cast/Male_Adult_08.glb"),
    loadMotions("motion/ual1/AnimationLibrary_Godot_Standard.gltf"),
  ]);
  const sunShadowsOnHdriGround = new THREE.Mesh(
    new THREE.CircleGeometry(12, 64).rotateX(-Math.PI / 2),
    new THREE.ShadowMaterial({ opacity: 0.55 }),
  );
  sunShadowsOnHdriGround.name = "Shadow catcher";
  sunShadowsOnHdriGround.receiveShadow = true;
  keepAndPlaceKitPieces(rocks, ROCK_KIT_PIECES_TO_KEEP);
  barrel.position.set(-0.45, 0, 0.35);
  barrel.rotation.y = 0.6;
  person.name = "Person";
  person.position.set(0.55, 0, 0.1);
  person.rotation.y = -0.5;
  const acting = actOut(person, moves, "Idle_Talking_Loop");
  const lids = blinks(fromSource(EDIT.end) + 5, { rate: () => BLINKS.rate.talk });
  const update = (t: number) => {
    acting.at(t);
    setFace(person, {
      ...mouthFromCues(mouthCues(EDIT, "person"), t),
      eyeBlinkLeft: lids(t),
      eyeBlinkRight: lids(t),
    });
  };
  group.add(sunShadowsOnHdriGround, rocks, barrel, person);
  return { group, sky, rocks, barrel, person, update };
}
