import { equalJson, mergeEdits } from "../../src/merge-edits.mjs";
import { getFile, postJson } from "./net";
import { say, showError } from "./store";

export type SaveState = "busy" | "fail" | "pending" | null;
export interface ChangeMeta {
  external: boolean;
}
export interface PendingDoc {
  name: string;
  label: string;
  externalUpdate?: boolean;
  externalVersion?: string;
  conflict?: boolean;
}

export interface Doc<T> {
  readonly data: T | null;
  load: (query?: string, onJson?: (got: unknown) => void) => Promise<Response | null>;
  edit: (change: (d: T) => void) => void;
  preview: (change: (d: T) => void) => void;
  snapshot: () => string;
  restore: (snap: string) => void;
}
export interface Hooks<T> {
  label: string;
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
  | { kind: "saving"; dirtyDuringSave: boolean };

interface Side {
  name: string;
  label: string;
  data: () => unknown;
  version: string;
  externalUpdate: boolean;
  externalVersion: string | undefined;
  conflict: boolean;
  lifecycle: SaveLifecycle;
  partners: Set<Side>;
  later: (ms?: number) => void;
  load: () => Promise<unknown>;
  saved?: (state: SaveState) => void;
  onConflict?: (doc: PendingDoc) => void;
  swap: (snap: string) => string;
  accept: (sent: unknown, data: unknown) => boolean;
  revert: () => void;
  cancelTimer: () => void;
}
const isSaving = (s: Side) => s.lifecycle.kind === "saving";
const isUnsaved = (s: Side) =>
  s.lifecycle.kind === "dirty" || (s.lifecycle.kind === "saving" && s.lifecycle.dirtyDuringSave);
const sides = new Set<Side>();
const pending = new Set<Promise<void>>();
let autoSave = true;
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
export const isAutoSave = () => autoSave;
export const setAutoSave = (on: boolean) => {
  if (autoSave === on) return;
  autoSave = on;
  for (const s of sides) {
    if (s.lifecycle.kind !== "dirty") continue;
    if (autoSave) {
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

type Entry = { side: Side; snap: string; group: number };
const undos: Entry[] = [],
  redos: Entry[] = [];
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
  const all = [...sides];
  for (const s of all) for (const o of all) if (o !== s) s.partners.add(o);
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
  } finally {
    touched = null;
  }
};
const forget = (side: Side) => {
  for (const list of [undos, redos])
    for (let i = list.length - 1; i >= 0; i--) if (list[i].side === side) list.splice(i, 1);
};
const teamOf = (side: Side) => {
  const team = new Set([side]);
  for (const s of team) for (const p of s.partners) team.add(p);
  return [...team];
};

const saveTeam = async (me: Side) => {
  const team = teamOf(me);
  if (team.some(isSaving)) {
    if (!isSaving(me)) me.later();
    return;
  }
  if (team.some((s) => s.data() === null)) return;
  for (const s of team) {
    s.cancelTimer();
    s.lifecycle = { kind: "saving", dirtyDuringSave: false };
    s.partners.clear();
    s.saved?.("busy");
  }
  const one = team.length === 1,
    labels = team.map((s) => s.label).join(" + ");
  const sent = new Map(team.map((s) => [s, s.data()]));
  const failed = () => {
    link(team);
    for (const s of team) {
      s.lifecycle = { kind: "dirty", timer: null, failed: true };
      s.saved?.("fail");
    }
  };
  try {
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
      s.saved?.(stillUnsaved && !autoSave ? "pending" : null);
    }
    emitPending();
    if (got.retained?.length)
      say(`Kept your edits while merging ${labels}: ${got.retained.join(", ")}`, 6000);
  } catch {
    failed();
    if (autoSave) me.later(3000);
    emitPending();
    return;
  }
  for (const s of team) if (s.lifecycle.kind === "dirty" && autoSave) s.later();
};

const save = (side: Side) => {
  side.cancelTimer();
  if (!isUnsaved(side)) return Promise.resolve();
  const request = saveTeam(side);
  pending.add(request);
  request.then(
    () => pending.delete(request),
    () => pending.delete(request),
  );
  return request;
};
export const flushDocs = async () => {
  for (const side of sides) side.cancelTimer();
  await Promise.all(pending);
  for (const side of sides) if (isUnsaved(side)) await save(side);
  emitPending();
  if ([...sides].some((side) => isUnsaved(side) || isSaving(side)))
    throw new Error(
      "Some edits could not be saved. Resolve the save error before saving or restoring a version.",
    );
};

export const confirmDocs = async (): Promise<boolean> => {
  try {
    await flushDocs();
    return pendingSnapshot.length === 0;
  } catch {
    emitPending();
    return false;
  }
};

export const keepMineDocs = async (): Promise<boolean> => {
  const targets = [...sides].filter((s) => isUnsaved(s) || s.conflict);
  if (!targets.length) return true;
  for (const s of targets) s.cancelTimer();
  await Promise.all(pending);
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
  return await confirmDocs();
};

export const exportPendingDrafts = (): string => {
  const out: Record<string, unknown> = {};
  for (const s of sides) {
    if (isUnsaved(s) || s.conflict) out[s.name] = s.data();
  }
  return JSON.stringify(out, null, 2);
};

export const revertDocs = async () => {
  const dirty = [...sides].filter((s) => isUnsaved(s) || s.conflict);
  for (const s of sides) s.cancelTimer();
  if (!dirty.length) return;
  for (const s of dirty) {
    s.revert();
    emitMutated(s.name);
  }
  emitPending();
  await Promise.all(dirty.map((s) => s.load()));
};

type Got<T> = { version: string; data: T };
type PreviewState<T> =
  | { kind: "live" }
  | { kind: "previewing"; held: Got<T> | null }
  | { kind: "restored"; baseSnap: string; held: Got<T> | null };

export const createDoc = <T>(name: string, hooks: Hooks<T>): Doc<T> => {
  const orderedRows = name === "cam" || name === "shots";
  const recoveryKey =
    hooks.recoveryKey === false ? null : (hooks.recoveryKey ?? `studio.draft:${name}`);
  let data: T | null = null,
    kept = "null",
    diskJson = "null",
    previewState: PreviewState<T> = { kind: "live" };
  const recoveryStorageKey = () => {
    if (!recoveryKey) return null;
    const scope = activeProjectScope();
    return scope ? `${recoveryKey}:${encodeURIComponent(scope)}` : recoveryKey;
  };
  const persistRecovery = () => {
    const key = recoveryStorageKey();
    if (!key) return;
    const storage = getSessionStorage();
    if (!storage) return;
    try {
      storage.setItem(
        key,
        JSON.stringify({
          project: activeProjectScope() || "default",
          version: side.version,
          data: JSON.parse(kept),
        }),
      );
    } catch {}
  };
  const clearRecovery = () => {
    const key = recoveryStorageKey();
    if (!key) return;
    const storage = getSessionStorage();
    if (!storage) return;
    try {
      storage.removeItem(key);
    } catch {}
  };
  const readRecovery = (): { version: string; data: T } | null => {
    const key = recoveryStorageKey();
    if (!key) return null;
    const storage = getSessionStorage();
    if (!storage) return null;
    try {
      const raw = storage.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { project?: unknown; version?: unknown; data?: unknown };
      const expectedProject = activeProjectScope() || "default";
      if (
        !parsed ||
        typeof parsed !== "object" ||
        (typeof parsed.project === "string" && parsed.project !== expectedProject) ||
        !("data" in parsed) ||
        parsed.data === null
      ) {
        clearRecovery();
        return null;
      }
      return {
        version: typeof parsed.version === "string" ? parsed.version : "",
        data: parsed.data as T,
      };
    } catch {
      clearRecovery();
      return null;
    }
  };
  const clearExternalFlags = () => {
    side.externalUpdate = false;
    side.externalVersion = undefined;
    side.conflict = false;
  };
  const setDirtyFlag = (dirty: boolean) => {
    if (side.lifecycle.kind === "saving") {
      side.lifecycle = { kind: "saving", dirtyDuringSave: dirty };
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
  const side: Side = {
    name,
    label: hooks.label,
    data: () => JSON.parse(kept),
    version: "",
    externalUpdate: false,
    externalVersion: undefined,
    conflict: false,
    lifecycle: { kind: "clean" },
    partners: new Set(),
    later: (ms = 300) => {
      side.cancelTimer();
      if (side.lifecycle.kind === "saving") return;
      const timer = window.setTimeout(() => save(side), ms);
      if (side.lifecycle.kind === "dirty") {
        side.lifecycle = { ...side.lifecycle, timer };
      } else {
        side.lifecycle = { kind: "dirty", timer, failed: false };
      }
    },
    load: () => load(),
    saved: hooks.saved,
    onConflict: hooks.onConflict,
    cancelTimer: () => {
      if (side.lifecycle.kind === "dirty" && side.lifecycle.timer !== null) {
        clearTimeout(side.lifecycle.timer);
        side.lifecycle = { ...side.lifecycle, timer: null };
      }
    },
    accept: (sent, canonical) => {
      if (equalJson(sent, canonical)) {
        diskJson = JSON.stringify(sent);
        const stillUnsaved = kept !== diskJson;
        setDirtyFlag(stillUnsaved);
        if (stillUnsaved) persistRecovery();
        else {
          clearRecovery();
          clearExternalFlags();
        }
        emitPending();
        return stillUnsaved;
      }
      const diskCopy = structuredClone(canonical) as T;
      hooks.tidy?.(diskCopy);
      diskJson = JSON.stringify(diskCopy);
      const old = data;
      const next = mergeEdits(sent, JSON.parse(kept), canonical, orderedRows).data as T;
      kept = JSON.stringify(next);
      const stillUnsaved = !equalJson(next, canonical);
      setDirtyFlag(stillUnsaved);
      if (stillUnsaved) persistRecovery();
      else {
        clearRecovery();
        clearExternalFlags();
      }
      for (const list of [undos, redos])
        for (const entry of list)
          if (entry.side === side)
            entry.snap = JSON.stringify(
              mergeEdits(sent, JSON.parse(entry.snap), canonical, orderedRows).data,
            );
      if (previewState.kind === "previewing") {
        previewState = { kind: "previewing", held: { version: side.version, data: next } };
      } else {
        data = next;
        hooks.tidy?.(data);
        hooks.changed({ external: true });
        emitMutated(name);
        hooks.replaced?.(old, { external: true });
      }
      emitPending();
      return stillUnsaved;
    },
    swap: (snap) => {
      const old = data,
        was = kept;
      data = JSON.parse(snap);
      previewState = { kind: "live" };
      hooks.tidy?.(data!);
      kept = JSON.stringify(data);
      const dirty = kept !== diskJson;
      const needsReload = !dirty && side.externalUpdate;
      setDirtyFlag(dirty);
      if (dirty) persistRecovery();
      else {
        clearRecovery();
        clearExternalFlags();
      }
      hooks.changed({ external: false });
      emitMutated(name);
      hooks.replaced?.(old, { external: false });
      if (!dirty) {
        side.cancelTimer();
        side.saved?.(null);
      } else if (autoSave) side.later();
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
      hooks.tidy?.(data);
      kept = JSON.stringify(data);
      side.lifecycle =
        side.lifecycle.kind === "saving"
          ? { kind: "saving", dirtyDuringSave: false }
          : { kind: "clean" };
      forget(side);
      hooks.changed({ external: false });
      hooks.replaced?.(old, { external: false });
      hooks.saved?.(null);
    },
  };
  sides.add(side);
  const take = (got: Got<T>) => {
    if (side.version && side.version !== got.version) forget(side);
    side.version = got.version;
    clearRecovery();
    clearExternalFlags();
    previewState = { kind: "live" };
    const old = data,
      before = old !== null && hooks.received ? (JSON.parse(kept) as T) : null;
    data = got.data;
    hooks.tidy?.(data);
    diskJson = kept = JSON.stringify(data);
    side.cancelTimer();
    side.lifecycle = { kind: "clean" };
    hooks.changed({ external: true });
    emitMutated(name);
    hooks.replaced?.(old, { external: true });
    if (before !== null && !equalJson(before, data)) hooks.received?.(before, data);
    hooks.saved?.(null);
    emitPending();
  };
  const tryRecoverOnBoot = (got: Got<T>): boolean => {
    const recovered = readRecovery();
    if (!recovered) return false;
    try {
      const diskCopy = structuredClone(got.data);
      hooks.tidy?.(diskCopy);
      const draftCopy = structuredClone(recovered.data);
      hooks.tidy?.(draftCopy);
      if (equalJson(draftCopy, diskCopy)) {
        clearRecovery();
        return false;
      }
      diskJson = JSON.stringify(diskCopy);
      data = draftCopy;
      kept = JSON.stringify(draftCopy);
      side.version = recovered.version || got.version;
      side.externalUpdate = Boolean(recovered.version && recovered.version !== got.version);
      side.externalVersion = side.externalUpdate ? got.version : undefined;
      side.conflict = false;
      previewState = { kind: "live" };
      side.cancelTimer();
      side.lifecycle = { kind: "dirty", timer: null, failed: false };
      hooks.changed({ external: true });
      emitMutated(name);
      hooks.replaced?.(null, { external: true });
      if (autoSave) side.later();
      else hooks.saved?.("pending");
      emitPending();
      return true;
    } catch {
      clearRecovery();
      return false;
    }
  };
  const release = () => {
    if (previewState.kind === "restored" && previewState.held) take(previewState.held);
  };
  const load = async (query = "", onJson?: (got: unknown) => void) => {
    const r = await getFile(`/api/${name}${query}`);
    if (!r.ok) return null;
    const got = (await r.json()) as Got<T>;
    onJson?.(got);
    if (!side.version && data === null && tryRecoverOnBoot(got)) return r;
    if (isUnsaved(side) || isSaving(side)) {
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
      return r;
    }
    if (got.version === side.version) return r;
    if (previewState.kind === "previewing") previewState = { kind: "previewing", held: got };
    else take(got);
    return r;
  };
  return {
    get data() {
      return data;
    },
    load,
    edit: (change: (d: T) => void) => {
      if (!data) return;
      const prevPreview = previewState;
      previewState = { kind: "live" };
      const editBase = prevPreview.kind === "restored" ? prevPreview.baseSnap : null;
      if (editBase !== null) data = JSON.parse(editBase);
      else if (prevPreview.kind === "previewing" || JSON.stringify(data) !== kept)
        data = JSON.parse(kept);
      change(data!);
      hooks.tidy?.(data!);
      if (editBase !== null)
        data = mergeEdits(JSON.parse(editBase), data, JSON.parse(kept), orderedRows).data;
      const next = JSON.stringify(data);
      if (next === kept) {
        hooks.changed({ external: false });
        if (prevPreview.kind !== "live" && prevPreview.held) take(prevPreview.held);
        return;
      }
      if (touched) touched.add(side);
      else group++;
      undos.push({ side, snap: kept, group });
      if (undos.length > 100) undos.shift();
      redos.length = 0;
      kept = next;
      const dirty = next !== diskJson;
      const needsReload = !dirty && side.externalUpdate;
      setDirtyFlag(dirty);
      if (dirty) persistRecovery();
      else {
        clearRecovery();
        clearExternalFlags();
      }
      hooks.changed({ external: false });
      emitMutated(name);
      if (!dirty) {
        side.cancelTimer();
        side.saved?.(null);
      } else if (autoSave) side.later();
      else side.saved?.("pending");
      emitPending();
      if (needsReload) void side.load();
    },
    preview: (change: (d: T) => void) => {
      if (data) {
        change(data);
        const held = previewState.kind === "live" ? null : previewState.held;
        previewState = { kind: "previewing", held };
        hooks.changed({ external: false });
      }
    },
    snapshot: () => JSON.stringify(data),
    restore: (snap: string) => {
      if (previewState.kind !== "previewing") return;
      const held = previewState.held;
      previewState = { kind: "restored", baseSnap: snap, held };
      data = JSON.parse(snap);
      hooks.changed({ external: false });
      if (held) queueMicrotask(release);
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
  say(word);
  return true;
};
export const undo = () => step(undos, redos, "Undone");
export const redo = () => step(redos, undos, "Redone");
export const canUndo = () => undos.length > 0,
  canRedo = () => redos.length > 0;
