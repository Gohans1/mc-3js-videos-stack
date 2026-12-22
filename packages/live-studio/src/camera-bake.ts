import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { curve, type Key } from "film-kit/curve";
import { CatmullRomCurve3, Vector3 } from "three";
import type * as z from "zod";

import { cameraMotionReport } from "./camera-motion.mjs";
import { CamTimeline, problems, ShotsTimeline } from "./contract.ts";
import { parseFileJson } from "./file-json.ts";
import { atomicWriteSync, withFileLockSync } from "./safe-fs.mjs";
import { compactJson, openTimelineFile } from "./timeline_file.mjs";

type Optics = Partial<Pick<z.infer<typeof CamTimeline>[number], "fstop" | "focus" | "handheld" | "roll">>;
type Lens = { fov?: number; mm?: number };
export type Vec3 = [number, number, number];
export type Pose = { p: Vec3; l: Vec3 } & Lens & Optics;
export type Track = { from: number; to: number; cut: boolean; pose: (t: number) => Pose };
export type Stop = [t: number, p: Vec3, l: Vec3, fov: number] | [t: number, pose: Pose];
export type ShotSpec = [t: number, name: string, what?: string, more?: Record<string, unknown>];

type Timed<T> = { [K in keyof T]: T[K] | [t: number, value: T[K]][] };

type Flight = Timed<Lens & Optics> & {
  from: number;
  to: number;
  path: Vec3[];
  speed?: [t: number, metresPerSecond: number][];
  look: Vec3 | [t: number, l: Vec3][] | ((t: number, p: Vec3, flown: number) => Vec3);
  cut?: boolean;
};

const keyed = (rows: [number, number | number[]][]) =>
  curve(rows.map(([t, v]): Key => ({ t, v })));
const rising = (what: string, rows: [number, ...unknown[]][]) => {
  if (!rows.length || rows.some((row, i) => i && !(row[0] > rows[i - 1]![0])))
    throw new Error(`${what}: times must rise, got ${rows.map((row) => row[0]).join(", ")}`);
};

const EPS = 1e-4;
const OPTICS = { fstop: 0, focus: null, handheld: false, roll: 0 } as const;
const POSE = ["p", "l", "fov", "mm", ...Object.keys(OPTICS)];

const known = (what: string, given: object, names: string[]) => {
  const unknown = Object.keys(given).filter((key) => !names.includes(key));
  if (unknown.length)
    throw new Error(`${what}: a bake cannot carry ${unknown.join(", ")} (only ${names.join(", ")})`);
};
const lensOf = (what: string, given: Record<string, unknown>[]) => {
  const names = new Set(given.flatMap((g) => ["fov", "mm"].filter((key) => g[key] !== undefined)));
  const [name] = names;
  if (names.size !== 1 || given.some((g) => g[name!] === undefined))
    throw new Error(`${what}: give fov everywhere or mm everywhere`);
  return name!;
};

const aperture = (fstop: number) => (fstop > 0 ? 1 / fstop : 0);
const channel = (key: string, rows: [number, unknown][]): ((t: number) => unknown) => {
  if (!rows.every(([, v]) => typeof v === "number" || Array.isArray(v)))
    return (t) => (rows.findLast(([at]) => at <= t + EPS) ?? rows[0]!)[1];
  if (key !== "fstop") return keyed(rows as [number, number | number[]][]);
  const radius = keyed(rows.map(([t, v]) => [t, aperture(v as number)]));
  return (t) => {
    const a = radius(t) as number;
    return a > 1e-6 ? 1 / a : 0;
  };
};
const posed = (channels: [string, (t: number) => unknown][]) => (t: number) =>
  Object.fromEntries(channels.map(([key, at]) => [key, at(t)])) as Pose;

