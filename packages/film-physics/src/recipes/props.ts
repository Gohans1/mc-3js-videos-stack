import { MATERIALS, bakeSim, createSim } from "../bake.ts";
import type { MaterialName, PhysicsTrack, RotInput, ShapeSpec, Vec3Tuple } from "../types.ts";

export interface DropPropSpec {
  name?: string;
  shape?: ShapeSpec;
  size?: Vec3Tuple;
  pos?: Vec3Tuple;
  rot?: RotInput;
  vel?: Vec3Tuple;
  angvel?: Vec3Tuple;
  material?: MaterialName;
  mass?: number;
  friction?: number;
  restitution?: number;
  releaseAt?: number;
  ccd?: boolean;
  lockTranslation?: [boolean, boolean, boolean];
  lockRotation?: [boolean, boolean, boolean];
  group?: string;
}

export interface DropObstacleSpec {
  name?: string;
  shape: ShapeSpec;
  pos: Vec3Tuple;
  rot?: RotInput;
  material?: MaterialName;
  friction?: number;
  restitution?: number;
}

export interface DropOptions extends DropPropSpec {
  duration?: number;
  hz?: number;
  seed?: number;
  floorY?: number;
  props?: DropPropSpec[];
  obstacles?: DropObstacleSpec[];
}

export interface ToppleItemSpec {
  name?: string;
  shape?: ShapeSpec;
  size?: Vec3Tuple;
  pos: Vec3Tuple;
  rot?: RotInput;
  material?: MaterialName;
  mass?: number;
}

export interface ToppleOptions {
  duration?: number;
  hz?: number;
  seed?: number;
  floorY?: number;
  items?: ToppleItemSpec[];
  count?: number;
  size?: Vec3Tuple;
  spacing?: number;
  origin?: Vec3Tuple;
  triggerAt?: number;
  impulse?: Vec3Tuple;
  impulseTarget?: string;
  impulsePoint?: Vec3Tuple;
  startAsleep?: boolean;
  material?: MaterialName;
  corridor?: {
    minX?: number;
    maxX?: number;
    minZ?: number;
    maxZ?: number;
    height?: number;
  };
}

export interface PendulumPoke {
  t: number;
  impulse: Vec3Tuple;
  pointOffset?: Vec3Tuple;
}

export interface PendulumOptions {
  duration?: number;
  hz?: number;
  seed?: number;
  name?: string;
  jointType?: "spherical" | "revolute";
  pivot?: Vec3Tuple;
  length?: number;
  axis?: Vec3Tuple;
  limits?: [number, number];
  shape?: ShapeSpec;
  material?: MaterialName;
  mass?: number;
  angularDamping?: number;
  linearDamping?: number;
  initialVel?: Vec3Tuple;
  initialPos?: Vec3Tuple;
  pokes?: PendulumPoke[];
}

export interface BuoyancyOptions {
  duration?: number;
  hz?: number;
  seed?: number;
  name?: string;
  shape?: ShapeSpec;
  pos?: Vec3Tuple;
  rot?: RotInput;
  vel?: Vec3Tuple;
  angvel?: Vec3Tuple;
  material?: MaterialName;
  density?: number;
  waterLevel?: number | ((x: number, z: number, t: number) => number);
  waterDensity?: number;
  linearDrag?: number;
  angularDrag?: number;
  waveTorque?: number;
  tether?: {
    anchor: Vec3Tuple;
    maxDistance: number;
    stiffness?: number;
  };
}

