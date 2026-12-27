import type { HandSide } from "real-actor/ik";
import * as THREE from "three";

import type { Puppet } from "../office-tower/body";
import { type Act, built, type Extra, newHandset, type RoleName } from "./people";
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

/** The same person on a floor `y` above (or below) the area's own. */
export const onLevel = (y: number, x: Extra): Extra => {
  const lift = (at: NonNullable<Extra["at"]>): NonNullable<Extra["at"]> => (at.length === 3 ? [at[0], at[1] + y, at[2]] : [at[0], y, at[1]]);
  return { ...x, at: x.at && lift(x.at), cues: x.cues?.map((c) => ({ ...c, at: lift(c.at) })) };
};

/** Standing, reading a phone held in front of the chest. */
export const texts = (x: Extra): Extra => ({
  ...x,
  act: "stand",
  async bring(_, parent) {
    const phone = await newHandset();
    parent.add(phone);
    const n = x.seed ?? Math.round(Math.abs((x.at?.[0] ?? 0) * 7));
    return (b, t) => {
      const both = n % 3 === 0;
      b.headTo(0.05 * Math.sin(t * 0.3 + n), 0.42 + 0.03 * Math.sin(t * 0.45 + n), 0, 0.9);
      b.hands.Right.to(b.at(both ? -0.05 : -0.1, 1.17, 0.27), b.ahead.clone().setY(1.0).addScaledVector(b.left, 0.35), b.ahead.clone().negate().setY(0.75), 1, b.at(-0.36, 1.02, -0.02));
      b.hands.Right.curl([0.5, 0.55, 0.6, 0.6, 0.55]);
      const { at, along: up, palm } = b.hands.Right.basis();
      phone.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(up, palm), up, palm));
      phone.position.copy(at).addScaledVector(up, 0.115).addScaledVector(palm, 0.03);
      if (!both) return;
      b.hands.Left.to(b.at(0.07, 1.18, 0.29), b.ahead.clone().setY(0.8).addScaledVector(b.left, -0.6), b.ahead.clone().negate().setY(0.4), 1, b.at(0.36, 1.02, -0.02));
      b.hands.Left.curl(0.7);
    };
  },
});

/** A bag set down at somebody's side; `side` -1 is their right hand. */
export const beside = (x: Extra, spec: BagSpec, side = -1): Extra => ({
  ...x,
  async bring(person, parent) {
    const [thing, more] = await Promise.all([built((k) => bag(k, { ...spec, tag: false })), x.bring?.(person, parent)]);
    const [ax = 0, , z = 0] = x.at?.length === 3 ? x.at : [x.at?.[0], 0, x.at?.[1]];
    const yaw = x.yaw ?? 0;
    const off = 0.27 + Math.max(spec.size[0], spec.size[2]) / 2;
    thing.position.set(ax + side * off * Math.cos(yaw) + 0.1 * Math.sin(yaw), 0, z - side * off * Math.sin(yaw) + 0.1 * Math.cos(yaw));
    thing.rotation.y = yaw + side * 0.25;
    parent.add(thing);
    return (b, t) => {
      thing.position.y = b.at(0, 0, 0).y;
      more?.(b, t);
    };
  },
});

/** People who know each other, in a loose ring facing its middle: one talks, the others listen, wait or read their phones. */
export const gathers = (x: number, z: number, roles: readonly RoleName[], n = 0, r = 0.42 + roles.length * 0.09): Extra[] =>
  roles.map((role, i) => {
    const a = (i / roles.length) * Math.PI * 2 + n * 1.3 + 0.25 * Math.sin(i * 5 + n);
    const child = role.startsWith("child");
    const person = stands(role, x + Math.sin(a) * r, z + Math.cos(a) * r, a + Math.PI + 0.3 * Math.sin(i * 3 + n), child ? "stand" : (["talk", "stand", "arms", "stand"] as const)[(i + n) % 4]!, { seed: n * 7 + i });
    const act = !child && (i + n) % 4 === 3 ? texts(person) : person;
    return !child && (i + n) % 2 === 0 ? beside(act, BAGS[(n * 3 + i) % BAGS.length]!, n % 2 ? 1 : -1) : act;
  });

type Luggage = `#${string}` | number | undefined;
type InLine = readonly [x: number, role: RoleName, luggage?: Luggage, act?: Act];
export const queueing = (z: number, yaw: Yaw, people: readonly InLine[]): Extra[] =>
  people.map(([x, role, luggage, act], i) => {
    const wobble = Math.sin(x * 7.3 + z);
    const turn = (i * 3 + Math.round(z)) % 5;
    const at = stands(role, x, z + wobble * 0.12, yaw + wobble * 0.22, act ?? (["stand", "phone", "stand", "arms", "stand"] as const)[turn]!, typeof luggage === "string" ? { pack: luggage } : {});
    const person = !act && turn === 4 && typeof luggage !== "number" ? texts(at) : at;
    return typeof luggage === "number" ? tows(person, BAGS[luggage]!) : person;
  });
