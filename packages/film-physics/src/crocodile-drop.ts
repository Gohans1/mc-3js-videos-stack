import { writeFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

import { bakeSim, createSim, type SimContext } from "./bake.ts";
import type { QuatTuple, Vec3Tuple } from "./types.ts";

export const CROCODILE_NATIVE_TO_METRES = 4.69;

export interface CrocodileRigSegmentSpec {
  readonly bones: readonly string[];
  readonly parent?: string;
  readonly stiff: number;
  readonly damp: number;
  readonly hinge?: readonly [number, number];
}

const legSegments = (
  side: "L" | "R",
  parent: string,
  bones: readonly [string, string, string],
  stiffness: readonly [number, number, number],
): [string, CrocodileRigSegmentSpec][] => {
  const prefix = parent === "chest" ? "arm" : "leg";
  return bones.map((b, i) => [
    `${prefix}${i + 1}${side}`,
    {
      bones: [`${b}${side}`],
      parent: i ? `${prefix}${i}${side}` : parent,
      stiff: stiffness[i]!,
      damp: stiffness[i]! * 0.055,
    },
  ]);
};

export const CROCODILE_RIG_SEGMENTS: Record<string, CrocodileRigSegmentSpec> = {
  pelvis: { bones: ["Sacrum"], stiff: 0, damp: 0 },
  belly: { bones: ["Dorsal_01", "Dorsal_02"], parent: "pelvis", stiff: 2600, damp: 130 },
  chest: { bones: ["Dorsal_03"], parent: "belly", stiff: 2600, damp: 130 },
  neck: { bones: ["Cervical_01", "Cervical_02"], parent: "chest", stiff: 1000, damp: 55 },
  skull: { bones: ["Skull"], parent: "neck", stiff: 650, damp: 30 },
  jaw: { bones: ["Mandible"], parent: "skull", hinge: [0, 0.75], stiff: 300, damp: 9 },
  tail1: { bones: ["Caudal_01", "Caudal_02"], parent: "pelvis", stiff: 1200, damp: 65 },
  tail2: { bones: ["Caudal_03", "Caudal_04"], parent: "tail1", stiff: 620, damp: 32 },
  tail3: { bones: ["Caudal_05", "Caudal_06"], parent: "tail2", stiff: 260, damp: 13 },
  tail4: { bones: ["Caudal_07", "Caudal_08"], parent: "tail3", stiff: 90, damp: 4.5 },
  tail5: { bones: ["Caudal_09", "Caudal_10"], parent: "tail4", stiff: 26, damp: 1.2 },
  ...Object.fromEntries([
    ...legSegments("L", "chest", ["Humerus", "Radius_Ulna", "Manus"], [130, 70, 16]),
    ...legSegments("R", "chest", ["Humerus", "Radius_Ulna", "Manus"], [130, 70, 16]),
    ...legSegments("L", "pelvis", ["Femur", "Tibia_Fibula", "Pes"], [200, 95, 26]),
    ...legSegments("R", "pelvis", ["Femur", "Tibia_Fibula", "Pes"], [200, 95, 26]),
  ]),
};

export interface CrocodileDropBakeOptions {
  modelPath: string;
  height?: number;
  groundAt?: (x: number, z: number) => number;
  spot?: { x: number; z: number };
  yaw?: number;
  release?: number;
  settle?: number;
  size?: number;
  seed?: number;
  dropDuration?: number;
  hz?: number;
  substeps?: number;
  warmUp?: number;
  density?: number;
  gravity?: number;
  grit?: number;
  outputPath?: string;
}

export interface CrocodileDropTrackResult {
  hz: number;
  impact: number;
  release: number;
  end: number;
  ground: number;
  bodies: Record<string, { joint: number[]; poses: number[] }>;
  belts: {
    hz: number;
    list: { name: string; off: number; nodes: number; frames: number[] }[];
  };
  dent: {
    cell: number;
    side: number;
    x: number;
    z: number;
    depth: number[];
  };
  hits: { name: string; t: number; x: number; z: number; speed: number; bulk: number }[];
  path: number[][];
}

const fract = (v: number) => v - Math.floor(v);
const hash2 = (x: number, y: number) => fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);

function noise2(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy) * (1 - u) + hash2(ix + 1, iy) * u;
  const b = hash2(ix, iy + 1) * (1 - u) + hash2(ix + 1, iy + 1) * u;
  return (a * (1 - v) + b * v) * 2 - 1;
}

