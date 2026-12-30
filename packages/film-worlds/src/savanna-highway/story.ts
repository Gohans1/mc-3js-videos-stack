import { createPathRibbon, type PathRibbonHandle } from "film-stage/annotations";
import { createParticleEmitter, createParticleField, type ParticleEmitterHandle } from "film-stage/particles";
import { poseKudu, type KuduActor } from "real-actor/kudu";
import { poseCanine } from "real-actor/quadruped";
import * as THREE from "three";

import { EAST_FUNNEL_FROM, POPS, wallsAt } from "./builder";
import type { Animals } from "./cast";
import { COYOTE_SCALE, poseCougar } from "./cast";
import type { Land } from "./land";
import { BRIDGE, CULVERT, CULVERT_MOUTH, FENCE_X, FIELD_Z, LION_AT, WIDE, DECK_SOIL, groundY, lerp, smooth, standY } from "./layout";
import { catWeights, deerWeights, type Key, type Moment, route, walkWeights } from "./motion";
import { type Road, SIGN } from "./road";
import type { SkyName } from "./sky";

export interface Mood {
  skyName: SkyName;
  el: number;
  key: THREE.Color;
  power: number;
  exposure: number;
  env: number;
  gain: number;
  tint: THREE.Color;
  haze: THREE.Color;
  hazeAmount: number;
  fog: THREE.Color;
  density: number;
  sky: THREE.Color;
  ground: THREE.Color;
  bounce: number;
  lamps: number;
  soft: number;
  uplift: number;
}

type Colours = "key" | "tint" | "haze" | "fog" | "sky" | "ground";
const mood = (m: Omit<Mood, Colours> & Record<Colours, string>): Mood => ({
  ...m,
  key: new THREE.Color(m.key),
  tint: new THREE.Color(m.tint),
  haze: new THREE.Color(m.haze),
  fog: new THREE.Color(m.fog),
  sky: new THREE.Color(m.sky),
  ground: new THREE.Color(m.ground),
});

const GOLD = { skyName: "clear", el: 31, key: "#ffe9cf", power: 6.2, exposure: 1.7, env: 0.6, gain: 1, tint: "#ffffff", haze: "#d3d6d6", hazeAmount: 0.3, fog: "#c9cfd4", density: 0.0004, sky: "#9fb6cf", ground: "#bba478", bounce: 0.24, lamps: 0, soft: 1.4, uplift: 0.3 } as const;
export const MOODS = {
  gold: mood(GOLD),
  lit: mood({ ...GOLD, lamps: 1 }),
  night: mood({ skyName: "clear", el: 38, key: "#a8bde6", power: 0.75, exposure: 1.6, env: 0.05, gain: 0.03, tint: "#86a0dc", haze: "#1b2638", hazeAmount: 0.55, fog: "#121a28", density: 0.0016, sky: "#26375a", ground: "#14120f", bounce: 0.3, lamps: 1, soft: 2.5, uplift: 0.04 }),
  dusk: mood({ skyName: "clear", el: 5, key: "#ffad6b", power: 2.6, exposure: 1.6, env: 0.28, gain: 0.4, tint: "#ffcfa3", haze: "#c49674", hazeAmount: 0.45, fog: "#8a776c", density: 0.0011, sky: "#776c80", ground: "#6b5743", bounce: 0.26, lamps: 0.6, soft: 2, uplift: 0.22 }),
};
type MoodName = keyof typeof MOODS;

const MOOD_KEYS: [number, MoodName][] = [
  [0, "gold"], [17.6, "gold"], [18.1, "dusk"], [18.6, "night"], [20.4, "night"], [20.9, "dusk"], [21.5, "gold"], [25.45, "gold"], [25.8, "lit"], [31.0, "lit"], [31.55, "gold"],
];
const KEY_AZ: [number, number][] = [[0, -8], [18.1, -8], [18.6, 140], [20.4, 140], [21.4, 170]];

const blended = mood(GOLD);
function blendInto(a: Mood, b: Mood, k: number) {
  const out = blended as unknown as Record<string, unknown>;
  for (const key of Object.keys(a) as (keyof Mood)[]) {
    const x = a[key];
    const y = b[key];
    if (x instanceof THREE.Color) (out[key] as THREE.Color).copy(x).lerp(y as THREE.Color, k);
    else if (typeof x === "number") out[key] = lerp(x, y as number, k);
  }
  blended.skyName = k < 0.5 ? a.skyName : b.skyName;
  return blended;
}

export function lightAt(t: number) {
  const i = Math.max(0, MOOD_KEYS.findLastIndex(([k]) => t >= k));
  const [t0, a] = MOOD_KEYS[i]!;
  const [t1, b] = MOOD_KEYS[Math.min(i + 1, MOOD_KEYS.length - 1)]!;
  const k = a === b || t1 <= t0 ? 0 : smooth(t, t0, t1);
  const j = Math.max(0, KEY_AZ.findLastIndex(([s]) => t >= s));
  const [s0, az0] = KEY_AZ[j]!;
  const [s1, az1] = KEY_AZ[Math.min(j + 1, KEY_AZ.length - 1)]!;
  const turn = THREE.MathUtils.euclideanModulo(az1 - az0 + 180, 360) - 180;
  const turned = s1 > s0 ? smooth(t, s0, s1) : 0;
  return {
    mood: blendInto(MOODS[a], MOODS[b], k),
    sky: { from: MOODS[a].skyName, to: MOODS[b].skyName, k },
    azimuth: az0 + turn * turned,
    keyShare: turn === 0 ? 1 : 1 - Math.sin(Math.PI * turned),
  };
}

export const END = 46.3;

export const CRASH = { lane: 3, side: 1, from: -1, until: END + 0.5, meet: { t: 2.03, z: FIELD_Z }, brakeSuv: 1.86, brakePickup: 2.2, hitAt: 2.62, resume: 3.7 } as const;
export const HOP = { from: 0.52, to: 1.36, stride: 0.25 };
const SOWN: [number, number] = [33.65, 35.3];
const DIG = { from: 11.9, to: 13.0 };
const WIDEN = { from: 15.45, cleared: 16.05, to: 16.95 };
const FILL = { from: 24.71, to: 25.26 };
export const SPAN = { from: 24.81, to: 25.51 };
const LOW_OVER_DECK = { from: 32.0, to: 33.1 };
export function shadowSubjectAt(t: number) {
  const building = smooth(t, FILL.from - 0.2, FILL.from) * (1 - smooth(t, SPAN.to + 0.2, SPAN.to + 0.6));
  const skimming = smooth(t, LOW_OVER_DECK.from, LOW_OVER_DECK.from + 0.2) * (1 - smooth(t, LOW_OVER_DECK.to - 0.2, LOW_OVER_DECK.to));
  return { x: (BRIDGE.west + BRIDGE.east) / 2, z: BRIDGE.z, reach: 70, k: Math.max(building, skimming) };
}
const XRAY_AT: [number, number] = [-2.4, CULVERT.z + 0.1];
const XRAY_FILLS = 0.65;
const HORN = { jump: 27.4 };
const RAIN = { from: 21.75, to: 25.0 };
const DRIZZLE = { on: 24.2, off: [24.7, 25.8] as [number, number], strength: 0.8 };
export const REAR = { up: 9.8, down: 11.6, pitch: 0.95, reach: 1.15, beats: 2.6 };
export const LONE_LION: [number, number] = [-36, 106];
const CHASE = { from: 41.25, to: 44.6 };
export const MATE = { she: [25.5, BRIDGE.z + 0.3] as [number, number], he: [26.1, BRIDGE.z + 0.3] as [number, number], down: 40.0, mount: 40.95 };
export const KICK = { at: 6.3, fall: 6.37 };

