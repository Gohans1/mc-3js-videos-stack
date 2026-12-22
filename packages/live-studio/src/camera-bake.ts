import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { curve, type Key } from "film-kit/curve";
import { CatmullRomCurve3, Vector3 } from "three";

import { cameraMotionReport } from "./camera-motion.mjs";
import { CamTimeline, problems, ShotsTimeline } from "./contract.ts";
import { parseFileJson } from "./file-json.ts";
import { equalJson } from "./merge-edits.mjs";
import { atomicWriteSync, withFileLockSync } from "./safe-fs.mjs";
import { compactJson, openTimelineFile } from "./timeline_file.mjs";

export type Vec3 = [number, number, number];
export type Pose = { p: Vec3; l: Vec3; fov: number };
export type Track = { from: number; to: number; cut: boolean; pose: (t: number) => Pose };
export type Stop = [t: number, p: Vec3, l: Vec3, fov: number] | [t: number, pose: Pose];
export type ShotSpec = [t: number, name: string, what?: string, more?: Record<string, unknown>];

type Flight = {
  from: number;
  to: number;
  path: Vec3[];
  speed?: [t: number, metresPerSecond: number][];
  look: Vec3 | [t: number, l: Vec3][] | ((t: number, p: Vec3, flown: number) => Vec3);
  fov: number | [t: number, fov: number][];
  cut?: boolean;
};

const keyed = (rows: [number, number | number[]][]) =>
  curve(rows.map(([t, v]): Key => ({ t, v })));
const rising = (what: string, rows: [number, ...unknown[]][]) => {
  if (!rows.length || rows.some((row, i) => i && !(row[0] > rows[i - 1]![0])))
    throw new Error(`${what}: times must rise, got ${rows.map((row) => row[0]).join(", ")}`);
};

export const stops = (input: Stop[], { cut = false } = {}): Track => {
  rising("stops", input);
  const rows = input.map((row) =>
    row.length === 2
      ? ([row[0], row[1].p, row[1].l, row[1].fov] as const)
      : (row as readonly [number, Vec3, Vec3, number]),
  );
  const p = keyed(rows.map((row) => [row[0], row[1]]));
  const l = keyed(rows.map((row) => [row[0], row[2]]));
  const fov = keyed(rows.map((row) => [row[0], row[3]]));
  return {
    from: rows[0]![0],
    to: rows.at(-1)![0],
    cut,
    pose: (t) => ({ p: p(t) as Vec3, l: l(t) as Vec3, fov: fov(t) as number }),
  };
};

const SLICES = 4000;

const flown = (from: number, to: number, speed: Flight["speed"], length: number) => {
  if (!speed)
    return (t: number) => {
      const u = Math.min(1, Math.max(0, (t - from) / (to - from)));
      return length * u * u * u * (u * (u * 6 - 15) + 10);
    };
  rising("flight speed", speed);
  const v = keyed(speed);
  const dt = (to - from) / SLICES;
  const total = [0];
  for (let i = 0; i < SLICES; i++)
    total.push(total[i]! + Math.max(0, v(from + (i + 0.5) * dt) as number) * dt);
  if (!total[SLICES]) throw new Error("flight speed: zero all along, the lens never moves");
  return (t: number) => {
    const at = Math.min(SLICES, Math.max(0, (t - from) / dt));
    const i = Math.min(SLICES - 1, Math.floor(at));
    const d = total[i]! + (total[i + 1]! - total[i]!) * (at - i);
    return (d / total[SLICES]!) * length;
  };
};

export const flight = ({ from, to, path, speed, look, fov, cut = false }: Flight): Track => {
  if (!(to > from) || path.length < 2)
    throw new Error("flight: needs to > from and two or more path points");
  const way = new CatmullRomCurve3(
    path.map((point) => new Vector3(...point)),
    false,
    "centripetal",
  );
  way.arcLengthDivisions = SLICES;
  const length = way.getLength();
  const at = flown(from, to, speed, length);
  const timedLook = Array.isArray(look) && Array.isArray(look[0]);
  const aim = timedLook ? keyed(look as [number, Vec3][]) : null;
  const lens = Array.isArray(fov) ? keyed(fov) : null;
  return {
    from,
    to,
    cut,
    pose: (t) => {
      const d = at(t);
      const p = way.getPointAt(Math.min(1, Math.max(0, d / length))).toArray() as Vec3;
      return {
        p,
        l: typeof look === "function" ? look(t, p, d) : aim ? (aim(t) as Vec3) : (look as Vec3),
        fov: lens ? (lens(t) as number) : (fov as number),
      };
    },
  };
};

