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
let corpusSeq = 0;
let lastItemsRef: readonly LibraryItem[] | null = null;
let lastKitRef: Readonly<Record<string, LibraryKitOverlay>> | undefined;
let lastOverlayKey = 0;
let cachedOverlayEntries: Array<[number, LibraryKitOverlay]> = [];
let nextReqId = 0;

const pending = new Map<
  number,
  {
    itemsRef: readonly LibraryItem[];
    kitRef: Readonly<Record<string, LibraryKitOverlay>> | undefined;
    resolve: (result: AsyncAudioSearchResult) => void;
  }
>();

const getWorker = (): Worker | null => {
  if (typeof Worker === "undefined") return null;
  if (worker) return worker;
  worker = new AudioSearchWorker();
  worker.onmessage = (ev: MessageEvent<SearchWorkerResponse>) => {
    const msg = ev.data;
    const entry = pending.get(msg.reqId);
    if (!entry) return;
    pending.delete(msg.reqId);
    const items = entry.itemsRef;
    const len = msg.indices.length;
    const matched: LibraryItem[] = Array.from({ length: len });
    const scores = new Map<LibraryItem, number>();
    for (let i = 0; i < len; i++) {
      const item = items[msg.indices[i]!]!;
      matched[i] = item;
      scores.set(item, msg.scores[i]!);
    }
    entry.resolve({
      query: msg.query,
      itemsRef: items,
      kitRef: entry.kitRef,
      matched,
      scores,
      preSortedByScore: true,
    });
  };
  return worker;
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

const syncCorpus = (w: Worker, items: readonly LibraryItem[]): number => {
  if (lastItemsRef === items) return corpusSeq;
  lastItemsRef = items;
  lastKitRef = undefined;
  cachedOverlayEntries = [];
  corpusSeq += 1;
  const msg: SearchWorkerRequest = {
    type: "corpus",
    corpusId: corpusSeq,
    packed: packCorpus(items),
    length: items.length,
  };
  w.postMessage(msg);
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
): (() => void) | null => {
  if (items.length <= MIN_WORKER_ITEMS) return null;
  const w = getWorker();
  if (!w) return null;
  const cId = syncCorpus(w, items);
  const { entries, overlayKey } = syncOverlays(items, kitItems);
  const reqId = ++nextReqId;
  let cancelled = false;
  pending.set(reqId, {
    itemsRef: items,
    kitRef: kitItems,
    resolve: (res) => {
      if (!cancelled) onResult(res);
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
  w.postMessage(msg);
  return () => {
    cancelled = true;
    pending.delete(reqId);
  };
};
