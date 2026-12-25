import { readFile, writeFile } from "node:fs/promises";
import RAPIER from "@dimforge/rapier3d-compat";

import { MATERIALS, mulberry32, normalizeQuat, roundNum, toQuat } from "./materials.ts";
import type {
  BodySpec,
  JointSpec,
  MaterialName,
  PhysicsEvent,
  PhysicsTrack,
  PrimitiveShapeSpec,
  QuatTuple,
  RotInput,
  ShapeSpec,
  StaticSpec,
  Vec3Tuple,
} from "./types.ts";

export { MATERIALS, mulberry32, roundNum, toQuat } from "./materials.ts";
export { landOn, scoreRestTarget, shiftTrack, sweep } from "./direct.ts";

let rapierPromise: Promise<typeof RAPIER> | null = null;

export function initRapier(): Promise<typeof RAPIER> {
  if (!rapierPromise) {
    const pending = RAPIER.init()
      .then(() => RAPIER)
      .catch((err) => {
        if (rapierPromise === pending) rapierPromise = null;
        throw err;
      });
    rapierPromise = pending;
  }
  return rapierPromise;
}

export interface SimOptions {
  duration: number;
  hz?: number;
  substeps?: number;
  gravity?: Vec3Tuple;
  seed?: number;
  solverIterations?: number;
  internalPgsIterations?: number;
  maxCcdSubsteps?: number;
  contactDebounceS?: number;
  minImpactSpeed?: number;
  restLinSpeed?: number;
  restAngSpeed?: number;
  restHoldS?: number;
  trimRest?: boolean;
  precision?: number;
  meta?: Record<string, unknown>;
}

export interface FloorOptions {
  size?: [number, number];
  thickness?: number;
  material?: MaterialName;
  friction?: number;
  restitution?: number;
  collisionGroup?: number;
  collisionMask?: number;
}

export interface VehicleWheelSpec {
  name?: string;
  connection: Vec3Tuple;
  direction?: Vec3Tuple;
  axle?: Vec3Tuple;
  restLength?: number;
  radius?: number;
  maxTravel?: number;
  stiffness?: number;
  compression?: number;
  relaxation?: number;
  maxForce?: number;
  frictionSlip?: number;
  sideFrictionStiffness?: number;
}

export interface VehicleSpec {
  name?: string;
  chassis: string;
  upAxis?: 0 | 1 | 2;
  forwardAxis?: 0 | 1 | 2;
  wheels: VehicleWheelSpec[];
  bottomOutThreshold?: number;
}

export interface VehicleRuntime {
  readonly name: string;
  readonly chassis: string;
  readonly controller: RAPIER.DynamicRayCastVehicleController;
  setEngineForce(wheelIdx: number, force: number): void;
  setBrake(wheelIdx: number, brake: number): void;
  setSteering(wheelIdx: number, angleRad: number): void;
  setWheelRadius(wheelIdx: number, radius: number): void;
  speed(): number;
  wheelInContact(wheelIdx: number): boolean;
  wheelSuspensionLength(wheelIdx: number): number | null;
}

export interface SimContext {
  readonly t: number;
  readonly dt: number;
  readonly step: number;
  readonly substep: number;
  readonly world: RAPIER.World;
  readonly rapier: typeof RAPIER;
  rand(): number;
  range(min: number, max: number): number;
  body(name: string): RAPIER.RigidBody | undefined;
  bodyPos(name: string): Vec3Tuple | undefined;
  bodyVel(name: string): Vec3Tuple | undefined;
  applyImpulse(name: string, impulse: Vec3Tuple, point?: Vec3Tuple): void;
  applyTorqueImpulse(name: string, torque: Vec3Tuple): void;
  addForce(name: string, force: Vec3Tuple, point?: Vec3Tuple): void;
  addTorque(name: string, torque: Vec3Tuple): void;
  resetForces(name: string): void;
  resetTorques(name: string): void;
  setLinvel(name: string, vel: Vec3Tuple): void;
  setAngvel(name: string, vel: Vec3Tuple): void;
  setNextKinematic(name: string, pos?: Vec3Tuple, rot?: RotInput): void;
  breakJoint(name: string, opts?: { speed?: number; impulse?: number }): boolean;
  spawn(
    name: string,
    opts?: { pos?: Vec3Tuple; rot?: RotInput; linvel?: Vec3Tuple; angvel?: Vec3Tuple },
  ): void;
  emit(ev: Omit<PhysicsEvent, "t"> & { t?: number }): void;
  vehicle(name: string): VehicleRuntime | undefined;
}

export type SimHook = (ctx: SimContext) => void;

interface PendingBody {
  name: string;
  spec: BodySpec;
}

interface PendingJoint {
  name: string;
  spec: JointSpec;
  onBreak?: (ctx: SimContext, ev: PhysicsEvent) => void;
}

interface ScheduledHook {
  t: number;
  fn: SimHook;
}

export interface PhysicsSim {
  readonly options: Required<
    Omit<SimOptions, "meta">
  > & { meta?: Record<string, unknown> };
  rand(): number;
  range(min: number, max: number): number;
  addFloor(y?: number, opts?: FloorOptions): PhysicsSim;
  addStatic(name: string, spec: StaticSpec): PhysicsSim;
  addBody(name: string, spec: BodySpec): PhysicsSim;
  addJoint(
    name: string,
    spec: JointSpec,
    onBreak?: (ctx: SimContext, ev: PhysicsEvent) => void,
  ): PhysicsSim;
  addVehicle(spec: VehicleSpec): PhysicsSim;
  at(t: number, fn: SimHook): PhysicsSim;
  onStep(fn: SimHook): PhysicsSim;
  readonly _pendingBodies: PendingBody[];
  readonly _pendingJoints: PendingJoint[];
  readonly _pendingVehicles: VehicleSpec[];
  readonly _atHooks: ScheduledHook[];
  readonly _stepHooks: SimHook[];
  readonly _rand: () => number;
}

interface LiveBody {
  name: string;
  spec: BodySpec;
  rb: RAPIER.RigidBody;
  colliders: RAPIER.Collider[];
  type: "dynamic" | "kinematic" | "fixed";
  kinematicMode: "position" | "velocity";
  startFrame: number;
  endFrame?: number;
  spawned: boolean;
  despawned: boolean;
  record: boolean;
  poses: number[];
  restTime: number;
  restAt: number | null;
  holdAsleep: boolean;
  initialPos: Vec3Tuple;
  initialRot: QuatTuple;
  prevVel: Vec3Tuple;
  prevAngvel: Vec3Tuple;
  mass: number;
  restitution: number;
}

interface LiveJoint {
  name: string;
  spec: JointSpec;
  joint: RAPIER.ImpulseJoint;
  bodyA: LiveBody;
  bodyB: LiveBody;
  anchorA: Vec3Tuple;
  anchorB: Vec3Tuple;
  broken: boolean;
  onBreak?: (ctx: SimContext, ev: PhysicsEvent) => void;
}

interface WheelRuntimeState {
  name: string;
  spec: VehicleWheelSpec;
  poses: number[];
  wasInContact: boolean;
  wasBottomedOut: boolean;
  airborneTime: number;
  lastLandingAt: number;
  lastBottomOutAt: number;
  currentRadius: number;
}

interface LiveVehicle {
  spec: VehicleSpec;
  name: string;
  chassisBody: LiveBody;
  controller: RAPIER.DynamicRayCastVehicleController;
  wheels: WheelRuntimeState[];
  runtime: VehicleRuntime;
}

