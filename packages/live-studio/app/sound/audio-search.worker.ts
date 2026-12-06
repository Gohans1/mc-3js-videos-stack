import { type AudioSearchIndex, createAudioSearchIndex } from "./audio-search";
import {
  extractLibrarySearchDoc,
  type LibraryKitOverlay,
  sortLibraryItemsByScore,
} from "./library-view";
import type { LibraryItem } from "./sound";

export type SearchWorkerRequest =
  | { type: "corpus"; corpusId: number; packed: string; length: number }
  | {
      type: "search";
      reqId: number;
      corpusId: number;
      query: string;
      overlayEntries?: Array<[number, LibraryKitOverlay]>;
      overlayKey?: number;
    };

export interface SearchWorkerResponse {
  reqId: number;
  corpusId: number;
  query: string;
  indices: Int32Array;
  scores: Float64Array;
}

type SearchableItem = LibraryItem & { _idx: number };

let currentCorpusId = -1;
let currentItems: SearchableItem[] = [];
let baseIndex: AudioSearchIndex<SearchableItem> | null = null;
let cachedOverlayKey = -1;
let cachedOverlayItems: SearchableItem[] = [];
let cachedOverlayMap: Map<number, LibraryKitOverlay> | null = null;
let cachedOverlayIndex: AudioSearchIndex<SearchableItem> | null = null;

const unpackCorpus = (packed: string, length: number): SearchableItem[] => {
  const out: SearchableItem[] = Array.from({ length });
  if (length === 0) return out;
  const lines = packed.split("\u0002");
  for (let i = 0; i < length; i++) {
    const line = lines[i] ?? "";
    const cols = line.split("\u0001");
    out[i] = {
      _idx: i,
      name: cols[0] ?? "",
      family: cols[1] || undefined,
      title: cols[2] || undefined,
      for: cols[3] || undefined,
      category: cols[4] || undefined,
      source: cols[5] || undefined,
      origin: (cols[6] as LibraryItem["origin"]) || undefined,
      kind: (cols[7] as LibraryItem["kind"]) || undefined,
      variant: cols[8] ? Number(cols[8]) : undefined,
      contentId: cols[9] === "1" || undefined,
      seconds: 0,
    };
  }
  return out;
};

const ensureBaseIndex = () => {
  if (baseIndex) return baseIndex;
  baseIndex = createAudioSearchIndex(currentItems, (item) => extractLibrarySearchDoc(item));
  return baseIndex;
};

const emitSorted = (
  reqId: number,
  corpusId: number,
  query: string,
  ordered: readonly SearchableItem[],
  scoreMap: ReadonlyMap<LibraryItem, number>,
) => {
  const len = ordered.length;
  const indices = new Int32Array(len);
  const scores = new Float64Array(len);
  for (let i = 0; i < len; i++) {
    const item = ordered[i]!;
    indices[i] = item._idx;
    scores[i] = scoreMap.get(item) ?? 0;
  }
  const resp: SearchWorkerResponse = {
    reqId,
    corpusId,
    query,
    indices,
    scores,
  };
  (self as unknown as { postMessage: (d: unknown, t: Transferable[]) => void }).postMessage(
    resp,
    [indices.buffer, scores.buffer],
  );
};

self.onmessage = (ev: MessageEvent<SearchWorkerRequest>) => {
  const msg = ev.data;
  if (msg.type === "corpus") {
    currentCorpusId = msg.corpusId;
    currentItems = unpackCorpus(msg.packed, msg.length);
    baseIndex = null;
    cachedOverlayKey = -1;
    cachedOverlayItems = [];
    cachedOverlayMap = null;
    cachedOverlayIndex = null;
    ensureBaseIndex();
    return;
  }
  if (msg.corpusId !== currentCorpusId) return;
  const idxEngine = ensureBaseIndex();
  const baseHits = idxEngine.search(msg.query);
  const hasOverlay = msg.overlayEntries && msg.overlayEntries.length > 0;
  if (!hasOverlay) {
    const scoreMap = new Map<LibraryItem, number>();
    const rawItems: SearchableItem[] = Array.from({ length: baseHits.length });
    for (let i = 0; i < baseHits.length; i++) {
      const h = baseHits[i]!;
      rawItems[i] = h.item;
      scoreMap.set(h.item, h.score);
    }
    const sorted = sortLibraryItemsByScore(rawItems, scoreMap);
    emitSorted(msg.reqId, msg.corpusId, msg.query, sorted, scoreMap);
    return;
  }
  const ovKey = msg.overlayKey ?? -1;
  if (!cachedOverlayIndex || cachedOverlayKey !== ovKey) {
    cachedOverlayKey = ovKey;
    const map = new Map<number, LibraryKitOverlay>();
    const ovItems: SearchableItem[] = [];
    for (const [docIdx, ov] of msg.overlayEntries!) {
      map.set(docIdx, ov);
      ovItems.push(currentItems[docIdx]!);
    }
    cachedOverlayMap = map;
    cachedOverlayItems = ovItems;
    cachedOverlayIndex = createAudioSearchIndex(cachedOverlayItems, (item) =>
      extractLibrarySearchDoc(item, cachedOverlayMap!.get(item._idx)),
    );
  }
  const ovHits = cachedOverlayIndex.search(msg.query);
  const scoreMap = new Map<LibraryItem, number>();
  for (let i = 0; i < baseHits.length; i++) {
    const h = baseHits[i]!;
    scoreMap.set(h.item, h.score);
  }
  for (let i = 0; i < ovHits.length; i++) {
    const h = ovHits[i]!;
    const prev = scoreMap.get(h.item);
    if (prev === undefined || h.score > prev) scoreMap.set(h.item, h.score);
  }
  const mergedItems = [...scoreMap.keys()] as SearchableItem[];
  const sorted = sortLibraryItemsByScore(mergedItems, scoreMap);
  emitSorted(msg.reqId, msg.corpusId, msg.query, sorted, scoreMap);
};
