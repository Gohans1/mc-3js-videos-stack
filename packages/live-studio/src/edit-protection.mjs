import { createHash, randomUUID } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";

import { parseFileJson } from "./file-json.ts";
import {
  applyEdits,
  changes,
  equalJson,
  holds,
  overlapping,
  pointer,
  rowTitle,
  valueAt,
} from "./merge-edits.mjs";
import { atomicWriteSync, withFileLockSync } from "./safe-fs.mjs";

const MAX_ANCESTOR_VERSIONS = 128;
const MAX_JOURNAL_EVENTS = 500;

const noticeKey = (notice) => (notice ? (notice.id ?? notice.at ?? "__legacy__") : null);
export const COLLAB_SNAPSHOTS = Symbol("collab.snapshots");
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const unescapeSeg = (seg) => seg.replaceAll("~1", "/").replaceAll("~0", "~");
const shortRowId = (id) => (UUID_RE.test(id) || id.length > 16 ? id.slice(0, 8) : id);

const listsAt = (candidateDocs, prefixSegs) =>
  candidateDocs.flatMap((doc) => {
    let cur = doc;
    for (const seg of prefixSegs) {
      if (cur == null || typeof cur !== "object") return [];
      if (Array.isArray(cur) && seg.startsWith("@")) {
        cur = cur.find((row) => row && typeof row === "object" && row.id === seg.slice(1));
      } else if (!Array.isArray(cur) && Object.hasOwn(cur, seg)) {
        cur = cur[seg];
      } else return [];
    }
    return Array.isArray(cur) ? [cur] : [];
  });

const lookupRowAt = (candidateDocs, prefixSegs, id) => {
  for (const list of listsAt(candidateDocs, prefixSegs)) {
    const hit = list.find((row) => row && typeof row === "object" && row.id === id);
    if (hit) return hit;
  }
  return undefined;
};

const NAMED_ROWS = 3;
const titlesOfGroup = (candidateDocs, prefixSegs, track) => {
  for (const list of listsAt(candidateDocs, prefixSegs)) {
    const rows = list.filter(
      (row) => row && typeof row.id !== "string" && `#${row.track ?? ""}` === track,
    );
    if (!rows.length) continue;
    const more = rows.length > NAMED_ROWS ? ` and ${rows.length - NAMED_ROWS} more` : "";
    return `(${rows.slice(0, NAMED_ROWS).map(rowTitle).join(", ")}${more})`;
  }
  return undefined;
};

export const formatProtectedPointer = (ptr, candidateDocs = []) => {
  if (typeof ptr !== "string" || !ptr.startsWith("/") || ptr === "/") return String(ptr ?? "");
  const rawSegs = ptr.slice(1).split("/");
  const unescaped = rawSegs.map(unescapeSeg);
  let foundTime;
  const displaySegs = rawSegs.map((raw, i) => {
    const seg = unescaped[i];
    if (seg.startsWith("#"))
      return titlesOfGroup(candidateDocs, unescaped.slice(0, i), seg) ?? raw;
    if (!seg.startsWith("@")) return raw;
    const id = seg.slice(1);
    const row = lookupRowAt(candidateDocs, unescaped.slice(0, i), id);
    if (typeof row?.t === "number" && Number.isFinite(row.t)) foundTime = +row.t.toFixed(3);
    const shortId = shortRowId(id);
    return shortId === id ? raw : `@${shortId.replaceAll("~", "~0").replaceAll("/", "~1")}`;
  });
  const label = `/${displaySegs.join("/")}`;
  return foundTime === undefined ? label : `${label} (t=${foundTime}s)`;
};

