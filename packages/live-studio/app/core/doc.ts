import { equalJson, mergeEdits } from "../../src/merge-edits.mjs";
import { getFile, postJson } from "./net";
import { stored } from "./storage";
import { say, showError } from "./store";

export type SaveState = "busy" | "fail" | "pending" | null;
export interface ChangeMeta {
  external: boolean;
  preview?: boolean;
}
export interface PendingDoc {
  name: string;
  label: string;
  recovered?: true;
  savingAutomatically?: true;
  externalUpdate?: boolean;
  externalVersion?: string;
  conflict?: boolean;
}

type DocRead = (got: unknown, freshness: "current" | "superseded" | "missing") => void;
type ObserveDocRead = () => DocRead;

export interface Doc<T> {
  readonly data: T | null;
  load: (query?: string, observe?: ObserveDocRead) => Promise<Response | null>;
  edit: (change: (d: T) => void) => void;
  preview: (change: (d: T) => void, from?: (current: T) => T) => void;
  previewFrom: (snapshot: string, change: (d: T) => void) => void;
  snapshot: () => string;
  restore: (snap: string) => void;
}
export interface Hooks<T> {
  label: string;
  draftKey?: string;
  recoveryKey?: string | false;
  changed: (meta?: ChangeMeta) => void;
  tidy?: (d: T) => void;
  received?: (before: T, after: T) => void;
  saved?: (state: SaveState) => void;
  replaced?: (was: T | null, meta?: ChangeMeta) => void;
  onExternalUpdate?: (got: { version: string; data: T }) => void;
  onConflict?: (doc: PendingDoc) => void;
}

type SaveLifecycle =
  | { kind: "clean" }
  | { kind: "dirty"; timer: number | null; failed: boolean }
  | { kind: "saving"; dirtyDuringSave: boolean; outgoing?: string };

interface Side {
  name: string;
  label: string;
  draftKey: string;
  data: () => unknown;
  draftBase: () => unknown;
  planRestore: (copy: DraftFile, got: Got<unknown>) => DraftRestore;
  version: string;
  externalUpdate: boolean;
  externalVersion: string | undefined;
  conflict: boolean;
  lifecycle: SaveLifecycle;
  recovered: boolean;
  partners: Set<Side>;
  later: (ms?: number) => void;
  load: () => Promise<unknown>;
  saved?: (state: SaveState) => void;
  onConflict?: (doc: PendingDoc) => void;
  beginSave: () => Promise<void> | undefined;
  recordOutgoing: (data: unknown) => void;
  markUnconfirmedSave: () => void;
  swap: (snap: string) => string;
  accept: (sent: unknown, data: unknown) => boolean;
  revert: () => void;
  cancelTimer: () => void;
}
const isSaving = (s: Side) => s.lifecycle.kind === "saving";
const isUnsaved = (s: Side) =>
  s.lifecycle.kind === "dirty" || (s.lifecycle.kind === "saving" && s.lifecycle.dirtyDuringSave);
const sides = new Set<Side>();
const pending = new Map<Promise<void>, Side[]>();
let autoSave = true;
let audioAutoSave = false;
let pendingSnapshot: readonly PendingDoc[] = [];
const pendingListeners = new Set<() => void>();

const getSessionStorage = (): Storage | null => {
  try {
    return typeof sessionStorage !== "undefined" ? sessionStorage : null;
  } catch {
    return null;
  }
};

const DRAFT_CLIENT_KEY = "studio.collabClientId";
let cachedClientId: string | null = null;
export const getCollabClientId = () => {
  if (cachedClientId) return cachedClientId;
  const storage = getSessionStorage();
  try {
    const existing = storage?.getItem(DRAFT_CLIENT_KEY);
    if (existing) {
      cachedClientId = existing;
      return existing;
    }
  } catch {}
  const next =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `tab-${Math.random().toString(36).slice(2)}`;
  cachedClientId = next;
  try {
    storage?.setItem(DRAFT_CLIENT_KEY, next);
  } catch {}
  return next;
};

let explicitRecoveryScope = "";
export const setRecoveryScope = (scope: string) => {
  explicitRecoveryScope = scope;
};

const activeProjectScope = () => {
  if (explicitRecoveryScope) return explicitRecoveryScope;
  try {
    const bootFilm =
      typeof window !== "undefined"
        ? (window as { __STUDIO_BOOT?: { film?: { name?: string } } }).__STUDIO_BOOT?.film?.name
        : "";
    if (bootFilm) return bootFilm;
    const title = typeof document !== "undefined" ? document.title : "";
    if (title && title.endsWith(" · Studio")) return title.slice(0, -" · Studio".length);
    const path = typeof location !== "undefined" ? location.pathname : "";
    if (path && path !== "/") return path;
  } catch {}
  return "";
};

const activeOrigin = () => {
  try {
    const origin = typeof location !== "undefined" ? location.origin : "";
    return origin && origin !== "null" ? origin : "";
  } catch {
    return "";
  }
};

let draftTimer: number | null = null;
let lastBroadcastKey = "";
let lastBroadcastDocs: string[] = [];
let unloadHooked = false;