function fbm(x: number, y: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise2(x, y);
    [x, y] = [x * 1.62 + y * 1.18 + 17.3, -x * 1.18 + y * 1.62 - 9.1];
    amp *= 0.5;
  }
  return sum;
}

const smooth = THREE.MathUtils.smoothstep;
const lerp = THREE.MathUtils.lerp;

const DIRECTIONS = Array.from({ length: 26 }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / 26;
  const a = i * 2.39996;
  return new THREE.Vector3(
    Math.cos(a) * Math.sqrt(1 - y * y),
    y,
    Math.sin(a) * Math.sqrt(1 - y * y),
  );
});

const stripBoneSuffix = (name: string) =>
  /^(?:Dorsal|Cervical|Tongue|Caudal)_\d{2}$/.test(name) ? name : name.replace(/_\d+$/, "");

async function loadCrocodileRigForBake(modelPath: string, size: number) {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await io.read(modelPath);
  for (const m of doc.getRoot().listMaterials()) m.dispose();
  for (const t of doc.getRoot().listTextures()) t.dispose();
  const bytes = await io.writeBinary(doc);
  const gltf = await new GLTFLoader().parseAsync(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    "",
  );
  const root = new THREE.Group();
  gltf.scene.scale.multiplyScalar(CROCODILE_NATIVE_TO_METRES * size);
  root.add(gltf.scene);
  const bones = new Map<string, THREE.Bone>();
  const skins: THREE.SkinnedMesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Bone).isBone) bones.set(stripBoneSuffix(o.name), o as THREE.Bone);
    if (o instanceof THREE.SkinnedMesh) skins.push(o);
  });
  const mixer = new THREE.AnimationMixer(gltf.scene);
  const clip = (name: string, time: number) => {
    mixer.stopAllAction();
    const anim = gltf.animations.find((c) => c.name === name);
    if (!anim) throw new Error(`Crocodile model "${modelPath}" has no clip "${name}"`);
    const a = mixer.clipAction(anim);
    a.play();
    a.time = time;
    mixer.update(0);
    root.updateMatrixWorld(true);
  };
  return { root, bones, skins, clip };
}

export function crocodileHookSpot(
  t: number,
  ground: number,
  opts: {
    spot?: { x: number; z: number };
    height?: number;
    release?: number;
    sling?: number;
  } = {},
): THREE.Vector3 {
  const spot = opts.spot ?? { x: -3.5, z: -9.4 };
  const height = opts.height ?? 13;
  const release = opts.release ?? 0.95;
  const sling = opts.sling ?? 2.5;
  const freed = Math.max(0, t - release);
  const recoil =
    0.16 * Math.exp(-freed * 2.2) * Math.sin(freed * 11) +
    1.1 * smooth(freed, 0.1, 2.2);
  return new THREE.Vector3(
    spot.x + 0.12 * Math.sin(t * 1.1),
    ground + height + sling + 0.06 * Math.sin(t * 1.7) + (freed > 0 ? recoil : 0),
    spot.z + 0.1 * Math.cos(t * 0.9),
  );
}

const thinPoints = (points: THREE.Vector3[], cell: number) => [
  ...new Map(
    points.map((v) => [
      `${Math.round(v.x / cell)},${Math.round(v.y / cell)},${Math.round(v.z / cell)}`,
      v,
    ]),
  ).values(),
];