export const summarizeNotice = (notice, candidateDocs = [], { full = false } = {}) => {
  const paths = Array.isArray(notice?.retained) ? notice.retained : [];
  const docs = [...candidateDocs, notice?.incoming];
  const pathLabels = paths.map((p) => formatProtectedPointer(p, docs));
  const kind = notice?.kind ?? (notice?.problems?.length ? "rejected" : "retained");
  if (full) {
    return {
      ...notice,
      kind,
      paths,
      pathLabels,
    };
  }
  return {
    ...(notice?.id !== undefined ? { id: notice.id } : {}),
    ...(notice?.file !== undefined ? { file: notice.file } : {}),
    ...(notice?.at !== undefined ? { at: notice.at } : {}),
    kind,
    retained: paths,
    paths,
    pathLabels,
    ...(notice?.problems?.length ? { problems: notice.problems } : {}),
  };
};

const readDiskDoc = (project, rel) => {
  if (typeof rel !== "string" || !rel) return undefined;
  try {
    const root = resolve(project);
    const target = resolve(root, rel);
    const r = relative(root, target);
    if (!r || r.split(/[\\/]/)[0] === ".." || isAbsolute(r) || !existsSync(target))
      return undefined;
    return parseFileJson(readFileSync(target, "utf8"));
  } catch {
    return undefined;
  }
};

