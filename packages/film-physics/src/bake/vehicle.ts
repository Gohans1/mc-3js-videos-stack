import type RAPIER from "@dimforge/rapier3d-compat";

import type { PhysicsEvent, PhysicsEventKind, QuatTuple, Vec3Tuple } from "../types.ts";
import type { LiveBody } from "./body.ts";
import { makeEvent, pushPose } from "./record.ts";
import type { VehicleRuntime, VehicleSpec, VehicleWheelSpec } from "./sim.ts";
import { axisAngleQuat, mulQuat, rotateVec, toVec } from "./vec.ts";

const REST_LENGTH = 0.3;
const MAX_TRAVEL = 0.2;
const DOWN: Vec3Tuple = [0, -1, 0];
const AXLE: Vec3Tuple = [-1, 0, 0];
const UP: Vec3Tuple[] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];
/** Seconds between two landings, or two bottomings, of one wheel. */
const EVENT_GAP = 0.12;
const AIRBORNE = 0.06;

interface LiveWheel {
  name: string;
  spec: VehicleWheelSpec;
  poses: number[];
  wasInContact: boolean;
  wasBottomedOut: boolean;
  airborneTime: number;
  lastLandingAt: number;
  lastBottomOutAt: number;
}

export interface LiveVehicle {
  spec: VehicleSpec;
  name: string;
  chassis: LiveBody;
  controller: RAPIER.DynamicRayCastVehicleController;
  wheels: LiveWheel[];
  runtime: VehicleRuntime;
}

export function createVehicle(
  world: RAPIER.World,
  spec: VehicleSpec,
  chassis: LiveBody,
): LiveVehicle {
  const name = spec.name ?? "vehicle";
  const controller = world.createVehicleController(chassis.rb);
  controller.indexUpAxis = spec.upAxis ?? 1;
  controller.setIndexForwardAxis = spec.forwardAxis ?? 2;
  const wheels = spec.wheels.map((w, i): LiveWheel => {
    controller.addWheel(
      toVec(w.connection),
      toVec(w.direction ?? DOWN),
      toVec(w.axle ?? AXLE),
      w.restLength ?? REST_LENGTH,
      w.radius ?? 0.35,
    );
    controller.setWheelMaxSuspensionTravel(i, w.maxTravel ?? MAX_TRAVEL);
    controller.setWheelSuspensionStiffness(i, w.stiffness ?? 40);
    controller.setWheelSuspensionCompression(i, w.compression ?? 4.5);
    controller.setWheelSuspensionRelaxation(i, w.relaxation ?? 5.0);
    controller.setWheelMaxSuspensionForce(i, w.maxForce ?? 20000);
    controller.setWheelFrictionSlip(i, w.frictionSlip ?? 1.5);
    controller.setWheelSideFrictionStiffness(i, w.sideFrictionStiffness ?? 1.2);
    return {
      name: w.name ?? `${name}_wheel_${i}`,
      spec: w,
      poses: [],
      wasInContact: controller.wheelIsInContact(i),
      wasBottomedOut: false,
      airborneTime: 0,
      lastLandingAt: -Infinity,
      lastBottomOutAt: -Infinity,
    };
  });
  const runtime: VehicleRuntime = {
    name,
    chassis: spec.chassis,
    controller,
    setEngineForce: (idx, force) => controller.setWheelEngineForce(idx, force),
    setBrake: (idx, brake) => controller.setWheelBrake(idx, brake),
    setSteering: (idx, angleRad) => controller.setWheelSteering(idx, angleRad),
    setWheelRadius: (idx, radius) => controller.setWheelRadius(idx, radius),
    speed: () => controller.currentVehicleSpeed(),
    wheelInContact: (idx) => controller.wheelIsInContact(idx),
    wheelSuspensionLength: (idx) => controller.wheelSuspensionLength(idx),
  };
  return { spec, name, chassis, controller, wheels, runtime };
}

export function recordWheels(v: LiveVehicle, precision: number): void {
  const { controller } = v;
  const p = v.chassis.rb.translation();
  const q = v.chassis.rb.rotation();
  const turn: QuatTuple = [q.x, q.y, q.z, q.w];
  const up = UP[v.spec.upAxis ?? 1]!;
  v.wheels.forEach((w, i) => {
    const rest = w.spec.restLength ?? REST_LENGTH;
    const dir = w.spec.direction ?? DOWN;
    const at = w.spec.connection;
    const drop = controller.wheelIsInContact(i)
      ? Math.max(0, controller.wheelSuspensionLength(i) ?? rest)
      : rest + (w.spec.maxTravel ?? MAX_TRAVEL) * 0.4;
    const off = rotateVec(turn, [
      at[0] + dir[0] * drop,
      at[1] + dir[1] * drop,
      at[2] + dir[2] * drop,
    ]);
    const steer = axisAngleQuat(up, controller.wheelSteering(i) ?? 0);
    const spin = axisAngleQuat(w.spec.axle ?? AXLE, controller.wheelRotation(i) ?? 0);
    const quat = mulQuat(turn, mulQuat(steer, spin));
    pushPose(
      w.poses,
      p.x + off[0],
      p.y + off[1],
      p.z + off[2],
      quat[0],
      quat[1],
      quat[2],
      quat[3],
      precision,
    );
  });
}

/** Wheels that came down after a flight, or whose springs are pressed flat. */
export function watchWheels(
  v: LiveVehicle,
  t: number,
  dt: number,
  events: PhysicsEvent[],
  precision: number,
): void {
  const { controller, chassis } = v;
  const threshold = v.spec.bottomOutThreshold ?? 0.02;
  const report = (kind: PhysicsEventKind, w: LiveWheel, i: number) => {
    const p = controller.wheelContactPoint(i) ?? chassis.rb.translation();
    const speed = Math.max(Math.abs(chassis.rb.linvel().y), 0.5);
    const impulse = Math.abs(controller.wheelSuspensionForce(i) ?? 0) * dt;
    events.push(
      makeEvent(t, kind, w.name, chassis.name, speed, impulse, [p.x, p.y, p.z], precision),
    );
  };
  for (let i = 0; i < v.wheels.length; i++) {
    const w = v.wheels[i]!;
    const inContact = controller.wheelIsInContact(i);
    if (!inContact) {
      w.airborneTime += dt;
      w.wasBottomedOut = false;
    } else {
      if (!w.wasInContact && w.airborneTime > AIRBORNE && t - w.lastLandingAt > EVENT_GAP) {
        report("landing", w, i);
        w.lastLandingAt = t;
      }
      w.airborneTime = 0;
      const length = controller.wheelSuspensionLength(i) ?? w.spec.restLength ?? REST_LENGTH;
      const bottomed = length <= threshold;
      if (bottomed && !w.wasBottomedOut && t - w.lastBottomOutAt > EVENT_GAP) {
        report("bottom_out", w, i);
        w.lastBottomOutAt = t;
      }
      w.wasBottomedOut = bottomed;
    }
    w.wasInContact = inContact;
  }
}
