import { blinks } from "film-kit/blinks";
import { ARKIT_EXPRESSIONS, blendExpressions, chatterVisemes, composeFace, scaleExpression } from "real-actor/expressions";
import { setFace } from "real-actor/face";
import { bendBone, legReach } from "real-actor/ik";
import { motionFor } from "real-actor/person";
import { type ActSpec, type Cue, motionLibrary, type Performer, perform } from "real-actor/perform";
import * as THREE from "three";
import { clone } from "three/addons/utils/SkeletonUtils.js";

import { between, clamp01, during, held, heldFace, heldV, type Puppet, puppet } from "./body";
import { footShadows } from "./floor-shade";
import * as wardrobe from "./cast";
import { type Say, tag } from "./kit";
import { type Desks } from "./desks";
import { GRAB, HOOK, JOLT, KICK, TURN_TO_DOOR } from "./hook-plan";
import { BOSS_SEAT, OWEN_DESK, OWEN_SEAT, DESK_TOP, PRISON_X, SLAM_AT, TOWER_X } from "./layout";
import { createUsbPlug, driveOnDesk, liveCable, PLUG_BACK } from "./props";
import { CELL, GRIP_BARS } from "./sets/prison";
import { floorY } from "./sets/tower";
import { CURTAIN, DOOR_BROKEN, DREAM, GLANCES, LEAD, MAIL_BEATS, PANIC, PLUG, POINT, PULL, RECLINE, SCENE, SLAM } from "./story-plan";

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const DOWN = V(0, -1, 0);
const UP = V(0, 1, 0);
const X = ARKIT_EXPRESSIONS;
type Face = Record<string, number>;
const mix = (a: Face, b: Face, k = 0.5) => blendExpressions(a, b, k);

const FACES = {
  reading: mix(X.focus, X.calm, 0.45),
  shocked: { ...X.shock, jawOpen: 0.5, mouthStretchLeft: 0.1, mouthStretchRight: 0.1 },
  wary: { browInnerUp: 0.5, browDownLeft: 0.2, browDownRight: 0.2, eyeWideLeft: 0.2, eyeWideRight: 0.2, mouthPressLeft: 0.35, mouthPressRight: 0.35 },
  worried: { browInnerUp: 0.95, browDownLeft: 0.2, browDownRight: 0.2, eyeWideLeft: 0.35, eyeWideRight: 0.35, mouthFrownLeft: 0.4, mouthFrownRight: 0.4, jawOpen: 0.16, mouthStretchLeft: 0.3, mouthStretchRight: 0.3 },
  scheming: { browDownLeft: 0.35, browDownRight: 0.3, eyeSquintLeft: 0.28, eyeSquintRight: 0.28, mouthPressLeft: 0.2, mouthPressRight: 0.2, mouthSmileRight: 0.14 },
  dreaming: { mouthSmileLeft: 0.5, mouthSmileRight: 0.52, cheekSquintLeft: 0.25, cheekSquintRight: 0.25, browInnerUp: 0.15, eyeBlinkLeft: 1, eyeBlinkRight: 1 },
  caught: { browInnerUp: 0.85, mouthFrownLeft: 0.5, mouthFrownRight: 0.5, mouthPressLeft: 0.2, mouthPressRight: 0.2, eyeSquintLeft: 0.12, eyeSquintRight: 0.12 },
  grief: { browInnerUp: 1, browDownLeft: 0.15, browDownRight: 0.15, mouthFrownLeft: 0.62, mouthFrownRight: 0.62, mouthLowerDownLeft: 0.12, mouthLowerDownRight: 0.12, eyeSquintLeft: 0.22, eyeSquintRight: 0.22, mouthPressLeft: 0.15, mouthPressRight: 0.15 },
  stern: { browDownLeft: 0.85, browDownRight: 0.85, eyeSquintLeft: 0.38, eyeSquintRight: 0.38, mouthPressLeft: 0.32, mouthPressRight: 0.32, mouthFrownLeft: 0.12, mouthFrownRight: 0.12 },
  terror: { ...X.shock, eyeWideLeft: 1, eyeWideRight: 1, browInnerUp: 1, browOuterUpLeft: 0.5, browOuterUpRight: 0.5, jawOpen: 0.85, mouthStretchLeft: 0.55, mouthStretchRight: 0.55, mouthFrownLeft: 0.35, mouthFrownRight: 0.35 },
  shouting: { browDownLeft: 1, browDownRight: 1, noseSneerLeft: 0.35, noseSneerRight: 0.35, jawOpen: 0.35, mouthUpperUpLeft: 0.3, mouthUpperUpRight: 0.3 },
  rage: { browDownLeft: 1, browDownRight: 1, noseSneerLeft: 0.6, noseSneerRight: 0.6, eyeSquintLeft: 0.3, eyeSquintRight: 0.3, jawOpen: 0.45, mouthUpperUpLeft: 0.45, mouthUpperUpRight: 0.45, mouthStretchLeft: 0.3, mouthStretchRight: 0.3 },
  working: mix(X.focus, X.neutral, 0.45),
  nervous: { browInnerUp: 0.45, eyeWideLeft: 0.25, eyeWideRight: 0.25, mouthPressLeft: 0.45, mouthPressRight: 0.45, mouthRollLower: 0.2 },
  smug: scaleExpression(X.smile, 0.3),
} satisfies Record<string, Face>;

const lids = (seed: number, quiet: [number, number][] = []) => {
  const b = blinks(52, { seed, quiet });
  return (t: number): Face => {
    const w = b(t);
    return { eyeBlinkLeft: w, eyeBlinkRight: w };
  };
};

const CLIP = {
  desk: "motion/mixamo/Seated_Idle_With_Hands_On_A_Table_c9c7972b.fbx",
  type: "motion/mixamo/Sitting_At_A_Computer_And_Typing_c9ccaf87.fbx",
  walk: "motion/mixamo/Male_Walk_Forward_02_024f56e2.fbx",
  stand: "motion/mixamo/Standing_Idle_c9c831cf.fbx",
  breathe: "motion/mixamo/Breathing_Idle_c9c6d0d5.fbx",
  kick: "motion/mixamo/Male_Thrust_Kick_With_The_Lead_Foot_c9c63e81.fbx",
  charge: "motion/mixamo/Running_Fast_c9ce7bbc.fbx",
  recline: "motion/mixamo/Reclined_Hands_Behind_Head_dac70582.fbx",
  rise: "motion/mixamo/Standing_Up_From_Seated_Position_c9c7937e.fbx",
  sadWalk: "motion/mixamo/Walking_Forward_In_A_Sad_Disposition_c9ccdb25.fbx",
  sad: "motion/mixamo/Sad_Idle_Variation_1_c9cccdb4.fbx",
  turnRight: "motion/mixamo/135_Degree_Right_Turn_c9cd5d03.fbx",
  sit: "motion/mixamo/Standing_To_Sitting_Transition_c9ccaece.fbx",
};

export const SHOT = { hook: 0, email: 1, monday: 2, floors: 3, clara: 4, leo: 7, boss: 8, prison: 9 };

const BOOT = { from: 0.66, rate: 1.3, meets: 1.05 };
const CHARGE = { rate: 0.8, pace: 5.66 * 0.8 };
const DASH = { rate: 0.75, pace: 5.66 * 0.75 };
const RISE = { from: 1.0, to: 3.6, rate: 1.7 };
const PANIC_RISE = { ...RISE, rate: 4.4 };

interface Part {
  shots: number[];
  person: Performer;
  shadows?: ReturnType<typeof footShadows>;
  play: (t: number) => void;
}

export const SEAT_DROP = -0.02;

export const COSTUMES = {
  owen: { part: "owen-suit", make: wardrobe.owenSuit },
  prisoner: { part: "owen-prison-uniform", make: wardrobe.owenPrisoner },
  boss: { part: "boss-suit", make: wardrobe.boss },
  agentA: { part: "federal-agent", make: wardrobe.agentA },
  agentB: { part: "federal-agent-second", make: wardrobe.agentB },
  clara: { part: "clara-outfit", make: wardrobe.clara },
  derek: { part: "derek-outfit", make: wardrobe.derek },
  yuna: { part: "yuna-outfit", make: wardrobe.yuna },
  leo: { part: "leo-outfit", make: wardrobe.leo },
};

