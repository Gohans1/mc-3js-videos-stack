import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import * as contract from "../contract.ts";
import { equalJson } from "../merge-edits.mjs";
import { warp } from "../warp.mjs";
import {
  assertRangePair,
  assertSafeJsonValue,
  isPlainObject,
  OpError,
  resolveTime,
  stripBom,
  UsageError,
} from "./args.mjs";

const DOC_ALIASES = new Map([
  ["audio", "sound"],
  ["adjust", "adjustment"],
]);

export const BUILTIN_DOC_NAMES = new Set([
  "sound",
  "cam",
  "lights",
  "shots",
  "text",
  "adjustment",
  "timing",
  "openfilm",
  "markers",
]);

export const readPackageConfig = (projectDir) => {
  const pkgPath = join(projectDir, "package.json");
  if (!existsSync(pkgPath)) return {};
  try {
    const pkg = JSON.parse(stripBom(readFileSync(pkgPath, "utf8")));
    return pkg?.["live-studio"] && isPlainObject(pkg["live-studio"]) ? pkg["live-studio"] : {};
  } catch {
    return {};
  }
};

export const readEditConfig = (projectDir) => {
  const editPath = join(projectDir, "src/edit.json");
  if (!existsSync(editPath)) return {};
  try {
    const edit = JSON.parse(stripBom(readFileSync(editPath, "utf8")));
    return isPlainObject(edit) ? edit : {};
  } catch {
    return {};
  }
};

export const resolveDocName = (rawName, projectDir) => {
  if (typeof rawName !== "string" || !rawName.trim()) {
    throw new UsageError("Document name is required");
  }
  const trimmed = rawName.trim();
  const aliased = DOC_ALIASES.get(trimmed) ?? trimmed;
  if (BUILTIN_DOC_NAMES.has(aliased)) return aliased;
  if (/^keys\/(?:0|[1-9]\d*)$/.test(aliased)) return aliased;

  const conf = readPackageConfig(projectDir);
  const keyEntries = Object.entries(conf.keyFiles ?? {});
  const matches = keyEntries.flatMap(([rel, edit], index) =>
    edit === aliased || rel === aliased ? [`keys/${index}`] : [],
  );
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw new UsageError(
      `Ambiguous keyFile "${rawName}" (matches ${matches.join(", ")}); specify keys/<index>`,
    );
  }
  return aliased;
};

export const schemaForDoc = (docName, projectDir) => {
  const canonical = resolveDocName(docName, projectDir);
  if (canonical === "cam") return contract.CamTimeline;
  if (canonical === "shots") return contract.ShotsTimeline;
  if (canonical === "timing") return contract.TimingTimeline;
  if (canonical === "sound") return contract.SoundTimeline;
  if (canonical === "text") return contract.TextTimeline;
  if (canonical === "lights") return contract.LightsTimeline;
  if (canonical === "adjustment") return contract.AdjustmentTimeline;
  if (canonical === "openfilm") return contract.OpenFilmTimeline;
  if (canonical === "markers" && contract.MarkersTimeline) return contract.MarkersTimeline;
  if (canonical.startsWith("keys/")) {
    const idx = Number(canonical.slice(5));
    const conf = readPackageConfig(projectDir);
    const keyEntries = Object.entries(conf.keyFiles ?? {});
    const edit = keyEntries[idx]?.[1];
    const req = Array.isArray(conf.requiredKeyRows?.[edit]) ? conf.requiredKeyRows[edit] : [];
    return contract.keyFileSchema(req, edit);
  }
  return null;
};

export const validateDocSchema = (docName, data, projectDir) => {
  const schema = schemaForDoc(docName, projectDir);
  if (!schema) return;
  const issues = contract.problems(schema, data, docName);
  if (issues.length) {
    throw new OpError(`Schema validation failed for ${docName}:\n${issues.join("\n")}`, "SCHEMA_ERROR", {
      doc: docName,
      issues,
    });
  }
};

