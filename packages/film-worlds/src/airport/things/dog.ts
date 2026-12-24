import * as THREE from "three";

import { Kit } from "../kit";
import { loadMaterials } from "../materials";
import { model } from "../models";

/** Walk of a 62 cm shepherd: ground covered by one full stride, share of it each paw is down, order of the paws. */
const [STRIDE, DOWN] = [0.86, 0.64];
const LEGS = [
  { bones: ["L_Thigh", "L_Calf", "L_Foot"], at: 0, lift: 0.05 },
  { bones: ["L_UpperArm", "L_Forearm", "L_Hand"], at: 0.25, lift: 0.06 },
  { bones: ["R_Thigh", "R_Calf", "R_Foot"], at: 0.5, lift: 0.05 },
  { bones: ["R_UpperArm", "R_Forearm", "R_Hand"], at: 0.75, lift: 0.06 },
] as const;

const ACROSS = new THREE.Vector3(1, 0, 0);
const turn = (a: THREE.Vector3, b: THREE.Vector3) => Math.atan2(a.y * b.z - a.z * b.y, a.y * b.y + a.z * b.z);

export interface Dog {
  object: THREE.Object3D;
  /** Where the leash clips on, in the dog's own metres. */
  collar: THREE.Vector3;
  /** `walked`: metres covered, so that paws stay planted while the object moves along its +z; null stands still. `sniff` 0 to 1 lowers the nose. */
  pose: (t: number, walked: number | null, sniff?: number) => void;
}

/** Working dog in a marked harness, standing on y = 0, nose to +z. */
export async function workingDog(): Promise<Dog> {
  const object = await model("dog", 0.8);
  const k = new Kit();
  // Harness: a dark band round the chest behind the elbows and a pale strap across the breast.
  const band = Array.from({ length: 33 }, (_, i) => (i / 32) * Math.PI * 2);
  k.strap("fabric#15181b", band.map((a) => [Math.sin(a) * 0.118, 0.485 + Math.cos(a) * 0.138, 0.17]), 0.05, [0, 0, 1], 0.006);
  k.box("fabric#15181b", 0.15, 0.014, 0.17, 0, 0.617, 0.13, { bevel: 0.006 });
  k.pipe("chrome", [[-0.018, 0.632, 0.09], [0, 0.65, 0.09], [0.018, 0.632, 0.09]], 0.003, { bend: 0.01, sides: 8 });
  const set = await loadMaterials(k.keys);
  const harness = new THREE.Group().add(...k.build(set.get));
  object.updateMatrixWorld(true);
  const bone = (name: string) => {
    const found = object.getObjectByName(`dog_${name}`);
    if (!found) throw new Error(`dog: no bone ${name}`);
    return found;
  };
  const [chest, pelvis, neck, head] = [bone("Spine2"), bone("Pelvis"), bone("Neck"), bone("Head")];
  object.add(harness);
  chest.attach(harness);

  const bones: THREE.Object3D[] = [];
  object.traverse((o) => o instanceof THREE.Bone && bones.push(o));
  const rest = bones.map((b) => ({ b, q: b.quaternion.clone(), p: b.position.clone() }));
  const inverse = new THREE.Matrix4();
  const here = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3()).applyMatrix4(inverse);
  /** Turns a bone about the dog's own left-right axis. */
  const pitch = (o: THREE.Object3D, angle: number, axis = ACROSS) => {
    const parent = o.parent!.getWorldQuaternion(new THREE.Quaternion());
    const world = object.getWorldQuaternion(new THREE.Quaternion());
    const local = axis.clone().applyQuaternion(world).applyQuaternion(parent.invert());
    o.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(local, angle));
    o.updateWorldMatrix(false, true);
  };
  inverse.copy(object.matrixWorld).invert();
  const legs = LEGS.map((leg) => {
    const [a, b, c] = leg.bones.map(bone) as [THREE.Object3D, THREE.Object3D, THREE.Object3D];
    const [pa, pb, pc] = [here(a), here(b), here(c)];
    return { ...leg, a, b, c, paw: pc, bend: Math.sign(turn(pb.clone().sub(pa), pc.clone().sub(pa))) };
  });

  const pose: Dog["pose"] = (t, walked, sniff = 0) => {
    object.updateWorldMatrix(true, false);
    inverse.copy(object.matrixWorld).invert();
    for (const { b, q, p } of rest) {
      b.quaternion.copy(q);
      b.position.copy(p);
    }
    const phase = (walked ?? 0) / STRIDE;
    const going = walked === null ? 0 : 1;
    pelvis.updateWorldMatrix(true, true);
    pitch(chest, Math.sin(t * 5.2) * 0.004);
    pitch(neck, 0.16 * going + sniff * 0.75 + Math.sin(phase * Math.PI * 4) * 0.025 * going);
    pitch(head, -0.1 * going - sniff * 0.1 + Math.sin(t * 0.7) * 0.03);
    pitch(head, Math.sin(t * 0.9) * 0.14 * (1 - sniff), new THREE.Vector3(0, 1, 0));
    pitch(bone("Tail"), 0.25, ACROSS);
    pitch(bone("Tail"), Math.sin(t * 4.1) * 0.13, new THREE.Vector3(0, 1, 0));
    for (const leg of legs) {
      const u = (((phase + leg.at) % 1) + 1) % 1;
      const down = u < DOWN;
      const s = down ? 0 : (u - DOWN) / (1 - DOWN);
      const reach = STRIDE * DOWN;
      const target = leg.paw.clone();
      target.z += going * (down ? reach * (0.5 - u / DOWN) : reach * (-0.5 + s * s * (3 - 2 * s)));
      target.y += going * (down ? 0 : Math.sin(s * Math.PI) * leg.lift);
      const keep = leg.c.getWorldQuaternion(new THREE.Quaternion());
      const pa = here(leg.a);
      const upper = here(leg.b).sub(pa);
      const lower = here(leg.c).sub(here(leg.b));
      const [l1, l2] = [upper.length(), lower.length()];
      const to = target.sub(pa);
      const d = Math.min(to.length(), (l1 + l2) * 0.999);
      const inner = Math.acos(THREE.MathUtils.clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1));
      pitch(leg.a, turn(upper, to) - leg.bend * inner);
      pitch(leg.b, turn(here(leg.c).sub(here(leg.b)), pa.clone().addScaledVector(to, d / to.length()).sub(here(leg.b))));
      const parent = leg.c.parent!.getWorldQuaternion(new THREE.Quaternion());
      leg.c.quaternion.copy(parent.invert().multiply(keep));
      leg.c.updateWorldMatrix(false, true);
      if (!down) pitch(leg.c, going * Math.sin(s * Math.PI) * 0.75);
    }
  };
  pose(0, null);
  return { object, collar: new THREE.Vector3(0, 0.65, 0.09), pose };
}
