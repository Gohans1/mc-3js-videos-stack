import { bakeSim, createSim } from "../bake.ts";
import type { PhysicsTrack, StaticSpec, Vec3Tuple } from "../types.ts";

export interface VehicleBlowoutSpec {
  at: number;
  wheel: "fl" | "fr" | "rl" | "rr" | number;
  flatRadius?: number;
}

export interface VehicleRecipeOptions {
  duration?: number;
  hz?: number;
  seed?: number;
  chassisPos?: Vec3Tuple;
  chassisSize?: Vec3Tuple;
  chassisMass?: number;
  wheelBase?: number;
  trackWidth?: number;
  wheelRadius?: number;
  wheelOffsetY?: number;
  suspensionRestLength?: number;
  suspensionStiffness?: number;
  suspensionCompression?: number;
  suspensionRelaxation?: number;
  maxSuspensionTravel?: number;
  engineForce?: number | ((t: number, speed: number) => number);
  brake?: number | ((t: number, speed: number) => number);
  steering?: number | ((t: number, speed: number) => number);
  heightFn?: (x: number, z: number) => number;
  terrainSize?: [number, number];
  terrainGrid?: [number, number];
  obstacles?: Array<StaticSpec & { name?: string }>;
  blowout?: VehicleBlowoutSpec;
}

const WHEEL_NAMES = ["wheel_fl", "wheel_fr", "wheel_rl", "wheel_rr"] as const;

function resolveWheelIndex(wheel: "fl" | "fr" | "rl" | "rr" | number): number {
  if (typeof wheel === "number") return Math.max(0, Math.min(3, Math.round(wheel)));
  if (wheel === "fl") return 0;
  if (wheel === "fr") return 1;
  if (wheel === "rl") return 2;
  return 3;
}

export async function bakeVehicle(opts: VehicleRecipeOptions = {}): Promise<PhysicsTrack> {
  const duration = opts.duration ?? 3.0;
  const hz = opts.hz ?? 60;
  const seed = opts.seed ?? 1;
  const chassisSize = opts.chassisSize ?? [1.8, 0.55, 4.1];
  const chassisPos = opts.chassisPos ?? [0, 0.72, 0];
  const chassisMass = opts.chassisMass ?? 1200;
  const wheelBase = opts.wheelBase ?? 2.6;
  const trackWidth = opts.trackWidth ?? 1.6;
  const wheelRadius = opts.wheelRadius ?? 0.36;
  const wheelOffsetY = opts.wheelOffsetY ?? -0.16;
  const restLength = opts.suspensionRestLength ?? 0.32;
  const stiffness = opts.suspensionStiffness ?? 45;
  const compression = opts.suspensionCompression ?? 4.5;
  const relaxation = opts.suspensionRelaxation ?? 5.2;
  const maxTravel = opts.maxSuspensionTravel ?? 0.22;

  const sim = createSim({
    duration,
    hz,
    seed,
    substeps: 4,
    solverIterations: 10,
  });

  if (opts.heightFn) {
    const [sx, sz] = opts.terrainSize ?? [120, 120];
    const [rows, cols] = opts.terrainGrid ?? [65, 65];
    const heights = new Float32Array(rows * cols);
    for (let col = 0; col < cols; col++) {
      const x = -sx * 0.5 + (col / Math.max(1, cols - 1)) * sx;
      for (let row = 0; row < rows; row++) {
        const z = -sz * 0.5 + (row / Math.max(1, rows - 1)) * sz;
        heights[col * rows + row] = opts.heightFn(x, z);
      }
    }
    sim.addStatic("terrain", {
      shape: { kind: "heightfield", rows, cols, heights, scale: [sx, 1, sz] },
      pos: [0, 0, 0],
      material: "concrete",
      friction: 0.9,
    });
  } else {
    sim.addFloor(0, { size: [200, 200], material: "concrete", friction: 0.9 });
  }

  if (opts.obstacles) {
    opts.obstacles.forEach((ob, i) => {
      sim.addStatic(ob.name ?? `obstacle_${i}`, ob);
    });
  }

  sim.addBody("chassis", {
    type: "dynamic",
    shape: { kind: "box", size: chassisSize },
    pos: chassisPos,
    material: "metal",
    mass: chassisMass,
    canSleep: false,
  });

  const halfW = trackWidth * 0.5;
  const halfL = wheelBase * 0.5;
  const connections: Vec3Tuple[] = [
    [-halfW, wheelOffsetY, halfL],
    [halfW, wheelOffsetY, halfL],
    [-halfW, wheelOffsetY, -halfL],
    [halfW, wheelOffsetY, -halfL],
  ];

  sim.addVehicle({
    name: "vehicle",
    chassis: "chassis",
    upAxis: 1,
    forwardAxis: 2,
    wheels: connections.map((connection, i) => ({
      name: WHEEL_NAMES[i],
      connection,
      direction: [0, -1, 0],
      axle: [-1, 0, 0],
      restLength,
      radius: wheelRadius,
      maxTravel,
      stiffness,
      compression,
      relaxation,
      maxForce: 25000,
      frictionSlip: 2.0,
      sideFrictionStiffness: 1.6,
    })),
  });

  sim.onStep((ctx) => {
    const v = ctx.vehicle("vehicle");
    if (!v) return;
    const spd = v.speed();
    const eng =
      typeof opts.engineForce === "function"
        ? opts.engineForce(ctx.t, spd)
        : (opts.engineForce ?? 2200);
    const brk =
      typeof opts.brake === "function" ? opts.brake(ctx.t, spd) : (opts.brake ?? 0);
    const str =
      typeof opts.steering === "function" ? opts.steering(ctx.t, spd) : (opts.steering ?? 0);

    v.setSteering(0, str);
    v.setSteering(1, str);
    v.setEngineForce(2, eng);
    v.setEngineForce(3, eng);
    for (let i = 0; i < 4; i++) {
      v.setBrake(i, brk);
    }
  });

  if (opts.blowout) {
    const wIdx = resolveWheelIndex(opts.blowout.wheel);
    const flatRadius = opts.blowout.flatRadius ?? wheelRadius * 0.55;
    sim.at(opts.blowout.at, (ctx) => {
      const v = ctx.vehicle("vehicle");
      if (!v) return;
      v.setWheelRadius(wIdx, flatRadius);
      const pos = ctx.bodyPos("chassis") ?? [0, 0, 0];
      ctx.emit({
        kind: "custom",
        body: WHEEL_NAMES[wIdx]!,
        other: "chassis",
        speed: Math.abs(v.speed()),
        impulse: 200,
        pos,
        tag: "blowout",
      });
    });
  }

  return bakeSim(sim);
}