export const dugAt = (t: number) => smooth(t, DIG.from, DIG.to) + smooth(t, WIDEN.from, WIDEN.cleared);
const builtAt = (t: number) => smooth(t, DIG.from, DIG.to) + smooth(t, WIDEN.from, WIDEN.to);

const onDeck = (x: number, z: number) => Math.abs(z - BRIDGE.z) < BRIDGE.half - 0.4 && x > BRIDGE.west && x < BRIDGE.east;
export const standingY = (x: number, z: number, dug: number, fill: number) => {
  const ground = standY(x, z, dug, fill);
  return onDeck(x, z) ? ground + (DECK_SOIL - ground) * fill : ground;
};

export const footY = (x: number, z: number, t: number, without: { tunnel?: boolean; bridge?: boolean } = {}) =>
  standingY(x, z, without.tunnel ? 0 : dugAt(t), without.bridge ? 0 : smooth(t, FILL.from, FILL.to));

const fenceFront = (t: number) => (t < 7.75 ? 0 : 14 * ((t - 7.75) / 0.8) ** 2);

interface Overlay {
  line: PathRibbonHandle;
  from: number;
  to: number;
  draw: number;
}

export function overlay(points: THREE.Vector3[], width: number, from: number, draw: number, to: number, arrow = false): Overlay {
  const line = createPathRibbon(points, { width, color: "#ffc21a", emissiveIntensity: 2.2, arrow, arrowSize: width * 5, opacity: 1 });
  line.group.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      const m = o.material as THREE.Material;
      m.depthTest = false;
      m.transparent = true;
      o.renderOrder = 20;
      o.castShadow = false;
    }
  });
  return { line, from, to, draw };
}

export function label(text: string, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 256;
  const g = canvas.getContext("2d")!;
  g.font = "800 170px 'Overpass', 'Arial Narrow', Arial, sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineWidth = 18;
  g.strokeStyle = "rgba(0,0,0,0.55)";
  g.strokeText(text, 256, 132);
  g.fillStyle = "#ffc21a";
  g.fillText(text, 256, 132);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthTest: false, transparent: true }));
  sprite.scale.set(height * 2, height, 1);
  sprite.renderOrder = 21;
  return sprite;
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
export const rect = (cx: number, cy: number, cz: number, w: number, h: number, yaw: number) => {
  const a = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)).multiplyScalar(w / 2);
  return [V(0, -h / 2, 0).add(a), V(0, h / 2, 0).add(a), V(0, h / 2, 0).sub(a), V(0, -h / 2, 0).sub(a), V(0, -h / 2, 0).add(a)].map((p) => p.add(V(cx, cy, cz)));
};

export const lampsOn = (t: number) => {
  const on = smooth(t, 17.43, 17.62);
  return on * (t < 17.75 ? 0.55 + 0.45 * Math.round(0.5 + 0.5 * Math.sin(t * 90)) : 1);
};

export type Panel = { at: [number, number, number]; target: [number, number, number]; width: number; height: number };
export function practicalsAt(t: number, { rows, floorBounce }: { rows: Panel[]; floorBounce: Panel }) {
  if (t < 17.2 || t > 24.6) return [];
  return underpassLights(lampsOn(t) * lerp(1, 0.3, THREE.MathUtils.clamp((lightAt(t).mood.power - 0.75) / 5.45, 0, 1)), { rows, floorBounce });
}

export function underpassLights(k: number, { rows, floorBounce }: { rows: Panel[]; floorBounce: Panel }) {
  const strips = rows.map((p, i) => ({ id: `underpass-${i}`, name: `Underpass LED row ${i + 1}`, kind: "area" as const, ...p, color: "#f6f2ea", intensity: 60 * k }));
  const bounce = { id: "underpass-bounce", name: "Underpass floor bounce", kind: "area" as const, ...floorBounce, color: "#d9d3c8", intensity: 2.2 * k };
  return [...strips, bounce];
}

const qParent = new THREE.Quaternion();
const qTurn = new THREE.Quaternion();
const across = new THREE.Vector3();
export function swing(rig: KuduActor, bone: string, angle: number, yaw: number) {
  const b = rig.bone(bone);
  b.parent!.getWorldQuaternion(qParent);
  qTurn.setFromAxisAngle(across.set(Math.cos(yaw), 0, -Math.sin(yaw)), angle);
  b.quaternion.premultiply(qParent.clone().invert().multiply(qTurn).multiply(qParent));
}

type Gaits = Animals["gaits"];
type Cougar = Animals["cougars"][number];

export const deerPoser =
  (gaits: Gaits, groundAt: (x: number, z: number, t: number) => number) =>
  (rig: KuduActor, m: Moment, t: number, grazing = 0, extra: Partial<Parameters<typeof poseKudu>[1]> = {}, phase = 0) => {
    const [walk, trot, run] = deerWeights(m.speed) as [number, number, number];
    const step = m.turning * (1 - walk - trot - run) * 0.8;
    const at = (s: { seconds: number }) => m.cycles * s.seconds;
    poseKudu(rig, {
      at: [m.x, groundAt(m.x, m.z, t) - 0.02, m.z],
      yaw: m.yaw,
      clips: [
        ["Walk", at(gaits.deerWalk), walk + step],
        ["Trot", at(gaits.deerTrot), trot],
        ["Run", at(gaits.deerRun), run],
        ["Stand_Breathing_01", t + phase, (1 - grazing) * Math.max(0, 1 - walk - trot - run - step)],
        ["Stand_Eating_01", t + phase, grazing * Math.max(0, 1 - walk - trot - run - step)],
      ],
      earScale: 1.35,
      ...extra,
    });
  };

export const lionClips =
  (gaits: Gaits) =>
  (m: Moment, t: number): Parameters<typeof poseCougar>[1]["clips"] => {
    const [walk, run] = catWeights(m.speed) as [number, number];
    const step = m.turning * (1 - walk - run) * 0.8;
    return [
      ["Walk", m.cycles * gaits.lionWalk.seconds, walk + step],
      ["Run_Gallop", m.cycles * gaits.lionRun.seconds, run],
      ["Idle_Breathe", t, Math.max(0, 1 - walk - run - step)],
    ];
  };

export function hindReach(c: Cougar) {
  poseCougar(c, { at: [0, 0, 0], yaw: 0, clips: [["Idle_Breathe", 0, 1]] });
  c.root.updateMatrixWorld(true);
  return -(c.world("foot.L").z + c.world("foot.R").z) / 2;
}

export function rearingPose(o: { m: Moment; t: number; rear: number; hind: number; ground: number; wire: { x: number; y: number }; clips: Parameters<typeof poseCougar>[1]["clips"] }): Parameters<typeof poseCougar>[1] {
  const { m, t, rear, hind } = o;
  const a = REAR.pitch * rear;
  const fx = Math.sin(m.yaw);
  const fz = Math.cos(m.yaw);
  const back = hind * (1 - Math.cos(a));
  const beat = (side: number) => 0.5 + 0.5 * Math.sin((t - REAR.up) * 2 * Math.PI * REAR.beats + side * 2.2);
  const paw = (side: number) => V(o.wire.x - 0.04, o.wire.y + REAR.reach + 0.22 * beat(side), m.z + side * 0.2);
  return {
    at: [m.x - fx * back, o.ground + hind * Math.sin(a), m.z - fz * back],
    yaw: m.yaw,
    pitch: -a,
    clips: o.clips,
    paws: { L: [paw(1), rear], R: [paw(-1), rear] },
    neck: [-0.35 * rear, 0],
    ears: 0.2 + 0.5 * rear,
    jaw: 0.25 * rear,
  };
}