export async function loadCast(say?: Say) {
  const [owen, prisoner, boss, agentA, agentB, clara, derek, yuna, leo] = await Promise.all(Object.values(COSTUMES).map(async (c) => tag(await c.make(say), c.part)));
  return { owen, prisoner, boss, agentA, agentB, clara, derek, yuna, leo } as Record<
    "owen" | "prisoner" | "boss" | "agentA" | "agentB" | "clara" | "derek" | "yuna" | "leo",
    Performer
  >;
}
export type Cast = Awaited<ReturnType<typeof loadCast>>;

const world = (person: THREE.Object3D, bone: string, out = V(0, 0, 0)) => person.getObjectByName(`mixamorig${bone}`)!.getWorldPosition(out);

export function sweat(person: THREE.Object3D) {
  person.updateMatrixWorld(true);
  person.traverse((o) => (o as THREE.SkinnedMesh).isSkinnedMesh && (o as THREE.SkinnedMesh).computeBoundingSphere());
  const head = person.getObjectByName("mixamorigHead")!;
  const at = head.getWorldPosition(V(0, 0, 0));
  const side = V(1, 0, 0).transformDirection(person.matrixWorld);
  const ahead = V(0, 0, 1).transformDirection(person.matrixWorld);
  const drop = new THREE.MeshPhysicalMaterial({ name: "Sweat", color: "#ffffff", roughness: 0.15, transmission: 1, thickness: 0.002, ior: 1.33, envMapIntensity: 3 });
  const beads: THREE.Mesh[] = [];
  const faces: [THREE.MeshPhysicalMaterial, number, number][] = [];
  person.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.MeshPhysicalMaterial | undefined;
    if (m && m.name.endsWith("_head") && !faces.some(([f]) => f === m)) faces.push([m, m.roughness, m.specularIntensity]);
  });
  const bead = new THREE.SphereGeometry(1, 12, 8);
  const skin = (o: THREE.Object3D) => {
    const m = (o as THREE.Mesh).material as THREE.Material | undefined;
    return Boolean(m) && !m!.transparent && !(m!.alphaTest > 0);
  };
  const ray = new THREE.Raycaster();
  const Z = V(0, 0, 1);
  for (const [x, up, r] of [[0.045, 0.13, 2.4], [0.02, 0.14, 2], [0.06, 0.115, 2.6], [-0.01, 0.125, 1.8], [0.07, 0.09, 2.2], [-0.068, 0.085, 2.3], [0.03, 0.105, 1.6], [-0.035, 0.135, 2]] as const) {
    const from = at.clone().addScaledVector(side, x).add(V(0, up, 0)).addScaledVector(ahead, 0.3);
    ray.set(from, ahead.clone().negate());
    const hit = ray.intersectObject(person, true).find((h) => skin(h.object));
    if (!hit?.face) continue;
    const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
    const mesh = new THREE.Mesh(bead, drop);
    mesh.position.copy(hit.point);
    mesh.userData.part = "sweat-beads";
    mesh.quaternion.setFromUnitVectors(Z, normal);
    mesh.scale.set(r * 0.0013, r * 0.0017, r * 0.0007);
    head.attach(mesh);
    beads.push(mesh);
  }
  const full = beads.map((m) => m.scale.clone());
  return (wet: number) => {
    beads.forEach((m, i) => {
      m.visible = wet > 0;
      m.scale.copy(full[i]!).multiplyScalar(Math.min(1, wet * 1.5));
    });
    for (const [m, rough, spec] of faces) {
      m.roughness = THREE.MathUtils.lerp(rough, 0.58, wet);
      m.specularIntensity = THREE.MathUtils.lerp(spec, 0.4, wet);
    }
  };
}

