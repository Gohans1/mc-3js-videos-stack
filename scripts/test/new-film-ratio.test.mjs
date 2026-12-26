import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";

import { parseNewFilmArgs, parseTailscaleDnsName } from "../new_film.ts";

const REPO = resolve(import.meta.dirname, "../..");
const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const put = (root, file, value) => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), typeof value === "string" ? value : JSON.stringify(value));
};

function makeFixture() {
  const root = mkdtempSync(join(tmpdir(), "new-film-ratio-"));
  for (const file of [
    "scripts/new_film.ts",
    "scripts/link.ts",
    "scripts/vault.mjs",
    "packages/live-studio/init.mjs",
    "packages/mc-assets/pick.mjs",
    "packages/mc-assets/src/catalog.ts",
    "packages/mc-assets/src/picks-manifest.ts",
  ]) {
    if (existsSync(join(REPO, file))) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      cpSync(join(REPO, file), join(root, file));
    }
  }
  cpSync(join(REPO, "packages/live-studio/demo"), join(root, "packages/live-studio/demo"), { recursive: true });
  put(root, "package.json", { private: true, workspaces: ["packages/*", "films/*"], scripts: { "real-asset": "bun real-asset.ts" } });
  put(root, "packages/live-studio/package.json", { name: "live-studio", type: "module" });
  symlinkSync(
    join(REPO, "packages/live-studio/src"),
    join(root, "packages/live-studio/src"),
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
    "live-studio": { camTimeline: "src/timeline/cam.json", liveLanes: true },
  });
  for (const file of ["src/scene.ts", "src/edit.ts", "sound.py", ".gitignore"]) put(root, `templates/film/${file}`, "");
  put(root, "templates/film/src/edit.json", {});
  put(root, "templates/film/pack/picks.json", []);
  put(root, "templates/real-film/package.json", {
    name: "__NAME__",
    type: "module",
    dependencies: { "live-studio": "workspace:*" },
    scripts: { studio: "bun node_modules/live-studio/src/live.mjs __PORT__" },
    "live-studio": { template: "real-film", camTimeline: "src/timeline/cam.json" },
  });
  for (const file of ["src/scene.ts", "src/edit.ts", "sound.py", ".gitignore"]) put(root, `templates/real-film/${file}`, "");
  put(root, "templates/real-film/src/edit.json", {});
  return root;
}

function makeFakeTailscaleBin(dir, payloadJson) {
  const binDir = join(dir, "fake-bin");
  mkdirSync(binDir, { recursive: true });
  if (process.platform === "win32") {
    const jsonFile = join(binDir, "ts-status.json");
    writeFileSync(jsonFile, payloadJson);
    writeFileSync(join(binDir, "tailscale.cmd"), `@echo off\r\ntype "${jsonFile}"\r\nexit /b 0\r\n`);
  } else {
    const sh = join(binDir, "tailscale");
    writeFileSync(sh, `#!/bin/sh\nprintf '%s' ${JSON.stringify(payloadJson)}\n`);
    chmodSync(sh, 0o755);
  }
  return binDir;
}

test("parseNewFilmArgs and parseTailscaleDnsName reject duplicate ratios and unsafe hostnames", () => {
  expect(parseNewFilmArgs(["--ratio", "9:16", "short-one", "47920"])).toEqual({
    name: "short-one",
    portArg: "47920",
    ratio: "9:16",
  });
  expect(parseNewFilmArgs(["dup", "--ratio", "4:3", "--ratio", "9:16"]).duplicateRatio).toBe(true);
  expect(parseNewFilmArgs(["real-one", "--template", "real-film"])).toEqual({
    name: "real-one",
    portArg: undefined,
    template: "real-film",
  });
  expect(parseNewFilmArgs(["dup", "--template", "film", "--template", "real-film"]).duplicateTemplate).toBe(
    true,
  );
  expect(parseTailscaleDnsName(JSON.stringify({ Self: { DNSName: "Studio-PC.tail123.ts.net." } }))).toBe(
    "studio-pc.tail123.ts.net",
  );
  for (const bad of ["   ", "foo/bar", "a;rm", ".leading.ts.net", "bad..host", "host\nline2"]) {
    expect(parseTailscaleDnsName(JSON.stringify({ Self: { DNSName: bad } }))).toBeNull();
  }
  expect(parseTailscaleDnsName("{not json")).toBeNull();
});

