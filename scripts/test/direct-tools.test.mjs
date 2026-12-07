import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "../..");

test("catalogue maintenance tools pass their bounded regression suite", () => {
  const result = spawnSync("python", [join(ROOT, "packages/clip-catalog/test_tools.py")], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 60_000,
  });
  expect(result.status, result.stdout + result.stderr).toBe(0);
}, 65_000);
