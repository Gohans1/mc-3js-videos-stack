import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync } from "node:fs";
import { join } from "node:path";

import { changedRenderAsset } from "./render-assets.mjs";
import { atomicWriteSync } from "./safe-fs.mjs";

export const BAKE_STORE_DIR = "node_modules/.vite/live-studio-bake-cache";

export const createBakeStore = (project, { keep = 48 } = {}) => {
  const dir = join(project, BAKE_STORE_DIR);
  const files = () => {
    try {
      return readdirSync(dir).map((name) => join(dir, name));
    } catch {
      return [];
    }
  };
  const usedAt = (file) => statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;
  const prune = () => {
    const newestFirst = files().sort((a, b) => usedAt(b) - usedAt(a));
    for (const file of newestFirst.slice(keep)) rmSync(file, { force: true });
  };
  return {
    load(key) {
      const found = {};
      const seen = new Map();
      for (const file of files()) {
        try {
          const saved = JSON.parse(readFileSync(file, "utf8"));
          if (saved.key !== key || changedRenderAsset(project, saved.assetInputs, seen)) continue;
          found[saved.id] = saved.data;
          utimesSync(file, new Date(), new Date());
        } catch {}
      }
      return found;
    },
    save(key, id, assetInputs, bytes) {
      mkdirSync(dir, { recursive: true });
      const name = createHash("sha256").update(JSON.stringify([key, id])).digest("hex").slice(0, 32);
      const record = { key, id, assetInputs, data: bytes.toString("base64") };
      atomicWriteSync(join(dir, `${name}.json`), JSON.stringify(record));
      prune();
    },
  };
};