function toVec(v: Vec3Tuple): RAPIER.Vector {
  return { x: v[0], y: v[1], z: v[2] };
}

function toRapierQuat(q: QuatTuple): RAPIER.Rotation {
  return { x: q[0], y: q[1], z: q[2], w: q[3] };
}

function rotateVec(q: QuatTuple, v: Vec3Tuple): Vec3Tuple {
  const qx = q[0];
  const qy = q[1];
  const qz = q[2];
  const qw = q[3];
  const ix = qw * v[0] + qy * v[2] - qz * v[1];
  const iy = qw * v[1] + qz * v[0] - qx * v[2];
  const iz = qw * v[2] + qx * v[1] - qy * v[0];
  const iw = -qx * v[0] - qy * v[1] - qz * v[2];
  return [
    ix * qw + iw * -qx + iy * -qz - iz * -qy,
    iy * qw + iw * -qy + iz * -qx - ix * -qz,
    iz * qw + iw * -qz + ix * -qy - iy * -qx,
  ];
}

function mulQuat(a: QuatTuple, b: QuatTuple): QuatTuple {
  return normalizeQuat([
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ]);
}

function axisAngleQuat(axis: Vec3Tuple, angle: number): QuatTuple {
  const len = Math.hypot(axis[0], axis[1], axis[2]);
  if (len <= 1e-12 || Math.abs(angle) <= 1e-12) return [0, 0, 0, 1];
  const inv = 1 / len;
  const half = angle * 0.5;
  const s = Math.sin(half);
  return [axis[0] * inv * s, axis[1] * inv * s, axis[2] * inv * s, Math.cos(half)];
}

function packGroups(group = 0xffff, mask = 0xffff): number {
  return (((group & 0xffff) << 16) | (mask & 0xffff)) >>> 0;
}

function buildPrimitiveColliderDesc(
  rapier: typeof RAPIER,
  shape: PrimitiveShapeSpec,
): RAPIER.ColliderDesc {
  switch (shape.kind) {
    case "box":
      return rapier.ColliderDesc.cuboid(
        Math.max(1e-4, shape.size[0] * 0.5),
        Math.max(1e-4, shape.size[1] * 0.5),
        Math.max(1e-4, shape.size[2] * 0.5),
      );
    case "roundBox": {
      const r = Math.max(1e-4, shape.radius ?? Math.min(...shape.size) * 0.1);
      return rapier.ColliderDesc.roundCuboid(
        Math.max(1e-4, shape.size[0] * 0.5 - r),
        Math.max(1e-4, shape.size[1] * 0.5 - r),
        Math.max(1e-4, shape.size[2] * 0.5 - r),
        r,
      );
    }
    case "sphere":
      return rapier.ColliderDesc.ball(Math.max(1e-4, shape.radius));
    case "cylinder":
      return rapier.ColliderDesc.cylinder(
        Math.max(1e-4, shape.height * 0.5),
        Math.max(1e-4, shape.radius),
      );
    case "capsule":
      return rapier.ColliderDesc.capsule(
        Math.max(1e-4, shape.height * 0.5),
        Math.max(1e-4, shape.radius),
      );
    case "cone":
      return rapier.ColliderDesc.cone(
        Math.max(1e-4, shape.height * 0.5),
        Math.max(1e-4, shape.radius),
      );
    case "hull": {
      const pts =
        shape.points instanceof Float32Array ? shape.points : new Float32Array(shape.points);
      const desc =
        shape.borderRadius && shape.borderRadius > 0
          ? rapier.ColliderDesc.roundConvexHull(pts, shape.borderRadius)
          : rapier.ColliderDesc.convexHull(pts);
      if (!desc) throw new Error("Failed to construct convexHull from points");
      return desc;
    }
    case "trimesh": {
      const verts =
        shape.vertices instanceof Float32Array ? shape.vertices : new Float32Array(shape.vertices);
      const indices =
        shape.indices instanceof Uint32Array ? shape.indices : new Uint32Array(shape.indices);
      return rapier.ColliderDesc.trimesh(verts, indices);
    }
    case "heightfield": {
      const heights =
        shape.heights instanceof Float32Array ? shape.heights : new Float32Array(shape.heights);
      const expected = shape.rows * shape.cols;
      if (heights.length !== expected) {
        throw new Error(
          `heightfield expected ${expected} heights (${shape.rows}x${shape.cols}), got ${heights.length}`,
        );
      }
      return rapier.ColliderDesc.heightfield(
        Math.max(1, shape.rows - 1),
        Math.max(1, shape.cols - 1),
        heights,
        toVec(shape.scale),
      );
    }
  }
}

function buildColliderDescs(rapier: typeof RAPIER, shape: ShapeSpec): {
  desc: RAPIER.ColliderDesc;
  localPos?: Vec3Tuple;
  localRot?: QuatTuple;
}[] {
  if (shape.kind === "compound") {
    if (shape.parts.length === 0) {
      throw new Error("Compound shape requires at least one part");
    }
    return shape.parts.map((part) => ({
      desc: buildPrimitiveColliderDesc(rapier, part.shape),
      localPos: part.pos,
      localRot: part.rot ? toQuat(part.rot) : undefined,
    }));
  }
  return [{ desc: buildPrimitiveColliderDesc(rapier, shape) }];
}

function pushPose(poses: number[], pos: Vec3Tuple, quat: QuatTuple, precision: number): void {
  const nq = normalizeQuat(quat);
  let qx = nq[0];
  let qy = nq[1];
  let qz = nq[2];
  let qw = nq[3];
  if (poses.length >= 7) {
    const prevBase = poses.length - 7;
    const dot =
      poses[prevBase + 3]! * qx +
      poses[prevBase + 4]! * qy +
      poses[prevBase + 5]! * qz +
      poses[prevBase + 6]! * qw;
    if (dot < 0) {
      qx = -qx;
      qy = -qy;
      qz = -qz;
      qw = -qw;
    }
  }
  poses.push(
    roundNum(pos[0], precision),
    roundNum(pos[1], precision),
    roundNum(pos[2], precision),
    roundNum(qx, precision),
    roundNum(qy, precision),
    roundNum(qz, precision),
    roundNum(qw, precision),
  );
}

function trimTrailingRest(poses: number[]): void {
  while (poses.length >= 14) {
    const last = poses.length - 7;
    const prev = last - 7;
    let same = true;
    for (let i = 0; i < 7; i++) {
      if (poses[last + i] !== poses[prev + i]) {
        same = false;
        break;
      }
    }
    if (!same) break;
    poses.length = last;
  }
}