export const computeSimpleDiff = (before, after, path = "") => {
  if (equalJson(before, after)) return [];
  if (Array.isArray(before) && Array.isArray(after)) {
    const len = Math.max(before.length, after.length);
    const out = [];
    for (let i = 0; i < len; i++) {
      const p = `${path}[${i}]`;
      if (i >= before.length) out.push({ path: p, op: "add", after: after[i] });
      else if (i >= after.length) out.push({ path: p, op: "remove", before: before[i] });
      else out.push(...computeSimpleDiff(before[i], after[i], p));
    }
    return out;
  }
  if (isPlainObject(before) && isPlainObject(after)) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    const out = [];
    for (const k of keys) {
      const p = path ? `${path}.${k}` : k;
      if (!Object.hasOwn(before, k)) out.push({ path: p, op: "add", after: after[k] });
      else if (!Object.hasOwn(after, k)) out.push({ path: p, op: "remove", before: before[k] });
      else out.push(...computeSimpleDiff(before[k], after[k], p));
    }
    return out;
  }
  return [{ path: path || "$", op: "replace", before, after }];
};

const levenshtein = (a, b) => {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => i);
  for (let j = 1; j <= b.length; j++) {
    let prev = dp[0];
    dp[0] = j;
    for (let i = 1; i <= a.length; i++) {
      const cur = dp[i];
      dp[i] =
        a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[i], dp[i - 1]);
      prev = cur;
    }
  }
  return dp[a.length];
};

const suggestNearest = (needle, candidates) => {
  let best = null;
  for (const c of candidates) {
    const d = levenshtein(needle.toLowerCase(), c.toLowerCase());
    if (d <= 3 && (!best || d < best.d)) best = { c, d };
  }
  return best?.c ?? null;
};

const checkParamType = (key, value, spec) => {
  if (!spec?.type || spec.type === "any" || value === undefined) return;
  const types = Array.isArray(spec.type) ? spec.type : [spec.type];
  const matches = types.some((t) => {
    if (t === "string") return typeof value === "string";
    if (t === "number") return typeof value === "number" && Number.isFinite(value);
    if (t === "boolean") return typeof value === "boolean";
    if (t === "array") return Array.isArray(value);
    if (t === "object") return isPlainObject(value);
    if (t === "null") return value === null;
    if (t === "time") {
      return typeof value === "number" || typeof value === "string" || isPlainObject(value);
    }
    return true;
  });
  if (!matches) {
    throw new UsageError(
      `Parameter "${key}" expects ${types.join(" | ")}, got ${Array.isArray(value) ? "array" : value === null ? "null" : typeof value}`,
    );
  }
  if (Array.isArray(spec.enum) && !spec.enum.includes(value)) {
    throw new UsageError(
      `Parameter "${key}" must be one of [${spec.enum.join(", ")}], got ${JSON.stringify(value)}`,
    );
  }
};

export const validateCommandParams = (def, rawParams = {}) => {
  if (!isPlainObject(rawParams)) {
    throw new UsageError("Command parameters must be a JSON object");
  }
  assertSafeJsonValue(rawParams, 0, `parameters for ${def.id}`);
  const specMap = def.params ?? {};
  const acceptedKeys = Object.keys(specMap);

  if (!def.allowUnknownParams) {
    for (const key of Object.keys(rawParams)) {
      if (!Object.hasOwn(specMap, key)) {
        const near = suggestNearest(key, acceptedKeys);
        const hint = near ? ` Did you mean "${near}"?` : "";
        const accepted = acceptedKeys.length ? acceptedKeys.join(", ") : "(none)";
        throw new UsageError(
          `Unknown parameter "${key}" for ${def.id}.${hint} Accepted keys: ${accepted}`,
        );
      }
    }
  }

  const out = {};
  for (const key of acceptedKeys) {
    const spec = specMap[key];
    let val = Object.hasOwn(rawParams, key) ? rawParams[key] : undefined;
    if (val === undefined && Object.hasOwn(spec, "default")) {
      val = typeof spec.default === "function" ? spec.default() : structuredClone(spec.default);
    }
    if (val === undefined && spec.required) {
      throw new UsageError(`Missing required parameter "${key}" for ${def.id}`);
    }
    if (val !== undefined) {
      checkParamType(key, val, spec);
      out[key] = val;
    }
  }
  if (def.allowUnknownParams) {
    for (const [key, val] of Object.entries(rawParams)) {
      if (!Object.hasOwn(out, key) && val !== undefined) out[key] = val;
    }
  }
  if (def.rangePair) {
    const pairOpts =
      typeof def.rangePair === "object"
        ? { ...def.rangePair, label: def.id }
        : { label: def.id };
    assertRangePair(out, pairOpts);
  }
  return out;
};

