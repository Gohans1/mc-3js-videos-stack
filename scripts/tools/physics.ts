import { bakeSim, createSim, mulberry32, type FloorOptions } from "../../packages/film-physics/src/bake.ts";
import type {
  BodySpec,
  MaterialName,
  PhysicsTrack,
  RotInput,
  ShapeSpec,
  StaticSpec,
  Vec3Tuple,
} from "../../packages/film-physics/src/types.ts";

export interface SpawnBatchSpec {
  prefix: string;
  count: number;
  shape: ShapeSpec;
  regionMin: Vec3Tuple;
  regionMax: Vec3Tuple;
  material?: MaterialName;
  spawnInterval?: number;
  startAt?: number;
  linvelMin?: Vec3Tuple;
  linvelMax?: Vec3Tuple;
  angvelSpread?: number;
  scale?: Vec3Tuple;
  seedOffset?: number;
}

export interface PhysicsBakeConfig {
  duration: number;
  hz?: number;
  substeps?: number;
  gravity?: Vec3Tuple;
  seed?: number;
  trimRest?: boolean;
  precision?: number;
  floor?: ({ y?: number } & FloorOptions) | false;
  statics?: Array<{ name: string } & StaticSpec>;
  bodies?: Array<{ name: string } & BodySpec>;
  spawns?: SpawnBatchSpec[];
  meta?: Record<string, unknown>;
}

export function trimSettledPoses(track: PhysicsTrack, eps = 1e-4): PhysicsTrack {
  const outBodies: PhysicsTrack["bodies"] = {};
  for (const [name, body] of Object.entries(track.bodies)) {
    const poses = body.poses;
    const totalSteps = Math.floor(poses.length / 7);
    if (totalSteps <= 2) {
      outBodies[name] = body;
      continue;
    }
    let keepSteps = totalSteps;
    const lastOffset = (totalSteps - 1) * 7;
    while (keepSteps > 2) {
      const prevOffset = (keepSteps - 2) * 7;
      let same = true;
      for (let k = 0; k < 7; k++) {
        if (Math.abs((poses[prevOffset + k] ?? 0) - (poses[lastOffset + k] ?? 0)) > eps) {
          same = false;
          break;
        }
      }
      if (!same) break;
      keepSteps -= 1;
    }
    outBodies[name] = {
      ...body,
      poses: poses.slice(0, keepSteps * 7),
    };
  }
  return {
    ...track,
    bodies: outBodies,
  };
}

function lerpNum(a: number, b: number, u: number): number {
  return a + (b - a) * u;
}

export async function bakePhysicsConfig(
  cfg: PhysicsBakeConfig,
  overrides: { duration?: number; hz?: number; seed?: number; trimRest?: boolean } = {},
): Promise<PhysicsTrack> {
  const duration = overrides.duration ?? cfg.duration;
  const hz = overrides.hz ?? cfg.hz ?? 60;
  const seed = overrides.seed ?? cfg.seed ?? 1;
  const trimRest = overrides.trimRest ?? cfg.trimRest ?? false;

  const sim = createSim({
    duration,
    hz,
    substeps: cfg.substeps,
    gravity: cfg.gravity,
    seed,
    trimRest,
    precision: cfg.precision,
    meta: cfg.meta,
  });

  if (cfg.floor !== false) {
    const floorOpts = cfg.floor ?? {};
    sim.addFloor(floorOpts.y ?? 0, floorOpts);
  }

  for (const s of cfg.statics ?? []) {
    const { name, ...spec } = s;
    sim.addStatic(name, spec);
  }

  for (const b of cfg.bodies ?? []) {
    const { name, ...spec } = b;
    sim.addBody(name, spec);
  }

  for (const batch of cfg.spawns ?? []) {
    const rand = mulberry32(seed + (batch.seedOffset ?? 0));
    const count = Math.max(0, Math.floor(batch.count));
    const interval = batch.spawnInterval ?? 0;
    const baseStart = batch.startAt ?? 0;
    for (let i = 0; i < count; i++) {
      const pos: Vec3Tuple = [
        lerpNum(batch.regionMin[0], batch.regionMax[0], rand()),
        lerpNum(batch.regionMin[1], batch.regionMax[1], rand()),
        lerpNum(batch.regionMin[2], batch.regionMax[2], rand()),
      ];
      const rot: RotInput = [rand() * Math.PI * 2, rand() * Math.PI * 2, rand() * Math.PI * 2];
      const linvel: Vec3Tuple | undefined =
        batch.linvelMin && batch.linvelMax
          ? [
              lerpNum(batch.linvelMin[0], batch.linvelMax[0], rand()),
              lerpNum(batch.linvelMin[1], batch.linvelMax[1], rand()),
              lerpNum(batch.linvelMin[2], batch.linvelMax[2], rand()),
            ]
          : undefined;
      const spread = batch.angvelSpread ?? 0;
      const angvel: Vec3Tuple | undefined =
        spread > 0
          ? [(rand() * 2 - 1) * spread, (rand() * 2 - 1) * spread, (rand() * 2 - 1) * spread]
          : undefined;
      sim.addBody(`${batch.prefix}_${String(i).padStart(3, "0")}`, {
        shape: batch.shape,
        material: batch.material,
        pos,
        rot,
        linvel,
        angvel,
        scale: batch.scale,
        spawnAt: baseStart + i * interval,
      });
    }
  }

  const track = await bakeSim(sim);
  return trimRest ? trimSettledPoses(track) : track;
}
