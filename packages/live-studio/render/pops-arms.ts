import { auditArmAnatomy } from "real-actor/ik";
import * as THREE from "three";

import { ARM } from "../checks/pops.mjs";
import type { Rig } from "./pops-rig";

const UNJUDGED = {
  elbowMinDeg: -Infinity,
  upperArmTwistMaxDeg: Infinity,
  wristRollMaxDeg: Infinity,
};
const JOINT_FAULT: Record<string, string> = {
  forearmTwistMaxDeg: "forearm twisted",
  wristBendMaxDeg: "wrist folded",
  elbowMaxDeg: "elbow overbent",
  armRaiseMaxDeg: "upper arm raised",
};
const VOLUME_BONES = [
  ["head", "Head"],
  ["chest", "Spine"],
  ["chest", "Spine1"],
  ["chest", "Spine2"],
] as const;

export interface ArmHit {
  owner: string;
  fault: string;
  value?: number;
  body: THREE.Object3D[];
}

interface Volume {
  name: "head" | "chest";
  bone: THREE.Object3D;
  center: THREE.Vector3;
  radii: THREE.Vector3;
}

interface Chain {
  side: "Left" | "Right";
  upper: THREE.Object3D;
  fore: THREE.Object3D;
  hand: THREE.Object3D;
  tip: THREE.Object3D | undefined;
}

interface Body {
  rig: Rig;
  chains: Chain[];
  volumes: Volume[];
}

const percentile = (sorted: number[], p: number) => sorted[Math.floor(p * (sorted.length - 1))]!;

const volumeOf = (skins: THREE.SkinnedMesh[], name: Volume["name"], bone: THREE.Object3D) => {
  const points: [number[], number[], number[]] = [[], [], []];
  const under = new Set<THREE.Object3D>();
  if (name === "head")
    bone.traverse((o) => {
      under.add(o);
    });
  else under.add(bone);
  const v = new THREE.Vector3();
  for (const mesh of skins) {
    const { bones, boneInverses } = mesh.skeleton;
    const at = bones.indexOf(bone as THREE.Bone);
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    if (at < 0 || !position || !skinIndex || !skinWeight) continue;
    const mine = new Set(bones.flatMap((b, i) => (under.has(b) ? [i] : [])));
    for (let i = 0; i < position.count; i++) {
      let weight = 0;
      for (let c = 0; c < 4; c++)
        if (mine.has(skinIndex.getComponent(i, c))) weight += skinWeight.getComponent(i, c);
      if (weight < 0.5) continue;
      v.fromBufferAttribute(position, i).applyMatrix4(mesh.bindMatrix).applyMatrix4(boneInverses[at]!);
      points[0].push(v.x);
      points[1].push(v.y);
      points[2].push(v.z);
    }
  }
  if (points[0].length < 20) return [];
  const [low, high] = [0.05, 0.95].map((p) =>
    new THREE.Vector3().fromArray(points.map((axis) => percentile(axis.sort((a, b) => a - b), p))),
  ) as [THREE.Vector3, THREE.Vector3];
  const radii = high.clone().sub(low).multiplyScalar(0.5);
  return [{ name, bone, center: low.add(high).multiplyScalar(0.5), radii }];
};

export const armSampler = (
  frameMetres: (p: THREE.Vector3) => number,
  inView: (p: THREE.Vector3) => boolean,
) => {
  const bodies = new Map<Rig, Body | null>();
  let present: Body[] = [];

  const bodyOf = (rig: Rig) => {
    let body = bodies.get(rig);
    if (body !== undefined) return body;
    const bone = (name: string) => rig.root.getObjectByName(`mixamorig${name}`);
    const chains = (["Left", "Right"] as const).flatMap((side): Chain[] => {
      const upper = bone(`${side}Arm`);
      const fore = bone(`${side}ForeArm`);
      const hand = bone(`${side}Hand`);
      const tip = [4, 3, 1].map((n) => bone(`${side}HandMiddle${n}`)).find(Boolean);
      return upper && fore && hand ? [{ side, upper, fore, hand, tip }] : [];
    });
    const volumes = VOLUME_BONES.flatMap(([name, joint]) => {
      const at = bone(joint);
      return at ? volumeOf(rig.skins, name, at) : [];
    });
    body = chains.length ? { rig, chains, volumes } : null;
    bodies.set(rig, body);
    return body;
  };

  const sharedOfPicture = ({ upper, fore, hand }: Chain) => {
    const [a, b, c] = [upper, fore, hand].map((o) => o.getWorldPosition(new THREE.Vector3())) as [
      THREE.Vector3,
      THREE.Vector3,
      THREE.Vector3,
    ];
    return inView(b) || inView(c) ? (a.distanceTo(b) + b.distanceTo(c)) / frameMetres(b) : 0;
  };

  return {
    see(rig: Rig) {
      const body = bodyOf(rig);
      if (body) present.push(body);
    },
    judge() {
      const hits: ArmHit[] = [];
      const solid = present.flatMap(({ rig, volumes }) =>
        volumes.map((volume) => ({
          ...volume,
          rig,
          into: volume.bone.matrixWorld.clone().invert(),
        })),
      );
      const point = new THREE.Vector3();
      for (const { rig, chains } of present) {
        const found = new Map<string, number | undefined>();
        for (const chain of chains) {
          const share = sharedOfPicture(chain);
          if (share < ARM.share) continue;
          const side = chain.side.toLowerCase();
          const limits = {
            ...UNJUDGED,
            ...ARM.limits,
            ...(share < ARM.largeShare ? { armRaiseMaxDeg: Infinity } : {}),
          };
          const audit = auditArmAnatomy(rig.root, { sides: [chain.side], checkSkin: false, limits });
          for (const { metric, value } of audit.violations)
            found.set(`${side} ${JOINT_FAULT[metric]}`, value);
          for (const [part, joint] of [
            ["wrist", chain.hand],
            ["fingers", chain.tip],
            ["elbow", chain.fore],
          ] as const) {
            if (!joint) continue;
            for (const volume of solid) {
              joint.getWorldPosition(point).applyMatrix4(volume.into).sub(volume.center);
              if (point.divide(volume.radii).length() >= ARM.buried) continue;
              const whose = volume.rig === rig ? "their own" : `${volume.rig.name}'s`;
              found.set(`${side} ${part} inside ${whose} ${volume.name}`, undefined);
            }
          }
        }
        for (const [fault, value] of found)
          hits.push({
            owner: rig.name,
            fault,
            ...(value === undefined ? {} : { value }),
            body: rig.body,
          });
      }
      present = [];
      return hits;
    },
  };
};
