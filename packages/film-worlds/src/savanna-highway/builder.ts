import { danceOutroActs, danceOutroCues, danceOutroFace, type DanceOutroSpec } from "real-actor/dance-outro";
import { setFace } from "real-actor/face";
import { type ActSpec, type Cue, castPerson, motionLibrary, perform } from "real-actor/perform";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { asset, MIXAMO } from "./assets";
import { BRIDGE, LION_AT, TUNNEL_Z, WALL_LENGTHS, smooth } from "./layout";

const BZ = BRIDGE.z;
const mixamo = (name: string) => motionLibrary(`${MIXAMO}${name}.fbx`);
const UAL = asset("motion/ual1/AnimationLibrary_Godot_Standard.gltf");
export const BUILDER_MODEL = asset("cast/Male_Adult_06.glb");

const PACE = { walk: 1.35, jog: 3.0, sprint: 6.0 };

export const SITES = {
  sign: { at: [23.95, 162.8] as [number, number], yaw: 2.7 },
  fence: { at: [29.6, 162.0] as [number, number], yaw: 1.9 },
  tunnel: { at: [44, TUNNEL_Z - 13.5] as [number, number], yaw: -0.73 },
  widen: { at: [28.5, TUNNEL_Z - 9.5] as [number, number], yaw: -1.9 },
  bridge: { at: [48, -39] as [number, number], yaw: -2.23 },
  stretch: { at: [-31.4, BZ + 30.6] as [number, number], yaw: 0.05 },
  funnel: { at: [79, BZ - 16.5] as [number, number], yaw: Math.PI },
};
const LION_FROM_FENCE = Math.atan2(LION_AT[0] - SITES.fence.at[0], LION_AT[1] - SITES.fence.at[1]);

export const SOWING: { t: number; at: [number, number]; yaw: number }[] = [{ t: 33.7, at: [0, -63], yaw: 1.52 }];
const DANCE = { at: [40.95, -57.67] as [number, number], yaw: -2.1 };
export const OUTRO: DanceOutroSpec = { ...DANCE, relief: 43.56, end: 46.3 };
export const DECK_SPOTS: [number, number][] = [...SOWING.map((s) => s.at), DANCE.at];

export const EAST_FUNNEL_FROM = 38.35;
const WALL_RISE = 0.3;
const NORTH_RISES = [29.9, 30.4] as const;
export const WALL_BUILDS = [29.95, 30.12, 30.28, 30.45, 30.62, 30.78, 30.95, 31.12, 31.28, 31.45].map((t, n) => {
  const wall = WALL_LENGTHS - 1 - n;
  const x = BRIDGE.west + (wall + 0.5) * ((BRIDGE.east - BRIDGE.west) / WALL_LENGTHS);
  return { t, wall, at: [x, BZ - 15.8] as [number, number], yaw: Math.PI };
});
export const wallsAt = (t: number) => {
  const rise = smooth(t, ...NORTH_RISES);
  const up = Array.from({ length: 2 * WALL_LENGTHS }, () => rise);
  for (const b of WALL_BUILDS) up[b.wall] = smooth(t, b.t + 0.04, b.t + WALL_RISE);
  return up;
};

type Act = "idle" | "walk" | "jog" | "sprint" | "dig" | "nod" | "holdHead" | "heave" | "plant" | "scared" | "outroRelief" | "outroDance";
const pop = (t: number, at: [number, number], yaw: number, act: Act): (Cue & { act: Act })[] => [
  { t: t - 0.02, at, act: "idle", hide: true },
  { t, at, act, yaw, fade: 0 },
];

