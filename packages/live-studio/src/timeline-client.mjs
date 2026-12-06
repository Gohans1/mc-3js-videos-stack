import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";

import {
  AdjustmentTimeline,
  CamTimeline,
  keyFileSchema,
  LightsTimeline,
  MarkersTimeline,
  OpenFilmTimeline,
  problems,
  ShotsTimeline,
  SoundTimeline,
  TextTimeline,
  TimingTimeline,
} from "./contract.ts";
import {
  COLLAB_SNAPSHOTS,
  formatProtectedPointer,
  openEventJournal,
  resetProtectedFiles,
  summarizeNotice,
} from "./edit-protection.mjs";
import { equalJson, pointer } from "./merge-edits.mjs";
import {
  atomicWriteManySync,
  backupBeforeSchemaUpgrade,
  checkSchemaVersion,
  computeProjectRevision,
  createRecoverySnapshot,
  listRecoverySnapshots,
  pruneRecoverySnapshots,
  restoreRecoverySnapshot,
  SchemaVersionTooNewError,
  withFileLockSync,
} from "./safe-fs.mjs";
import { openTimelineFile } from "./timeline_file.mjs";

export const BUILTIN_DOC_SPECS = [
  { name: "sound", configKey: "soundTimeline", defaultRel: "src/timeline/audio.json", schema: SoundTimeline },
  { name: "cam", configKey: "camTimeline", defaultRel: "src/timeline/cam.json", schema: CamTimeline },
  { name: "lights", configKey: "lightsTimeline", defaultRel: "src/timeline/lights.json", schema: LightsTimeline },
  { name: "shots", configKey: "shotsTimeline", defaultRel: "src/timeline/shots.json", schema: ShotsTimeline },
  { name: "text", configKey: "textTimeline", defaultRel: "src/timeline/text.json", schema: TextTimeline },
  {
    name: "adjustment",
    configKey: "adjustmentTimeline",
    defaultRel: "src/timeline/adjust.json",
    schema: AdjustmentTimeline,
  },
  { name: "timing", configKey: "timingTimeline", defaultRel: "src/timeline/timing.json", schema: TimingTimeline },
  {
    name: "openfilm",
    configKey: "openfilmTimeline",
    defaultRel: "src/timeline/openfilm.json",
    schema: OpenFilmTimeline,
    optional: true,
  },
  {
    name: "markers",
    configKey: "markersTimeline",
    defaultRel: "src/timeline/markers.json",
    schema: MarkersTimeline,
    optional: true,
  },
];

export const DOC_ALIASES = {
  audio: "sound",
  adjust: "adjustment",
  effects: "openfilm",
  transitions: "shots",
};

const BUILTIN_BY_NAME = new Map(BUILTIN_DOC_SPECS.map((s) => [s.name, s]));

export class TimelineClientError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.name = "TimelineClientError";
    this.code = code;
    Object.assign(this, extra);
  }
}

const canonicalPath = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};

export const sameProjectPath = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const ca = canonicalPath(a);
  const cb = canonicalPath(b);
  return process.platform === "win32" ? ca.toLowerCase() === cb.toLowerCase() : ca === cb;
};

export const detectStudio = (projectDir) => {
  const root = resolve(projectDir);
  const studioFile = join(root, "renders/live/studio.json");
  if (!existsSync(studioFile)) return null;
  try {
    const info = JSON.parse(readFileSync(studioFile, "utf8"));
    if (
      !info ||
      typeof info !== "object" ||
      !Number.isInteger(info.port) ||
      info.port < 1 ||
      info.port > 65535
    ) {
      return null;
    }
    if (typeof info.project === "string" && !sameProjectPath(info.project, root)) {
      return null;
    }
    return { port: info.port, project: info.project ?? root };
  } catch {
    return null;
  }
};

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isKeyedArray = (v) =>
  Array.isArray(v) &&
  v.length > 0 &&
  v.every((row) => isPlainObject(row) && typeof row.id === "string" && row.id.length > 0) &&
  new Set(v.map((row) => row.id)).size === v.length;

