import { blinks } from "film-kit/blinks";
import { addMaterialHook } from "film-stage/material-hooks";
import { setFace } from "real-actor/face";
import { type ActSpec, type Cue, motionLibrary, type Performer, perform } from "real-actor/perform";
import * as THREE from "three";
import { clone } from "three/addons/utils/SkeletonUtils.js";

import { MIXAMO } from "../assets";
import { flock, fuse, pose } from "../kit";
import { SEAT, type StationName, TABLE_TOP } from "../layout";
import type { Seat, Table } from "../sets/furniture";
import type { Shop } from "../sets/stations";
import { type Act, type Face, plateful, V } from "./acts";
import { puppet } from "./body";
import { handTools } from "./hands";
import { MEALS, ROSTER } from "./roster";
import SHIRTS from "./shirts.json";
import { drapeLap, dress } from "./wardrobe";

export const CLIPS = {
  sit: "Sitting_With_Breathing_Idle_c9ccab1b",
  sitTalk: "Sitting_And_Talking_To_Another_Person_c9cd7793",
  sitLaugh: "Sitting_While_Laughing_c9c70079",
  sitWait: "Sitting_And_Impatiently_Waiting_c9ccad56",
  stand: "Standing_Idle_c9c831cf",
  standEasy: "Standing_Idle_c9c981a2",
  bored: "Standing_Around_Bored_Idle_c9c79d1f",
  breathe: "Breathing_Idle_c9c6d0d5",
  shift: "Weight_Shift_Idle_c9c79c65",
  oldStand: "Old_Man_Standing_Idle_c9c6c004",
  walkMan: "Male_Standard_Walk_c9c634c5",
  walkWoman: "Female_Normal_Walk_c9c68b91",
  walkHappy: "Male_Happy_Walk_c9c609a9",
  angry: "Standing_Angrily_c9c98b02",
  sweat: "Wiping_Sweat_Idle_c9cc14af",
} as const;
export type ClipName = keyof typeof CLIPS;

export interface Role {
  id?: string;
  who: string;
  clip: ClipName;
  seat?: string;
  at?: [number, number];
  yaw?: number;
  crew?: StationName;
  area?: "entrance" | "dining";
  route?: { points: [number, number][]; start?: number };
  act: Act;
  meal?: keyof typeof MEALS;
  outside?: boolean;
  on?: [number, number];
  rate?: number;
}

const HORIZON = 180;
const ON_THE_SPOT = new Set<ClipName>(["walkWoman"]);

function footPace(person: Performer, clip: ClipName, motion: ActSpec["motion"]) {
  const still = perform(person, { [clip]: { motion } }, [{ t: -1, at: [0, 0], act: clip, yaw: 0 }], { natural: false });
  const toes = ["Left", "Right"].map((side) => person.getObjectByName(`mixamorig${side}ToeBase`)!);
  const steps = 120;
  const dt = still.facts[clip]!.duration / steps;
  const tracks = Array.from({ length: steps + 1 }, (_, i) => {
    still.at(i * dt);
    person.updateMatrixWorld(true);
    return toes.map((o) => o.getWorldPosition(V(0, 0, 0)));
  });
  const slides = tracks.slice(1).map((now, i) => {
    const down = now[0]!.y < now[1]!.y ? 0 : 1;
    return (tracks[i]![down]!.z - now[down]!.z) / dt;
  });
  return slides.sort((a, b) => a - b)[steps / 2]!;
}

function patrol(points: [number, number][], clip: ClipName, speed: number, start: number): Cue[] {
  const round: [number, number][] = [];
  points.forEach((p, i) => {
    const before = points.at(i - 1)!;
    const after = points[(i + 1) % points.length]!;
    const cut = (to: [number, number]): [number, number] => {
      const d = Math.hypot(to[0] - p[0], to[1] - p[1]);
      const k = Math.min(0.5, 1.15 / d);
      return [p[0] + (to[0] - p[0]) * k, p[1] + (to[1] - p[1]) * k];
    };
    const [a, b] = [cut(before), cut(after)];
    for (const u of [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1]) round.push([0, 1].map((c) => (1 - u) ** 2 * a[c]! + 2 * u * (1 - u) * p[c]! + u * u * b[c]!) as [number, number]);
  });
  const cues: Cue[] = [];
  let t = -start;
  for (let i = 0; t < HORIZON; i = (i + 1) % round.length) {
    const [p, q] = [round[i]!, round[(i + 1) % round.length]!];
    cues.push({ t, at: p, act: clip });
    t += Math.hypot(q[0] - p[0], q[1] - p[1]) / speed;
    if (t >= HORIZON) cues.push({ t, at: q, act: clip });
  }
  return cues;
}

