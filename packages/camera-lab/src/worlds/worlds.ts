import type { WorldItem, WorldItemKind, WorldMeta, WorldsManifest } from "./types";

export type { WorldItem, WorldItemKind, WorldMeta, WorldsManifest } from "./types";

let manifestPromise: Promise<WorldsManifest> | null = null;

export const loadWorldsManifest = (): Promise<WorldsManifest> => {
  if (!manifestPromise) {
    manifestPromise = fetch("/worlds.json")
      .then((res) => {
        if (!res.ok) throw new Error(`worlds.json: HTTP ${res.status}`);
        return res.json() as Promise<WorldsManifest>;
      })
      .catch((err) => {
        manifestPromise = null;
        throw err;
      });
  }
  return manifestPromise;
};

export const worldItemKey = (item: Pick<WorldItem, "kind" | "id">): string => `${item.kind}:${item.id}`;

export const worldItemThumbUrl = (item: Pick<WorldItem, "still">): string | null =>
  item.still ? `/${item.still}` : null;

export const formatWorldSize = (size: readonly [number, number, number]): string =>
  `${size.map((v) => (v >= 10 ? v.toFixed(0) : v.toFixed(1))).join(" x ")} m`;

export const formatWorldMb = (mb: number): string => (mb >= 100 ? `${mb.toFixed(0)} MB` : `${mb.toFixed(1)} MB`);

export const WORLD_KIND_LABEL: Record<WorldItemKind, string> = {
  area: "Area",
  corner: "Corner",
  object: "Object",
};
