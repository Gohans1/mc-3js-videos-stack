import { ARKIT_EXPRESSIONS, blendExpressions, chatterVisemes, composeFace, scaleExpression } from "real-actor/expressions";
import * as THREE from "three";

import type { Crockery, Larder } from "../food";
import { dice, mesh, place, slab } from "../kit";
import { TABLE_TOP } from "../layout";
import type { Materials } from "../materials";
import { tumbler } from "../sets/drinks";
import { between, clamp01, type Grip, type Key, type Puppet } from "./body";
import { carryFlat, type HandTools, holdUpright, seat, type Tool, useTool } from "./hands";

export type Face = Record<string, number>;
export const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
const DOWN = V(0, -1, 0);
const X = ARKIT_EXPRESSIONS;

export interface Part {
  b: Puppet;
  mouth: () => THREE.Vector3;
  seed: number;
  m: Materials;
  tools: HandTools;
  food: Larder;
  china: Crockery;
  add: <T extends THREE.Object3D>(prop: T) => T;
  plate: THREE.Vector3;
  faceOf: (id: string) => THREE.Vector3 | undefined;
}
export type Act = (part: Part) => (t: number) => Face;

export const MOODS = {
  calm: X.calm,
  happy: scaleExpression(X.smile, 0.7),
  laughing: X.laugh,
  focused: blendExpressions(X.focus, X.neutral, 0.45),
  bored: scaleExpression(X.tired, 0.5),
  worried: { browInnerUp: 0.7, browDownLeft: 0.25, browDownRight: 0.25, mouthFrownLeft: 0.35, mouthFrownRight: 0.35, mouthPressLeft: 0.2, mouthPressRight: 0.2 },
  stern: { browDownLeft: 0.7, browDownRight: 0.7, eyeSquintLeft: 0.3, eyeSquintRight: 0.3, mouthPressLeft: 0.35, mouthPressRight: 0.35 },
  blissful: { ...scaleExpression(X.smile, 0.55), eyeSquintLeft: 0.55, eyeSquintRight: 0.55, browInnerUp: 0.3 },
} satisfies Record<string, Face>;
export type Mood = keyof typeof MOODS;

const wave = (t: number, hz: number, seed: number) => Math.sin(t * hz * Math.PI * 2 + seed * 1.7);
const drift = (t: number, seed: number) => 0.6 * wave(t, 0.11, seed) + 0.4 * wave(t, 0.27, seed + 2.3);

function cycle<T extends readonly number[]>(keys: readonly Key<T>[], u: number) {
  const n = keys.length;
  let i = n - 1;
  for (let k = 0; k < n; k++) if (keys[k]![0] <= u) i = k;
  const [a, b] = [keys[i]!, keys[(i + 1) % n]!];
  const span = (b[0] - a[0] + 1) % 1 || 1;
  const k = THREE.MathUtils.smootherstep((u - a[0] + 1) % 1, 0, span);
  return a[1].map((v, j) => v + (b[1][j]! - v) * k);
}
const vec = (a: readonly number[]) => V(a[0]!, a[1]!, a[2]!);
const way = (b: Puppet, l: number, up: number, f: number) => b.left.clone().multiplyScalar(l).addScaledVector(UP, up).addScaledVector(b.ahead, f);
const FIST: Grip = { fingers: [0.75, 1.1, 1.2, 1.25, 1.3], oppose: 0.8 };

function look(b: Puppet, target: THREE.Vector3 | undefined, opts: { turn?: number; weight?: number; nod?: number; tilt?: number } = {}): Face {
  if (!target) return {};
  const aim = b.aim(target);
  const turn = opts.turn ?? 0.75;
  const yaw = THREE.MathUtils.clamp(aim.yaw, -1.25, 1.25);
  const pitch = THREE.MathUtils.clamp(aim.pitch, -0.5, 0.85);
  b.headTo(yaw * turn, pitch * turn + (opts.nod ?? 0), opts.tilt ?? 0, opts.weight ?? 0.9);
  return b.eyes(yaw * (1 - turn), pitch * (1 - turn));
}

const relaxedOnTable = (part: Part, side: "Left" | "Right", spot: THREE.Vector3, weight = 1) => {
  const { b } = part;
  const s = side === "Left" ? 1 : -1;
  b.hands[side].to(spot.clone().setY(spot.y + 0.042), way(b, -0.75 * s, -0.12, 0.65), way(b, 0, -1, 0.1), weight);
  b.hands[side].curl([0.2, 0.3, 0.34, 0.38, 0.44], weight);
};

