import AudioSearchWorker from "./audio-search.worker.ts?worker";
import type { SearchWorkerRequest, SearchWorkerResponse } from "./audio-search.worker";
import type { LibraryKitOverlay } from "./library-view";
import type { LibraryItem } from "./sound";

export interface AsyncAudioSearchResult {
  query: string;
  itemsRef: readonly LibraryItem[];
  kitRef: Readonly<Record<string, LibraryKitOverlay>> | undefined;
  matched: LibraryItem[];
  scores: Map<LibraryItem, number>;
  preSortedByScore: boolean;
}

const MIN_WORKER_ITEMS = 512;

let worker: Worker | null = null;
let workerUnavailable = false;
let workerFactory: () => Worker = () => new AudioSearchWorker();
let corpusSeq = 0;
let lastItemsRef: readonly LibraryItem[] | null = null;
let lastKitRef: Readonly<Record<string, LibraryKitOverlay>> | undefined;
let lastOverlayKey = 0;
let cachedOverlayEntries: Array<[number, LibraryKitOverlay]> = [];
let nextReqId = 0;

const availabilityListeners = new Set<() => void>();

const pending = new Map<
  number,
  {
    itemsRef: readonly LibraryItem[];
    kitRef: Readonly<Record<string, LibraryKitOverlay>> | undefined;
    resolve: (result: AsyncAudioSearchResult) => void;
    onError?: () => void;
  }
>();

const notifyAvailability = () => {
  for (const listener of Array.from(availabilityListeners)) {
    try {
      listener();
    } catch {}
  }
};

export const isAudioSearchWorkerAvailable = (): boolean =>
  typeof Worker !== "undefined" && !workerUnavailable;

export const subscribeAudioSearchWorkerAvailability = (listener: () => void): (() => void) => {
  availabilityListeners.add(listener);
  return () => {
    availabilityListeners.delete(listener);
  };
};

const failWorker = () => {
  const wasAvailable = !workerUnavailable;
  workerUnavailable = true;
  const activeWorker = worker;
  worker = null;
  lastItemsRef = null;
  lastKitRef = undefined;
  cachedOverlayEntries = [];
  if (activeWorker) {
    activeWorker.onmessage = null;
    activeWorker.onerror = null;
    activeWorker.onmessageerror = null;
    try {
      activeWorker.terminate();
    } catch {}
  }
  const entries = Array.from(pending.values());
  pending.clear();
  for (const entry of entries) {
    try {
      entry.onError?.();
    } catch {}
  }
  if (wasAvailable) notifyAvailability();
};

const getWorker = (): Worker | null => {
  if (!isAudioSearchWorkerAvailable()) return null;
  if (worker) return worker;
  let created: Worker;
  try {
    created = workerFactory();
  } catch {
    failWorker();
    return null;
  }
  worker = created;
  created.onerror = (ev) => {
    ev?.preventDefault?.();
    if (worker === created) failWorker();
  };
  created.onmessageerror = () => {
    if (worker === created) failWorker();
  };
  created.onmessage = (ev: MessageEvent<SearchWorkerResponse>) => {
    if (worker !== created) return;
    const msg = ev.data;
    if (
      !msg ||
      typeof msg.reqId !== "number" ||
      !msg.indices ||
      !msg.scores ||
      msg.indices.length !== msg.scores.length
    ) {
      failWorker();
      return;
    }
    const entry = pending.get(msg.reqId);
    if (!entry) return;
    const items = entry.itemsRef;
    const len = msg.indices.length;
    const matched: LibraryItem[] = Array.from({ length: len });
    const scores = new Map<LibraryItem, number>();
    for (let i = 0; i < len; i++) {
      const item = items[msg.indices[i]!];
      if (!item) {
        failWorker();
        return;
      }
      matched[i] = item;
      scores.set(item, msg.scores[i]!);
    }
    pending.delete(msg.reqId);
    entry.resolve({
      query: msg.query,
      itemsRef: items,
      kitRef: entry.kitRef,
      matched,
      scores,
      preSortedByScore: true,
    });
  };
  return created;
};

const cleanJoinedRow = (
  x: LibraryItem,
): string => {
  const s = `${x.name ?? ""}\u0001${x.family ?? ""}\u0001${x.title ?? ""}\u0001${x.for ?? ""}\u0001${x.category ?? ""}\u0001${x.source ?? ""}\u0001${x.origin ?? ""}\u0001${x.kind ?? ""}\u0001${x.variant ?? ""}\u0001${x.contentId ? "1" : ""}`;
  return s;
};

const cleanSep = (v: string | undefined): string => {
  if (!v) return "";
  return v.includes("\u0001") || v.includes("\u0002")
    ? v.replaceAll("\u0001", " ").replaceAll("\u0002", " ")
    : v;
};