const DYES = ["#31466b", "#7a2f33", "#d8d2c4", "#5d6a3c", "#3c3f45", "#b98a4a", "#6f8fb0", "#2f5f62", "#a9a29a", "#8a5a6c", "#1f2a3d", "#3d1f24", "#24372c", "#9fb3c4", "#c9a9a0"].map((c) => new THREE.Color(c));
const brightness = ({ r, g, b }: THREE.Color) => Math.log2(0.3 * r + 0.59 * g + 0.11 * b);

function measureHeight(o: THREE.SkinnedMesh) {
  if (o.geometry.hasAttribute("height")) return;
  const p = V(0, 0, 0);
  const ups = Array.from({ length: o.geometry.getAttribute("position").count }, (_, i) => o.getVertexPosition(i, p).applyMatrix4(o.matrixWorld).y);
  const [low, high] = [ups.reduce((a, b) => Math.min(a, b)), ups.reduce((a, b) => Math.max(a, b))];
  o.geometry.setAttribute("height", new THREE.Float32BufferAttribute(ups.map((y) => (y - low) / (high - low)), 1));
}
function dye(person: THREE.Object3D, { colour, hem }: { colour: string; hem: number }, n: number) {
  const shirt = new THREE.Color(colour);
  const gap = (c: THREE.Color) => Math.abs(brightness(c) - brightness(shirt));
  const to = [...DYES].sort((a, b) => gap(a) - gap(b))[n % 5]!;
  person.updateMatrixWorld(true);
  person.traverse((o) => {
    if (!(o instanceof THREE.SkinnedMesh) || !(o.material as THREE.Material).name.endsWith("_body")) return;
    o.material = (o.material as THREE.Material).clone();
    measureHeight(o);
    addMaterialHook(o.material as THREE.Material, {
      id: "dye",
      key: "dye",
      uniforms: { uDye: { value: to }, uShirt: { value: shirt }, uHem: { value: hem } },
      onBeforeCompile: (shader) => {
        shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nattribute float height;\nvarying float vHeight;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvHeight = height;");
        shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nuniform vec3 uDye;\nuniform vec3 uShirt;\nuniform float uHem;\nvarying float vHeight;").replace(
          "#include <map_fragment>",
          `#include <map_fragment>
{
  vec3 was = diffuseColor.rgb;
  const vec3 EYE = vec3( 0.3, 0.59, 0.11 );
  float fold = sqrt( dot( was, EYE ) / max( dot( uShirt, EYE ), 1e-3 ) );
  vec3 hue = sqrt( was ) / max( fold, 0.05 ) - sqrt( uShirt );
  float cloth = ( 1.0 - smoothstep( 0.07, 0.15, length( hue ) ) ) * ( 1.0 - smoothstep( 0.9, 1.5, abs( log2( max( fold, 0.05 ) ) ) ) ) * smoothstep( uHem - 0.004, uHem + 0.004, vHeight );
  diffuseColor.rgb = mix( was, uDye * clamp( fold, 0.45, 1.5 ), cloth );
}`,
        );
      },
    });
  });
}

function findMouth(person: THREE.Object3D) {
  const head = person.getObjectByName("mixamorigHead")!;
  const sum = new THREE.Vector3();
  const p = new THREE.Vector3();
  let total = 0;
  person.traverse((o) => {
    if (!(o instanceof THREE.SkinnedMesh)) return;
    const i = o.morphTargetDictionary?.mouthPucker;
    const shape = i === undefined ? undefined : o.geometry.morphAttributes.position?.[i];
    if (!shape) return;
    for (let k = 0; k < shape.count; k++) {
      const w = Math.hypot(shape.getX(k), shape.getY(k), shape.getZ(k));
      if (w < 1e-6) continue;
      sum.addScaledVector(o.getVertexPosition(k, p).applyMatrix4(o.matrixWorld), w);
      total += w;
    }
  });
  if (!total) throw new Error(`${person.name} has no mouthPucker face shape to find the lips with`);
  const local = head.worldToLocal(sum.divideScalar(total));
  return () => head.localToWorld(local.clone());
}