const WATER = { color: "#dfeaf0", opacity: 0.22 };
const GLASSES: { color: string; opacity?: number }[] = [{ color: "#3a1a0c" }, { color: "#f0951a" }, WATER, { color: "#b3202c" }, { color: "#e6cf6a" }];

export interface DineOptions {
  with?: string;
  mood?: Mood;
  pace?: number;
  drink?: { color: string; level: number; opacity?: number } | null;
  talk?: number;
  lean?: number;
  puff?: number;
  elbows?: number;
  gape?: number;
}
export const dine = (opts: DineOptions = {}): Act => (part) => {
  const { b, seed, tools, m, plate } = part;
  const roll = dice(seed + 7);
  const pace = opts.pace ?? roll.span(5.5, 8.5);
  const mood = MOODS[opts.mood ?? "calm"];
  const lean = opts.lean ?? 0.1;
  const gape = opts.gape ?? 1;
  const fork = tools.fork();
  fork.bite!.scale.setScalar(0.8 + 0.25 * gape);
  part.add(fork.object);
  const drink = opts.drink === null ? null : (opts.drink ?? { ...roll.pick(GLASSES), level: roll.span(0.45, 0.85) });
  const glass = drink && part.add(tumbler(m, drink));
  const offset = roll() * pace;
  const quick = clamp01((6 - pace) / 5);
  const marks = { scoop: 0.02, up: THREE.MathUtils.lerp(0.1, 0.16, quick), lips: THREE.MathUtils.lerp(0.24, 0.42, quick), away: THREE.MathUtils.lerp(0.3, 0.54, quick), down: THREE.MathUtils.lerp(0.46, 0.86, quick) };
  return (t) => {
    const at = t + offset;
    const n = Math.floor(at / pace);
    const u = at / pace - n;
    const sip = glass && pace > 4 && n % 4 === 2 ? Math.min(between(u, 0.5, 0.64), 1 - between(u, 0.82, 0.96)) : 0;
    const reach = glass && pace > 4 && n % 4 === 2 ? Math.min(between(u, 0.4, 0.5), 1 - between(u, 0.95, 0.999)) : 0;
    const toLips = u < marks.lips ? between(u, marks.up, marks.lips) : 1 - between(u, marks.away, marks.down);
    const pausing = between(u, marks.down - 0.04, marks.down + 0.06) * (1 - between(u, 0.94, 1));
    const friend = opts.with ? part.faceOf(opts.with) : undefined;
    const chatty = friend && pace > 4 ? pausing * (1 - reach) : 0;

    b.spine(0.06 + lean * (0.45 + 0.55 * toLips) - 0.05 * chatty + 0.01 * drift(t, seed), 0.05 * drift(t, seed + 4));
    const down = plate.clone().addScaledVector(b.ahead, -0.02);
    const ahead = b.at(0, 1.02, 1.5);
    const focus = down.lerp(ahead, toLips * 0.6);
    if (friend) focus.lerp(friend, chatty);
    const eyes = look(b, focus, { turn: 0.72, nod: -0.22 * sip + 0.04 * toLips, tilt: 0.05 * drift(t, seed) });

    const bite = roll.at(n);
    const food = plate.clone().add(V((bite - 0.5) * 0.1, 0.035, (roll.at(n + 50) - 0.5) * 0.08));
    const rest = plate.clone().addScaledVector(b.left, -0.1).addScaledVector(b.ahead, -0.05).setY(TABLE_TOP + 0.1);
    const scooping = u < marks.up ? 1 - between(u, marks.scoop, marks.up) : 0;
    const start = rest.clone().lerp(food, Math.max(scooping, between(u, 0.93, 1)));
    const into = between(u, marks.lips - 0.04, (marks.lips + marks.away) / 2);
    const lips = part.mouth().addScaledVector(b.ahead, 0.02 - 0.034 * into).addScaledVector(UP, -0.009 * gape);
    const tip = start.lerp(lips, toLips);
    tip.y += 0.05 * Math.sin(Math.PI * toLips);
    const dir = way(b, 0.42, -0.5, 0.78).lerp(way(b, 0.72, 0.18, -0.66), toLips);
    const palm = way(b, 0.5, -0.8, -0.1).lerp(way(b, 0.1, -0.75, -0.5), toLips);
    const wing = opts.elbows ?? 0;
    useTool(b, "Right", fork, tip, dir, palm, { elbow: b.at(-0.62 - wing * 0.12, 0.55 + wing * 0.12, 0.02) });
    if (fork.bite) fork.bite.visible = u < (marks.lips + marks.away) / 2 + 0.01 || u > 0.985;

    const side = plate.clone().addScaledVector(b.left, 0.19).addScaledVector(b.ahead, -0.04).setY(TABLE_TOP);
    relaxedOnTable(part, "Left", side);
    if (glass) {
      const home = plate.clone().addScaledVector(b.left, 0.17).addScaledVector(b.ahead, 0.15).setY(TABLE_TOP);
      if (reach > 0) {
        const up = part.mouth().addScaledVector(b.ahead, 0.04 + 0.03 * sip).addScaledVector(UP, -0.135 + 0.02 * sip);
        holdUpright(b, "Left", glass, home.clone().lerp(up, sip), { weight: reach, tip: -0.75 * sip * sip });
        glass.position.lerpVectors(home, glass.position, between(reach, 0.75, 1));
      } else {
        glass.position.copy(home);
        glass.rotation.set(0, 0, 0);
      }
    }
    const open = between(u, marks.up + 0.02, marks.lips - 0.04) * (1 - between(u, (marks.lips + marks.away) / 2, marks.away + 0.04));
    const chewing = (u > marks.away ? between(u, marks.away, marks.away + 0.05) : 1 - between(u, 0, marks.up)) * (1 - sip) * (1 - 0.55 * chatty);
    const chew = chewing * (0.5 + 0.5 * Math.sin(t * (pace < 3 ? 15 : 10.5) + seed));
    const puff = (opts.puff ?? 0.12) * chewing;
    const talking = chatty * (opts.talk ?? 0.5) > 0.2 && roll.at(n + 9) < (opts.talk ?? 0.5) ? chatty : 0;
    return composeFace(
      scaleExpression(mood, 1 - 0.5 * open),
      { jawOpen: Math.min(0.95, 0.42 * gape) * open + 0.13 * chew, mouthFunnel: 0.3 * gape * open, cheekPuff: puff, mouthPressLeft: 0.25 * chewing * (1 - talking), mouthPressRight: 0.25 * chewing * (1 - talking), mouthPucker: 0.35 * sip, mouthRollLower: 0.2 * chew },
      talking ? chatterVisemes(t, { active: talking, seed }) : null,
      eyes,
    );
  };
};