const sendDraftPresence = (docs: string[]) => {
  if (typeof window === "undefined" || typeof fetch !== "function" || !activeOrigin()) return;
  const clientId = getCollabClientId();
  try {
    void fetch("/api/collaboration/drafts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ clientId, docs }),
    }).catch(() => {});
  } catch {}
};

const clearDraftsOnUnload = () => {
  if (!lastBroadcastDocs.length || !activeOrigin()) return;
  const clientId = getCollabClientId();
  lastBroadcastDocs = [];
  lastBroadcastKey = "";
  try {
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      navigator.sendBeacon(
        "/api/collaboration/drafts",
        new Blob([JSON.stringify({ clientId, docs: [] })], { type: "application/json" }),
      );
    }
    if (typeof fetch === "function") {
      void fetch(`/api/collaboration/drafts/${encodeURIComponent(clientId)}`, {
        method: "DELETE",
        keepalive: true,
      }).catch(() => {});
    }
  } catch {}
};

const ensureUnloadListener = () => {
  if (unloadHooked || typeof window === "undefined" || typeof window.addEventListener !== "function")
    return;
  unloadHooked = true;
  window.addEventListener("pagehide", clearDraftsOnUnload);
};

const scheduleDraftBroadcast = () => {
  if (typeof window === "undefined" || !activeOrigin()) return;
  ensureUnloadListener();
  const docs = pendingSnapshot.filter((p) => !autoSave || p.conflict).map((p) => p.name);
  const key = docs.join("\0");
  if (key === lastBroadcastKey) return;
  if (draftTimer !== null) {
    clearTimeout(draftTimer);
    draftTimer = null;
  }
  const flush = () => {
    draftTimer = null;
    lastBroadcastKey = key;
    lastBroadcastDocs = docs;
    sendDraftPresence(docs);
  };
  if (docs.length === 0) {
    flush();
    return;
  }
  draftTimer = window.setTimeout(flush, 80);
};

const toPendingDoc = (s: Side): PendingDoc => {
  const item: PendingDoc = { name: s.name, label: s.label };
  if (s.recovered) item.recovered = true;
  if (
    !autoSave &&
    canAutoSave(s) &&
    (s.lifecycle.kind === "saving" ||
      (s.lifecycle.kind === "dirty" && s.lifecycle.timer !== null && !s.lifecycle.failed))
  ) {
    item.savingAutomatically = true;
  }
  if (s.externalUpdate) {
    item.externalUpdate = true;
    if (s.externalVersion) item.externalVersion = s.externalVersion;
  }
  if (s.conflict) item.conflict = true;
  return item;
};

const emitPending = () => {
  const next: PendingDoc[] = [];
  for (const s of sides) if (isUnsaved(s) || s.conflict) next.push(toPendingDoc(s));
  if (
    next.length === pendingSnapshot.length &&
    next.every((item, i) => {
      const prev = pendingSnapshot[i];
      return (
        prev &&
        item.name === prev.name &&
        item.label === prev.label &&
        item.recovered === prev.recovered &&
        item.savingAutomatically === prev.savingAutomatically &&
        Boolean(item.externalUpdate) === Boolean(prev.externalUpdate) &&
        item.externalVersion === prev.externalVersion &&
        Boolean(item.conflict) === Boolean(prev.conflict)
      );
    })
  )
    return;
  pendingSnapshot = next;
  scheduleDraftBroadcast();
  for (const fn of pendingListeners) fn();
};
export const subscribePending = (fn: () => void) => {
  pendingListeners.add(fn);
  return () => {
    pendingListeners.delete(fn);
  };
};
export const getPendingSnapshot = () => pendingSnapshot;
export const hasUnpersistedDocs = () => [...sides].some((side) => isUnsaved(side) || isSaving(side));
export const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
  if (!hasUnpersistedDocs()) return;
  event.preventDefault();
  event.returnValue = true;
};
export const isAutoSave = () => autoSave;
const refreshSavePolicy = () => {
  for (const s of sides) {
    if (s.lifecycle.kind !== "dirty") continue;
    if (canAutoSave(s)) {
      s.later(0);
    } else {
      s.cancelTimer();
      s.saved?.("pending");
    }
  }
  emitPending();
  scheduleDraftBroadcast();
  for (const fn of pendingListeners) fn();
};
export const setAutoSave = (on: boolean) => {
  if (autoSave === on) return;
  autoSave = on;
  refreshSavePolicy();
};
export const setAudioAutoSave = (on: boolean) => {
  if (audioAutoSave === on) return;
  audioAutoSave = on;
  refreshSavePolicy();
};

type Entry = { side: Side; snap: string; group: number };
const undos: Entry[] = [],
  redos: Entry[] = [];
const historyListeners = new Set<() => void>();
let historyFlags = 0;
const emitHistory = () => {
  const next = (undos.length > 0 ? 1 : 0) | (redos.length > 0 ? 2 : 0);
  if (next === historyFlags) return;
  historyFlags = next;
  for (const fn of historyListeners) fn();
};
export const subscribeHistory = (fn: () => void) => {
  historyListeners.add(fn);
  return () => {
    historyListeners.delete(fn);
  };
};
export const getHistoryFlags = () => historyFlags;
let group = 0,
  touched: Set<Side> | null = null;
