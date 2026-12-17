import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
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

const HELP = `bake-physics.ts — Deterministic Rapier rigid-body bake -> seekable JSON track

Usage:
  bun run scripts/tools/bake-physics.ts --config sim.json --out physics-track.json
  bun run scripts/tools/bake-physics.ts --config sim.json --out track.json --seed 7 --hz 60
  bun run scripts/tools/bake-physics.ts --help

Options:
  --config FILE     JSON physics specification (duration, floor, statics, bodies, spawns)
  --out FILE        Output seekable PhysicsTrack JSON path
  --duration SEC    Override config duration in seconds
  --hz N            Override sample rate (default: config.hz || 60)
  --seed N          Override deterministic PRNG seed
  --trim-rest       Trim settled trailing identical body poses
  --compact         Round poses tightly for smaller timeline JSON
  -h, --help        Show this help text

Config schema (JSON):
  {
    "duration": 4.0,
    "hz": 60,
    "seed": 42,
    "gravity": [0, -9.81, 0],
    "floor": { "y": 0, "material": "concrete" },
    "statics": [{ "name": "table", "shape": { "kind": "box", "size": [1, 0.1, 1] }, "pos": [0, 0.8, 0] }],
    "bodies": [{ "name": "crate", "shape": { "kind": "box", "size": [0.2, 0.2, 0.2] }, "pos": [0, 2, 0] }],
    "spawns": [{ "prefix": "shell", "count": 12, "shape": { "kind": "capsule", "height": 0.04, "radius": 0.01 }, "regionMin": [-0.2, 1.2, -0.2], "regionMax": [0.2, 1.8, 0.2], "spawnInterval": 0.04 }]
  }
`;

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

export function parseCliArgs(argv: string[]) {
  if (argv.includes("-h") || argv.includes("--help") || argv.length === 0) {
    return { help: true as const };
  }
  let configPath: string | null = null;
  let outPath: string | null = null;
  let duration: number | undefined;
  let hz: number | undefined;
  let seed: number | undefined;
  let trimRest = false;
  let compact = false;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--config" && argv[i + 1]) {
      configPath = argv[++i]!;
    } else if (a === "--out" && argv[i + 1]) {
      outPath = argv[++i]!;
    } else if (a === "--duration" && argv[i + 1]) {
      duration = Number(argv[++i]!);
    } else if (a === "--hz" && argv[i + 1]) {
      hz = Number(argv[++i]!);
    } else if (a === "--seed" && argv[i + 1]) {
      seed = Number(argv[++i]!);
    } else if (a === "--trim-rest") {
      trimRest = true;
    } else if (a === "--compact") {
      compact = true;
    } else {
      throw new Error(`unknown option: ${a}`);
    }
  }
  if (!configPath) throw new Error("--config is required");
  return { help: false as const, configPath, outPath, duration, hz, seed, trimRest, compact };
}

async function runCli(argv: string[]): Promise<number> {
  const parsed = parseCliArgs(argv);
  if (parsed.help) {
    process.stdout.write(HELP);
    return 0;
  }
  const cfg = JSON.parse(readFileSync(resolve(parsed.configPath), "utf8")) as PhysicsBakeConfig;
  const track = await bakePhysicsConfig(cfg, {
    duration: parsed.duration,
    hz: parsed.hz,
    seed: parsed.seed,
    trimRest: parsed.trimRest,
  });
  const text = parsed.compact ? JSON.stringify(track) : `${JSON.stringify(track, null, 2)}\n`;
  if (parsed.outPath) {
    const absOut = resolve(parsed.outPath);
    mkdirSync(dirname(absOut), { recursive: true });
    writeFileSync(absOut, text, "utf8");
  }
  process.stdout.write(
    `${JSON.stringify({
      bodies: Object.keys(track.bodies).length,
      frames: track.frames,
      hz: track.hz,
      events: track.events.length,
      out: parsed.outPath ? resolve(parsed.outPath) : null,
    })}\n`,
  );
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runCli(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
      process.exit(1);
    },
  );
}
