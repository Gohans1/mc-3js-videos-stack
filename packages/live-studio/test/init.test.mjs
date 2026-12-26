import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const STUDIO = resolve(import.meta.dirname, "..");
const put = (root, file, value) => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), typeof value === "string" ? value : JSON.stringify(value));
};

test("init dry-run makes no writes and preserves custom project files on rerun", () => {
  const root = mkdtempSync(join(tmpdir(), "studio-init-"));
  const studio = join(root, "packages/live-studio");
  const init = (...args) =>
    spawnSync(process.execPath, [join(studio, "init.mjs"), ...args], { cwd: root, encoding: "utf8", timeout: 20_000 });
  try {
    mkdirSync(studio, { recursive: true });
    cpSync(join(STUDIO, "init.mjs"), join(studio, "init.mjs"));
    for (const dir of ["src", "demo"]) cpSync(join(STUDIO, dir), join(studio, dir), { recursive: true });
    symlinkSync(join(STUDIO, "node_modules"), join(studio, "node_modules"), process.platform === "win32" ? "junction" : "dir");
    put(root, "package.json", { name: "fixture-root", private: true, workspaces: ["packages/*", "films/*"] });
    put(studio, "package.json", { name: "live-studio", type: "module" });

    expect(init("project", "--dry-run").status).toBe(0);
    expect(existsSync(join(root, "project"))).toBe(false);

    put(root, "films/test/package.json", {
      name: "test",
      dependencies: { "live-studio": "workspace:*" },
      scripts: { studio: "custom" },
    });
    put(root, "films/test/src/scene.ts", "custom scene");
    const r = init("films/test");
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(readFileSync(join(root, "films/test/package.json"), "utf8")).scripts.studio).toBe("custom");
    expect(readFileSync(join(root, "films/test/src/scene.ts"), "utf8")).toBe("custom scene");
    expect(realpathSync(join(root, "films/test/node_modules/live-studio"))).toBe(realpathSync(studio));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