export const stops = (input: Stop[], { cut = false, ...whole }: { cut?: boolean } & Optics = {}): Track => {
  rising("stops", input);
  known("stops", whole, Object.keys(OPTICS));
  const given = input.map((row): Record<string, unknown> => {
    const pose = row.length === 2 ? row[1] : { p: row[1], l: row[2], fov: row[3] };
    known(`stop at ${row[0]} s`, pose, POSE);
    return pose;
  });
  let held: Record<string, unknown> = { ...OPTICS, ...whole };
  const rows = given.map((pose) => (held = { ...held, ...pose }));
  const names = ["p", "l", lensOf("stops", given), ...Object.keys(OPTICS)];
  return {
    from: input[0]![0],
    to: input.at(-1)![0],
    cut,
    pose: posed(
      names.map((key) => [key, channel(key, rows.map((row, i) => [input[i]![0], row[key]]))]),
    ),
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

export const flight = (spec: Flight): Track => {
  known("flight", spec, ["from", "to", "path", "speed", "look", "cut", ...POSE.slice(2)]);
  const { from, to, path, speed, look, cut = false } = spec;
  if (!(to > from) || path.length < 2)
    throw new Error("flight: needs to > from and two or more path points");
  const way = new CatmullRomCurve3(
    path.map((point) => new Vector3(...point)),
    false,
    "centripetal",
  );
  way.arcLengthDivisions = SLICES;
  const length = way.getLength();
  const at = length > 1e-6 ? flown(from, to, speed, length) : () => 0;
  const timedLook = Array.isArray(look) && Array.isArray(look[0]);
  const aim = timedLook ? keyed(look as [number, Vec3][]) : null;
  const set: Record<string, unknown> = { ...OPTICS, ...spec };
  const optics = posed(
    [lensOf("flight", [spec]), ...Object.keys(OPTICS)].map((key) => {
      const v = set[key];
      const timed = Array.isArray(v) && Array.isArray(v[0]);
      return [key, timed ? channel(key, v as [number, unknown][]) : () => v];
    }),
  );
  return {
    from,
    to,
    cut,
    pose: (t) => {
      const d = at(t);
      const p =
        length > 1e-6
          ? (way.getPointAt(Math.min(1, Math.max(0, d / length))).toArray() as Vec3)
          : ([...path[0]!] as Vec3);
      return {
        ...optics(t),
        p,
        l: typeof look === "function" ? look(t, p, d) : aim ? (aim(t) as Vec3) : (look as Vec3),
      };
    },
  };
};

const round = (v: number) => Math.round(v * 1e4) / 1e4;

const rowsOf = (name: string, track: Track, fps: number) => {
  const frames = Math.floor((track.to - track.from) * fps + 1e-6);
  const times = Array.from({ length: frames + 1 }, (_, i) => track.from + i / fps);
  if (track.to - times.at(-1)! > EPS) times.push(track.to);
  return times.map((t, i) => {
    const pose = track.pose(t);
    known(`track "${name}"`, pose, POSE);
    const { p, l, mm, fov, fstop, focus, handheld, roll } = { ...OPTICS, ...pose };
    return {
      id: `${name}-${i}`,
      t: round(t),
      p: p.map(round),
      l: l.map(round),
      ...(mm === undefined ? { fov: round(fov!) } : { mm: round(mm) }),
      fstop: round(fstop),
      focus,
      handheld,
      roll: round(roll),
      motion: "linear",
      ease: "linear",
      wave: 0,
      ...(i === 0 && track.cut ? { cut: true } : {}),
    };
  });
};

type Row = { id: string; t: number; bake?: unknown } & Record<string, unknown>;

const canonical = (value: unknown) =>
  JSON.stringify(value, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).toSorted(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );
const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);
const unmarked = (row: Row): Row => {
  const copy = { ...row };
  delete copy.bake;
  return copy;
};
const hashed = (row: Row) =>
  `${row.id} ${createHash("sha1").update(canonical(row)).digest("base64url").slice(0, 10)}`;
const named = (rows: Row[]) =>
  rows
    .slice(0, 8)
    .map((row) => `${row.id} at ${row.t} s`)
    .join(", ") + (rows.length > 8 ? ` and ${rows.length - 8} more` : "");

const overlay = (was: Row, row: Row) => {
  const base = (was.bake ?? {}) as Record<string, unknown>;
  const merged: Record<string, unknown> = { ...was, bake: row.bake };
  let lost = false;
  for (const key of new Set([...Object.keys(base), ...Object.keys(row)])) {
    if (key === "bake" || same(row[key], base[key])) continue;
    lost ||= !same(was[key], base[key]) && !same(was[key], row[key]);
    if (row[key] === undefined) delete merged[key];
    else merged[key] = row[key];
  }
  return { merged: merged as Row, lost };
};

type Kind = {
  noun: "key" | "shot";
  inside: (t: number) => boolean;
};

const merge = (current: Row[], studio: Set<string>, rows: Row[], { noun, inside }: Kind) => {
  const shot = noun === "shot";
  const mark = shot ? (row: Row) => row : hashed;
  const baked = rows.map((row): Row => ({ ...row, bake: mark(row) }));
  const next = new Set(baked.map((row) => row.id));
  const now = new Map(current.map((row) => [row.id, row]));
  const wrote = (row: Row) =>
    row.bake !== undefined &&
    (next.has(row.id) ||
      (typeof row.bake === "string"
        ? row.bake.startsWith(`${row.id} `)
        : (row.bake as Row).id === row.id));
  const edited = (row: Row) => !same(row.bake, mark(unmarked(row)));

  const others = current.filter((row) => !wrote(row) && !(shot && next.has(row.id)));
  const added = others.filter((row) => !next.has(row.id) && studio.has(row.id));
  const stray = others.filter(
    (row) => next.has(row.id) || (!studio.has(row.id) && inside(row.t)),
  );
  const outside = others.filter((row) => !studio.has(row.id) && !next.has(row.id));
  const clashes = (a: Row, b: Row) => Math.abs(a.t - b.t) < 1e-3;
  const beaten = shot ? added.filter((row) => baked.some((b) => clashes(row, b))) : [];
  const slots = shot ? baked : baked.filter((b) => !added.some((row) => clashes(row, b)));

  const kept: Row[] = [],
    restored: Row[] = [],
    dropped = [...beaten];
  const merged = slots.map((row) => {
    const was = now.get(row.id);
    if (!was) {
      if (studio.has(row.id)) restored.push(row);
      return row;
    }
    if (!shot) {
      if (edited(was) && !same(unmarked(was), unmarked(row))) dropped.push(was);
      return row;
    }
    const over = overlay(was, row);
    if (over.lost) dropped.push(was);
    else if (!same(unmarked(over.merged), unmarked(row))) kept.push(over.merged);
    return over.merged;
  });
  const written = new Set(slots.map((row) => row.id));
  dropped.push(...current.filter((row) => wrote(row) && !written.has(row.id) && edited(row)));

  const stayed = added.filter((row) => !beaten.includes(row));
  const note = (
    [
      [kept, "kept your changes on"],
      [stayed, "kept the Studio-added"],
      [restored, "brought back the deleted"],
    ] as const
  ).flatMap(([list, said]) =>
    list.length ? [`${said} ${list.length} ${noun}(s): ${named(list)}`] : [],
  );
  return {
    rows: [...merged, ...stayed, ...outside].toSorted((a, b) => a.t - b.t),
    stray,
    dropped,
    note,
  };
};

const TEMPLATES = join(import.meta.dirname, "../../../templates");

const isTemplate = (rows: unknown, template: string | undefined, rel: string) => {
  const file = template && join(TEMPLATES, template, rel);
  return Boolean(file && existsSync(file) && same(rows, parseFileJson(readFileSync(file, "utf8"))));
};

type Side = Kind & {
  rel: string;
  schema: typeof CamTimeline | typeof ShotsTimeline;
  baked: Row[];
};

const planTimeline = (film: string, template: string | undefined, side: Side) => {
  const { rel, schema, noun } = side;
  const file = join(film, rel);
  const timeline = openTimelineFile(film, rel, schema);
  const current = timeline.read();
  const studio = new Set(
    timeline
      .collaboration()
      .protected.flatMap((path) => /^\/@([^/]+)$/.exec(path)?.[1] ?? []),
  );
  const untouched = current !== null && isTemplate(current.data, template, rel);
  const found = untouched ? [] : ((current?.data ?? []) as Row[]);
  const { rows, stray, dropped, note } = merge(found, studio, side.baked, side);
  const bad = stray.length
    ? [
        `${rel}: ${stray.length} ${noun}(s) the bake did not write are in its way: ${named(stray)}. Delete them (or the file) and bake again`,
      ]
    : problems(schema, rows, rel);
  const write = () => {
    const said = [
      ...(untouched ? [`${rel}: replaced the template's untouched rows`] : []),
      ...note.map((line) => `${rel}: ${line}`),
    ];
    if (dropped.length) {
      const log = join(film, ".studio/bake-dropped.jsonl");
      mkdirSync(dirname(log), { recursive: true });
      appendFileSync(log, `${JSON.stringify({ at: new Date().toISOString(), file: rel, rows: dropped })}\n`);
      said.push(
        `WARNING ${rel}: DROPPED edits on ${dropped.length} ${noun}(s): ${named(dropped)}. Old rows: .studio/bake-dropped.jsonl`,
      );
    }
    if (!current) atomicWriteSync(file, `${compactJson(rows)}\n`);
    else {
      const result = timeline.write(current.version, rows, { actor: "agent" });
      if (!("version" in result)) throw new Error(`${rel}: ${JSON.stringify(result)}`);
    }
    return { rows, said };
  };
  return { bad, write };
};

const locked = <T>(files: string[], run: () => T): T =>
  files.length ? withFileLockSync(files[0]!, () => locked(files.slice(1), run)) : run();

const shotRows = (shots: ShotSpec[]) => {
  const seen = new Map<string, string>();
  return shots.map(([t, name, what, more]) => {
    const id = `shot-${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "")}`;
    if (seen.has(id))
      throw new Error(`shots "${seen.get(id)}" and "${name}" both give the id ${id}: name each shot apart`);
    seen.set(id, name);
    return { id, t: round(t), name, ...(what ? { what } : {}), ...more };
  });
};

const STEP = 1e-3;
const JOIN_JUMP = 1;

const velocity = (from: Vec3, to: Vec3, seconds: number) =>
  to.map((v, i) => (v - from[i]!) / seconds);

const joins = (order: [string, Track][]) =>
  order.slice(1).flatMap(([name, b], i) => {
    const [before, a] = order[i]!;
    if (b.cut) return [];
    const out = velocity(a.pose(a.to - STEP).p, a.pose(a.to).p, STEP);
    const into = velocity(b.pose(b.from).p, b.pose(b.from + STEP).p, STEP);
    const across =
      b.from - a.to > EPS ? velocity(a.pose(a.to).p, b.pose(b.from).p, b.from - a.to) : null;
    const changes: [number, number[], number[]][] = across
      ? [
          [a.to, out, across],
          [b.from, across, into],
        ]
      : [[b.from, out, into]];
    return changes
      .filter(([, was, is]) => Math.hypot(...is.map((v, k) => v - was[k]!)) > JOIN_JUMP)
      .map(
        ([t, was, is]) =>
          `  JOIN ${t.toFixed(2)}: ${before} to ${name}, the lens goes from ${Math.hypot(...was).toFixed(1)} to ${Math.hypot(...is).toFixed(1)} m/s in one frame`,
      );
  });

export const bakeCamera = (
  tracks: Record<string, Track>,
  { film: folder = process.cwd(), fps = 30, shots = undefined as ShotSpec[] | undefined } = {},
): string[] => {
  const film = resolve(folder);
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
  const config = pkg?.["live-studio"];
  if (!config)
    throw new Error(
      `bakeCamera: ${film} is not a film folder (no "live-studio" in its package.json): run it there or pass { film }`,
    );
  const sides: Side[] = [
    {
      rel: config.camTimeline ?? "src/timeline/cam.json",
      schema: CamTimeline,
      baked,
      noun: "key",
      inside: (t) => order.some(([, track]) => t >= track.from - EPS && t <= track.to + EPS),
    },
    ...(shots
      ? [
          {
            rel: config.shotsTimeline ?? "src/timeline/shots.json",
            schema: ShotsTimeline,
            baked: shotRows(shots),
            noun: "shot" as const,
            inside: () => true,
          },
        ]
      : []),
  ];
  const files = sides.map((side) => join(film, side.rel));
  for (const file of files) mkdirSync(dirname(file), { recursive: true });
  const [cam, listed] = locked(files, () => {
    const plans = sides.map((side) => planTimeline(film, config.template, side));
    const bad = plans.flatMap((plan) => plan.bad);
    if (bad.length) throw new Error(bad.join("; "));
    return plans.map((plan) => plan.write());
  });
  return [
    `${sides[0]!.rel}: ${cam!.rows.length} camera keys, ${order.length} track(s) baked at ${fps} fps`,
    ...cam!.said,
    ...(listed ? [`${sides[1]!.rel}: ${listed.rows.length} shots`, ...listed.said] : []),
    ...cameraMotionReport(cam!.rows, { pkg }),
    ...joins(order),
  ];
};
