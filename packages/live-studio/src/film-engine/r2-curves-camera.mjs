import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";

import { normalizeLightsDoc } from "film-stage/lights-meta";

import { keyRows, rowAt } from "../contract-keys.ts";
import { isPlainObject, OpError, stripBom, UsageError } from "./args.mjs";
import { CURVE_MODES, resolveCurveMode, sortCamKeys, sortShots } from "./cam-shots.mjs";
import { resolveDocName } from "./registry.mjs";

const round3 = (n) => Math.round(n * 1000) / 1000 + 0;
const round4 = (n) => Math.round(n * 10_000) / 10_000 + 0;
const round6 = (n) => Math.round(n * 1_000_000) / 1_000_000 + 0;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

const MAX_MOVE_KEYS = 4096;
const LOCK_MARGIN = 0.001;
const FFMPEG_CUT_TIMEOUT_MS = 60_000;

const vecSub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vecAdd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const vecScale = (v, s) => [v[0] * s, v[1] * s, v[2] * s];
const vecDot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vecLen = (v) => Math.hypot(v[0], v[1], v[2]);
const vecRound = (v) => [round4(v[0]), round4(v[1]), round4(v[2])];

const isVec3 = (v) =>
  Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === "number" && Number.isFinite(x));

const evalCubic3d = (p0, c1, c2, p3, t) => {
  const u = 1 - t;
  const b0 = u * u * u;
  const b1 = 3 * u * u * t;
  const b2 = 3 * u * t * t;
  const b3 = t * t * t;
  return [
    b0 * p0[0] + b1 * c1[0] + b2 * c2[0] + b3 * p3[0],
    b0 * p0[1] + b1 * c1[1] + b2 * c2[1] + b3 * p3[1],
    b0 * p0[2] + b1 * c1[2] + b2 * c2[2] + b3 * p3[2],
  ];
};

export const catmullTangents3d = (points, tension = 1) => {
  const n = points.length;
  if (n === 0) return [];
  if (n === 1) return [{ inHandle: [0, 0, 0], outHandle: [0, 0, 0] }];
  const factor = (Number.isFinite(tension) ? tension : 1) / 6;
  const out = [];
  for (let i = 0; i < n; i++) {
    let dir;
    if (i === 0) {
      dir = vecScale(vecSub(points[1], points[0]), factor * 2);
    } else if (i === n - 1) {
      dir = vecScale(vecSub(points[n - 1], points[n - 2]), factor * 2);
    } else {
      dir = vecScale(vecSub(points[i + 1], points[i - 1]), factor);
    }
    out.push({
      inHandle: vecRound(vecScale(dir, -1)),
      outHandle: vecRound(dir),
    });
  }
  return out;
};

export const filletPath3d = (points, { radius, segments = 4 } = {}) => {
  const n = points.length;
  if (n < 3) {
    return { points: points.map(vecRound), fillets: [] };
  }
  const segs = clamp(Math.trunc(segments || 4), 2, 16);
  const out = [vecRound(points[0])];
  const fillets = [];

  for (let i = 1; i < n - 1; i++) {
    const prev = points[i - 1];
    const cur = points[i];
    const next = points[i + 1];
    const a = vecSub(cur, prev);
    const b = vecSub(next, cur);
    const la = vecLen(a);
    const lb = vecLen(b);
    if (la <= 1e-9 || lb <= 1e-9 || !Number.isFinite(radius) || radius <= 0) {
      out.push(vecRound(cur));
      continue;
    }
    const u = vecScale(a, 1 / la);
    const w = vecScale(b, 1 / lb);
    const phi = Math.acos(clamp(vecDot(u, w), -1, 1));
    if (phi <= 1e-6 || phi >= Math.PI - 1e-6) {
      out.push(vecRound(cur));
      continue;
    }
    const tanHalf = Math.tan(phi / 2);
    const d = Math.min(radius * tanHalf, la / 2, lb / 2);
    const r = d / tanHalf;
    const h = (4 / 3) * Math.tan(phi / 4) * r;
    const entry = vecSub(cur, vecScale(u, d));
    const exit = vecAdd(cur, vecScale(w, d));
    const c1 = vecAdd(entry, vecScale(u, h));
    const c2 = vecSub(exit, vecScale(w, h));
    for (let s = 0; s <= segs; s++) {
      out.push(vecRound(evalCubic3d(entry, c1, c2, exit, s / segs)));
    }
    fillets.push({
      cornerIndex: i,
      entry: vecRound(entry),
      c1: vecRound(c1),
      c2: vecRound(c2),
      exit: vecRound(exit),
      radiusUsed: round4(r),
      handleLength: round4(h),
      turnDeg: round3((phi * 180) / Math.PI),
    });
  }

  out.push(vecRound(points[n - 1]));
  return { points: out, fillets };
};

