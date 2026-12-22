import { BLINKS, blinks } from "film-kit/blinks";
import { loadSky, pickPart } from "film-stage/assets";
import { mouthCues } from "live-studio/lips";
import { mouthFromCues, setFace } from "real-actor/face";
import { castPerson, motionLibrary, perform } from "real-actor/perform";
import { disposePersonClone, type PersonLook } from "real-actor/person";
import * as THREE from "three";

import { EDIT, fromSource } from "./edit";
import { loadRealModel } from "./lookdev";

export const SET_TARGET: [number, number, number] = [0, 0.5, 0];

type Placement = { p: [number, number, number]; ry?: number; s?: number };

const CAST_LOOK: PersonLook = { realism: { groomHair: true } };

const ROCK_KIT_PIECES_TO_KEEP: Record<string, Placement> = {
  rock_moss_set_01_rock02: { p: [0.5, 0, -2.1], ry: 0.3, s: 0.75 },
  rock_moss_set_01_rock04: { p: [-1.7, 0, -1.5], ry: 1.1, s: 0.7 },
  rock_moss_set_01_rock06: { p: [1.8, 0, -0.9], ry: -0.6, s: 0.5 },
};

function keepAndPlaceKitPieces(kit: THREE.Object3D, pieces: Record<string, Placement>) {
  const placed = new THREE.Group();
  placed.name = kit.name;
  try {
    for (const [name, at] of Object.entries(pieces)) {
      const piece = pickPart(kit, name);
      piece.position.set(...at.p);
      piece.rotation.y = at.ry ?? 0;
      piece.scale.setScalar(at.s ?? 1);
      placed.add(piece);
    }
  } catch (err) {
    disposeClonedMaterials(placed);
    throw err;
  }
  const keptMaterials = new Set<THREE.Material>();
  placed.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.material) return;
    for (const m of Array.isArray(obj.material) ? obj.material : [obj.material]) {
      if (m) keptMaterials.add(m);
    }
  });
  const discardedMaterials = new Set<THREE.Material>();
  kit.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.material) return;
    for (const m of Array.isArray(obj.material) ? obj.material : [obj.material]) {
      if (m && !keptMaterials.has(m)) discardedMaterials.add(m);
    }
  });
  for (const m of discardedMaterials) m.dispose();
  return placed;
}

function disposeClonedMaterials(root: THREE.Object3D) {
  const mats = new Set<THREE.Material>();
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.material) return;
    for (const m of Array.isArray(obj.material) ? obj.material : [obj.material]) {
      if (m) mats.add(m);
    }
  });
  for (const m of mats) m.dispose();
}

export async function buildWorld(renderer: THREE.WebGLRenderer) {
  const group = new THREE.Group();
  group.name = "Field";
  const [skyRes, rockKitRes, barrelRes, personRes, movesRes] = await Promise.allSettled([
    loadSky(renderer, "demo/sky.hdr", { backdrop: "grounded", sun: "key" }),
    loadRealModel("demo/rocks.glb", "Rocks"),
    loadRealModel("demo/barrel.glb", "Barrel"),
    castPerson("cast/Male_Adult_08.glb", CAST_LOOK),
    motionLibrary("motion/ual1/AnimationLibrary_Godot_Standard.gltf"),
  ]);
  if (
    skyRes.status !== "fulfilled" ||
    rockKitRes.status !== "fulfilled" ||
    barrelRes.status !== "fulfilled" ||
    personRes.status !== "fulfilled" ||
    movesRes.status !== "fulfilled"
  ) {
    if (skyRes.status === "fulfilled") skyRes.value.dispose?.();
    if (rockKitRes.status === "fulfilled") disposeClonedMaterials(rockKitRes.value);
    if (barrelRes.status === "fulfilled") disposeClonedMaterials(barrelRes.value);
    if (personRes.status === "fulfilled") disposePersonClone(personRes.value);
    const failed = [skyRes, rockKitRes, barrelRes, personRes, movesRes].find(
      (r): r is PromiseRejectedResult => r.status === "rejected",
    );
    throw failed?.reason ?? new Error("buildWorld failed");
  }
  const sky = skyRes.value;
  const rockKit = rockKitRes.value;
  const barrel = barrelRes.value;
  const person = personRes.value;
  const moves = movesRes.value;

  let sunShadowsOnHdriGround: THREE.Mesh | null = null;
  let rocks: THREE.Group | null = null;
  let acting: ReturnType<typeof perform> | null = null;
  try {
    sunShadowsOnHdriGround = new THREE.Mesh(
      new THREE.CircleGeometry(12, 64).rotateX(-Math.PI / 2),
      new THREE.ShadowMaterial({ opacity: sky.sun.groundShadow }),
    );
    sunShadowsOnHdriGround.name = "Shadow catcher";
    sunShadowsOnHdriGround.receiveShadow = true;
    rocks = keepAndPlaceKitPieces(rockKit, ROCK_KIT_PIECES_TO_KEEP);
    barrel.position.set(-0.45, 0, 0.35);
    barrel.rotation.y = 0.6;
    person.name = "Person";
    acting = perform(person, { talk: { motion: moves, clip: "Idle_Talking_Loop" } }, [
      { t: 0, at: [0.55, 0.1], act: "talk", yaw: -0.5 },
    ]);
    const activeActing = acting;
    const lids = blinks(fromSource(EDIT.end) + 5, { rate: () => BLINKS.rate.talk });
    const update = (t: number) => {
      activeActing.at(t);
      setFace(person, {
        ...mouthFromCues(mouthCues(EDIT, "person"), t),
        eyeBlinkLeft: lids(t),
        eyeBlinkRight: lids(t),
      });
    };
    group.add(sunShadowsOnHdriGround, rocks, barrel, person);
    const objects: [THREE.Object3D, string][] = [
      [rocks, "Rocks"],
      [barrel, "Barrel"],
      [person, "Person"],
    ];
    let disposed = false;
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      activeActing.dispose();
      sunShadowsOnHdriGround?.geometry.dispose();
      (sunShadowsOnHdriGround?.material as THREE.Material | undefined)?.dispose();
      disposeClonedMaterials(rocks ?? rockKit);
      disposeClonedMaterials(barrel);
      disposePersonClone(person);
      sky.dispose?.();
      group.removeFromParent();
    };
    return { group, sky, objects, update, warnings: activeActing.warnings, dispose };
  } catch (err) {
    acting?.dispose();
    sunShadowsOnHdriGround?.geometry.dispose();
    (sunShadowsOnHdriGround?.material as THREE.Material | undefined)?.dispose();
    disposeClonedMaterials(rocks ?? rockKit);
    disposeClonedMaterials(barrel);
    disposePersonClone(person);
    sky.dispose?.();
    group.removeFromParent();
    throw err;
  }
}
