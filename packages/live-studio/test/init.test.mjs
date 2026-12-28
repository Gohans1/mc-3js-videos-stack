import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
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
    for (const dir of ["src", "demo", "render"]) cpSync(join(STUDIO, dir), join(studio, dir), { recursive: true });
    cpSync(resolve(STUDIO, "../../scripts/vault.mjs"), join(root, "scripts/vault.mjs"));
    const link = (from, to) => symlinkSync(from, to, process.platform === "win32" ? "junction" : "dir");
    link(join(STUDIO, "node_modules"), join(studio, "node_modules"));
    for (const workspace of ["film-kit", "film-stage", "mc-actor", "mc-assets", "real-actor"]) link(resolve(STUDIO, "..", workspace), join(root, "packages", workspace));
    put(root, "package.json", { name: "fixture-root", private: true, workspaces: ["packages/live-studio", "films/*"] });
    put(root, "vault.json", { root: "./vault", requiredDirectories: ["packs"], film_links: {} });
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
    expect(statSync(join(root, "films/test/src/scene.ts")).size).toBe("custom scene".length);
    expect(realpathSync(join(root, "films/test/node_modules/live-studio"))).toBe(realpathSync(studio));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