export const defaultDocData = (docName) => {
  if (docName === "cam") return [];
  if (docName === "shots") return [{ t: 0, name: "Shot 1" }];
  if (docName === "timing") return { speeds: [], freezes: [], velocity: [] };
  if (docName === "sound") return { beds: [], sfx: [] };
  if (docName === "text") return { items: [] };
  if (docName === "lights") return { keys: [] };
  if (docName === "adjustment") return { items: [] };
  if (docName === "openfilm") return { items: [] };
  if (docName === "markers") return { items: [] };
  return {};
};

export const createStagedClient = (baseClient, projectDir) => {
  const staged = new Map();
  const initialCache = new Map();
  const touchedOrder = [];
  let virtualSeq = 0;

  const ensureEntry = async (docName) => {
    const canonical = resolveDocName(docName, projectDir);
    if (staged.has(canonical)) {
      const s = staged.get(canonical);
      return {
        version: s.version,
        data: structuredClone(s.data),
        exists: s.exists,
        protected: s.protected ?? [],
        protectedLabels: s.protectedLabels ?? [],
        notices: s.notices ?? [],
        humanDraftActive: Boolean(s.humanDraftActive),
      };
    }
    if (initialCache.has(canonical)) {
      const c = initialCache.get(canonical);
      return { ...c, data: structuredClone(c.data) };
    }
    const got = await baseClient.read(canonical);
    const normalized = {
      version: got?.version ?? null,
      data: got?.data ?? null,
      exists: Boolean(got?.exists),
      protected: got?.protected ?? [],
      protectedLabels: got?.protectedLabels ?? [],
      notices: got?.notices ?? [],
      humanDraftActive: Boolean(got?.humanDraftActive),
    };
    initialCache.set(canonical, { ...normalized, data: structuredClone(normalized.data) });
    return normalized;
  };

  const read = async (docName) => ensureEntry(docName);

  const readOrDefault = async (docName) => {
    const canonical = resolveDocName(docName, projectDir);
    const got = await ensureEntry(canonical);
    if (got.data === null || got.data === undefined) {
      return { ...got, data: defaultDocData(canonical), exists: false };
    }
    return got;
  };

  const write = async (docName, base, data) => {
    const canonical = resolveDocName(docName, projectDir);
    validateDocSchema(canonical, data, projectDir);
    let initial = initialCache.get(canonical);
    if (!initial) {
      initial = await ensureEntry(canonical);
    }
    const effectiveBase = staged.get(canonical)?.base ?? base ?? initial.version ?? null;
    const version = `staged-${++virtualSeq}`;
    if (!staged.has(canonical)) touchedOrder.push(canonical);
    staged.set(canonical, {
      doc: canonical,
      base: effectiveBase,
      before: initial.data,
      existedBefore: Boolean(initial.exists),
      data: structuredClone(data),
      version,
      exists: true,
      protected: initial.protected,
      notices: initial.notices,
      humanDraftActive: initial.humanDraftActive,
    });
    const paths =
      typeof baseClient.diff === "function"
        ? baseClient.diff(initial.data, data)
        : {
            changed: !equalJson(initial.data, data),
            paths: computeSimpleDiff(initial.data, data),
          };
    return {
      ok: true,
      version,
      data: structuredClone(data),
      retained: [],
      warnings: [],
      diff: paths,
    };
  };

  const changedDocs = () => [...touchedOrder];

  const getDiffs = () => {
    const out = {};
    for (const doc of touchedOrder) {
      const entry = staged.get(doc);
      if (!entry) continue;
      out[doc] =
        typeof baseClient.diff === "function"
          ? baseClient.diff(entry.before, entry.data)
          : {
              changed: !equalJson(entry.before, entry.data),
              paths: computeSimpleDiff(entry.before, entry.data),
            };
    }
    return out;
  };

  const rollback = () => {
    staged.clear();
    initialCache.clear();
    touchedOrder.length = 0;
  };

  const commit = async ({ dryRun = false, reason = "film-engine", expectedRevision } = {}) => {
    const dirtyEntries = [];
    const noOpDocs = [];
    for (const doc of touchedOrder) {
      const s = staged.get(doc);
      if (!s) continue;
      if (s.existedBefore && equalJson(s.before, s.data)) {
        noOpDocs.push(doc);
        continue;
      }
      dirtyEntries.push({ doc, base: s.base, data: structuredClone(s.data) });
    }
    const diffs = getDiffs();
    const currentRevision =
      typeof baseClient.revision === "function" ? baseClient.revision()?.revision ?? null : null;
    if (
      expectedRevision !== undefined &&
      expectedRevision !== null &&
      expectedRevision !== "" &&
      currentRevision !== null &&
      currentRevision !== expectedRevision
    ) {
      throw new OpError(
        `Stale project revision: expected ${expectedRevision}, current revision is ${currentRevision}`,
        "REVISION_CONFLICT",
        { expected: expectedRevision, current: currentRevision },
      );
    }
    if (!dirtyEntries.length) {
      const skippedNoOp = touchedOrder.length > 0;
      if (!dryRun) rollback();
      return {
        changed: [],
        noOpDocs,
        skippedNoOp,
        diffs,
        warnings: [],
        retained: [],
        ...(currentRevision ? { revision: currentRevision } : {}),
      };
    }
    if (dryRun) {
      return {
        changed: dirtyEntries.map((e) => e.doc),
        noOpDocs,
        skippedNoOp: false,
        diffs,
        warnings: [],
        retained: [],
        ...(currentRevision ? { revision: currentRevision } : {}),
      };
    }
    if (typeof baseClient.recovery?.snapshot === "function") {
      await baseClient.recovery.snapshot(reason, dirtyEntries.map((e) => e.doc));
      if (typeof baseClient.recovery?.prune === "function") {
        await baseClient.recovery.prune(40);
      }
    }
    let res;
    if (dirtyEntries.length === 1 && typeof baseClient.write === "function") {
      const one = dirtyEntries[0];
      res = await baseClient.write(one.doc, one.base, one.data, {
        diff: true,
        snapshot: false,
        expectedRevision,
      });
    } else {
      res = await baseClient.writeMany(dirtyEntries, {
        diff: true,
        reason,
        snapshot: false,
        expectedRevision,
      });
    }
    rollback();
    const nextRevision =
      res?.revision ??
      (typeof baseClient.revision === "function" ? baseClient.revision()?.revision ?? null : null);
    return {
      changed: dirtyEntries.map((e) => e.doc),
      noOpDocs,
      skippedNoOp: false,
      diffs,
      warnings: res?.warnings ?? [],
      retained: res?.retained ?? [],
      ...(nextRevision ? { revision: nextRevision } : {}),
    };
  };

  return {
    baseClient,
    read,
    readOrDefault,
    write,
    changedDocs,
    getDiffs,
    rollback,
    commit,
  };
};