const collectDiffs = (before, after, path, out) => {
  if (equalJson(before, after)) return;
  if (before === undefined) {
    out.push({ path: path.length ? pointer(path) : "/", op: "add", after });
    return;
  }
  if (after === undefined) {
    out.push({ path: path.length ? pointer(path) : "/", op: "remove", before });
    return;
  }
  if (isKeyedArray(before) && isKeyedArray(after)) {
    const bMap = new Map(before.map((r) => [r.id, r]));
    const aMap = new Map(after.map((r) => [r.id, r]));
    for (const [id, row] of bMap) {
      if (!aMap.has(id)) out.push({ path: pointer([...path, `@${id}`]), op: "remove", before: row });
    }
    for (const [id, row] of aMap) {
      if (!bMap.has(id)) out.push({ path: pointer([...path, `@${id}`]), op: "add", after: row });
      else collectDiffs(bMap.get(id), row, [...path, `@${id}`], out);
    }
    return;
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    const len = Math.max(before.length, after.length);
    for (let i = 0; i < len; i++) {
      collectDiffs(
        i < before.length ? before[i] : undefined,
        i < after.length ? after[i] : undefined,
        [...path, String(i)],
        out,
      );
    }
    return;
  }
  if (isPlainObject(before) && isPlainObject(after)) {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
    for (const key of keys) {
      collectDiffs(
        Object.hasOwn(before, key) ? before[key] : undefined,
        Object.hasOwn(after, key) ? after[key] : undefined,
        [...path, key],
        out,
      );
    }
    return;
  }
  out.push({ path: path.length ? pointer(path) : "/", op: "replace", before, after });
};

export const diffJson = (before, after) => {
  const paths = [];
  collectDiffs(before, after, [], paths);
  if (!paths.length) return { changed: false, summary: "no changes", paths };
  let adds = 0;
  let replaces = 0;
  let removes = 0;
  for (const item of paths) {
    if (item.op === "add") adds++;
    else if (item.op === "remove") removes++;
    else replaces++;
  }
  return {
    changed: true,
    summary: `${paths.length} change${paths.length === 1 ? "" : "s"} (+${adds} add, ~${replaces} replace, -${removes} remove)`,
    paths,
  };
};

const readProjectConf = (projectDir, overrideConf) => {
  if (overrideConf && typeof overrideConf === "object") return overrideConf;
  const pkgPath = join(projectDir, "package.json");
  if (!existsSync(pkgPath)) return {};
  try {
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    return pkg?.["live-studio"] && typeof pkg["live-studio"] === "object"
      ? pkg["live-studio"]
      : {};
  } catch {
    return {};
  }
};

const loadKeyFileSpecs = (conf) => {
  const raw = conf?.keyFiles;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  return Object.entries(raw).map(([rel, edit], index) => {
    const editName = typeof edit === "string" ? edit : "";
    const requiredRows = Array.isArray(conf?.requiredKeyRows?.[editName])
      ? conf.requiredKeyRows[editName]
      : [];
    return {
      name: `keys/${index}`,
      wire: editName && !BUILTIN_BY_NAME.has(editName) ? editName : `keys/${index}`,
      index,
      rel,
      edit: editName,
      kind: "keyFile",
      schema: keyFileSchema(requiredRows, editName || undefined),
      configured: true,
    };
  });
};

const withLocksInOrderSync = (filePaths, fn) => {
  const unique = [...new Set(filePaths.map((p) => resolve(p)))].sort((a, b) =>
    (process.platform === "win32" ? a.toLowerCase() : a).localeCompare(
      process.platform === "win32" ? b.toLowerCase() : b,
    ),
  );
  const runAt = (idx) => {
    if (idx >= unique.length) return fn();
    return withFileLockSync(unique[idx], () => runAt(idx + 1));
  };
  return runAt(0);
};