test("new_film validates --ratio before copying, sets live-studio.ratio, and seeds .live_hosts", () => {
  const root = makeFixture();
  const runNew = (args, extraEnv = {}) => {
    const env = { ...process.env, MC_VAULT_EXTERNAL: join(root, "external"), ...extraEnv };
    delete env.MC_VAULT_ROOT;
    return spawnSync(process.execPath, [join(root, "scripts/new_film.ts"), ...args], {
      cwd: root,
      encoding: "utf8",
      timeout: 20_000,
      env,
    });
  };
  try {
    const badRatio = runNew(["bad-ratio", "--ratio", "4:3"]);
    expect(badRatio.status, badRatio.stderr).toBe(2);
    expect(existsSync(join(root, "films/bad-ratio"))).toBe(false);

    const fakeBin = makeFakeTailscaleBin(root, JSON.stringify({ Self: { DNSName: "Gohans-Box.tailabc.ts.net." } }));
    const r1 = runNew(["short-vid", "47925", "--ratio", "9:16", "--template", "film"], { PATH: `${fakeBin}${delimiter}${process.env.PATH ?? ""}` });
    expect(r1.status, r1.stderr).toBe(0);
    const pkg = json(join(root, "films/short-vid/package.json"));
    expect(pkg["live-studio"]).toMatchObject({ ratio: "9:16", camTimeline: "src/timeline/cam.json", liveLanes: true });
    expect(readFileSync(join(root, "films/short-vid/.live_hosts"), "utf8").trim()).toBe("gohans-box.tailabc.ts.net");

    writeFileSync(join(root, "films/short-vid/.live_hosts"), "custom.tail.ts.net\n");
    const r2 = runNew(["--ratio", "16:9", "wide-vid", "47926"], { PATH: `${fakeBin}${delimiter}${process.env.PATH ?? ""}` });
    expect(r2.status, r2.stderr).toBe(0);
    expect(readFileSync(join(root, "films/wide-vid/.live_hosts"), "utf8").trim()).toBe("custom.tail.ts.net");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 120_000);

test("new_film --template real-film copies that template and skips the Minecraft vault", () => {
  const root = makeFixture();
  rmSync(join(root, "vault"), { recursive: true, force: true });
  const runNew = (args) => {
    const env = { ...process.env, MC_VAULT_EXTERNAL: join(root, "external") };
    delete env.MC_VAULT_ROOT;
    return spawnSync(process.execPath, [join(root, "scripts/new_film.ts"), ...args], {
      cwd: root,
      encoding: "utf8",
      timeout: 20_000,
      env,
    });
  };
  try {
    const badTemplate = runNew(["bad-tpl", "--template", "cartoon"]);
    expect(badTemplate.status, badTemplate.stderr).toBe(2);
    expect(existsSync(join(root, "films/bad-tpl"))).toBe(false);

    const r = runNew(["real-vid", "47930", "--template", "real-film"]);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("bun run studio:lite --detach");
    const pkg = json(join(root, "films/real-vid/package.json"));
    expect(pkg.name).toBe("real-vid");
    expect(pkg["live-studio"]).toMatchObject({ template: "real-film" });

    put(root, "packages/film-worlds/starters/plaza/src/edit.json", JSON.stringify({ place: "plaza" }));
    put(root, "real-asset.ts", 'await Bun.write("installed.json", JSON.stringify(process.argv.slice(2)));');
    const elsewhere = runNew(["lost-vid", "--world", "nowhere"]);
    expect(elsewhere.status).toBe(2);
    expect(elsewhere.stderr).toContain("plaza");
    expect(existsSync(join(root, "films/lost-vid"))).toBe(false);
    const inside = runNew(["plaza-vid", "47931", "--world", "plaza"]);
    expect(inside.status, inside.stderr).toBe(0);
    expect(json(join(root, "films/plaza-vid/src/edit.json"))).toEqual({ place: "plaza" });
    expect(json(join(root, "installed.json"))).toEqual(["pack", "install", "plaza", "--film", join(root, "films/plaza-vid")]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 120_000);