const subdivideCatmull3d = (points, { tension = 1, segments = 4 } = {}) => {
  const n = points.length;
  if (n < 3) return points.map(vecRound);
  const segs = clamp(Math.trunc(segments || 4), 2, 16);
  const handles = catmullTangents3d(points, tension);
  const out = [vecRound(points[0])];
  for (let i = 0; i < n - 1; i++) {
    const p0 = points[i];
    const p3 = points[i + 1];
    const c1 = vecAdd(p0, handles[i].outHandle);
    const c2 = vecAdd(p3, handles[i + 1].inHandle);
    for (let s = 1; s <= segs; s++) {
      out.push(vecRound(evalCubic3d(p0, c1, c2, p3, s / segs)));
    }
  }
  return out;
};

const setAtRowPath = (docData, path, value) => {
  if (!path.length) return value;
  const copy = Array.isArray(docData) ? [...docData] : { ...docData };
  let cur = copy;
  for (let i = 0; i < path.length - 1; i++) {
    const seg = path[i];
    cur[seg] = Array.isArray(cur[seg]) ? [...cur[seg]] : { ...cur[seg] };
    cur = cur[seg];
  }
  cur[path.at(-1)] = value;
  return copy;
};

const parsePathSpec = (spec) => {
  if (Array.isArray(spec)) return spec.map(String);
  if (typeof spec === "string" && spec.trim()) return spec.trim().split(".");
  return null;
};

const isTimedKeyframeDoc = (canonical) =>
  canonical === "cam" || canonical === "lights" || canonical.startsWith("keys/");

const extractLaneRows = (canonical, docData, rawPath) => {
  if (!isTimedKeyframeDoc(canonical)) {
    throw new UsageError(
      `Document "${canonical}" is not a timed keyframe lane (expected cam, lights, or keys/*)`,
    );
  }
  if (canonical === "cam") {
    return {
      path: [],
      laneKey: "cam",
      rows: Array.isArray(docData) ? docData : [],
      sort: sortCamKeys,
      rebuild: (_orig, nextRows) => nextRows,
    };
  }
  if (canonical === "lights") {
    const norm = normalizeLightsDoc(docData);
    return {
      path: Array.isArray(docData) ? [] : ["keys"],
      laneKey: "lights",
      rows: norm.keys,
      sort: (arr) => [...arr].sort((a, b) => a.t - b.t || Number(!!a.cut) - Number(!!b.cut)),
      rebuild: (orig, nextRows) => (Array.isArray(orig) ? nextRows : { ...orig, keys: nextRows }),
    };
  }
  let path = parsePathSpec(rawPath);
  if (!path) {
    const rows = keyRows(docData);
    if (rows.length === 1) path = rows[0];
    else if (!rows.length && isPlainObject(docData)) {
      const ks = Object.keys(docData);
      if (ks.length === 1 && Array.isArray(docData[ks[0]])) path = [ks[0]];
    }
    if (!path) {
      throw new UsageError(
        `Specify path for ${canonical} (available: ${rows.map((r) => r.join(".")).join(", ") || "none"})`,
      );
    }
  }
  const arr = rowAt(docData, path);
  if (!Array.isArray(arr)) {
    throw new OpError(`Key row "${path.join(".")}" not found in ${canonical}`, "NOT_FOUND");
  }
  return {
    path,
    laneKey: `${canonical}:${path.join(".")}`,
    rows: arr,
    sort: (list) => [...list].sort((a, b) => a.t - b.t),
    rebuild: (orig, nextRows) => setAtRowPath(orig, path, nextRows),
  };
};