export const chat = (opts: { with?: string; talk?: number; mood?: Mood; turn?: number; seated?: boolean } = {}): Act => (part) => {
  const { b, seed, plate } = part;
  const roll = dice(seed + 21);
  return (t) => {
    const eyes = look(b, (opts.with && part.faceOf(opts.with)) || undefined, { turn: opts.turn ?? 0.7, weight: 0.8, tilt: 0.06 * drift(t, seed), nod: 0.03 * wave(t, 0.5, seed) });
    const talking = (opts.talk ?? 0.6) * between(drift(t * 1.6, seed), -0.25, 0.1);
    if (opts.seated) {
      b.spine(0.12 + 0.03 * drift(t, seed));
      const beat = Math.floor(t / 1.7);
      const k = between(t / 1.7 - beat, 0, 0.45);
      const lift = talking ? THREE.MathUtils.lerp(roll.at(beat), roll.at(beat + 1), k) * 0.17 * talking : 0;
      for (const side of ["Left", "Right"] as const) {
        const s = side === "Left" ? 1 : -1;
        const up = side === "Right" ? lift : lift * 0.35;
        const spot = plate.clone().addScaledVector(b.left, s * (0.2 + up * 0.5)).addScaledVector(b.ahead, -0.04 + up * 0.5);
        b.hands[side].to(spot.setY(TABLE_TOP + 0.042 + up), way(b, -0.6 * s, 0.1 + up * 2, 0.75), way(b, -up * 3 * s, -1 + up * 4, 0.1));
        b.hands[side].curl([0.2, 0.3, 0.34, 0.4, 0.46]);
      }
    }
    return composeFace(MOODS[opts.mood ?? "happy"], talking ? chatterVisemes(t, { active: talking, seed }) : null, eyes);
  };
};