export const openEngineClient = async (projectDir, { offline = false, actor = "agent" } = {}) => {
  const mod = await import("../timeline-client.mjs");
  return mod.openTimelineClient(projectDir, { offline, actor });
};

export const createEngineContext = async ({
  projectDir = process.cwd(),
  client = null,
  offline = false,
  dryRun = false,
  wantDiff = false,
  allowOffline = false,
  expectedRevision,
  noWait = false,
  actor = "agent",
} = {}) => {
  const absProject = resolve(projectDir);
  const baseClient = client ?? (await openEngineClient(absProject, { offline, actor }));
  const overlay = createStagedClient(baseClient, absProject);

  const loadTimingBundle = async () => {
    const [timingRes, shotsRes] = await Promise.all([
      overlay.read("timing").catch(() => null),
      overlay.read("shots").catch(() => null),
    ]);
    const edit = readEditConfig(absProject);
    const camRes = await overlay.read("cam").catch(() => null);
    const camKeys = Array.isArray(camRes?.data) ? camRes.data : (camRes?.data?.keys ?? []);
    const fallbackCamMax = camKeys.reduce((m, k) => Math.max(m, k?.t ?? 0), 0);
    const voiceWarp = edit.voice?.warp ?? [];
    const duration =
      typeof edit.end === "number"
        ? warp(voiceWarp, edit.end, 0, 1)
        : Math.max(fallbackCamMax, 60);
    return {
      timing: timingRes?.data ?? {},
      shots: Array.isArray(shotsRes?.data) ? shotsRes.data : [],
      edit,
      duration,
    };
  };

  const resolveTimeCtx = async (val, clock = "scene", opts = {}) => {
    const bundle = await loadTimingBundle();
    return resolveTime(val, clock, bundle, opts);
  };

  return {
    projectDir: absProject,
    client: baseClient,
    overlay,
    dryRun: Boolean(dryRun),
    wantDiff: Boolean(wantDiff),
    allowOffline: Boolean(allowOffline),
    offline: Boolean(offline),
    expectedRevision,
    noWait: Boolean(noWait),
    _inBatchAtomic: false,
    read: (doc) => overlay.read(doc),
    readOrDefault: (doc) => overlay.readOrDefault(doc),
    write: (doc, base, data) => overlay.write(doc, base, data),
    loadTimingBundle,
    resolveTime: resolveTimeCtx,
    commit: (opts = {}) =>
      overlay.commit({
        dryRun: Boolean(dryRun),
        expectedRevision: opts.expectedRevision ?? expectedRevision,
        ...opts,
      }),
    rollback: () => overlay.rollback(),
    resetTransaction: () => overlay.rollback(),
  };
};