export function buck(rig: KuduActor, kick: number, yaw: number) {
  rig.root.position.y += 0.28 * kick;
  rig.root.updateMatrixWorld(true);
  for (const leg of ["RigLBLeg1_03", "RigRBLeg1_07"]) swing(rig, leg, 1.25 * kick, yaw);
  for (const leg of ["RigLBLeg3_05", "RigRBLeg3_09"]) swing(rig, leg, 0.9 * kick, yaw);
}

export function signTipAt(t: number) {
  const fall = THREE.MathUtils.clamp((t - KICK.fall) / 0.34, 0, 1);
  const rock = t > KICK.fall + 0.34 ? 0.07 * Math.sin((t - KICK.fall - 0.34) * 22) * Math.exp(-(t - KICK.fall - 0.34) * 9) : 0;
  return (Math.PI / 2 - 0.06) * fall * fall - rock;
}

const LAUNCH = THREE.MathUtils.degToRad(35);
const TO = new THREE.Vector3(40, 0, FIELD_Z - 24);
const FLIGHT = Math.sqrt((2 * Math.tan(LAUNCH) * Math.hypot(TO.x - 14.1, TO.z - FIELD_Z)) / 9.81);
const LANDED = CRASH.meet.t + FLIGHT;
export const THROWN = { from: new THREE.Vector3(14.1, 0, FIELD_Z), to: TO, slid: new THREE.Vector3(41.5, 0, FIELD_Z - 25.5), flight: FLIGHT, land: LANDED, still: LANDED + 0.4, up: LANDED + 1.2, rate: 2 };
export const STAND_UP = THROWN.up + 3.13 / THROWN.rate;

export function poseThrownDeer(rig: KuduActor, t: number, groundAt: (x: number, z: number, t: number) => number) {
  const u = THREE.MathUtils.clamp((t - CRASH.meet.t) / THROWN.flight, 0, 1);
  const at = THROWN.from.clone().lerp(THROWN.to, u).lerp(THROWN.slid, smooth(t, THROWN.land, THROWN.still));
  const lift = (9.81 / 2) * THROWN.flight ** 2 * u * (1 - u);
  const rising = smooth(t, THROWN.up, STAND_UP);
  poseKudu(rig, {
    at: [at.x, groundAt(at.x, at.z, t) - 0.02 + lift, at.z],
    yaw: -2.2 + 2.6 * smooth(t, CRASH.meet.t, THROWN.still),
    roll: u < 1 ? -Math.PI * 4 * (1 - (1 - u) ** 1.6) : -0.5 * (1 - smooth(t, THROWN.land, THROWN.still + 0.3)),
    clips: [
      ["Hit_Stand_L01", Math.min(1.83, (t - CRASH.meet.t) * 1.4), 1 - smooth(t, THROWN.land - 0.05, THROWN.still)],
      ["Lying_Breathing_01", t, smooth(t, THROWN.land - 0.05, THROWN.still) * (1 - smooth(t, THROWN.up, THROWN.up + 0.15))],
      ["Trans_Lying_to_Stand", THREE.MathUtils.clamp((t - THROWN.up) * THROWN.rate, 0, 3.13), smooth(t, THROWN.up, THROWN.up + 0.15)],
    ],
    neck: [0.25 * (1 - rising), 0.3 * Math.sin(t * 1.7) * (1 - rising)],
    earScale: 1.35,
    earFlick: smooth(t, THROWN.land + 0.6, THROWN.land + 0.7) * (1 - smooth(t, THROWN.land + 0.8, THROWN.land + 1.0)),
  });
}

export const dustPuff = (at: [number, number, number], times: number[], seed: number, size = 0.9, count = 50) =>
  createParticleEmitter({ preset: "dust-puff", triggerAt: times, origin: at, count, size, lifetime: 1.6, speed: [0.6, 2.6], spread: 2.2, color: "#b39d80", opacity: 0.26, seed });

export const rainField = {
  shower: (origin: [number, number, number] = [-CULVERT_MOUTH - 6, 0, WIDE.z]) => createParticleField({ preset: "rain", origin, bounds: [10, 12, 30], count: 7500, scale: [0.045, 1.2, 0.045], color: "#a3b4c3", opacity: 0.9, nearHideRadius: 2.5, seed: 12 }),
  overhead: (origin: [number, number, number] = [XRAY_AT[0], 6, XRAY_AT[1]]) => createParticleField({ preset: "rain", origin, bounds: [16, 12, 16], count: 3000, scale: [0.045, 1.2, 0.045], color: "#a3b4c3", opacity: 0.9, nearHideRadius: 2.5, seed: 17 }),
  drizzle: () => createParticleField({ preset: "rain", bounds: [22, 14, 22], count: 2600, scale: [0.03, 0.9, 0.03], color: "#aebdca", opacity: 0.7, nearHideRadius: 2.5, seed: 31 }),
};

export interface StoryOptions {
  ground?: (x: number, z: number, t: number) => number;
  distance?: string;
  overlays?: boolean;
}

export const DECK_HERD: { dx: number; dz: number; lag: number }[] = [
  { dx: 0, dz: 0, lag: 0 },
  { dx: 1.6, dz: 2.4, lag: 1 },
  { dx: -1.5, dz: 3.3, lag: 0.5 },
  { dx: 3.0, dz: -0.8, lag: 1.4 },
  { dx: 0.4, dz: 5.0, lag: 0.8 },
  { dx: -2.6, dz: 0.6, lag: 0.3 },
  { dx: 2.6, dz: 4.6, lag: 1.2 },
];

