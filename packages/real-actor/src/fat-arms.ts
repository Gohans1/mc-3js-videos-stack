import * as THREE from "three";

import { bodySolid, type BodySolid, limbRadius } from "./body-solids";
import { fattenGrowth } from "./wardrobe";

const { lerp, smoothstep } = THREE.MathUtils;

interface Section {
  h: number;
  x: number;
  z: number;
  side: number;
  deep: number;
}

function between(sections: readonly Section[], h: number): Section {
  const next = sections.findIndex((s) => s.h > h);
  if (next <= 0) return sections[next < 0 ? sections.length - 1 : 0]!;
  const [a, b] = [sections[next - 1]!, sections[next]!];
  const t = (h - a.h) / (b.h - a.h);
  const mix = (key: keyof Section) => lerp(a[key], b[key], t);
  return { h, x: mix("x"), z: mix("z"), side: mix("side"), deep: mix("deep") };
}

function surface({ x, z, side, deep }: Section, across: number, ahead: number) {
  const a = (across / side) ** 2 + (ahead / deep) ** 2;
  const b = (across * x) / side ** 2 + (ahead * z) / deep ** 2;
  const c = (x / side) ** 2 + (z / deep) ** 2 - 1;
  return a > 0 ? (b + Math.sqrt(Math.max(b * b - a * c, 0))) / a : 0;
}

const atLeast = (x: number, floor: number, ease: number) =>
  x >= floor + ease ? x : x <= floor - ease ? floor : floor + (x - floor + ease) ** 2 / (4 * ease);

export function fatArms(person: THREE.Object3D, prefix = "mixamorig") {
  const find = (name: string) =>
    person.getObjectByName(`${prefix}${name}`) ?? person.getObjectByName(name);
  const arms = (["Left", "Right"] as const).flatMap((side) => {
    const [upper, fore, hand] = ["Arm", "ForeArm", "Hand"].map((part) => find(`${side}${part}`));
    return upper && fore && hand ? [{ side, upper, fore, hand, knuckle: find(`${side}HandMiddle1`) ?? hand }] : [];
  });
  const moved = arms.flatMap(({ upper, fore }) => [upper, fore]);
  const was = moved.map(() => new THREE.Quaternion());
  const trunk = ["Hips", "Neck", "LeftArm", "RightArm"].map(find);
  let made: { solid: BodySolid; thick: number[] } | undefined;
  let held = false;

  const aim = (bone: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3) => {
    const origin = bone.getWorldPosition(new THREE.Vector3());
    const turn = new THREE.Quaternion().setFromUnitVectors(
      from.clone().sub(origin).normalize(),
      to.clone().sub(origin).normalize(),
    );
    const world = bone.getWorldQuaternion(new THREE.Quaternion()).premultiply(turn);
    bone.quaternion.copy(bone.parent!.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(world)).normalize();
    bone.updateMatrixWorld(true);
  };

  return {
    undo() {
      if (held) moved.forEach((bone, i) => bone.quaternion.copy(was[i]!));
      held = false;
    },
    apply() {
      const amount: number = person.userData.fattened;
      if (!(amount > 0) || !trunk.every(Boolean)) return;
      person.updateMatrixWorld(true);
      made ??= {
        solid: bodySolid(person, prefix),
        thick: arms.map(({ side }) => limbRadius(person, `${side}ForeArm`, `${side}Hand`, prefix)),
      };
      const size = person.getWorldScale(new THREE.Vector3()).x;
      const [hips, neck, leftArm, rightArm] = trunk.map((bone) => bone!.getWorldPosition(new THREE.Vector3()));
      const up = neck!.clone().sub(hips!);
      const tall = up.length();
      up.normalize();
      const left = leftArm!.clone().sub(rightArm!).projectOnPlane(up).normalize();
      const ahead = new THREE.Vector3().crossVectors(left, up);
      const sections = made.solid.trunk!()
        .map(({ middle, side, deep }) => {
          const from = middle.sub(hips!);
          return { h: from.dot(up) / tall, x: from.dot(left), z: from.dot(ahead), side, deep };
        })
        .sort((a, b) => a.h - b.h);
      if (!sections.length) return;

      const push = (p: THREE.Vector3, radius: number) => {
        const h = p.clone().sub(hips!).dot(up) / tall;
        const out = p.clone().sub(hips!).addScaledVector(up, -h * tall);
        const r = out.length();
        const inBand = smoothstep(h, -0.5, -0.2) * (1 - smoothstep(h, 0.95, 1.15));
        if (r < 1e-6 || inBand <= 0) return new THREE.Vector3();
        out.divideScalar(r);
        const [across, front] = [out.dot(left), out.dot(ahead)];
        const reach = surface(between(sections, h), across, front);
        if (reach <= 0) return new THREE.Vector3();
        const grown = fattenGrowth(h);
        const k =
          amount *
          (grown.side * across ** 2 +
            lerp(grown.back, grown.front, smoothstep(front, -0.2, 0.5)) * front ** 2);
        const slim = reach / (1 + k);
        const near = smoothstep(r / slim, 0.2, 0.8);
        const carried = r + (reach - slim) * near * (1 - smoothstep((r - reach) / size, 0.08, 0.3));
        const floor = (reach + radius) * smoothstep(carried / reach, 0.15, 0.6);
        return out.multiplyScalar((atLeast(carried, floor, 0.04 * size) - r) * inBand);
      };

      moved.forEach((bone, i) => was[i]!.copy(bone.quaternion));
      held = true;
      arms.forEach(({ upper, fore, hand, knuckle }, i) => {
        const [E, W, K] = [fore, hand, knuckle].map((bone) => bone.getWorldPosition(new THREE.Vector3()));
        const radius = made!.thick[i]!;
        const elbow = push(E!, radius);
        const wrist = push(W!, radius * 0.5);
        const fingers = push(K!, radius * 0.3).sub(wrist);
        const middle = push(E!.clone().lerp(W!, 0.5), radius).addScaledVector(elbow, -0.5).addScaledVector(wrist, -0.5);
        const E2 = E!.clone().add(elbow).add(middle);
        const W2 = W!.clone().add(wrist).add(middle);
        if (fingers.dot(wrist) > 0) W2.add(fingers.projectOnVector(wrist));
        aim(upper, E!, E2);
        aim(fore, hand.getWorldPosition(new THREE.Vector3()), W2);
      });
    },
  };
}