const mutListeners = new Set<(name: string) => void>();
export const onDocMutated = (fn: (name: string) => void) => {
  mutListeners.add(fn);
  return () => {
    mutListeners.delete(fn);
  };
};
const emitMutated = (name: string) => {
  for (const fn of mutListeners) fn(name);
};
const link = (sides: Iterable<Side>) => {
  const all = [...sides].filter((s) => isUnsaved(s) || isSaving(s));
  for (const s of all) for (const o of all) if (o !== s) s.partners.add(o);
};
const unlink = (side: Side) => {
  const partners = [...side.partners];
  for (const partner of partners) partner.partners.delete(side);
  side.partners.clear();
  for (const partner of partners)
    if (partner.lifecycle.kind === "dirty" && partner.lifecycle.timer === null &&
        !partner.lifecycle.failed && canAutoSave(partner)) partner.later();
};
export const together = (run: () => void) => {
  if (touched) {
    run();
    return;
  }
  group++;
  touched = new Set();
  try {
    run();
    link(touched);
    emitPending();
  } finally {
    touched = null;
  }
};
const forget = (side: Side) => {
  for (const list of [undos, redos])
    for (let i = list.length - 1; i >= 0; i--) if (list[i].side === side) list.splice(i, 1);
  emitHistory();
};
const teamOf = (side: Side) => {
  const team = new Set([side]);
  for (const s of team) for (const p of s.partners) team.add(p);
  return [...team];
};
const scopeOf = (names?: readonly string[]) =>
  names ? new Set([...sides].filter((s) => names.includes(s.name)).flatMap(teamOf)) : sides;
const canAutoSave = (side: Side) =>
  teamOf(side).every((s) => !s.recovered && (autoSave || (audioAutoSave && s.name === "sound")));

type DraftFile = { key: string; base: unknown; data: unknown; group?: string };
type DraftRestore = {
  data: unknown;
  changed: boolean;
  overlaps: number;
  apply: () => void;
};

export const createDraftCopy = (project: string, names?: readonly string[]) => {
  const pending = [...scopeOf(names)].filter(isUnsaved);
  const groups = new Map<Side, string>();
  for (const side of pending) {
    if (groups.has(side) || side.partners.size === 0) continue;
    const team = teamOf(side).filter(isUnsaved);
    if (team.length > 1) for (const teammate of team) groups.set(teammate, side.draftKey);
  }
  const files: DraftFile[] = pending.map((side) => ({
    key: side.draftKey,
    base: side.draftBase(),
    data: side.data(),
    group: groups.get(side),
  }));
  return JSON.stringify({ version: 1, project, files }, null, 2);
};

const isDocument = (data: unknown) => data !== null && typeof data === "object";

export const restoreDraftCopy = async (text: string, project: string) => {
  let copy: { version?: number; project?: string; files?: DraftFile[] } | null;
  try {
    copy = JSON.parse(text);
  } catch {
    throw new Error("This file is not a Studio draft copy.");
  }
  if (copy?.version !== 1 || !Array.isArray(copy.files) || !copy.files.length)
    throw new Error("This file is not a Studio draft copy.");
  if (copy.project !== project) throw new Error("This draft copy belongs to a different film.");
  const seen = new Set<string>();
  const targets = copy.files.map((file) => {
    if (
      !file ||
      !isDocument(file.base) ||
      !isDocument(file.data) ||
      seen.has(file.key) ||
      (file.group !== undefined && typeof file.group !== "string")
    )
      throw new Error("This draft copy contains invalid timeline data.");
    seen.add(file.key);
    const side = [...sides].find((side) => side.draftKey === file.key);
    if (!side) throw new Error("A timeline in this copy is no longer available in this film.");
    return { side, file };
  });
  const [contract, ...documents] = await Promise.all([
    import("../../src/contract.ts"),
    ...targets.map(async ({ side }) => {
      const query = side.name === "sound" ? "?lanes=1" : "?draft=1";
      const response = await getFile(`/api/${side.name}${query}`, "interactive");
      if (!response.ok) throw new Error(`Couldn't load the current ${side.label} timeline.`);
      return (await response.json()) as Got<unknown>;
    }),
  ]);
  const schemas: Record<string, { safeParse: (value: unknown) => { success: boolean } }> = {
    adjustment: contract.AdjustmentTimeline,
    cam: contract.CamTimeline,
    keys: contract.KeyFile,
    lights: contract.LightsTimeline,
    openfilm: contract.OpenFilmTimeline,
    shots: contract.ShotsTimeline,
    sound: contract.SoundTimeline,
    text: contract.TextTimeline,
    timing: contract.TimingTimeline,
  };
  const plans = targets.map(({ side, file }, i) => {
    if (isSaving(side)) throw new Error(`Wait for the ${side.label} timeline to finish saving.`);
    const plan = side.planRestore(file, documents[i]);
    const schema = schemas[side.name.split("/")[0]];
    if (schema && [file.base, file.data, plan.data].some((data) => !schema.safeParse(data).success))
      throw new Error(`The draft copy contains invalid data for ${side.label}.`);
    return { side, file, plan };
  });
  const restored = plans.filter(({ plan }) => plan.changed).length;
  const restoredAudio = plans.some(({ side, plan }) => side.name === "sound" && plan.changed);
  if (restored) {
    setAutoSave(false);
    if (restoredAudio) setAudioAutoSave(false);
    redos.length = 0;
  }
  const batches = new Map<string | Side, typeof plans>();
  for (const item of plans) {
    const key = item.file.group ?? item.side;
    const batch = batches.get(key);
    if (batch) batch.push(item);
    else batches.set(key, [item]);
  }
  for (const batch of batches.values()) {
    const changed = batch.some(({ plan }) => plan.changed);
    if (changed) group++;
    for (const { plan } of batch) plan.apply();
    if (changed) link(batch.map(({ side }) => side).filter(isUnsaved));
  }
  emitHistory();
  return { restored, restoredAudio, overlaps: plans.reduce((count, { plan }) => count + plan.overlaps, 0) };
};

