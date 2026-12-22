import { randomUUID } from "node:crypto";

import { easeOf } from "film-stage/camera-meta";

import { isPlainObject, OpError, parseTimeValue, UsageError } from "./args.mjs";
import { readPackageConfig } from "./registry.mjs";

const round3 = (n) => Math.round(n * 1000) / 1000;
const round4 = (n) => Math.round(n * 10_000) / 10_000;
const round6 = (n) => Math.round(n * 1_000_000) / 1_000_000;

export const CURVE_MODES = ["linear", "hold", "autoBezier", "continuousBezier", "cubic"];

export const resolveCurveMode = ({ mode, ease, inInfluence, outInfluence }) => {
  if (inInfluence !== undefined) {
    if (typeof inInfluence !== "number" || !Number.isFinite(inInfluence) || inInfluence < 0 || inInfluence > 1) {
      throw new UsageError(`inInfluence must be a finite number in [0, 1], got ${JSON.stringify(inInfluence)}`);
    }
  }
  if (outInfluence !== undefined) {
    if (typeof outInfluence !== "number" || !Number.isFinite(outInfluence) || outInfluence < 0 || outInfluence > 1) {
      throw new UsageError(`outInfluence must be a finite number in [0, 1], got ${JSON.stringify(outInfluence)}`);
    }
  }
  if (Array.isArray(ease)) {
    if (
      ease.length !== 4 ||
      ease.some((v) => typeof v !== "number" || !Number.isFinite(v)) ||
      ease[0] < 0 ||
      ease[0] > 1 ||
      ease[2] < 0 ||
      ease[2] > 1
    ) {
      throw new UsageError("Cubic ease must be [x1, y1, x2, y2] with x1, x2 in [0, 1]");
    }
  }
  const hasInfluence = inInfluence !== undefined || outInfluence !== undefined;
  const influenceCubic = () => [
    round4(outInfluence ?? 0.3333),
    0,
    round4(1 - (inInfluence ?? 0.3333)),
    1,
  ];

  if (mode === "linear") {
    return { ease: "linear", motion: "linear" };
  }
  if (mode === "hold") {
    return { motion: "hold" };
  }
  if (mode === "cubic") {
    return { ease: Array.isArray(ease) ? [...ease] : influenceCubic() };
  }
  if (mode === "autoBezier") {
    return {
      ease: Array.isArray(ease) ? [...ease] : influenceCubic(),
      motion: "smooth",
    };
  }
  if (mode === "continuousBezier") {
    return {
      ease: Array.isArray(ease) ? [...ease] : influenceCubic(),
      motion: "smooth",
      matchSpeed: true,
    };
  }
  if (mode !== undefined) {
    throw new UsageError(`Unknown curve mode "${mode}"; expected one of [${CURVE_MODES.join(", ")}]`);
  }
  if (ease !== undefined) {
    return { ease: Array.isArray(ease) ? [...ease] : ease };
  }
  if (hasInfluence) {
    return { ease: influenceCubic() };
  }
  return {};
};

export const sortCamKeys = (keys) =>
  [...keys].sort((a, b) => a.t - b.t || Number(!!a.cut) - Number(!!b.cut));

export const sortShots = (shots) => [...shots].sort((a, b) => a.t - b.t);

const deepMerge = (base, patch) => {
  if (!isPlainObject(base) || !isPlainObject(patch)) return structuredClone(patch);
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    out[k] = isPlainObject(v) && isPlainObject(out[k]) ? deepMerge(out[k], v) : structuredClone(v);
  }
  return out;
};

const findRowIndex = async (rows, { id, index, at, clock }, ctx, { nearest = false } = {}) => {
  if (id !== undefined) {
    const idx = rows.findIndex((r) => r.id === id);
    if (idx < 0) throw new OpError(`Row with id "${id}" not found`, "NOT_FOUND");
    return idx;
  }
  if (index !== undefined) {
    if (!Number.isInteger(index) || index < 0 || index >= rows.length) {
      throw new OpError(`Index ${index} out of bounds (0..${Math.max(0, rows.length - 1)})`, "NOT_FOUND");
    }
    return index;
  }
  if (at !== undefined) {
    const t = await ctx.resolveTime(at, clock ?? "scene");
    let bestIdx = -1;
    let bestDist = Infinity;
    for (let i = 0; i < rows.length; i++) {
      const d = Math.abs((rows[i].t ?? 0) - t);
      if (d < 1e-4 && !rows[i].cut) return i;
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0 && (nearest || bestDist < 1e-4)) return bestIdx;
    throw new OpError(`No key found at t=${t}`, "NOT_FOUND");
  }
  throw new UsageError("Specify one of id, index, or at to target a row");
};

const interpolateVec3 = (a, b, u) =>
  Array.isArray(a) && Array.isArray(b) && a.length === 3 && b.length === 3
    ? [
        round3(a[0] + (b[0] - a[0]) * u),
        round3(a[1] + (b[1] - a[1]) * u),
        round3(a[2] + (b[2] - a[2]) * u),
      ]
    : structuredClone(a);

