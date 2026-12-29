import { castCanine } from "real-actor/canine";
import { castHerd, type KuduActor } from "real-actor/kudu";
import { castLion, poseLion, type Lion, type LionPose } from "real-actor/lion";
import type { QuadrupedRig } from "real-actor/quadruped";
import * as THREE from "three";

import { asset } from "./assets";

const DEER_HEIGHT = 1.5;
const ELK_HEIGHT = 2.3;
export const COUGAR_SCALE = 0.7;
export const COYOTE_SCALE = 0.74;

const COUGAR_HEAD = 0.86;
export function poseCougar(lion: Lion, pose: LionPose) {
  poseLion(lion, pose);
  lion.bone("head").scale.multiplyScalar(COUGAR_HEAD);
}

const ground = new THREE.Vector3();
export function strideOf(rig: QuadrupedRig, clip: string, foot: RegExp) {
  const name = [...rig.bones.keys()].find((n) => foot.test(n));
  if (!name) throw new Error(`${rig.root.name}: no bone like ${foot} in ${[...rig.bones.keys()].join(" ")}`);
  const length = rig.model.animations.find((c) => c.name === clip)?.duration;
  if (!length) throw new Error(`${rig.root.name}: no clip ${clip}`);
  const keep = rig.root.position.clone();
  const turn = rig.root.rotation.clone();
  rig.root.position.set(0, 0, 0);
  rig.root.rotation.set(0, 0, 0);
  let lowest = Infinity;
  const samples: { y: number; z: number }[] = [];
  for (let i = 0; i < 48; i++) {
    rig.play([[clip, (i / 48) * length, 1]]);
    rig.root.updateMatrixWorld(true);
    rig.bone(name).getWorldPosition(ground);
    samples.push({ y: ground.y, z: ground.z });
    lowest = Math.min(lowest, ground.y);
  }
  const planted = samples.filter((s) => s.y < lowest + 0.03 * rig.root.scale.y);
  const zs = planted.map((s) => s.z);
  rig.root.position.copy(keep);
  rig.root.rotation.copy(turn);
  rig.play([]);
  return { metres: Math.max(...zs) - Math.min(...zs), seconds: length };
}

type Stride = { metres: number; seconds: number };

function rootTravel(rig: QuadrupedRig, clips: string[]): Stride[] {
  const root = rig.model.getObjectByName("RigRoot_01");
  if (!root) throw new Error(`${rig.root.name}: no RigRoot_01`);
  const keep = { at: rig.root.position.clone(), turn: rig.root.rotation.clone(), scale: rig.root.scale.clone() };
  rig.root.position.set(0, 0, 0);
  rig.root.rotation.set(0, 0, 0);
  rig.root.scale.setScalar(1);
  const at = (clip: string, s: number) => {
    rig.play([[clip, s, 1]]);
    rig.root.updateMatrixWorld(true);
    return root.getWorldPosition(new THREE.Vector3());
  };
  const out = clips.map((clip) => {
    const seconds = rig.model.animations.find((c) => c.name === clip)?.duration;
    if (!seconds) throw new Error(`${rig.root.name}: no clip ${clip}`);
    const near = seconds * (47 / 48);
    const a = at(clip, 0);
    const b = at(clip, near);
    return { metres: (Math.hypot(b.x - a.x, b.z - a.z) * seconds) / near, seconds };
  });
  rig.root.position.copy(keep.at);
  rig.root.rotation.copy(keep.turn);
  rig.root.scale.copy(keep.scale);
  rig.play([]);
  return out;
}

export const castMuleDeer = (count: number) => castHerd(count, [], { coat: "elk", modelUrl: asset("models/doe.glb"), seed: 21 });
export const castElkBand = (count: number) => castHerd(count, [0, 3], { coat: "elk", modelUrl: asset("models/elk.glb"), seed: 41 });

export function fitDeer(herd: KuduActor[], elk: KuduActor[]) {
  const travel = herd.length ? rootTravel(herd[0]!, ["Walk", "Trot", "Run"]) : [];
  for (const clip of new Set([...herd, ...elk].flatMap((d) => d.model.animations))) {
    for (const track of clip.tracks) {
      if (track.name !== "RigRoot_01.position") continue;
      for (let i = 0; i < track.values.length; i += 3) {
        track.values[i] = track.values[0]!;
        track.values[i + 2] = track.values[2]!;
      }
    }
  }
  const fit = (all: KuduActor[], sample: KuduActor | undefined, height: number) => {
    if (!sample) return;
    sample.root.scale.setScalar(1);
    sample.play([["Stand_Breathing_01", 0, 1]]);
    sample.root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(sample.root, true);
    for (const a of all) a.root.scale.setScalar(height / (box.max.y - box.min.y));
    sample.play([]);
  };
  fit(herd, herd[0], DEER_HEIGHT);
  fit(elk, elk[1], ELK_HEIGHT);
  const scale = herd[0]?.root.scale.x ?? 1;
  return travel.map((g) => ({ metres: g.metres * scale, seconds: g.seconds })) as [Stride, Stride, Stride];
}

export async function castCougar(i: number) {
  const lion = await castLion(`Mountain lion ${i + 1}`, { modelUrl: asset("models/lion.glb"), textureBase: asset("textures/cougar"), mane: 1, nape: 1, body: 1, face: 0, seed: 7 + i * 5 });
  for (const coat of lion.coats) if (/^(Mane|Nape mane|Body fur|Face fur)$/.test(coat.name)) coat.removeFromParent();
  lion.root.scale.setScalar(COUGAR_SCALE);
  return lion;
}

export async function castCoyote() {
  const coyote = await castCanine("Coyote", "wolf", { modelUrl: asset("models/wolf.glb"), seed: 9 });
  coyote.root.scale.setScalar(COYOTE_SCALE);
  for (const coat of coyote.coats) coat.material.color.multiply(new THREE.Color("#e7c194"));
  coyote.root.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh && !(o as { coat?: unknown }).coat) (o.material as THREE.MeshStandardMaterial).color?.multiply(new THREE.Color("#d9b48a"));
  });
  return coyote;
}

export function lionGaits(lion: Lion) {
  return { lionWalk: strideOf(lion, "Walk", /^hand\.L$/), lionRun: strideOf(lion, "Run_Gallop", /^hand\.L$/) };
}

export async function castAnimals() {
  const herd = await castMuleDeer(26);
  const elk = await castElkBand(6);
  const [deerWalk, deerTrot, deerRun] = fitDeer(herd, elk);
  const cougars: Lion[] = [];
  for (let i = 0; i < 3; i++) cougars.push(await castCougar(i));
  const coyote = await castCoyote();
  const { lionWalk, lionRun } = lionGaits(cougars[0]!);
  return {
    herd: herd as KuduActor[],
    elk: elk as KuduActor[],
    cougars,
    coyote,
    gaits: { deerWalk, deerTrot, deerRun, lionWalk, lionRun },
    dispose() {
      for (const d of [...herd, ...elk]) d.dispose();
      for (const c of cougars) c.dispose();
      coyote.dispose?.();
    },
  };
}
export type Animals = Awaited<ReturnType<typeof castAnimals>>;
