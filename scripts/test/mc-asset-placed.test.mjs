import { afterAll, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { strToU8, unzipSync, zipSync } from "fflate";
import { Hono } from "hono";

import { openAssets } from "../../packages/live-studio/src/assets.mjs";

const ROOT = resolve(import.meta.dir, "../..");
const ASSET_MJS = join(ROOT, "scripts/asset.mjs");

const tmpRoots = [];
afterAll(() => {
  for (const dir of tmpRoots) rmSync(dir, { recursive: true, force: true });
});

function mkTmp(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tmpRoots.push(dir);
  return dir;
}

function makeEnv({ speedRate = 2 } = {}) {
  const root = mkTmp("mc-asset-placed-");
  const vault = join(root, "vault");
  const film = join(root, "film");
  mkdirSync(join(vault, "packs"), { recursive: true });
  mkdirSync(join(vault, "jar"), { recursive: true });
  mkdirSync(join(vault, "props/signs"), { recursive: true });
  mkdirSync(join(vault, "mcasset/1.21.11/entity-models/minecraft"), { recursive: true });
  mkdirSync(join(vault, "mcasset/1.21.11/entity-models/animations/minecraft"), { recursive: true });
  mkdirSync(join(film, "src/timeline"), { recursive: true });
  mkdirSync(join(film, "src/props"), { recursive: true });
  mkdirSync(join(film, "pack"), { recursive: true });
  writeFileSync(join(film, "src/scene.ts"), "");
  writeFileSync(join(film, "src/edit.json"), JSON.stringify({ end: 20 }));
  const conf = {
    shotsTimeline: "src/timeline/shots.json",
    textTimeline: "src/timeline/text.json",
    adjustmentTimeline: "src/timeline/adjust.json",
    soundTimeline: "src/timeline/audio.json",
    timingTimeline: "src/timeline/timing.json",
    sfx: "sound/sfx",
    keyFiles: { "src/timeline/placed.json": "placed" },
  };
  writeFileSync(join(film, "package.json"), JSON.stringify({ "live-studio": conf }));
  writeFileSync(join(film, conf.timingTimeline), JSON.stringify({ speeds: [{ from: 0, to: 20, rate: speedRate }] }));
  writeFileSync(join(film, conf.shotsTimeline), JSON.stringify([{ t: 0 }, { t: 10 }]));

  writeFileSync(
    join(vault, "jar/client_assets.zip"),
    zipSync({
      "assets/minecraft/blockstates/barrel.json": strToU8(JSON.stringify({ variants: { "facing=north": { model: "minecraft:block/barrel" } } })),
      "assets/minecraft/models/block/barrel.json": strToU8(JSON.stringify({ textures: { side: "minecraft:block/barrel_side" } })),
      "assets/minecraft/textures/block/barrel_side.png": new Uint8Array([1]),
    }),
  );
  for (const [pack, byte] of [["decor-mod.jar", 1], ["other-decor.jar", 9]]) {
    writeFileSync(
      join(vault, "packs", pack),
      zipSync({
        "assets/decor/blockstates/oak_chair.json": strToU8(JSON.stringify({ variants: { "facing=north": { model: "decor:block/oak_chair" } } })),
        "assets/decor/models/block/oak_chair.json": strToU8(JSON.stringify({ textures: { a: "decor:block/chair" } })),
        "assets/decor/textures/block/chair.png": new Uint8Array([byte]),
      }),
    );
  }
  writeFileSync(
    join(vault, "packs_index.json"),
    JSON.stringify({
      "decor-mod.jar": { title: "Decor Mod", slug: "decor-mod", type: "mod", license: { id: "MIT" } },
      "other-decor.jar": { title: "Other Decor", slug: "other-decor", type: "mod", license: { id: "Apache-2.0" } },
    }),
  );
  writeFileSync(join(vault, "mcasset/1.21.11/entity-models/minecraft/_list.json"), JSON.stringify({ files: ["armadillo.json"] }));
  writeFileSync(join(vault, "mcasset/1.21.11/entity-models/animations/minecraft/armadillo.json"), JSON.stringify({ animations: { walk: { length: 1.5, loop: true } } }));
  writeFileSync(join(vault, "props/signs/neon_sign.ts"), 'import * as THREE from "three"; export const makeNeon = () => new THREE.Group();');
  writeFileSync(join(vault, "props/signs/neon_sign.glb"), new Uint8Array([103, 108, 84, 70]));
  writeFileSync(join(vault, "props/bad_dep.ts"), 'import { helper } from "./shared_helper"; export const bad = helper;');
  writeFileSync(join(vault, "props/shared_helper.ts"), "export const helper = 1;");

  const run = (...args) =>
    spawnSync("bun", [ASSET_MJS, ...args], { cwd: film, env: { ...process.env, MC_VAULT_ROOT: vault }, encoding: "utf8", timeout: 20000 });
  const json = (...args) => {
    const r = run(...args);
    expect(r.status, r.stderr).toBe(0);
    return JSON.parse(r.stdout);
  };
  return { root, vault, film, conf, run, json };
}

test("pick, unpick, stale detection, conflicting sources/textures, and atomic error preservation", () => {
  const { vault, film, run, json } = makeEnv();
  expect(run("pick", "block:decor:oak_chair", "--film", film).status).toBe(2);

  json("pick", "block:decor:oak_chair", "--source", "decor-mod", "--no-build");
  expect(json("timeline", "--lane", "picks").zip.stale).toBe(true);
  json("use", "block:decor:oak_chair");
  expect(unzipSync(readFileSync(join(film, "assets/public/picked.zip")))["assets/decor/blockstates/oak_chair.json"]).toBeDefined();
  expect(json("timeline", "--lane", "picks").zip.stale).toBe(false);

  expect(run("use", "block:decor:oak_chair", "--source", "other-decor").status).toBe(2);

  writeFileSync(
    join(vault, "packs/table.jar"),
    zipSync({
      "assets/decor/blockstates/table.json": strToU8('{"variants":{"":{"model":"decor:block/table"}}}'),
      "assets/decor/models/block/table.json": strToU8('{"textures":{"top":"decor:block/chair"}}'),
      "assets/decor/textures/block/chair.png": new Uint8Array([7]),
    }),
  );
  expect(run("pick", "block:decor:table", "--source", "table.jar").status).toBe(1);

  const manifest = join(film, "pack/picks.json");
  chmodSync(manifest, 0o444);
  try {
    expect(run("unpick", "block:decor:oak_chair", "--source", "decor-mod").status).toBe(1);
  } finally {
    chmodSync(manifest, 0o644);
  }
});

test("use, edit, remove convert heard<->scene clocks, check unknown properties, and persist via Studio API", async () => {
  const { film, run, json } = makeEnv({ speedRate: 2 });
  const warn = json("use", "block:minecraft:barrel", "--props", JSON.stringify({ properties: { facing: "up", facng: "north" } }));
  expect(warn.warnings.join("\n")).toContain('property "facng"');

  json("use", "block:decor:oak_chair", "--source", "decor-mod", "--from", "2", "--props", JSON.stringify({ at: [1, 0, 3], scale: 1.5 }));
  expect(JSON.parse(readFileSync(join(film, "src/timeline/placed.json"), "utf8")).oak_chair.keys[0].t).toBe(4);
  expect(json("timeline", "--lane", "placed").data.oak_chair.keys[0].t).toBeCloseTo(2);

  json("edit", "placed:oak_chair", "--from", "3", "--props", JSON.stringify({ at: [2, 0, 3] }));
  expect(run("edit", "placed:oak_chair", "--props", '{"at":[9,0,9]}').status).toBe(2);
  json("edit", "placed:oak_chair", "--from", "3", "--props", '{"removeKey":true}');
  expect(JSON.parse(readFileSync(join(film, "src/timeline/placed.json"), "utf8")).oak_chair.keys).toHaveLength(1);
  json("remove", "placed:oak_chair");

  const { mountCollaboration } = await import("../../packages/live-studio/src/collaboration-api.mjs");
  const { PlacedTimeline } = await import("../../packages/live-studio/src/contract.ts");
  const { openTimelineFile } = await import("../../packages/live-studio/src/timeline_file.mjs");
  const lane = openTimelineFile(film, "src/timeline/placed.json", PlacedTimeline);
  const app = new Hono();
  mountCollaboration(app, (n) => (n === "keys/0" ? lane : null));
  const srv = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.fetch });
  try {
    mkdirSync(join(film, "renders/live"), { recursive: true });
    writeFileSync(join(film, "renders/live/studio.json"), JSON.stringify({ port: srv.port }));
    const r = run("use", "mob:armadillo", "--film", film, "--from", "0");
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(readFileSync(join(film, "src/timeline/placed.json"), "utf8")).armadillo?.what).toBe("mob:armadillo");
  } finally {
    srv.stop(true);
  }
});

