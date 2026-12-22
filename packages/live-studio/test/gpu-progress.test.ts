import { describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { holdRenderCacheEntry, pruneRenderCache } from "../src/render-cache.mjs";

const temp = () => mkdtempSync(join(tmpdir(), "gpu-progress-"));
const MIN = 60_000;

describe("a build a job still serves from", () => {
  const entry = (root: string, name: string, minutesAgo: number) => {
    const dir = join(root, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "page.js"), "1");
    const when = new Date(Date.now() - minutesAgo * MIN);
    utimesSync(dir, when, when);
    return dir;
  };

  test("survives any number of newer builds until its process is gone", () => {
    const root = temp();
    try {
      const held = entry(root, "queued-job", 60);
      holdRenderCacheEntry(held);
      const when = new Date(Date.now() - 60 * MIN);
      utimesSync(held, when, when);
      for (let i = 0; i < 5; i++) entry(root, `newer-${i}`, i);

      pruneRenderCache(root, { keep: 4, protect: ["newer-0"] });
      expect(existsSync(join(held, "page.js"))).toBe(true);

      pruneRenderCache(root, { keep: 3, protect: ["newer-0"], isAlive: () => false });
      expect(existsSync(held)).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("keeps a live job's unrenamed build however old it is", () => {
    const root = temp();
    try {
      const tmp = entry(root, `.tmp-abc-${process.pid}`, 6 * 60);
      pruneRenderCache(root, {});
      expect(existsSync(tmp)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