export const idle = (opts: { looks?: THREE.Vector3[]; mood?: Mood; every?: number; spine?: number; phone?: boolean } = {}): Act => (part) => {
  const { b, seed, m } = part;
  const roll = dice(seed + 3);
  const every = opts.every ?? roll.span(3, 5);
  const off = roll() * every;
  const phone = opts.phone ? part.add(mobilePhone(m)) : null;
  return (t) => {
    const n = Math.floor((t + off) / every);
    const k = between((t + off) / every - n, 0, 0.16);
    b.spine(opts.spine ?? 0.02);
    let eyes: Face = {};
    const spots = opts.looks;
    if (phone) eyes = look(b, b.at(0, 1.12, 0.32), { turn: 0.7 });
    else if (spots?.length) eyes = look(b, spots[((n - 1) % spots.length + spots.length) % spots.length]!.clone().lerp(spots[n % spots.length]!, k), { turn: 0.65 });
    if (phone) {
      const R = b.hands.Right;
      R.to(b.at(-0.09, 1.08 + 0.004 * drift(t, seed), 0.27), way(b, 0.35, 0.75, 0.35), way(b, 0.35, 0.25, -0.8));
      R.curl([0.5, 0.7, 0.75, 0.8, 0.85]);
      const { at, along, palm, thumb } = R.basis();
      phone.position.copy(at).addScaledVector(along, 0.09).addScaledVector(palm, 0.028);
      phone.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(thumb.clone(), along.clone(), new THREE.Vector3().crossVectors(thumb, along)));
      if (phone.getWorldDirection(V(0, 0, 0)).dot(palm) > 0) phone.rotateY(Math.PI);
    }
    return composeFace(MOODS[opts.mood ?? "calm"], eyes);
  };
};

type ToolName = Exclude<keyof HandTools, "cloth">;
export interface Serve {
  from: THREE.Vector3[];
  tool?: ToolName;
  piece?: (food: Larder) => THREE.Object3D;
  onPlate?: (food: Larder) => [THREE.Object3D, number][];
  every?: number;
  mood?: Mood;
  lean?: number;
}
const pieceOf = (o: THREE.Object3D) => {
  const g = new THREE.Group();
  place(o, g, [0, -0.015, 0]);
  return g;
};
export function plateful(part: Pick<Part, "china">, items: [THREE.Object3D, number][]) {
  const g = new THREE.Group();
  g.name = "Filled plate";
  place(part.china.plate, g, [0, 0, 0]);
  items.forEach(([o, s], i) => {
    const a = (i / items.length) * Math.PI * 2 + 0.6;
    const r = items.length > 1 ? 0.052 : 0;
    place(o, g, [Math.cos(a) * r, 0.013, Math.sin(a) * r], a * 2, s);
  });
  return g;
}
export const serve = (opts: Serve): Act => (part) => {
  const { b, seed, tools, food } = part;
  const roll = dice(seed + 5);
  const tool = tools[opts.tool ?? "tongs"]() as Tool;
  part.add(tool.object);
  const plate = part.add(plateful(part, opts.onPlate?.(food) ?? [[food.drumstick, 0.8], [food.nugget, 1], [food.sausage, 0.7]]));
  const bit = pieceOf(opts.piece?.(food) ?? food.nugget);
  bit.position.z = tool.reach;
  tool.object.add(bit);
  const every = opts.every ?? roll.span(3.6, 5.2);
  const off = roll() * every;
  return (t) => {
    const at = t + off;
    const n = Math.floor(at / every);
    const u = at / every - n;
    const dish = opts.from[n % opts.from.length]!;
    const next = opts.from[(n + 1) % opts.from.length]!;
    const held = b.at(0.17, 1.03 + 0.006 * drift(t, seed), 0.31);
    const onto = held.clone().add(V((roll.at(n) - 0.5) * 0.05, 0.065, 0)).addScaledVector(b.left, -0.03);
    const above = (d: THREE.Vector3) => d.clone().add(V(0, 0.09, 0)).addScaledVector(b.ahead, -0.05);
    const over = above(dish);
    const tip = vec(
      cycle(
        [
          [0, over.toArray()],
          [0.14, dish.toArray()],
          [0.26, dish.toArray()],
          [0.4, over.toArray()],
          [0.62, onto.clone().add(V(0, 0.05, 0)).toArray()],
          [0.7, onto.toArray()],
          [0.78, onto.clone().add(V(0, 0.06, 0)).toArray()],
          [1, above(next).toArray()],
        ],
        u,
      ),
    );
    const away = 1 - clamp01(tip.distanceTo(onto) / Math.max(0.1, over.distanceTo(onto)));
    b.spine((opts.lean ?? 0.2) * (1 - away) + 0.07, 0.12 * (1 - away) - 0.02);
    const eyes = look(b, tip.clone().lerp(dish.clone().lerp(next, between(u, 0.7, 1)), 0.3), { turn: 0.72 });
    carryFlat(b, "Left", plate, held);
    useTool(b, "Right", tool, tip, way(b, 0.25, -0.45, 0.85).lerp(way(b, 0.85, -0.25, 0.45), away), way(b, 0.7, -0.45, 0.1).lerp(way(b, 0.15, -0.8, -0.45), away), { elbow: b.at(-0.55, 1.08, -0.04) });
    bit.visible = u > 0.2 && u < 0.71;
    return composeFace(MOODS[opts.mood ?? "focused"], eyes);
  };
};