export const openEditProtection = (
  project,
  rel,
  { orderedRows = false, mergeMode = orderedRows, normalize = (data) => data } = {},
) => {
  const folder = join(project, ".studio/collaboration");
  const key = createHash("sha256").update(rel).digest("hex");
  const file = join(folder, `${key}.json`);
  const fileStamp = () => {
    const st = statSync(file, { throwIfNoEntry: false });
    return st?.isFile() ? `${st.size}:${st.mtimeMs}:${st.ctimeMs}` : "missing";
  };
  const readState = () => ({
    guards: [],
    notices: [],
    versions: [],
    latest: null,
    acknowledgedNoticeId: null,
    ...(existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}),
  });
  let state = readState();
  let lastStamp = fileStamp();
  const save = () => {
    mkdirSync(folder, { recursive: true });
    withFileLockSync(file, () => {
      atomicWriteSync(file, JSON.stringify(state));
    });
    lastStamp = fileStamp();
  };
  const acknowledge = () => {
    const last = state.notices?.at(-1);
    if (last) state.acknowledgedNoticeId = noticeKey(last);
  };
  const notify = (incoming, retained, bad = []) => {
    const notice = {
      id: randomUUID(),
      file: rel,
      at: new Date().toISOString(),
      retained,
      incoming,
      ...(bad.length ? { problems: bad } : {}),
    };
    mkdirSync(folder, { recursive: true });
    const noticesFile = join(folder, "notices.jsonl");
    withFileLockSync(noticesFile, () => {
      appendFileSync(noticesFile, JSON.stringify(notice) + "\n");
    });
    state.notices = [...(state.notices ?? []), notice].slice(-20);
    save();
  };
  const withRowExistence = (edits) =>
    orderedRows
      ? edits.flatMap((edit) =>
          edit.path.length === 1 && edit.path[0].startsWith("@") && !edit.remove
            ? [{ ...edit, ensure: true }, ...changes({ id: edit.value.id }, edit.value, edit.path)]
            : [edit],
        )
      : edits;
  return {
    notify,
    remember(version, data) {
      if (state.latest?.version === version) return;
      state.latest = { version, data: structuredClone(data) };
      if (!state.versions.some((v) => v.version === version)) state.versions.push(state.latest);
      state.versions = state.versions.slice(-MAX_ANCESTOR_VERSIONS);
      if (orderedRows || state.guards.length || existsSync(file)) save();
    },
    base: (version) => state.versions.find((v) => v.version === version),
    rowSnapshots: () => [
      state.latest?.data,
      ...state.versions.slice(-32).toReversed().map((v) => v.data),
    ],
    hasUnmatchedRow: (ids) =>
      state.guards.some(({ path }) => path[0]?.startsWith("@") && !ids.has(path[0].slice(1))),
    upgradeRows() {
      const guard = state.guards.find((g) => !g.path.length);
      const latest = state.latest;
      if (
        !orderedRows ||
        !latest ||
        !Array.isArray(guard?.value) ||
        !guard.value.some((row) => row?.id === undefined)
      )
        return;

      const guarded = normalize(guard.value);
      const versions = state.versions.map((v) => ({
        ...v,
        data: normalize(v.data, guarded, true),
      }));
      const ancestors = versions.map((v) => v.data).filter((data) => !equalJson(data, guarded));
      const before = ancestors[0];
      if (
        !guard.whole &&
        versions.length < MAX_ANCESTOR_VERSIONS &&
        equalJson(guard.value, latest.data) &&
        Array.isArray(before) &&
        before.every((row) => typeof row?.id === "string") &&
        ancestors.every((data) => equalJson(data, before))
      ) {
        state.guards = withRowExistence(changes(before, guarded, [], orderedRows));
      }
      if (state.guards.includes(guard)) guard.value = guarded;
      state.versions = versions;
      state.latest = { ...latest, data: normalize(latest.data, guarded) };
      save();
    },
    protect(base, data, actor) {
      const edited = changes(base, data, [], mergeMode);
      const prefix = (a, b) => a.every((v, i) => b[i] === v);
      const replaced = [];
      state.guards = state.guards.flatMap((g) => {
        const related = edited.filter((e) => overlapping(g.path, e.path));
        if (!related.length) return [g];
        if (actor === "tool") {
          const value = valueAt(data, g.path);
          if (value === undefined) {
            if (g.remove) return [g];
            replaced.push({ path: pointer(g.path), saved: g.value });
            return [];
          }
          if (g.remove || (!g.ensure && !holds(g.value, value)))
            replaced.push({ path: pointer(g.path), saved: g.value });
          return [{ ...g, value: structuredClone(value), remove: false }];
        }
        if (g.ensure) return related.some((e) => prefix(e.path, g.path)) ? [] : [g];
        if (actor !== "person" || related.some((e) => prefix(e.path, g.path))) return [];
        const nested = related.map((e) => ({ ...e, path: e.path.slice(g.path.length) }));
        return [
          { ...g, value: applyEdits(g.value, nested, g.value, orderedRows && !g.path.length) },
        ];
      });
      if (actor === "person")
        state.guards.push(
          ...withRowExistence(
            edited.filter((e) => !state.guards.some((g) => !g.ensure && prefix(g.path, e.path))),
          ),
        );
      else if (actor !== "tool") acknowledge();
      save();
      return replaced;
    },
    reconcile(incoming, validate, quiet) {
      const fallback = state.latest?.data ?? incoming;
      let data = normalize(applyEdits(incoming, state.guards, fallback, orderedRows), fallback);
      const bad = validate(data);
      if (bad.length && state.guards.length && state.latest)
        data = normalize(state.latest.data, incoming);
      if (!quiet && !equalJson(data, incoming)) {
        notify(
          incoming,
          state.guards.map((g) => pointer(g.path)),
          bad,
        );
      }
      return data;
    },
    report: () => {
      const out = { protected: state.guards.map((g) => pointer(g.path)), notices: state.notices };
      Object.defineProperty(out, COLLAB_SNAPSHOTS, {
        value: [state.latest?.data, ...state.versions.toReversed().map((v) => v.data)],
        enumerable: false,
      });
      return out;
    },
    stamp: fileStamp,
    reload() {
      const nextStamp = fileStamp();
      if (nextStamp === lastStamp) return;
      lastStamp = nextStamp;
      if (nextStamp !== "missing") state = readState();
    },
    reset(version, data) {
      state.guards =
        data === undefined ? [] : [{ path: [], value: structuredClone(data), whole: true }];
      state.versions = data === undefined ? [] : [{ version, data: structuredClone(data) }];
      state.latest = state.versions[0] ?? null;
      acknowledge();
      save();
    },
  };
};