export class CommandRegistry {
  constructor() {
    this.commands = new Map();
  }

  register(def) {
    if (!def || typeof def.id !== "string" || !def.id) {
      throw new Error("Command definition requires a non-empty id");
    }
    if (typeof def.run !== "function") {
      throw new Error(`Command "${def.id}" requires a run(params, ctx) function`);
    }
    this.commands.set(def.id, {
      id: def.id,
      namespace: def.namespace ?? def.id.split(".")[0],
      summary: def.summary ?? "",
      effect: def.effect ?? "read",
      params: def.params ?? {},
      rangePair: def.rangePair ?? false,
      allowUnknownParams: Boolean(def.allowUnknownParams),
      enabled: def.enabled ?? (() => ({ ok: true })),
      run: def.run,
    });
    return this;
  }

  has(id) {
    return this.commands.has(id);
  }

  get(id) {
    const def = this.commands.get(id);
    if (!def) {
      const near = suggestNearest(id, [...this.commands.keys()]);
      throw new UsageError(
        `Unknown command "${id}".${near ? ` Did you mean "${near}"?` : ""} Run "bun run film commands" to list all commands.`,
      );
    }
    return def;
  }

  list(filter = "") {
    const q = String(filter ?? "").trim().toLowerCase();
    return [...this.commands.values()]
      .filter(
        (cmd) =>
          !q ||
          cmd.id.toLowerCase().includes(q) ||
          cmd.namespace.toLowerCase().includes(q) ||
          cmd.summary.toLowerCase().includes(q),
      )
      .sort((a, b) => a.id.localeCompare(b.id))
      .map(({ id, namespace, summary, effect, params }) => ({
        id,
        namespace,
        summary,
        effect,
        params,
      }));
  }

  async describe(id, ctx = null) {
    const def = this.get(id);
    let enabled = { ok: true };
    if (ctx) {
      try {
        const res = await def.enabled(ctx);
        enabled =
          typeof res === "boolean"
            ? { ok: res, ...(res ? {} : { reason: "disabled" }) }
            : (res ?? { ok: true });
      } catch (err) {
        enabled = { ok: false, reason: err?.message ?? String(err) };
      }
    }
    return {
      id: def.id,
      namespace: def.namespace,
      summary: def.summary,
      effect: def.effect,
      params: def.params,
      enabled,
    };
  }

