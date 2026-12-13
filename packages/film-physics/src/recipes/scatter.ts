import { bakeSim, createSim } from "../bake.ts";
import type { MaterialName, PhysicsTrack, Vec3Tuple } from "../types.ts";

export interface ScatterBounds {
  minX?: number;
  maxX?: number;
  minZ?: number;
  maxZ?: number;
  height?: number;
}

export interface ScatterOptions {
  duration?: number;
  hz?: number;
  seed?: number;
  mode?: "blast" | "cone" | "drop";
  count?: number;
  origin?: Vec3Tuple;
  dir?: Vec3Tuple;
  spread?: number;
  speed?: [number, number];
  spin?: number;
  triggerAt?: number;
  stagger?: number;
  shape?: "box" | "sphere" | "mixed";
  sizeRange?: [number, number];
  material?: MaterialName;
  group?: string;
  selfCollide?: boolean;
  bounds?: ScatterBounds;
  floorY?: number;
  restitution?: number;
  friction?: number;
}

export async function bakeScatter(opts: ScatterOptions = {}): Promise<PhysicsTrack> {
  const duration = opts.duration ?? 2.4;
  const hz = opts.hz ?? 60;
  const seed = opts.seed ?? 1;
  const mode = opts.mode ?? "blast";
  const count = opts.count ?? 28;
  const origin = opts.origin ?? [0, 0.5, 0];
  const rawDir = opts.dir ?? [0, 1, 0];
  const dirLen = Math.max(1e-6, Math.hypot(rawDir[0], rawDir[1], rawDir[2]));
  const dir: Vec3Tuple = [rawDir[0] / dirLen, rawDir[1] / dirLen, rawDir[2] / dirLen];
  const spread = opts.spread ?? 0.65;
  const [minSpd, maxSpd] = opts.speed ?? (mode === "drop" ? [0.2, 1.5] : [3.2, 8.5]);
  const spin = opts.spin ?? 10;
  const triggerAt = opts.triggerAt ?? 0;
  const stagger = opts.stagger ?? 0;
  const shapeMode = opts.shape ?? "box";
  const [minSize, maxSize] = opts.sizeRange ?? [0.08, 0.22];
  const material = opts.material ?? "dirt";
  const group = opts.group ?? "debris";
  const selfCollide = opts.selfCollide ?? true;
  const floorY = opts.floorY ?? 0;

  const sim = createSim({
    duration,
    hz,
    seed,
    substeps: 4,
    minImpactSpeed: 0.5,
  });

  sim.addFloor(floorY, {
    material: "concrete",
    collisionGroup: 0x0001,
    collisionMask: 0xffff,
  });

  if (opts.bounds) {
    const bh = opts.bounds.height ?? 6;
    const thickness = 0.4;
    const span = 60;
    if (opts.bounds.minX !== undefined) {
      sim.addStatic("bound_min_x", {
        shape: { kind: "box", size: [thickness, bh, span] },
        pos: [opts.bounds.minX - thickness * 0.5, floorY + bh * 0.5, 0],
        collisionGroup: 0x0001,
        collisionMask: 0xffff,
      });
    }
    if (opts.bounds.maxX !== undefined) {
      sim.addStatic("bound_max_x", {
        shape: { kind: "box", size: [thickness, bh, span] },
        pos: [opts.bounds.maxX + thickness * 0.5, floorY + bh * 0.5, 0],
        collisionGroup: 0x0001,
        collisionMask: 0xffff,
      });
    }
    if (opts.bounds.minZ !== undefined) {
      sim.addStatic("bound_min_z", {
        shape: { kind: "box", size: [span, bh, thickness] },
        pos: [0, floorY + bh * 0.5, opts.bounds.minZ - thickness * 0.5],
        collisionGroup: 0x0001,
        collisionMask: 0xffff,
      });
    }
    if (opts.bounds.maxZ !== undefined) {
      sim.addStatic("bound_max_z", {
        shape: { kind: "box", size: [span, bh, thickness] },
        pos: [0, floorY + bh * 0.5, opts.bounds.maxZ + thickness * 0.5],
        collisionGroup: 0x0001,
        collisionMask: 0xffff,
      });
    }
  }

  for (let i = 0; i < count; i++) {
    const pieceName = `${group}_${i}`;
    const isSphere = shapeMode === "sphere" || (shapeMode === "mixed" && i % 2 === 1);
    const sx = sim.range(minSize, maxSize);
    const sy = isSphere ? sx : sim.range(minSize * 0.6, maxSize);
    const sz = isSphere ? sx : sim.range(minSize * 0.6, maxSize);

    let vx = 0;
    let vy = 0;
    let vz = 0;
    const spd = sim.range(minSpd, maxSpd);

    if (mode === "blast") {
      const theta = sim.range(0, Math.PI * 2);
      const upBias = sim.range(0.25, 0.95);
      const horiz = Math.sqrt(Math.max(0, 1 - upBias * upBias));
      vx = Math.cos(theta) * horiz * spd;
      vy = upBias * spd;
      vz = Math.sin(theta) * horiz * spd;
    } else if (mode === "cone") {
      const rx = dir[0] + sim.range(-spread, spread);
      const ry = dir[1] + sim.range(-spread, spread);
      const rz = dir[2] + sim.range(-spread, spread);
      const rLen = Math.max(1e-6, Math.hypot(rx, ry, rz));
      vx = (rx / rLen) * spd;
      vy = (ry / rLen) * spd;
      vz = (rz / rLen) * spd;
    } else {
      vx = sim.range(-spd, spd);
      vy = sim.range(-0.5, 0.3);
      vz = sim.range(-spd, spd);
    }

    const spawnAt = triggerAt + (count > 1 ? (i / (count - 1)) * stagger : 0);
    const pos: Vec3Tuple = [
      origin[0] + sim.range(-0.18, 0.18),
      origin[1] + sim.range(-0.08, 0.18),
      origin[2] + sim.range(-0.18, 0.18),
    ];

    sim.addBody(pieceName, {
      type: "dynamic",
      shape: isSphere
        ? { kind: "sphere", radius: sx * 0.5 }
        : { kind: "box", size: [sx, sy, sz] },
      pos,
      rot: [sim.range(0, Math.PI * 2), sim.range(0, Math.PI * 2), sim.range(0, Math.PI * 2)],
      linvel: [vx, vy, vz],
      angvel: [sim.range(-spin, spin), sim.range(-spin, spin), sim.range(-spin, spin)],
      material,
      restitution: opts.restitution,
      friction: opts.friction,
      group,
      scale: [sx, sy, sz],
      spawnAt: spawnAt > 0 ? spawnAt : undefined,
      collisionGroup: selfCollide ? 0xffff : 0x0002,
      collisionMask: selfCollide ? 0xffff : 0x0001,
    });
  }

  return bakeSim(sim);
}