export const resetProtectedFiles = (project, names) => {
  const updates = [];
  for (const rel of names) {
    const key = createHash("sha256").update(rel).digest("hex");
    if (!existsSync(join(project, ".studio/collaboration", `${key}.json`))) continue;
    const content = existsSync(join(project, rel)) ? readFileSync(join(project, rel)) : null;
    let data;
    try {
      data = content ? parseFileJson(content.toString("utf8")) : undefined;
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
    const version = content ? createHash("md5").update(content).digest("base64url") : "";
    const protection = openEditProtection(project, rel);
    updates.push(() => protection.reset(version, data));
  }
  for (const update of updates) update();
};

export const warnProtectedEdits = (project) => {
  const folder = join(project, ".studio/collaboration");
  if (!existsSync(folder)) return;
  for (const file of readdirSync(folder).filter((f) => /^[a-f0-9]{64}\.json$/.test(f))) {
    const state = JSON.parse(readFileSync(join(folder, file), "utf8"));
    const notice = Array.isArray(state.notices) ? state.notices.at(-1) : null;
    if (
      Array.isArray(state.guards) &&
      state.guards.length &&
      notice &&
      noticeKey(notice) !== (state.acknowledgedNoticeId ?? null)
    ) {
      const candidateDocs = [
        readDiskDoc(project, notice.file),
        state.latest?.data,
        notice.incoming,
        ...(Array.isArray(state.versions) ? state.versions.toReversed().map((v) => v?.data) : []),
      ];
      const labels = (notice.retained ?? []).map((p) => formatProtectedPointer(p, candidateDocs));
      console.error(
        `Studio retained human edits in ${notice.file}: ${labels.join(", ")}. Continue edits to other files. Use collab read/write if you need to revise these fields.`,
      );
    }
  }
};

export const openEventJournal = (project) => {
  const folder = join(resolve(project), ".studio/collaboration");
  const file = join(folder, "events.jsonl");

  const readAll = () => {
    if (!existsSync(file)) return [];
    const lines = readFileSync(file, "utf8").split(/\r?\n/);
    const out = [];
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const parsed = JSON.parse(line);
        if (parsed && typeof parsed === "object" && typeof parsed.seq === "number") {
          out.push(parsed);
        }
      } catch {}
    }
    return out;
  };

  const writeAll = (entries) => {
    mkdirSync(folder, { recursive: true });
    const content = entries.length ? entries.map((e) => JSON.stringify(e)).join("\n") + "\n" : "";
    atomicWriteSync(file, content);
  };

  const sameSignature = (a, b) =>
    a.type === b.type &&
    (a.doc ?? null) === (b.doc ?? null) &&
    (a.actor ?? null) === (b.actor ?? null) &&
    (a.command ?? null) === (b.command ?? null) &&
    (a.summary ?? null) === (b.summary ?? null) &&
    equalJson(a.details ?? null, b.details ?? null);

  return {
    file,
    append(entry) {
      const clean = {
        type: String(entry?.type || "event"),
        ...(entry?.doc !== undefined ? { doc: entry.doc } : {}),
        ...(entry?.actor !== undefined ? { actor: entry.actor } : {}),
        ...(entry?.command !== undefined ? { command: entry.command } : {}),
        ...(entry?.summary !== undefined ? { summary: entry.summary } : {}),
        ...(entry?.details !== undefined ? { details: entry.details } : {}),
      };
      return withFileLockSync(file, () => {
        const all = readAll();
        const now = new Date().toISOString();
        const tail = all.at(-1);
        if (tail && sameSignature(tail, clean)) {
          tail.count = (tail.count ?? 1) + 1;
          tail.lastAt = now;
          writeAll(all.slice(-MAX_JOURNAL_EVENTS));
          return tail;
        }
        const next = {
          seq: (tail?.seq ?? 0) + 1,
          at: now,
          ...clean,
          count: 1,
        };
        all.push(next);
        writeAll(all.slice(-MAX_JOURNAL_EVENTS));
        return next;
      });
    },
    list(since = 0) {
      const cursor = Math.max(0, Math.floor(Number(since) || 0));
      const all = readAll();
      const events = cursor > 0 ? all.filter((e) => e.seq > cursor) : all;
      return {
        events,
        head: all.at(-1)?.seq ?? 0,
        total: all.length,
      };
    },
    count() {
      return readAll().length;
    },
    clear() {
      withFileLockSync(file, () => {
        writeAll([]);
      });
      return { ok: true, cleared: true };
    },
  };
};