const DAY: (Cue & { act: Act })[] = [
  { t: -1, at: SITES.sign.at, act: "idle", hide: true },
  ...pop(3.42, SITES.sign.at, SITES.sign.yaw, "dig"),
  { t: 4.15, at: SITES.sign.at, act: "idle", yaw: SITES.sign.yaw },
  { t: 6.4, at: SITES.sign.at, act: "holdHead", yaw: SITES.sign.yaw },
  { t: 6.85, at: SITES.sign.at, act: "sprint" },
  { t: 7.75, at: SITES.fence.at, act: "dig", yaw: SITES.fence.yaw },
  { t: 8.75, at: SITES.fence.at, act: "idle", yaw: SITES.fence.yaw },
  { t: 9.2, at: SITES.fence.at, act: "idle", yaw: LION_FROM_FENCE },
  { t: 9.6, at: SITES.fence.at, act: "scared", yaw: LION_FROM_FENCE },
  ...pop(11.65, SITES.tunnel.at, SITES.tunnel.yaw, "dig"),
  { t: 13.2, at: SITES.tunnel.at, act: "idle", yaw: SITES.tunnel.yaw },
  ...pop(15.3, SITES.widen.at, SITES.widen.yaw, "dig"),
  { t: 17.0, at: SITES.widen.at, act: "idle", yaw: SITES.widen.yaw },
  { t: 17.6, at: SITES.widen.at, act: "nod", yaw: SITES.widen.yaw },
  { t: 18.5, at: SITES.widen.at, act: "idle", yaw: SITES.widen.yaw },
  { t: 19.1, at: SITES.widen.at, act: "holdHead", yaw: SITES.widen.yaw },
  { t: 20.0, at: SITES.widen.at, act: "idle", yaw: SITES.widen.yaw },
  ...pop(24.6, SITES.bridge.at, SITES.bridge.yaw, "dig"),
  { t: 25.51, at: SITES.bridge.at, act: "idle", yaw: SITES.bridge.yaw },
  { t: 26.88, at: SITES.bridge.at, act: "idle", hide: true },
  ...WALL_BUILDS.flatMap((b) => pop(b.t, b.at, b.yaw, "heave")),
  ...SOWING.flatMap((s) => pop(s.t, s.at, s.yaw, "plant")),
  ...pop(36.4, SITES.stretch.at, SITES.stretch.yaw, "dig"),
  { t: 37.6, at: SITES.stretch.at, act: "idle", yaw: SITES.stretch.yaw },
  ...pop(EAST_FUNNEL_FROM - 0.05, SITES.funnel.at, SITES.funnel.yaw, "dig"),
  { t: 39.6, at: SITES.funnel.at, act: "idle", yaw: SITES.funnel.yaw },
  ...pop(41.85, DANCE.at, DANCE.yaw, "idle"),
  ...(danceOutroCues(OUTRO) as (Cue & { act: Act })[]),
];

export const POPS = DAY.flatMap((c, i): { t: number; at: [number, number]; kind: "off" | "on" }[] => {
  const before = DAY[i - 1];
  if (c.hide && before && !before.hide) return [{ t: c.t, at: before.at as [number, number], kind: "off" }];
  if (c.fade === 0 && before?.hide) return [{ t: c.t, at: c.at as [number, number], kind: "on" }];
  return [];
});

export function shovelGrip(person: THREE.Object3D, shovel: THREE.Object3D) {
  const bone = (n: string) => {
    const b = person.getObjectByName(n);
    if (!b) throw new Error(`Builder has no bone ${n}`);
    return b;
  };
  const [lowHand, topHand] = (["Left", "Right"] as const).map((s) => [bone(`mixamorig${s}Hand`), bone(`mixamorig${s}HandMiddle1`)] as const);
  const D_GRIP = new THREE.Vector3(-0.47, 0.075, 0);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const top = new THREE.Vector3();
  const low = new THREE.Vector3();
  const up = new THREE.Vector3();
  const face = new THREE.Vector3();
  const side = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  const grip = (pair: readonly [THREE.Object3D, THREE.Object3D], out: THREE.Vector3) => out.copy(pair[0].getWorldPosition(a)).lerp(pair[1].getWorldPosition(b), 0.6);
  return (held: number) => {
    person.updateWorldMatrix(true, true);
    const beside = person.parent!;
    beside.worldToLocal(grip(topHand!, top));
    beside.worldToLocal(grip(lowHand!, low));
    up.subVectors(top, low).normalize();
    face.set(Math.sin(person.rotation.y), 0, Math.cos(person.rotation.y));
    side.crossVectors(up, face).normalize();
    face.crossVectors(side, up);
    basis.makeBasis(up.negate(), face, side.negate());
    const handQuat = new THREE.Quaternion().setFromRotationMatrix(basis);
    const handPos = top.clone().sub(D_GRIP.clone().applyQuaternion(handQuat));
    shovel.position.lerp(handPos, held);
    shovel.quaternion.slerp(handQuat, held);
  };
}

