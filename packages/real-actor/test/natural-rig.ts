import * as THREE from "three";

import { type ActSpec, type Cue, perform, type Performer, type PerformOptions } from "../src/perform";

export const FINGERS = ["Thumb", "Index", "Middle", "Ring", "Pinky"] as const;
export const SIDES = [
  ["Left", 1],
  ["Right", -1],
] as const;

export const bone = (name: string, at: [number, number, number], parent: THREE.Object3D) => {
  const b = new THREE.Bone();
  b.name = name;
  b.position.set(...at);
  parent.add(b);
  return b;
};

export const rig = () => {
  const person = new THREE.Group() as Performer;
  const hips = bone("mixamorigHips", [0, 0.95, 0], person);
  for (const [side, out] of SIDES) {
    const upper = bone(`mixamorig${side}UpLeg`, [0.09 * out, -0.05, 0], hips);
    const lower = bone(`mixamorig${side}Leg`, [0, -0.43, 0], upper);
    const foot = bone(`mixamorig${side}Foot`, [0, -0.43, 0], lower);
    bone(`mixamorig${side}ToeBase`, [0, -0.06, 0.13], foot);
    const hand = bone(`mixamorig${side}Hand`, [0.25 * out, -0.1, 0], hips);
    FINGERS.forEach((finger, i) => {
      let last: THREE.Object3D = hand;
      for (const k of [1, 2, 3]) {
        const knuckle: [number, number, number] =
          finger === "Thumb" ? [-0.03 * out, -0.03, 0.035] : [0, -0.09, 0.02 * (2.5 - i)];
        last = bone(`mixamorig${side}Hand${finger}${k}`, k === 1 ? knuckle : [0, -0.03, 0], last);
      }
    });
  }
  const geometry = new THREE.BoxGeometry(0.1, 0.1, 0.1);
  const zero = new Float32Array(geometry.getAttribute("position").count * 3);
  geometry.morphAttributes.position = [0, 1].map(() => new THREE.BufferAttribute(zero, 3));
  const face = new THREE.Mesh(geometry);
  face.morphTargetDictionary = { eyeBlinkLeft: 0, eyeBlinkRight: 1 };
  face.morphTargetInfluences = [0, 0];
  person.add(face);
  person.updateMatrixWorld(true);
  return { person, face };
};

export const turn = (name: string, keys: [number, number, number][], times = [0, 1]) =>
  new THREE.QuaternionKeyframeTrack(
    `${name}.quaternion`,
    times,
    keys.flatMap((e) => new THREE.Quaternion().setFromEuler(new THREE.Euler(...e)).toArray()),
  );

export const fists = SIDES.flatMap(([side, out]) =>
  FINGERS.flatMap((finger) =>
    [1, 2, 3].map((k) => {
      const curl: [number, number, number] = [0, 0, -1.35 * out];
      return turn(`mixamorig${side}Hand${finger}${k}`, [curl, curl]);
    }),
  ),
);

export const boxer = [
  new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 0.903, 0, 0, 0.903, 0]),
  ...SIDES.flatMap(([side, out]) => {
    const pose: [string, [number, number, number]][] = [
      ["UpLeg", [-0.25 * out, 0, 0.22 * out]],
      ["Foot", [0.25 * out, 0, -0.22 * out]],
    ];
    return pose.map(([part, e]) => turn(`mixamorig${side}${part}`, [e, e]));
  }),
];

export const hangLegsOffASidewaysSpine = (person: THREE.Object3D, tracks: THREE.KeyframeTrack[]) => {
  const spine = bone("mixamorigSpine", [0, 0.1, 0], person.getObjectByName("mixamorigHips")!);
  spine.rotation.z = Math.PI / 2;
  person.updateMatrixWorld(true);
  const back = spine.quaternion.clone().invert();
  for (const [side] of SIDES) spine.attach(person.getObjectByName(`mixamorig${side}UpLeg`)!);
  return tracks.map((track) => {
    if (!track.name.endsWith("UpLeg.quaternion")) return track;
    const moved = track.clone();
    for (let i = 0; i < moved.values.length; i += 4)
      new THREE.Quaternion().fromArray(moved.values, i).premultiply(back).toArray(moved.values, i);
    return moved;
  });
};

export const swing = SIDES.map(([side, out]) =>
  turn(
    `mixamorig${side}UpLeg`,
    [
      [0.5 * out, 0, 0],
      [-0.5 * out, 0, 0],
      [0.5 * out, 0, 0],
    ],
    [0, 0.5, 1],
  ),
);

export const clip = (name: string, tracks: THREE.KeyframeTrack[]): ActSpec => ({
  motion: new THREE.AnimationClip(name, 1, tracks),
});

export const curls = (person: THREE.Object3D, side: "Left" | "Right") => {
  person.updateMatrixWorld(true);
  const at = (name: string) =>
    person.getObjectByName(`mixamorig${side}Hand${name}`)!.getWorldPosition(new THREE.Vector3());
  return FINGERS.slice(1).map((finger) => {
    const points = [at(""), at(`${finger}1`), at(`${finger}2`), at(`${finger}3`)];
    const along = points.slice(1).map((p, i) => p.clone().sub(points[i]!));
    return THREE.MathUtils.radToDeg(along[0]!.angleTo(along[1]!) + along[1]!.angleTo(along[2]!));
  });
};

export const stand = (act: ActSpec, options: PerformOptions = {}, at: [number, number] = [0, 0]) => {
  const { person, face } = rig();
  const cues: Cue[] = [{ t: 0, at, act: "a", yaw: 0 }];
  return { person, face, show: perform(person, { a: act }, cues, options) };
};

export const frames = Array.from({ length: 900 }, (_, i) => i / 30);
export const lidsAt = (show: ReturnType<typeof perform>, face: THREE.Mesh, t: number) => {
  show.at(t);
  return [...face.morphTargetInfluences!] as [number, number];
};
export const shutFrame = () => {
  const { face, show } = stand(clip("Idle_Loop", fists));
  return frames.find((t) => lidsAt(show, face, t)[0] > 0.9)!;
};