const buildResolver = (root, overrideConf) => {
  const getConf = () => readProjectConf(root, overrideConf);
  const fileCache = new Map();

  const listDocs = () => {
    const conf = getConf();
    const keySpecs = loadKeyFileSpecs(conf);
    const out = [];
    for (const spec of BUILTIN_DOC_SPECS) {
      const configuredRel =
        typeof conf[spec.configKey] === "string" && conf[spec.configKey]
          ? conf[spec.configKey]
          : null;
      const rel = configuredRel ?? spec.defaultRel;
      const exists = existsSync(join(root, rel));
      if (configuredRel || exists || spec.optional) {
        out.push({
          name: spec.name,
          rel,
          kind: "builtin",
          exists,
          configured: Boolean(configuredRel),
        });
      }
    }
    for (const k of keySpecs) {
      out.push({
        name: k.name,
        ...(k.edit ? { edit: k.edit } : {}),
        rel: k.rel,
        kind: "keyFile",
        exists: existsSync(join(root, k.rel)),
        configured: true,
      });
    }
    return out;
  };

  const resolveDoc = (rawName) => {
    if (typeof rawName !== "string" || !rawName.trim()) {
      throw new TimelineClientError("NOT_FOUND", `Unknown document ${JSON.stringify(rawName ?? "")}`);
    }
    const conf = getConf();
    const keySpecs = loadKeyFileSpecs(conf);
    const aliased = DOC_ALIASES[rawName] ?? rawName;
    if (BUILTIN_BY_NAME.has(aliased)) {
      const spec = BUILTIN_BY_NAME.get(aliased);
      const configuredRel =
        typeof conf[spec.configKey] === "string" && conf[spec.configKey]
          ? conf[spec.configKey]
          : null;
      const rel = configuredRel ?? spec.defaultRel;
      return {
        name: spec.name,
        wire: spec.name,
        requested: rawName,
        rel,
        kind: "builtin",
        schema: spec.schema,
        configured: Boolean(configuredRel),
      };
    }
    if (/^keys\/(?:0|[1-9]\d*)$/.test(aliased)) {
      const idx = Number(aliased.slice(5));
      const hit = keySpecs[idx];
      if (!hit) {
        throw new TimelineClientError(
          "NOT_FOUND",
          `Unknown document "${rawName}" (film has ${keySpecs.length} keyFile${keySpecs.length === 1 ? "" : "s"})`,
        );
      }
      return {
        name: hit.name,
        wire: hit.name,
        requested: rawName,
        rel: hit.rel,
        edit: hit.edit,
        kind: "keyFile",
        schema: hit.schema,
        configured: true,
      };
    }
    const matches = keySpecs.filter((k) => k.edit && k.edit === aliased);
    if (matches.length === 1) {
      const hit = matches[0];
      return {
        name: hit.name,
        wire: hit.edit,
        requested: rawName,
        rel: hit.rel,
        edit: hit.edit,
        kind: "keyFile",
        schema: hit.schema,
        configured: true,
      };
    }
    if (matches.length > 1) {
      throw new TimelineClientError(
        "AMBIGUOUS_DOC",
        `Ambiguous document "${rawName}" (matches ${matches.map((m) => m.name).join(", ")}); use keys/<index>`,
      );
    }
    throw new TimelineClientError("NOT_FOUND", `Unknown document "${rawName}"`);
  };

  const openFile = (spec) => {
    const cacheKey = `${spec.name}:${spec.rel}`;
    let entry = fileCache.get(cacheKey);
    if (!entry) {
      entry = openTimelineFile(root, spec.rel, spec.schema);
      fileCache.set(cacheKey, entry);
    }
    return entry;
  };

  const readOfflineDoc = (spec, { full = false } = {}) => {
    const file = openFile(spec);
    const current = file.read();
    const collab = file.collaboration();
    const rawNotices = Array.isArray(collab?.notices) ? collab.notices : [];
    const historyDocs = Array.isArray(collab?.[COLLAB_SNAPSHOTS]) ? collab[COLLAB_SNAPSHOTS] : [];
    const currentDocs = current?.data !== undefined ? [current.data] : [];
    const noticeIncomings = rawNotices.toReversed().map((n) => n?.incoming);
    const docs = [...currentDocs, ...historyDocs, ...noticeIncomings];
    const protectedPaths = Array.isArray(collab?.protected) ? collab.protected : [];
    const notices = rawNotices.map((notice) =>
      summarizeNotice(
        notice,
        [...currentDocs, notice?.incoming, ...historyDocs, ...noticeIncomings],
        { full },
      ),
    );
    return {
      version: current?.version ?? null,
      data: current?.data ?? null,
      exists: current !== null,
      protected: protectedPaths,
      protectedLabels: protectedPaths.map((p) => formatProtectedPointer(p, docs)),
      notices,
      humanDraftActive: false,
      rel: spec.rel,
    };
  };

  return { listDocs, resolveDoc, openFile, readOfflineDoc };
};

const isNetworkFailure = (error) => {
  if (!error) return false;
  if (error.name === "TimeoutError" || error.name === "AbortError") return true;
  if (error instanceof TypeError) return true;
  const code = error.code ?? error.cause?.code;
  return [
    "ECONNREFUSED",
    "ECONNRESET",
    "EHOSTUNREACH",
    "ETIMEDOUT",
    "EPIPE",
    "ENOTFOUND",
    "ConnectionRefused",
  ].includes(code);
};