export async function bakeDrop(opts: DropOptions = {}): Promise<PhysicsTrack> {
  const duration = opts.duration ?? 2.5;
  const hz = opts.hz ?? 60;
  const seed = opts.seed ?? 1;
  const floorY = opts.floorY ?? 0;

  const sim = createSim({
    duration,
    hz,
    seed,
    substeps: 4,
    minImpactSpeed: 0.25,
  });

  sim.addFloor(floorY, { material: "concrete" });

  if (opts.obstacles) {
    opts.obstacles.forEach((ob, i) => {
      sim.addStatic(ob.name ?? `obstacle_${i}`, {
        shape: ob.shape,
        pos: ob.pos,
        rot: ob.rot,
        material: ob.material ?? "wood",
        friction: ob.friction,
        restitution: ob.restitution,
      });
    });
  }

  const propList: DropPropSpec[] =
    opts.props && opts.props.length > 0
      ? opts.props
      : [
          {
            name: opts.name ?? "prop",
            shape: opts.shape,
            size: opts.size,
            pos: opts.pos ?? [0, floorY + 1.5, 0],
            rot: opts.rot,
            vel: opts.vel,
            angvel: opts.angvel,
            material: opts.material,
            mass: opts.mass,
            friction: opts.friction,
            restitution: opts.restitution,
            releaseAt: opts.releaseAt,
            ccd: opts.ccd,
            lockTranslation: opts.lockTranslation,
            lockRotation: opts.lockRotation,
            group: opts.group,
          },
        ];

  propList.forEach((p, idx) => {
    const name = p.name ?? (propList.length === 1 ? "prop" : `prop_${idx}`);
    const shape: ShapeSpec = p.shape ?? { kind: "box", size: p.size ?? [0.4, 0.3, 0.3] };
    sim.addBody(name, {
      type: "dynamic",
      shape,
      pos: p.pos ?? [0, floorY + 1.5, 0],
      rot: p.rot,
      linvel: p.vel,
      angvel: p.angvel,
      material: p.material ?? "wood",
      mass: p.mass,
      friction: p.friction,
      restitution: p.restitution,
      spawnAt: p.releaseAt,
      ccd: p.ccd,
      lockTranslation: p.lockTranslation,
      lockRotation: p.lockRotation,
      group: p.group,
    });
  });

  return bakeSim(sim);
}

export async function bakeTopple(opts: ToppleOptions = {}): Promise<PhysicsTrack> {
  const duration = opts.duration ?? 3.0;
  const hz = opts.hz ?? 60;
  const seed = opts.seed ?? 1;
  const floorY = opts.floorY ?? 0;
  const triggerAt = opts.triggerAt ?? 0.2;
  const startAsleep = opts.startAsleep ?? true;

  const sim = createSim({
    duration,
    hz,
    seed,
    substeps: 4,
    solverIterations: 12,
    minImpactSpeed: 0.3,
  });

  sim.addFloor(floorY, { material: "concrete" });

  if (opts.corridor) {
    const ch = opts.corridor.height ?? 5;
    const thick = 0.4;
    if (opts.corridor.minX !== undefined) {
      sim.addStatic("corridor_min_x", {
        shape: { kind: "box", size: [thick, ch, 50] },
        pos: [opts.corridor.minX - thick * 0.5, floorY + ch * 0.5, 0],
      });
    }
    if (opts.corridor.maxX !== undefined) {
      sim.addStatic("corridor_max_x", {
        shape: { kind: "box", size: [thick, ch, 50] },
        pos: [opts.corridor.maxX + thick * 0.5, floorY + ch * 0.5, 0],
      });
    }
    if (opts.corridor.minZ !== undefined) {
      sim.addStatic("corridor_min_z", {
        shape: { kind: "box", size: [50, ch, thick] },
        pos: [0, floorY + ch * 0.5, opts.corridor.minZ - thick * 0.5],
      });
    }
    if (opts.corridor.maxZ !== undefined) {
      sim.addStatic("corridor_max_z", {
        shape: { kind: "box", size: [50, ch, thick] },
        pos: [0, floorY + ch * 0.5, opts.corridor.maxZ + thick * 0.5],
      });
    }
  }

  let items = opts.items;
  if (!items || items.length === 0) {
    const count = opts.count ?? 5;
    const [sx, sy, sz] = opts.size ?? [0.4, 1.2, 0.14];
    const spacing = opts.spacing ?? 0.65;
    const origin = opts.origin ?? [0, floorY, 0];
    items = [];
    for (let i = 0; i < count; i++) {
      items.push({
        name: `item_${i}`,
        size: [sx, sy, sz],
        pos: [origin[0], origin[1] + sy * 0.5, origin[2] + i * spacing],
        material: opts.material ?? "wood",
      });
    }
  }

  const names: string[] = [];
  const itemPos = new Map<string, Vec3Tuple>();
  const itemHeight = new Map<string, number>();

  items.forEach((item, idx) => {
    const name = item.name ?? `item_${idx}`;
    const size = item.size ?? [0.4, 1.0, 0.4];
    const shape: ShapeSpec = item.shape ?? { kind: "box", size };
    names.push(name);
    itemPos.set(name, item.pos);
    itemHeight.set(name, size[1]);
    sim.addBody(name, {
      type: "dynamic",
      shape,
      pos: item.pos,
      rot: item.rot,
      material: item.material ?? opts.material ?? "wood",
      mass: item.mass,
      startAsleep,
      group: "topple",
      scale: item.size,
    });
  });

  const targetName = opts.impulseTarget ?? names[0]!;
  const impulse = opts.impulse ?? [0, 0, 12];
  sim.at(triggerAt, (ctx) => {
    if (opts.impulsePoint) {
      ctx.applyImpulse(targetName, impulse, opts.impulsePoint);
    } else {
      const p = itemPos.get(targetName);
      if (p) {
        const h = itemHeight.get(targetName) ?? 1.0;
        ctx.applyImpulse(targetName, impulse, [p[0], p[1] + h * 0.35, p[2]]);
      } else {
        ctx.applyImpulse(targetName, impulse);
      }
    }
  });

  return bakeSim(sim);
}