export interface Work {
  tool: ToolName;
  path: Key<readonly [number, number, number]>[];
  every: number;
  dir?: [number, number, number];
  palm?: [number, number, number];
  other?: { tool?: ToolName; at: [number, number, number]; dir?: [number, number, number]; palm?: [number, number, number] };
  lean?: number;
  mood?: Mood;
  glance?: THREE.Vector3[];
  shake?: number;
}
export const work = (opts: Work): Act => (part) => {
  const { b, seed, tools } = part;
  const tool = tools[opts.tool]() as Tool;
  part.add(tool.object);
  const second = opts.other?.tool ? (tools[opts.other.tool]() as Tool) : null;
  if (second) part.add(second.object);
  const roll = dice(seed + 1);
  const off = roll() * opts.every;
  return (t) => {
    const at = t + off;
    const u = (at / opts.every) % 1;
    const tip = vec(cycle(opts.path, u));
    b.spine((opts.lean ?? 0.2) + 0.015 * drift(t, seed), 0.02 * drift(t, seed + 1));
    const turn = Math.floor(at / 6.5);
    const up = opts.glance?.length && turn % 2 ? Math.min(between(at / 6.5 - turn, 0.1, 0.18), 1 - between(at / 6.5 - turn, 0.42, 0.5)) : 0;
    const focus = tip.clone();
    if (up) focus.lerp(opts.glance![turn % opts.glance!.length]!, up);
    const eyes = look(b, focus, { turn: 0.75 });
    useTool(b, "Right", tool, tip, way(b, ...(opts.dir ?? [0.3, -0.45, 0.85])), way(b, ...(opts.palm ?? [0.85, -0.4, 0])), { elbow: b.at(-0.55, 0.95, -0.15) });
    if (opts.other) {
      const o = opts.other;
      const spot = V(...o.at);
      const dir = way(b, ...(o.dir ?? [-0.35, -0.3, 0.9]));
      const palm = way(b, ...(o.palm ?? [-0.3, -0.95, 0]));
      if (second) {
        useTool(b, "Left", second, spot, dir, palm, { elbow: b.at(0.55, 0.95, -0.15) });
      } else {
        b.hands.Left.to(spot, dir, palm, 1, b.at(0.55, 0.95, -0.15));
        b.hands.Left.curl([0.3, 0.5, 0.55, 0.58, 0.6]);
      }
    }
    return composeFace(MOODS[opts.mood ?? "focused"], eyes);
  };
};

export const wipe = (center: THREE.Vector3, opts: { size?: number; lean?: number } = {}): Act => (part) => {
  const { b, seed, tools } = part;
  const cloth = tools.cloth();
  part.add(cloth.object);
  const size = opts.size ?? 0.14;
  return (t) => {
    const a = t * 4.2 + seed;
    const slow = 0.09 * Math.sin(t * 0.5 + seed);
    const at = center.clone().addScaledVector(b.left, -0.05 + slow + Math.cos(a) * size).addScaledVector(b.ahead, Math.sin(a) * size * 0.55);
    b.spine((opts.lean ?? 0.5) + 0.02 * Math.sin(a), -0.1 + slow * 0.6);
    const eyes = look(b, at, { turn: 0.7 });
    b.hands.Right.to(at.clone().addScaledVector(b.ahead, -0.08).setY(center.y + 0.055), way(b, 0.35, -0.2, 0.9), DOWN, 1, b.at(-0.6, 1.1, 0));
    b.hands.Right.curl([0.2, 0.15, 0.15, 0.18, 0.2]);
    cloth.object.position.copy(at).setY(center.y + 0.012);
    cloth.object.rotation.y = 0.4 * Math.sin(a);
    relaxedOnTable(part, "Left", center.clone().addScaledVector(b.left, 0.34).addScaledVector(b.ahead, -0.14));
    return composeFace(MOODS.focused, eyes);
  };
};

