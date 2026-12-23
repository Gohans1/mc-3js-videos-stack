import * as THREE from "three";

import type { Performer } from "../src/perform";
import { bone } from "./leg-rig";

export const skinnedRig = () => {
  const person = new THREE.Group() as Performer;
  const hips = bone("mixamorigHips", [0, 0.95, 0], person);
  const spine = bone("mixamorigSpine", [0, 0.1, 0], hips);
  const chest = bone("mixamorigSpine2", [0, 0.2, 0], spine);
  const neck = bone("mixamorigNeck", [0, 0.2, 0], chest);
  const head = bone("mixamorigHead", [0, 0.1, 0], neck);
  const flesh: [THREE.Bone, [number, number, number], number][] = [
    [hips, [0, 0.1, 0], 0.1],
    [spine, [0, 0.2, 0], 0.1],
    [chest, [0, 0.2, 0], 0.1],
    [neck, [0, 0.1, 0], 0.05],
    [head, [0, 0.15, 0], 0.1],
  ];
  for (const [side, x] of [
    ["Left", 1],
    ["Right", -1],
  ] as const) {
    const upper = bone(`mixamorig${side}UpLeg`, [0.1 * x, -0.05, 0], hips);
    const lower = bone(`mixamorig${side}Leg`, [0, -0.43, 0], upper);
    const foot = bone(`mixamorig${side}Foot`, [0, -0.43, 0], lower);
    const toe = bone(`mixamorig${side}ToeBase`, [0, -0.02, 0.13], foot);
    const arm = bone(`mixamorig${side}Arm`, [0.2 * x, 0.15, 0], chest);
    const fore = bone(`mixamorig${side}ForeArm`, [0, -0.28, 0], arm);
    const hand = bone(`mixamorig${side}Hand`, [0, -0.26, 0], fore);
    const tip = bone(`mixamorig${side}HandMiddle3`, [0, -0.09, 0], hand);
    flesh.push(
      [upper, [0, -0.43, 0], 0.08],
      [lower, [0, -0.43, 0], 0.06],
      [foot, [0, -0.02, 0.13], 0.04],
      [toe, [0, 0, 0.06], 0.02],
      [arm, [0, -0.28, 0], 0.05],
      [fore, [0, -0.26, 0], 0.04],
      [hand, [0, -0.09, 0], 0.03],
      [tip, [0, 0, 0], 0.001],
    );
  }
  person.updateMatrixWorld(true);

  const bones = flesh.map(([b]) => b);
  const position: number[] = [];
  const index: number[] = [];
  flesh.forEach(([b, to, thick], i) => {
    const from = b.getWorldPosition(new THREE.Vector3());
    for (const along of [0, 0.5, 1])
      for (const dx of [-thick, thick])
        for (const dz of [-thick, thick]) {
          position.push(from.x + to[0] * along + dx, from.y + to[1] * along, from.z + to[2] * along + dz);
          index.push(i, 0, 0, 0);
        }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(index, 4));
  geometry.setAttribute(
    "skinWeight",
    new THREE.Float32BufferAttribute(index.map((_, i) => (i % 4 ? 0 : 1)), 4),
  );
  const skin = new THREE.SkinnedMesh(geometry);
  person.add(skin);
  skin.bind(new THREE.Skeleton(bones));

  const lows = (ground: (x: number, z: number) => number = () => 0) => {
    person.updateMatrixWorld(true);
    const v = new THREE.Vector3();
    let lowest = Infinity;
    for (let i = 0; i < position.length / 3; i++) {
      skin.getVertexPosition(i, v).applyMatrix4(skin.matrixWorld);
      lowest = Math.min(lowest, v.y - ground(v.x, v.z));
    }
    return lowest;
  };
  return { person, hips, lowest: lows };
};

export const quat = (x: number, z = 0) =>
  new THREE.Quaternion().setFromEuler(new THREE.Euler(x, 0, z)).toArray();

export const clipOf = (
  name: string,
  duration: number,
  hipsAt: [number, number, number][],
  turns: Record<string, number[][]> = {},
) => {
  const times = (n: number) => Array.from({ length: n }, (_, i) => (n > 1 ? (i / (n - 1)) * duration : 0));
  return new THREE.AnimationClip(name, duration, [
    new THREE.VectorKeyframeTrack("mixamorigHips.position", times(hipsAt.length), hipsAt.flat()),
    ...Object.entries(turns).map(
      ([bone, keys]) =>
        new THREE.QuaternionKeyframeTrack(`mixamorig${bone}.quaternion`, times(keys.length), keys.flat()),
    ),
  ]);
};