export async function bakePendulum(opts: PendulumOptions = {}): Promise<PhysicsTrack> {
  const duration = opts.duration ?? 3.5;
  const hz = opts.hz ?? 60;
  const seed = opts.seed ?? 1;
  const name = opts.name ?? "pendulum";
  const jointType = opts.jointType ?? "spherical";
  const pivot = opts.pivot ?? [0, 2.8, 0];
  const length = opts.length ?? 1.2;
  const bobPos: Vec3Tuple = opts.initialPos ?? [pivot[0], pivot[1] - length, pivot[2]];

  const sim = createSim({
    duration,
    hz,
    seed,
    substeps: 4,
    solverIterations: 10,
  });

  sim.addStatic("pivot", {
    shape: { kind: "sphere", radius: 0.05 },
    pos: pivot,
    collisionGroup: 0x0004,
    collisionMask: 0x0000,
  });

  sim.addBody(name, {
    type: "dynamic",
    shape: opts.shape ?? { kind: "sphere", radius: 0.18 },
    pos: bobPos,
    linvel: opts.initialVel,
    material: opts.material ?? "metal",
    mass: opts.mass ?? 4,
    linearDamping: opts.linearDamping ?? 0.1,
    angularDamping: opts.angularDamping ?? 0.3,
  });

  const anchorOnBob: Vec3Tuple = [
    pivot[0] - bobPos[0],
    pivot[1] - bobPos[1],
    pivot[2] - bobPos[2],
  ];

  sim.addJoint("cord", {
    type: jointType,
    bodyA: "pivot",
    bodyB: name,
    anchorA: [0, 0, 0],
    anchorB: anchorOnBob,
    axis: opts.axis ?? [0, 0, 1],
    limits: opts.limits,
    contactsEnabled: false,
  });

  if (opts.pokes) {
    for (const poke of opts.pokes) {
      sim.at(poke.t, (ctx) => {
        const curPos = ctx.bodyPos(name);
        if (!curPos) return;
        const pt: Vec3Tuple | undefined = poke.pointOffset
          ? [
              curPos[0] + poke.pointOffset[0],
              curPos[1] + poke.pointOffset[1],
              curPos[2] + poke.pointOffset[2],
            ]
          : undefined;
        ctx.applyImpulse(name, poke.impulse, pt);
        const mag = Math.hypot(poke.impulse[0], poke.impulse[1], poke.impulse[2]);
        const rb = ctx.body(name);
        const mass = rb ? rb.mass() : 1;
        ctx.emit({
          kind: "custom",
          body: name,
          speed: mag / Math.max(0.01, mass),
          impulse: mag,
          pos: curPos,
          tag: "poke",
        });
      });
    }
  }

  return bakeSim(sim);
}

function estimateHalfHeight(shape: ShapeSpec): number {
  switch (shape.kind) {
    case "box":
    case "roundBox":
      return shape.size[1] * 0.5;
    case "sphere":
      return shape.radius;
    case "cylinder":
    case "capsule":
    case "cone":
      return shape.height * 0.5;
    default:
      return 0.25;
  }
}