const round = (v: number) => Math.round(v * 1e4) / 1e4;
const EPS = 1e-4;

const rowsOf = (name: string, track: Track, fps: number) => {
  const frames = Math.floor((track.to - track.from) * fps + 1e-6);
  const times = Array.from({ length: frames + 1 }, (_, i) => track.from + i / fps);
  if (track.to - times.at(-1)! > EPS) times.push(track.to);
  return times.map((t, i) => {
    const { p, l, fov } = track.pose(t);
    return {
      id: `${name}-${i}`,
      t: round(t),
      p: p.map(round),
      l: l.map(round),
      fov: round(fov),
      motion: "linear",
      ease: "linear",
      wave: 0,
      ...(i === 0 && track.cut ? { cut: true } : {}),
    };
  });
};

const writeTimeline = (
  film: string,
  rel: string,
  schema: typeof CamTimeline | typeof ShotsTimeline,
  build: (old: any[]) => any[],
) => {
  const file = join(film, rel);
  mkdirSync(dirname(file), { recursive: true });
  const written = withFileLockSync(file, () => {
    const old = existsSync(file) ? (parseFileJson(readFileSync(file, "utf8")) as any[]) : [];
    const rows = build(old).toSorted((a, b) => a.t - b.t);
    const bad = problems(schema, rows, rel);
    if (bad.length) throw new Error(bad.join("; "));
    atomicWriteSync(file, `${compactJson(rows)}\n`);
    return rows;
  });

  const rows = openTimelineFile(film, rel, schema).read()!.data as any[];
  const mine = new Map(written.map((row) => [row.id, row]));
  const after = new Set(rows.map((row) => row.id));
  const retained = [
    ...rows.filter((row) => !equalJson(row, mine.get(row.id))),
    ...written.filter((row) => !after.has(row.id)),
  ];
  const note = retained.length
    ? [
        `${rel}: studio edits kept over the bake in ${retained.length} row(s): ${retained
          .slice(0, 8)
          .map((row) => `${row.id} at ${row.t} s`)
          .join(", ")} (collab write replaces them)`,
      ]
    : [];
  return { rows, note };
};

const shotRows = (shots: ShotSpec[], old: any[]) => {
  const seen = new Map<string, number>();
  const before = new Map(old.map((row) => [row.id, row]));
  return shots.map(([t, name, what, more]) => {
    const slug = `shot-${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "")}`;
    const n = (seen.get(slug) ?? 0) + 1;
    seen.set(slug, n);
    const id = n === 1 ? slug : `${slug}-${n}`;
    return { ...before.get(id), id, t: round(t), name, ...(what ? { what } : {}), ...more };
  });
};

export const bakeCamera = (
  tracks: Record<string, Track>,
  { film = process.cwd(), fps = 30, shots = undefined as ShotSpec[] | undefined } = {},
): string[] => {
  const order = Object.entries(tracks).toSorted(([, a], [, b]) => a.from - b.from);
  if (!order.length) throw new Error("bakeCamera: no tracks");
  const baked = order.flatMap(([name, track], i) => {
    const next = order[i + 1];
    if (next && next[1].from < track.to - EPS)
      throw new Error(`tracks "${name}" and "${next[0]}" overlap at ${next[1].from} s`);
    const rows = rowsOf(name, track, fps);
    const meets = next && !next[1].cut && next[1].from - track.to < EPS;
    return meets ? rows.slice(0, -1) : rows;
  });

  const pkg = parseFileJson(readFileSync(join(film, "package.json"), "utf8")) as any;
  const config = pkg?.["live-studio"] ?? {};
  const owned = new RegExp(
    `^(${Object.keys(tracks)
      .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("|")})-\\d+$`,
  );
  const camFile: string = config.camTimeline ?? "src/timeline/cam.json";
  const cam = writeTimeline(film, camFile, CamTimeline, (old) => [
    ...old.filter(
      (row) =>
        !owned.test(row.id ?? "") &&
        order.every(([, track]) => row.t < track.from - EPS || row.t > track.to + EPS),
    ),
    ...baked,
  ]);
  const shotsFile: string = config.shotsTimeline ?? "src/timeline/shots.json";
  const listed = shots
    ? writeTimeline(film, shotsFile, ShotsTimeline, (old) => shotRows(shots, old))
    : null;
  return [
    `${camFile}: ${cam.rows.length} camera keys, ${order.length} track(s) baked at ${fps} fps`,
    ...cam.note,
    ...(listed ? [`${shotsFile}: ${listed.rows.length} shots`, ...listed.note] : []),
    ...cameraMotionReport(cam.rows, { pkg }),
  ];
};