export async function bakeCrocodileDrop(
  opts: CrocodileDropBakeOptions,
): Promise<CrocodileDropTrackResult> {
  const height = opts.height ?? 13;
  const groundAt = opts.groundAt ?? (() => 0);
  const spot = opts.spot ?? { x: -3.5, z: -9.4 };
  const yaw = opts.yaw ?? 1.3;
  const release = opts.release ?? 0.95;
  const settle = opts.settle ?? 1.5;
  const size = opts.size ?? 0.9;
  const seed = opts.seed ?? 3;
  const dropDuration = opts.dropDuration ?? 5.8;
  const hz = opts.hz ?? 120;
  const substeps = opts.substeps ?? 8;
  const warmUp = opts.warmUp ?? 3;
  const density = opts.density ?? 900;
  const gravity = opts.gravity ?? 9.81;
  const grit = opts.grit ?? 15000;
  const scaleRatio = size / 0.9;

  const rig = await loadCrocodileRigForBake(opts.modelPath, size);
  rig.clip("Idle_Blink_Nictitating", 0);

  const owner = new Map<string, string>();
  const ownSegment = (o: THREE.Object3D, segment: string) => {
    const name = stripBoneSuffix(o.name);
    const next =
      Object.entries(CROCODILE_RIG_SEGMENTS).find(([, s]) => s.bones.includes(name))?.[0] ??
      segment;
    owner.set(name, next);
    for (const c of o.children) if ((c as THREE.Bone).isBone) ownSegment(c, next);
  };
  const rootBone = rig.bones.get("Root");
  if (!rootBone) throw new Error(`Crocodile model "${opts.modelPath}" has no "Root" bone`);
  ownSegment(rootBone, "pelvis");

  const joint = new Map<string, THREE.Vector3>();
  const skin = new Map<string, THREE.Vector3[]>();
  for (const [name, s] of Object.entries(CROCODILE_RIG_SEGMENTS)) {
    const bone = rig.bones.get(s.bones[0]!);
    if (!bone) throw new Error(`Crocodile model "${opts.modelPath}" missing bone "${s.bones[0]}"`);
    joint.set(name, bone.getWorldPosition(new THREE.Vector3()));
    skin.set(name, []);
  }

  const p = new THREE.Vector3();
  for (const mesh of rig.skins) {
    const index = mesh.geometry.getAttribute("skinIndex");
    const weight = mesh.geometry.getAttribute("skinWeight");
    for (let i = 0; i < index.count; i++) {
      let best = 0;
      for (let k = 1; k < 4; k++) {
        if (weight.getComponent(i, k) > weight.getComponent(i, best)) best = k;
      }
      const boneName = stripBoneSuffix(mesh.skeleton.bones[index.getComponent(i, best)]!.name);
      const segment = owner.get(boneName)!;
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      skin.get(segment)!.push(p.clone().sub(joint.get(segment)!));
    }
  }

  const feelers = new Map(
    [...skin].map(([name, list]) => [
      name,
      [
        ...new Set(
          DIRECTIONS.map((d) =>
            list.reduce((a, b) => (b.dot(d) > a.dot(d) ? b : a)),
          ),
        ),
      ],
    ]),
  );

  const ground = groundAt(spot.x, spot.z);
  const spin = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0));
  const middle = new THREE.Vector3(0, 0.35 * scaleRatio, 0.3 * scaleRatio);
  const start = new THREE.Vector3(spot.x, ground + height, spot.z).sub(
    middle.clone().applyQuaternion(spin),
  );
  const hookAt = (t: number) =>
    crocodileHookSpot(t, ground, { spot, height, release });

  const sim = createSim({
    duration: warmUp + dropDuration,
    hz,
    substeps,
    gravity: [0, -gravity, 0],
    solverIterations: 12,
    trimRest: false,
    precision: 4,
    seed,
  });

  for (const name of Object.keys(CROCODILE_RIG_SEGMENTS)) {
    const at = joint.get(name)!.clone().applyQuaternion(spin).add(start);
    sim.addBody(name, {
      shape: {
        kind: "hull",
        points: thinPoints(skin.get(name)!, 0.05 * scaleRatio).flatMap((v) => v.toArray()),
      },
      density,
      pos: at.toArray() as Vec3Tuple,
      rot: spin.toArray() as QuatTuple,
      collisionGroup: 1,
      collisionMask: 0,
      linearDamping: 0.03,
      angularDamping: 0.15,
      canSleep: false,
    });
  }

  for (const [name, s] of Object.entries(CROCODILE_RIG_SEGMENTS)) {
    if (!s.parent) continue;
    sim.addJoint(name, {
      ...(s.hinge
        ? { type: "revolute", axis: [1, 0, 0], limits: [s.hinge[0], s.hinge[1]] }
        : { type: "spherical" }),
      bodyA: s.parent,
      bodyB: name,
      anchorA: joint.get(name)!.clone().sub(joint.get(s.parent)!).toArray() as Vec3Tuple,
      anchorB: [0, 0, 0],
    });
  }

  const beltsSpec = [
    { name: "front", body: "chest", z: 0.62 * scaleRatio, off: release + 0.015 },
    { name: "rear", body: "belly", z: 0.06 * scaleRatio, off: release },
  ] as const;
  const beltSides = beltsSpec.map((b) => {
    const ring = skin
      .get(b.body)!
      .map((v) => v.clone().add(joint.get(b.body)!))
      .filter((v) => Math.abs(v.z - b.z) < 0.06 * scaleRatio && Math.abs(v.x) < 0.5 * scaleRatio);
    const reach = (side: number) => ring.reduce((a, v) => Math.max(a, v.x * side), 0);
    return { ...b, ring, half: Math.max(reach(1), reach(-1)) };
  });

  sim.addBody("hook", {
    type: "kinematic",
    shape: { kind: "sphere", radius: 0.1 },
    pos: hookAt(-warmUp).toArray() as Vec3Tuple,
    collisionGroup: 1,
    collisionMask: 0,
  });

  for (const b of beltSides) {
    for (const side of [-1, 1] as const) {
      const grip = new THREE.Vector3(side * b.half, 0.42 * scaleRatio, b.z);
      const world = grip.clone().applyQuaternion(spin).add(start);
      sim.addJoint(`${b.name}${side}`, {
        type: "rope",
        bodyA: "hook",
        bodyB: b.body,
        anchorA: [0, 0, 0],
        anchorB: grip.clone().sub(joint.get(b.body)!).toArray() as Vec3Tuple,
        restLength: world.distanceTo(hookAt(-warmUp)),
      });
    }
  }

  const filmTime = (ctx: SimContext) => ctx.t - warmUp;
  let impact = Infinity;
  const wave = (t: number, freq: number, phase = 0) => Math.sin(t * freq * Math.PI * 2 + phase);

  function wish(name: string, t: number, out: THREE.Euler) {
    const falling = smooth(t, release, release + 0.35) * (t < impact ? 1 : 0);
    const after = t - impact;
    const calm = after > 0 ? Math.max(0, 1 - after * 4) : 1;
    const thrash = (0.55 + 0.75 * falling) * calm;
    const side = name.endsWith("L") ? 1 : -1;
    out.set(0, 0, 0);
    if (name.startsWith("tail")) {
      const i = Number(name[4]);
      out.y = thrash * (0.2 + i * 0.07) * wave(t, 0.95 + falling * 0.35, -i * 0.75);
      out.x = -0.1 * falling;
    } else if (name === "neck" || name === "skull") {
      out.y = thrash * 0.2 * wave(t, 0.6 + falling * 0.4, 1.2);
      out.x = -0.2 * falling * calm;
    } else if (name === "jaw") {
      out.x = after > 0 ? 0 : 0.1 + 0.3 * Math.max(0, wave(t, 0.55, 2.1)) + 0.5 * falling;
    } else if (name === "belly" || name === "chest") {
      out.y = thrash * 0.1 * wave(t, 0.95, 2.4);
    } else if (/^(arm|leg)1/.test(name)) {
      const front = name.startsWith("arm");
      out.y =
        side *
        thrash *
        0.5 *
        wave(t, 1.5 + falling, (side > 0 ? 0 : Math.PI) + (front ? 0 : 1.3));
      out.z = side * (falling * 0.35 + (after > 0 ? (front ? 0.2 : -0.05) : 0));
    } else if (/^(arm|leg)2/.test(name)) {
      out.y =
        side *
        thrash *
        0.4 *
        wave(
          t,
          1.5 + falling,
          (side > 0 ? 0.8 : Math.PI + 0.8) + (name.startsWith("arm") ? 0 : 1.3),
        );
      out.z = side * falling * 0.2;
    }
  }

  function muscleTone(t: number): number {
    if (t < impact) return 1;
    return lerp(0.16, 0.8, smooth(t - impact, 0.22, 1.1));
  }

  const qc = new THREE.Quaternion();
  const qp = new THREE.Quaternion();
  const error = new THREE.Quaternion();
  const want = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, "YXZ");
  const torque = new THREE.Vector3();
  const point = new THREE.Vector3();
  const speed = new THREE.Vector3();
  const push = new THREE.Vector3();
  const packed = new Map([...feelers].map(([name, list]) => [name, new Float64Array(list.length)]));

  sim.onStep((ctx) => {
    const t = filmTime(ctx);
    ctx.setNextKinematic("hook", hookAt(t).toArray() as Vec3Tuple);
    const strength = muscleTone(t);
    for (const [name, s] of Object.entries(CROCODILE_RIG_SEGMENTS)) {
      const child = ctx.body(name)!;
      if (s.parent) {
        const parent = ctx.body(s.parent)!;
        qc.copy(child.rotation() as THREE.Quaternion);
        qp.copy(parent.rotation() as THREE.Quaternion);
        wish(name, t, euler);
        want.setFromEuler(euler);
        error.copy(qc).multiply(qp.multiply(want).invert());
        if (error.w < 0) error.set(-error.x, -error.y, -error.z, -error.w);
        const half = Math.hypot(error.x, error.y, error.z);
        const angle = 2 * Math.atan2(half, error.w);
        const wall = 1 + 14 * Math.max(0, angle - 0.7) ** 2;
        torque
          .set(error.x, error.y, error.z)
          .multiplyScalar(
            half > 1e-6 ? (-angle / half) * s.stiff * (s.hinge ? 1 : strength) * wall : 0,
          );
        const a = child.angvel();
        const b = parent.angvel();
        const drag = s.damp * lerp(0.6, 1, strength) * wall ** 0.5;
        torque.x -= (a.x - b.x) * drag;
        torque.y -= (a.y - b.y) * drag;
        torque.z -= (a.z - b.z) * drag;
        torque.multiplyScalar(ctx.dt);
        child.applyTorqueImpulse(torque, true);
        parent.applyTorqueImpulse(torque.negate(), true);
      }
      const origin = child.translation();
      if (origin.y > ground + 1.6) continue;
      qc.copy(child.rotation() as THREE.Quaternion);
      const list = feelers.get(name)!;
      const dent = packed.get(name)!;
      const share = child.mass() / Math.min(list.length, 9);
      list.forEach((v, i) => {
        point.copy(v).applyQuaternion(qc).add(origin as THREE.Vector3);
        const surface = groundAt(point.x, point.z) - dent[i]!;
        const depth = surface - point.y;
        if (depth <= 0) return;
        if (impact === Infinity) impact = t;
        speed.copy(child.velocityAtPoint(point) as THREE.Vector3);
        dent[i] += Math.max(0, depth - 0.004) * 0.12;
        const load =
          share * (grit * depth + (speed.y < 0 ? -speed.y * 130 : -speed.y * 60));
        const up = Math.max(0, load);
        const slide = Math.hypot(speed.x, speed.z);
        const grip = slide > 1e-4 ? Math.min(0.65 * up, share * slide * 120) / slide : 0;
        push.set(-speed.x * grip, up, -speed.z * grip).multiplyScalar(ctx.dt);
        child.applyImpulseAtPoint(push, point, true);
      });
    }
  });

  for (const b of beltSides) {
    sim.at(warmUp + b.off, (ctx) => {
      ctx.breakJoint(`${b.name}-1`);
      ctx.breakJoint(`${b.name}1`);
    });
  }

  const track = await bakeSim(sim);
  const at = (name: string, frame: number) => {
    const d = track.bodies[name]!.poses;
    const i = Math.max(0, Math.min(frame, Math.floor(d.length / 7) - 1)) * 7;
    return {
      pos: new THREE.Vector3(d[i], d[i + 1], d[i + 2]),
      quat: new THREE.Quaternion(d[i + 3], d[i + 4], d[i + 5], d[i + 6]),
    };
  };

  const first = Math.round(warmUp * hz);
  const round = (v: number, n = 3) => Number(v.toFixed(n));
  const resolvedImpact = Number.isFinite(impact) ? impact : dropDuration;

  const NODES = 40;
  const BELT_HZ = 60;
  const BELT_STEPS = 8;
  const beltFrames = Math.round(Math.min(dropDuration, resolvedImpact + 0.1) * BELT_HZ);
  const bodyAt = (name: string, t: number) => {
    const f = first + t * hz;
    const a = at(name, Math.floor(f));
    const b = at(name, Math.floor(f) + 1);
    const k = f - Math.floor(f);
    return { pos: a.pos.lerp(b.pos, k), quat: a.quat.slerp(b.quat, k) };
  };

  const belts = beltSides.map((b) => {
    const core = new THREE.Vector2(0, 0.38 * scaleRatio);
    const SECTORS = 48;
    const radius = Array.from({ length: SECTORS }, (_, i) => {
      const angle = (i / SECTORS) * Math.PI * 2 - Math.PI;
      const dir = new THREE.Vector2(Math.cos(angle), Math.sin(angle));
      return (
        b.ring.reduce(
          (r, v) => Math.max(r, (v.x - core.x) * dir.x + (v.y - core.y) * dir.y),
          0.1 * scaleRatio,
        ) +
        0.012 * scaleRatio
      );
    });
    const reach = (angle: number) => {
      const f = ((angle + Math.PI) / (Math.PI * 2)) * SECTORS;
      const i = Math.floor(f);
      return lerp(
        radius[((i % SECTORS) + SECTORS) % SECTORS]!,
        radius[(i + 1) % SECTORS]!,
        f - i,
      );
    };
    const rest = joint.get(b.body)!;
    const held = (t: number) => {
      const body = bodyAt(b.body, t);
      const world = (x: number, y: number) =>
        new THREE.Vector3(x, y, b.z).sub(rest).applyQuaternion(body.quat).add(body.pos);
      const hook = hookAt(t);
      const under = Array.from({ length: 25 }, (_, i) => {
        const angle = -Math.PI - 0.1 + ((Math.PI + 0.2) * i) / 24;
        const r = reach(Math.atan2(Math.sin(angle), Math.cos(angle)));
        return world(core.x + Math.cos(angle) * r, core.y + Math.sin(angle) * r);
      });
      const path = [hook, ...under, hook];
      const run = [0];
      for (let i = 1; i < path.length; i++) {
        run.push(run[i - 1]! + path[i]!.distanceTo(path[i - 1]!));
      }
      const total = run.at(-1)!;
      return {
        total,
        nodes: Array.from({ length: NODES }, (_, n) => {
          const wantLen = (n / (NODES - 1)) * total;
          const i = Math.max(1, run.findIndex((r) => r >= wantLen - 1e-9));
          return path[i - 1]!
            .clone()
            .lerp(path[i]!, (wantLen - run[i - 1]!) / Math.max(1e-9, run[i]! - run[i - 1]!));
        }),
      };
    };

    const frames: number[] = [];
    const dt = 1 / (BELT_HZ * BELT_STEPS);
    let nodes: THREE.Vector3[] = [];
    let before: THREE.Vector3[] = [];
    let link = 0;
    let drop = 0;
    const gap = new THREE.Vector3();
    for (let f = 0; f <= beltFrames; f++) {
      const t = f / BELT_HZ;
      if (t <= b.off) {
        const now = held(t);
        nodes = now.nodes;
        link = now.total / (NODES - 1);
        before = held(Math.max(0, t - dt)).nodes;
        drop = t;
      } else {
        for (let s = 0; s < BELT_STEPS; s++) {
          drop += dt;
          const body = bodyAt(b.body, drop);
          const back = body.quat.clone().invert();
          nodes.forEach((n, i) => {
            if (!i) return;
            const v = n.clone().sub(before[i]!).multiplyScalar(0.9985);
            before[i]!.copy(n);
            n.add(v);
            n.y -= gravity * dt * dt;
          });
          for (let k = 0; k < 24; k++) {
            nodes[0]!.copy(hookAt(drop));
            for (let i = 1; i < NODES; i++) {
              gap.subVectors(nodes[i]!, nodes[i - 1]!);
              const l = gap.length();
              if (l <= link) continue;
              const pull = (l - link) / l;
              if (i === 1) nodes[i]!.addScaledVector(gap, -pull);
              else {
                nodes[i]!.addScaledVector(gap, -pull / 2);
                nodes[i - 1]!.addScaledVector(gap, pull / 2);
              }
            }
            nodes.forEach((n, i) => {
              if (!i) return;
              const local = n.clone().sub(body.pos).applyQuaternion(back).add(rest);
              if (Math.abs(local.z - b.z) > 0.5 * scaleRatio) return;
              const x = local.x - core.x;
              const y = local.y - core.y;
              const r = Math.hypot(x, y);
              const out = reach(Math.atan2(y, x));
              if (r >= out || r < 1e-4) return;
              local.x = core.x + (x / r) * out;
              local.y = core.y + (y / r) * out;
              n.copy(local.sub(rest).applyQuaternion(body.quat).add(body.pos));
            });
          }
        }
      }
      for (const n of nodes) frames.push(round(n.x), round(n.y), round(n.z));
    }
    return { name: b.name, off: b.off, nodes: NODES, frames };
  });

  const CELL = 0.05;
  const SIDE = 124;
  const corner = { x: spot.x - (SIDE * CELL) / 2, z: spot.z - (SIDE * CELL) / 2 };
  const sunk = new Float64Array(SIDE * SIDE);
  const cellAt = (i: number) => ({
    x: corner.x + (i % SIDE) * CELL,
    z: corner.z + Math.floor(i / SIDE) * CELL,
  });
  const dense = new Map(
    [...skin].map(([name, list]) => [name, thinPoints(list.map((v) => v.clone()), 0.035 * scaleRatio)]),
  );

  if (Number.isFinite(impact)) {
    const startF = first + Math.floor(impact * hz);
    const endF = Math.min(track.frames, first + (impact + settle) * hz);
    for (let f = startF; f < endF; f += 2) {
      for (const [name, list] of dense) {
        const b = at(name, f);
        for (const v of list) {
          point.copy(v).applyQuaternion(b.quat).add(b.pos);
          const i = Math.round((point.x - corner.x) / CELL);
          const j = Math.round((point.z - corner.z) / CELL);
          if (i < 1 || j < 1 || i >= SIDE - 1 || j >= SIDE - 1) continue;
          const d = groundAt(point.x, point.z) - point.y;
          for (const [a, c] of [
            [0, 0],
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ] as const) {
            const idx = (j + c) * SIDE + i + a;
            sunk[idx] = Math.max(sunk[idx]!, d);
          }
        }
      }
    }
  }

  const blur = (from: Float64Array, reach: number) => {
    let a = from;
    for (const step of [1, SIDE]) {
      const b = new Float64Array(a.length);
      for (let i = 0; i < a.length; i++) {
        let sum = 0;
        for (let k = -reach; k <= reach; k++) sum += a[i + k * step] ?? 0;
        b[i] = sum / (2 * reach + 1);
      }
      a = b;
    }
    return a;
  };
  const soft = blur(blur(sunk, 1), 1);
  const wide = blur(blur(sunk, 4), 4);
  const dent = Array.from(soft, (d, i) => {
    const { x, z } = cellAt(i);
    const berm =
      wide[i]! * 0.9 * (1 - smooth(d, 0.004, 0.05)) * (0.75 + 1.3 * fbm(x * 5, z * 5, 3));
    return round(-d * 0.7 + berm);
  });

  const hits = Object.keys(CROCODILE_RIG_SEGMENTS).flatMap((name) => {
    for (let f = first; f < track.frames - 1; f++) {
      const b = at(name, f);
      const low = feelers
        .get(name)!
        .map((v) => v.clone().applyQuaternion(b.quat).add(b.pos))
        .reduce((a, v) =>
          v.y - groundAt(v.x, v.z) < a.y - groundAt(a.x, a.z) ? v : a,
        );
      if (low.y > groundAt(low.x, low.z)) continue;
      const volume = new THREE.Box3()
        .setFromPoints(skin.get(name)!)
        .getSize(new THREE.Vector3());
      return [
        {
          name,
          t: round(f / hz - warmUp),
          x: round(low.x),
          z: round(low.z),
          speed: round((at(name, Math.max(0, f - 1)).pos.y - b.pos.y) * hz, 2),
          bulk: round(volume.x * volume.y * volume.z),
        },
      ];
    }
    return [];
  });

  const STEP = 2;
  const bodies = Object.fromEntries(
    Object.keys(CROCODILE_RIG_SEGMENTS).map((name) => {
      const d = track.bodies[name]!.poses;
      const poses: number[] = [];
      for (let f = first; f < track.frames; f += STEP) {
        for (let k = 0; k < 7; k++) poses.push(round(d[f * 7 + k]!, 4));
      }
      return [name, { joint: joint.get(name)!.toArray().map((v) => round(v, 4)), poses }];
    }),
  );

  const path: number[][] = [];
  const pathStep = Math.max(1, Math.round(hz / 30));
  for (let f = first; f < track.frames; f += pathStep) {
    path.push(bodyAt("neck", (f - first) / hz).pos.toArray().map((v) => round(v)));
  }

  const result: CrocodileDropTrackResult = {
    hz: hz / STEP,
    impact: round(resolvedImpact),
    release,
    end: dropDuration,
    ground: round(ground),
    bodies,
    belts: { hz: BELT_HZ, list: belts },
    dent: { cell: CELL, side: SIDE, x: round(corner.x), z: round(corner.z), depth: dent },
    hits,
    path,
  };

  if (opts.outputPath) {
    await writeFile(opts.outputPath, JSON.stringify(result));
  }
  return result;
}