export async function bakeBuoyancy(opts: BuoyancyOptions = {}): Promise<PhysicsTrack> {
  const duration = opts.duration ?? 3.5;
  const hz = opts.hz ?? 60;
  const seed = opts.seed ?? 1;
  const name = opts.name ?? "floater";
  const shape: ShapeSpec = opts.shape ?? { kind: "box", size: [0.6, 0.35, 0.8] };
  const bodyDensity = opts.density ?? (opts.material ? MATERIALS[opts.material].density : 420);
  const waterDensity = opts.waterDensity ?? 1000;
  const waterLevel = opts.waterLevel ?? 0;
  const linearDrag = opts.linearDrag ?? 3.5;
  const angularDrag = opts.angularDrag ?? 2.5;
  const waveTorque = opts.waveTorque ?? 0.6;
  const halfHeight = estimateHalfHeight(shape);

  const sim = createSim({
    duration,
    hz,
    seed,
    substeps: 4,
    gravity: [0, -9.81, 0],
  });

  sim.addBody(name, {
    type: "dynamic",
    shape,
    pos: opts.pos ?? [0, 1.8, 0],
    rot: opts.rot,
    linvel: opts.vel ?? [0, 0, 0],
    angvel: opts.angvel ?? [0.4, 0.1, -0.35],
    material: opts.material ?? "wood",
    density: bodyDensity,
  });

  const sampleWater = (x: number, z: number, t: number): number =>
    typeof waterLevel === "function" ? waterLevel(x, z, t) : waterLevel;

  let entered = false;

  sim.onStep((ctx) => {
    const rb = ctx.body(name);
    if (!rb) return;
    rb.resetForces(false);
    rb.resetTorques(false);
    const p = rb.translation();
    const v = rb.linvel();
    const w = rb.angvel();
    const mass = rb.mass();
    const wl = sampleWater(p.x, p.z, ctx.t);
    const depth = wl - (p.y - halfHeight);

    if (depth > 0) {
      const subFrac = Math.max(0, Math.min(1, depth / Math.max(0.02, halfHeight * 2)));
      if (!entered) {
        entered = true;
        const speed = Math.hypot(v.x, v.y, v.z);
        ctx.emit({
          kind: "water_entry",
          body: name,
          speed,
          impulse: mass * speed,
          pos: [p.x, wl, p.z],
        });
      }

      const buoyancyForce = mass * (waterDensity / bodyDensity) * 9.81 * subFrac;
      const dragX = -v.x * linearDrag * mass * subFrac;
      const dragY = -v.y * linearDrag * mass * subFrac;
      const dragZ = -v.z * linearDrag * mass * subFrac;
      rb.addForce({ x: dragX, y: buoyancyForce + dragY, z: dragZ }, true);

      let tx = -w.x * angularDrag * mass * 0.15 * subFrac;
      let ty = -w.y * angularDrag * mass * 0.15 * subFrac;
      let tz = -w.z * angularDrag * mass * 0.15 * subFrac;

      if (typeof waterLevel === "function" && waveTorque > 0) {
        const eps = 0.2;
        const dhdx = (sampleWater(p.x + eps, p.z, ctx.t) - sampleWater(p.x - eps, p.z, ctx.t)) / (2 * eps);
        const dhdz = (sampleWater(p.x, p.z + eps, ctx.t) - sampleWater(p.x, p.z - eps, ctx.t)) / (2 * eps);
        tx += dhdz * waveTorque * mass;
        tz -= dhdx * waveTorque * mass;
      }
      rb.addTorque({ x: tx, y: ty, z: tz }, true);
    }

    if (opts.tether) {
      const a = opts.tether.anchor;
      const dx = p.x - a[0];
      const dz = p.z - a[2];
      const dist = Math.hypot(dx, dz);
      if (dist > opts.tether.maxDistance && dist > 1e-5) {
        const pull = (dist - opts.tether.maxDistance) * (opts.tether.stiffness ?? 25) * mass;
        rb.addForce({ x: (-dx / dist) * pull, y: 0, z: (-dz / dist) * pull }, true);
      }
    }
  });

  return bakeSim(sim);
}