const saveTeam = async (me: Side, team: Side[]) => {
  if (team.some(isSaving)) {
    if (!isSaving(me)) me.later();
    return;
  }
  if (team.some((s) => s.data() === null)) return;
  const one = team.length === 1,
    labels = team.map((s) => s.label).join(" + ");
  const failed = () => {
    link(team);
    for (const s of team) {
      s.lifecycle = { kind: "dirty", timer: null, failed: true };
      s.saved?.("fail");
    }
    emitPending();
  };
  try {
    const reconciliation = team.map((s) => s.beginSave()).filter((task) => task !== undefined);
    for (const s of team) {
      unlink(s);
      s.saved?.("busy");
    }
    if (reconciliation.length) await Promise.all(reconciliation);
    const sent = new Map(team.map((s) => [s, s.data()]));
    for (const s of team) s.recordOutgoing(sent.get(s));
    const r = one
      ? await postJson(`/api/${me.name}`, { base: me.version, data: sent.get(me) })
      : await postJson("/api/together", {
          files: team.map((s) => ({ name: s.name, base: s.version, data: sent.get(s) })),
        });
    if (r.status === 409) {
      for (const s of team) s.conflict = true;
      failed();
      emitPending();
      for (const s of team) s.onConflict?.(toPendingDoc(s));
      const msg = `Couldn't merge ${labels}: the base version is unavailable. Choose Keep Mine, Take Disk, or Copy Draft.`;
      if (pendingListeners.size > 0) say(msg, 6000);
      else showError(msg);
      return;
    }
    if (r.status === 400) {
      showError(`Couldn't save ${labels}:\n\n${((await r.json()).problems ?? []).join("\n\n")}`);
      failed();
      return;
    }
    if (!r.ok) throw new Error(String(r.status));
    const got: {
      version?: string;
      versions?: Record<string, string>;
      data?: unknown;
      files?: Record<string, unknown>;
      retained?: string[];
    } = await r.json();
    for (const s of team) {
      s.version = one ? got.version! : got.versions![s.name];
      s.conflict = false;
      s.externalUpdate = false;
      s.externalVersion = undefined;
      const resData = one ? got.data : got.files?.[s.name];
      const acceptedDirty = s.accept(sent.get(s), resData !== undefined ? resData : sent.get(s));
      const stillUnsaved =
        acceptedDirty || (s.lifecycle.kind === "saving" && s.lifecycle.dirtyDuringSave);
      s.lifecycle = stillUnsaved ? { kind: "dirty", timer: null, failed: false } : { kind: "clean" };
      s.saved?.(stillUnsaved && !canAutoSave(s) ? "pending" : null);
    }
    emitPending();
    if (got.retained?.length)
      say(`Kept your edits while merging ${labels}: ${got.retained.join(", ")}`, 6000);
  } catch {
    for (const s of team) s.markUnconfirmedSave();
    failed();
    if (canAutoSave(me)) me.later(3000);
    emitPending();
    return;
  }
  for (const s of team) if (s.lifecycle.kind === "dirty" && canAutoSave(s)) s.later();
};

const save = (side: Side) => {
  side.cancelTimer();
  if (!isUnsaved(side)) return Promise.resolve();
  const team = teamOf(side);
  const request = saveTeam(side, team);
  pending.set(request, team);
  request.then(
    () => pending.delete(request),
    () => pending.delete(request),
  );
  return request;
};
export const flushDocs = async (names?: readonly string[]) => {
  const scope = scopeOf(names);
  for (const side of scope) side.cancelTimer();
  await Promise.all([...pending].filter(([, team]) => team.some((s) => scope.has(s))).map(([request]) => request));
  for (const side of scope) if (isUnsaved(side)) await save(side);
  emitPending();
  if ([...scope].some((side) => isUnsaved(side) || isSaving(side)))
    throw new Error(
      "Some edits could not be saved. Resolve the save error before saving or restoring a version.",
    );
};

export const confirmDocs = async (names?: readonly string[]): Promise<boolean> => {
  try {
    await flushDocs(names);
    return true;
  } catch {
    emitPending();
    return false;
  }
};

