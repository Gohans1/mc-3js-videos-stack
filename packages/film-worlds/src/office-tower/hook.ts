import { createPhysicsTrack } from "film-physics/play";
import type { PhysicsTrack } from "film-physics/types";
import * as THREE from "three";

import { clamp01 } from "./body";
import { OWEN_DESK, DESK_TOP } from "./layout";
import type { Desks } from "./desks";
import { memoStack } from "./papers";
import { DOOR_BROKEN } from "./story-plan";
import { DESK_KIT, JOLT, KICK, LAPTOP_BUILT_OPEN, SWING } from "./hook-plan";
import baked from "./data/hook-physics.json";
import { type Building, DOOR_LEAF } from "./sets/building";

const KICK_AT = { x: -1.86, y: 0.98 };

const random = (n: number) => (((Math.sin(n * 127.1 + 11.7) * 43758.5453) % 1) + 1) % 1;
const G = 9.81;

interface Shard {
  from: THREE.Vector3;
  v: THREE.Vector3;
  delay: number;
  axis: THREE.Vector3;
  spin: number;
  size: number;
  flat: THREE.Quaternion;
}

const overDesk = (x: number, z: number) => x > OWEN_DESK.x0 && x < OWEN_DESK.x1 && z > OWEN_DESK.z0 && z < OWEN_DESK.z1;

function flight(s: Shard, t: number, out: THREE.Vector3) {
  const { from, v } = s;
  const landing = (ground: number) => (v.y + Math.sqrt(Math.max(0, v.y * v.y + 2 * G * (from.y - ground)))) / G;
  const top = DESK_TOP + 0.004;
  let ground = 0.004;
  let land = landing(ground);
  if (from.y > top) {
    const onTop = landing(top);
    if (overDesk(from.x + v.x * onTop, from.z + v.z * onTop)) [ground, land] = [top, onTop];
  }
  if (t < land) {
    out.set(from.x + v.x * t, from.y + v.y * t - (G / 2) * t * t, from.z + v.z * t);
    return t;
  }
  const s2 = t - land;
  const up = 0.22 * Math.abs(v.y - G * land);
  const hop = (2 * up) / G;
  const slide = 0.07 * (1 - Math.exp(-5 * s2));
  out.set(
    from.x + v.x * (land + slide),
    ground + Math.max(0, up * s2 - (G / 2) * s2 * s2) * (s2 < hop ? 1 : 0),
    from.z + v.z * (land + slide),
  );
  return Math.min(t, land + hop);
}

function buildShaken({ lamps, hung }: Building, { desk, chair, laptop }: Desks) {
  const track = createPhysicsTrack(baked as unknown as PhysicsTrack);
  const bodies: [string, THREE.Object3D][] = [
    ["desk", desk.frame],
    ...Object.entries(desk.loose),
    ...desk.pencils.map((o, i): [string, THREE.Object3D] => [`pencil_${i}`, o]),
    ...desk.papers.map((o, i): [string, THREE.Object3D] => [`papers_${i}`, o]),
    ...lamps.map((o, i): [string, THREE.Object3D] => [`lamp_${i}`, o]),
    ["laptop", laptop.group],
    ...Object.entries(hung),
    ["chair", chair],
  ];
  const rest = bodies.map(([, o]) => ({ position: o.position.clone(), quaternion: o.quaternion.clone() }));
  const base = new THREE.Quaternion();
  const lid = new THREE.Quaternion();
  return (t: number) => {
    if (t >= 0) {
      bodies.forEach(([, o], i) => {
        o.position.copy(rest[i]!.position);
        o.quaternion.copy(rest[i]!.quaternion);
      });
      return;
    }
    for (const [name, o] of bodies) track.apply(name, t, o);
    base.fromArray(track.sample("laptop", t).quat);
    lid.fromArray(track.sample("lid", t).quat).premultiply(base.invert());
    laptop.open(LAPTOP_BUILT_OPEN - THREE.MathUtils.radToDeg(2 * Math.atan2(lid.x, lid.w)));
  };
}