const sampleCamPose = (keys, t) => {
  if (!keys.length) return null;
  const sorted = sortCamKeys(keys);
  if (t <= sorted[0].t) {
    return {
      p: structuredClone(sorted[0].p),
      l: structuredClone(sorted[0].l),
      fov: sorted[0].fov,
      mm: sorted[0].mm,
      roll: sorted[0].roll,
      fstop: sorted[0].fstop,
      focus: sorted[0].focus,
      prevIndex: 0,
      nextIndex: 0,
      u: 0,
    };
  }
  const last = sorted.at(-1);
  if (t >= last.t) {
    return {
      p: structuredClone(last.p),
      l: structuredClone(last.l),
      fov: last.fov,
      mm: last.mm,
      roll: last.roll,
      fstop: last.fstop,
      focus: last.focus,
      prevIndex: sorted.length - 1,
      nextIndex: sorted.length - 1,
      u: 1,
    };
  }
  let idx = 0;
  for (let i = 0; i < sorted.length - 1; i++) {
    if (sorted[i].t <= t && sorted[i + 1].t >= t) {
      idx = i;
      if (sorted[i + 1].t > sorted[i].t) break;
    }
  }
  const a = sorted[idx];
  const b = sorted[idx + 1];
  const span = b.t - a.t;
  const rawU = span > 1e-9 ? (t - a.t) / span : 0;
  const isHold = a.motion === "hold" || b.cut;
  let u = isHold ? 0 : rawU;
  if (!isHold && b.ease) {
    try {
      u = easeOf(b.ease)(rawU);
    } catch {}
  }
  return {
    p: interpolateVec3(a.p, b.p, u),
    l: interpolateVec3(a.l, b.l, u),
    fov:
      typeof a.fov === "number" && typeof b.fov === "number"
        ? round3(a.fov + (b.fov - a.fov) * u)
        : (a.fov ?? b.fov),
    mm:
      typeof a.mm === "number" && typeof b.mm === "number"
        ? round3(a.mm + (b.mm - a.mm) * u)
        : (a.mm ?? b.mm),
    roll:
      typeof a.roll === "number" && typeof b.roll === "number"
        ? round3(a.roll + (b.roll - a.roll) * u)
        : (a.roll ?? b.roll),
    fstop: a.fstop ?? b.fstop,
    focus: a.focus ?? b.focus,
    prevIndex: idx,
    nextIndex: idx + 1,
    u: rawU,
  };
};

const pickFields = (params, allowedKeys) => {
  const out = {};
  for (const k of allowedKeys) {
    if (params[k] !== undefined) out[k] = structuredClone(params[k]);
  }
  if (isPlainObject(params.extra)) {
    for (const [k, v] of Object.entries(params.extra)) {
      if (v !== undefined) out[k] = structuredClone(v);
    }
  }
  return out;
};

const CAM_COPY_FIELDS = [
  "fov",
  "mm",
  "dollyZoomScale",
  "focus",
  "fstop",
  "handheld",
  "wave",
  "roll",
  "bob",
  "motion",
  "ease",
  "easeChannels",
  "matchSpeed",
  "reversePath",
  "locked",
  "muted",
  "color",
  "inHandle",
  "outHandle",
  "railU",
  "reason",
  "tailId",
  "keepTailOnMerge",
];

const camKeyParams = {
  id: { type: "string" },
  fov: { type: "number" },
  mm: { type: "number" },
  dollyZoomScale: { type: "number" },
  focus: { type: ["number", "string", "object", "null"] },
  fstop: { type: "number" },
  handheld: { type: ["boolean", "string", "object"] },
  wave: { type: "number" },
  roll: { type: "number" },
  bob: { type: "number" },
  motion: { type: "string", enum: ["smooth", "linear", "hold", "orbit"] },
  ease: { type: ["string", "array"] },
  easeChannels: { type: "object" },
  matchSpeed: { type: "boolean" },
  reversePath: { type: "boolean" },
  locked: { type: "boolean" },
  muted: { type: "boolean" },
  color: { type: "string", enum: ["amber", "blue", "green", "pink"] },
  inHandle: { type: "array" },
  outHandle: { type: "array" },
  railU: { type: "number" },
  reason: { type: "string" },
  cut: { type: "boolean" },
  tailId: { type: ["string", "boolean"] },
  keepTailOnMerge: { type: "boolean" },
  extra: { type: "object" },
  clock: { type: "string", default: "scene" },
};

const SHOT_COPY_FIELDS = [
  "name",
  "size",
  "what",
  "cameraClock",
  "camera",
  "optics",
  "shutter",
  "anim",
  "transition",
  "adjust",
  "hits",
  "continuityAxis",
  "stageId",
];

const shotFieldParams = {
  id: { type: "string" },
  name: { type: "string" },
  size: { type: "string" },
  what: { type: "string" },
  cameraClock: { type: "string", enum: ["scene", "output"] },
  camera: { type: "object" },
  optics: { type: "object" },
  shutter: { type: "object" },
  anim: { type: "object" },
  transition: { type: "object" },
  adjust: { type: "object" },
  hits: { type: "array" },
  continuityAxis: { type: "array" },
  stageId: { type: "string" },
  extra: { type: "object" },
  clock: { type: "string", default: "scene" },
};

const pruneOrphanTransitions = (shots) => {
  let pruned = 0;
  const out = shots.map((s, i) => {
    if (i === 0 && s.transition !== undefined) {
      pruned++;
      const copy = { ...s };
      delete copy.transition;
      return copy;
    }
    return s;
  });
  return { shots: out, pruned };
};