export function createSim(opts: SimOptions): PhysicsSim {
  if (!Number.isFinite(opts.duration) || opts.duration <= 0) {
    throw new Error(`createSim requires positive duration, got ${String(opts.duration)}`);
  }
  const resolved = {
    duration: opts.duration,
    hz: opts.hz ?? 60,
    substeps: Math.max(1, Math.round(opts.substeps ?? 4)),
    gravity: opts.gravity ?? ([0, -9.81, 0] as Vec3Tuple),
    seed: opts.seed ?? 1,
    solverIterations: opts.solverIterations ?? 8,
    internalPgsIterations: opts.internalPgsIterations ?? 2,
    maxCcdSubsteps: opts.maxCcdSubsteps ?? 2,
    contactDebounceS: opts.contactDebounceS ?? 0.08,
    minImpactSpeed: opts.minImpactSpeed ?? 0.4,
    restLinSpeed: opts.restLinSpeed ?? 0.02,
    restAngSpeed: opts.restAngSpeed ?? 0.05,
    restHoldS: opts.restHoldS ?? 0.25,
    trimRest: opts.trimRest ?? true,
    precision: opts.precision ?? 5,
    meta: opts.meta,
  };
  const rand = mulberry32(resolved.seed);
  const pendingBodies: PendingBody[] = [];
  const pendingJoints: PendingJoint[] = [];
  const pendingVehicles: VehicleSpec[] = [];
  const atHooks: ScheduledHook[] = [];
  const stepHooks: SimHook[] = [];
  const bodyNames = new Set<string>();
  const jointNames = new Set<string>();
  let staticIdx = 0;

  const sim: PhysicsSim = {
    options: resolved,
    rand,
    range(min: number, max: number) {
      return min + (max - min) * rand();
    },
    addFloor(y = 0, floorOpts?: FloorOptions) {
      const [w, d] = floorOpts?.size ?? [120, 120];
      const thickness = floorOpts?.thickness ?? 1;
      const name = staticIdx === 0 ? "floor" : `floor_${staticIdx}`;
      staticIdx++;
      return sim.addStatic(name, {
        shape: { kind: "box", size: [w, thickness, d] },
        pos: [0, y - thickness * 0.5, 0],
        material: floorOpts?.material ?? "concrete",
        friction: floorOpts?.friction,
        restitution: floorOpts?.restitution,
        collisionGroup: floorOpts?.collisionGroup,
        collisionMask: floorOpts?.collisionMask,
      });
    },
    addStatic(name: string, spec: StaticSpec) {
      return sim.addBody(name, {
        type: "fixed",
        shape: spec.shape,
        pos: spec.pos,
        rot: spec.rot,
        material: spec.material ?? "concrete",
        friction: spec.friction,
        restitution: spec.restitution,
        collisionGroup: spec.collisionGroup,
        collisionMask: spec.collisionMask,
        sensor: spec.sensor,
        record: spec.record ?? false,
      });
    },
    addBody(name: string, spec: BodySpec) {
      if (bodyNames.has(name)) {
        throw new Error(`Duplicate physics body "${name}"`);
      }
      bodyNames.add(name);
      pendingBodies.push({ name, spec });
      return sim;
    },
    addJoint(
      name: string,
      spec: JointSpec,
      onBreak?: (ctx: SimContext, ev: PhysicsEvent) => void,
    ) {
      if (jointNames.has(name)) {
        throw new Error(`Duplicate physics joint "${name}"`);
      }
      jointNames.add(name);
      pendingJoints.push({ name, spec, onBreak });
      return sim;
    },
    addVehicle(spec: VehicleSpec) {
      pendingVehicles.push(spec);
      return sim;
    },
    at(t: number, fn: SimHook) {
      atHooks.push({ t, fn });
      return sim;
    },
    onStep(fn: SimHook) {
      stepHooks.push(fn);
      return sim;
    },
    _pendingBodies: pendingBodies,
    _pendingJoints: pendingJoints,
    _pendingVehicles: pendingVehicles,
    _atHooks: atHooks,
    _stepHooks: stepHooks,
    _rand: rand,
  };

  return sim;
}

function maskVec3(v: Vec3Tuple, lock?: [boolean, boolean, boolean]): Vec3Tuple {
  if (!lock) return v;
  return [lock[0] ? 0 : v[0], lock[1] ? 0 : v[1], lock[2] ? 0 : v[2]];
}

function computeClosingSpeed(
  b1: LiveBody,
  b2: LiveBody,
  contactPt: Vec3Tuple,
  normal: Vec3Tuple,
  hadManifold: boolean,
): number {
  const p1 = b1.rb.translation();
  const p2 = b2.rb.translation();
  const r1x = contactPt[0] - p1.x;
  const r1y = contactPt[1] - p1.y;
  const r1z = contactPt[2] - p1.z;
  const r2x = contactPt[0] - p2.x;
  const r2y = contactPt[1] - p2.y;
  const r2z = contactPt[2] - p2.z;

  const v1x = b1.prevVel[0] + (b1.prevAngvel[1] * r1z - b1.prevAngvel[2] * r1y);
  const v1y = b1.prevVel[1] + (b1.prevAngvel[2] * r1x - b1.prevAngvel[0] * r1z);
  const v1z = b1.prevVel[2] + (b1.prevAngvel[0] * r1y - b1.prevAngvel[1] * r1x);

  const v2x = b2.prevVel[0] + (b2.prevAngvel[1] * r2z - b2.prevAngvel[2] * r2y);
  const v2y = b2.prevVel[1] + (b2.prevAngvel[2] * r2x - b2.prevAngvel[0] * r2z);
  const v2z = b2.prevVel[2] + (b2.prevAngvel[0] * r2y - b2.prevAngvel[1] * r2x);

  const rvx = v1x - v2x;
  const rvy = v1y - v2y;
  const rvz = v1z - v2z;
  const rawSpeed = Math.hypot(rvx, rvy, rvz);
  const normalSpeed = hadManifold
    ? Math.abs(rvx * normal[0] + rvy * normal[1] + rvz * normal[2])
    : rawSpeed;
  return Math.max(normalSpeed, rawSpeed * 0.35);
}

function createJointInWorld(
  rapier: typeof RAPIER,
  world: RAPIER.World,
  spec: JointSpec,
  bodyA: LiveBody,
  bodyB: LiveBody,
): RAPIER.ImpulseJoint {
  const a1 = toVec(spec.anchorA ?? [0, 0, 0]);
  const a2 = toVec(spec.anchorB ?? [0, 0, 0]);
  let data: RAPIER.JointData;
  switch (spec.type) {
    case "revolute":
      data =
        spec.axisA && spec.axisB
          ? rapier.JointData.revoluteWithAxes(a1, a2, toVec(spec.axisA), toVec(spec.axisB))
          : rapier.JointData.revolute(a1, a2, toVec(spec.axis ?? [0, 1, 0]));
      break;
    case "fixed":
      data = rapier.JointData.fixed(
        a1,
        toRapierQuat(toQuat(spec.frameA)),
        a2,
        toRapierQuat(toQuat(spec.frameB)),
      );
      break;
    case "prismatic":
      data = rapier.JointData.prismatic(a1, a2, toVec(spec.axis ?? [0, 1, 0]));
      break;
    case "spherical":
      data = rapier.JointData.spherical(a1, a2);
      break;
    case "rope":
      data = rapier.JointData.rope(spec.restLength ?? 1, a1, a2);
      break;
    case "spring":
      data = rapier.JointData.spring(
        spec.restLength ?? 1,
        spec.stiffness ?? 50,
        spec.damping ?? 4,
        a1,
        a2,
      );
      break;
  }

  const joint = world.createImpulseJoint(data, bodyA.rb, bodyB.rb, true);
  joint.setContactsEnabled(spec.contactsEnabled ?? false);

  if (spec.type === "revolute" || spec.type === "prismatic") {
    const unit = joint as RAPIER.UnitImpulseJoint;
    if (spec.limits) {
      unit.setLimits(spec.limits[0], spec.limits[1]);
    }
    if (spec.motor) {
      if (spec.motor.maxForce !== undefined) {
        unit.setMotorMaxForce(spec.motor.maxForce);
      }
      if (spec.motor.targetPos !== undefined && spec.motor.targetVel !== undefined) {
        unit.configureMotor(
          spec.motor.targetPos,
          spec.motor.targetVel,
          spec.motor.stiffness ?? 100,
          spec.motor.damping ?? 10,
        );
      } else if (spec.motor.targetPos !== undefined) {
        unit.configureMotorPosition(
          spec.motor.targetPos,
          spec.motor.stiffness ?? 100,
          spec.motor.damping ?? 10,
        );
      } else if (spec.motor.targetVel !== undefined) {
        unit.configureMotorVelocity(spec.motor.targetVel, spec.motor.damping ?? 10);
      }
    }
  }

  return joint;
}