export const openTimelineClientSync = (projectDir, { actor = "agent", conf } = {}) => {
  const root = resolve(projectDir);
  const { listDocs, resolveDoc, openFile, readOfflineDoc } = buildResolver(root, conf);
  const journal = openEventJournal(root);

  const revision = () => {
    const docsList = listDocs();
    const rels = docsList.map((d) => d.rel);
    const rev = computeProjectRevision(root, rels);
    const byRel = new Map(rev.files.map((f) => [f.rel, f]));
    const docs = {};
    for (const d of docsList) {
      const normRel = d.rel.replaceAll("\\", "/");
      const entry = byRel.get(normRel) ?? { rel: normRel, exists: false, sha256: null };
      docs[d.name] = { rel: entry.rel, exists: entry.exists, sha256: entry.sha256 };
    }
    return { revision: rev.revision, docs, files: rev.files };
  };

  const assertExpectedRevision = (expectedRevision) => {
    if (expectedRevision === undefined || expectedRevision === null || expectedRevision === "") {
      return null;
    }
    const current = revision().revision;
    if (current !== expectedRevision) {
      throw new TimelineClientError(
        "REVISION_CONFLICT",
        `Stale project revision: expected ${expectedRevision}, current revision is ${current}`,
        {
          status: 409,
          conflict: true,
          expected: expectedRevision,
          current,
          details: { expected: expectedRevision, current },
        },
      );
    }
    return current;
  };

  const read = (doc, opts = {}) => {
    const spec = resolveDoc(doc);
    return { ...readOfflineDoc(spec, opts), revision: revision().revision };
  };

  const write = (
    doc,
    base,
    data,
    { dryRun = false, diff = false, reason, snapshot = false, expectedRevision } = {},
  ) => {
    const spec = resolveDoc(doc);
    checkSchemaVersion(data, { filePath: spec.rel });
    const bad = problems(spec.schema, data, spec.rel);
    if (bad.length) {
      throw new TimelineClientError("VALIDATION", bad.join("; "), { status: 400, problems: bad });
    }
    const file = openFile(spec);
    return withFileLockSync(file.FILE, () => {
      assertExpectedRevision(expectedRevision);
      const current = readOfflineDoc(spec);
      const effectiveBase =
        !current.exists && (base === null || base === undefined || base === "missing")
          ? ""
          : (base ?? current.version ?? "");
      if (
        actor === "agent" &&
        current.exists &&
        base !== null &&
        base !== undefined &&
        current.version !== base
      ) {
        throw new TimelineClientError(
          "CONFLICT",
          `Version conflict writing ${spec.name} (expected ${current.version}, got ${base})`,
          { status: 409, conflict: true },
        );
      }
      if (dryRun) {
        const prepared = file.prepareWrite(effectiveBase, data, { actor });
        if (prepared.conflict) {
          throw new TimelineClientError("CONFLICT", `Version conflict writing ${spec.name}`, {
            status: 409,
            conflict: true,
          });
        }
        if (prepared.problems) {
          throw new TimelineClientError("VALIDATION", prepared.problems.join("; "), {
            status: 400,
            problems: prepared.problems,
          });
        }
        const diffResult = diff ? diffJson(current.data, prepared.result.data) : undefined;
        return {
          ok: true,
          dryRun: true,
          version: current.version,
          revision: revision().revision,
          data: prepared.result.data,
          retained: prepared.result.retained ?? [],
          warnings: [],
          ...(diffResult ? { diff: diffResult } : {}),
        };
      }
      if (snapshot) createRecoverySnapshot(root, reason ?? `write:${spec.name}`, [spec.rel]);
      const saved = file.write(effectiveBase, data, { actor });
      if (saved.conflict) {
        throw new TimelineClientError("CONFLICT", `Version conflict writing ${spec.name}`, {
          status: 409,
          conflict: true,
        });
      }
      if (saved.problems) {
        throw new TimelineClientError("VALIDATION", saved.problems.join("; "), {
          status: 400,
          problems: saved.problems,
        });
      }
      const diffResult = diff ? diffJson(current.data, saved.data) : undefined;
      journal.append({
        type: "write",
        doc: spec.name,
        actor,
        summary: reason ?? `Updated ${spec.name}`,
      });
      return {
        ok: true,
        version: saved.version,
        revision: revision().revision,
        data: saved.data,
        retained: saved.retained ?? [],
        warnings: [],
        ...(diffResult ? { diff: diffResult } : {}),
      };
    });
  };

  const writeMany = (
    entries,
    { dryRun = false, diff = false, reason, snapshot = false, expectedRevision } = {},
  ) => {
    if (!Array.isArray(entries) || !entries.length) {
      throw new TimelineClientError("INVALID_INPUT", "writeMany requires at least one entry");
    }
    const seen = new Set();
    const resolved = entries.map((entry) => {
      const spec = resolveDoc(entry.doc);
      if (seen.has(spec.name)) {
        throw new TimelineClientError("DUPLICATE_DOC", `Duplicate document "${spec.name}" in writeMany`);
      }
      seen.add(spec.name);
      checkSchemaVersion(entry.data, { filePath: spec.rel });
      const bad = problems(spec.schema, entry.data, spec.rel);
      if (bad.length) {
        throw new TimelineClientError("VALIDATION", bad.join("; "), { status: 400, problems: bad });
      }
      const file = openFile(spec);
      return { entry, spec, file };
    });

    return withLocksInOrderSync(
      resolved.map((r) => r.file.FILE),
      () => {
        assertExpectedRevision(expectedRevision);
        const preparedList = [];
        const diffs = {};
        for (const item of resolved) {
          const current = readOfflineDoc(item.spec);
          if (diff) diffs[item.entry.doc] = diffJson(current.data, item.entry.data);
          const effectiveBase =
            !current.exists &&
            (item.entry.base === null ||
              item.entry.base === undefined ||
              item.entry.base === "missing")
              ? ""
              : (item.entry.base ?? current.version ?? "");
          const prepared = item.file.prepareWrite(effectiveBase, item.entry.data, { actor });
          if (prepared.conflict) {
            throw new TimelineClientError("CONFLICT", `Version conflict writing ${item.spec.name}`, {
              status: 409,
              conflict: true,
              doc: item.entry.doc,
            });
          }
          if (prepared.problems) {
            throw new TimelineClientError("VALIDATION", prepared.problems.join("; "), {
              status: 400,
              problems: prepared.problems,
              doc: item.entry.doc,
            });
          }
          preparedList.push({ ...item, current, prepared });
        }

        if (dryRun) {
          return {
            ok: true,
            dryRun: true,
            revision: revision().revision,
            versions: Object.fromEntries(
              preparedList.map((p) => [p.entry.doc, p.current.version]),
            ),
            files: Object.fromEntries(
              preparedList.map((p) => [p.entry.doc, p.prepared.result.data]),
            ),
            retained: [],
            warnings: [],
            ...(diff ? { diff: diffs } : {}),
          };
        }

        if (snapshot) {
          createRecoverySnapshot(
            root,
            reason ?? "writeMany",
            preparedList.map((p) => p.spec.rel),
          );
        }
        for (const p of preparedList) {
          if (p.prepared.upgradeFrom !== null) {
            backupBeforeSchemaUpgrade(p.file.FILE, p.prepared.upgradeFrom);
          }
        }
        atomicWriteManySync(
          preparedList.map((p) => ({ path: p.file.FILE, content: p.prepared.text })),
        );
        const committed = preparedList.map((p) => ({
          doc: p.entry.doc,
          ...p.file.commitPrepared(p.prepared),
        }));
        journal.append({
          type: "write-many",
          doc: preparedList.map((p) => p.spec.name).join(","),
          actor,
          summary: reason ?? `Updated ${preparedList.length} timelines`,
        });
        return {
          ok: true,
          revision: revision().revision,
          versions: Object.fromEntries(committed.map((c) => [c.doc, c.version])),
          files: Object.fromEntries(committed.map((c) => [c.doc, c.data])),
          retained: committed.flatMap((c) => c.retained ?? []),
          warnings: [],
          ...(diff ? { diff: diffs } : {}),
        };
      },
    );
  };

  return {
    mode: "offline",
    projectDir: root,
    listDocs,
    resolveDoc,
    openFile,
    revision,
    read,
    write,
    writeMany,
    diff: diffJson,
  };
};

