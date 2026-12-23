import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const REPO = resolve(import.meta.dirname, "../..");
const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const put = (root, file, value) => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), typeof value === "string" ? value : JSON.stringify(value));
};
const run = (root, file, args = []) =>
  spawnSync(process.execPath, [join(root, file), ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 20_000,
    env: { ...process.env, MC_VAULT_EXTERNAL: join(root, "external") },
  });

const fixture = () => {
  const root = mkdtempSync(join(tmpdir(), "film-bootstrap-"));
  for (const file of [
    "scripts/new_film.ts",
    "scripts/setup.mjs",
    "scripts/link.ts",
    "scripts/vault.mjs",
    "packages/live-studio/init.mjs",
    "packages/live-studio/render/target.ts",
    "packages/mc-assets/pick.mjs",
    "packages/mc-assets/src/catalog.ts",
    "packages/mc-assets/src/picks-manifest.ts",
  ]) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    cpSync(join(REPO, file), join(root, file));
  }
  cpSync(join(REPO, "packages/live-studio/src"), join(root, "packages/live-studio/src"), { recursive: true });
  cpSync(join(REPO, "packages/live-studio/demo"), join(root, "packages/live-studio/demo"), { recursive: true });
  put(root, "package.json", { name: "fixture-root", private: true, workspaces: ["packages/*", "films/*"] });
  put(root, "packages/live-studio/package.json", { name: "live-studio", type: "module" });
  symlinkSync(
    join(REPO, "packages/live-studio/node_modules"),
    join(root, "packages/live-studio/node_modules"),
    process.platform === "win32" ? "junction" : "dir",
  );
  symlinkSync(
    join(REPO, "packages/mc-assets/node_modules"),
    join(root, "packages/mc-assets/node_modules"),
    process.platform === "win32" ? "junction" : "dir",
  );
  put(root, "vault.json", { root: "./vault", requiredDirectories: ["packs"], film_links: { mc: "jar" } });
  mkdirSync(join(root, "vault/jar"), { recursive: true });
  mkdirSync(join(root, "vault/packs"), { recursive: true });
  mkdirSync(join(root, "films"), { recursive: true });
  put(root, "templates/film/package.json", {
    name: "__NAME__",
    type: "module",
    dependencies: { "live-studio": "workspace:*" },
    scripts: { studio: "bun node_modules/live-studio/src/live.mjs __PORT__" },
  });
  for (const file of ["src/scene.ts", "src/edit.ts", "sound.py", ".gitignore"]) put(root, `templates/film/${file}`, "");
  put(root, "templates/film/CAPABILITIES.md", "# sentinel atlas\n");
  put(root, "templates/film/node_modules/stale.txt", "skip");
  put(root, "templates/film/renders/old.jpg", "skip");
  put(root, "templates/film/src/__pycache__/nested.pyc", "skip");
  put(root, "templates/film/src/edit.json", {});
  put(root, "templates/film/pack/picks.json", []);
  return root;
};

test("init dry-run makes no writes and preserves custom project files on rerun", () => {
  const root = fixture();
  try {
    expect(run(root, "packages/live-studio/init.mjs", ["project", "--dry-run"]).status).toBe(0);
    expect(existsSync(join(root, "project"))).toBe(false);

    put(root, "films/test/package.json", {
      name: "test",
      dependencies: { "live-studio": "workspace:*" },
      scripts: { studio: "custom" },
    });
    put(root, "films/test/src/scene.ts", "custom scene");
    const r = run(root, "packages/live-studio/init.mjs", ["films/test"]);
    expect(r.status, r.stderr).toBe(0);
    expect(json(join(root, "films/test/package.json")).scripts.studio).toBe("custom");
    expect(readFileSync(join(root, "films/test/src/scene.ts"), "utf8")).toBe("custom scene");
    expect(realpathSync(join(root, "films/test/node_modules/live-studio"))).toBe(
      realpathSync(join(root, "packages/live-studio")),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("new-film validates duplicate ports, workspace names, and prepared vault before copying", () => {
  const root = fixture();
  try {
    put(root, "films/old/package.json", {
      name: "different-name",
      scripts: { studio: "bun node_modules/live-studio/src/live.mjs 65535" },
    });
    for (const args of [["fresh", "65535"], ["fresh"], ["live-studio"], ["different-name"], ["fixture-root"]]) {
      expect(run(root, "scripts/new_film.ts", args).status).toBe(2);
      expect(existsSync(join(root, "films", args[0]))).toBe(false);
    }
    put(root, "vault.json", { ...json(join(root, "vault.json")), requiredFiles: ["jar/client_assets.zip"] });
    const missingVault = run(root, "scripts/new_film.ts", ["fresh", "47921", "--template", "film"]);
    expect(missingVault.status).toBe(1);
    expect(missingVault.stderr).toContain("setup:vault");
    expect(existsSync(join(root, "films/fresh"))).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("new-film copies template + CAPABILITIES.md while skipping caches, links cleanly, and setup forwards --vault-zip", () => {
  const root = fixture();
  try {
    const r = run(root, "scripts/new_film.ts", ["fresh", "47920", "--template", "film"]);
    expect(r.status, r.stderr).toBe(0);
    const film = join(root, "films/fresh");
    expect(json(join(film, "package.json")).scripts.studio).toContain("47920");
    expect(readFileSync(join(film, "CAPABILITIES.md"), "utf8")).toBe("# sentinel atlas\n");
    expect(existsSync(join(film, "node_modules/stale.txt"))).toBe(false);
    expect(existsSync(join(film, "renders/old.jpg"))).toBe(false);
    expect(existsSync(join(film, "src/__pycache__/nested.pyc"))).toBe(false);
    expect(existsSync(join(film, "assets/public/picked.zip"))).toBe(true);
    expect(realpathSync(join(film, "assets/public/mc"))).not.toBe(realpathSync(join(root, "vault/jar")));
    expect(run(root, "scripts/new_film.ts", ["fresh"]).status).toBe(1);

    rmSync(join(root, "vault/packs"), { recursive: true });
    put(
      root,
      "scripts/setup_vault.mjs",
      `import { mkdirSync, writeFileSync } from "node:fs";
writeFileSync("vault/received-args.json", JSON.stringify(process.argv.slice(2)));
mkdirSync("vault/packs", { recursive: true });`,
    );
    const s = run(root, "scripts/setup.mjs", ["--vault-zip", "D:/core.zip", "--vault-zip", "D:/heavy.zip"]);
    expect(s.status, s.stderr).toBe(0);
    expect(json(join(root, "vault/received-args.json"))).toEqual(["--vault-zip", "D:/core.zip", "--vault-zip", "D:/heavy.zip"]);

    const chkBad = spawnSync(process.execPath, ["run", "check"], { cwd: REPO, encoding: "utf8", timeout: 10_000 });
    expect(chkBad.status).toBe(2);
    expect(chkBad.stderr).toContain("bun run --cwd films/<name> check");
    const chkHelp = spawnSync(process.execPath, ["run", "check", "--help"], { cwd: REPO, encoding: "utf8", timeout: 10_000 });
    expect(chkHelp.status).toBe(0);
    expect(chkHelp.stdout).toContain("bun run --cwd films/<name> check");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