export const pour = (glassAt: THREE.Vector3, opts: { every?: number } = {}): Act => (part) => {
  const { b, m, seed } = part;
  const every = opts.every ?? 9;
  const jug = part.add(waterPitcher(m));
  const glass = part.add(tumbler(m, { ...WATER, level: 0.55 }));
  glass.position.copy(glassAt);
  const water = new THREE.MeshPhysicalMaterial({ color: "#e8f4fa", roughness: 0.05, transparent: true, opacity: 0.55 });
  const stream = part.add(mesh(new THREE.CylinderGeometry(0.004, 0.003, 1, 10), water));
  stream.castShadow = false;
  return (t) => {
    const u = ((t + seed) / every) % 1;
    const tip = Math.min(between(u, 0.12, 0.26), 1 - between(u, 0.7, 0.8));
    b.spine(0.16 + 0.14 * tip, -0.08);
    const eyes = look(b, glassAt, { turn: 0.75 });
    const lip = glassAt.clone().add(V(0, 0.22 + 0.06 * (1 - tip), 0));
    const tilt = 0.15 + 0.95 * tip;
    const toward = way(b, 0.35, 0, 0.94).normalize();
    const origin = lip.clone().addScaledVector(toward, -0.055 * Math.cos(tilt) - 0.2 * Math.sin(tilt)).addScaledVector(UP, -0.2 * Math.cos(tilt) + 0.055 * Math.sin(tilt));
    jug.position.copy(origin);
    jug.rotation.set(0, Math.atan2(toward.x, toward.z), 0);
    jug.rotateX(tilt);
    const grip = V(0, 0.115, -0.118).applyQuaternion(jug.quaternion).add(origin);
    const along = V(0, 0.15, 1).applyQuaternion(jug.quaternion);
    b.hands.Right.to(grip.clone().addScaledVector(along.clone().normalize(), -0.066).addScaledVector(b.left, -0.034), along, way(b, 1, 0, 0), 1, b.at(-0.55, 1.0, -0.2));
    b.hands.Right.curl(FIST);
    b.hands.Left.to(b.at(0.08, 0.98, -0.17), way(b, -1, 0.1, -0.1), way(b, 0, 0, -1), 1, b.at(0.42, 1.02, -0.22));
    b.hands.Left.curl([0.25, 0.2, 0.24, 0.28, 0.34]);
    stream.visible = tip > 0.8;
    stream.scale.y = Math.max(0.01, lip.y - glassAt.y - 0.06);
    stream.position.set(glassAt.x, (lip.y + glassAt.y + 0.06) / 2, glassAt.z);
    return composeFace(MOODS.happy, eyes);
  };
};

export const tap = (spout: THREE.Vector3, opts: { drink?: string; press?: THREE.Vector3 } = {}): Act => (part) => {
  const { b, m, seed } = part;
  const glass = part.add(tumbler(m, { color: opts.drink ?? "#f0951a", level: 0.6 }));
  return (t) => {
    b.spine(0.14 + 0.01 * drift(t, seed));
    const eyes = look(b, spout, { turn: 0.75 });
    holdUpright(b, "Right", glass, spout.clone().add(V(0, -0.15 + 0.003 * drift(t, seed), 0)));
    if (opts.press) {
      b.hands.Left.to(opts.press.clone().addScaledVector(b.ahead, -0.17).add(V(0, 0.01, 0)), way(b, -0.1, -0.05, 1), DOWN);
      b.hands.Left.curl([0.5, 0.08, 0.8, 0.95, 1.0]);
    }
    return composeFace(MOODS.calm, eyes);
  };
};