export async function bakeSim(sim: PhysicsSim): Promise<PhysicsTrack> {
  const rapier = await initRapier();
  const opts = sim.options;
  const frames = Math.round(opts.duration * opts.hz) + 1;
  const dtFrame = 1 / opts.hz;
  const dtSub = dtFrame / opts.substeps;

  const world = new rapier.World(toVec(opts.gravity));
  world.timestep = dtSub;
  world.numSolverIterations = opts.solverIterations;
  world.numInternalPgsIterations = opts.internalPgsIterations;
  world.maxCcdSubsteps = opts.maxCcdSubsteps;

  const eventQueue = new rapier.EventQueue(true);
  const liveVehicles: LiveVehicle[] = [];

  try {
    const bodies = new Map<string, LiveBody>();
    const colliderToBody = new Map<number, LiveBody>();
    const events: PhysicsEvent[] = [];
    const lastContactAt = new Map<string, number>();

    for (const { name, spec } of sim._pendingBodies) {
      const type = spec.type ?? "dynamic";
      const kinematicMode = spec.kinematicMode ?? "position";
      const startFrame = spec.spawnAt && spec.spawnAt > 0 ? Math.round(spec.spawnAt * opts.hz) : 0;
      const endFrame =
        spec.despawnAt !== undefined ? Math.round(spec.despawnAt * opts.hz) : undefined;
      const pos = spec.pos ?? [0, 0, 0];
      const quat = toQuat(spec.rot);
      const mat = MATERIALS[spec.material ?? "wood"];

      let rbDesc: RAPIER.RigidBodyDesc;
      if (type === "fixed") {
        rbDesc = rapier.RigidBodyDesc.fixed();
      } else if (type === "kinematic") {
        rbDesc =
          kinematicMode === "velocity"
            ? rapier.RigidBodyDesc.kinematicVelocityBased()
            : rapier.RigidBodyDesc.kinematicPositionBased();
      } else {
        rbDesc = rapier.RigidBodyDesc.dynamic();
      }

      rbDesc.setTranslation(pos[0], pos[1], pos[2]);
      rbDesc.setRotation(toRapierQuat(quat));
      if (spec.linearDamping !== undefined) rbDesc.setLinearDamping(spec.linearDamping);
      if (spec.angularDamping !== undefined) rbDesc.setAngularDamping(spec.angularDamping);
      if (spec.gravityScale !== undefined) rbDesc.setGravityScale(spec.gravityScale);
      if (spec.ccd) rbDesc.setCcdEnabled(true);
      if (spec.softCcdPrediction !== undefined) rbDesc.setSoftCcdPrediction(spec.softCcdPrediction);
      if (spec.canSleep !== undefined) rbDesc.setCanSleep(spec.canSleep);
      if (spec.startAsleep) rbDesc.setSleeping(true);
      if (spec.dominance !== undefined) rbDesc.setDominanceGroup(spec.dominance);
      if (spec.extraSolverIterations !== undefined) {
        rbDesc.setAdditionalSolverIterations(spec.extraSolverIterations);
      }
      if (spec.lockTranslation) {
        rbDesc.enabledTranslations(
          !spec.lockTranslation[0],
          !spec.lockTranslation[1],
          !spec.lockTranslation[2],
        );
      }
      if (spec.lockRotation) {
        rbDesc.enabledRotations(
          !spec.lockRotation[0],
          !spec.lockRotation[1],
          !spec.lockRotation[2],
        );
      }
      const lockedLinvel = spec.linvel ? maskVec3(spec.linvel, spec.lockTranslation) : undefined;
      const lockedAngvel = spec.angvel ? maskVec3(spec.angvel, spec.lockRotation) : undefined;
      if (startFrame === 0) {
        if (lockedLinvel) rbDesc.setLinvel(lockedLinvel[0], lockedLinvel[1], lockedLinvel[2]);
        if (lockedAngvel) rbDesc.setAngvel(toVec(lockedAngvel));
      } else {
        rbDesc.setEnabled(false);
      }

      const rb = world.createRigidBody(rbDesc);
      const parts = buildColliderDescs(rapier, spec.shape);
      const colliders: RAPIER.Collider[] = [];
      const partMass =
        spec.mass !== undefined ? spec.mass / Math.max(1, parts.length) : undefined;
      const friction = spec.friction ?? mat.friction;
      const restitution = spec.restitution ?? mat.restitution;

      for (const part of parts) {
        const desc = part.desc;
        if (part.localPos) desc.setTranslation(part.localPos[0], part.localPos[1], part.localPos[2]);
        if (part.localRot) desc.setRotation(toRapierQuat(part.localRot));
        desc.setFriction(friction);
        desc.setRestitution(restitution);
        if (partMass !== undefined) {
          desc.setMass(partMass);
        } else {
          desc.setDensity(spec.density ?? mat.density);
        }
        if (spec.collisionGroup !== undefined || spec.collisionMask !== undefined) {
          desc.setCollisionGroups(packGroups(spec.collisionGroup, spec.collisionMask));
        }
        if (spec.sensor) desc.setSensor(true);
        let activeEvents = rapier.ActiveEvents.COLLISION_EVENTS;
        if (spec.contactForceThreshold !== undefined) {
          activeEvents |= rapier.ActiveEvents.CONTACT_FORCE_EVENTS;
          desc.setContactForceEventThreshold(spec.contactForceThreshold);
        }
        desc.setActiveEvents(activeEvents);
        const col = world.createCollider(desc, rb);
        colliders.push(col);
        colliderToBody.set(col.handle, undefined as unknown as LiveBody);
      }

      const live: LiveBody = {
        name,
        spec,
        rb,
        colliders,
        type,
        kinematicMode,
        startFrame,
        endFrame,
        spawned: startFrame === 0,
        despawned: false,
        record: spec.record ?? type !== "fixed",
        poses: [],
        restTime: 0,
        restAt: null,
        holdAsleep: Boolean(spec.startAsleep && type === "dynamic"),
        initialPos: [...pos] as Vec3Tuple,
        initialRot: [...quat] as QuatTuple,
        prevVel: [0, 0, 0],
        prevAngvel: [0, 0, 0],
        mass: type === "dynamic" ? rb.mass() : Infinity,
        restitution,
      };
      for (const col of colliders) {
        colliderToBody.set(col.handle, live);
      }
      bodies.set(name, live);
    }

    const joints: LiveJoint[] = [];
    const jointMap = new Map<string, LiveJoint>();
    for (const { name, spec, onBreak } of sim._pendingJoints) {
      const bA = bodies.get(spec.bodyA);
      const bB = bodies.get(spec.bodyB);
      if (!bA) throw new Error(`Joint "${name}" references unknown bodyA "${spec.bodyA}"`);
      if (!bB) throw new Error(`Joint "${name}" references unknown bodyB "${spec.bodyB}"`);
      const joint = createJointInWorld(rapier, world, spec, bA, bB);
      const liveJoint: LiveJoint = {
        name,
        spec,
        joint,
        bodyA: bA,
        bodyB: bB,
        anchorA: spec.anchorA ?? [0, 0, 0],
        anchorB: spec.anchorB ?? [0, 0, 0],
        broken: false,
        onBreak,
      };
      joints.push(liveJoint);
      jointMap.set(name, liveJoint);
    }

    const vehicleMap = new Map<string, LiveVehicle>();
    for (const vSpec of sim._pendingVehicles) {
      const chassisBody = bodies.get(vSpec.chassis);
      if (!chassisBody) {
        throw new Error(`Vehicle references unknown chassis body "${vSpec.chassis}"`);
      }
      const vName = vSpec.name ?? "vehicle";
      const vc = world.createVehicleController(chassisBody.rb);
      vc.indexUpAxis = vSpec.upAxis ?? 1;
      vc.setIndexForwardAxis = vSpec.forwardAxis ?? 2;

      const wheels: WheelRuntimeState[] = [];
      vSpec.wheels.forEach((w, i) => {
        const restLength = w.restLength ?? 0.3;
        const radius = w.radius ?? 0.35;
        vc.addWheel(
          toVec(w.connection),
          toVec(w.direction ?? [0, -1, 0]),
          toVec(w.axle ?? [-1, 0, 0]),
          restLength,
          radius,
        );
        vc.setWheelMaxSuspensionTravel(i, w.maxTravel ?? 0.2);
        vc.setWheelSuspensionStiffness(i, w.stiffness ?? 40);
        vc.setWheelSuspensionCompression(i, w.compression ?? 4.5);
        vc.setWheelSuspensionRelaxation(i, w.relaxation ?? 5.0);
        vc.setWheelMaxSuspensionForce(i, w.maxForce ?? 20000);
        vc.setWheelFrictionSlip(i, w.frictionSlip ?? 1.5);
        vc.setWheelSideFrictionStiffness(i, w.sideFrictionStiffness ?? 1.2);
        wheels.push({
          name: w.name ?? `${vName}_wheel_${i}`,
          spec: w,
          poses: [],
          wasInContact: vc.wheelIsInContact(i),
          wasBottomedOut: false,
          airborneTime: 0,
          lastLandingAt: -Infinity,
          lastBottomOutAt: -Infinity,
          currentRadius: radius,
        });
      });

      const runtime: VehicleRuntime = {
        name: vName,
        chassis: vSpec.chassis,
        controller: vc,
        setEngineForce: (idx, force) => vc.setWheelEngineForce(idx, force),
        setBrake: (idx, brake) => vc.setWheelBrake(idx, brake),
        setSteering: (idx, angleRad) => vc.setWheelSteering(idx, angleRad),
        setWheelRadius: (idx, radius) => {
          vc.setWheelRadius(idx, radius);
          if (wheels[idx]) wheels[idx]!.currentRadius = radius;
        },
        speed: () => vc.currentVehicleSpeed(),
        wheelInContact: (idx) => vc.wheelIsInContact(idx),
        wheelSuspensionLength: (idx) => vc.wheelSuspensionLength(idx),
      };
      const liveVehicle: LiveVehicle = {
        spec: vSpec,
        name: vName,
        chassisBody,
        controller: vc,
        wheels,
        runtime,
      };
      liveVehicles.push(liveVehicle);
      vehicleMap.set(vName, liveVehicle);
    }

    const scheduled = [...sim._atHooks].sort((a, b) => a.t - b.t);
    let nextHookIdx = 0;
    let currentT = 0;
    let currentStep = 0;
    let currentSubstep = 0;

    function breakJointNow(
      j: LiveJoint,
      speed: number,
      impulse: number,
      ctx: SimContext,
    ): boolean {
      if (j.broken) return false;
      world.removeImpulseJoint(j.joint, true);
      j.broken = true;
      const primary = j.bodyA.type !== "fixed" ? j.bodyA : j.bodyB;
      const secondary = primary === j.bodyA ? j.bodyB : j.bodyA;
      const p1 = j.bodyA.rb.translation();
      const q1 = j.bodyA.rb.rotation();
      const off = rotateVec([q1.x, q1.y, q1.z, q1.w], j.anchorA);
      const pos: Vec3Tuple = [
        roundNum(p1.x + off[0], opts.precision),
        roundNum(p1.y + off[1], opts.precision),
        roundNum(p1.z + off[2], opts.precision),
      ];
      const ev: PhysicsEvent = {
        t: roundNum(currentT, 4),
        kind: "break",
        body: primary.name,
        other: secondary.name,
        speed: roundNum(speed, 4),
        impulse: roundNum(impulse, 4),
        pos,
        tag: j.name,
      };
      events.push(ev);
      if (j.onBreak) j.onBreak(ctx, ev);
      return true;
    }

    const stepForcedBodies = new Set<LiveBody>();
    const stepTorquedBodies = new Set<LiveBody>();

    const ctx: SimContext = {
      get t() {
        return currentT;
      },
      dt: dtSub,
      get step() {
        return currentStep;
      },
      get substep() {
        return currentSubstep;
      },
      world,
      rapier,
      rand: sim._rand,
      range: (min, max) => min + (max - min) * sim._rand(),
      body: (name) => bodies.get(name)?.rb,
      bodyPos: (name) => {
        const rb = bodies.get(name)?.rb;
        if (!rb) return undefined;
        const p = rb.translation();
        return [p.x, p.y, p.z];
      },
      bodyVel: (name) => {
        const rb = bodies.get(name)?.rb;
        if (!rb) return undefined;
        const v = rb.linvel();
        return [v.x, v.y, v.z];
      },
      applyImpulse: (name, impulse, point) => {
        const b = bodies.get(name);
        if (!b) return;
        b.holdAsleep = false;
        if (point) b.rb.applyImpulseAtPoint(toVec(impulse), toVec(point), true);
        else b.rb.applyImpulse(toVec(impulse), true);
      },
      applyTorqueImpulse: (name, torque) => {
        const b = bodies.get(name);
        if (!b) return;
        b.holdAsleep = false;
        b.rb.applyTorqueImpulse(toVec(torque), true);
      },
      addForce: (name, force, point) => {
        const b = bodies.get(name);
        if (!b) return;
        b.holdAsleep = false;
        stepForcedBodies.add(b);
        if (point) b.rb.addForceAtPoint(toVec(force), toVec(point), true);
        else b.rb.addForce(toVec(force), true);
      },
      addTorque: (name, torque) => {
        const b = bodies.get(name);
        if (!b) return;
        b.holdAsleep = false;
        stepTorquedBodies.add(b);
        b.rb.addTorque(toVec(torque), true);
      },
      resetForces: (name) => {
        const b = bodies.get(name);
        if (!b) return;
        b.rb.resetForces(false);
        stepForcedBodies.delete(b);
      },
      resetTorques: (name) => {
        const b = bodies.get(name);
        if (!b) return;
        b.rb.resetTorques(false);
        stepTorquedBodies.delete(b);
      },
      setLinvel: (name, vel) => {
        const b = bodies.get(name);
        if (!b) return;
        b.holdAsleep = false;
        b.rb.setLinvel(toVec(vel), true);
      },
      setAngvel: (name, vel) => {
        const b = bodies.get(name);
        if (!b) return;
        b.holdAsleep = false;
        b.rb.setAngvel(toVec(vel), true);
      },
      setNextKinematic: (name, pos, rot) => {
        const b = bodies.get(name);
        if (!b) return;
        if (pos) b.rb.setNextKinematicTranslation(toVec(pos));
        if (rot) b.rb.setNextKinematicRotation(toRapierQuat(toQuat(rot)));
      },
      breakJoint: (name, breakOpts) => {
        const j = jointMap.get(name);
        if (!j || j.broken) return false;
        return breakJointNow(j, breakOpts?.speed ?? 0, breakOpts?.impulse ?? 0, ctx);
      },
      spawn: (name, spawnOpts) => {
        const b = bodies.get(name);
        if (!b) return;
        b.rb.setEnabled(true);
        if (spawnOpts?.pos) {
          b.rb.setTranslation(toVec(spawnOpts.pos), true);
        }
        if (spawnOpts?.rot) {
          b.rb.setRotation(toRapierQuat(toQuat(spawnOpts.rot)), true);
        }
        const rawLv = spawnOpts?.linvel ?? b.spec.linvel;
        if (rawLv) {
          b.rb.setLinvel(toVec(maskVec3(rawLv, b.spec.lockTranslation)), true);
        }
        const rawAv = spawnOpts?.angvel ?? b.spec.angvel;
        if (rawAv) {
          b.rb.setAngvel(toVec(maskVec3(rawAv, b.spec.lockRotation)), true);
        }
        b.rb.wakeUp();
        b.spawned = true;
        b.startFrame = Math.min(b.startFrame, currentStep);
        const p = b.rb.translation();
        const v = b.rb.linvel();
        events.push({
          t: roundNum(currentT, 4),
          kind: "spawn",
          body: b.name,
          speed: roundNum(Math.hypot(v.x, v.y, v.z), 4),
          impulse: 0,
          pos: [
            roundNum(p.x, opts.precision),
            roundNum(p.y, opts.precision),
            roundNum(p.z, opts.precision),
          ],
        });
      },
      emit: (ev) => {
        events.push({
          ...ev,
          t: roundNum(ev.t ?? currentT, 4),
          speed: roundNum(ev.speed, 4),
          impulse: roundNum(ev.impulse, 4),
          pos: [
            roundNum(ev.pos[0], opts.precision),
            roundNum(ev.pos[1], opts.precision),
            roundNum(ev.pos[2], opts.precision),
          ],
        });
      },
      vehicle: (name) => vehicleMap.get(name)?.runtime,
    };

    function recordFrame(frameIdx: number): void {
      for (const b of bodies.values()) {
        if (!b.record) continue;
        if (frameIdx < b.startFrame) continue;
        if (b.endFrame !== undefined && frameIdx >= b.endFrame) continue;
        const p = b.rb.translation();
        const q = b.rb.rotation();
        pushPose(b.poses, [p.x, p.y, p.z], [q.x, q.y, q.z, q.w], opts.precision);
      }
      for (const lv of liveVehicles) {
        const cp = lv.chassisBody.rb.translation();
        const cq = lv.chassisBody.rb.rotation();
        const cPos: Vec3Tuple = [cp.x, cp.y, cp.z];
        const cQuat: QuatTuple = [cq.x, cq.y, cq.z, cq.w];
        const upAxisIdx = lv.spec.upAxis ?? 1;
        const upVec: Vec3Tuple =
          upAxisIdx === 0 ? [1, 0, 0] : upAxisIdx === 2 ? [0, 0, 1] : [0, 1, 0];

        lv.wheels.forEach((w, i) => {
          const restLen = w.spec.restLength ?? 0.3;
          const maxTravel = w.spec.maxTravel ?? 0.2;
          const dir = w.spec.direction ?? [0, -1, 0];
          const axle = w.spec.axle ?? [-1, 0, 0];
          const inContact = lv.controller.wheelIsInContact(i);
          const rawLen = lv.controller.wheelSuspensionLength(i) ?? restLen;
          const suspLen = inContact
            ? Math.max(0, rawLen)
            : restLen + maxTravel * 0.4;
          const localOffset: Vec3Tuple = [
            w.spec.connection[0] + dir[0] * suspLen,
            w.spec.connection[1] + dir[1] * suspLen,
            w.spec.connection[2] + dir[2] * suspLen,
          ];
          const worldOff = rotateVec(cQuat, localOffset);
          const wPos: Vec3Tuple = [
            cPos[0] + worldOff[0],
            cPos[1] + worldOff[1],
            cPos[2] + worldOff[2],
          ];
          const steerAngle = lv.controller.wheelSteering(i) ?? 0;
          const spinAngle = lv.controller.wheelRotation(i) ?? 0;
          const steerQ = axisAngleQuat(upVec, steerAngle);
          const spinQ = axisAngleQuat(axle, spinAngle);
          const wQuat = mulQuat(cQuat, mulQuat(steerQ, spinQ));
          pushPose(w.poses, wPos, wQuat, opts.precision);
        });
      }
    }

    function activateBodiesForFrame(frameIdx: number): void {
      for (const b of bodies.values()) {
        if (!b.spawned && frameIdx >= b.startFrame) {
          b.rb.setEnabled(true);
          if (b.spec.linvel) {
            b.rb.setLinvel(toVec(maskVec3(b.spec.linvel, b.spec.lockTranslation)), true);
          }
          if (b.spec.angvel) {
            b.rb.setAngvel(toVec(maskVec3(b.spec.angvel, b.spec.lockRotation)), true);
          }
          b.rb.wakeUp();
          b.spawned = true;
          const p = b.rb.translation();
          const v = b.rb.linvel();
          events.push({
            t: roundNum(currentT, 4),
            kind: "spawn",
            body: b.name,
            speed: roundNum(Math.hypot(v.x, v.y, v.z), 4),
            impulse: 0,
            pos: [
              roundNum(p.x, opts.precision),
              roundNum(p.y, opts.precision),
              roundNum(p.z, opts.precision),
            ],
          });
        }
        if (!b.despawned && b.endFrame !== undefined && frameIdx >= b.endFrame) {
          b.rb.setEnabled(false);
          b.despawned = true;
        }
      }
    }

    function runScheduledHooks(): void {
      while (nextHookIdx < scheduled.length && scheduled[nextHookIdx]!.t <= currentT + 1e-7) {
        scheduled[nextHookIdx]!.fn(ctx);
        nextHookIdx++;
      }
    }

    activateBodiesForFrame(0);
    runScheduledHooks();
    recordFrame(0);

    for (let frameIdx = 1; frameIdx < frames; frameIdx++) {
      currentStep = frameIdx;

      for (let sub = 0; sub < opts.substeps; sub++) {
        currentSubstep = sub;
        currentT = (frameIdx - 1) * dtFrame + (sub + 1) * dtSub;

        runScheduledHooks();
        for (const hook of sim._stepHooks) {
          hook(ctx);
        }

        for (const lv of liveVehicles) {
          lv.controller.updateVehicle(dtSub);
        }

        for (const b of bodies.values()) {
          if (!b.spawned || b.despawned || b.type === "fixed") continue;
          if (b.holdAsleep) {
            b.rb.setTranslation(toVec(b.initialPos), false);
            b.rb.setRotation(toRapierQuat(b.initialRot), false);
            b.rb.setLinvel({ x: 0, y: 0, z: 0 }, false);
            b.rb.setAngvel({ x: 0, y: 0, z: 0 }, false);
            b.rb.sleep();
          }
          const v = b.rb.linvel();
          const w = b.rb.angvel();
          b.prevVel = [v.x, v.y, v.z];
          b.prevAngvel = [w.x, w.y, w.z];
        }

        world.step(eventQueue);

        if (stepForcedBodies.size > 0) {
          for (const b of stepForcedBodies) b.rb.resetForces(false);
          stepForcedBodies.clear();
        }
        if (stepTorquedBodies.size > 0) {
          for (const b of stepTorquedBodies) b.rb.resetTorques(false);
          stepTorquedBodies.clear();
        }

        for (const b of bodies.values()) {
          if (!b.holdAsleep || !b.spawned || b.despawned) continue;
          let shouldWake = false;
          for (const col of b.colliders) {
            world.contactPairsWith(col, (otherCol) => {
              const other = colliderToBody.get(otherCol.handle);
              if (other && !other.holdAsleep && other.type !== "fixed") {
                const ov = other.rb.linvel();
                const ow = other.rb.angvel();
                if (
                  Math.hypot(ov.x, ov.y, ov.z) > 0.05 ||
                  Math.hypot(ow.x, ow.y, ow.z) > 0.05
                ) {
                  shouldWake = true;
                }
              }
            });
          }
          if (shouldWake) {
            b.holdAsleep = false;
            b.rb.wakeUp();
          } else {
            b.rb.setTranslation(toVec(b.initialPos), false);
            b.rb.setRotation(toRapierQuat(b.initialRot), false);
            b.rb.setLinvel({ x: 0, y: 0, z: 0 }, false);
            b.rb.setAngvel({ x: 0, y: 0, z: 0 }, false);
            b.rb.sleep();
          }
        }

        const handledPairs = new Set<string>();

        eventQueue.drainCollisionEvents((h1, h2, started) => {
          if (!started) return;
          const b1 = colliderToBody.get(h1);
          const b2 = colliderToBody.get(h2);
          if (!b1 || !b2 || b1 === b2) return;
          if (b1.type === "fixed" && b2.type === "fixed") return;

          const c1 = world.getCollider(h1);
          const c2 = world.getCollider(h2);
          let bestPt: Vec3Tuple | null = null;
          let bestNormal: Vec3Tuple = [0, 1, 0];
          let solvedImpulse = 0;
          let hadManifold = false;

          world.contactPair(c1, c2, (manifold, flipped) => {
            hadManifold = true;
            const n = manifold.normal();
            bestNormal = flipped ? [-n.x, -n.y, -n.z] : [n.x, n.y, n.z];
            const nc = manifold.numContacts();
            for (let i = 0; i < nc; i++) {
              solvedImpulse += Math.abs(manifold.contactImpulse(i));
            }
            if (!bestPt && manifold.numSolverContacts() > 0) {
              const sc = manifold.solverContactPoint(0);
              if (sc) bestPt = [sc.x, sc.y, sc.z];
            }
          });

          const p1 = b1.rb.translation();
          const p2 = b2.rb.translation();
          const contactPt: Vec3Tuple = bestPt ?? [
            (p1.x + p2.x) * 0.5,
            (p1.y + p2.y) * 0.5,
            (p1.z + p2.z) * 0.5,
          ];

          const closingSpeed = computeClosingSpeed(b1, b2, contactPt, bestNormal, hadManifold);

          const invM1 = b1.type === "dynamic" && b1.mass > 0 ? 1 / b1.mass : 0;
          const invM2 = b2.type === "dynamic" && b2.mass > 0 ? 1 / b2.mass : 0;
          const invSum = invM1 + invM2;
          const effMass = invSum > 0 ? 1 / invSum : 0;
          const rest = Math.max(b1.restitution, b2.restitution);
          const estImpulse = effMass * closingSpeed * (1 + rest);
          const impulse = Math.max(solvedImpulse, estImpulse);

          for (const j of joints) {
            if (j.broken || !j.spec.breakOnImpact) continue;
            const rule = j.spec.breakOnImpact;
            const involved =
              b1 === j.bodyA || b2 === j.bodyA || b1 === j.bodyB || b2 === j.bodyB;
            if (!involved) continue;
            if (rule.body && b1.name !== rule.body && b2.name !== rule.body) continue;
            if (rule.minSpeed !== undefined && closingSpeed < rule.minSpeed) continue;
            if (rule.minImpulse !== undefined && impulse < rule.minImpulse) continue;
            breakJointNow(j, closingSpeed, impulse, ctx);
          }

          if (closingSpeed < opts.minImpactSpeed) return;

          const primary = b1.type !== "fixed" ? b1 : b2;
          const secondary = primary === b1 ? b2 : b1;
          const pairKey =
            primary.name < secondary.name
              ? `${primary.name}\0${secondary.name}`
              : `${secondary.name}\0${primary.name}`;
          handledPairs.add(pairKey);
          const prevTime = lastContactAt.get(pairKey) ?? -Infinity;
          if (currentT - prevTime < opts.contactDebounceS) return;
          lastContactAt.set(pairKey, currentT);

          events.push({
            t: roundNum(currentT, 4),
            kind: "contact",
            body: primary.name,
            other: secondary.name,
            speed: roundNum(closingSpeed, 4),
            impulse: roundNum(impulse, 4),
            pos: [
              roundNum(contactPt[0], opts.precision),
              roundNum(contactPt[1], opts.precision),
              roundNum(contactPt[2], opts.precision),
            ],
          });
        });

        for (const b1 of bodies.values()) {
          if (b1.type !== "dynamic" || !b1.spawned || b1.despawned || b1.holdAsleep) continue;
          for (const c1 of b1.colliders) {
            world.contactPairsWith(c1, (c2) => {
              const b2 = colliderToBody.get(c2.handle);
              if (!b2 || b1 === b2) return;
              const primary = b1;
              const secondary = b2;
              const pairKey =
                primary.name < secondary.name
                  ? `${primary.name}\0${secondary.name}`
                  : `${secondary.name}\0${primary.name}`;
              if (handledPairs.has(pairKey)) return;
              const prevTime = lastContactAt.get(pairKey) ?? -Infinity;
              if (currentT - prevTime < opts.contactDebounceS) return;

              let solvedImpulse = 0;
              let bestPt: Vec3Tuple | null = null;
              let bestNormal: Vec3Tuple = [0, 1, 0];
              let hadManifold = false;
              world.contactPair(c1, c2, (manifold, flipped) => {
                hadManifold = true;
                const n = manifold.normal();
                bestNormal = flipped ? [-n.x, -n.y, -n.z] : [n.x, n.y, n.z];
                const nc = manifold.numContacts();
                for (let i = 0; i < nc; i++) {
                  solvedImpulse += Math.abs(manifold.contactImpulse(i));
                }
                if (!bestPt && manifold.numSolverContacts() > 0) {
                  const sc = manifold.solverContactPoint(0);
                  if (sc) bestPt = [sc.x, sc.y, sc.z];
                }
              });
              if (solvedImpulse <= 0) return;

              const invM1 = b1.mass > 0 ? 1 / b1.mass : 0;
              const invM2 = b2.type === "dynamic" && b2.mass > 0 ? 1 / b2.mass : 0;
              const invSum = invM1 + invM2;
              const effMass = invSum > 0 ? 1 / invSum : 0;
              if (effMass <= 0) return;
              const eqSpeed = solvedImpulse / effMass;
              if (eqSpeed < opts.minImpactSpeed) return;

              const p1 = b1.rb.translation();
              const p2 = b2.rb.translation();
              const pt: Vec3Tuple = bestPt ?? [
                (p1.x + p2.x) * 0.5,
                (p1.y + p2.y) * 0.5,
                (p1.z + p2.z) * 0.5,
              ];
              const closingSpeed = computeClosingSpeed(b1, b2, pt, bestNormal, hadManifold);
              if (closingSpeed < opts.minImpactSpeed) return;

              handledPairs.add(pairKey);
              lastContactAt.set(pairKey, currentT);
              events.push({
                t: roundNum(currentT, 4),
                kind: "contact",
                body: primary.name,
                other: secondary.name,
                speed: roundNum(Math.max(closingSpeed, eqSpeed), 4),
                impulse: roundNum(solvedImpulse, 4),
                pos: [
                  roundNum(pt[0], opts.precision),
                  roundNum(pt[1], opts.precision),
                  roundNum(pt[2], opts.precision),
                ],
              });
            });
          }
        }

        for (const j of joints) {
          if (j.broken) continue;
          if (j.spec.breakAt !== undefined && currentT >= j.spec.breakAt) {
            breakJointNow(j, 0, 0, ctx);
            continue;
          }
          if (j.spec.breakDistance !== undefined) {
            const p1 = j.bodyA.rb.translation();
            const q1 = j.bodyA.rb.rotation();
            const o1 = rotateVec([q1.x, q1.y, q1.z, q1.w], j.anchorA);
            const p2 = j.bodyB.rb.translation();
            const q2 = j.bodyB.rb.rotation();
            const o2 = rotateVec([q2.x, q2.y, q2.z, q2.w], j.anchorB);
            const dist = Math.hypot(
              p1.x + o1[0] - (p2.x + o2[0]),
              p1.y + o1[1] - (p2.y + o2[1]),
              p1.z + o1[2] - (p2.z + o2[2]),
            );
            if (dist >= j.spec.breakDistance) {
              breakJointNow(j, 0, 0, ctx);
            }
          }
        }

        for (const lv of liveVehicles) {
          const threshold = lv.spec.bottomOutThreshold ?? 0.02;
          const cVel = lv.chassisBody.rb.linvel();
          const cPos = lv.chassisBody.rb.translation();
          lv.wheels.forEach((w, i) => {
            const inContact = lv.controller.wheelIsInContact(i);
            const suspLen = lv.controller.wheelSuspensionLength(i) ?? w.spec.restLength ?? 0.3;
            const suspForce = lv.controller.wheelSuspensionForce(i) ?? 0;
            if (!inContact) {
              w.airborneTime += dtSub;
              w.wasBottomedOut = false;
            } else {
              if (!w.wasInContact && w.airborneTime > 0.06 && currentT - w.lastLandingAt > 0.12) {
                const cp = lv.controller.wheelContactPoint(i);
                const landPt: Vec3Tuple = cp ? [cp.x, cp.y, cp.z] : [cPos.x, cPos.y, cPos.z];
                const speed = Math.max(Math.abs(cVel.y), 0.5);
                events.push({
                  t: roundNum(currentT, 4),
                  kind: "landing",
                  body: w.name,
                  other: lv.chassisBody.name,
                  speed: roundNum(speed, 4),
                  impulse: roundNum(Math.abs(suspForce) * dtSub, 4),
                  pos: [
                    roundNum(landPt[0], opts.precision),
                    roundNum(landPt[1], opts.precision),
                    roundNum(landPt[2], opts.precision),
                  ],
                });
                w.lastLandingAt = currentT;
              }
              w.airborneTime = 0;

              const bottomed = suspLen <= threshold;
              if (bottomed && !w.wasBottomedOut && currentT - w.lastBottomOutAt > 0.12) {
                const cp = lv.controller.wheelContactPoint(i);
                const pt: Vec3Tuple = cp ? [cp.x, cp.y, cp.z] : [cPos.x, cPos.y, cPos.z];
                events.push({
                  t: roundNum(currentT, 4),
                  kind: "bottom_out",
                  body: w.name,
                  other: lv.chassisBody.name,
                  speed: roundNum(Math.max(Math.abs(cVel.y), 0.5), 4),
                  impulse: roundNum(Math.abs(suspForce) * dtSub, 4),
                  pos: [
                    roundNum(pt[0], opts.precision),
                    roundNum(pt[1], opts.precision),
                    roundNum(pt[2], opts.precision),
                  ],
                });
                w.lastBottomOutAt = currentT;
              }
              w.wasBottomedOut = bottomed;
            }
            w.wasInContact = inContact;
          });
        }

        for (const b of bodies.values()) {
          if (!b.record || !b.spawned || b.despawned || b.type !== "dynamic") continue;
          const v = b.rb.linvel();
          const w = b.rb.angvel();
          const lin = Math.hypot(v.x, v.y, v.z);
          const ang = Math.hypot(w.x, w.y, w.z);
          if (lin <= opts.restLinSpeed && ang <= opts.restAngSpeed) {
            b.restTime += dtSub;
            if (b.restAt === null && b.restTime >= opts.restHoldS) {
              b.restAt = roundNum(currentT, 4);
            }
          } else {
            b.restTime = 0;
            b.restAt = null;
          }
        }
      }

      activateBodiesForFrame(frameIdx);
      recordFrame(frameIdx);
    }

    const outBodies: PhysicsTrack["bodies"] = {};
    for (const b of bodies.values()) {
      if (!b.record || b.poses.length < 7) continue;
      if (opts.trimRest) {
        trimTrailingRest(b.poses);
      }
      const entry: PhysicsTrack["bodies"][string] = {
        poses: b.poses,
        restAt: b.restAt,
      };
      if (b.startFrame > 0) entry.startFrame = b.startFrame;
      if (b.endFrame !== undefined) entry.endFrame = b.endFrame;
      if (b.spec.scale) entry.scale = b.spec.scale;
      if (b.spec.group) entry.group = b.spec.group;
      outBodies[b.name] = entry;
    }

    for (const lv of liveVehicles) {
      for (const w of lv.wheels) {
        if (w.poses.length < 7) continue;
        if (opts.trimRest) {
          trimTrailingRest(w.poses);
        }
        outBodies[w.name] = {
          poses: w.poses,
          restAt: lv.chassisBody.restAt,
          group: `${lv.name}_wheels`,
        };
      }
    }

    events.sort((a, b) => a.t - b.t);

    const track: PhysicsTrack = {
      version: 1,
      hz: opts.hz,
      duration: roundNum(opts.duration, 5),
      frames,
      seed: opts.seed,
      bodies: outBodies,
      events,
    };
    if (opts.meta) track.meta = opts.meta;
    return track;
  } finally {
    for (const lv of liveVehicles) {
      world.removeVehicleController(lv.controller);
    }
    eventQueue.free();
    world.free();
  }
}

export async function writeTrack(path: string | URL, track: PhysicsTrack): Promise<void> {
  await writeFile(path, `${JSON.stringify(track)}\n`, "utf8");
}

export async function readTrack(path: string | URL): Promise<PhysicsTrack> {
  return JSON.parse(await readFile(path, "utf8")) as PhysicsTrack;
}
