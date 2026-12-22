import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { changedRenderAsset } from "./render-assets.mjs";
import { atomicWriteSync } from "./safe-fs.mjs";
import { renderIdentity } from "./video.mjs";

export const STILL_RECORDS = ".stamps";

// the freshness rule of a chunk (same key, same served files), one record a picture so two renders never rewrite one file
export const createStillStore = (project, renders) => {
  const dir = join(renders, STILL_RECORDS);
  const recordFile = (name) => join(dir, `${name}.json`);
  return {
    record(name, key, assetInputs) {
      mkdirSync(dir, { recursive: true });
      atomicWriteSync(recordFile(name), JSON.stringify({ key, assetInputs, ...renderIdentity(join(renders, name)) }));
    },
    isCurrent(name, key, seen = new Map()) {
      try {
        const saved = JSON.parse(readFileSync(recordFile(name), "utf8"));
        const now = renderIdentity(join(renders, name));
        if (saved.key !== key || saved.size !== now.size || saved.mtimeMs !== now.mtimeMs) return false;
        return Boolean(saved.assetInputs) && !changedRenderAsset(project, saved.assetInputs, seen);
      } catch {
        return false;
      }
    },
  };
};