export const till = (screen: THREE.Vector3, guest: string): Act => (part) => {
  const { b, seed } = part;
  const roll = dice(seed);
  return (t) => {
    const u = ((t + 1.2) / 7.5) % 1;
    const up = Math.min(between(u, 0.46, 0.54), 1 - between(u, 0.94, 1));
    const n = Math.floor(t * 1.7);
    const go = between(t * 1.7 - n, 0.5, 1);
    const poke = (1 - up) * Math.max(0, Math.sin(t * 1.7 * Math.PI * 2));
    const spot = (k: number) => THREE.MathUtils.lerp(roll.at(n + k), roll.at(n + 1 + k), go);
    const key = screen.clone().add(V(0, (spot(0) - 0.5) * 0.09, (spot(31) - 0.5) * 0.13));
    b.spine(0.08 + 0.05 * (1 - up));
    const face = part.faceOf(guest);
    const eyes = look(b, screen.clone().lerp(face ?? screen, up), { turn: 0.75, tilt: 0.06 * up });
    const tip = key.clone().addScaledVector(b.ahead, -0.02 - 0.035 * (1 - poke) - 0.1 * up).add(V(0, -0.12 * up, 0));
    const along = way(b, 0.25, 0.1, 0.95).normalize();
    b.hands.Right.to(tip.addScaledVector(along, -0.17), along, way(b, 0.3, -0.95, 0), 1, b.at(-0.5, 0.95, -0.1));
    b.hands.Right.curl([0.6, 0.06, 0.8, 0.95, 1.0]);
    b.hands.Left.to(V(screen.x, 0.925, screen.z).addScaledVector(b.left, 0.24).addScaledVector(b.ahead, -0.1), way(b, -0.5, -0.12, 0.85), DOWN, 1, b.at(0.5, 0.95, -0.1));
    b.hands.Left.curl([0.2, 0.25, 0.28, 0.32, 0.4]);
    return composeFace(scaleExpression(X.smile, 0.35 + 0.5 * up), up > 0.5 ? chatterVisemes(t, { active: up * 0.9, seed }) : null, eyes);
  };
};

export const pay = (reader: THREE.Vector3, cashier: string): Act => (part) => {
  const { b, m, seed } = part;
  const card = part.add(bankCard(m));
  return (t) => {
    const u = ((t + 4.2) / 7.5) % 1;
    const out = Math.min(between(u, 0.1, 0.26), 1 - between(u, 0.62, 0.78));
    b.spine(0.04 + 0.1 * out);
    const face = part.faceOf(cashier);
    const eyes = look(b, reader.clone().lerp(face ?? reader, 1 - out), { turn: 0.7 });
    const along = way(b, 0.2, -0.25 * out + 0.1, 1).normalize();
    const tip = b.at(-0.16, 1.08, 0.3).lerp(reader.clone().add(V(0, 0.03, 0)), out);
    b.hands.Right.to(tip.clone().addScaledVector(along, -0.21), along, way(b, 0.25, -0.95, 0), 1, b.at(-0.5, 0.95, -0.1));
    b.hands.Right.curl([0.35, 0.42, 0.5, 0.62, 0.7]);
    seat(b, "Right", card);
    card.position.addScaledVector(b.hands.Right.basis().along, 0.05);
    card.rotateZ(-Math.PI / 2);
    return composeFace(MOODS.happy, out < 0.3 ? chatterVisemes(t, { active: 0.5, seed: seed + 3 }) : null, eyes);
  };
};

export const carryPlate = (items: (food: Larder) => [THREE.Object3D, number][], opts: { both?: boolean; mood?: Mood } = {}): Act => (part) => {
  const { b, seed, food } = part;
  const plate = part.add(plateful(part, items(food)));
  return (t) => {
    const at = b.at(opts.both ? 0 : 0.15, 1.06, 0.34);
    b.headTo(0.18 * drift(t, seed), 0.12 + 0.08 * drift(t, seed + 5), 0, 0.6);
    carryFlat(b, "Left", plate, at, opts.both ? { along: way(b, -0.35, 0, 0.9) } : {});
    if (opts.both) {
      b.hands.Right.to(at.clone().addScaledVector(way(b, 0.35, 0, 0.9).normalize(), -0.1).add(V(0, -0.028, 0)).addScaledVector(b.left, -0.07), way(b, 0.35, 0, 0.9), UP);
      b.hands.Right.curl([0.1, 0.22, 0.2, 0.22, 0.28]);
    }
    return composeFace(MOODS[opts.mood ?? "happy"], {});
  };
};

export const carryTray = (load: "drinks" | "dirty"): Act => (part) => {
  const { b, m, china, seed } = part;
  const tray = part.add(waiterTray(m, china, load));
  return (t) => {
    b.headTo(0.15 * drift(t, seed), 0.02, 0, 0.6);
    carryFlat(b, "Left", tray, b.at(0.3, 1.36, 0.16), { along: way(b, 0.35, 0, 0.94), radius: 0.09 });
    return composeFace(MOODS.calm, {});
  };
};