export function stage(road: Road, land: Land, animals: Animals, { distance = "30 m", overlays = true, ground: foot = footY }: StoryOptions = {}) {
  const group = new THREE.Group();
  group.name = "Story props";
  const { herd, elk, cougars, coyote, gaits } = animals;
  const [d0, d1, d2, d3, ...grazers] = herd as KuduActor[];
  const [c0, c1, c2] = cougars as [(typeof cougars)[0], (typeof cougars)[0], (typeof cougars)[0]];
  const deerGait = { weights: deerWeights, strides: [gaits.deerWalk, gaits.deerTrot, gaits.deerRun] };
  const lionGait = { weights: catWeights, strides: [gaits.lionWalk, gaits.lionRun] };
  const coyoteGait = { weights: walkWeights, strides: [{ metres: 1.4, seconds: 1 }] };

  const portalX = 24.3;
  const span = WIDE.wide / 2 + WIDE.wall;
  const ov = [
    overlay(rect(LONE_LION[0], groundY(...LONE_LION) + 0.6, LONE_LION[1], 3.4, 2.0, Math.PI / 2 - 0.72), 0.12, 9.95, 0.3, 10.45),
    overlay([V(portalX, 1.9, WIDE.z - span), V(portalX, 1.9, WIDE.z + span)], 0.22, 16.18, 0.68, 18.1),
    overlay([V(portalX, 1.2, WIDE.z - span), V(portalX, 2.6, WIDE.z - span)], 0.18, 16.18, 0.1, 18.1),
    overlay([V(portalX, 1.2, WIDE.z + span), V(portalX, 2.6, WIDE.z + span)], 0.18, 16.8, 0.1, 18.1),
  ];
  for (const o of ov) group.add(o.line.group);
  const metres = label(distance, 2.4);
  metres.position.set(portalX + 0.3, 4.2, WIDE.z);
  group.add(metres);

  const puffs = dustPuff;
  const every = (from: number, to: number, gap: number) => Array.from({ length: Math.floor((to - from) / gap) + 1 }, (_, i) => from + i * gap);
  const emitters: ParticleEmitterHandle[] = [
    puffs([27.2, -0.8, CULVERT.z + 0.5], every(DIG.from + 0.2, DIG.to, 0.45), 61, 0.55, 26),
    puffs([25.5, WIDE.floor + 0.4, CULVERT.z - 4], every(WIDEN.from + 0.2, WIDEN.to, 0.5), 62, 1.0, 70),
    puffs([25.5, WIDE.floor + 0.4, CULVERT.z + 4], every(WIDEN.from + 0.4, WIDEN.to, 0.5), 63, 1.0, 70),
    puffs([(BRIDGE.abutW + BRIDGE.abutE) / 2, BRIDGE.top - 1, BRIDGE.z], [SPAN.to - 0.05], 64, 3, 90),
    ...[BRIDGE.abutW - 12, BRIDGE.abutE + 14].map((x, i) => puffs([x, BRIDGE.top - 0.5, BRIDGE.z], [FILL.to - 0.05], 67 + i, 4, 90)),
    puffs([SIGN.x, groundY(SIGN.x, SIGN.z) + 0.1, SIGN.z], [3.6, 3.95], 65, 0.6, 18),
    puffs([SIGN.x - 0.3, groundY(SIGN.x, SIGN.z) + 0.1, SIGN.z + 0.3], [KICK.fall + 0.3], 66, 0.9, 30),
    ...POPS.map(({ t, at: [x, z] }, i) =>
      createParticleEmitter({ preset: "dust-puff", triggerAt: [t - 0.03], origin: [x, foot(x, z, t) + 0.15, z], count: 30, size: 0.45, lifetime: 0.8, speed: [0.9, 2.4], spread: 1.6, color: "#d2bf9f", opacity: 0.32, seed: 80 + i }),
    ),
  ];
  for (const e of emitters) group.add(e.mesh);
  const rain = rainField.shower();
  group.add(rain.mesh);
  const overhead = rainField.overhead();
  group.add(overhead.mesh);
  const drizzle = rainField.drizzle();
  group.add(drizzle.mesh);

  const crashRun = route([{ t: -1.0, at: [40, 169.5] }, { t: 0, at: [31, 166.2] }, { t: 0.94, at: [23.2, 163.3] }, { t: 2.03, at: [14.1, 160] }, { t: 2.6, at: [9.5, 157.8] }], deerGait);
  const thrown = THROWN;
  const standUp = STAND_UP;
  const fleeField = route([{ t: standUp - 0.05, at: [thrown.slid.x, thrown.slid.z] }, { t: standUp + 0.6, at: [48, FIELD_Z - 32] }, { t: standUp + 1.4, at: [58, FIELD_Z - 40] }, { t: standUp + 2.6, at: [72, FIELD_Z - 50] }], deerGait);
  const reader = route(
    [
      { t: 3.5, at: [40, 153.5] },
      { t: 4.35, at: [33, 157.5] },
      { t: 5.15, at: SIGN_LOOK, yaw: SIGN_LOOK_YAW },
      { t: 5.6, at: SIGN_LOOK, yaw: SIGN_LOOK_YAW },
      { t: 6.0, at: [SIGN_READ[0], SIGN_READ[1]], yaw: SIGN_YAW },
      { t: 6.22, at: [SIGN_READ[0], SIGN_READ[1]], yaw: SIGN_YAW + Math.PI, turn: 14 },
      { t: 6.6, at: [SIGN_READ[0], SIGN_READ[1]] },
      { t: 7.6, at: [31.8, 159.4] },
      { t: 8.05, at: [33.4, 158.6] },
      { t: 8.25, at: [33.4, 158.6], yaw: -Math.PI / 2, turn: 6 },
      { t: 8.6, at: [31.35, 158.5] },
      { t: 9.1, at: [31.35, 158.5], yaw: -Math.PI / 2 },
      { t: 9.5, at: [32.0, 163.2] },
      { t: 10.1, at: [33.2, 172] },
    ],
    deerGait,
  );
  const lionPace = route(
    [{ t: 8.95, at: [37.5, 151] }, { t: 9.75, at: LION_AT }, { t: 9.8, at: LION_AT, yaw: -Math.PI / 2, turn: 6 }, { t: 11.0, at: LION_AT }],
    lionGait,
  );
  const peer = route(
    [
      { t: 12.95, at: [40, CULVERT.z + 6.5] },
      { t: 13.6, at: [28.6, CULVERT.z + 1.2] },
      { t: 13.8, at: [25.6, CULVERT.z + 0.3] },
      { t: 13.9, at: [25.6, CULVERT.z + 0.3], yaw: -Math.PI / 2 },
      { t: 14.85, at: [25.6, CULVERT.z + 0.3], yaw: 0.9, turn: 6 },
      { t: 15.05, at: [25.6, CULVERT.z + 0.3] },
      { t: 15.5, at: [31, CULVERT.z + 4.5] },
      { t: 16.2, at: [44, CULVERT.z + 13] },
    ],
    deerGait,
  );
  const peerBehind = (
    [
      [[41.5, CULVERT.z + 9.5], 13.05, [30.4, CULVERT.z + 3.6], 0.9, [[35, CULVERT.z + 7.5], [46, CULVERT.z + 15]]],
      [[42, CULVERT.z + 3], 13.15, [30.0, CULVERT.z - 1.2], 0.6, [[36, CULVERT.z + 2], [47, CULVERT.z + 8]]],
    ] as [[number, number], number, [number, number], number, [[number, number], [number, number]]][]
  ).map(([from, t0, stop, away, [off, gone]], i) =>
    route(
      [
        { t: t0, at: from },
        { t: t0 + 0.85, at: stop },
        { t: t0 + 0.95, at: stop, yaw: Math.atan2(25.6 - stop[0], CULVERT.z + 0.3 - stop[1]) },
        { t: 14.9 + i * 0.06, at: stop },
        { t: 15.1 + i * 0.06, at: stop, yaw: away, turn: 6 },
        { t: 15.7, at: off },
        { t: 16.75, at: gone },
      ],
      deerGait,
    ),
  );
  const RAMP = { enter: 15.0, lit: 17.45, stare: 19.3, flinch: 19.6, spin: 19.85 };
  const walkIn = (stop: [number, number], from: [number, number], arrive: number, pace: number): Key[] => {
    const [ux, uz] = [from[0] - stop[0], from[1] - stop[1]];
    const len = Math.hypot(ux, uz);
    const at = (d: number): [number, number] => [stop[0] + (ux / len) * d, stop[1] + (uz / len) * d];
    const slowing = 1.6;
    const entered = slowing + pace * (arrive - 0.6 - RAMP.enter);
    return [
      { t: RAMP.enter - 1, at: at(entered + pace) },
      { t: RAMP.enter, at: at(entered) },
      { t: arrive - 0.6, at: at(slowing) },
      { t: arrive, at: stop },
    ];
  };
  const drawnIn = (graze: [number, number], yaw: number, stop: [number, number], wake: number, arrive: number): Key[] => {
    const [ux, uz] = [stop[0] - graze[0], stop[1] - graze[1]];
    const len = Math.hypot(ux, uz);
    const go = RAMP.lit + wake;
    return [
      { t: RAMP.enter - 1, at: graze, yaw },
      { t: go, at: graze, yaw: Math.atan2(ux, uz), turn: 5 },
      { t: go + 0.2, at: graze },
      { t: arrive - 0.5, at: [graze[0] + (ux / len) * (len - 1), graze[1] + (uz / len) * (len - 1)] },
      { t: arrive, at: stop },
    ];
  };
  const bolt = (stop: [number, number], lag: number, off: [number, number], gone: [number, number]): Key[] => [
    { t: RAMP.spin + lag, at: stop },
    { t: RAMP.spin + lag + 0.1, at: stop, yaw: Math.atan2(off[0] - stop[0], off[1] - stop[1]), turn: 6.5 },
    { t: 20.2 + lag, at: stop },
    { t: 20.85 + lag, at: off },
    { t: 21.75, at: gone },
  ];
  const HERO_STOP: [number, number] = [32.5, WIDE.z - 2.95];
  const rampDeer = route(
    [{ t: 14.0, at: [45.5, WIDE.z - 3.5] }, { t: RAMP.enter, at: [43, WIDE.z - 3.5] }, { t: RAMP.stare - 0.5, at: [33.6, WIDE.z - 3.0] }, { t: RAMP.stare, at: HERO_STOP }, ...bolt(HERO_STOP, 0, [41, WIDE.z - 11], [58, WIDE.z - 17])],
    deerGait,
  );
  const rampMates = (
    [
      [[30.0, WIDE.z + 6.5], -2.3, [28.5, WIDE.z + 0.0], 0, 0.05, [38, WIDE.z + 5], [56, WIDE.z + 10]],
      [[30.8, WIDE.z - 9.7], 2.6, [27.5, WIDE.z - 4.4], 0.05, -0.05, [39.5, WIDE.z - 12.5], [54, WIDE.z - 24]],
    ] as [[number, number], number, [number, number], number, number, [number, number], [number, number]][]
  ).map(([graze, yaw, stop, wake, lag, off, gone]) => route([...drawnIn(graze, yaw, stop, wake, RAMP.stare + lag), ...bolt(stop, lag, off, gone)], deerGait));
  const rampCoyote = route(
    [
      ...walkIn([30, WIDE.z + 3.4], [47, WIDE.z + 6], 19.45, 3.5),
      { t: 19.6, at: [30, WIDE.z + 3.4], yaw: 1.0, turn: 6.5 },
      { t: 20.0, at: [30, WIDE.z + 3.4] },
      { t: 20.75, at: [45, WIDE.z + 11] },
      { t: 21.75, at: [62, WIDE.z + 14] },
    ],
    coyoteGait,
  );
  const balkers = (
    [
      [[36.7, WIDE.z - 11.4], 1.9, [33.5, WIDE.z - 9], 0.15, 19.3, -1.45],
      [[34.6, WIDE.z - 15.2], -0.6, [31, WIDE.z - 12.5], 0.3, 19.55, -1.75],
      [[40.8, WIDE.z - 13.1], 2.8, [36.5, WIDE.z - 11.5], 0.45, 19.8, -1.3],
    ] as [[number, number], number, [number, number], number, number, number][]
  ).map(([graze, grazeYaw, to, wake, arrive, yaw]) => route([...drawnIn(graze, grazeYaw, to, wake, arrive), { t: arrive + 0.15, at: to, yaw, turn: 4 }, { t: 21.85, at: to }], deerGait));
  const dayIdle = (t: number, kind: number, wake: number, i: number) => {
    const woke = smooth(t, RAMP.lit + wake - 0.05, RAMP.lit + wake + 0.3);
    const look = kind === 1 ? smooth(t, 15.9 + i * 0.37, 16.15 + i * 0.37) * (1 - smooth(t, 16.6 + i * 0.37, 16.85 + i * 0.37)) : kind === 2 ? 1 : 0;
    return {
      grazing: (1 - 0.85 * look) * (1 - woke),
      neck: [(0.1 * look + 0.25 * woke) * (1 - smooth(t, RAMP.stare - 0.4, RAMP.stare)), 0.3 * look * Math.sin(t * 1.1 + i) * (1 - woke)] as [number, number],
    };
  };
  const deckHerd = DECK_HERD.map(({ dx, dz, lag }) => {
    const edge: [number, number] = [-12 + dx, BRIDGE.z + 14.4 - dz];
    const back = 4.44 - lag * 0.15;
    return route(
      [
        { t: 24.05, at: [-28.5 + dx, BRIDGE.z + 6 - dz] },
        { t: 25.0 + lag * 0.15, at: [-28.5 + dx, BRIDGE.z + 6 - dz] },
        { t: 26.2 + lag * 0.12, at: [-19 + dx, BRIDGE.z + 10.5 - dz] },
        { t: 27.15 + lag * 0.08, at: edge },
        { t: HORN.jump + lag * 0.05, at: edge },
        { t: HORN.jump + 0.3 + lag * 0.05, at: edge, yaw: back, turn: 11 },
        { t: 28.55 + lag * 0.06, at: [-24 + dx, BRIDGE.z + 11 - dz] },
        { t: 29.6 + lag * 0.08, at: [-38 + dx, BRIDGE.z + 13 - dz] },
        { t: 30.75 + lag * 0.08, at: [-53 + dx, BRIDGE.z + 12 - dz] },
        { t: 31.4, at: [-64 + dx, BRIDGE.z + 10 - dz] },
      ],
      deerGait,
    );
  });
  const crossing = [
    route([{ t: 37.6, at: [3, BRIDGE.z + 7.5] }, { t: 41.0, at: [7.8, BRIDGE.z + 7.2] }, { t: 44.5, at: [12.7, BRIDGE.z + 7.4] }, { t: 46.4, at: [15.4, BRIDGE.z + 7.6] }], deerGait),
    route([{ t: 37.6, at: [-1, BRIDGE.z + 10.2] }, { t: 41.2, at: [4, BRIDGE.z + 9.9] }, { t: 44.8, at: [9, BRIDGE.z + 10.5] }, { t: 46.4, at: [11.2, BRIDGE.z + 10.7] }], deerGait),
    route([{ t: 37.8, at: [7, BRIDGE.z - 8.5] }, { t: 41.4, at: [12, BRIDGE.z - 9.2] }, { t: 44.8, at: [16.7, BRIDGE.z - 8.7] }, { t: 46.4, at: [19, BRIDGE.z - 8.5] }], deerGait),
  ];
  const coyoteAcross = route([{ t: 37.4, at: [-2, BRIDGE.z + 3.5] }, { t: 41.0, at: [3.4, BRIDGE.z + 3.2] }, { t: 44.6, at: [8.8, BRIDGE.z + 4.2] }, { t: 46.4, at: [11.5, BRIDGE.z + 4.5] }], coyoteGait);
  const lionsMeet = [
    route([{ t: 36.7, at: [13, BRIDGE.z - 1.2] }, { t: 38.3, at: [18.6, BRIDGE.z - 1.0] }, { t: 39.7, at: [23.8, BRIDGE.z - 1.6] }, { t: 40.45, at: [27.1, BRIDGE.z - 0.8] }, { t: 40.75, at: MATE.he }, { t: 41.0, at: MATE.he, yaw: -Math.PI / 2, turn: 5 }, { t: 46.4, at: MATE.he }], lionGait),
    route([{ t: 36.9, at: [35, BRIDGE.z + 1.4] }, { t: 39.0, at: [29.4, BRIDGE.z + 0.8] }, { t: 39.9, at: MATE.she }, { t: 40.1, at: MATE.she, yaw: -Math.PI / 2 }, { t: 46.4, at: MATE.she }], lionGait),
  ];
  const chase = (lag: number, from: [number, number]) =>
    route(
      [
        { t: CHASE.from, at: from },
        { t: 41.65 + lag, at: [38, BRIDGE.z - 0.5] },
        { t: 43.35 + lag, at: [14, BRIDGE.z - 4.5] },
        { t: 43.8 + lag, at: [12, BRIDGE.z - 11] },
        { t: 44.2 + lag, at: [14, BRIDGE.z - 17] },
      ],
      lag ? lionGait : deerGait,
    );
  const [fleeing, chasing] = [chase(0, [44, BRIDGE.z + 0.5]), chase(0.35, [50, BRIDGE.z + 1.4])];
  const herdSpots = GRAZE.map((g) => {
    const [from, to] = g.move ?? g.on;
    return { ...g, walk: g.to ? route([{ t: from, at: g.at, yaw: g.yaw }, { t: to, at: g.to }], deerGait) : null };
  });

  const deer = deerPoser(gaits, foot);
  const clipsOf = lionClips(gaits);
  const lion = (rig: typeof c0, m: Moment, t: number, extra: Partial<Parameters<typeof poseCougar>[1]> = {}) =>
    poseCougar(rig, { at: [m.x, foot(m.x, m.z, t), m.z], yaw: m.yaw, clips: clipsOf(m, t), ...extra });
  const dog = (m: Moment, t: number) =>
    poseCanine(coyote, { at: [m.x, foot(m.x, m.z, t), m.z], yaw: m.yaw, walked: m.walked / COYOTE_SCALE, settled: 1 - Math.min(1, m.speed / 0.4), breath: t * 1.4, ears: 0.6, tail: [0.12 * Math.sin(t * 2.1), -0.2] });

  const lionHind = hindReach(c0);
  const all = [...herd.map((d) => d.root), ...elk.map((d) => d.root), ...cougars.map((c) => c.root), coyote.root];
  const { wide, crossing: bridge } = road;
  const sign = road.deerSign.getObjectByName("Sign tip")!;

  return {
    group,
    act(t: number) {
      for (const o of ov) {
        const on = overlays && t >= o.from && t < o.to;
        o.line.group.visible = on;
        if (on) o.line.show(smooth(t, o.from, o.from + o.draw));
      }
      metres.visible = overlays && t >= 16.5 && t < 18.1;
      metres.material.opacity = smooth(t, 16.5, 16.7) * (1 - smooth(t, 17.9, 18.1));

      const rise = smooth(t, 3.6, 3.78) * 0.35 + smooth(t, 3.8, 3.98) * 0.4 + smooth(t, 3.98, 4.16) * 0.25;
      road.deerSign.visible = rise > 0;
      sign.position.y = -2.5 * (1 - rise);
      sign.rotation.z = signTipAt(t);
      road.fence(fenceFront(t));
      road.links(Math.max(0, t - 36.75) * 75);
      road.eastFunnel(Math.max(0, t - EAST_FUNNEL_FROM) * 45);
      const shut = smooth(t, 21.45, 21.65) * (1 - XRAY_FILLS) + smooth(t, 21.65, 22.35) * XRAY_FILLS;
      road.xray(smooth(t, 20.75, 21.25) * (1 - shut), XRAY_AT);
      const pouring = smooth(t, RAIN.from, RAIN.from + 0.2) * (1 - smooth(t, RAIN.to - 0.7, RAIN.to));
      const drizzling = DRIZZLE.strength * smooth(t, DRIZZLE.on, DRIZZLE.on + 0.3) * (1 - smooth(t, ...DRIZZLE.off));
      drizzle.mesh.visible = drizzling > 0;
      drizzle.setIntensity(drizzling);
      rain.mesh.visible = pouring > 0;
      rain.setIntensity(pouring);
      overhead.mesh.visible = pouring > 0 && shut < 1;
      overhead.setIntensity(pouring);
      const dug = dugAt(t);
      land.dig(dug);
      land.scatterRocks(smooth(t, WIDEN.to - 0.3, WIDEN.to));
      road.tunnel(builtAt(t), (WIDEN.cleared - WIDEN.from) / (WIDEN.to - WIDEN.from));
      land.cutGrass(smooth(t, 20.5, 21.7));
      wide.glow(lampsOn(t));
      const filled = smooth(t, FILL.from, FILL.to);
      land.fill(filled);
      land.fillPlants(smooth(t, FILL.to - 0.1, FILL.to + 0.6));
      bridge.fill(filled);
      bridge.extend(smooth(t, SPAN.from, SPAN.to));
      bridge.walls(wallsAt(t));
      const grown = smooth(t, SOWN[0], SOWN[1]);
      land.deck.visible = grown > 0;
      bridge.grow(smooth(t, SOWN[0] - 0.2, SOWN[1] + 0.6));
      land.deck.scale.set(1, Math.max(1e-3, grown), 1);
      land.deck.position.y = (1 - grown) * BRIDGE.top;

      for (const o of all) o.visible = false;
      const show = (...list: THREE.Object3D[]) => {
        for (const o of list) o.visible = true;
      };

      if (t < 10.5) {
        show(d0.root);
        if (t < CRASH.meet.t) {
          const m = crashRun(t);
          const T = HOP.to - HOP.from;
          const air = THREE.MathUtils.clamp(t - HOP.from, 0, T);
          const vy = 9.81 * (T / 2 - air);
          const flying = t > HOP.from && t < HOP.to;
          const lag = (1 - HOP.stride) * air / gaits.deerRun.seconds;
          const give = 0.07 * (Math.sin(Math.PI * smooth(t, HOP.from - 0.12, HOP.from)) + Math.sin(Math.PI * smooth(t, HOP.to, HOP.to + 0.16)));
          deer(d0, { ...m, cycles: m.cycles - lag }, t, 0, { pitch: flying ? -0.75 * Math.atan2(vy, m.speed) : 0 });
          d0.root.position.y += 0.5 * 9.81 * air * (T - air) - give;
        } else if (t < standUp) {
          poseThrownDeer(d0, t, foot);
        } else deer(d0, fleeField(t), t);

        if (t > 3.45) {
          show(d1.root);
          const m = reader(t);
          const look = smooth(t, 5.15, 5.35) * (1 - smooth(t, 5.45, 5.6));
          const aim = smooth(t, 6.1, 6.22) * (1 - smooth(t, 6.5, 6.7));
          const blocked = smooth(t, 8.45, 8.6);
          deer(d1, m, t, 0, {
            neck: [0.55 * look + 0.35 * blocked * (1 - smooth(t, 8.9, 9.15)), 0.7 * aim],
            earFlick: Math.max(look * 0.6, aim * 0.8, blocked * (1 - smooth(t, 8.9, 9.15))),
            pitch: 0.35 * smooth(t, KICK.at - 0.1, KICK.at) * (1 - smooth(t, KICK.at + 0.15, KICK.at + 0.35)) - 0.14 * blocked * (1 - smooth(t, 8.7, 8.95)),
          });
          const kick = smooth(t, KICK.at - 0.1, KICK.at + 0.02) * (1 - smooth(t, KICK.at + 0.15, KICK.at + 0.35));
          if (kick > 0) buck(d1, kick, m.yaw);
        }
      }

      if (t > 8.9 && t < 11.9) {
        show(c0.root, c1.root);
        const m = lionPace(t);
        const rear = smooth(t, REAR.up, REAR.up + 0.25) * (1 - smooth(t, REAR.down, REAR.down + 0.25));
        if (rear <= 0) lion(c0, m, t, { ears: 0.2 });
        else poseCougar(c0, rearingPose({ m, t, rear, hind: lionHind, ground: foot(m.x, m.z, t), wire: { x: FENCE_X, y: groundY(FENCE_X, m.z) }, clips: clipsOf(m, t) }));
        poseCougar(c1, { at: [LONE_LION[0], foot(...LONE_LION, t), LONE_LION[1]], yaw: Math.PI / 2 + 0.6, clips: [["Idle_Breathe", t + 2, 1]], neck: [0.1, 0.1 * Math.sin(t * 0.7)], ears: 0.5 });
      }

      if (t > 11.9 && t < 16.9) {
        show(d3.root, d1.root, d2.root);
        peerBehind.forEach((r, i) => {
          const wary = smooth(t, 13.95 + i * 0.2, 14.2 + i * 0.2) * (1 - smooth(t, 14.85, 15.0));
          deer(i ? d2 : d1, r(t), t, 0, { neck: [0.3 * wary, 0.1 * Math.sin(t * 1.9 + i) * wary], earFlick: Math.max(wary * 0.6, smooth(t, 14.8, 14.9) * (1 - smooth(t, 15.4, 15.7))) }, 1.7 * (i + 1));
        });
        const m = peer(t);
        const peering = smooth(t, 13.85, 14.05) * (1 - smooth(t, 14.7, 14.85));
        deer(d3, m, t, 0, {
          neck: [-0.45 * peering, 0.12 * Math.sin(t * 2.2) * peering],
          pitch: 0.08 * smooth(t, 14.7, 14.75) * (1 - smooth(t, 14.85, 15.1)),
          earFlick: Math.max(0.6 * peering * (0.5 + 0.5 * Math.sin(t * 9)), smooth(t, 14.65, 14.75)),
        });
      }

      if (t > RAMP.enter && t < 21.85) {
        const [heroRig, ...balkerRigs] = grazers.slice(16, 20) as KuduActor[];
        show(heroRig!.root, coyote.root);
        const stare = smooth(t, RAMP.stare, RAMP.stare + 0.2) * (1 - smooth(t, RAMP.spin, RAMP.spin + 0.2));
        const scared = (m: Moment, lag: number) => {
          const flinch = smooth(t, RAMP.flinch + lag, RAMP.flinch + lag + 0.08) * (1 - smooth(t, RAMP.spin + lag, RAMP.spin + lag + 0.15));
          return {
            at: [m.x, foot(m.x, m.z, t) - 0.02 + 0.55 * Math.sin(0.3 * flinch), m.z] as [number, number, number],
            pitch: -0.3 * flinch,
            neck: [0.3 * stare + 0.35 * flinch, 0] as [number, number],
            earFlick: Math.max(0.5 * stare, flinch) * (1 - smooth(t, 20.15, 20.45)),
          };
        };
        const hero = rampDeer(t);
        const held = scared(hero, 0);
        const day = dayIdle(t, 1, 0, 0);
        deer(heroRig!, hero, t, 0, { ...held, neck: [held.neck[0] + day.neck[0] - 0.15 * smooth(t, 18.8, 19.1) * (1 - stare), day.neck[1]] });
        rampMates.forEach((r, i) => {
          const rig = grazers[i + 1]!;
          const m = r(t);
          show(rig.root);
          const fear = scared(m, 0.06 * (i + 1));
          const idle = dayIdle(t, i * 2, i * 0.05, i + 1);
          deer(rig, m, t, idle.grazing, { ...fear, neck: [fear.neck[0] + idle.neck[0], idle.neck[1]] }, 0.9 * (i + 1));
        });
        dog(rampCoyote(t), t);
        balkerRigs.forEach((rig, i) => {
          show(rig.root);
          const wary = smooth(t, 19.55 + i * 0.25, 19.85 + i * 0.25);
          const idle = dayIdle(t, [1, 0, 2][i]!, 0.15 * (i + 1), i + 3);
          deer(rig, balkers[i]!(t), t, idle.grazing, { neck: [0.35 * wary + idle.neck[0], 0.15 * Math.sin(t * 1.3 + i) * wary + idle.neck[1]], earFlick: wary }, i * 2.3);
        });
        CUT_ELK.forEach(([x, z, yaw], i) => {
          const rig = elk[i]!;
          rig.root.visible = true;
          const up = Math.max(0.5 + 0.5 * Math.sin(t * 0.6 + i * 2.1), smooth(t, RAMP.flinch + i * 0.1, RAMP.flinch + 0.25 + i * 0.1));
          deer(rig, { x, z, yaw, speed: 0, walked: 0, cycles: 0, turning: 0 }, t, 1 - up, { earScale: 1, neck: [0.25 * up, 0.2 * up * Math.sin(t * 0.8 + i)] }, i * 2.9);
        });
      }

      if (t > 24.05 && t < 31.4) {
        const herdRigs = [d0, d1, d2, d3, ...grazers.slice(10, 13)] as KuduActor[];
        deckHerd.forEach((r, i) => {
          const { lag } = DECK_HERD[i]!;
          const flinch = smooth(t, HORN.jump + lag * 0.05, HORN.jump + 0.08 + lag * 0.05);
          const hop = THREE.MathUtils.clamp((t - HORN.jump - lag * 0.05) / 0.32, 0, 1);
          const rig = herdRigs[i]!;
          show(rig.root);
          deer(rig, r(t), t, 0, {
            neck: [0.25 * (1 - smooth(t, 25.55, 25.85)) - 0.2 * smooth(t, 27.0, 27.2) * (1 - flinch) + 0.4 * flinch * (1 - smooth(t, 27.9, 28.2)), 0],
            earFlick: flinch * (1 - smooth(t, 28.3, 28.6)),
            pitch: -0.3 * Math.sin(Math.PI * hop),
          }, i * 1.3);
          rig.root.position.y += 0.55 * Math.sin(Math.PI * hop);
          rig.root.updateMatrixWorld(true);
        });
      }

      if (t > 36.8) {
        show(d0.root, d1.root, d2.root, coyote.root, c0.root, c2.root);
        crossing.forEach((r, i) => deer([d0, d1, d2][i]!, r(t), t, 1));
        dog(coyoteAcross(t), t);
        const [him, her] = lionsMeet.map((r) => r(t)) as [Moment, Moment];
        const low = smooth(t, MATE.down, MATE.down + 0.4);
        const on = smooth(t, MATE.mount, MATE.mount + 0.35);
        lion(c2, her, t, { crouch: [0.5 * low, 0.28 * low], ears: 0.4 - 0.3 * on, neck: [-0.1 * low, 0], snarl: 0.5 * on, jaw: 0.4 * on, tail: [0.5 * on + 0.2 * Math.sin(t * 1.2), 0.35] });
        const ground = foot(her.x, her.z, t);
        const paw = (side: number) => V(her.x - 0.2, ground + 0.06, her.z + side * 0.34);
        const thrust = 0.07 * on * Math.max(0, Math.sin(t * Math.PI * 4.6));
        poseCougar(c0, {
          at: [him.x + Math.sin(him.yaw) * thrust, foot(him.x, him.z, t) + 0.14 * on, him.z + Math.cos(him.yaw) * thrust],
          yaw: him.yaw,
          pitch: -0.18 * on,
          clips: clipsOf(him, t),
          paws: { L: [paw(1), on], R: [paw(-1), on] },
          neck: [0.55 * on, 0],
          jaw: 0.3 * on,
          ears: 0.4,
          tail: [0.25 * Math.sin(t * 1.2), 0.35],
        });
      }

      if (t > CHASE.from && t < CHASE.to) {
        show(d3.root, c1.root);
        deer(d3, fleeing(t), t, 0, { neck: [0.3, 0], earFlick: 1 });
        lion(c1, chasing(t), t, { snarl: 0.6, jaw: 0.35, ears: 0.1, tail: [0.3, 0.2] });
      }

      herdSpots.forEach((g, i) => {
        const on = t >= g.on[0] && t < g.on[1];
        const rig = grazers[g.rig];
        if (!on || !rig) return;
        rig.root.visible = true;
        const alarm = g.startle === undefined ? 0 : smooth(t, g.startle, g.startle + 0.25) * (1 - smooth(t, g.startle + 1.6, g.startle + 2.6));
        const m = g.walk ? g.walk(t) : { x: g.at[0], z: g.at[1], yaw: g.yaw, speed: 0, walked: 0, cycles: 0, turning: 0 };
        deer(rig, m, t, 1 - alarm, { neck: [0.45 * alarm, 0.2 * alarm * Math.sin(i)], earFlick: alarm }, i * 3.7);
      });
      if (t >= ELK_ON) {
        ELK.forEach(([x, z, yaw, head], i) => {
          const rig = elk[i]!;
          rig.root.visible = true;
          const up = head * (0.5 + 0.5 * Math.sin(t * 0.5 + i * 1.7));
          deer(rig, { x, z, yaw, speed: 0, walked: 0, cycles: 0, turning: 0 }, t, 1 - up, { earScale: 1, neck: [0.2 * up, 0.25 * up * Math.sin(t * 0.8 + i)] }, i * 2.9);
        });
      }
    },
    afterCamera(t: number, camera: THREE.Camera) {
      for (const e of emitters) e.update(t, camera);
      if (rain.mesh.visible) rain.update(t, camera);
      if (overhead.mesh.visible) overhead.update(t, camera);
      if (drizzle.mesh.visible) drizzle.update(t, camera);
    },
    dispose() {
      for (const o of ov) o.line.dispose();
      for (const e of emitters) e.dispose();
      rain.dispose();
      overhead.dispose();
      drizzle.dispose();
      metres.material.map?.dispose();
      metres.material.dispose();
    },
  };
}