test("prop:global guards symlinks/escapes and openAssets enforces prototype and key validation", async () => {
  const { vault, film, conf, run, json } = makeEnv();
  json("use", "prop:global:signs/neon_sign", "--film", film);
  expect(existsSync(join(film, "src/props/signs/neon_sign.glb"))).toBe(true);
  expect(run("use", "prop:global:signs/neon_sign", "--film", film).status).toBe(1);
  expect(run("use", "prop:global:C:bad", "--film", film).status).toBe(2);
  expect(json("use", "prop:global:bad_dep", "--film", film).warnings.join("\n")).toContain("shared_helper");

  const outsideDir = join(film, "outside-props");
  mkdirSync(outsideDir, { recursive: true });
  writeFileSync(join(outsideDir, "secret.ts"), "keep");
  rmSync(join(film, "src/props/signs"), { recursive: true, force: true });
  symlinkSync(outsideDir, join(film, "src/props/signs"), "junction");
  expect(run("use", "prop:global:signs/neon_sign", "--film", film, "--force").status).toBe(1);
  expect(readFileSync(join(outsideDir, "secret.ts"), "utf8")).toBe("keep");

  const prevVault = process.env.MC_VAULT_ROOT;
  process.env.MC_VAULT_ROOT = vault;
  try {
    const assets = openAssets(film, conf);
    for (const badName of ["__proto__", "constructor", "prototype"]) {
      await assert.rejects(assets.use("mob:armadillo", { from: 0, props: { name: badName }, duration: 20 }), (err) => err?.code === 2);
    }
    await assert.rejects(assets.change("placed:toString", {}, true, { duration: 20 }), (err) => err?.code === 1);
    await assert.rejects(
      assets.use("mob:armadillo", { from: 0, props: { keys: [{ t: 2, at: [0, 0, 0] }, { t: 1, at: [1, 0, 0] }] } }),
      (err) => err?.code === 2,
    );
    expect(run("plan", "dissolve", "--kind", "transition", "--film", film).status).toBe(1);
  } finally {
    if (prevVault === undefined) delete process.env.MC_VAULT_ROOT;
    else process.env.MC_VAULT_ROOT = prevVault;
  }
});