export const openTimelineClient = (
  projectDir,
  { offline = false, actor = "agent", conf, timeoutMs = 1500 } = {},
) => {
  const root = resolve(projectDir);
  const { listDocs, resolveDoc, openFile, readOfflineDoc } = buildResolver(root, conf);
  const syncClient = openTimelineClientSync(root, { actor, conf });
  const journal = openEventJournal(root);
  const detected = offline ? null : detectStudio(root);
  let studioPort = detected?.port ?? null;
  let studioState = studioPort ? "candidate" : "disabled";

  const tryStudioFetch = async (urlPath, init = {}) => {
    if (offline || !studioPort || studioState === "unreachable") {
      return { fallback: true, response: null };
    }
    try {
      const response = await fetch(`http://127.0.0.1:${studioPort}${urlPath}`, {
        ...init,
        signal: AbortSignal.timeout(init.timeoutMs ?? timeoutMs),
      });
      studioState = "connected";
      return { fallback: false, response };
    } catch (error) {
      if (isNetworkFailure(error)) {
        studioState = "unreachable";
        studioPort = null;
        return { fallback: true, response: null };
      }
      throw error;
    }
  };

  const revision = () => syncClient.revision();

  const assertExpectedRevision = (expectedRevision) => {
    if (expectedRevision === undefined || expectedRevision === null || expectedRevision === "") {
      return null;
    }
    const current = revision().revision;
    if (current !== expectedRevision) {
      throw new TimelineClientError(
        "REVISION_CONFLICT",
        `Stale project revision: expected ${expectedRevision}, current revision is ${current}`,
        {
          status: 409,
          conflict: true,
          expected: expectedRevision,
          current,
          details: { expected: expectedRevision, current },
        },
      );
    }
    return current;
  };

  const read = async (doc, opts = {}) => {
    const spec = resolveDoc(doc);
    const full = opts.full ? "1" : "0";
    const encoded = spec.wire.split("/").map(encodeURIComponent).join("/");
    const res = await tryStudioFetch(`/api/collaboration/${encoded}?full=${full}`);
    if (!res.fallback && res.response) {
      if (res.response.ok) {
        const body = await res.response.json();
        const exists =
          body.exists !== undefined
            ? Boolean(body.exists)
            : body.version !== "missing" && body.data !== undefined && body.data !== null;
        return {
          version: exists ? (body.version ?? null) : null,
          revision: revision().revision,
          data: exists ? (body.data ?? null) : null,
          exists,
          protected: Array.isArray(body.protected) ? body.protected : [],
          protectedLabels: Array.isArray(body.protectedLabels) ? body.protectedLabels : [],
          notices: Array.isArray(body.notices) ? body.notices : [],
          humanDraftActive: Boolean(body.humanDraftActive),
          rel: spec.rel,
        };
      }
      if (res.response.status === 422) {
        const body = await res.response.json().catch(() => ({}));
        if (body?.code === "SCHEMA_VERSION_TOO_NEW") {
          throw new SchemaVersionTooNewError(spec.rel, body.found, body.supported);
        }
      }
      if (res.response.status !== 404) {
        const text = await res.response.text().catch(() => "");
        throw new TimelineClientError(
          "STUDIO_ERROR",
          text || `Studio returned HTTP ${res.response.status} reading ${spec.name}`,
          { status: res.response.status },
        );
      }
    }
    return { ...readOfflineDoc(spec, opts), revision: revision().revision };
  };

  const status = async () => {
    const res = await tryStudioFetch("/api/bridge/status");
    if (!res.fallback && res.response?.ok) {
      const body = await res.response.json();
      return {
        studioRunning: true,
        port: body.port ?? studioPort,
        activeDrafts: Array.isArray(body.activeDrafts) ? body.activeDrafts : [],
        docs: body.docs ?? {},
        eventsCount: body.eventsCount ?? 0,
      };
    }
    const docs = {};
    for (const item of listDocs()) {
      try {
        const spec = resolveDoc(item.name);
        const info = readOfflineDoc(spec);
        docs[item.name] = {
          exists: info.exists,
          version: info.version,
          protected: info.protected.length,
          notices: info.notices.length,
          humanDraftActive: false,
          rel: item.rel,
        };
      } catch (err) {
        docs[item.name] = {
          exists: item.exists,
          version: null,
          protected: 0,
          notices: 0,
          humanDraftActive: false,
          rel: item.rel,
          error: err.message,
          ...(err?.code ? { code: err.code } : {}),
          ...(err instanceof SchemaVersionTooNewError
            ? { found: err.found, supported: err.supported }
            : {}),
        };
      }
    }
    return {
      studioRunning: false,
      port: null,
      activeDrafts: [],
      docs,
      eventsCount: journal.count(),
    };
  };

  const write = async (
    doc,
    base,
    data,
    { dryRun = false, diff = false, reason, snapshot = false, expectedRevision } = {},
  ) => {
    const spec = resolveDoc(doc);
    checkSchemaVersion(data, { filePath: spec.rel });
    const bad = problems(spec.schema, data, spec.rel);
    if (bad.length) {
      throw new TimelineClientError("VALIDATION", bad.join("; "), { status: 400, problems: bad });
    }
    assertExpectedRevision(expectedRevision);
    const current = await read(doc);
    const warnings = [];
    if (current.humanDraftActive) {
      warnings.push(
        `Studio has an active unconfirmed human draft for ${spec.name}; edits will merge on Confirm`,
      );
    }
    const effectiveBase =
      !current.exists && (base === null || base === undefined || base === "missing")
        ? ""
        : (base ?? current.version ?? "");
    if (
      actor === "agent" &&
      current.exists &&
      base !== null &&
      base !== undefined &&
      current.version !== base
    ) {
      throw new TimelineClientError(
        "CONFLICT",
        `Version conflict writing ${spec.name} (expected ${current.version}, got ${base})`,
        { status: 409, conflict: true },
      );
    }
    const diffResult = diff ? diffJson(current.data, data) : undefined;
    if (dryRun) {
      return {
        ok: true,
        dryRun: true,
        version: current.version,
        revision: revision().revision,
        data,
        retained: [],
        warnings,
        ...(diffResult ? { diff: diffResult } : {}),
      };
    }
    if (snapshot) createRecoverySnapshot(root, reason ?? `write:${spec.name}`, [spec.rel]);

    if (!offline && studioPort && studioState !== "unreachable") {
      const encoded = spec.wire.split("/").map(encodeURIComponent).join("/");
      const endpoint = actor === "agent" ? `/api/collaboration/${encoded}` : "/api/together";
      const payload =
        actor === "agent"
          ? { base: effectiveBase, data }
          : { actor, files: [{ name: spec.wire, base: effectiveBase, data }] };
      const res = await tryStudioFetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        timeoutMs: 10_000,
      });
      if (!res.fallback && res.response) {
        const body = await res.response.json().catch(() => ({}));
        if (res.response.status === 422 && body?.code === "SCHEMA_VERSION_TOO_NEW") {
          throw new SchemaVersionTooNewError(spec.rel, body.found, body.supported);
        }
        if (res.response.status === 409) {
          throw new TimelineClientError("CONFLICT", `Version conflict writing ${spec.name}`, {
            status: 409,
            conflict: true,
            details: body,
          });
        }
        if (res.response.status === 400) {
          throw new TimelineClientError(
            "VALIDATION",
            Array.isArray(body?.problems) ? body.problems.join("; ") : `Validation failed for ${spec.name}`,
            { status: 400, problems: body?.problems ?? [] },
          );
        }
        if (res.response.ok) {
          const finalData = actor === "agent" ? body.data : (body.files?.[spec.wire] ?? data);
          const finalDiff = diff ? diffJson(current.data, finalData) : undefined;
          return {
            ok: true,
            version: actor === "agent" ? body.version : body.versions?.[spec.wire],
            revision: revision().revision,
            data: finalData,
            retained: body.retained ?? [],
            warnings,
            ...(finalDiff ? { diff: finalDiff } : {}),
          };
        }
        if (res.response.status !== 404) {
          throw new TimelineClientError(
            "STUDIO_ERROR",
            body?.error ?? `Studio returned HTTP ${res.response.status} writing ${spec.name}`,
            { status: res.response.status },
          );
        }
      }
    }

    const saved = syncClient.write(doc, effectiveBase, data, {
      dryRun: false,
      diff: false,
      reason,
      snapshot: false,
      expectedRevision,
    });
    return {
      ...saved,
      warnings,
      ...(diffResult ? { diff: diffResult } : {}),
    };
  };

  const writeMany = async (
    entries,
    { dryRun = false, diff = false, reason, snapshot = false, expectedRevision } = {},
  ) => {
    if (!Array.isArray(entries) || !entries.length) {
      throw new TimelineClientError("INVALID_INPUT", "writeMany requires at least one entry");
    }
    const seen = new Set();
    const resolved = entries.map((entry) => {
      const spec = resolveDoc(entry.doc);
      if (seen.has(spec.name)) {
        throw new TimelineClientError("DUPLICATE_DOC", `Duplicate document "${spec.name}" in writeMany`);
      }
      seen.add(spec.name);
      checkSchemaVersion(entry.data, { filePath: spec.rel });
      const bad = problems(spec.schema, entry.data, spec.rel);
      if (bad.length) {
        throw new TimelineClientError("VALIDATION", bad.join("; "), {
          status: 400,
          problems: bad,
          doc: entry.doc,
        });
      }
      return { entry, spec };
    });

    assertExpectedRevision(expectedRevision);
    const currents = await Promise.all(resolved.map((item) => read(item.entry.doc)));
    const warnings = [];
    const diffs = {};
    const preparedEntries = resolved.map((item, idx) => {
      const current = currents[idx];
      if (current.humanDraftActive) {
        warnings.push(
          `Studio has an active unconfirmed human draft for ${item.spec.name}; edits will merge on Confirm`,
        );
      }
      if (
        actor === "agent" &&
        current.exists &&
        item.entry.base !== null &&
        item.entry.base !== undefined &&
        current.version !== item.entry.base
      ) {
        throw new TimelineClientError(
          "CONFLICT",
          `Version conflict writing ${item.spec.name} (expected ${current.version}, got ${item.entry.base})`,
          { status: 409, conflict: true, doc: item.entry.doc },
        );
      }
      if (diff) diffs[item.entry.doc] = diffJson(current.data, item.entry.data);
      const effectiveBase =
        !current.exists &&
        (item.entry.base === null ||
          item.entry.base === undefined ||
          item.entry.base === "missing")
          ? ""
          : (item.entry.base ?? current.version ?? "");
      return { ...item, current, effectiveBase };
    });

    if (dryRun) {
      return {
        ok: true,
        dryRun: true,
        revision: revision().revision,
        versions: Object.fromEntries(
          preparedEntries.map((p) => [p.entry.doc, p.current.version]),
        ),
        files: Object.fromEntries(preparedEntries.map((p) => [p.entry.doc, p.entry.data])),
        retained: [],
        warnings,
        ...(diff ? { diff: diffs } : {}),
      };
    }

    if (snapshot) {
      createRecoverySnapshot(
        root,
        reason ?? "writeMany",
        preparedEntries.map((p) => p.spec.rel),
      );
    }

    if (!offline && studioPort && studioState !== "unreachable") {
      const res = await tryStudioFetch("/api/together", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          actor,
          files: preparedEntries.map((p) => ({
            name: p.spec.wire,
            base: p.effectiveBase,
            data: p.entry.data,
          })),
        }),
        timeoutMs: 10_000,
      });
      if (!res.fallback && res.response) {
        const body = await res.response.json().catch(() => ({}));
        if (res.response.status === 422 && body?.code === "SCHEMA_VERSION_TOO_NEW") {
          throw new SchemaVersionTooNewError("", body.found, body.supported);
        }
        if (res.response.status === 409) {
          throw new TimelineClientError("CONFLICT", "Version conflict in writeMany", {
            status: 409,
            conflict: true,
            details: body,
          });
        }
        if (res.response.status === 400) {
          throw new TimelineClientError(
            "VALIDATION",
            Array.isArray(body?.problems) ? body.problems.join("; ") : "Validation failed in writeMany",
            { status: 400, problems: body?.problems ?? [] },
          );
        }
        if (res.response.ok) {
          return {
            ok: true,
            revision: revision().revision,
            versions: Object.fromEntries(
              preparedEntries.map((p) => [p.entry.doc, body.versions?.[p.spec.wire]]),
            ),
            files: Object.fromEntries(
              preparedEntries.map((p) => [p.entry.doc, body.files?.[p.spec.wire]]),
            ),
            retained: body.retained ?? [],
            warnings,
            ...(diff ? { diff: diffs } : {}),
          };
        }
        if (res.response.status !== 404) {
          throw new TimelineClientError(
            "STUDIO_ERROR",
            body?.error ?? `Studio returned HTTP ${res.response.status} in writeMany`,
            { status: res.response.status },
          );
        }
      }
    }

    const saved = syncClient.writeMany(
      preparedEntries.map((p) => ({
        doc: p.entry.doc,
        base: p.effectiveBase,
        data: p.entry.data,
      })),
      { dryRun: false, diff: false, reason, snapshot: false, expectedRevision },
    );
    return {
      ...saved,
      warnings,
      ...(diff ? { diff: diffs } : {}),
    };
  };

  const events = {
    async list(since = 0) {
      const cursor = Math.max(0, Math.floor(Number(since) || 0));
      const res = await tryStudioFetch(`/api/collaboration/events?since=${cursor}`);
      if (!res.fallback && res.response?.ok) return await res.response.json();
      return journal.list(cursor);
    },
    async clear() {
      const res = await tryStudioFetch("/api/collaboration/events", { method: "DELETE" });
      if (!res.fallback && res.response?.ok) return await res.response.json();
      return journal.clear();
    },
    async append(entry) {
      const res = await tryStudioFetch("/api/collaboration/events", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(entry),
      });
      if (!res.fallback && res.response?.ok) return await res.response.json();
      return { ok: true, event: journal.append(entry) };
    },
  };

  const recovery = {
    async snapshot(reason, docs) {
      const rels =
        Array.isArray(docs) && docs.length
          ? docs.map((d) => {
              try {
                return resolveDoc(d).rel;
              } catch {
                return d;
              }
            })
          : listDocs()
              .filter((d) => d.exists)
              .map((d) => d.rel);
      return createRecoverySnapshot(root, reason, rels);
    },
    async list() {
      return listRecoverySnapshots(root);
    },
    async restore(id) {
      const result = restoreRecoverySnapshot(root, id);
      resetProtectedFiles(root, result.restored);
      journal.append({
        type: "recovery-restore",
        actor,
        summary: `Restored recovery snapshot ${id}`,
        details: { id, restored: result.restored, backupId: result.backupId },
      });
      return result;
    },
    async prune(keep = 20) {
      return pruneRecoverySnapshots(root, keep);
    },
  };

  return {
    get mode() {
      return !offline && studioPort && studioState !== "unreachable" ? "studio" : "offline";
    },
    get studioPort() {
      return studioPort;
    },
    projectDir: root,
    listDocs,
    resolveDoc,
    openFile,
    revision,
    status,
    read,
    write,
    writeMany,
    diff: diffJson,
    events,
    recovery,
  };
};