const SIGN_LOOK: [number, number] = [SIGN.x + 1.45, SIGN.z - 0.9];
const SIGN_LOOK_YAW = Math.atan2(SIGN.x - SIGN_LOOK[0], SIGN.z - SIGN_LOOK[1]);
const SIGN_READ: [number, number] = [SIGN.x + 0.62, SIGN.z - 0.54];
const SIGN_YAW = Math.atan2(SIGN.x - SIGN_READ[0], SIGN.z - SIGN_READ[1]);

export const CUT_ELK: [number, number, number][] = [[51, WIDE.z - 17.5, -2.4], [53, WIDE.z - 2, 0.6], [45, WIDE.z + 10.5, -1.2]];

export const ELK_ON = 24.3;
export const ELK: [number, number, number, number][] = [
  [-48, BRIDGE.z - 16, 0.8, 0], [-52.5, BRIDGE.z - 9.5, 1.9, 0.6], [-44, BRIDGE.z - 7.5, -2.6, 0], [-56, BRIDGE.z - 20, 0.3, 0.4], [-40.5, BRIDGE.z - 21, 2.4, 0], [-50, BRIDGE.z - 2.5, 1.2, 0.5],
];

export const GRAZE: { rig: number; on: [number, number]; at: [number, number]; to?: [number, number]; move?: [number, number]; yaw: number; startle?: number }[] = [
  { rig: 0, on: [-1, 24.0], at: [27, 172], yaw: 2.6, startle: 0.6 },
  { rig: 7, on: [-1, 10.5], at: [31.4, 154.0], to: [44, 158], move: [8.9, 10.0], yaw: 2.9, startle: 2.15 },
  { rig: 8, on: [-1, 10.5], at: [32.6, 157.4], to: [45, 163], move: [8.95, 10.05], yaw: -2.5, startle: 2.1 },
  { rig: 10, on: [-1, 24.0], at: [-35, 153], yaw: 1.9, startle: 2.15 },
  { rig: 11, on: [-1, 24.0], at: [-38, 142], to: [-36.5, 139], yaw: 2.6, startle: 2.2 },
  { rig: 12, on: [-1, 24.0], at: [-41, 149], yaw: 0.7, startle: 2.25 },
  { rig: 13, on: [-1, 24.3], at: [-36, 135], yaw: -2.8, startle: 2.2 },
  { rig: 14, on: [-1, 24.3], at: [-44, 140], to: [-42, 143], yaw: 0.4 },
  { rig: 15, on: [-1, 24.3], at: [-33, 131], yaw: 1.4, startle: 2.15 },
  { rig: 1, on: [-1, 11.0], at: [-50, 110], yaw: 1.2, startle: 2.2 },
  { rig: 2, on: [-1, 11.0], at: [-46, 119], yaw: 2.2, startle: 2.25 },
  { rig: 3, on: [-1, 24.3], at: [-38, 120], to: [-36, 116], yaw: 2.0, startle: 2.3 },
  { rig: 4, on: [-1, 24.3], at: [-47, 90], yaw: 0.9 },
  { rig: 5, on: [-1, 24.3], at: [-46, 95], to: [-44, 92], yaw: 1.6, startle: 2.2 },
  { rig: 6, on: [-1, 24.3], at: [-32, 150], yaw: 1.1, startle: 2.15 },
  { rig: 7, on: [10.5, 46.4], at: [62, CULVERT.z + 18], yaw: -2.2, startle: 19.1 },
  { rig: 8, on: [10.5, 46.4], at: [68, CULVERT.z - 9], to: [64, CULVERT.z - 6], move: [10.5, 16], yaw: -1.4, startle: 19.15 },
  { rig: 9, on: [10.5, 24.3], at: [-36, CULVERT.z + 12], yaw: 1.6 },
  { rig: 0, on: [24.0, 46.4], at: [-48, BRIDGE.z + 22], yaw: 1.3 },
  { rig: 1, on: [24.3, 46.4], at: [-55, BRIDGE.z - 26], yaw: 0.9 },
  { rig: 2, on: [24.3, 46.4], at: [92, BRIDGE.z - 28], yaw: -1.7 },
  { rig: 3, on: [24.3, 46.4], at: [-40, BRIDGE.z + 6], to: [-33, BRIDGE.z + 6.5], move: [36.4, 46.4], yaw: 1.5 },
  { rig: 4, on: [24.3, 46.4], at: [86, BRIDGE.z + 4], yaw: -1.6 },
  { rig: 5, on: [24.3, 46.4], at: [-60, BRIDGE.z + 30], yaw: 1.0 },
  { rig: 6, on: [24.3, 46.4], at: [100, BRIDGE.z + 20], yaw: -2.0 },
  { rig: 9, on: [24.3, 46.4], at: [-52, BRIDGE.z - 14], to: [-46, BRIDGE.z - 12], move: [37.0, 46.4], yaw: 1.4 },
  { rig: 10, on: [36.1, 46.4], at: [14, BRIDGE.z + 10], to: [27, BRIDGE.z + 10.5], yaw: Math.PI / 2 },
  { rig: 11, on: [36.1, 46.4], at: [19, BRIDGE.z + 4.5], to: [32, BRIDGE.z + 5], yaw: Math.PI / 2 },
  { rig: 12, on: [36.1, 46.4], at: [26, BRIDGE.z + 9.5], to: [39, BRIDGE.z + 9], yaw: Math.PI / 2 },
  { rig: 13, on: [36.1, 46.4], at: [-34, BRIDGE.z - 12], to: [-21, BRIDGE.z - 11], yaw: Math.PI / 2 },
  { rig: 14, on: [36.1, 46.4], at: [56, BRIDGE.z + 6], to: [43, BRIDGE.z + 6.5], yaw: -Math.PI / 2 },
  { rig: 15, on: [36.1, 46.4], at: [61, BRIDGE.z + 9.5], to: [48, BRIDGE.z + 9], yaw: -Math.PI / 2 },
  { rig: 16, on: [24.3, 46.4], at: [-36, BRIDGE.z - 24], yaw: 1.1 },
  { rig: 17, on: [24.3, 46.4], at: [-42, BRIDGE.z - 13], yaw: -0.4 },
  { rig: 18, on: [24.3, 46.4], at: [-46, BRIDGE.z + 1], to: [-41, BRIDGE.z + 3.5], move: [30.5, 35], yaw: 1.1 },
  { rig: 19, on: [24.3, 46.4], at: [-33, BRIDGE.z - 28], yaw: -1.9 },
  { rig: 20, on: [24.3, 46.4], at: [-59, BRIDGE.z - 7], to: [-54, BRIDGE.z - 13], move: [31, 36], yaw: 0.6 },
  { rig: 21, on: [24.3, 46.4], at: [-34.5, BRIDGE.z - 17], yaw: 2.0 },
];