export const keepMineDocs = async (names?: readonly string[]): Promise<boolean> => {
  const scope = scopeOf(names);
  const targets = [...scope].filter((s) => isUnsaved(s) || s.conflict);
  if (!targets.length) return true;
  for (const s of targets) s.cancelTimer();
  await Promise.all(
    [...pending].filter(([, team]) => team.some((s) => scope.has(s))).map(([request]) => request),
  );
  for (const s of targets) {
    if (!s.conflict && !s.externalUpdate) continue;
    const r = await getFile(`/api/${s.name}`, "interactive").catch(() => null);
    if (!r?.ok) return false;
    const latest = (await r.json()) as { version?: string };
    if (typeof latest.version !== "string") return false;
    s.version = latest.version;
    s.conflict = false;
    s.externalUpdate = false;
    s.externalVersion = undefined;
  }
  emitPending();
  return await confirmDocs(names);
};

export const exportPendingDrafts = (): string => {
  const out: Record<string, unknown> = {};
  for (const s of sides) {
    if (isUnsaved(s) || s.conflict) out[s.name] = s.data();
  }
  return JSON.stringify(out, null, 2);
};

export const revertDocs = async (names?: readonly string[]) => {
  const scope = scopeOf(names);
  const dirty = [...scope].filter((s) => isUnsaved(s) || s.conflict);
  for (const s of scope) s.cancelTimer();
  if (!dirty.length) return;
  for (const s of dirty) {
    s.revert();
    emitMutated(s.name);
  }
  emitPending();
  await Promise.all(dirty.map((s) => s.load()));
};

type Got<T> = { version: string; data: T };
type PreviewBase<T> = { committedAtStart: string; held: Got<T> | null };
type PreviewState<T> =
  | { kind: "live" }
  | (PreviewBase<T> & { kind: "previewing" })
  | (PreviewBase<T> & { kind: "restored"; baseSnap: string });

const clonePlain = <V>(v: V): V => {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) {
    const out: unknown[] = [];
    for (let i = 0; i < v.length; i++) out.push(clonePlain(v[i]));
    return out as unknown as V;
  }
  const out: Record<string, unknown> = {};
  for (const k in v) out[k] = clonePlain((v as Record<string, unknown>)[k]);
  return out as V;
};