const resolveKeyIndexInLane = async (rows, target, ctx, clock) => {
  if (target.id !== undefined) {
    const idx = rows.findIndex((r) => r.id === target.id);
    if (idx < 0) throw new OpError(`Keyframe "${target.id}" not found`, "NOT_FOUND");
    return idx;
  }
  if (target.index !== undefined) {
    if (!Number.isInteger(target.index) || target.index < 0 || target.index >= rows.length) {
      throw new OpError(`Keyframe index ${target.index} out of bounds`, "NOT_FOUND");
    }
    return target.index;
  }
  if (target.at !== undefined) {
    const t = await ctx.resolveTime(target.at, clock ?? "scene");
    const idx = rows.findIndex((r) => Math.abs((r.t ?? 0) - t) < 1e-4);
    if (idx >= 0) return idx;
    throw new OpError(`No keyframe at t=${t}`, "NOT_FOUND");
  }
  throw new UsageError("Each target must specify id, index, or at");
};

const filterMinSceneCuts = (rawCuts, minSceneSec = 0.4) => {
  const minGap = Number.isFinite(minSceneSec) && minSceneSec > 0 ? minSceneSec : 0;
  const sorted = [...rawCuts]
    .filter((c) => Number.isFinite(c.t) && c.t > 1e-6)
    .sort((a, b) => a.t - b.t);
  const kept = [];
  let lastT = 0;
  for (const cut of sorted) {
    if (cut.t - lastT + 1e-6 < minGap) continue;
    kept.push({ t: round6(cut.t), ...(cut.score !== undefined ? { score: round3(cut.score) } : {}) });
    lastT = cut.t;
  }
  return kept;
};

export const parseFfmpegScdetOutput = (stderrText, minSceneSec = 0.4) => {
  const cuts = [];
  const text = String(stderrText ?? "");
  const scdetRe = /lavfi\.scd\.score:\s*([\d.]+)\s*,\s*lavfi\.scd\.time:\s*([\d.]+)/g;
  let m;
  while ((m = scdetRe.exec(text)) !== null) {
    const score = Number(m[1]);
    const t = Number(m[2]);
    if (Number.isFinite(t)) cuts.push({ t, score: Number.isFinite(score) ? score : undefined });
  }
  if (!cuts.length) {
    const ptsRe = /pts_time:\s*([\d.]+)/g;
    while ((m = ptsRe.exec(text)) !== null) {
      const t = Number(m[1]);
      if (Number.isFinite(t)) cuts.push({ t });
    }
  }
  return filterMinSceneCuts(cuts, minSceneSec);
};

export const parseScenesJson = (data, minSceneSec = 0.4) => {
  if (!isPlainObject(data)) {
    throw new UsageError("scenesJson must contain a JSON object");
  }
  const raw = [];
  if (Array.isArray(data.cutsSeconds)) {
    for (const t of data.cutsSeconds) {
      const n = Number(t);
      if (Number.isFinite(n)) raw.push({ t: n });
    }
  } else if (Array.isArray(data.scenes)) {
    for (let i = 1; i < data.scenes.length; i++) {
      const s = data.scenes[i];
      const n = Number(s?.startSeconds ?? s?.start ?? s?.t);
      if (Number.isFinite(n)) raw.push({ t: n });
    }
  } else {
    throw new UsageError('scenesJson must contain "cutsSeconds" or "scenes"');
  }
  return filterMinSceneCuts(raw, minSceneSec);
};