  async execute(id, rawParams = {}, ctx) {
    const def = this.get(id);
    const params = validateCommandParams(def, rawParams);

    let enabled;
    try {
      const res = await def.enabled(ctx);
      enabled =
        typeof res === "boolean"
          ? { ok: res, ...(res ? {} : { reason: "command disabled" }) }
          : (res ?? { ok: true });
    } catch (err) {
      enabled = { ok: false, reason: err?.message ?? String(err) };
    }
    if (!enabled.ok) {
      return {
        ok: false,
        command: def.id,
        film: ctx.projectDir,
        dryRun: Boolean(ctx.dryRun),
        error: enabled.reason ?? "command disabled",
        code: "DISABLED",
        exitCode: 1,
      };
    }

    if (
      def.effect === "write" &&
      !ctx._inBatchAtomic &&
      ctx.expectedRevision !== undefined &&
      ctx.expectedRevision !== null &&
      ctx.expectedRevision !== "" &&
      typeof ctx.client?.revision === "function"
    ) {
      const currentRevision = ctx.client.revision()?.revision ?? null;
      if (currentRevision !== null && currentRevision !== ctx.expectedRevision) {
        return {
          ok: false,
          command: def.id,
          film: ctx.projectDir,
          dryRun: Boolean(ctx.dryRun),
          error: `Stale project revision: expected ${ctx.expectedRevision}, current revision is ${currentRevision}`,
          code: "REVISION_CONFLICT",
          details: { expected: ctx.expectedRevision, current: currentRevision },
          exitCode: 1,
        };
      }
    }

    try {
      const outcome = (await def.run(params, ctx)) ?? {};
      const warnings = [...(outcome.warnings ?? [])];
      let commitInfo = {
        changed: outcome.changed ?? ctx.overlay.changedDocs(),
        noOpDocs: [],
        skippedNoOp: false,
        diffs: ctx.wantDiff ? ctx.overlay.getDiffs() : undefined,
        warnings: [],
        revision:
          typeof ctx.client.revision === "function" ? ctx.client.revision()?.revision : undefined,
      };
      if (!ctx._inBatchAtomic) {
        commitInfo = await ctx.commit({ reason: def.id });
      }
      for (const w of commitInfo.warnings ?? []) warnings.push(w);
      const noOpSet = new Set(commitInfo.noOpDocs ?? []);
      const changed = outcome.changed
        ? outcome.changed.filter((doc) => !noOpSet.has(doc))
        : (commitInfo.changed ?? []);
      if (outcome.ok === false) {
        return {
          ok: false,
          command: def.id,
          film: ctx.projectDir,
          dryRun: Boolean(ctx.dryRun),
          changed,
          error: outcome.error ?? "Command failed",
          code: outcome.code ?? "OP_ERROR",
          result: outcome.result,
          ...(commitInfo.revision ? { revision: commitInfo.revision } : {}),
          ...(ctx.wantDiff && commitInfo.diffs ? { diff: commitInfo.diffs } : {}),
          warnings,
          exitCode: outcome.exitCode ?? 1,
        };
      }
      return {
        ok: true,
        command: def.id,
        film: ctx.projectDir,
        dryRun: Boolean(ctx.dryRun),
        changed,
        ...(commitInfo.skippedNoOp ? { skippedNoOp: true } : {}),
        ...(commitInfo.revision ? { revision: commitInfo.revision } : {}),
        result: outcome.result ?? outcome,
        ...(ctx.wantDiff && commitInfo.diffs ? { diff: commitInfo.diffs } : {}),
        warnings,
      };
    } catch (err) {
      if (!ctx._inBatchAtomic) ctx.rollback();
      if (err instanceof UsageError) throw err;
      const details =
        err?.details !== undefined
          ? err.details
          : err?.code === "REVISION_CONFLICT"
            ? { expected: err.expected, current: err.current }
            : undefined;
      return {
        ok: false,
        command: def.id,
        film: ctx.projectDir,
        dryRun: Boolean(ctx.dryRun),
        error: err?.message ?? String(err),
        code: err?.code ?? "EXEC_ERROR",
        ...(details !== undefined ? { details } : {}),
        exitCode: err?.exitCode ?? 1,
      };
    }
  }
}