export function breakingDoor(door: Building["door"]) {
  const { w, h, stile, rail } = DOOR_LEAF;
  const cols = 32;
  const rows = 62;
  const x0 = door.leaf.position.x - w + stile;
  const pw = (w - 2 * stile) / cols;
  const ph = (h - rail - stile) / rows;
  const shards: Shard[] = [];
  for (let i = 0; i < cols * rows; i++) {
    const from = new THREE.Vector3(x0 + ((i % cols) + 0.5) * pw, rail + (Math.floor(i / cols) + 0.5) * ph, 0);
    const dx = from.x - KICK_AT.x;
    const dy = from.y - KICK_AT.y;
    const d = Math.hypot(dx, dy);
    const force = 1 / (1 + 1.6 * d);
    const r = (k: number) => random(i * 7 + k) - 0.5;
    shards.push({
      from,
      v: new THREE.Vector3(dx * 1.1 + r(1) * 1.5, dy * 0.7 + r(2) * 1.6 + force * 1.1, -(0.5 + 4.6 * force * (0.35 + random(i * 7 + 3)))),
      delay: d * 0.035,
      axis: new THREE.Vector3(r(4), r(5), r(6)).normalize(),
      spin: 8 + 22 * random(i + 900),
      size: 0.75 + 0.6 * random(i + 400),
      flat: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), random(i + 77) * 6.28),
    });
  }
  const pebble = new THREE.CylinderGeometry(0.5, 0.5, 1, 5).rotateX(Math.PI / 2).scale(pw * 1.34, ph * 1.34, 0.006);
  const pane = new THREE.InstancedMesh(
    pebble,
    new THREE.MeshPhysicalMaterial({ name: "Tempered glass pebbles", transparent: true, opacity: 0.3, roughness: 0.04, envMapIntensity: 1, side: THREE.DoubleSide }),
    shards.length,
  );
  pane.name = "Broken door glass";
  pane.userData.part = "broken-door-glass";
  pane.frustumCulled = false;
  pane.castShadow = true;
  const [clear, glint] = [new THREE.Color("#3d4a4a"), new THREE.Color("#eef6f5")];
  shards.forEach((_, i) => pane.setColorAt(i, clear.clone().lerp(glint, random(i + 5100) ** 5)));

  const at = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const turn = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const m = new THREE.Matrix4();
  const update = (t: number) => {
    const broken = t >= KICK && t < 0;
    const s = Math.max(0, t - KICK);
    const open = 172;
    const u = Math.min(1, s / SWING);
    const rebound = s > SWING ? 9 * Math.sin((s - SWING) * 13) * Math.exp(-(s - SWING) * 5) : 0;
    door.leaf.rotation.y = broken ? -THREE.MathUtils.degToRad(open * (1 - (1 - u) ** 1.5) - Math.abs(rebound)) : 0;
    door.glass.visible = !broken;
    pane.visible = broken;
    if (!broken) return;
    shards.forEach((shard, i) => {
      const life = Math.max(0, s - shard.delay);
      const spun = flight(shard, life, at);
      q.copy(shard.flat).premultiply(turn.setFromAxisAngle(shard.axis, shard.spin * spun));
      pane.setMatrixAt(i, m.compose(at, q, scale.setScalar(shard.size * (1 - 0.45 * clamp01(life / 0.07)))));
    });
    pane.instanceMatrix.needsUpdate = true;
  };
  return { pane, update };
}

export function buildHook(building: Building, desks: Desks) {
  const shake = buildShaken(building, desks);
  const group = new THREE.Group();
  group.name = "Break-in";
  const glass = breakingDoor(building.door);
  group.add(glass.pane);

  const papers = Array.from({ length: 6 }, (_, i) => {
    const sheet = memoStack({ height: 0.0006, layers: 1, seed: 20 + i });
    sheet.name = "Flying page";
    sheet.userData.part = "flying-memo-page";
    group.add(sheet);
    return sheet;
  });
  const fly = (i: number, t: number, sheet: THREE.Object3D) => {
    const r = (k: number) => random(i * 13 + k);
    const s = Math.max(0, t - JOLT - 0.03 - 0.02 * i);
    const drag = 2.6;
    const fall = 0.95;
    const gone = (1 - Math.exp(-drag * s)) / drag;
    const x = DESK_KIT.paperStack.x - (0.5 + 2.4 * r(1)) * gone + 0.06 * Math.sin(s * 5 + i) * Math.min(1, s * 3);
    const z = DESK_KIT.paperStack.z + (r(2) - 0.5) * 2.6 * gone;
    const y = DESK_TOP + 0.0145 + i * 0.0008 + (1.8 + 2.4 * r(3) + fall) * gone - fall * s;
    const ground = overDesk(x, z) ? DESK_TOP + 0.004 + i * 0.0008 : 0.004 + i * 0.0008;
    const air = clamp01((y - ground) / 0.12) * clamp01(s * 12);
    sheet.position.set(x, Math.max(ground, y), z);
    sheet.rotation.set((0.9 * Math.sin(s * 6.5 + i * 2) + 0.5) * air, DESK_KIT.paperStack.ry + (r(4) - 0.5) * 0.12 + ((r(4) - 0.5) * 4 + s * (r(5) - 0.5) * 5) * clamp01(s * 2), 0.8 * Math.sin(s * 5.2 + i) * air);
  };

  const update = (story: number) => {
    const t = story < 0 ? story : story >= DOOR_BROKEN ? -1e-4 : 0;
    group.visible = t < 0;
    glass.update(t);
    shake(story);
    for (const sheet of papers) sheet.visible = story < 0;
    if (story < 0) papers.forEach((sheet, i) => fly(i, t, sheet));
  };
  return { group, update };
}
