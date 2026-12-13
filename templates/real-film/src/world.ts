import { BLINKS, blinks } from "film-kit/blinks";
import { loadSky, pickPart } from "film-stage/assets";
import { mouthCues } from "live-studio/lips";
import { mouthFromCues, setFace } from "real-actor/face";
import { castPerson, motionLibrary, perform } from "real-actor/perform";
import * as THREE from "three";

import { EDIT, fromSource } from "./edit";
import { loadRealModel } from "./lookdev";

export const SET_TARGET: [number, number, number] = [0, 0.5, 0];

type Placement = { p: [number, number, number]; ry?: number; s?: number };

const ROCK_KIT_PIECES_TO_KEEP: Record<string, Placement> = {
  rock_moss_set_01_rock02: { p: [0.5, 0, -2.1], ry: 0.3, s: 0.75 },
  rock_moss_set_01_rock04: { p: [-1.7, 0, -1.5], ry: 1.1, s: 0.7 },
  rock_moss_set_01_rock06: { p: [1.8, 0, -0.9], ry: -0.6, s: 0.5 },
};

function keepAndPlaceKitPieces(kit: THREE.Object3D, pieces: Record<string, Placement>) {
  const placed = new THREE.Group();
  placed.name = kit.name;
  for (const [name, at] of Object.entries(pieces)) {
    const piece = pickPart(kit, name);
    piece.position.set(...at.p);
    piece.rotation.y = at.ry ?? 0;
    piece.scale.setScalar(at.s ?? 1);
    placed.add(piece);
  }
  return placed;
}

export async function buildWorld(renderer: THREE.WebGLRenderer) {
  const group = new THREE.Group();
  group.name = "Field";
  const [sky, rockKit, barrel, person, moves] = await Promise.all([
    loadSky(renderer, "demo/sky.hdr", { backdrop: "grounded", sun: "key" }),
    loadRealModel("demo/rocks.glb", "Rocks"),
    loadRealModel("demo/barrel.glb", "Barrel"),
    castPerson("cast/Male_Adult_08.glb"),
    motionLibrary("motion/ual1/AnimationLibrary_Godot_Standard.gltf"),
  ]);
  const sunShadowsOnHdriGround = new THREE.Mesh(
    new THREE.CircleGeometry(12, 64).rotateX(-Math.PI / 2),
    new THREE.ShadowMaterial({ opacity: sky.sun.groundShadow }),
  );
  sunShadowsOnHdriGround.name = "Shadow catcher";
  sunShadowsOnHdriGround.receiveShadow = true;
  const rocks = keepAndPlaceKitPieces(rockKit, ROCK_KIT_PIECES_TO_KEEP);
  barrel.position.set(-0.45, 0, 0.35);
  barrel.rotation.y = 0.6;
  person.name = "Person";
  const acting = perform(person, { talk: { motion: moves, clip: "Idle_Talking_Loop" } }, [
    { t: 0, at: [0.55, 0.1], act: "talk", yaw: -0.5 },
  ]);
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
  const objects: [THREE.Object3D, string][] = [
    [rocks, "Rocks"],
    [barrel, "Barrel"],
    [person, "Person"],
  ];
  return { group, sky, objects, update, warnings: acting.warnings };
}