export const inspect = (target: string, opts: { mood?: Mood } = {}): Act => (part) => {
  const { b, m, seed, tools } = part;
  const pad = tools.clipboard();
  const pen = part.add(orderPen(m));
  part.add(pad.object);
  return (t) => {
    const u = ((t + seed) / 6) % 1;
    const writing = Math.min(between(u, 0.45, 0.55), 1 - between(u, 0.9, 1));
    const board = b.at(0.1, 1.13, 0.3);
    b.spine(0.04);
    const eyes = look(b, (part.faceOf(target) ?? board).clone().lerp(board, writing), { turn: 0.72 });
    b.hands.Left.to(board.clone().addScaledVector(b.left, 0.04).addScaledVector(b.ahead, -0.14).add(V(0, -0.05, 0)), way(b, -0.45, 0.25, 0.85), way(b, -0.1, 0.9, -0.2), 1, b.at(0.5, 0.95, -0.1));
    b.hands.Left.curl([0.5, 0.4, 0.42, 0.45, 0.5]);
    pad.object.position.copy(board).addScaledVector(b.ahead, -0.02);
    pad.object.rotation.set(0, Math.atan2(b.ahead.x, b.ahead.z), 0);
    pad.object.rotateX(-0.55);
    const scribble = V(Math.sin(t * 9) * 0.012, 0, Math.cos(t * 7.3) * 0.01).multiplyScalar(writing);
    const tip = board.clone().add(scribble).add(V(0, 0.03 + 0.05 * (1 - writing), 0)).addScaledVector(b.left, -0.03);
    const along = way(b, 0.45, -0.4, 0.7).normalize();
    b.hands.Right.to(tip.addScaledVector(along, -0.17), along, way(b, 0.8, -0.3, 0), 1, b.at(-0.5, 0.95, -0.1));
    b.hands.Right.curl([0.6, 0.6, 0.75, 0.95, 1.05]);
    seat(b, "Right", pen);
    return composeFace(MOODS[opts.mood ?? "worried"], eyes);
  };
};

export function mobilePhone(m: Materials) {
  const phone = new THREE.Group();
  slab(0.074, 0.15, 0.008, m.black, [0, -0.02, 0], phone, 0.003);
  slab(0.068, 0.14, 0.001, m.panel, [0, -0.015, -0.0045], phone, 0.0004);
  return phone;
}

export function waterPitcher(m: Materials) {
  const jug = new THREE.Group();
  jug.name = "Water pitcher";
  const body = mesh(
    new THREE.LatheGeometry([[0, 0], [0.058, 0], [0.072, 0.03], [0.07, 0.11], [0.05, 0.17], [0.056, 0.2], [0.053, 0.2], [0.046, 0.17], [0.066, 0.11], [0.066, 0.03], [0, 0.006]].map(([x, y]) => new THREE.Vector2(x, y)), 36),
    m.chrome,
    [0, 0, 0],
    jug,
  );
  body.name = "Pitcher";
  const handle = mesh(new THREE.TorusGeometry(0.055, 0.008, 10, 24, Math.PI * 1.1).rotateZ(-Math.PI * 0.55).rotateY(Math.PI / 2), m.chrome, [0, 0.11, -0.062], jug);
  handle.name = "Handle";
  return jug;
}

export function bankCard(m: Materials) {
  const card = new THREE.Group();
  card.name = "Bank card";
  slab(0.054, 0.0012, 0.086, m.green, [0, 0, 0.05], card, 0.0005);
  return card;
}

export function waiterTray(m: Materials, china: Crockery, load: "drinks" | "dirty") {
  const tray = new THREE.Group();
  tray.name = "Tray";
  mesh(new THREE.CylinderGeometry(0.2, 0.19, 0.012, 48), m.blackMatte, [0, 0, 0], tray);
  mesh(new THREE.TorusGeometry(0.198, 0.006, 8, 48).rotateX(Math.PI / 2), m.blackMatte, [0, 0.01, 0], tray);
  if (load === "drinks")
    for (const [i, color] of ["#3a1a0c", "#f0951a", "#dfeaf0", "#e6cf6a", "#3a1a0c"].entries()) {
      const g = tumbler(m, { color, level: 0.75 });
      g.position.set(Math.cos(i * 1.257) * 0.11, 0.007, Math.sin(i * 1.257) * 0.11);
      tray.add(g);
    }
  else {
    for (let i = 0; i < 6; i++) place(china.plate, tray, [-0.04, 0.008 + i * 0.0085, 0], i);
    for (let i = 0; i < 4; i++) place(china.bowl, tray, [0.125, 0.008 + i * 0.0175, 0.02], i);
  }
  return tray;
}

export function orderPen(m: Materials) {
  const pen = new THREE.Group();
  mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.14, 10).rotateX(Math.PI / 2), m.black, [0, 0, 0.02], pen);
  return pen;
}
