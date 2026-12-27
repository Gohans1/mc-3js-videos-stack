import type { HandSide } from "real-actor/ik";
import * as THREE from "three";

import type { Puppet } from "../office-tower/body";
import { type Act, built, type Extra, type RoleName } from "./people";
import { bag, BAGS, type BagSpec } from "./things/luggage";

type Yaw = number;
export const [AWAY, LEFT, RIGHT] = [Math.PI, Math.PI / 2, -Math.PI / 2];

export const CLIP_SEAT = 0.47;
export const sits = (role: RoleName, x: number, z: number, yaw: Yaw, seat: number, act: Act = "sit"): Extra => ({ role, at: [x, seat - CLIP_SEAT, z], yaw, act });
export const stands = (role: RoleName, x: number, z: number, yaw: Yaw, act: Act = "stand", more: Partial<Extra> = {}): Extra => ({ role, at: [x, z], yaw, act, ...more });
export const PACE = 0.9;
export function walks(role: RoleName, from: readonly [number, number], to: readonly [number, number], opts: { act?: Act; speed?: number; delay?: number } = {}): Extra {
  const far = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const lasts = far / (opts.speed ?? PACE);
  const act = opts.act ?? "walk";
  const cues: Extra["cues"] = [];
  let t = -(opts.delay ?? 0);
  let at: readonly [number, number] = from;
  cues.push({ t, at: [...from], act, jump: true });
  while (t + lasts < 90) {
    t += lasts;
    at = at === from ? to : from;
    if (t + lasts < 90) cues.push({ t: t - 0.05, at: [...at], act });
  }
  cues.push({ t, at: [...at], act: "stand" });
  return { role, cues };
}

export type Way = readonly [number, number, number];
export const place = (b: Puppet, side: HandSide, wrist: Way, along: Way, palm: Way, curl: number) => {
  b.hands[side].to(new THREE.Vector3(...wrist), new THREE.Vector3(...along), new THREE.Vector3(...palm));
  b.hands[side].curl(curl);
};

export const handsOn = (left: Way, right: Way, along: Way, palm: Way = [0, -1, 0], curl = 0.25) => (b: Puppet) => {
  place(b, "Left", left, along, palm, curl);
  place(b, "Right", right, along, palm, curl);
};

export const grips = (left: Way, right: Way, along: Way) => (b: Puppet) => {
  const across = new THREE.Vector3(...right).sub(new THREE.Vector3(...left)).normalize();
  place(b, "Left", left, along, across.toArray(), 0.35);
  place(b, "Right", right, along, across.negate().toArray(), 0.35);
};

export const tows = (x: Extra, spec: BagSpec): Extra => ({
  ...x,
  busy: "Right",
  async bring(_, parent) {
    const PULL = 0.42;
    const [, h, d] = spec.size;
    const thing = await built((k) => k.at(0, 0, d / 2 - 0.03, 0, () => bag(k, { ...spec, handle: PULL, tag: false })));
    parent.add(thing);
    const reach = h + PULL - 0.02;
    thing.rotation.order = "YXZ";
    return (b) => {
      const back = b.ahead.clone().negate();
      const down = new THREE.Vector3(0, -1, 0).addScaledVector(back, 0.25).normalize();
      const wrist = b.at(-0.27, 0.8, -0.14);
      b.hands.Right.to(wrist, down, back);
      b.hands.Right.curl(1.35);
      const grip = wrist.clone().addScaledVector(down, 0.085).addScaledVector(back, 0.03);
      const floor = b.at(0, 0, 0).y;
      const lean = Math.acos(Math.min(1, (grip.y - floor) / reach));
      thing.position.copy(grip).addScaledVector(back, reach * Math.sin(lean)).setY(floor);
      thing.rotation.set(-lean, Math.atan2(back.x, back.z), 0);
    };
  },
});

type Luggage = `#${string}` | number | undefined;
type InLine = readonly [x: number, role: RoleName, luggage?: Luggage, act?: Act];
export const queueing = (z: number, yaw: Yaw, people: readonly InLine[]): Extra[] =>
  people.map(([x, role, luggage, act], i) => {
    const wobble = Math.sin(x * 7.3 + z);
    const person = stands(role, x, z + wobble * 0.12, yaw + wobble * 0.22, act ?? (["stand", "phone", "stand", "arms"] as const)[(i * 3 + Math.round(z)) % 4]!, typeof luggage === "string" ? { pack: luggage } : {});
    return typeof luggage === "number" ? tows(person, BAGS[luggage]!) : person;
  });