export const registerR2CurvesCameraCommands = (registry) => {
  registry.register({
    id: "keys.moveMany",
    namespace: "keys",
    summary:
      "Collision-safe clamped atomic multi-keyframe move across cam, lights, and keys/* preserving relative spacing",
    effect: "write",
    params: {
      targets: { type: "array", required: true },
      delta: { type: "number", required: true },
      clamp: { type: "boolean", default: true },
      minTime: { type: "number", default: 0 },
      maxTime: { type: "number" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      if (!Array.isArray(params.targets) || params.targets.length === 0 || params.targets.length > MAX_MOVE_KEYS) {
        throw new UsageError(`keys.moveMany targets must have between 1 and ${MAX_MOVE_KEYS} items`);
      }
      if (!Number.isFinite(params.delta)) {
        throw new UsageError("keys.moveMany delta must be a finite number");
      }
      if (!Number.isFinite(params.minTime) || params.minTime < 0) {
        throw new UsageError("keys.moveMany minTime must be a non-negative finite number");
      }
      if (params.maxTime !== undefined && (!Number.isFinite(params.maxTime) || params.maxTime < params.minTime)) {
        throw new UsageError("keys.moveMany maxTime must be >= minTime");
      }

      const docsCache = new Map();
      const lanesMap = new Map();
      const resolvedTargets = [];
      const uniqueRefSet = new Set();

      for (const rawTarget of params.targets) {
        if (!isPlainObject(rawTarget) || typeof rawTarget.doc !== "string" || !rawTarget.doc.trim()) {
          throw new UsageError('Each target in keys.moveMany requires a string "doc"');
        }
        const canonical = resolveDocName(rawTarget.doc, ctx.projectDir);
        if (!docsCache.has(canonical)) {
          const got = await ctx.readOrDefault(canonical);
          docsCache.set(canonical, { version: got.version, data: structuredClone(got.data) });
        }
        const docEntry = docsCache.get(canonical);
        const pathSpec = rawTarget.path ?? rawTarget.row ?? rawTarget.actor;
        const laneInfo = extractLaneRows(canonical, docEntry.data, pathSpec);
        if (!lanesMap.has(laneInfo.laneKey)) {
          lanesMap.set(laneInfo.laneKey, {
            canonical,
            ...laneInfo,
            selectedIndices: new Set(),
          });
        }
        const lane = lanesMap.get(laneInfo.laneKey);
        const idx = await resolveKeyIndexInLane(lane.rows, rawTarget, ctx, params.clock);
        const refId = `${lane.laneKey}#${idx}`;
        if (uniqueRefSet.has(refId)) {
          throw new UsageError(`Duplicate keyframe reference in keys.moveMany: ${refId}`);
        }
        uniqueRefSet.add(refId);
        const keyObj = lane.rows[idx];
        if (typeof keyObj?.t !== "number" || !Number.isFinite(keyObj.t)) {
          throw new UsageError(
            `Target keyframe ${keyObj?.id ?? idx} in ${lane.laneKey} has no finite numeric time "t"`,
          );
        }
        if (keyObj?.locked === true) {
          throw new OpError(
            `Keyframe ${keyObj.id ?? idx} in ${lane.laneKey} is locked and cannot be moved`,
            "LOCKED",
          );
        }
        lane.selectedIndices.add(idx);
        resolvedTargets.push({
          laneKey: lane.laneKey,
          canonical,
          path: lane.path.join("."),
          index: idx,
          id: keyObj.id ?? null,
          fromT: keyObj.t,
        });
      }

      let low = -Infinity;
      let high = Infinity;
      for (const tInfo of resolvedTargets) {
        const lane = lanesMap.get(tInfo.laneKey);
        const curT = tInfo.fromT;
        low = Math.max(low, params.minTime - curT);
        if (params.maxTime !== undefined) {
          high = Math.min(high, params.maxTime - curT);
        }
        for (let i = 0; i < lane.rows.length; i++) {
          if (lane.selectedIndices.has(i)) continue;
          const other = lane.rows[i];
          if (other?.locked !== true || typeof other.t !== "number" || !Number.isFinite(other.t)) continue;
          if (other.t < curT - 1e-9) {
            low = Math.max(low, Math.min(0, other.t + LOCK_MARGIN - curT));
          } else if (other.t > curT + 1e-9) {
            high = Math.min(high, Math.max(0, other.t - LOCK_MARGIN - curT));
          }
        }
      }

      if (low > high + 1e-9) {
        throw new OpError("Selected keyframes have no common movable range", "NO_RANGE");
      }
      if (!params.clamp && (params.delta < low - 1e-9 || params.delta > high + 1e-9)) {
        throw new OpError(
          `Delta ${params.delta} exceeds movable bounds [${round6(low)}, ${round6(high)}]`,
          "OUT_OF_BOUNDS",
        );
      }
      const appliedDelta = round6(clamp(params.delta, low, high));
      const clamped = Math.abs(appliedDelta - params.delta) > 1e-9;

      if (Math.abs(appliedDelta) < 1e-9) {
        return {
          changed: [],
          result: {
            requestedDelta: params.delta,
            appliedDelta: 0,
            clamped,
            movedCount: 0,
            moved: resolvedTargets.map((t) => ({ ...t, toT: t.fromT })),
          },
        };
      }

      const touchedDocs = new Set();
      for (const lane of lanesMap.values()) {
        const docEntry = docsCache.get(lane.canonical);
        const curLane = extractLaneRows(lane.canonical, docEntry.data, lane.path.length ? lane.path : undefined);
        const stay = [];
        const moved = [];
        for (let i = 0; i < curLane.rows.length; i++) {
          const item = curLane.rows[i];
          if (lane.selectedIndices.has(i)) {
            moved.push({ ...structuredClone(item), t: round6(item.t + appliedDelta) });
          } else {
            stay.push(item);
          }
        }
        const combined = curLane.sort([...stay, ...moved]);
        docEntry.data = curLane.rebuild(docEntry.data, combined);
        touchedDocs.add(lane.canonical);
      }

      const changed = [...touchedDocs];
      for (const docName of changed) {
        const entry = docsCache.get(docName);
        await ctx.write(docName, entry.version, entry.data);
      }

      return {
        changed,
        result: {
          requestedDelta: params.delta,
          appliedDelta,
          clamped,
          movedCount: resolvedTargets.length,
          moved: resolvedTargets.map((t) => ({ ...t, toT: round6(t.fromT + appliedDelta) })),
        },
      };
    },
  });

  registry.register({
    id: "keys.interp",
    namespace: "keys",
    summary:
      "Set interpolation mode (linear|hold|autoBezier|continuousBezier|cubic), ease, and handle influences on keyframes in cam, lights, or keys/*",
    effect: "write",
    params: {
      doc: { type: "string", required: true },
      path: { type: ["string", "array"] },
      row: { type: ["string", "array"] },
      actor: { type: "string" },
      ids: { type: "array" },
      indices: { type: "array" },
      from: { type: "time" },
      to: { type: "time" },
      all: { type: "boolean", default: false },
      mode: { type: "string", enum: CURVE_MODES },
      ease: { type: ["string", "array"] },
      inInfluence: { type: "number" },
      outInfluence: { type: "number" },
      matchSpeed: { type: "boolean" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const canonical = resolveDocName(params.doc, ctx.projectDir);
      const got = await ctx.readOrDefault(canonical);
      const dataCopy = structuredClone(got.data);
      const lane = extractLaneRows(canonical, dataCopy, params.path ?? params.row ?? params.actor);
      const resolved = resolveCurveMode(params);
      if (
        resolved.ease === undefined &&
        resolved.motion === undefined &&
        resolved.matchSpeed === undefined &&
        params.matchSpeed === undefined
      ) {
        throw new UsageError("Specify mode, ease, inInfluence, outInfluence, or matchSpeed");
      }

      const idxSet = new Set();
      const hasSelector =
        params.ids !== undefined ||
        params.indices !== undefined ||
        params.from !== undefined ||
        params.to !== undefined ||
        params.all === true;
      if (!hasSelector) {
        throw new UsageError("Specify ids, indices, from+to, or all=true");
      }

      if (params.all === true) {
        for (let i = 0; i < lane.rows.length; i++) idxSet.add(i);
      }
      if (Array.isArray(params.ids)) {
        for (const id of params.ids) {
          const idx = lane.rows.findIndex((r) => r.id === id);
          if (idx < 0) throw new OpError(`Key "${id}" not found in ${lane.laneKey}`, "NOT_FOUND");
          idxSet.add(idx);
        }
      }
      if (Array.isArray(params.indices)) {
        for (const index of params.indices) {
          if (!Number.isInteger(index) || index < 0 || index >= lane.rows.length) {
            throw new OpError(`Key index ${index} out of bounds in ${lane.laneKey}`, "NOT_FOUND");
          }
          idxSet.add(index);
        }
      }
      if (params.from !== undefined || params.to !== undefined) {
        const from =
          params.from !== undefined ? await ctx.resolveTime(params.from, params.clock) : -Infinity;
        const to =
          params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : Infinity;
        for (let i = 0; i < lane.rows.length; i++) {
          if (lane.rows[i].t >= from - 1e-9 && lane.rows[i].t <= to + 1e-9) idxSet.add(i);
        }
      }

      const targetIndices = [...idxSet].sort((a, b) => a - b);
      const updatedKeys = [];
      for (const idx of targetIndices) {
        const cur = lane.rows[idx];
        const next = {
          ...cur,
          ...(resolved.ease !== undefined ? { ease: structuredClone(resolved.ease) } : {}),
          ...(resolved.motion !== undefined ? { motion: resolved.motion } : {}),
          ...(params.matchSpeed !== undefined
            ? { matchSpeed: params.matchSpeed }
            : resolved.matchSpeed !== undefined && canonical === "cam"
              ? { matchSpeed: resolved.matchSpeed }
              : {}),
        };
        lane.rows[idx] = next;
        updatedKeys.push(next);
      }

      if (targetIndices.length > 0) {
        const nextDoc = lane.rebuild(dataCopy, lane.rows);
        await ctx.write(canonical, got.version, nextDoc);
      }

      return {
        changed: targetIndices.length ? [canonical] : [],
        result: {
          doc: canonical,
          path: lane.path.join("."),
          mode: params.mode ?? null,
          updatedCount: updatedKeys.length,
          keys: updatedKeys,
        },
      };
    },
  });

  registry.register({
    id: "cam.path.smooth",
    namespace: "cam",
    summary:
      "Smooth a shot camera rail with circular corner fillets or smooth cam.json C1 Catmull handles",
    effect: "write",
    params: {
      shotId: { type: "string" },
      shotIndex: { type: "number" },
      from: { type: "time" },
      to: { type: "time" },
      ids: { type: "array" },
      radius: { type: "number" },
      tension: { type: "number", default: 1 },
      segments: { type: "number", default: 4 },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      if (params.radius !== undefined && (!Number.isFinite(params.radius) || params.radius <= 0)) {
        throw new UsageError("cam.path.smooth radius must be a positive finite number");
      }
      if (!Number.isFinite(params.tension) || params.tension <= 0 || params.tension > 4) {
        throw new UsageError("cam.path.smooth tension must be in (0, 4]");
      }

      if (params.shotId !== undefined || params.shotIndex !== undefined) {
        const got = await ctx.readOrDefault("shots");
        const shots = sortShots(Array.isArray(got.data) ? structuredClone(got.data) : []);
        let idx = -1;
        if (params.shotId !== undefined) {
          idx = shots.findIndex((s) => s.id === params.shotId);
        } else if (
          Number.isInteger(params.shotIndex) &&
          params.shotIndex >= 0 &&
          params.shotIndex < shots.length
        ) {
          idx = params.shotIndex;
        }
        if (idx < 0) throw new OpError("Target shot not found", "NOT_FOUND");
        const shot = shots[idx];
        const rail = shot.camera?.rail;
        if (!Array.isArray(rail) || rail.length < 2 || !rail.every(isVec3)) {
          throw new OpError("Target shot has no valid camera.rail with >= 2 waypoints", "NO_RAIL");
        }

        let smoothedRail;
        let fillets = [];
        let method;
        if (params.radius !== undefined) {
          const res = filletPath3d(rail, { radius: params.radius, segments: params.segments });
          smoothedRail = res.points;
          fillets = res.fillets;
          method = "fillet";
        } else {
          smoothedRail = subdivideCatmull3d(rail, { tension: params.tension, segments: params.segments });
          method = "catmull";
        }

        shots[idx] = {
          ...shot,
          camera: {
            ...shot.camera,
            rail: smoothedRail,
          },
        };
        await ctx.write("shots", got.version, shots);
        return {
          changed: ["shots"],
          result: {
            target: "rail",
            method,
            shotId: shot.id ?? null,
            shotIndex: idx,
            beforeCount: rail.length,
            afterCount: smoothedRail.length,
            fillets,
            rail: smoothedRail,
          },
        };
      }

      const got = await ctx.readOrDefault("cam");
      const rows = sortCamKeys(Array.isArray(got.data) ? structuredClone(got.data) : []);
      if (rows.length < 2) {
        throw new OpError("Need at least 2 camera keys to smooth path handles", "MIN_TWO");
      }

      const from =
        params.from !== undefined ? await ctx.resolveTime(params.from, params.clock) : -Infinity;
      const to =
        params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : Infinity;
      const idSet = Array.isArray(params.ids) ? new Set(params.ids) : null;

      const spans = [];
      let curSpan = [];
      for (let i = 0; i < rows.length; i++) {
        if (rows[i].cut && curSpan.length) {
          spans.push(curSpan);
          curSpan = [];
        }
        curSpan.push(i);
      }
      if (curSpan.length) spans.push(curSpan);

      const updatedIds = [];
      let updatedCount = 0;
      for (const span of spans) {
        if (span.length < 2) continue;
        const pts = span.map((idx) => (isVec3(rows[idx].p) ? rows[idx].p : null));
        if (pts.some((p) => p === null)) continue;
        const tangents = catmullTangents3d(pts, params.tension);
        for (let local = 0; local < span.length; local++) {
          const idx = span[local];
          const key = rows[idx];
          const inSelection =
            key.t >= from - 1e-9 &&
            key.t <= to + 1e-9 &&
            (!idSet || idSet.has(key.id));
          if (!inSelection) continue;

          let { inHandle, outHandle } = tangents[local];
          if (params.radius !== undefined && local > 0 && local < span.length - 1) {
            const a = vecSub(pts[local], pts[local - 1]);
            const b = vecSub(pts[local + 1], pts[local]);
            const la = vecLen(a);
            const lb = vecLen(b);
            if (la > 1e-9 && lb > 1e-9) {
              const u = vecScale(a, 1 / la);
              const w = vecScale(b, 1 / lb);
              const phi = Math.acos(clamp(vecDot(u, w), -1, 1));
              if (phi > 1e-6 && phi < Math.PI - 1e-6) {
                const tanHalf = Math.tan(phi / 2);
                const d = Math.min(params.radius * tanHalf, la / 2, lb / 2);
                const r = d / tanHalf;
                const maxH = (4 / 3) * Math.tan(phi / 4) * r;
                const curLen = vecLen(outHandle);
                if (curLen > maxH && curLen > 1e-9) {
                  const s = maxH / curLen;
                  outHandle = vecRound(vecScale(outHandle, s));
                  inHandle = vecRound(vecScale(inHandle, s));
                }
              }
            }
          }

          rows[idx] = {
            ...key,
            inHandle,
            outHandle,
            ...(key.motion === "linear" || key.motion === undefined ? { motion: "smooth" } : {}),
          };
          updatedCount++;
          if (key.id) updatedIds.push(key.id);
        }
      }

      if (updatedCount > 0) {
        await ctx.write("cam", got.version, rows);
      }

      return {
        changed: updatedCount ? ["cam"] : [],
        result: {
          target: "cam",
          method: params.radius !== undefined ? "catmull-fillet" : "catmull",
          updatedCount,
          updatedIds,
        },
      };
    },
  });

  registry.register({
    id: "shots.detectCuts",
    namespace: "shots",
    summary:
      "Detect scene cuts from a video via ffmpeg scdet or a bun run scenes result.json, optionally applying to markers or shots",
    effect: "write",
    params: {
      video: { type: "string" },
      scenesJson: { type: "string" },
      threshold: { type: "number", default: 10 },
      minSceneSec: { type: "number", default: 0.4 },
      apply: { type: "string", enum: ["none", "markers", "shots"], default: "none" },
      replace: { type: "boolean", default: false },
      markerColor: { type: "string", default: "#06b6d4" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      if (!params.video && !params.scenesJson) {
        throw new UsageError("shots.detectCuts requires video or scenesJson");
      }
      if (!Number.isFinite(params.threshold) || params.threshold <= 0 || params.threshold > 100) {
        throw new UsageError("shots.detectCuts threshold must be in (0, 100]");
      }
      if (!Number.isFinite(params.minSceneSec) || params.minSceneSec < 0) {
        throw new UsageError("shots.detectCuts minSceneSec must be >= 0");
      }

      let cuts;
      let source;
      if (params.scenesJson) {
        const absJson = resolve(ctx.projectDir, params.scenesJson);
        if (!existsSync(absJson) || !statSync(absJson).isFile()) {
          throw new OpError(`scenesJson file not found: "${absJson}"`, "NOT_FOUND");
        }
        const parsed = JSON.parse(stripBom(readFileSync(absJson, "utf8")));
        cuts = parseScenesJson(parsed, params.minSceneSec);
        source = { kind: "scenesJson", path: absJson };
      } else {
        const absVideo = resolve(ctx.projectDir, params.video);
        if (!existsSync(absVideo) || !statSync(absVideo).isFile()) {
          throw new OpError(`Video file not found: "${absVideo}"`, "NOT_FOUND");
        }
        const res = spawnSync(
          "ffmpeg",
          [
            "-nostdin",
            "-v",
            "info",
            "-i",
            absVideo,
            "-vf",
            `scdet=threshold=${params.threshold}`,
            "-f",
            "null",
            "-",
          ],
          { encoding: "utf8", timeout: FFMPEG_CUT_TIMEOUT_MS, windowsHide: true },
        );
        if (res.status !== 0) {
          const detail = String(res.stderr || "").trim().slice(-400);
          throw new OpError(`ffmpeg scdet failed on "${absVideo}": ${detail || `exit ${res.status}`}`, "FFMPEG_ERROR");
        }
        cuts = parseFfmpegScdetOutput(res.stderr, params.minSceneSec);
        source = { kind: "ffmpeg-scdet", path: absVideo, threshold: params.threshold };
      }

      const cutTimes = cuts.map((c) => c.t);
      const changed = [];
      let appliedCount = 0;

      if (params.apply === "markers" && cutTimes.length > 0) {
        const got = await ctx.readOrDefault("markers");
        const existing = structuredClone(
          Array.isArray(got.data?.items) ? got.data.items : Array.isArray(got.data) ? got.data : [],
        );
        const base = params.replace ? [] : existing;
        for (let i = 0; i < cuts.length; i++) {
          const cutT = round6(await ctx.resolveTime(cuts[i].t, params.clock));
          base.push({
            id: randomUUID(),
            t: cutT,
            name: `Cut ${i + 1}`,
            kind: "segmentation",
            color: params.markerColor,
            ...(cuts[i].score !== undefined ? { comment: `scdet score ${cuts[i].score}` } : {}),
          });
          appliedCount++;
        }
        base.sort((a, b) => (a.t ?? a.from ?? 0) - (b.t ?? b.from ?? 0));
        const nextDoc = Array.isArray(got.data) ? base : { ...got.data, items: base };
        await ctx.write("markers", got.version, nextDoc);
        changed.push("markers");
      } else if (params.apply === "shots" && cutTimes.length > 0) {
        const got = await ctx.readOrDefault("shots");
        const existing = sortShots(Array.isArray(got.data) ? structuredClone(got.data) : []);
        const base = params.replace
          ? [existing[0] ? { ...existing[0], t: 0 } : { id: randomUUID(), t: 0, name: "Shot 1" }]
          : existing.length
            ? existing
            : [{ id: randomUUID(), t: 0, name: "Shot 1" }];
        const existingStageId = base[0]?.stageId;
        for (let i = 0; i < cuts.length; i++) {
          const cutT = round6(await ctx.resolveTime(cuts[i].t, params.clock));
          if (cutT <= 1e-4) continue;
          if (base.some((s) => Math.abs(s.t - cutT) < 1e-4)) continue;
          base.push({
            id: randomUUID(),
            t: cutT,
            name: `Shot ${base.length + 1}`,
            ...(existingStageId !== undefined ? { stageId: existingStageId } : {}),
          });
          appliedCount++;
        }
        const sorted = sortShots(base);
        await ctx.write("shots", got.version, sorted);
        changed.push("shots");
      }

      return {
        changed,
        result: {
          source,
          count: cuts.length,
          cutsSeconds: cutTimes,
          cuts,
          apply: params.apply,
          appliedCount,
        },
      };
    },
  });
};