const packCorpus = (items: readonly LibraryItem[]): string => {
  const n = items.length;
  const rows: string[] = Array.from({ length: n });
  let needsClean = false;
  for (let i = 0; i < n; i++) {
    const x = items[i]!;
    const row = cleanJoinedRow(x);
    if (
      !needsClean &&
      ((x.name && (x.name.includes("\u0001") || x.name.includes("\u0002"))) ||
        (x.title && (x.title.includes("\u0001") || x.title.includes("\u0002"))))
    ) {
      needsClean = true;
    }
    rows[i] = row;
  }
  if (!needsClean) return rows.join("\u0002");
  for (let i = 0; i < n; i++) {
    const x = items[i]!;
    rows[i] =
      `${cleanSep(x.name)}\u0001${cleanSep(x.family)}\u0001${cleanSep(x.title)}\u0001${cleanSep(x.for)}\u0001${cleanSep(x.category)}\u0001${cleanSep(x.source)}\u0001${cleanSep(x.origin)}\u0001${cleanSep(x.kind)}\u0001${x.variant ?? ""}\u0001${x.contentId ? "1" : ""}`;
  }
  return rows.join("\u0002");
};

const itemIndexMapCache = new WeakMap<readonly LibraryItem[], Map<string, number>>();
const getItemIndexMap = (items: readonly LibraryItem[]): Map<string, number> => {
  let map = itemIndexMapCache.get(items);
  if (map) return map;
  map = new Map<string, number>();
  for (let i = 0; i < items.length; i++) {
    map.set(items[i]!.name, i);
  }
  itemIndexMapCache.set(items, map);
  return map;
};

const syncCorpus = (w: Worker, items: readonly LibraryItem[]): number | null => {
  if (lastItemsRef === items) return corpusSeq;
  const nextCorpusSeq = corpusSeq + 1;
  const msg: SearchWorkerRequest = {
    type: "corpus",
    corpusId: nextCorpusSeq,
    packed: packCorpus(items),
    length: items.length,
  };
  try {
    w.postMessage(msg);
  } catch {
    failWorker();
    return null;
  }
  lastItemsRef = items;
  lastKitRef = undefined;
  cachedOverlayEntries = [];
  corpusSeq = nextCorpusSeq;
  return corpusSeq;
};

const syncOverlays = (
  items: readonly LibraryItem[],
  kitItems?: Readonly<Record<string, LibraryKitOverlay>>,
): { entries: Array<[number, LibraryKitOverlay]>; overlayKey: number } => {
  if (lastKitRef === kitItems) {
    return { entries: cachedOverlayEntries, overlayKey: lastOverlayKey };
  }
  lastKitRef = kitItems;
  lastOverlayKey += 1;
  const entries: Array<[number, LibraryKitOverlay]> = [];
  if (kitItems) {
    const keys = Object.keys(kitItems);
    if (keys.length > 0) {
      const idxMap = getItemIndexMap(items);
      for (let k = 0; k < keys.length; k++) {
        const name = keys[k]!;
        const idx = idxMap.get(name);
        if (idx === undefined) continue;
        const ov = kitItems[name]!;
        if (ov.displayName?.trim() || ov.note?.trim() || (ov.tags && ov.tags.length > 0)) {
          entries.push([idx, { displayName: ov.displayName, note: ov.note, tags: ov.tags }]);
        }
      }
    }
  }
  cachedOverlayEntries = entries;
  return { entries, overlayKey: lastOverlayKey };
};

export const preloadAudioSearchWorker = (): void => {
  getWorker();
};

export const warmAudioSearchWorker = (items: readonly LibraryItem[]): void => {
  if (items.length <= MIN_WORKER_ITEMS) return;
  const w = getWorker();
  if (!w) return;
  syncCorpus(w, items);
};

export const requestAudioSearchWorker = (
  items: readonly LibraryItem[],
  query: string,
  kitItems: Readonly<Record<string, LibraryKitOverlay>> | undefined,
  onResult: (result: AsyncAudioSearchResult) => void,
  onError?: () => void,
): (() => void) | null => {
  if (items.length <= MIN_WORKER_ITEMS) return null;
  const w = getWorker();
  if (!w) return null;
  const cId = syncCorpus(w, items);
  if (cId === null) return null;
  const { entries, overlayKey } = syncOverlays(items, kitItems);
  const reqId = ++nextReqId;
  let cancelled = false;
  pending.set(reqId, {
    itemsRef: items,
    kitRef: kitItems,
    resolve: (res) => {
      if (!cancelled) onResult(res);
    },
    onError: () => {
      if (!cancelled) onError?.();
    },
  });
  const msg: SearchWorkerRequest = {
    type: "search",
    reqId,
    corpusId: cId,
    query,
    overlayEntries: entries,
    overlayKey,
  };
  try {
    w.postMessage(msg);
  } catch {
    pending.delete(reqId);
    failWorker();
    return null;
  }
  return () => {
    cancelled = true;
    pending.delete(reqId);
  };
};

export const resetAudioSearchWorkerForTests = (factory?: () => Worker): void => {
  const activeWorker = worker;
  worker = null;
  workerUnavailable = false;
  workerFactory = factory ?? (() => new AudioSearchWorker());
  corpusSeq = 0;
  lastItemsRef = null;
  lastKitRef = undefined;
  lastOverlayKey = 0;
  cachedOverlayEntries = [];
  nextReqId = 0;
  pending.clear();
  if (activeWorker) {
    activeWorker.onmessage = null;
    activeWorker.onerror = null;
    activeWorker.onmessageerror = null;
    try {
      activeWorker.terminate();
    } catch {}
  }
  notifyAvailability();
};

export const pendingAudioSearchCountForTests = (): number => pending.size;