export async function buildCast(shop: Shop, room: { seats: Seat[]; tables: Table[] }, opts: { outdoors?: (m: THREE.Material) => void; only?: (r: Role) => boolean; moved?: (station: StationName, t: number) => THREE.Matrix4 } = {}) {
  const group = new THREE.Group();
  group.name = "People";
  const warnings: string[] = [];
  const roles = ROSTER.filter(opts.only ?? (() => true));
  const masters = new Map(await Promise.all([...new Set(roles.map((r) => r.who))].map(async (who) => [who, await dress(shop.m, who)] as const)));
  const motions = new Map(await Promise.all([...new Set(roles.map((r) => r.clip))].map(async (c) => [c, await motionLibrary(`${MIXAMO}${CLIPS[c]}.fbx`)] as const)));
  const tools = handTools(shop.m, shop);
  const seatOf = new Map(room.seats.map((s) => [s.id, s]));
  const tableOf = new Map(room.tables.map((t) => [t.id, t]));
  const placeOf = (r: Role) => {
    if (!r.seat) return { at: r.at ?? r.route!.points[0]!, yaw: r.yaw ?? 0, plate: V(0, TABLE_TOP, 0), seated: false };
    const seat = seatOf.get(r.seat);
    if (!seat) throw new Error(`no seat ${r.seat}; there are ${[...seatOf.keys()].join(", ")}`);
    const table = tableOf.get(seat.table)!;
    const [sx, sz] = [Math.sin(seat.yaw), Math.cos(seat.yaw)];
    const deep = Math.abs(sx) > 0.5 ? Math.abs(table.at[0] - seat.at[0]) - table.w / 2 : Math.abs(table.at[1] - seat.at[1]) - table.d / 2;
    return { at: seat.at, yaw: seat.yaw, plate: V(seat.at[0] + sx * (deep + 0.16), TABLE_TOP, seat.at[1] + sz * (deep + 0.16)), seated: true };
  };
  const child = (r: Role) => /Child/.test(r.who);
  const faces = new Map(roles.filter((r) => !r.route).map((r) => {
    const { at, yaw, seated } = placeOf(r);
    const up = (seated ? 1.24 : 1.62) - (child(r) ? 0.28 : 0);
    return [r.id ?? r.seat ?? r.who, V(at[0] + Math.sin(yaw) * 0.1, up, at[1] + Math.cos(yaw) * 0.1)];
  }));

  const mealSpots = new Map<keyof typeof MEALS, THREE.Matrix4[]>();
  const seen = new Map<string, number>();
  const players = roles.map((role, i) => {
    const person = clone(masters.get(role.who)!) as Performer;
    const again = seen.get(role.who) ?? 0;
    seen.set(role.who, again + 1);
    const shirt = (SHIRTS as Record<string, { colour: string; hem: number }>)[role.who];
    if (again && shirt) dye(person, shirt, again - 1 + [...seen.keys()].indexOf(role.who));
    const id = role.id ?? role.seat ?? `${role.who} ${i}`;
    person.name = id;
    const place = new THREE.Group();
    place.name = `${id}'s place`;
    group.add(place);
    place.add(person);
    const { at, yaw, plate, seated } = placeOf(role);
    if (role.meal) mealSpots.set(role.meal, [...(mealSpots.get(role.meal) ?? []), pose([plate.x, plate.y, plate.z], [0, yaw + i, 0])]);
    const b = puppet(person);
    const mouth = findMouth(person);
    person.traverse((o) => {
      if (!(o instanceof THREE.SkinnedMesh)) return;
      o.boundingSphere = new THREE.Sphere(o.worldToLocal(V(0, 0.9, 0)), 1.5 / o.getWorldScale(V(0, 0, 0)).x);
      if (role.outside && opts.outdoors) {
        o.material = (o.material as THREE.Material).clone();
        opts.outdoors(o.material as THREE.Material);
      }
    });
    const motion = motions.get(role.clip)!;
    const stand = () => clone(masters.get(role.who)!) as Performer;
    const spec: Record<string, ActSpec> = { [role.clip]: { motion, rate: role.rate, speed: role.route && ON_THE_SPOT.has(role.clip) ? footPace(stand(), role.clip, motion) : undefined } };
    let cues: Cue[] = [{ t: -1, at, act: role.clip, yaw }];
    if (role.route) {
      cues = patrol(role.route.points, role.clip, perform(stand(), spec, cues, { natural: false }).facts[role.clip]!.speed, role.route.start ?? 0);
    }
    const p = perform(person, spec, cues, { seed: i + 1, turn: 0.3, natural: false });
    warnings.push(...p.warnings.filter((w) => !role.route || !/spins|stays at one place/.test(w)).slice(0, 2).map((w) => `${id}: ${w}`));
    p.at(0);
    const hips = person.getObjectByName("mixamorigHips")!.getWorldPosition(V(0, 0, 0)).y;
    const lift = seated ? SEAT + (child(role) ? 0.16 : 0.12) - hips : 0;
    person.position.y += lift;
    person.updateMatrixWorld(true);
    b.begin();
    const plant = role.route || seated ? null : b.plant();
    const props = new THREE.Group();
    place.add(props);
    const lids = blinks(HORIZON, { seed: i + 11 });
    const face = role.act({
      b,
      mouth,
      seed: i + 1,
      ...shop,
      tools,
      plate,
      add: (o) => {
        props.add(o);
        return o;
      },
      faceOf: (name) => faces.get(name),
    });
    const play = (t: number) => {
      const here = !role.on || (t >= role.on[0] && t < role.on[1]);
      person.visible = props.visible = here;
      if (!here) return;
      place.position.set(0, 0, 0);
      place.quaternion.identity();
      place.updateMatrixWorld(true);
      p.at(t);
      person.position.y += lift;
      person.updateMatrixWorld(true);
      b.begin();
      const shown: Face = face(t);
      plant?.();
      const shut = lids(t);
      setFace(person, { ...shown, eyeBlinkLeft: Math.max(shown.eyeBlinkLeft ?? 0, shut), eyeBlinkRight: Math.max(shown.eyeBlinkRight ?? 0, shut) });
      if (role.crew && opts.moved) opts.moved(role.crew, t).decompose(place.position, place.quaternion, place.scale);
    };
    if (role.who === "bigEater" && seated)
      for (const t of [0, 0.6, 1.2]) {
        play(t);
        person.updateMatrixWorld(true);
        drapeLap(person);
      }
    const home = new THREE.Sphere(V(at[0], 1, at[1]), 2.2);
    const near = (t: number) => (role.crew && opts.moved ? home.clone().applyMatrix4(opts.moved(role.crew, t)) : home);
    return { id, person, play, near: role.route ? null : near };
  });
  for (const [name, spots] of mealSpots) group.add(flock(fuse(plateful(shop, MEALS[name](shop.food)), `Meal ${name}`), spots, `Meals: ${name}`));

  const frustum = new THREE.Frustum();
  const update = (t: number, camera?: THREE.Camera) => {
    if (camera) frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (const p of players) if (!camera || !p.near || frustum.intersectsSphere(p.near(t))) p.play(t);
  };
  const walkers = players.filter((_, i) => roles[i]!.route);
  const soles = walkers.flatMap(({ person }) => ["Left", "Right"].map((side) => person.getObjectByName(`mixamorig${side}ToeBase`)!));
  const shade = {
    crew: (station: StationName) => players.filter((_, i) => roles[i]!.crew === station).map((p) => p.person.parent!),
    moving: new Set<THREE.Object3D>(players.filter((_, i) => roles[i]!.route || roles[i]!.crew).map((p) => p.person.parent!)),
    soles,
  };
  return { group, update, warnings, shade, people: Object.fromEntries(players.map((p) => [p.id, p.person])) };
}