export const registerCamShotsCommands = (registry) => {
  registry.register({
    id: "cam.list",
    namespace: "cam",
    summary: "List camera keys with optional time range filtering",
    effect: "read",
    params: {
      from: { type: "time" },
      to: { type: "time" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("cam");
      const rows = Array.isArray(got.data) ? got.data : [];
      const from =
        params.from !== undefined ? await ctx.resolveTime(params.from, params.clock) : -Infinity;
      const to =
        params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : Infinity;
      const keys = rows
        .map((k, index) => ({ index, ...k }))
        .filter((k) => k.t >= from - 1e-9 && k.t <= to + 1e-9);
      return { result: { count: keys.length, total: rows.length, keys } };
    },
  });

  registry.register({
    id: "cam.at",
    namespace: "cam",
    summary: "Sample and inspect camera pose and surrounding keys at a given time",
    effect: "read",
    params: {
      t: { type: "time", required: true },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("cam");
      const rows = sortCamKeys(Array.isArray(got.data) ? got.data : []);
      if (!rows.length) {
        throw new OpError("cam.json has no camera keys", "EMPTY");
      }
      const t = await ctx.resolveTime(params.t, params.clock);
      const pose = sampleCamPose(rows, t);
      const exact = rows.filter((k) => Math.abs(k.t - t) < 1e-4);
      return {
        result: {
          t,
          pose: { p: pose.p, l: pose.l, fov: pose.fov, mm: pose.mm, roll: pose.roll },
          prev: rows[pose.prevIndex],
          next: rows[pose.nextIndex],
          exact,
        },
      };
    },
  });

  registry.register({
    id: "cam.motion",
    namespace: "cam",
    summary:
      "Camera speed, turn and fov rate, pops and dead stops from cam.json, without a browser; scene seconds, not heard",
    effect: "read",
    params: {
      from: { type: "time" },
      to: { type: "time" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("cam");
      const rows = sortCamKeys(Array.isArray(got.data) ? got.data : []);
      if (!rows.length) {
        throw new OpError("cam.json has no camera keys", "EMPTY");
      }
      const at = async (value) =>
        value === undefined ? undefined : await ctx.resolveTime(value, params.clock);
      const { cameraMotionReport } = await import("../camera-motion.mjs");
      return {
        result: {
          lines: cameraMotionReport(rows, {
            pkg: { "live-studio": readPackageConfig(ctx.projectDir) },
            from: await at(params.from),
            to: await at(params.to),
          }),
        },
      };
    },
  });

  registry.register({
    id: "cam.add",
    namespace: "cam",
    summary: "Add a camera keyframe at time t preserving all custom fields",
    effect: "write",
    params: {
      t: { type: "time", required: true },
      p: { type: ["array", "object"], required: true },
      l: { type: ["array", "object"], required: true },
      ...camKeyParams,
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("cam");
      const rows = Array.isArray(got.data) ? structuredClone(got.data) : [];
      const t = round6(await ctx.resolveTime(params.t, params.clock));
      const key = {
        id: params.id ?? randomUUID(),
        t,
        p: structuredClone(params.p),
        l: structuredClone(params.l),
        ...(params.cut !== undefined ? { cut: params.cut } : {}),
        ...pickFields(params, CAM_COPY_FIELDS),
      };
      const next = sortCamKeys([...rows, key]);
      await ctx.write("cam", got.version, next);
      return { changed: ["cam"], result: { id: key.id, key, index: next.indexOf(key) } };
    },
  });

  registry.register({
    id: "cam.cut",
    namespace: "cam",
    summary: "Insert a hard camera cut at t with exact pre-cut hold (t - 0.001) and tailId",
    effect: "write",
    params: {
      t: { type: "time", required: true },
      p: { type: ["array", "object"], required: true },
      l: { type: ["array", "object"], required: true },
      holdP: { type: ["array", "object"] },
      holdL: { type: ["array", "object"] },
      holdFov: { type: "number" },
      holdReason: { type: "string" },
      ...camKeyParams,
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("cam");
      const rows = sortCamKeys(Array.isArray(got.data) ? structuredClone(got.data) : []);
      const cutT = round6(await ctx.resolveTime(params.t, params.clock));
      if (cutT <= 0.001) {
        throw new UsageError("cam.cut requires t > 0.001s so a pre-cut hold key can precede it");
      }
      const holdT = round6(cutT - 0.001);
      let tailKey = rows.find((k) => !k.cut && Math.abs(k.t - holdT) < 1e-6);
      const sampled = rows.length ? sampleCamPose(rows, holdT) : null;
      let createdHold = false;
      if (!tailKey) {
        const tailId =
          typeof params.tailId === "string" ? params.tailId : randomUUID();
        tailKey = {
          id: tailId,
          t: holdT,
          p: structuredClone(params.holdP ?? sampled?.p ?? params.p),
          l: structuredClone(params.holdL ?? sampled?.l ?? params.l),
          ...(params.holdFov !== undefined
            ? { fov: params.holdFov }
            : sampled?.fov !== undefined
              ? { fov: sampled.fov }
              : {}),
          ...(sampled?.mm !== undefined ? { mm: sampled.mm } : {}),
          ...(sampled?.roll !== undefined ? { roll: sampled.roll } : {}),
          ...(params.holdReason ? { reason: params.holdReason } : {}),
        };
        rows.push(tailKey);
        createdHold = true;
      } else if (!tailKey.id) {
        tailKey.id = typeof params.tailId === "string" ? params.tailId : randomUUID();
      }

      const cutId = params.id ?? randomUUID();
      const cutKey = {
        id: cutId,
        t: cutT,
        cut: true,
        tailId: tailKey.id,
        p: structuredClone(params.p),
        l: structuredClone(params.l),
        ...pickFields(params, CAM_COPY_FIELDS.filter((f) => f !== "tailId")),
      };
      const next = sortCamKeys([...rows, cutKey]);
      await ctx.write("cam", got.version, next);
      return {
        changed: ["cam"],
        result: {
          cutId,
          tailId: tailKey.id,
          t: cutT,
          holdT,
          createdHold,
          holdKey: tailKey,
          cutKey,
        },
      };
    },
  });

  registry.register({
    id: "cam.orbit",
    namespace: "cam",
    summary: "Generate a parametric circular or elliptical camera orbit arc around target",
    effect: "write",
    params: {
      target: { type: "array", required: true },
      radius: { type: ["number", "array"], required: true },
      startDeg: { type: "number", default: 0 },
      endDeg: { type: "number", default: 360 },
      height: { type: "number" },
      endHeight: { type: "number" },
      steps: { type: "number", default: 8 },
      from: { type: "time", required: true },
      to: { type: "time", required: true },
      fov: { type: "number" },
      ease: { type: ["string", "array"] },
      motion: { type: "string", enum: ["smooth", "linear", "hold", "orbit"], default: "smooth" },
      cutFirst: { type: "boolean", default: false },
      replace: { type: "boolean", default: false },
      lookOffset: { type: "array" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      if (!Array.isArray(params.target) || params.target.length !== 3) {
        throw new UsageError("cam.orbit target must be [x, y, z]");
      }
      const rx = Array.isArray(params.radius) ? params.radius[0] : params.radius;
      const rz = Array.isArray(params.radius) ? (params.radius[1] ?? rx) : params.radius;
      if (!Number.isFinite(rx) || !Number.isFinite(rz) || rx <= 0 || rz <= 0) {
        throw new UsageError("cam.orbit radius must be positive");
      }
      const steps = Math.trunc(params.steps ?? 8);
      if (steps < 2 || steps > 240) {
        throw new UsageError("cam.orbit steps must be between 2 and 240");
      }
      const fromT = round6(await ctx.resolveTime(params.from, params.clock));
      const toT = round6(await ctx.resolveTime(params.to, params.clock));
      if (toT <= fromT) {
        throw new UsageError("cam.orbit 'to' must be greater than 'from'");
      }

      const [tx, ty, tz] = params.target;
      const h0 = params.height ?? ty + 1.5;
      const h1 = params.endHeight ?? h0;
      const look = params.lookOffset
        ? [round3(tx + params.lookOffset[0]), round3(ty + params.lookOffset[1]), round3(tz + params.lookOffset[2])]
        : [round3(tx), round3(ty), round3(tz)];

      const got = await ctx.readOrDefault("cam");
      let existing = sortCamKeys(Array.isArray(got.data) ? structuredClone(got.data) : []);
      if (params.replace) {
        existing = existing.filter((k) => k.t < fromT - 1e-6 || k.t > toT + 1e-6);
      }

      const generated = [];
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const deg = params.startDeg + (params.endDeg - params.startDeg) * u;
        const rad = (deg * Math.PI) / 180;
        const t = round6(fromT + (toT - fromT) * u);
        const key = {
          id: randomUUID(),
          t,
          p: [round3(tx + rx * Math.cos(rad)), round3(h0 + (h1 - h0) * u), round3(tz + rz * Math.sin(rad))],
          l: [...look],
          ...(params.fov !== undefined ? { fov: params.fov } : {}),
          ...(params.ease !== undefined ? { ease: params.ease } : {}),
          ...(params.motion ? { motion: params.motion } : {}),
        };
        generated.push(key);
      }

      let holdKey = null;
      if (params.cutFirst && fromT > 0.001) {
        const holdT = round6(fromT - 0.001);
        const sampled = existing.length ? sampleCamPose(existing, holdT) : null;
        holdKey = {
          id: randomUUID(),
          t: holdT,
          p: structuredClone(sampled?.p ?? generated[0].p),
          l: structuredClone(sampled?.l ?? generated[0].l),
          ...(sampled?.fov !== undefined ? { fov: sampled.fov } : {}),
        };
        generated[0].cut = true;
        generated[0].tailId = holdKey.id;
      }

      const next = sortCamKeys([...existing, ...(holdKey ? [holdKey] : []), ...generated]);
      await ctx.write("cam", got.version, next);
      return {
        changed: ["cam"],
        result: {
          count: generated.length,
          from: fromT,
          to: toT,
          ids: generated.map((k) => k.id),
          ...(holdKey ? { tailId: holdKey.id } : {}),
          keys: generated,
        },
      };
    },
  });

  registry.register({
    id: "cam.edit",
    namespace: "cam",
    summary: "Edit a camera keyframe by id, index, or time while preserving id and custom fields",
    effect: "write",
    params: {
      index: { type: "number" },
      at: { type: "time" },
      t: { type: "time" },
      p: { type: ["array", "object"] },
      l: { type: ["array", "object"] },
      patch: { type: "object" },
      ...camKeyParams,
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("cam");
      const rows = Array.isArray(got.data) ? structuredClone(got.data) : [];
      const idx = await findRowIndex(rows, params, ctx);
      const current = rows[idx];
      const nextKey = {
        ...current,
        ...(isPlainObject(params.patch) ? deepMerge(current, params.patch) : {}),
        ...pickFields(params, [...CAM_COPY_FIELDS, "cut"]),
        ...(params.p !== undefined ? { p: structuredClone(params.p) } : {}),
        ...(params.l !== undefined ? { l: structuredClone(params.l) } : {}),
      };
      if (params.t !== undefined) {
        nextKey.t = round6(await ctx.resolveTime(params.t, params.clock));
      } else if (isPlainObject(params.patch) && params.patch.t !== undefined) {
        nextKey.t = round6(await ctx.resolveTime(params.patch.t, params.clock));
      }
      nextKey.id = current.id ?? params.id ?? randomUUID();
      rows[idx] = nextKey;
      const next = sortCamKeys(rows);
      await ctx.write("cam", got.version, next);
      return { changed: ["cam"], result: { id: nextKey.id, key: nextKey } };
    },
  });

  registry.register({
    id: "cam.move",
    namespace: "cam",
    summary: "Move a camera keyframe to a new time preserving its id and properties",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      at: { type: "time" },
      to: { type: "time", required: true },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("cam");
      const rows = Array.isArray(got.data) ? structuredClone(got.data) : [];
      const idx = await findRowIndex(rows, params, ctx);
      const toT = round6(await ctx.resolveTime(params.to, params.clock));
      const oldT = rows[idx].t;
      rows[idx] = { ...rows[idx], t: toT };
      const next = sortCamKeys(rows);
      await ctx.write("cam", got.version, next);
      return { changed: ["cam"], result: { id: rows[idx].id ?? null, from: oldT, to: toT } };
    },
  });

  registry.register({
    id: "cam.shift",
    namespace: "cam",
    summary: "Shift camera keyframes in a time range or id list by delta seconds",
    effect: "write",
    params: {
      delta: { type: "number", required: true },
      from: { type: "time" },
      to: { type: "time" },
      ids: { type: "array" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("cam");
      const rows = Array.isArray(got.data) ? structuredClone(got.data) : [];
      const from =
        params.from !== undefined ? await ctx.resolveTime(params.from, params.clock) : -Infinity;
      const to =
        params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : Infinity;
      const idSet = Array.isArray(params.ids) ? new Set(params.ids) : null;
      let moved = 0;
      const next = rows.map((k) => {
        const match =
          k.t >= from - 1e-9 &&
          k.t <= to + 1e-9 &&
          (!idSet || idSet.has(k.id));
        if (!match) return k;
        const nt = round6(k.t + params.delta);
        if (nt < 0) throw new OpError(`Shift would move key ${k.id ?? k.t} to negative time ${nt}`, "NEGATIVE_TIME");
        moved++;
        return { ...k, t: nt };
      });
      const sorted = sortCamKeys(next);
      await ctx.write("cam", got.version, sorted);
      return { changed: ["cam"], result: { moved, delta: params.delta } };
    },
  });

  registry.register({
    id: "cam.delete",
    namespace: "cam",
    summary: "Delete camera keyframe(s) by id, index, time, or range",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      at: { type: "time" },
      from: { type: "time" },
      to: { type: "time" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("cam");
      const rows = Array.isArray(got.data) ? structuredClone(got.data) : [];
      let removeSet;
      if (params.from !== undefined || params.to !== undefined) {
        const from =
          params.from !== undefined ? await ctx.resolveTime(params.from, params.clock) : -Infinity;
        const to =
          params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : Infinity;
        removeSet = new Set(
          rows.flatMap((k, i) => (k.t >= from - 1e-9 && k.t <= to + 1e-9 ? [i] : [])),
        );
      } else {
        const idx = await findRowIndex(rows, params, ctx);
        removeSet = new Set([idx]);
      }
      const deletedIds = rows.filter((_, i) => removeSet.has(i)).map((k) => k.id).filter(Boolean);
      const deletedIdSet = new Set(deletedIds);
      const remaining = rows
        .filter((_, i) => !removeSet.has(i))
        .map((k) => {
          if (typeof k.tailId === "string" && deletedIdSet.has(k.tailId)) {
            const copy = { ...k };
            delete copy.tailId;
            delete copy.keepTailOnMerge;
            return copy;
          }
          return k;
        });
      if (!remaining.length) {
        throw new OpError("Cannot delete the last remaining camera keyframe", "MIN_ONE");
      }
      await ctx.write("cam", got.version, remaining);
      return { changed: ["cam"], result: { deletedCount: removeSet.size, deletedIds } };
    },
  });

  registry.register({
    id: "cam.ease",
    namespace: "cam",
    summary:
      "Set easing curve, interpolation mode (linear|hold|autoBezier|continuousBezier|cubic), influence, or channel eases on one or many camera keyframes",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      at: { type: "time" },
      ids: { type: "array" },
      indices: { type: "array" },
      from: { type: "time" },
      to: { type: "time" },
      mode: { type: "string", enum: CURVE_MODES },
      ease: { type: ["string", "array"] },
      inInfluence: { type: "number" },
      outInfluence: { type: "number" },
      easeChannels: { type: "object" },
      matchSpeed: { type: "boolean" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("cam");
      const rows = Array.isArray(got.data) ? structuredClone(got.data) : [];
      const resolved = resolveCurveMode(params);
      const isBulk =
        params.ids !== undefined ||
        params.indices !== undefined ||
        params.from !== undefined ||
        params.to !== undefined;

      let targetIndices = [];
      if (isBulk) {
        const idxSet = new Set();
        if (Array.isArray(params.ids)) {
          for (const id of params.ids) {
            const idx = rows.findIndex((r) => r.id === id);
            if (idx < 0) throw new OpError(`Camera key "${id}" not found`, "NOT_FOUND");
            idxSet.add(idx);
          }
        }
        if (Array.isArray(params.indices)) {
          for (const index of params.indices) {
            if (!Number.isInteger(index) || index < 0 || index >= rows.length) {
              throw new OpError(`Camera index ${index} out of bounds`, "NOT_FOUND");
            }
            idxSet.add(index);
          }
        }
        if (params.from !== undefined || params.to !== undefined) {
          const from =
            params.from !== undefined ? await ctx.resolveTime(params.from, params.clock) : -Infinity;
          const to =
            params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : Infinity;
          for (let i = 0; i < rows.length; i++) {
            if (rows[i].t >= from - 1e-9 && rows[i].t <= to + 1e-9) idxSet.add(i);
          }
        }
        targetIndices = [...idxSet].sort((a, b) => a - b);
      } else {
        const idx = await findRowIndex(rows, params, ctx);
        targetIndices = [idx];
      }

      const updatedKeys = [];
      for (const idx of targetIndices) {
        const cur = rows[idx];
        const nextKey = {
          ...cur,
          ...(resolved.ease !== undefined ? { ease: structuredClone(resolved.ease) } : {}),
          ...(resolved.motion !== undefined ? { motion: resolved.motion } : {}),
          ...(params.easeChannels !== undefined
            ? { easeChannels: deepMerge(cur.easeChannels ?? {}, params.easeChannels) }
            : {}),
          ...(params.matchSpeed !== undefined
            ? { matchSpeed: params.matchSpeed }
            : resolved.matchSpeed !== undefined
              ? { matchSpeed: resolved.matchSpeed }
              : {}),
        };
        rows[idx] = nextKey;
        updatedKeys.push(nextKey);
      }

      if (targetIndices.length > 0) {
        await ctx.write("cam", got.version, rows);
      }

      if (!isBulk) {
        const updated = updatedKeys[0];
        return {
          changed: ["cam"],
          result: {
            id: updated.id ?? null,
            key: updated,
            updatedCount: 1,
            updatedIds: updated.id ? [updated.id] : [],
          },
        };
      }

      return {
        changed: targetIndices.length ? ["cam"] : [],
        result: {
          updatedCount: updatedKeys.length,
          updatedIds: updatedKeys.map((k) => k.id).filter(Boolean),
          keys: updatedKeys,
        },
      };
    },
  });

  registry.register({
    id: "shots.list",
    namespace: "shots",
    summary: "List shots with spans, camera rigs, optics, transitions, and hits",
    effect: "read",
    params: {
      from: { type: "time" },
      to: { type: "time" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("shots");
      const rows = sortShots(Array.isArray(got.data) ? got.data : []);
      const from =
        params.from !== undefined ? await ctx.resolveTime(params.from, params.clock) : -Infinity;
      const to =
        params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : Infinity;
      const shots = rows
        .map((s, index) => ({
          index,
          from: s.t,
          to: rows[index + 1]?.t ?? null,
          ...s,
        }))
        .filter((s) => (s.to ?? Infinity) > from - 1e-9 && s.from <= to + 1e-9);
      return { result: { count: shots.length, total: rows.length, shots } };
    },
  });

  registry.register({
    id: "shots.add",
    namespace: "shots",
    summary: "Add a new shot starting at time t",
    effect: "write",
    params: {
      t: { type: "time", required: true },
      ...shotFieldParams,
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("shots");
      const rows = sortShots(Array.isArray(got.data) ? structuredClone(got.data) : []);
      const t = round6(await ctx.resolveTime(params.t, params.clock));
      if (rows.some((s) => Math.abs(s.t - t) < 1e-6)) {
        throw new OpError(`A shot already starts at t=${t}`, "DUPLICATE_TIME");
      }
      const row = {
        id: params.id ?? randomUUID(),
        t,
        ...pickFields(params, SHOT_COPY_FIELDS),
      };
      const next = sortShots([...rows, row]);
      await ctx.write("shots", got.version, next);
      return { changed: ["shots"], result: { id: row.id, index: next.indexOf(row), shot: row } };
    },
  });

  registry.register({
    id: "shots.split",
    namespace: "shots",
    summary: "Split the shot containing time at into two shots, carrying stageId",
    effect: "write",
    params: {
      at: { type: "time", required: true },
      name: { type: "string" },
      stageId: { type: "string" },
      copyAdjust: { type: "boolean", default: false },
      copyCamera: { type: "boolean", default: false },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("shots");
      const rows = sortShots(Array.isArray(got.data) ? structuredClone(got.data) : []);
      if (!rows.length) throw new OpError("No shots to split", "EMPTY");
      const at = round6(await ctx.resolveTime(params.at, params.clock));
      if (rows.some((s) => Math.abs(s.t - at) < 1e-6)) {
        throw new OpError(`Cannot split at t=${at}: shot boundary already exists`, "BOUNDARY");
      }
      let parentIdx = -1;
      for (let i = 0; i < rows.length; i++) {
        const nextT = rows[i + 1]?.t ?? Infinity;
        if (at > rows[i].t && at < nextT) {
          parentIdx = i;
          break;
        }
      }
      if (parentIdx < 0) {
        throw new OpError(`Time t=${at} is before the first shot (${rows[0].t})`, "OUT_OF_RANGE");
      }
      const parent = rows[parentIdx];
      const stageId = params.stageId ?? parent.stageId;
      const newShot = {
        id: randomUUID(),
        t: at,
        ...(params.name ? { name: params.name } : parent.name ? { name: `${parent.name} (2)` } : {}),
        ...(stageId !== undefined ? { stageId } : {}),
        ...(parent.cameraClock ? { cameraClock: parent.cameraClock } : {}),
        ...(params.copyAdjust && parent.adjust ? { adjust: structuredClone(parent.adjust) } : {}),
        ...(params.copyCamera && parent.camera ? { camera: structuredClone(parent.camera) } : {}),
      };
      if (Array.isArray(parent.hits)) {
        const stay = [];
        const move = [];
        for (const h of parent.hits) {
          if (h.t >= at - 1e-9) move.push(h);
          else stay.push(h);
        }
        parent.hits = stay;
        if (move.length) newShot.hits = move;
      }
      const next = sortShots([...rows, newShot]);
      await ctx.write("shots", got.version, next);
      return {
        changed: ["shots"],
        result: {
          parentId: parent.id ?? null,
          createdId: newShot.id,
          index: next.indexOf(newShot),
          shot: newShot,
        },
      };
    },
  });

  registry.register({
    id: "shots.edit",
    namespace: "shots",
    summary: "Edit shot fields (name, anim, adjust, camera, optics, shutter, cameraClock, etc.) preserving id & custom fields",
    effect: "write",
    params: {
      index: { type: "number" },
      at: { type: "time" },
      t: { type: "time" },
      patch: { type: "object" },
      ...shotFieldParams,
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("shots");
      const rows = sortShots(Array.isArray(got.data) ? structuredClone(got.data) : []);
      const idx = await findRowIndex(rows, params, ctx, { nearest: true });
      const cur = rows[idx];
      let updated = { ...cur };
      if (isPlainObject(params.patch)) updated = deepMerge(updated, params.patch);
      for (const k of SHOT_COPY_FIELDS) {
        if (params[k] === undefined) continue;
        updated[k] =
          isPlainObject(params[k]) && isPlainObject(updated[k])
            ? deepMerge(updated[k], params[k])
            : structuredClone(params[k]);
      }
      if (isPlainObject(params.extra)) {
        for (const [k, v] of Object.entries(params.extra)) {
          if (v !== undefined) updated[k] = structuredClone(v);
        }
      }
      if (params.t !== undefined) {
        updated.t = round6(await ctx.resolveTime(params.t, params.clock));
      }
      updated.id = cur.id ?? params.id ?? randomUUID();
      rows[idx] = updated;
      const next = pruneOrphanTransitions(sortShots(rows)).shots;
      await ctx.write("shots", got.version, next);
      return { changed: ["shots"], result: { id: updated.id, shot: updated } };
    },
  });

  registry.register({
    id: "shots.delete",
    namespace: "shots",
    summary: "Delete a shot (retaining at least 1 shot) and prune orphan transitions",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      at: { type: "time" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("shots");
      const rows = sortShots(Array.isArray(got.data) ? structuredClone(got.data) : []);
      if (rows.length <= 1) {
        throw new OpError("Cannot delete the last remaining shot", "MIN_ONE");
      }
      const idx = await findRowIndex(rows, params, ctx);
      const removed = rows[idx];
      rows.splice(idx, 1);
      const { shots: next, pruned } = pruneOrphanTransitions(rows);
      await ctx.write("shots", got.version, next);
      return {
        changed: ["shots"],
        result: { deletedId: removed.id ?? null, prunedTransitions: pruned },
      };
    },
  });

  registry.register({
    id: "shots.merge",
    namespace: "shots",
    summary: "Merge a shot into its neighbor and auto-prune orphan transitions",
    effect: "write",
    params: {
      index: { type: "number" },
      id: { type: "string" },
      intoIndex: { type: "number" },
      intoId: { type: "string" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("shots");
      const rows = sortShots(Array.isArray(got.data) ? structuredClone(got.data) : []);
      if (rows.length < 2) {
        throw new OpError("Need at least 2 shots to merge", "MIN_TWO");
      }
      let srcIdx;
      let dstIdx;
      if (params.intoId !== undefined || params.intoIndex !== undefined) {
        dstIdx = await findRowIndex(rows, { id: params.intoId, index: params.intoIndex }, ctx);
        srcIdx =
          params.id !== undefined || params.index !== undefined
            ? await findRowIndex(rows, { id: params.id, index: params.index }, ctx)
            : dstIdx + 1 < rows.length
              ? dstIdx + 1
              : dstIdx - 1;
      } else if (params.id !== undefined || params.index !== undefined) {
        const target = await findRowIndex(rows, { id: params.id, index: params.index }, ctx);
        if (target + 1 < rows.length) {
          dstIdx = target;
          srcIdx = target + 1;
        } else {
          dstIdx = target - 1;
          srcIdx = target;
        }
      } else {
        dstIdx = 0;
        srcIdx = 1;
      }
      if (srcIdx === dstIdx || srcIdx < 0 || srcIdx >= rows.length || dstIdx < 0 || dstIdx >= rows.length) {
        throw new UsageError("Invalid shot indices for merge");
      }
      const keep = structuredClone(rows[Math.min(dstIdx, srcIdx)]);
      const drop = rows[Math.max(dstIdx, srcIdx)];
      let pruned = 0;
      if (drop.transition) pruned++;
      const combinedHits = [...(keep.hits ?? []), ...(drop.hits ?? [])].sort((a, b) => a.t - b.t);
      if (combinedHits.length) keep.hits = combinedHits;
      rows[Math.min(dstIdx, srcIdx)] = keep;
      rows.splice(Math.max(dstIdx, srcIdx), 1);
      const cleaned = pruneOrphanTransitions(rows);
      pruned += cleaned.pruned;
      await ctx.write("shots", got.version, cleaned.shots);
      return {
        changed: ["shots"],
        result: {
          mergedId: keep.id ?? null,
          removedId: drop.id ?? null,
          prunedTransitions: pruned,
        },
      };
    },
  });

  registry.register({
    id: "shots.transition.set",
    namespace: "shots",
    summary: "Set incoming transition on a shot",
    effect: "write",
    params: {
      index: { type: "number" },
      id: { type: "string" },
      at: { type: "time" },
      fx: { type: "string", required: true },
      len: { type: "number", required: true },
      ease: { type: ["string", "array"] },
      feather: { type: "number" },
      flip: { type: "boolean" },
      params: { type: "object" },
      props: { type: "object" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("shots");
      const rows = sortShots(Array.isArray(got.data) ? structuredClone(got.data) : []);
      const idx = await findRowIndex(rows, params, ctx, { nearest: true });
      if (idx === 0) {
        throw new UsageError("Shot 0 has no preceding shot to transition from");
      }
      rows[idx] = {
        ...rows[idx],
        transition: {
          fx: params.fx,
          len: params.len,
          ...(params.ease !== undefined ? { ease: params.ease } : {}),
          ...(params.feather !== undefined ? { feather: params.feather } : {}),
          ...(params.flip !== undefined ? { flip: params.flip } : {}),
          ...(params.params !== undefined ? { params: params.params } : {}),
          ...(params.props !== undefined ? { props: params.props } : {}),
        },
      };
      await ctx.write("shots", got.version, rows);
      return { changed: ["shots"], result: { id: rows[idx].id ?? null, transition: rows[idx].transition } };
    },
  });

  registry.register({
    id: "shots.transition.remove",
    namespace: "shots",
    summary: "Remove incoming transition from a shot",
    effect: "write",
    params: {
      index: { type: "number" },
      id: { type: "string" },
      at: { type: "time" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("shots");
      const rows = sortShots(Array.isArray(got.data) ? structuredClone(got.data) : []);
      const idx = await findRowIndex(rows, params, ctx, { nearest: true });
      const copy = { ...rows[idx] };
      const had = copy.transition !== undefined;
      delete copy.transition;
      rows[idx] = copy;
      await ctx.write("shots", got.version, rows);
      return { changed: had ? ["shots"] : [], result: { id: copy.id ?? null, removed: had } };
    },
  });

  registry.register({
    id: "shots.hit.add",
    namespace: "shots",
    summary: "Add a camera impact/hit pulse inside a shot",
    effect: "write",
    params: {
      index: { type: "number" },
      id: { type: "string" },
      at: { type: "time" },
      t: { type: "time", required: true },
      amount: { type: "number", required: true },
      fovPulse: { type: "number" },
      source: { type: "string", enum: ["beat"] },
      decay: { type: "number" },
      freq: { type: "number" },
      max: { type: ["number", "array"] },
      seed: { type: "number" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("shots");
      const rows = sortShots(Array.isArray(got.data) ? structuredClone(got.data) : []);
      const hitT = round6(await ctx.resolveTime(params.t, params.clock));
      let idx;
      if (params.id !== undefined || params.index !== undefined || params.at !== undefined) {
        idx = await findRowIndex(rows, params, ctx, { nearest: true });
      } else {
        idx = rows.findLastIndex((s) => s.t <= hitT + 1e-9);
        if (idx < 0) idx = 0;
      }
      const hit = {
        t: hitT,
        amount: params.amount,
        ...(params.fovPulse !== undefined ? { fovPulse: params.fovPulse } : {}),
        ...(params.source !== undefined ? { source: params.source } : {}),
        ...(params.decay !== undefined ? { decay: params.decay } : {}),
        ...(params.freq !== undefined ? { freq: params.freq } : {}),
        ...(params.max !== undefined ? { max: params.max } : {}),
        ...(params.seed !== undefined ? { seed: params.seed } : {}),
      };
      const shot = rows[idx];
      const nextHits = [...(shot.hits ?? []), hit].sort((a, b) => a.t - b.t);
      rows[idx] = { ...shot, hits: nextHits };
      const warnings = [];
      const nextShotT = rows[idx + 1]?.t ?? Infinity;
      if (hitT < shot.t - 1e-6 || hitT >= nextShotT + 1e-6) {
        warnings.push(`Hit t=${hitT} lies outside shot[${idx}] [${shot.t}, ${nextShotT})`);
      }
      await ctx.write("shots", got.version, rows);
      return { changed: ["shots"], result: { shotId: shot.id ?? null, hit }, warnings };
    },
  });

  registry.register({
    id: "shots.hit.remove",
    namespace: "shots",
    summary: "Remove hit pulse(s) from a shot by hitIndex or time t",
    effect: "write",
    params: {
      index: { type: "number" },
      id: { type: "string" },
      at: { type: "time" },
      hitIndex: { type: "number" },
      t: { type: "time" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("shots");
      const rows = sortShots(Array.isArray(got.data) ? structuredClone(got.data) : []);
      const idx = await findRowIndex(rows, params, ctx, { nearest: true });
      const hits = [...(rows[idx].hits ?? [])];
      let removed = 0;
      if (params.hitIndex !== undefined) {
        if (!Number.isInteger(params.hitIndex) || params.hitIndex < 0 || params.hitIndex >= hits.length) {
          throw new OpError(`hitIndex ${params.hitIndex} out of bounds`, "NOT_FOUND");
        }
        hits.splice(params.hitIndex, 1);
        removed = 1;
      } else if (params.t !== undefined) {
        const t = await ctx.resolveTime(params.t, params.clock);
        const before = hits.length;
        const kept = hits.filter((h) => Math.abs(h.t - t) >= 1e-4);
        removed = before - kept.length;
        hits.splice(0, hits.length, ...kept);
      } else {
        throw new UsageError("Specify hitIndex or t to remove a shot hit");
      }
      const nextShot = { ...rows[idx] };
      if (hits.length) nextShot.hits = hits;
      else delete nextShot.hits;
      rows[idx] = nextShot;
      await ctx.write("shots", got.version, rows);
      return { changed: removed ? ["shots"] : [], result: { removed } };
    },
  });
};

export const sampleCamPoseHelper = sampleCamPose;
export const parseCamTime = parseTimeValue;
