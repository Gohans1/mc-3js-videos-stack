import { createHash } from "node:crypto";

import { curve, type Value } from "film-kit/curve";

export const round = (v: number) => Math.round(v * 1e4) / 1e4;

export type Row = { id: string; t: number; bake?: unknown } & Record<string, unknown>;

export const canonical = (value: unknown) =>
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
export const named = (rows: Row[]) =>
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

export type Kind = {
  noun: "key" | "shot";
  inside: (t: number) => boolean;
};

const BEND = 1;
const BENT = ["p", "l", "fov", "mm", "roll"] as const;

const plus = (a: Value, b: Value, k = 1): Value =>
  Array.isArray(a) ? a.map((v, i) => v + k * (b as number[])[i]!) : a + k * (b as number);

const rendered = (row: Row) => Boolean(row.cut) || !row.muted;
const clashes = (a: Row, b: Row) => Math.abs(a.t - b.t) < 1e-3;

const lensOrPose = ["p", "l", "fov", "mm"] as const;
const reframes = (rows: Row[], tail: Row) => {
  const before = rows.findLast((row) => row.t <= tail.t + 1e-3),
    after = rows.find((row) => row.t >= tail.t - 1e-3);
  if (!before || !after) return false;
  const u = after.t > before.t ? Math.min(1, Math.max(0, (tail.t - before.t) / (after.t - before.t))) : 0;
  return lensOrPose.some((channel) => {
    const a = before[channel] as Value | undefined,
      b = after[channel] as Value | undefined,
      given = tail[channel];
    if (a === undefined || b === undefined || (typeof given !== "number" && !Array.isArray(given)))
      return false;
    const off = plus(given as Value, plus(a, plus(b, a, -1), u), -1);
    return [off].flat().some((v) => Math.abs(v) > (channel === "p" || channel === "l" ? 0.05 : 0.5));
  });
};

const bend = (rows: Row[], pulls: Row[], splits: number[]) => {
  let cuts = 0;
  const scripted = rows.map((row) => (cuts += row.cut ? 1 : 0));
  const split = (t: number) => splits.filter((at) => at <= t).length;
  const runs = rows.map((row, i) => scripted[i]! + split(row.t));
  const home = pulls.map(
    (pull) => (scripted[rows.findLastIndex((row) => row.t <= pull.t)] ?? 0) + split(pull.t),
  );
  const bent = rows.map((row) => ({ ...row }));
  const stiff = new Set<Row>();
  for (const run of new Set(home)) {
    const part = bent.filter((_, i) => runs[i] === run);
    const own = pulls.filter((_, i) => home[i] === run).toSorted((a, b) => a.t - b.t);
    for (const channel of BENT) {
      const held = part.filter((row) => row[channel] !== undefined);
      if (!held.length) continue;
      const followed = own.filter((pull) => {
        const given = typeof pull[channel] === "number" || Array.isArray(pull[channel]);
        if (!given && channel !== "roll") stiff.add(pull);
        return given;
      });
      if (!followed.length) continue;
      const base = curve(held.map((row) => ({ t: row.t, v: row[channel] as Value, linear: true })));
      const near = (a: Row, b?: Row) => b !== undefined && Math.abs(a.t - b.t) <= 2 * BEND;
      const pulled = curve(
        followed.flatMap((pull, i) => {
          const v = plus(pull[channel] as Value, base(pull.t), -1);
          const still = plus(v, v, -1);
          return [
            ...(near(pull, followed[i - 1]) ? [] : [{ t: pull.t - BEND, v: still }]),
            { t: pull.t, v },
            ...(near(pull, followed[i + 1]) ? [] : [{ t: pull.t + BEND, v: still }]),
          ];
        }),
      );
      for (const row of held) {
        const v = plus(row[channel] as Value, pulled(row.t));
        row[channel] = Array.isArray(v) ? v.map(round) : round(v);
      }
    }
  }
  return { bent, stiff: [...stiff] };
};

export const merge = (current: Row[], studio: Set<string>, rows: Row[], { noun, inside }: Kind) => {
  const shot = noun === "shot";
  const mark = shot ? (row: Row) => row : hashed;
  const next = new Set(rows.map((row) => row.id));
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
  const scripted = shot ? rows : rows.filter((row) => row.cut);
  const lost = added.filter((row) => (shot || rendered(row)) && scripted.some((b) => clashes(row, b)));
  const lostTails = new Set(lost.filter((row) => row.cut).map((row) => row.tailId));
  const beaten = added.filter((row) => lost.includes(row) || lostTails.has(row.id));
  const stayed = added.filter((row) => !beaten.includes(row));
  const cuts = shot ? [] : stayed.filter((row) => row.cut);
  const tails = new Set(cuts.map((row) => row.tailId));
  const pulls = shot
    ? []
    : stayed.filter((row) => inside(row.t) && rendered(row) && !row.cut && !tails.has(row.id));
  const { bent, stiff } = bend(
    rows,
    pulls,
    cuts.map((row) => row.t),
  );
  const flashes = cuts
    .filter((row) => inside(row.t))
    .map((cut) => ({ cut, tail: stayed.find((row) => row.id === cut.tailId) }));
  const reframed = flashes.flatMap(({ tail }) => (tail && reframes(rows, tail) ? [tail] : []));
  const baked = bent.map((row): Row => ({ ...row, bake: mark(row) }));
  const stray = others.filter(
    (row) => next.has(row.id) || (!studio.has(row.id) && inside(row.t)),
  );
  const outside = others.filter((row) => !studio.has(row.id) && !next.has(row.id));
  const slots = shot
    ? baked
    : baked.filter((b) => !stayed.some((row) => rendered(row) && clashes(row, b)));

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

  const note = (
    [
      [kept, "kept your changes on"],
      [stayed, "kept the Studio-added"],
      [pulls, `bent the baked move ${BEND} s either side of the Studio-added`],
      [restored, "brought back the deleted"],
      [outside, "left in place outside the tracks' spans"],
    ] as const
  ).flatMap(([list, said]) =>
    list.length ? [`${said} ${list.length} ${noun}(s): ${named(list)}`] : [],
  );
  return {
    rows: [...merged, ...stayed, ...outside].toSorted((a, b) => a.t - b.t),
    stray,
    dropped,
    note,
    stiff,
    flashes,
    reframed,
  };
};