export const runBatch = async (
  registry,
  scriptText,
  ctx,
  { atomic = false, keepGoing = false } = {},
) => {
  const clean = stripBom(scriptText);
  const rawLines = clean.split(/\r?\n/);
  const results = [];
  let failed = false;
  const prevAtomic = ctx._inBatchAtomic;
  ctx._inBatchAtomic = Boolean(atomic);

  if (
    atomic &&
    ctx.expectedRevision !== undefined &&
    ctx.expectedRevision !== null &&
    ctx.expectedRevision !== "" &&
    typeof ctx.client?.revision === "function"
  ) {
    const currentRevision = ctx.client.revision()?.revision ?? null;
    if (currentRevision !== null && currentRevision !== ctx.expectedRevision) {
      ctx._inBatchAtomic = prevAtomic;
      return {
        ok: false,
        atomic: true,
        dryRun: Boolean(ctx.dryRun),
        rolledBack: true,
        changed: [],
        results: [],
        error: `Stale project revision: expected ${ctx.expectedRevision}, current revision is ${currentRevision}`,
        code: "REVISION_CONFLICT",
        details: { expected: ctx.expectedRevision, current: currentRevision },
      };
    }
  }

  try {
    for (let i = 0; i < rawLines.length; i++) {
      const lineNo = i + 1;
      const line = rawLines[i].trim();
      if (!line || line.startsWith("#")) continue;

      let item;
      try {
        item = assertSafeJsonValue(JSON.parse(line), 0, `batch line ${lineNo}`);
      } catch (err) {
        failed = true;
        results.push({
          line: lineNo,
          id: null,
          ok: false,
          error:
            err instanceof UsageError
              ? err.message
              : `Invalid JSON on line ${lineNo}: ${err.message}`,
          code: "USAGE_ERROR",
        });
        if (!keepGoing) break;
        continue;
      }

      if (!isPlainObject(item) || typeof item.id !== "string" || !item.id) {
        failed = true;
        results.push({
          line: lineNo,
          id: item?.id ?? null,
          ok: false,
          error: `Line ${lineNo} must be an object with non-empty string "id"`,
          code: "USAGE_ERROR",
        });
        if (!keepGoing) break;
        continue;
      }

      try {
        const res = await registry.execute(item.id, item.params ?? {}, ctx);
        if (!res.ok) {
          failed = true;
          results.push({ line: lineNo, id: item.id, ok: false, error: res.error, code: res.code, result: res.result });
          if (!keepGoing) break;
        } else {
          results.push({
            line: lineNo,
            id: item.id,
            ok: true,
            changed: res.changed,
            result: res.result,
            warnings: res.warnings,
          });
        }
      } catch (err) {
        failed = true;
        results.push({
          line: lineNo,
          id: item.id,
          ok: false,
          error: err?.message ?? String(err),
          code: err?.code ?? "USAGE_ERROR",
        });
        if (!keepGoing) break;
      }
    }

    if (atomic) {
      if (failed) {
        ctx.rollback();
        return {
          ok: false,
          atomic: true,
          dryRun: Boolean(ctx.dryRun),
          rolledBack: true,
          changed: [],
          results,
          error: "Atomic batch aborted due to line failure; all staged changes rolled back",
        };
      }
      try {
        const commitInfo = await ctx.commit({ reason: "batch-atomic" });
        return {
          ok: true,
          atomic: true,
          dryRun: Boolean(ctx.dryRun),
          changed: commitInfo.changed,
          ...(commitInfo.revision ? { revision: commitInfo.revision } : {}),
          ...(ctx.wantDiff ? { diff: commitInfo.diffs } : {}),
          warnings: commitInfo.warnings ?? [],
          results,
        };
      } catch (err) {
        ctx.rollback();
        return {
          ok: false,
          atomic: true,
          dryRun: Boolean(ctx.dryRun),
          rolledBack: true,
          changed: [],
          results,
          error: err?.message ?? String(err),
          code: err?.code ?? "COMMIT_ERROR",
          ...(err?.details !== undefined ? { details: err.details } : {}),
        };
      }
    }

    return {
      ok: !failed,
      atomic: false,
      dryRun: Boolean(ctx.dryRun),
      results,
    };
  } finally {
    ctx._inBatchAtomic = prevAtomic;
  }
};