export async function buildActors(cast: Cast, desks: Desks) {
  const group = new THREE.Group();
  group.name = "Cast";
  const warnings: string[] = [];
  const motions = Object.fromEntries(
    await Promise.all(Object.entries(CLIP).map(async ([k, url]) => [k, await motionLibrary(url)] as const)),
  ) as Record<keyof typeof CLIP, Awaited<ReturnType<typeof motionLibrary>>>;
  const ACTS: Record<keyof typeof CLIP | "panicRise", ActSpec> = {
    desk: { motion: motions.desk },
    type: { motion: motions.type },
    walk: { motion: motions.walk },
    stand: { motion: motions.stand },
    breathe: { motion: motions.breathe },
    kick: { motion: motions.kick, once: true },
    charge: { motion: motions.charge },
    recline: { motion: motions.recline },
    rise: { motion: motions.rise, once: true, ...RISE },
    sadWalk: { motion: motions.sadWalk, rate: 1.45 },
    sad: { motion: motions.sad },
    turnRight: { motion: motions.turnRight, once: true, rate: 2 },
    sit: { motion: motions.sit, once: true, rate: 2.75 },
    panicRise: { motion: motions.rise, once: true, ...PANIC_RISE },
  };
  const cutClip = (person: Performer, name: "kick" | "charge", from: number, rate: number): ActSpec => {
    const lib = motions[name];
    const full = motionFor(person, lib.clips[0]!, lib.source, lib.rig);
    const cut = from ? THREE.AnimationUtils.subclip(full, name, Math.round(from * 30), Math.round(full.duration * 30), 30) : full.clone();
    cut.tracks = cut.tracks.filter((k) => !k.name.endsWith(".position") || k.name.startsWith("mixamorigHips."));
    for (const track of cut.tracks) track.scale(1 / rate);
    cut.resetDuration();
    return { motion: cut, once: name === "kick" };
  };
  const { owen, prisoner, boss, agentA, agentB, clara, derek, yuna, leo } = cast;
  const everyone: Performer[] = [];

  const acting = (person: Performer, cues: Cue[], seed = 0) => {
    const used = Object.fromEntries([...new Set(cues.map((c) => c.act))].map((a) => [
      a,
      a === "kick" ? cutClip(person, a, BOOT.from, BOOT.rate) : a === "charge" ? cutClip(person, a, 0, CHARGE.rate) : a === "dash" ? cutClip(person, "charge", 0, DASH.rate) : ACTS[a as keyof typeof ACTS],
    ]));
    const p = perform(person, used, cues, { seed, natural: false });
    warnings.push(...p.warnings.map((w) => `${person.name}: ${w}`));
    return p;
  };
  const parts: Part[] = [];
  const part = (shots: number[], master: Performer, cues: Cue[], act: (t: number, b: Puppet, me: Performer) => Face, seed = 0, shadows = true) => {
    const person = clone(master) as Performer;
    everyone.push(person);
    group.add(person);
    const b = puppet(person);
    const p = acting(person, cues, seed);
    parts.push({
      shots,
      person,
      shadows: shadows ? footShadows(person, group) : undefined,
      play: (t) => {
        p.at(t);
        b.begin();
        setFace(person, composeFace(act(t, b, person)));
      },
    });
    return person;
  };
  const hanging = (b: Puppet, hips: THREE.Vector3, side: 1 | -1) => ({
    at: hips.clone().addScaledVector(b.left, side * 0.27).addScaledVector(b.ahead, 0.08),
    along: DOWN.clone().addScaledVector(b.ahead, 0.15),
    palm: b.left.clone().multiplyScalar(-side),
    pole: b.at(side * 0.45, 1.05, -0.3),
  });
  const handsUp = (b: Puppet, t: number, up: number, { toLens = 0, high = 1.2, wide = 0.32, lowered = 0, hips }: { toLens?: number; high?: number; wide?: number; lowered?: number; hips?: THREE.Vector3 } = {}) => {
    const shiver = up * Math.sin(t * 43) * 0.006 * (1 - lowered);
    for (const [hand, side] of [[b.hands.Left, 1], [b.hands.Right, -1]] as const) {
      const at = b.at(side * (wide - 0.08 * toLens), high + shiver + 0.015 * Math.sin(t * 3 + side), 0.3);
      const along = V(0, 1, 0).addScaledVector(b.left, side * 0.12).addScaledVector(b.ahead, 0.08);
      const palm = b.ahead.clone();
      const pole = b.at(side * 0.36, high - 0.9, 0.05);
      if (lowered > 0 && hips) {
        const down = hanging(b, hips, side);
        at.lerp(down.at, lowered);
        along.lerp(down.along, lowered);
        palm.lerp(down.palm, lowered);
        pole.lerp(down.pole, lowered);
      }
      hand.to(at, along, palm, up, pole);
      hand.curl([0.3, 0.1, 0.1, 0.12, 0.14].map((c) => THREE.MathUtils.lerp(c, 0.35, lowered)), up);
    }
  };
  const heldAtSides = (b: Puppet, hips: THREE.Vector3, weight: number) => {
    if (weight <= 0) return;
    for (const [hand, side] of [[b.hands.Left, 1], [b.hands.Right, -1]] as const) {
      const { at, along, palm, pole } = hanging(b, hips, side);
      hand.to(at, along, palm, weight, pole);
      hand.curl([0.3, 0.35, 0.4, 0.45, 0.5], weight);
    }
  };
  const holdArm = (b: Puppet, me: Performer, side: "Left" | "Right", of: THREE.Object3D, theirSide: "Left" | "Right", weight: number) => {
    if (weight <= 0) return;
    const arm = world(of, `${theirSide}Arm`).lerp(world(of, `${theirSide}ForeArm`), 0.35);
    const out = arm.clone().sub(world(of, "Spine1")).setY(0).normalize();
    const front = V(Math.sin(of.rotation.y), 0, Math.cos(of.rotation.y));
    const fingers = front.clone().addScaledVector(out, -0.35).addScaledVector(DOWN, 0.15).normalize();
    const s = side === "Left" ? 1 : -1;
    const hand = b.hands[side];
    hand.to(arm.addScaledVector(out, 0.06).addScaledVector(fingers, -0.07), fingers, out.clone().negate(), weight, b.at(s * 0.3, 0.85, -0.25));
    hand.curl([0.6, 0.8, 0.85, 0.88, 0.9], weight);
  };

  const owenSeat: Cue["at"] = [OWEN_SEAT[0], SEAT_DROP, OWEN_SEAT[1]];

  const startled = part([SHOT.hook], owen, [{ t: -HOOK - 1, at: owenSeat, act: "desk", yaw: Math.PI }], (t, b) => {
    const u = t - JOLT;
    const leap = u > 0 && u < 0.36 ? 0.15 * Math.sin((Math.PI * u) / 0.36) : u >= 0.36 ? 0.025 * Math.exp(-(u - 0.36) * 6) * Math.sin((u - 0.36) * 22) : 0;
    const gripped = between(t, GRAB, GRAB + 0.14);
    startled.position.y += leap - 0.015 * gripped;
    startled.position.z -= 0.05 * between(u, 0, 0.2);
    startled.updateMatrixWorld(true);
    const up = between(u, 0, 0.16);
    const turned = between(t, TURN_TO_DOOR, TURN_TO_DOOR + 0.25);
    const looking = Math.max(turned, between(u, 0.02, 0.24));
    const toLens = between(t, KICK + 1.65, KICK + 2.05);
    const shiver = up * Math.sin(t * 43) * 0.006;
    b.spine(0.12 - 0.3 * up + 0.12 * between(u, 0.3, 0.8), Math.max(0.42 * up, 0.3 * turned) * (1 - toLens), 0.05 * up * (1 - toLens));
    const aim = b.aim(V(0, 0.9, -2.06));
    const darting = held([[-HOOK - 1, 1.12], [KICK + 0.7, -1.0], [KICK + 1.05, 0.9], [KICK + 1.4, -1.0]], t, 0.25);
    const yaw = THREE.MathUtils.lerp(THREE.MathUtils.lerp(aim.yaw * 0.85, darting, looking), 0.05, toLens);
    b.headTo(yaw, THREE.MathUtils.lerp(aim.pitch * 0.8, -0.04, looking), -0.08 * up * (1 - toLens));
    const tap = (k: number) => Math.max(0, Math.sin(t * 20 + k)) * 0.007 * (1 - turned);
    const overshoot = 0.13 * Math.sin(Math.PI * clamp01(u / 0.4));
    for (const [hand, side] of [[b.hands.Left, 1], [b.hands.Right, -1]] as const) {
      hand.to(V(side * -0.12, DESK_TOP + 0.074 + tap(side * 2), -1.755), V(side * 0.22, -0.25, -1), DOWN, 1 - up);
      const raised = b.at(side * (0.32 - 0.08 * toLens), 1.2 + overshoot + shiver + 0.015 * Math.sin(t * 3 + side), 0.3);
      hand.to(raised, V(0, 1, 0).addScaledVector(b.left, side * 0.12).addScaledVector(b.ahead, 0.08), b.ahead.clone(), up, b.at(side * 0.36, 0.3, 0.05));
      const key = (k: number) => 0.44 + tap(k) * 18;
      hand.curl([0.3, key(1), key(2.4), 0.5, 0.54].map((c) => THREE.MathUtils.lerp(c, 0.1, up)));
    }
    return composeFace(
      heldFace([[-HOOK - 1, FACES.reading], [TURN_TO_DOOR + 0.1, FACES.shocked], [KICK + 1.1, FACES.terror]], t, 0.1),
      b.eyes(THREE.MathUtils.lerp(0.4 * looking * Math.sign(yaw), 0.5 * during(t, -0.62, -0.28, 0.08), toLens), 0.1 * (1 - looking)),
    );
  });
  const raid = (master: Performer, seed: number, start: [number, number], go: number, path: [number, number][], kicks: boolean, side: 1 | -1) => {
    const run: Cue[] = [];
    let at = go;
    path.forEach((p, i) => {
      const from = i ? path[i - 1]! : start;
      at += Math.hypot(p[0] - from[0], p[1] - from[1]) / CHARGE.pace;
      run.push(i < path.length - 1 ? { t: at, at: p, act: "charge" } : { t: at, at: p, act: "breathe", yaw: Math.PI + side * 0.22, fade: 0.22 });
    });
    const first: Cue = kicks
      ? { t: KICK - (BOOT.meets - BOOT.from) / BOOT.rate, at: start, act: "kick", yaw: Math.PI }
      : { t: -HOOK - 1, at: start, act: "stand", yaw: Math.PI };
    const blink = lids(80 + seed);
    const arrive = at;
    return part([SHOT.hook], master, [first, { t: go, at: start, act: "charge" }, ...run], (t, b) => {
      const there = between(t, arrive - 0.12, arrive + 0.2);
      const shove = 0.04 * Math.sin(Math.PI * clamp01((t - arrive - 0.1) / 0.3));
      b.spine(0.4 * there + shove);
      b.headTo(0, 0.22 * there, 0, there);
      const hold = b.hands[side > 0 ? "Left" : "Right"];
      const shoulder = world(startled, side > 0 ? "RightArm" : "LeftArm");
      hold.to(shoulder.add(V(side * -0.045, 0.07, 0.035)), V(side * 0.12, -0.28, -1), DOWN, there, b.at((side > 0 ? 1 : -1) * 0.5, 1.15, 0.1));
      hold.curl([0.45, 0.6, 0.62, 0.64, 0.66], there);
      return composeFace(FACES.shouting, chatterVisemes(t, { active: during(t, arrive - 0.5, -0.9, 0.1), jawScale: 0.6, rate: 6 }), blink(t));
    }, seed);
  };
  raid(agentA, 2, [-1.78, 0.62], KICK + 0.3, [[-1.72, -0.22], [-1.05, -0.46], [0.12, -0.4], [0.4, -0.73]], true, 1);
  raid(agentB, 5, [-1.55, 1.5], KICK + 0.42, [[-1.72, 0.25], [-1.6, -0.3], [-0.66, -0.4], [-0.44, -0.73]], false, -1);

  const { drive, drivePlug } = driveOnDesk();
  const plug = createUsbPlug();
  plug.quaternion.setFromUnitVectors(V(0, 0, 1), V(1, 0, 0));
  const cord = liveCable("Drive cable");
  const kit = new THREE.Group();
  kit.name = "Drive, plug and cable";
  kit.add(drive, drivePlug, plug, cord.mesh);
  group.add(kit);
  tag(plug, "usb-plug");
  tag(cord.mesh, "drive-cable");
  const port = V(0, 0, 0);
  const findPort = () => {
    desks.laptop.lid.visible = false;
    const box = new THREE.Box3().setFromObject(desks.laptop.group);
    desks.laptop.lid.visible = true;
    port.set(box.max.x, box.min.y + 0.0062, box.max.z - 0.075);
  };
  const plugAt = (t: number) => {
    if (port.lengthSq() === 0) findPort();
    const out = 0.07 * (1 - between(t, PLUG.reach + 0.12, PLUG.in));
    plug.position.copy(port).add(V(out + 0.0015, 0.004 * (out / 0.07), 0.01 * (out / 0.07)));
  };
  const pull = { on: false, lead: CURTAIN.open, swing: 0 };
  const edge = V(0, 0, 0);
  const lookDown = lids(11, [[MAIL_BEATS.shock - 0.2, MAIL_BEATS.lookUp], [PLUG.reach, PLUG.in + 0.2]]);
  const SHOVE = 0.3;
  const backSeat: Cue["at"] = [OWEN_SEAT[0], SEAT_DROP, OWEN_SEAT[1] + SHOVE];
  const chairHome = desks.chair.position.clone();
  const UP_AT: [number, number] = [0.02, OWEN_SEAT[1] - 0.34];
  const SIT_FROM: [number, number] = [OWEN_SEAT[0], OWEN_SEAT[1] + SHOVE - 0.49];
  const dash = (from: number, to: number, path: [number, number][]): Cue[] => {
    const legs = path.slice(1).map((p, i) => Math.hypot(p[0] - path[i]![0], p[1] - path[i]![1]));
    const total = legs.reduce((a, b) => a + b, 0);
    let at = from;
    return legs.map((d, i) => ({ t: (at += ((to - from) * d) / total), at: path[i + 1]!, act: "dash" }));
  };
  const toGlass = dash(PANIC.run, PANIC.grab, [UP_AT, [0.75, -0.85], [PULL.x0, PULL.z]]);
  const along = dash(PANIC.grab, PANIC.release, [[PULL.x0, PULL.z], [PULL.x1, PULL.z]]);
  const toDesk = dash(PANIC.back, PANIC.sit, [[PULL.x1, PULL.z], [-0.55, -1.05], SIT_FROM]);
  toDesk.at(-1)!.act = "sit";
  toDesk.at(-1)!.yaw = Math.PI;
  toDesk.at(-1)!.fade = 0.2;
  const { shock, lookUp, scared, rejected } = MAIL_BEATS;
  const atDesk = part(
    [SHOT.email],
    owen,
    [
      { t: -1, at: owenSeat, act: "desk", yaw: Math.PI },
      { t: PANIC.rise, at: owenSeat, act: "panicRise", yaw: Math.PI, fade: 0.12 },
      { t: PANIC.run, at: UP_AT, act: "dash", fade: 0.15 },
      ...toGlass,
      ...along.slice(0, -1),
      { t: PANIC.release, at: [PULL.x1, PULL.z], act: "breathe", yaw: -Math.PI / 2, fade: 0.15 },
      { t: PANIC.back, at: [PULL.x1, PULL.z], act: "dash", fade: 0.12 },
      ...toDesk,
      { t: PANIC.seated, at: backSeat, act: "desk", yaw: Math.PI, fade: 0.25 },
    ],
    (t, b, me) => {
      const shoved = between(t, PANIC.shove[0], PANIC.shove[1]);
      const rolled = between(t, PANIC.rollIn[0], PANIC.rollIn[1]);
      const standing = t >= PANIC.rise && t < PANIC.seated;
      const slide = t < PANIC.run ? SHOVE * shoved : t < PANIC.seated ? SHOVE * (1 - between(t, PANIC.run, toGlass[0]!.t)) : -SHOVE * rolled;
      me.position.z += slide;
      me.updateMatrixWorld(true);
      desks.chair.position.set(chairHome.x, chairHome.y, chairHome.z + (t < PANIC.seated ? SHOVE * shoved : SHOVE * (1 - rolled)));
      const L = b.hands.Left;
      const R = b.hands.Right;
      const atKeys = (1 - between(t, PANIC.shove[0] - 0.05, PANIC.shove[0] + 0.12)) + between(t, PANIC.rollIn[1] - 0.05, PANIC.rollIn[1] + 0.3);

      if (t < PANIC.rise) {
        const look = heldV(
          [
            [-1, [0, 0.82, -2.0]],
            [0.9, [0, 0.9, -2.06]],
            [lookUp, [-0.15, 1.0, -2.6]],
            [scared, [0, 1.12, -3.2]],
            [rejected[0], [0.35, 1.5, -3.4]],
            [PANIC.shove[0], [0.9, 1.4, 0.5]],
          ],
          t,
          0.4,
        );
        b.spine(held([[-1, 0.1], [shock - 0.1, 0.12], [lookUp - 0.3, 0.2], [scared, 0.3], [rejected[0], 0.18], [PANIC.shove[0], 0.05]], t, 0.3), held([[-1, -0.1], [0.9, 0]], t, 0.5), 0);
        const aim = b.aim(V(look[0]!, look[1]!, look[2]!));
        b.headTo(aim.yaw * 0.85, aim.pitch * 0.8, held([[-1, 0], [rejected[0], 0.07], [PANIC.shove[0], 0]], t, 0.4));
        const click = during(t, 2.0, 2.16, 0.06);
        L.to(V(-0.115, DESK_TOP + 0.075, -1.755), V(0.2, -0.24, -1), DOWN, atKeys);
        L.curl([0.05, 0.24, 0.26, 0.3, 0.36], atKeys);
        const flat = 1 - between(t, 0.7, 1.25);
        R.to(V(0.08, DESK_TOP + 0.072 - click * 0.006, -1.745), V(-0.22, -0.26, -1), DOWN, atKeys);
        R.curl([0.05, 0.14 + click * 0.1, 0.24, 0.34, 0.4], atKeys);
        if (flat > 0) {
          R.to(V(0.36, DESK_TOP + 0.06, -1.72), V(-0.15, -0.3, -1), DOWN, flat, V(0.75, 0.95, -1.15));
          R.curl([0.15, 0.3, 0.3, 0.32, 0.36], flat);
        }
      }

      pull.on = false;
      if (standing) {
        const reach = between(t, PANIC.grab - 0.25, PANIC.grab) * (1 - between(t, PANIC.release + 0.02, PANIC.release + 0.2));
        const dragging = t >= PANIC.grab && t < PANIC.release + 0.1;
        const yank = between(t, PANIC.release - 0.18, PANIC.release);
        const body = b.at(0, 0, 0);
        const lead = dragging ? Math.min(CURTAIN.open, THREE.MathUtils.lerp(body.x + 0.16, CURTAIN.closed, yank)) : t >= PANIC.release ? CURTAIN.closed : CURTAIN.open;
        edge.set(lead + 0.06, 1.32, CURTAIN.z - 0.05);
        L.to(edge, b.ahead.clone().negate().addScaledVector(UP, -0.1), b.left, reach, b.at(0.55, 0.95, -0.15));
        L.curl([0.7, 0.9, 0.95, 0.95, 0.95], reach);
        const speed = between(t, PANIC.grab, PANIC.grab + 0.25) * (1 - between(t, PANIC.release - 0.2, PANIC.release));
        if (t >= PANIC.grab - 0.3 && t < PANIC.release + 0.2) Object.assign(pull, { on: true, lead: reach > 0 ? lead : t >= PANIC.release ? CURTAIN.closed : CURTAIN.open, swing: 0.2 * speed });
        const glance = during(t, PANIC.grab + 0.3, PANIC.grab + 0.65, 0.12) + during(t, PANIC.release - 0.55, PANIC.release - 0.25, 0.1);
        b.spine(0.08, 0, 0);
        b.headTo(0.7 * glance + 0.2 * reach, 0.05, 0, 0.9);
      }

      const onThighs = between(t, PANIC.sit + 0.1, PANIC.sit + 0.4) * (1 - between(t, PANIC.rollIn[0] - 0.12, PANIC.rollIn[0] + 0.05));
      const pullIn = during(t, PANIC.rollIn[0] - 0.12, PANIC.rollIn[1] + 0.1, 0.12);
      for (const [hand, side, S] of [[L, 1, "Left"], [R, -1, "Right"]] as const) {
        if (onThighs > 0) {
          const thigh = world(me, `${S}UpLeg`).lerp(world(me, `${S}Leg`), 0.65).addScaledVector(UP, 0.07);
          hand.to(thigh, b.ahead.clone().addScaledVector(UP, -0.3), DOWN, onThighs, b.at(side * 0.5, 0.9, -0.2));
          hand.curl([0.2, 0.25, 0.3, 0.32, 0.35], onThighs);
        }
        if (pullIn > 0) {
          hand.to(b.at(side * 0.26, DESK_TOP + 0.03, 0).setZ(OWEN_DESK.z1 - 0.05), b.ahead.clone().addScaledVector(UP, -0.35), DOWN, pullIn, b.at(side * 0.5, 0.85, 0));
          hand.curl([0.4, 0.55, 0.6, 0.62, 0.65], pullIn);
        }
      }

      if (t >= PANIC.seated) {
        plugAt(t);
        const left = during(t, GLANCES.left[0], GLANCES.left[1], 0.35);
        const right = during(t, GLANCES.right[0], GLANCES.right[1], 0.35);
        const behind = during(t, GLANCES.behind[0], GLANCES.behind[1], 0.35);
        b.spine(0.28 - 0.08 * behind, -0.35 * behind, 0);
        const aim = b.aim(t < PLUG.in + 0.1 ? port : V(0, 0.9, -2.06));
        const away = Math.min(1, left + right + behind);
        b.headTo(THREE.MathUtils.lerp(aim.yaw * 0.85, 0.8 * left - 0.8 * right - 1.05 * behind, away), aim.pitch * 0.8 * (1 - away) + 0.05 * away, 0);
        const holding = between(t, PLUG.reach - 0.2, PLUG.reach) * (1 - between(t, PLUG.in + 0.15, PLUG.in + 0.5));
        R.to(V(0.09, DESK_TOP + 0.072, -1.745), V(-0.22, -0.26, -1), DOWN, atKeys);
        R.curl([0.05, 0.2, 0.26, 0.34, 0.4], atKeys);
        if (holding > 0) {
          R.to(plug.position.clone().add(V(PLUG_BACK + 0.028, 0.012 + 0.07 * (1 - holding), 0.022)), V(-1, -0.15, -0.25), V(0.15, -0.35, -1), holding, b.at(-0.7, 0.95, -0.05));
          R.curl([0.45, 0.4, 0.75, 0.85, 0.9], holding);
          const grip = between(t, PLUG.reach, PLUG.reach + 0.05) * (1 - between(t, PLUG.in - 0.12, PLUG.in));
          if (grip > 0) {
            const pinch = world(me, "RightHandThumb3").lerp(world(me, "RightHandIndex2"), 0.5).add(V(-PLUG_BACK * 0.5, 0, 0));
            pinch.y = Math.max(pinch.y, port.y + 0.004);
            plug.position.lerp(pinch, grip);
          }
        }
        L.to(V(-0.115, DESK_TOP + 0.075, -1.755), V(0.2, -0.24, -1), DOWN, atKeys);
        L.curl([0.05, 0.24, 0.26, 0.3, 0.36], atKeys);
        return composeFace(
          heldFace([[PANIC.seated, FACES.worried], [PLUG.reach, mix(FACES.worried, FACES.nervous, 0.5)], [GLANCES.left[0], mix(FACES.worried, FACES.terror, 0.3)]], t, 0.2),
          b.eyes(0.4 * left - 0.4 * right - 0.45 * behind, 0.15 * (1 - away)),
          lookDown(t),
        );
      }
      plugAt(t);

      const panting = standing ? chatterVisemes(t, { active: 1, jawScale: 0.35, rate: 4 }) : {};
      return composeFace(
        heldFace([[-1, FACES.reading], [2.4, FACES.wary], [shock, FACES.shocked], [scared, mix(FACES.worried, FACES.terror, 0.45)], [PANIC.shove[0], FACES.terror], [PANIC.grab, mix(FACES.terror, FACES.worried, 0.4)]], t, 0.25),
        panting,
        b.eyes(held([[-1, 0], [lookUp, -0.3], [scared, 0]], t, 0.18), held([[-1, 0.12], [lookUp - 0.3, -0.02], [scared, -0.05], [rejected[0], -0.22], [PANIC.shove[0], 0]], t, 0.25)),
        lookDown(t),
      );
    },
  );

  const hips = V(0, 0, 0);
  const pole = V(0, 0, 0);
  const aimAt = V(0, 0, 0);
  const chair = desks.chair;
  const mondayBlink = lids(31, [[DREAM.eyesShut - 0.4, DREAM.grab + 1.3]]);
  const { eyesShut, grab, feetDown, look, handsUp: up, rise, walk } = DREAM;
  const OUT: [number, number][] = [[-0.8, -0.45], [-1.62, -0.25], [-1.72, 0.35], [-1.55, 0.95], [-0.2, 1.15], [1.2, 1.15]];
  const walkCues = (start: number, from: [number, number], path: [number, number][], pace: number, act = "walk", rest = "breathe"): Cue[] => {
    let at = start;
    let prev = from;
    return path.map((p, i) => {
      at += Math.hypot(p[0] - prev[0], p[1] - prev[1]) / pace;
      prev = p;
      return i === path.length - 1 ? { t: at, at: p, act: rest, fade: 0.35 } : { t: at, at: p, act };
    });
  };
  const seatAt: [number, number, number] = [RECLINE.hips[0], SEAT_DROP, RECLINE.hips[1]];
  const RISEN: [number, number] = [-0.04, -1.31];
  const WALK_PACE = 1.3;
  const owenOut = walkCues(walk, RISEN, OUT, WALK_PACE);
  const CHAIR = { seated: [RECLINE.hips[0], RECLINE.hips[1] + 0.26], shoved: [0.38, -0.22] } as const;
  const flank: Performer[] = [];
  const dreamer = part(
    [SHOT.monday],
    owen,
    [
      { t: SCENE.monday - 1, at: seatAt, act: "recline", yaw: Math.PI },
      { t: rise, at: seatAt, act: "rise", yaw: Math.PI, fade: 0.3 },
      { t: walk, at: RISEN, act: "walk", fade: 0.35 },
      ...owenOut,
    ],
    (t, b, me) => {
      const feet = 1 - between(t, feetDown, feetDown + 0.3);
      if (feet > 0) {
        world(me, "Hips", hips);
        const base = V(RECLINE.heels[0], DESK_TOP + 0.085, RECLINE.heels[1]);
        pole.copy(hips).addScaledVector(b.ahead, 0.4).addScaledVector(UP, 0.6);
        mondayLegs.Left(base, pole, feet, aimAt.copy(base).addScaledVector(UP, 0.25).addScaledVector(b.ahead, 0.1));
        const top = base.clone().addScaledVector(b.left, -0.15).addScaledVector(b.ahead, 0.03).add(V(0, 0.085, 0));
        mondayLegs.Right(top, pole.clone().addScaledVector(b.left, 0.2), feet, aimAt.copy(top).addScaledVector(UP, 0.25).addScaledVector(b.ahead, 0.08));
      }
      const shove = between(t, rise + 0.15, rise + 0.7);
      chair.position.set(THREE.MathUtils.lerp(CHAIR.seated[0], CHAIR.shoved[0], shove), 0, THREE.MathUtils.lerp(CHAIR.seated[1], CHAIR.shoved[1], shove));
      chair.rotation.set(0.2 * (1 - between(t, rise, rise + 0.5)), Math.PI - 0.5 * shove, 0);
      const woke = between(t, grab, grab + 0.12);
      const shut = between(t, eyesShut - 0.3, eyesShut) * (1 - woke);
      const led = between(t, rise + 0.3, walk + 0.2);
      const flinch = 0.05 * Math.sin(Math.PI * clamp01((t - grab) / 0.3));
      b.spine(flinch - 0.12 * (1 - woke) + 0.14 * led, 0, 0);
      b.headTo(0.1 * (1 - woke), -0.32 * (1 - woke) + 0.05 * woke, 0.05 * (1 - woke), 0.8);
      const atLeft = during(t, look[0], look[1], 0.1);
      const atRight = during(t, look[1], look[2], 0.1);
      let glance = 0;
      if (atLeft + atRight > 0) {
        const l = b.aim(world(flank[0]!, "Head"));
        const r = b.aim(world(flank[1]!, "Head"));
        const yaw = THREE.MathUtils.clamp(l.yaw, -1.2, 1.2) * atLeft + THREE.MathUtils.clamp(r.yaw, -1.2, 1.2) * atRight;
        b.headTo(yaw, l.pitch * atLeft + r.pitch * atRight, 0, 0.85 * (atLeft + atRight));
        glance = 0.4 * Math.sign(yaw) * (atLeft + atRight);
      }
      b.headTo(0, 0.28, 0, 0.8 * between(t, walk, walk + 0.4));
      handsUp(b, t, between(t, up, up + 0.2), { toLens: 0.4, high: 1.42, lowered: between(t, rise - 0.4, rise - 0.15), hips: world(me, "Hips") });
      const dream = heldFace([[SCENE.monday - 1, mix(FACES.dreaming, FACES.smug, 0.3)], [eyesShut, FACES.dreaming], [grab, FACES.terror], [up + 0.3, FACES.shocked], [walk, FACES.grief]], t, 0.15);
      return composeFace(
        dream,
        b.eyes(glance + 0.15 * woke * (1 - Math.abs(glance)), 0.05 * woke),
        { eyeBlinkLeft: shut, eyeBlinkRight: shut },
        woke > 0.5 ? mondayBlink(t) : {},
      );
    },
  );
  const mondayLegs = { Left: legReach(dreamer, "Left"), Right: legReach(dreamer, "Right") };

  const agentBlink = [lids(5), lids(6)];
  const FLANK: [number, number][] = [[-0.5, -1.22], [0.4, -0.93]];
  const alongside = (from: [number, number], start: number, offsets: [side: number, back: number][]): Cue[] => {
    const line = [RISEN, ...OUT];
    let prev: { t: number; at: [number, number] } = { t: start, at: from };
    return owenOut.map((cue, k) => {
      const [p, before, next] = [line[k + 1]!, line[k]!, line[k + 2] ?? line[k + 1]!];
      const dir = V(p[0] - before[0], 0, p[1] - before[1]).normalize().add(V(next[0] - p[0], 0, next[1] - p[1]).normalize()).normalize();
      const [side, back] = offsets[Math.min(k, offsets.length - 1)]!;
      const at: [number, number] = [p[0] + side * dir.z - back * dir.x, p[1] - side * dir.x - back * dir.z];
      const length = Math.hypot(at[0] - prev.at[0], at[1] - prev.at[1]);
      const t = THREE.MathUtils.clamp(cue.t, prev.t + length / (WALK_PACE * 1.25), prev.t + length / (WALK_PACE / 1.25));
      prev = { t, at };
      return { ...cue, t, at };
    });
  };
  for (const [master, seed, i] of [[agentA, 2, 0], [agentB, 5, 1]] as const) {
    const stand = FLANK[i]!;
    const yaw = Math.atan2(RECLINE.hips[0] - stand[0], RECLINE.hips[1] + 0.15 - stand[1]);
    const press = i ? "Left" : "Right";
    const hold = i ? "Right" : "Left";
    const go = walk;
    const [letGo, retake] = i ? [walk + 0.1, walk + 0.12] : [walk + 0.15, walk + 0.2];
    flank[i] = part(
      [SHOT.monday],
      master,
      [
        { t: SCENE.monday - 1, at: stand, act: "breathe", yaw, hide: true },
        { t: DOOR_BROKEN, at: stand, act: "breathe", yaw },
        { t: go, at: stand, act: "walk", fade: 0.3 },
        ...alongside(stand, go, i ? [[0.34, 0.1], [0.32, 0.1], [0.12, 0.5]] : [[-0.34, 0.1], [-0.32, 0.1], [-0.3, 0.1]]),
      ],
      (t, b, me) => {
        b.spine(0.22 * during(t, rise - 0.45, rise, 0.2, 0.15) - 0.07 * during(t, rise, rise + 0.6, 0.15));
        const watch = b.aim(world(dreamer, "Head"));
        const leading = between(t, walk, walk + 0.5);
        b.headTo(watch.yaw * 0.8 * (1 - leading), (watch.pitch * 0.8 + 0.05) * (1 - leading) + 0.1 * leading, 0, 0.8);
        const on = between(t, grab - 0.25, grab) * (1 - between(t, up - 0.05, up + 0.15));
        const shoulder = world(dreamer, i ? "RightShoulder" : "LeftShoulder").add(V(0, 0.04, 0.06));
        b.hands[press].to(shoulder, V(0, -0.35, 0).addScaledVector(b.ahead, 1), DOWN, on, b.at(i ? 0.5 : -0.5, 1.15, 0.1));
        b.hands[press].curl([0.45, 0.6, 0.62, 0.64, 0.66], on);
        holdArm(b, me, hold, dreamer, i ? "Right" : "Left", between(t, rise - 0.3, rise - 0.1) * (1 - between(t, letGo - 0.25, letGo)));
        holdArm(b, me, hold, dreamer, i ? "Left" : "Right", between(t, retake, retake + 0.25));
        return composeFace(FACES.stern, agentBlink[i]!(t));
      },
      seed,
    );
  }

  const nearHead = (b: Puppet, up: number, ahead: number, left = 0) => b.head.getWorldPosition(V(0, 0, 0)).addScaledVector(UP, up).addScaledVector(b.ahead, ahead).addScaledVector(b.left, left);
  const react: ((t: number, b: Puppet, r: number, shown: number) => Face)[] = [
    (t, b, r) => {
      const sob = r * Math.sin(t * 13);
      b.spine(0.2 * r + 0.035 * sob, 0, 0);
      b.headTo(0, 0.3 * r + 0.04 * sob, 0, r);
      for (const [hand, s] of [[b.hands.Left, 1], [b.hands.Right, -1]] as const) {
        const fingers = UP.clone().addScaledVector(b.left, -s * 0.25).addScaledVector(b.ahead, -0.12);
        hand.to(nearHead(b, -0.08, 0.175, s * 0.04), fingers, b.ahead.clone().negate(), r, b.at(s * 0.22, 0.7, 0.3));
        hand.curl([0.15, 0.2, 0.22, 0.25, 0.28], r);
      }
      return { browInnerUp: 1, browDownLeft: 0.3, browDownRight: 0.3, mouthFrownLeft: 0.8, mouthFrownRight: 0.8, mouthStretchLeft: 0.45, mouthStretchRight: 0.45, mouthLowerDownLeft: 0.35, mouthLowerDownRight: 0.35, jawOpen: 0.3 + 0.12 * sob, cheekSquintLeft: 0.3, cheekSquintRight: 0.3, eyeSquintLeft: 0.6, eyeSquintRight: 0.6 };
    },
    (t, b, r, shown) => {
      const up = between(t, shown - 0.3, shown - 0.02) * (1 - between(t, shown + 0.06, shown + 0.12));
      const jolt = during(t, shown + 0.1, shown + 0.45, 0.03, 0.3);
      b.spine(0.12 * jolt - 0.08 * up, 0, 0);
      b.headTo(0, -0.12 * r + 0.08 * jolt, 0, r);
      for (const [hand, s] of [[b.hands.Left, 1], [b.hands.Right, -1]] as const) {
        const desk = V(b.at(s * 0.2, 0, 0).x, b.at(0, 0, 0).y + 0.83, -1.72);
        const along = b.ahead.clone().addScaledVector(b.left, -s * 0.2).add(V(0, up - 0.3, 0));
        hand.to(desk.clone().lerp(b.at(s * 0.2, 1.3, 0.38), up), along, DOWN.clone().lerp(b.ahead.clone().negate(), up), r, b.at(s * 0.45, 0.9, 0.05));
        hand.curl([0.9, 1, 1, 1, 1], r);
      }
      return { ...FACES.rage, jawOpen: 0.55 + 0.35 * r, mouthStretchLeft: 0.6, mouthStretchRight: 0.6, mouthUpperUpLeft: 0.6, mouthUpperUpRight: 0.6, eyeWideLeft: 0.3 * jolt, eyeWideRight: 0.3 * jolt };
    },
    (t, b, r) => {
      const shake = r * Math.sin(t * 9);
      b.spine(0.1 * r, 0, 0);
      b.headTo(0.12 * shake, 0.1 * r, 0.04 * shake, r);
      for (const [hand, s] of [[b.hands.Left, 1], [b.hands.Right, -1]] as const) {
        const over = UP.clone().multiplyScalar(0.7).addScaledVector(b.ahead, -0.55).addScaledVector(b.left, -s * 0.35);
        hand.to(nearHead(b, 0.05, 0.06, s * 0.105), over, b.left.clone().multiplyScalar(-s), r, nearHead(b, -0.2, 0.5, s * 0.18));
        hand.curl([0.3, 0.55, 0.6, 0.65, 0.7], r);
      }
      const dart = Math.sign(Math.sin(t * 4.7 + 1));
      return { ...mix(FACES.worried, FACES.terror, 0.6), ...b.eyes(0.3 * dart * r, 0.05), jawOpen: 0.35 * r };
    },
    (t, b, r) => {
      const fit = r * Math.sin(t * 17);
      b.spine(-0.34 * r + 0.04 * fit, 0, 0.03 * r * Math.sin(t * 5));
      b.headTo(0.08 * Math.sin(t * 4), -0.26 * r + 0.07 * fit, 0.08 * Math.sin(t * 3), r);
      for (const [hand, s] of [[b.hands.Left, 1], [b.hands.Right, -1]] as const) {
        hand.to(nearHead(b, 0.1, 0.0, s * 0.095), V(-s * 0.2, 1, -0.1), b.left.clone().multiplyScalar(-s), r, b.at(s * 0.45, 1.25, 0.05));
        hand.curl([0.45, 0.65, 0.7, 0.75, 0.75], r);
      }
      return { ...X.laugh, mouthSmileLeft: 1, mouthSmileRight: 1, jawOpen: 0.38 + 0.2 * Math.abs(fit), mouthUpperUpLeft: 0.5, mouthUpperUpRight: 0.5, mouthDimpleLeft: 0.6, mouthDimpleRight: 0.6, cheekSquintLeft: 1, cheekSquintRight: 1, eyeSquintLeft: 0.75, eyeSquintRight: 0.75, noseSneerLeft: 0.3, noseSneerRight: 0.3 };
    },
  ];
  let wet: ((amount: number) => void) | undefined;
  for (const [i, person] of [clara, derek, yuna, leo, owen].entries()) {
    const shown = SCENE.staff + i * 0.5;
    const blink = lids(70 + i, i < 4 ? [[shown - 0.3, shown + 0.6]] : []);
    const y = floorY(i);
    const X0 = TOWER_X;
    const short = i === 0 || i === 2;
    const me = part([SHOT.floors, SHOT.clara, SHOT.clara + 1, SHOT.clara + 2, SHOT.leo], person, [{ t: SCENE.floors - 1.5, at: [X0 + OWEN_SEAT[0], y + SEAT_DROP + (short ? 0.03 : 0), OWEN_SEAT[1] - (short ? 0.06 : 0)], act: "type", yaw: Math.PI }], (t, b) => {
      const r = i < 4 ? between(t, shown - 0.3, shown - 0.02) : 0;
      if (i === 2) wet?.(r);
      b.spine(0.2);
      const aim = b.aim(V(X0, y + 0.9, -2.05));
      b.headTo(aim.yaw + [0.1, -0.05, 0.08, -0.09, 0][i]!, aim.pitch);
      const tap = (k: number) => Math.max(0, Math.sin(t * 18 + k + i)) * 0.006;
      b.hands.Left.to(V(X0 - 0.12, y + 0.814 + tap(0), -1.795), V(0.22, -0.25, -1), DOWN);
      b.hands.Left.curl([0.3, 0.42 + tap(1) * 18, 0.46 + tap(2) * 18, 0.5, 0.55]);
      b.hands.Right.to(V(X0 + 0.13, y + 0.814 + tap(3), -1.79), V(-0.22, -0.25, -1), DOWN);
      b.hands.Right.curl([0.3, 0.4 + tap(4) * 18, 0.46 + tap(5) * 18, 0.5, 0.55]);
      if (r <= 0) return composeFace(FACES.working, b.eyes(0, 0.36), blink(t));
      const face = react[i]!(t, b, r, shown);
      return composeFace(mix(FACES.working, face, r), r < 1 ? b.eyes(0, 0.36 * (1 - r)) : {}, blink(t));
    }, i + 1, false);
    if (i === 2) wet = sweat(me);
  }

  const bossBlink = lids(47, [[SLAM - 0.4, LEAD.quiet]]);
  const STANDS = { owen: [6.8, -0.75] as [number, number], b: [6.4, -0.08] as [number, number] };
  const TURNED: [number, number] = [6.69, -0.53];
  const DOORSTEP: [number, number] = [4.85, 0.95];
  const leadDir = V(DOORSTEP[0] - TURNED[0], 0, DOORSTEP[1] - TURNED[1]).normalize();
  const STOP: [number, number] = [DOORSTEP[0] - 1.0 * leadDir.x, DOORSTEP[1] - 1.0 * leadDir.z];
  const LEAD_PACE = 1.05;
  const toDoor = walkCues(LEAD.walk, TURNED, [STOP], LEAD_PACE, "walk", "stand");
  const stopped = toDoor.at(-1)!.t;
  const caughtBlink = lids(9);
  const caught = part(
    [SHOT.boss],
    owen,
    [
      { t: SCENE.boss - 1, at: STANDS.owen, act: "stand", yaw: Math.PI / 2 },
      { t: LEAD.turn, at: STANDS.owen, act: "turnRight", fade: 0.2 },
      { t: LEAD.walk, at: TURNED, act: "walk", fade: 0.3 },
      ...toDoor,
    ],
    (t, b, me) => {
      const flinch = during(t, SLAM, SLAM + 0.45, 0.06, 0.35);
      const led = between(t, LEAD.turn, LEAD.turn + 0.4);
      const settled = between(t, stopped - 0.5, stopped);
      b.spine(0.12 + 0.05 * flinch + 0.08 * led, 0, 0);
      const facing = 0.5 + 0.06 * between(t, POINT, POINT + 0.5) - 0.12 * flinch;
      b.headTo(-0.1 * (1 - led), facing * (1 - led) + led * THREE.MathUtils.lerp(0.36, 0.14, settled), 0.04 * (1 - led));
      heldAtSides(b, world(me, "Hips"), between(t, LEAD.grab, LEAD.grab + 0.3));
      return composeFace(
        heldFace([[SCENE.boss - 1, FACES.caught], [SLAM, mix(FACES.caught, FACES.shocked, 0.35)], [SLAM + 0.5, FACES.caught], [LEAD.turn, FACES.grief]], t, 0.2),
        b.eyes(0, 0.3 * (1 - settled) + 0.12 * settled),
        caughtBlink(t),
      );
    },
  );
  const bossSeat: Cue["at"] = [BOSS_SEAT[0], SEAT_DROP, BOSS_SEAT[1]];
  part([SHOT.boss], boss, [{ t: SCENE.boss - 1, at: bossSeat, act: "desk", yaw: -Math.PI / 2 }], (t, b, me) => {
    const lift = between(t, SLAM - 0.5, SLAM - 0.12) * (1 - between(t, SLAM - 0.09, SLAM));
    const rebound = during(t, SLAM + 0.02, SLAM + 0.22, 0.05, 0.12);
    const point = between(t, POINT - 0.15, POINT + 0.12) * (1 - between(t, LEAD.walk - 0.2, LEAD.walk + 0.3));
    const leanIn = held([[SCENE.boss - 1, 0.12], [SLAM - 0.1, 0.32], [POINT, 0.05], [LEAD.walk, 0.15]], t, 0.25);
    const jolt = during(t, SLAM - 0.03, SLAM + 0.35, 0.04, 0.25);
    b.spine(leanIn + 0.1 * jolt - 0.06 * lift, 0.05 * point, 0);
    const face = world(caught, "Head");
    const aim = b.aim(face);
    b.headTo(aim.yaw * 0.85, aim.pitch * 0.8 - 0.05, 0);
    const R = b.hands.Right;
    const L = b.hands.Left;
    const slamAt = V(SLAM_AT[0], DESK_TOP + 0.045, SLAM_AT[1]);
    const hit = slamAt.clone().add(V(0.14 * lift, 0.46 * lift + 0.03 * rebound, 0));
    R.to(hit, V(-1, -0.15 * (1 - lift), 0.05), V(0, -1, 0).lerp(V(0.2, -0.6, 0.2), lift), 1 - point, b.at(-0.55, 0.95, -0.05));
    R.curl([0.55, 0.7, 0.75, 0.8, 0.82].map((c) => c * (1 - point)));
    if (point > 0) {
      const shoulder = world(me, "RightArm");
      const elbow = world(me, "RightForeArm");
      const arm = shoulder.distanceTo(elbow) + elbow.distanceTo(world(me, "RightHand"));
      const tip = shoulder.clone().addScaledVector(face.clone().sub(shoulder).normalize(), 0.995 * arm);
      R.to(tip, face.clone().sub(tip).normalize(), V(0, -1, 0), point, b.at(-0.4, 0.8, 0.05));
      R.curl([0.5, 0, 1, 1, 1], point);
    }
    L.to(V(8.12, DESK_TOP + 0.06, BOSS_SEAT[1] + 0.25), V(-0.9, -0.2, -0.3), DOWN, 1, b.at(0.42, 0.86, 0.1));
    L.curl([0.3, 0.45, 0.5, 0.55, 0.6]);
    const talk = during(t, SLAM + 0.05, LEAD.quiet, 0.1);
    return composeFace(heldFace([[SCENE.boss - 1, FACES.stern], [SLAM - 0.3, FACES.rage], [LEAD.quiet, FACES.stern]], t, 0.25), b.eyes(0, 0.1), chatterVisemes(t, { active: talk, jawScale: 0.5, rate: 5.5 }), bossBlink(t));
  }, 3);
  const beside = (p: [number, number], side: 1 | -1): [number, number] => [p[0] + side * 0.38 * leadDir.z + 0.04 * leadDir.x, p[1] - side * 0.38 * leadDir.x + 0.04 * leadDir.z];
  const turnShift = [TURNED[0] - STANDS.owen[0], TURNED[1] - STANDS.owen[1]];
  for (const [master, stand, side, i] of [[agentA, null, -1, 0], [agentB, STANDS.b, 1, 1]] as const) {
    const blink = agentBlink[i]!;
    const start = beside(TURNED, side);
    const before: [number, number] = [start[0] - turnShift[0]!, start[1] - turnShift[1]!];
    const end = beside(STOP, side);
    const [early, late] = side > 0 ? (["Left", "Right"] as const) : (["Right", "Left"] as const);
    const stepIn: Cue[] = i ? [{ t: LEAD.grab - 0.3, at: stand, act: "walk", fade: 0.25 }, ...walkCues(LEAD.grab - 0.3, stand, [before], 1.3, "walk", "stand").map((c) => ({ ...c, yaw: Math.PI / 2 }))] : [];
    part(
      [SHOT.boss],
      master,
      [
        { t: SCENE.boss - 1, at: i ? stand : before, act: "stand", yaw: Math.PI / 2 + (i ? 0.25 : 0) },
        ...stepIn,
        { t: LEAD.turn, at: before, act: "turnRight", fade: 0.2 },
        { t: LEAD.walk, at: start, act: "walk", fade: 0.3 },
        ...walkCues(LEAD.walk, start, [end], Math.hypot(end[0] - start[0], end[1] - start[1]) / (stopped - LEAD.walk), "walk", "stand"),
      ],
      (t, b, me) => {
        const look = b.aim(world(caught, "Head"));
        const watch = 1 - between(t, LEAD.turn - 0.1, LEAD.turn + 0.2);
        b.headTo(look.yaw * 0.8 * watch, (look.pitch * 0.8 + 0.05) * watch + 0.1 * (1 - watch), 0, 0.8);
        holdArm(b, me, early, caught, late, between(t, LEAD.grab, LEAD.grab + 0.3) * (1 - between(t, LEAD.turn + 0.05, LEAD.turn + 0.25)));
        holdArm(b, me, late, caught, early, between(t, LEAD.turn + 0.2, LEAD.turn + 0.45));
        const free = between(t, LEAD.turn + 0.05, LEAD.turn + 0.35);
        if (free > 0) {
          const { at, along, palm, pole } = hanging(b, world(me, "Hips"), early === "Left" ? 1 : -1);
          b.hands[early].to(at, along, palm, free, pole);
          b.hands[early].curl([0.3, 0.35, 0.4, 0.45, 0.5], free);
        }
        return composeFace(FACES.stern, blink(t));
      },
      i ? 5 : 2,
    );
  }

  const cellBlink = lids(17);
  const headAt = new THREE.Vector3();
  let thumbs: ((axis: THREE.Vector3, angle: number) => void)[][] | null = null;
  part([SHOT.prison], prisoner, [{ t: SCENE.prison - 1, at: [PRISON_X + 0.045, -0.3], act: "breathe", yaw: 0 }], (t, b, me) => {
    thumbs ??= (["Left", "Right"] as const).map((s) => [2, 3].map((i) => bendBone(me, `${s}HandThumb${i}`)));
    const grip = between(t, SCENE.prison + 0.15, SCENE.prison + 0.55);
    const sink = held([[SCENE.prison - 1, 0], [33.6, 1]], t, 0.9);
    const drift = b.head.getWorldPosition(headAt).x - PRISON_X;
    b.spine(0.06 + 0.06 * sink, 0, drift / 0.45);
    b.headTo(0, 0.12 + 0.2 * sink, -0.05 * sink, 0.9);
    for (const [hand, side, bar, thumb] of [[b.hands.Left, 1, GRIP_BARS[1], thumbs[0]!], [b.hands.Right, -1, GRIP_BARS[0], thumbs[1]!]] as const) {
      const at = V(PRISON_X + bar + side * 0.031, CELL.grip - 0.02 * side, -0.05);
      hand.to(at, V(-side * 0.15, 0.08, 1), V(-side, 0, 0), grip, b.at(side * 0.45, 1.0, -0.25));
      hand.curl([0.5, 1.3, 1.35, 1.4, 1.45], grip);
      for (const bend of thumb) bend(UP, side * 0.65 * grip);
    }
    return composeFace(FACES.grief, b.eyes(0, 0.12 + 0.15 * sink), cellBlink(t));
  });

  const update = (t: number, shot: number) => {
    for (const p of everyone) p.visible = false;
    for (const p of parts) p.shadows?.hide();
    kit.visible = shot === SHOT.email;
    pull.on = false;
    for (const p of parts) {
      if (!p.shots.includes(shot)) continue;
      p.person.visible = true;
      p.play(t);
      p.shadows?.follow();
    }
    return pull.on ? { lead: pull.lead, swing: pull.swing } : null;
  };
  return { group, update, speakers: { atDesk, dreamer }, warnings };
}
