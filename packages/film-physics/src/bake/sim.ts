import type RAPIER from "@dimforge/rapier3d-compat";

import { mulberry32 } from "../materials.ts";
import type {
  BodySpec,
  JointSpec,
  MaterialName,
  PhysicsEvent,
  RotInput,
  StaticSpec,
  Vec3Tuple,
} from "../types.ts";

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
  };

  return sim;
}
