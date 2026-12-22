import { mkdirSync, readFileSync, statSync, utimesSync } from "node:fs";
import { join } from "node:path";

import { changedRenderAsset } from "./render-assets.mjs";
import { atomicWriteSync } from "./safe-fs.mjs";
import { renderIdentity } from "./video.mjs";

export const STILL_RECORDS = ".stamps";

export const createStillStore = (project, renders) => {
  const dir = join(renders, STILL_RECORDS);
  const recordFile = (name) => join(dir, `${name}.json`);
  const changedAt = (file) => statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;
  return {
    claim(name, at = new Date()) {
      try {
        utimesSync(recordFile(name), at, at);
      } catch (error) {
        if (error?.code !== "ENOENT") throw error;
      }
    },
    usedSince(name, time) {
      return Math.max(changedAt(join(renders, name)), changedAt(recordFile(name))) >= time;
    },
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