export async function castBuilder(groundAt: (x: number, z: number) => number) {
  const [person, ual, dig, idle, nod, holdHead, lift, plant, terrified, outro, shovel] = await Promise.all([
    castPerson(BUILDER_MODEL),
    motionLibrary(UAL),
    mixamo("Digging_Hole_With_Shovel_c9c6cd3e"),
    mixamo("Standing_Idle_c9c831cf"),
    mixamo("Hard_Head_Nod_Yes_c9c912b9"),
    mixamo("Agony_Holding_The_Head_c9c6c52f"),
    mixamo("Lifting_A_Heavy_Object_With_Both_Hands_c9c8fb6e"),
    mixamo("Kneeling_Planting_A_Plant_c9cda04a"),
    mixamo("Being_Terrified_While_Standing_c9c99025"),
    danceOutroActs(),
    shovelIfInstalled(),
  ]);
  person.name = "Builder";
  const acts: Record<Act, ActSpec> = {
    idle: { motion: idle },
    walk: { motion: ual, clip: "Walk_Loop", speed: PACE.walk },
    jog: { motion: ual, clip: "Jog_Fwd_Loop", speed: PACE.jog },
    sprint: { motion: ual, clip: "Sprint_Loop", speed: PACE.sprint },
    dig: { motion: dig },
    nod: { motion: nod },
    holdHead: { motion: holdHead },
    heave: { motion: lift, once: true, from: 7.2, rate: 3.5 },
    plant: { motion: plant, once: true, from: 2.3, to: 5.2, rate: 1.6 },
    scared: { motion: terrified, once: true, from: 3.0, rate: 2.2 },
    ...outro,
  };
  const show = perform(person, acts, DAY, { groundAt, seed: 3, natural: false });
  const group = new THREE.Group().add(person, shovel);
  group.name = "Builder";

  const gripShovel = shovelGrip(person, shovel);
  const here = (c: Cue, n: Cue) => !n.hide && n.at[0] === c.at[0] && n.at[1] === c.at[1];
  const digs = DAY.flatMap((c, i) => {
    if (c.act !== "dig") return [];
    let first = i;
    while (first > 0 && here(c, DAY[first - 1]!)) first--;
    const gone = DAY.slice(i + 1).find((n) => !here(c, n))?.t ?? Infinity;
    return [{ lay: DAY[first]!.t, from: c.t, to: DAY[i + 1]?.t ?? Infinity, at: c.at as [number, number], yaw: c.yaw ?? 0, gone }];
  });

  return {
    group,
    warnings: show.warnings,
    draw(t: number) {
      show.at(t);
      setFace(person, danceOutroFace(OUTRO, t));
      const open = digs.filter((d) => t >= d.lay - 0.01 && t < d.gone);
      const dug = open.findLast((d) => t >= d.from) ?? open[0];
      shovel.visible = person.visible && dug !== undefined;
      if (!dug) return;
      const x = dug.at[0] + Math.cos(dug.yaw) * 0.6;
      const z = dug.at[1] - Math.sin(dug.yaw) * 0.6;
      shovel.position.set(x, groundAt(x, z) + 0.03, z);
      shovel.quaternion.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, dug.yaw - Math.PI / 2);
      const held = Math.min(THREE.MathUtils.smoothstep(t, dug.from, dug.from + 0.25), 1 - THREE.MathUtils.smoothstep(t, dug.to - 0.25, dug.to));
      if (held > 0) gripShovel(held);
    },
    dispose() {
      show.dispose();
      shovel.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
        }
      });
    },
  };
}
export type Builder = Awaited<ReturnType<typeof castBuilder>>;

const SHOVEL = asset("props/industrial-construction-tool-shovel-metal-square/SM_xerlfab_tier_3.gltf");

async function shovelIfInstalled() {
  try {
    return await loadShovel();
  } catch (error) {
    if ((error as { response?: Response }).response?.status !== 404) throw error;
    console.warn(
      `savanna-highway: the builder has no shovel because ${SHOVEL} is not installed. Run "bun run real-asset login fab" once, then "bun run real-asset pack install savanna-highway --film <film>".`,
    );
    return new THREE.Group();
  }
}

export async function loadShovel() {
  const { scene } = await new GLTFLoader().loadAsync(SHOVEL);
  scene.traverse((o) => {
    if (o instanceof THREE.Mesh) o.castShadow = o.receiveShadow = true;
  });
  scene.name = "Shovel";
  return scene;
}