export const createDoc = <T>(name: string, hooks: Hooks<T>): Doc<T> => {
  const mergeMode = name === "sound" ? "sound" : name === "cam" || name === "shots";
  const recoveryKey =
    hooks.recoveryKey === false ? null : (hooks.recoveryKey ?? `studio.draft:${name}`);
  let data: T | null = null,
    kept = "null",
    diskJson = "null",
    unconfirmed: string | undefined,
    previewState: PreviewState<T> = { kind: "live" },
    cachedPreviewSnap: { raw: string; parsed: T } | null = null;
  const clonePreviewSnap = (snapshot: string): T => {
    if (cachedPreviewSnap?.raw !== snapshot)
      cachedPreviewSnap = { raw: snapshot, parsed: JSON.parse(snapshot) as T };
    return clonePlain(cachedPreviewSnap.parsed);
  };
  let readSequence = 0;
  let writeRevision = 0;
  let appliedRead: { sequence: number; writeRevision: number; response: Response | null } = {
    sequence: 0,
    writeRevision: 0,
    response: null,
  };
  const recoveryStorageKey = () => {
    if (!recoveryKey) return null;
    const scope = activeProjectScope();
    if (!scope) return recoveryKey;
    const encoded = encodeURIComponent(scope);
    return recoveryKey.includes(scope) || recoveryKey.includes(encoded)
      ? recoveryKey
      : `${recoveryKey}:${encoded}`;
  };
  const clearRecovery = () => {
    const key = recoveryStorageKey();
    if (!key) return;
    const storage = getSessionStorage();
    if (!storage) return;
    stored.remove(key, storage);
  };
  const persistRecovery = () => {
    const key = recoveryStorageKey();
    if (!key) return;
    const storage = getSessionStorage();
    if (!storage) return;
    const outgoing =
      (side.lifecycle.kind === "saving" ? side.lifecycle.outgoing : undefined) ?? unconfirmed;
    if (!isUnsaved(side) && !outgoing) {
      stored.remove(key, storage);
      return;
    }
    const project = JSON.stringify(activeProjectScope() || "default");
    const version = JSON.stringify(side.version);
    const uncertain = outgoing && outgoing !== kept ? `,"outgoing":${outgoing}` : "";
    if (
      !stored.set(
        key,
        `{"project":${project},"version":${version},"base":${diskJson},"data":${kept}${uncertain}}`,
        storage,
      )
    )
      say(
        `Could not keep the ${side.label} draft for reload. Copy or confirm it to preserve your edits.`,
        6000,
      );
  };
  const recoveryBase = (base: unknown, outgoing: unknown, current: unknown) =>
    isDocument(outgoing) && equalJson(mergeEdits(base, outgoing, current, mergeMode).data, current)
      ? outgoing
      : base;
  const readRecovery = (): {
    version: string;
    base: unknown;
    data: T;
    outgoing?: unknown;
  } | null => {
    const key = recoveryStorageKey();
    if (!key || side.version) return null;
    const storage = getSessionStorage();
    if (!storage) return null;
    const raw = stored.get(key, storage);
    if (!raw) return null;
    try {
      const copy = JSON.parse(raw) as {
        project?: unknown;
        version?: unknown;
        base?: unknown;
        data?: unknown;
        outgoing?: unknown;
      } | null;
      const expectedProject = activeProjectScope() || "default";
      if (
        !copy ||
        typeof copy !== "object" ||
        (typeof copy.project === "string" && copy.project !== expectedProject) ||
        !isDocument(copy.data)
      ) {
        stored.remove(key, storage);
        return null;
      }
      return {
        version: typeof copy.version === "string" ? copy.version : "",
        base: isDocument(copy.base) ? copy.base : null,
        data: copy.data as T,
        outgoing: copy.outgoing,
      };
    } catch {
      stored.remove(key, storage);
      return null;
    }
  };
  const clearExternalFlags = () => {
    side.externalUpdate = false;
    side.externalVersion = undefined;
    side.conflict = false;
  };
  const setDirtyFlag = (dirty: boolean) => {
    if (!dirty) {
      side.recovered = false;
      unlink(side);
    }
    if (side.lifecycle.kind === "saving") {
      side.lifecycle = { ...side.lifecycle, dirtyDuringSave: dirty };
    } else if (dirty) {
      side.lifecycle =
        side.lifecycle.kind === "dirty"
          ? { ...side.lifecycle, failed: false }
          : { kind: "dirty", timer: null, failed: false };
    } else {
      side.cancelTimer();
      side.lifecycle = { kind: "clean" };
    }
  };
  const publishCommitted = (next: T, external = false) => {
    const old = data;
    data = next;
    cachedPreviewSnap = null;
    hooks.tidy?.(data);
    hooks.changed({ external, preview: false });
    emitMutated(name);
    hooks.replaced?.(old, { external });
  };
  const side: Side = {
    name,
    label: hooks.label,
    draftKey: hooks.draftKey ?? name,
    data: () => JSON.parse(kept),
    draftBase: () => JSON.parse(diskJson),
    planRestore: (copy, got) => {
      const base = side.draftBase();
      const local = side.data();
      const rebase = got.version !== side.version;
      const current = rebase ? mergeEdits(base, local, got.data, mergeMode).data : local;
      const { data: restored, retained } = mergeEdits(copy.base, copy.data, current, mergeMode);
      const changed = !equalJson(current, restored);
      return {
        data: restored,
        changed,
        overlaps: retained.length,
        apply: () => {
          if (rebase) {
            if (base === null) take(got as Got<T>);
            else {
              side.version = got.version;
              side.accept(base, got.data);
            }
          }
          if (!changed) return;
          const snap = side.swap(JSON.stringify(restored));
          undos.push({ side, snap, group });
          if (undos.length > 100) undos.shift();
        },
      };
    },
    version: "",
    externalUpdate: false,
    externalVersion: undefined,
    conflict: false,
    lifecycle: { kind: "clean" },
    recovered: false,
    partners: new Set(),
    later: (ms = 300) => {
      side.cancelTimer();
      if (side.lifecycle.kind === "saving") return;
      const timer = window.setTimeout(() => {
        if (canAutoSave(side)) void save(side);
        else {
          side.cancelTimer();
          side.saved?.("pending");
          emitPending();
        }
      }, ms);
      if (side.lifecycle.kind === "dirty") {
        side.lifecycle = { ...side.lifecycle, timer };
      } else {
        side.lifecycle = { kind: "dirty", timer, failed: false };
      }
    },
    load: () => load(),
    saved: hooks.saved,
    onConflict: hooks.onConflict,
    beginSave: () => {
      side.cancelTimer();
      side.lifecycle = { kind: "saving", dirtyDuringSave: false };
      if (!unconfirmed) return;
      const outgoing = JSON.parse(unconfirmed);
      return (async () => {
        const r = await getFile(`/api/${name}${name === "sound" ? "?lanes=1" : ""}`, "interactive");
        if (!r.ok) throw new Error("Could not check the previous save");
        const got = (await r.json()) as Got<T>;
        side.version = got.version;
        side.accept(recoveryBase(side.draftBase(), outgoing, got.data), got.data);
      })();
    },
    recordOutgoing: (sent) => {
      if (!recoveryKey || side.lifecycle.kind !== "saving") return;
      side.lifecycle.outgoing = JSON.stringify(sent);
      persistRecovery();
    },
    markUnconfirmedSave: () => {
      if (side.lifecycle.kind === "saving" && side.lifecycle.outgoing) unconfirmed = side.lifecycle.outgoing;
    },
    cancelTimer: () => {
      if (side.lifecycle.kind === "dirty" && side.lifecycle.timer !== null) {
        clearTimeout(side.lifecycle.timer);
        side.lifecycle = { ...side.lifecycle, timer: null };
      }
    },
    accept: (sent, canonical) => {
      writeRevision++;
      if (previewState.kind === "previewing") previewState = { ...previewState, held: null };
      unconfirmed = undefined;
      if (side.lifecycle.kind === "saving") side.lifecycle.outgoing = undefined;
      if (equalJson(sent, canonical)) {
        diskJson = JSON.stringify(sent);
        const stillUnsaved = kept !== diskJson;
        setDirtyFlag(stillUnsaved);
        persistRecovery();
        if (!stillUnsaved) clearExternalFlags();
        emitPending();
        return stillUnsaved;
      }
      const diskCopy = structuredClone(canonical) as T;
      hooks.tidy?.(diskCopy);
      diskJson = JSON.stringify(diskCopy);
      const next = mergeEdits(sent, JSON.parse(kept), canonical, mergeMode).data as T;
      kept = JSON.stringify(next);
      const stillUnsaved = !equalJson(next, canonical);
      setDirtyFlag(stillUnsaved);
      persistRecovery();
      if (!stillUnsaved) clearExternalFlags();
      for (const list of [undos, redos])
        for (const entry of list)
          if (entry.side === side)
            entry.snap = JSON.stringify(
              mergeEdits(sent, JSON.parse(entry.snap), canonical, mergeMode).data,
            );
      if (previewState.kind !== "previewing") publishCommitted(next, true);
      emitPending();
      return stillUnsaved;
    },
    swap: (snap) => {
      const old = data,
        was = kept;
      data = JSON.parse(snap);
      previewState = { kind: "live" };
      cachedPreviewSnap = null;
      hooks.tidy?.(data!);
      kept = JSON.stringify(data);
      const dirty = kept !== diskJson;
      const needsReload = !dirty && side.externalUpdate;
      setDirtyFlag(dirty);
      persistRecovery();
      if (!dirty) clearExternalFlags();
      hooks.changed({ external: false, preview: false });
      emitMutated(name);
      hooks.replaced?.(old, { external: false });
      if (!dirty) {
        side.cancelTimer();
        side.saved?.(null);
      } else if (canAutoSave(side)) side.later();
      else side.saved?.("pending");
      emitPending();
      if (needsReload) void side.load();
      return was;
    },
    revert: () => {
      side.cancelTimer();
      clearRecovery();
      clearExternalFlags();
      if (!isUnsaved(side) || diskJson === "null") return;
      const old = data;
      data = JSON.parse(diskJson) as T;
      previewState = { kind: "live" };
      cachedPreviewSnap = null;
      hooks.tidy?.(data);
      kept = JSON.stringify(data);
      side.lifecycle =
        side.lifecycle.kind === "saving"
          ? { ...side.lifecycle, dirtyDuringSave: false }
          : { kind: "clean" };
      side.recovered = false;
      if (!isSaving(side)) unconfirmed = undefined;
      unlink(side);
      persistRecovery();
      forget(side);
      hooks.changed({ external: false, preview: false });
      hooks.replaced?.(old, { external: false });
      hooks.saved?.(null);
    },
  };
  sides.add(side);
  const take = (got: Got<T>) => {
    const recovery = readRecovery();
    if (side.version && side.version !== got.version) forget(side);
    side.version = got.version;
    unconfirmed = undefined;
    previewState = { kind: "live" };
    cachedPreviewSnap = null;
    const old = data,
      before = old !== null && hooks.received ? (JSON.parse(kept) as T) : null;
    data = got.data;
    hooks.tidy?.(data);
    diskJson = JSON.stringify(data);
    if (recovery) {
      if (recovery.base !== null) {
        const { base, outgoing } = recovery;
        data = mergeEdits(
          recoveryBase(base, outgoing, data),
          recovery.data,
          data,
          mergeMode,
        ).data as T;
      } else {
        data = structuredClone(recovery.data);
      }
      hooks.tidy?.(data);
    }
    kept = JSON.stringify(data);
    side.cancelTimer();
    const isRecovered = recovery !== null && kept !== diskJson;
    side.recovered = isRecovered;
    setDirtyFlag(isRecovered);
    if (isRecovered && recovery.version && recovery.version !== got.version) {
      side.externalUpdate = true;
      side.externalVersion = got.version;
      side.conflict = false;
    } else if (!isRecovered) {
      clearExternalFlags();
    }
    persistRecovery();
    hooks.changed({ external: true, preview: false });
    emitMutated(name);
    hooks.replaced?.(old, { external: true });
    if (before !== null && !equalJson(before, data)) hooks.received?.(before, data);
    hooks.saved?.(side.recovered ? "pending" : null);
    emitPending();
  };
  const release = () => {
    if (previewState.kind !== "restored") return;
    if (previewState.held) {
      take(previewState.held);
    } else if (previewState.committedAtStart !== kept) {
      const restored = previewState.baseSnap;
      previewState = { kind: "live" };
      if (restored !== kept) publishCommitted(JSON.parse(kept));
    }
  };
  const load = async (query = "", observe?: ObserveDocRead) => {
    const sequence = ++readSequence;
    const superseded = () =>
      appliedRead.writeRevision === writeRevision && sequence <= appliedRead.sequence;
    while (true) {
      if (isSaving(side)) {
        await Promise.resolve();
        await [...pending].find(([, team]) => team.includes(side))?.[0];
      }
      const before = writeRevision;
      const onJson = observe?.();
      const response = await getFile(`/api/${name}${query}`);
      if (superseded() && (!response.ok || !onJson)) return appliedRead.response;
      const got = response.ok ? ((await response.json()) as Got<T>) : null;
      if (superseded()) {
        if (got) onJson?.(got, "superseded");
        return appliedRead.response;
      }
      if (before !== writeRevision || isSaving(side)) continue;
      appliedRead = { sequence, writeRevision, response: response.ok ? response : null };
      if (!got) {
        onJson?.(null, "missing");
        return null;
      }
      onJson?.(got, "current");
      if (isUnsaved(side)) {
        if (got.version && got.version !== side.version) {
          if (!side.externalUpdate || side.externalVersion !== got.version) {
            side.externalUpdate = true;
            side.externalVersion = got.version;
            hooks.onExternalUpdate?.(got);
            emitPending();
          }
        } else if (got.version === side.version && side.externalUpdate) {
          side.externalUpdate = false;
          side.externalVersion = undefined;
          emitPending();
        }
        return response;
      }
      if (previewState.kind === "previewing") {
        previewState = { ...previewState, held: got.version === side.version ? null : got };
      } else if (got.version !== side.version) take(got);
      return response;
    }
  };
  return {
    get data() {
      return data;
    },
    load,
    edit: (change: (d: T) => void) => {
      if (!data) return;
      cachedPreviewSnap = null;
      const prevPreview = previewState;
      previewState = { kind: "live" };
      const editBase = prevPreview.kind === "restored" ? prevPreview.baseSnap : null;
      if (editBase !== null) data = JSON.parse(editBase);
      else if (prevPreview.kind === "previewing" || JSON.stringify(data) !== kept)
        data = JSON.parse(kept);
      change(data!);
      hooks.tidy?.(data!);
      if (editBase !== null)
        data = mergeEdits(JSON.parse(editBase), data, JSON.parse(kept), mergeMode).data;
      const next = JSON.stringify(data);
      if (next === kept) {
        hooks.changed({ external: false, preview: false });
        if (prevPreview.kind !== "live" && prevPreview.held) take(prevPreview.held);
        return;
      }
      if (touched) touched.add(side);
      else group++;
      undos.push({ side, snap: kept, group });
      if (undos.length > 100) undos.shift();
      redos.length = 0;
      emitHistory();
      kept = next;
      const dirty = next !== diskJson;
      const needsReload = !dirty && side.externalUpdate;
      setDirtyFlag(dirty);
      persistRecovery();
      if (!dirty) clearExternalFlags();
      hooks.changed({ external: false, preview: false });
      emitMutated(name);
      if (!dirty) {
        side.cancelTimer();
        side.saved?.(null);
      } else if (canAutoSave(side)) side.later();
      else side.saved?.("pending");
      emitPending();
      if (needsReload) void side.load();
    },
    preview: (change: (d: T) => void, from?: (current: T) => T) => {
      if (data) {
        const next = from && previewState.kind === "previewing" ? from(data) : data;
        change(next);
        data = next;
        if (previewState.kind === "live") {
          previewState = { kind: "previewing", committedAtStart: kept, held: null };
        } else {
          const { committedAtStart, held } = previewState;
          previewState = { kind: "previewing", committedAtStart, held };
        }
        hooks.changed({ external: false, preview: true });
      }
    },
    previewFrom: (snapshot: string, change: (d: T) => void) => {
      if (!data) return;
      const next = clonePreviewSnap(snapshot);
      change(next);
      data = next;
      if (previewState.kind === "live") {
        previewState = { kind: "previewing", committedAtStart: kept, held: null };
      } else {
        const { committedAtStart, held } = previewState;
        previewState = { kind: "previewing", committedAtStart, held };
      }
      hooks.changed({ external: false, preview: true });
    },
    snapshot: () => JSON.stringify(data),
    restore: (snap: string) => {
      if (previewState.kind !== "previewing") return;
      const { held, committedAtStart } = previewState;
      previewState = { kind: "restored", baseSnap: snap, committedAtStart, held };
      data = cachedPreviewSnap?.raw === snap ? clonePlain(cachedPreviewSnap.parsed) : JSON.parse(snap);
      cachedPreviewSnap = null;
      hooks.changed({ external: false, preview: false });
      if (held || committedAtStart !== kept) queueMicrotask(release);
    },
  };
};

const step = (from: Entry[], to: Entry[], word: string) => {
  const g = from[from.length - 1]?.group;
  if (g === undefined) return false;
  const sides = new Set<Side>();
  while (from[from.length - 1]?.group === g) {
    const e = from.pop()!;
    sides.add(e.side);
    to.push({ side: e.side, snap: e.side.swap(e.snap), group: g });
  }
  link(sides);
  emitPending();
  emitHistory();
  say(word);
  return true;
};
export const undo = () => step(undos, redos, "Undone");
export const redo = () => step(redos, undos, "Redone");
export const canUndo = () => undos.length > 0,
  canRedo = () => redos.length > 0;
