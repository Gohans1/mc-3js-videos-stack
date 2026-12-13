import type { HdriSun } from "../../packages/film-stage/src/hdri-sun";
import type { ClipFacts } from "../../packages/real-actor/src/clip-facts";
import { matchScore, queryWords, wordHits } from "./lists";

export type ShelfEntry = {
  id: string;
  facts?: ClipFacts;
  sun?: HdriSun;
  name: string;
  type: "model" | "hdri" | "texture" | "motion";
  inplace?: boolean;
  res?: string;
  categories: string[];
  tags: string[];
  size?: string;
  polycount?: number;
  license: string;
  licenseUrl?: string;
  author?: string;
  url: string;
  files: string[];
  MB: number;
};

export const sunTag = (sun?: HdriSun) =>
  sun &&
  (sun.hard
    ? `hard sun at azimuth ${sun.azimuth.toFixed(0)}, elevation ${sun.elevation.toFixed(0)}`
    : "soft light");

export const clipEntries = (
  ledger: Record<string, any>,
  facts: Record<string, ClipFacts>,
  megabytes: (file: string) => number,
): ShelfEntry[] =>
  Object.entries(ledger).map(([file, e]) => ({
    id: `mixamo:${e.id}`,
    name: e.title,
    type: "motion",
    inplace: Boolean(e.inplace),
    facts: facts[file],
    categories: [e.inplace ? "mixamo in-place" : "mixamo"],
    tags: facts[file]
      ? [
          facts[file].moves,
          facts[file].from,
          facts[file].to,
          facts[file].pose ? "pose" : facts[file].loops ? "loop" : "once",
          ...(facts[file].turn ? ["turn", `turns ${facts[file].turn}`] : []),
        ]
      : [],
    license: e.license,
    url: e.url,
    files: [file],
    MB: megabytes(file),
  }));

export const entryKey = (e: ShelfEntry) => `${e.id}${e.inplace ? "#in-place" : ""}`;

const RRF_K = 60;
const FUSE_DEPTH = 100;

const wordRank = (entries: readonly ShelfEntry[], query: string) => {
  const terms = queryWords(query);
  return entries
    .map((e, index) => {
      const words = [e.id, e.name, e.type, ...e.categories, ...e.tags, sunTag(e.sun) ?? ""];
      return {
        index,
        hits: wordHits(words, terms),
        score: matchScore(words, e.name, terms),
        held: Number(Boolean(e.facts?.pose) && !terms.includes("pose")),
      };
    })
    .filter((r) => !terms.length || r.hits > 0)
    .sort((a, b) => b.score - a.score || a.held - b.held)
    .map((r) => r.index);
};

export type ShelfHit = { index: number; match: "words" | "meaning" };

export function rankShelf(
  entries: readonly ShelfEntry[],
  query: string,
  meaning?: { scores: Float32Array; floor: number },
): ShelfHit[] {
  const words = wordRank(entries, query);
  if (!meaning || !queryWords(query).length)
    return words.map((index) => ({ index, match: "words" }));
  const { scores, floor } = meaning;
  const close = [...scores.keys()]
    .filter((i) => scores[i]! >= floor)
    .sort((a, b) => scores[b]! - scores[a]!)
    .slice(0, FUSE_DEPTH);
  const fused = new Map<number, number>();
  for (const list of [words.slice(0, FUSE_DEPTH), close])
    list.forEach((i, rank) => fused.set(i, (fused.get(i) ?? 0) + 1 / (RRF_K + rank + 1)));
  const worded = new Set(words);
  return [
    ...[...fused].sort((a, b) => b[1] - a[1]).map(([index]) => index),
    ...words.slice(FUSE_DEPTH).filter((i) => !fused.has(i)),
  ].map((index) => ({ index, match: worded.has(index) ? "words" : "meaning" }));
}
