import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { zipSync } from "fflate";

import { stagePreviewPackOverlay } from "../src/asset-preview-overlay.mjs";
import {
  DEFAULT_PREVIEW_OUT,
  DEFAULT_PREVIEW_SIZE,
  MAX_PREVIEW_ITEMS,
  normalizePreviewEntry,
  parsePreviewResultFromLog,
  PREVIEW_JSON_PREFIX,
  PreviewDataError,
  readPickedPreviewEntries,
  resolvePreviewSpec,
  validatePreviewLimit,
  validatePreviewOut,
  validatePreviewSize,
} from "../src/asset-preview-spec.mjs";
import { CHROME, NO_CHROME } from "./helpers/chrome.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../../..");
const ASSET_SCRIPT = join(REPO, "scripts/asset.mjs");
const RENDER_SCRIPT = join(REPO, "packages/live-studio/render.mjs");
const PREVIEW_ENTRY = join(REPO, "packages/live-studio/render/asset-preview.ts");
const TEMPLATE = join(REPO, "templates/film");

const runBun = (script, args, { cwd = REPO, env = process.env, timeout = 120_000 } = {}) =>
  spawnSync(process.execPath, [script, ...args], {
    cwd,
    env,
    encoding: "utf8",
    timeout,
    windowsHide: true,
  });

const makeTempDir = (prefix) => mkdtempSync(join(tmpdir(), prefix));

const safeRm = (target) => {
  if (!target) return;
  try {
    rmSync(target, { recursive: true, force: true, maxRetries: 12, retryDelay: 150 });
  } catch (err) {
    if (!["EBUSY", "EPERM", "ENOTEMPTY"].includes(err?.code)) throw err;
  }
};

test("validatePreviewOut, Size, Limit, and normalizePreviewEntry enforce safe bounds and reject invalid inputs", () => {
  expect(validatePreviewOut(undefined)).toBe(DEFAULT_PREVIEW_OUT);
  expect(validatePreviewOut("props-v2.PNG")).toBe("props-v2.PNG");
  for (const bad of [
    "",
    "../escape.jpg",
    "sub/sheet.jpg",
    ".hidden.jpg",
    "a.webp",
    "CON.jpg",
    "bad name.jpg",
  ]) {
    expect(() => validatePreviewOut(bad)).toThrow();
  }

  expect(validatePreviewSize(undefined)).toBe(DEFAULT_PREVIEW_SIZE);
  expect(validatePreviewSize("0.75")).toBe(0.75);
  for (const bad of ["", "0", "4.01", "NaN", "abc"])
    expect(() => validatePreviewSize(bad)).toThrow();

  expect(validatePreviewLimit(undefined)).toBe(MAX_PREVIEW_ITEMS);
  expect(validatePreviewLimit("1")).toBe(1);
  for (const bad of ["", "0", "1.5", "37", "abc"])
    expect(() => validatePreviewLimit(bad)).toThrow();

  expect(normalizePreviewEntry("item:iron_sword")).toEqual({
    kind: "item",
    id: "minecraft:iron_sword",
    label: "item:minecraft:iron_sword",
  });
  expect(normalizePreviewEntry("decor:oak_chair", "block")).toEqual({
    kind: "block",
    id: "decor:oak_chair",
    label: "block:decor:oak_chair",
  });
  expect(() => normalizePreviewEntry("minecraft:oak_stairs")).toThrow(/Ambiguous/);
  expect(() => normalizePreviewEntry("block:minecraft:oak_stairs", "item")).toThrow(/contradicts/);
  for (const bad of [
    "mob:minecraft:zombie",
    "block::oak",
    "block:minecraft:../bad",
    "block:minecraft:oak stairs",
  ]) {
    expect(() => normalizePreviewEntry(bad)).toThrow();
  }
});

test("resolvePreviewSpec & parsePreviewResultFromLog expand picks, filter kind/limit, and reject corrupt input", () => {
  const dir = makeTempDir("asset-preview-spec-");
  try {
    expect(() => readPickedPreviewEntries(dir)).toThrow(/pack\/picks\.json not found/);
    mkdirSync(join(dir, "pack"), { recursive: true });
    writeFileSync(
      join(dir, "pack/picks.json"),
      JSON.stringify([
        {
          jar: "demo.jar",
          namespace: "decor",
          blocks: ["chair", "table", "chair"],
          items: ["cup"],
        },
      ]),
    );

    expect(resolvePreviewSpec({ projectDir: dir }).items.map((x) => x.label)).toEqual([
      "block:decor:chair",
      "block:decor:table",
      "item:decor:cup",
    ]);
    const limited = resolvePreviewSpec({ projectDir: dir, kind: "block", limit: 1, noScale: true });
    expect(limited.items.map((x) => x.label)).toEqual(["block:decor:chair"]);
    expect(limited.showScale).toBe(false);

    const fromArgs = resolvePreviewSpec({
      projectDir: dir,
      rawIds: [
        "block:minecraft:oak_stairs,item:minecraft:iron_sword",
        "block:minecraft:oak_stairs",
      ],
      out: "c.png",
      size: "0.6",
    });
    expect(fromArgs.source).toBe("args");
    expect(fromArgs.out).toBe("c.png");
    expect(fromArgs.size).toBe(0.6);

    expect(() => resolvePreviewSpec({ projectDir: dir, rawIds: [", ,"] })).toThrow(
      /empty asset IDs/,
    );
    expect(() => resolvePreviewSpec({ projectDir: dir, kind: "" })).toThrow(/block or item/);
    for (const bad of ["{not-json", "{}", JSON.stringify([{ blocks: ["chair"] }])]) {
      writeFileSync(join(dir, "pack/picks.json"), bad);
      expect(() => readPickedPreviewEntries(dir)).toThrow(PreviewDataError);
    }

    expect(parsePreviewResultFromLog("no json")).toBeNull();
    expect(
      parsePreviewResultFromLog(
        `${PREVIEW_JSON_PREFIX}{"ok":false}\n${PREVIEW_JSON_PREFIX}{"ok":true,"count":2}\n`,
      ),
    ).toEqual({ ok: true, count: 2 });
    expect(parsePreviewResultFromLog(`${PREVIEW_JSON_PREFIX}{broken`)).toBeNull();
  } finally {
    safeRm(dir);
  }
});

test("asset preview CLI validates flags, corrupt picks, and missing client_assets.zip before Chrome boots", () => {
  const dir = makeTempDir("asset-preview-cli-");
  try {
    mkdirSync(join(dir, "src"), { recursive: true });
    mkdirSync(join(dir, "pack"), { recursive: true });
    writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 1;\n");
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ name: "tmp-film", "live-studio": {} }),
    );
    writeFileSync(join(dir, "pack/picks.json"), "[]");

    expect(
      runBun(ASSET_SCRIPT, [
        "preview",
        "block:minecraft:oak_stairs",
        "--film",
        dir,
        "--out",
        "../escape.jpg",
      ]).status,
    ).toBe(2);
    expect(runBun(ASSET_SCRIPT, ["preview", "--film", dir, "--kind", "mob"]).status).toBe(2);
    expect(
      runBun(ASSET_SCRIPT, ["preview", "block:minecraft:oak_stairs", "--film", dir, "--out", ""])
        .status,
    ).toBe(2);
    expect(runBun(ASSET_SCRIPT, ["preview", "--film", dir]).status).toBe(2);
    writeFileSync(join(dir, "pack/picks.json"), "{broken-json");
    expect(runBun(ASSET_SCRIPT, ["preview", "--film", dir]).status).toBe(1);
    writeFileSync(join(dir, "pack/picks.json"), "[]");

    const leadingFlag = runBun(ASSET_SCRIPT, [
      "--film",
      dir,
      "preview",
      "block:minecraft:oak_stairs",
    ]);
    expect(leadingFlag.status).toBe(1);
    expect(leadingFlag.stderr).toContain("client_assets.zip");
  } finally {
    safeRm(dir);
  }
}, 30_000);

test("stagePreviewPackOverlay handles gohans built-ins, missing vault/packs, and pinnedJar disambiguation", () => {
  const dir = makeTempDir("asset-preview-overlay-unit-");
  const prevVault = process.env.MC_VAULT_ROOT;
  const enc = new TextEncoder();
  const createdZips = [];
  try {
    const project = join(dir, "film");
    const emptyVault = join(dir, "empty-vault");
    mkdirSync(join(project, "pack"), { recursive: true });
    mkdirSync(emptyVault, { recursive: true });
    process.env.MC_VAULT_ROOT = emptyVault;

    const gohansItem = [normalizePreviewEntry("block:gohans:chair")];
    expect(() => stagePreviewPackOverlay(project, gohansItem, { source: "pack-a" })).toThrow(
      /mc-assets\/pack/,
    );
    expect(stagePreviewPackOverlay(project, gohansItem, { source: "gohans" }).zipPath).toBeNull();

    const modItem = [normalizePreviewEntry("block:sharedmod:desk_lamp")];
    expect(stagePreviewPackOverlay(project, modItem).zipPath).toBeNull();
    expect(() => stagePreviewPackOverlay(project, modItem, { source: "pack-b" })).toThrow(
      /Vault packs folder not found/,
    );

    const vault = join(dir, "vault");
    mkdirSync(join(vault, "packs"), { recursive: true });
    mkdirSync(join(vault, "jar"), { recursive: true });
    writeFileSync(
      join(vault, "jar/client_assets.zip"),
      zipSync({ "pack.mcmeta": enc.encode('{"pack":{"pack_format":75}}') }),
    );
    const makePack = () =>
      zipSync({
        "assets/sharedmod/blockstates/desk_lamp.json": enc.encode(
          '{"variants":{"":{"model":"sharedmod:block/desk_lamp"}}}',
        ),
        "assets/sharedmod/models/block/desk_lamp.json": enc.encode(
          '{"elements":[{"from":[0,0,0],"to":[16,16,16]}]}',
        ),
      });
    writeFileSync(join(vault, "packs/pack-a.jar"), makePack());
    writeFileSync(join(vault, "packs/pack-b.jar"), makePack());
    writeFileSync(
      join(project, "pack/picks.json"),
      JSON.stringify([{ jar: "pack-b.jar", namespace: "sharedmod", blocks: ["desk_lamp"] }]),
    );
    process.env.MC_VAULT_ROOT = vault;

    const pinned = stagePreviewPackOverlay(project, modItem);
    if (pinned.zipPath) createdZips.push(pinned.zipPath);
    expect(pinned.staged).toEqual([{ id: "block:sharedmod:desk_lamp", pack: "pack-b.jar" }]);
    expect(pinned.stagingErrors).toEqual([]);
  } finally {
    if (prevVault === undefined) delete process.env.MC_VAULT_ROOT;
    else process.env.MC_VAULT_ROOT = prevVault;
    for (const z of createdZips) rmSync(z, { force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

const VAULT_ROOT = process.env.MC_VAULT_ROOT || join(REPO, "vault");
const CLIENT_ZIP = join(VAULT_ROOT, "jar/client_assets.zip");
const RIG_GLB = join(VAULT_ROOT, "mcprep/player.glb");
const BMR_DIR = join(REPO, "packages/mc-assets/node_modules/block-model-renderer");
const BMR_ZIP = join(BMR_DIR, "assets.zip");
const BMR_WASM = join(BMR_DIR, "dist/block_model_renderer_bg.wasm");
const MISSING_PREVIEW_ASSETS = [CLIENT_ZIP, BMR_ZIP, BMR_WASM].filter((file) => !existsSync(file));
if (MISSING_PREVIEW_ASSETS.length)
  console.warn(
    `skipped: live asset preview needs ${MISSING_PREVIEW_ASSETS.join(", ")}; run bun run setup:vault and bun install`,
  );

describe.skipIf(Boolean(NO_CHROME || MISSING_PREVIEW_ASSETS.length))("asset preview live headless Chrome renders", () => {
  let film = "";
  const sentinel = Buffer.from("existing-still-sentinel-bytes");
  const runPrev = (args, extra = {}) =>
    runBun(ASSET_SCRIPT, ["preview", ...args, "--film", film], { ...extra, env: { ...process.env, LIVE_CHROME_SWIFTSHADER: "1", ...extra.env } });
  const runLab = (entry, ...lab) =>
    runBun(RENDER_SCRIPT, ["stills", "--entry", entry, ...lab.flatMap((x) => ["--lab", x])], { cwd: film, env: { ...process.env, LIVE_CHROME_SWIFTSHADER: "1" } });

  beforeAll(() => {
    film = makeTempDir("asset-preview-live-");
    const enc = new TextEncoder();
    cpSync(TEMPLATE, film, {
      recursive: true,
      filter: (src) => !src.endsWith("node_modules") && !src.endsWith("renders"),
    });
    const pkgPath = join(film, "package.json");
    const pkgObj = JSON.parse(
      readFileSync(pkgPath, "utf8").replace("__NAME__", "tmp-preview").replace("__PORT__", "47999"),
    );
    pkgObj["live-studio"] = { ...pkgObj["live-studio"], chrome: CHROME };
    writeFileSync(pkgPath, `${JSON.stringify(pkgObj, null, 2)}\n`);

    mkdirSync(join(film, "assets/public/mc"), { recursive: true });
    mkdirSync(join(film, "assets/public/vendor"), { recursive: true });
    mkdirSync(join(film, "assets/public/rig"), { recursive: true });
    copyFileSync(CLIENT_ZIP, join(film, "assets/public/mc/client_assets.zip"));
    copyFileSync(BMR_ZIP, join(film, "assets/public/vendor/bmr_assets.zip"));
    copyFileSync(BMR_WASM, join(film, "assets/public/block_model_renderer_bg.wasm"));
    if (existsSync(RIG_GLB)) copyFileSync(RIG_GLB, join(film, "assets/public/rig/player.glb"));

    const pickedZip = zipSync({
      "assets/badmod/blockstates/good_crate.json": enc.encode(
        JSON.stringify({ variants: { "": { model: "minecraft:block/oak_planks" } } }),
      ),
      "assets/minecraft/blockstates/brick_stairs.json": enc.encode(
        JSON.stringify({ variants: { "": { model: "minecraft:block/lantern" } } }),
      ),
      "assets/badmod/blockstates/broken_chair.json": enc.encode(
        JSON.stringify({ variants: { "": { model: "badmod:block/does_not_exist" } } }),
      ),
      "assets/badmod/items/broken_sword.json": enc.encode(
        JSON.stringify({
          model: { type: "minecraft:model", model: "badmod:item/does_not_exist" },
        }),
      ),
    });
    writeFileSync(join(film, "assets/public/picked.zip"), pickedZip);

    mkdirSync(join(film, "renders"), { recursive: true });
    writeFileSync(join(film, "renders/still_1s.jpg"), sentinel);

    mkdirSync(join(film, "pack"), { recursive: true });
    writeFileSync(
      join(film, "pack/picks.json"),
      JSON.stringify([{ jar: "vanilla.jar", namespace: "minecraft", items: ["iron_sword"] }]),
    );
  });

  afterAll(() => {
    safeRm(film);
  });

  test("renders uppercase .PNG, picked.zip blocks, and default pack/picks.json single-column sheet with --size and --no-scale", () => {
    const r1 = runPrev([
      "block:minecraft:oak_stairs",
      "item:minecraft:chest",
      "block:badmod:good_crate",
      "--out",
      "upper_sheet.PNG",
    ]);
    expect(r1.status, r1.stderr || r1.stdout).toBe(0);
    const j1 = JSON.parse(r1.stdout);
    expect([j1.ok, j1.output, j1.resolved]).toEqual([true, "renders/upper_sheet.PNG", 3]);
    expect(j1.items.map((x) => x.missing)).toEqual([false, false, false]);
    expect([...readFileSync(join(film, "renders/upper_sheet.PNG")).subarray(0, 4)]).toEqual([
      0x89, 0x50, 0x4e, 0x47,
    ]);
    expect(readFileSync(join(film, "renders/still_1s.jpg"))).toEqual(sentinel);

    const r2 = runPrev(["--no-scale", "--size", "0.8", "--out", "solo_item.jpg"]);
    expect(r2.status, r2.stderr || r2.stdout).toBe(0);
    const j2 = JSON.parse(r2.stdout);
    expect([j2.source, j2.scaleRef]).toEqual(["picks", "none"]);
    expect(j2.items[0].bounds.size[0]).toBeCloseTo(0.8, 2);
    expect([...readFileSync(join(film, "renders/solo_item.jpg")).subarray(0, 2)]).toEqual([
      0xff, 0xd8,
    ]);
  }, 90_000);

  test("reports missing:true, bounds:null, and exit 1 for missing vanilla and broken picked.zip models", () => {
    const r3 = runPrev([
      "block:minecraft:definitely_not_a_real_block_xyz",
      "item:minecraft:definitely_not_a_real_item_xyz",
      "block:badmod:broken_chair",
      "item:badmod:broken_sword",
      "--out",
      "missing_all.jpg",
    ]);
    expect(r3.status).toBe(1);
    const j3 = JSON.parse(r3.stdout);
    expect(j3.resolved).toBe(0);
    expect(j3.items.every((i) => i.missing && i.bounds === null)).toBe(true);
    expect(existsSync(join(film, "renders/missing_all.jpg"))).toBe(true);
  }, 60_000);

  test("rejects an unsafe --lab preview_spec out, over-limit specs, /still/ traversal, and invalid --lab preview_overlay without leaking", () => {
    const escapedPath = join(film, "escaped.jpg");
    const badSpec = JSON.stringify({
      items: [{ kind: "block", id: "minecraft:oak_stairs" }],
      out: "..%2Fescaped.jpg",
    });
    expect(runLab(PREVIEW_ENTRY, `preview_spec=${badSpec}`).status).not.toBe(0);
    expect(existsSync(escapedPath)).toBe(false);

    const tooManySpec = JSON.stringify({
      items: Array.from({ length: MAX_PREVIEW_ITEMS + 1 }, () => "block:minecraft:oak_stairs"),
      out: "too_many.jpg",
    });
    expect(runLab(PREVIEW_ENTRY, `preview_spec=${tooManySpec}`).status).not.toBe(0);
    expect(existsSync(join(film, "renders/too_many.jpg"))).toBe(false);

    mkdirSync(join(film, "lab"), { recursive: true });
    writeFileSync(
      join(film, "lab/evil.ts"),
      `import { done, post } from "live-studio/lab";\n(async () => { await post("/still/..%2Fescaped.jpg", new Uint8Array([1, 2, 3])); await done(); })();\n`,
    );
    const rTraversal = runBun(RENDER_SCRIPT, ["stills", "--at", "1", "--entry", "lab/evil.ts"], { cwd: film, env: { ...process.env, LIVE_CHROME_SWIFTSHADER: "1" } });
    expect(rTraversal.status).not.toBe(0);
    expect(rTraversal.stderr).toContain("invalid still path");
    expect(existsSync(escapedPath)).toBe(false);
    expect(readFileSync(join(film, "renders/still_1s.jpg"))).toEqual(sentinel);

    expect(runLab(PREVIEW_ENTRY, `preview_overlay=${join(film, "package.json")}`).status).toBe(2);

    writeFileSync(
      join(film, "lab/check-cfg.ts"),
      `import { config, done, log } from "live-studio/lab";\n(async () => { const cfg = await config(); await log("CFG_LAB_KEYS:" + JSON.stringify(Object.keys(cfg.lab ?? {}))); await done(); })();\n`,
    );
    const rLeakCheck = runLab(
      "lab/check-cfg.ts",
      "ping=ok",
      `preview_overlay=${join(film, "assets/public/picked.zip")}`,
    );
    expect(rLeakCheck.status, rLeakCheck.stderr || rLeakCheck.stdout).toBe(0);
    const match = `${rLeakCheck.stdout}\n${rLeakCheck.stderr}`.match(/CFG_LAB_KEYS:(\[[^\r\n]*\])/);
    const labKeys = JSON.parse(match[1]);
    expect(labKeys).toContain("ping");
    expect(labKeys).not.toContain("preview_overlay");
  }, 60_000);

  test("previews unpicked vault modpack blocks & items read-only, overrides picked.zip with --source, isolates broken candidates, and cleans temp overlays", () => {
    const vault = makeTempDir("asset-preview-vault-");
    const enc = new TextEncoder();
    const bs = (model) => enc.encode(JSON.stringify({ variants: { "": { model } } }));
    const writeJar = (name, entries) => writeFileSync(join(vault, "packs", name), zipSync(entries));
    try {
      mkdirSync(join(vault, "packs"), { recursive: true });
      mkdirSync(join(vault, "jar"), { recursive: true });
      copyFileSync(CLIENT_ZIP, join(vault, "jar/client_assets.zip"));
      writeJar("pack-a.jar", {
        "assets/shopmod/blockstates/cafe_chair.json": bs("minecraft:block/oak_stairs"),
        "assets/shopmod/blockstates/broken_lamp.json": bs("shopmod:block/missing_mesh"),
        "assets/shopmod/items/latte_cup.json": enc.encode(
          '{"model":{"type":"minecraft:model","model":"minecraft:item/apple"}}',
        ),
        "assets/sharedmod/blockstates/desk_lamp.json": bs("minecraft:block/torch"),
      });
      writeJar("pack-b.jar", {
        "assets/sharedmod/blockstates/desk_lamp.json": bs("minecraft:block/lantern"),
        "assets/badmod/blockstates/good_crate.json": bs("minecraft:block/lantern"),
      });
      writeJar("pack-c.jar", {
        "assets/badmod/blockstates/good_crate.json": bs("badmod:block/missing_mesh"),
      });

      const picksBefore = readFileSync(join(film, "pack/picks.json"));
      const pickedZipBefore = readFileSync(join(film, "assets/public/picked.zip"));
      const vaultEnv = { env: { ...process.env, MC_VAULT_ROOT: vault } };

      const rUnpicked = runPrev(
        ["block:shopmod:cafe_chair", "item:shopmod:latte_cup", "--out", "unpicked_sheet.jpg"],
        vaultEnv,
      );
      expect(rUnpicked.status, rUnpicked.stderr || rUnpicked.stdout).toBe(0);
      const jUnpicked = JSON.parse(rUnpicked.stdout);
      expect([jUnpicked.ok, jUnpicked.resolved]).toEqual([true, 2]);
      expect(jUnpicked.stagedFromVault).toEqual([
        { id: "block:shopmod:cafe_chair", pack: "pack-a.jar" },
        { id: "item:shopmod:latte_cup", pack: "pack-a.jar" },
      ]);
      expect(readFileSync(join(film, "pack/picks.json"))).toEqual(picksBefore);
      expect(readFileSync(join(film, "assets/public/picked.zip"))).toEqual(pickedZipBefore);

      const rAmbig = runPrev(["block:sharedmod:desk_lamp"], vaultEnv);
      expect(rAmbig.status).toBe(2);
      expect(rAmbig.stderr).toContain("Ambiguous");

      const rSource = runPrev(
        [
          "block:sharedmod:desk_lamp",
          "block:badmod:good_crate",
          "--source",
          "pack-b",
          "--out",
          "source_sheet.jpg",
        ],
        vaultEnv,
      );
      expect(rSource.status, rSource.stderr || rSource.stdout).toBe(0);
      const jSource = JSON.parse(rSource.stdout);
      expect(jSource.resolved).toBe(2);
      expect(jSource.stagedFromVault).toEqual([
        { id: "block:sharedmod:desk_lamp", pack: "pack-b.jar" },
        { id: "block:badmod:good_crate", pack: "pack-b.jar" },
      ]);
      expect(readFileSync(join(film, "assets/public/picked.zip"))).toEqual(pickedZipBefore);

      const rBrokenMix = runPrev(
        ["block:shopmod:cafe_chair", "block:shopmod:broken_lamp", "--out", "broken_mix_sheet.jpg"],
        vaultEnv,
      );
      expect(rBrokenMix.status, rBrokenMix.stderr || rBrokenMix.stdout).toBe(0);
      const jBrokenMix = JSON.parse(rBrokenMix.stdout);
      expect(jBrokenMix.resolved).toBe(1);
      expect(jBrokenMix.items[1].missing).toBe(true);
      expect(jBrokenMix.stagingErrors[0].id).toBe("block:shopmod:broken_lamp");

      const rBrokenSourcePicked = runPrev(
        ["block:badmod:good_crate", "--source", "pack-c", "--out", "broken_source_picked.jpg"],
        vaultEnv,
      );
      expect(rBrokenSourcePicked.status).toBe(1);
      const jBrokenSourcePicked = JSON.parse(rBrokenSourcePicked.stdout);
      expect(jBrokenSourcePicked.resolved).toBe(0);
      expect(jBrokenSourcePicked.stagingErrors[0].id).toBe("block:badmod:good_crate");

      const rMissingSrc = runPrev(
        ["block:sharedmod:desk_lamp", "--source", "no-such-pack"],
        vaultEnv,
      );
      expect(rMissingSrc.status).toBe(2);

      const spawnedPids = new Set(
        [rUnpicked, rAmbig, rSource, rBrokenMix, rBrokenSourcePicked, rMissingSrc]
          .map((r) => r.pid)
          .filter((pid) => typeof pid === "number" && pid > 0),
      );
      expect(spawnedPids.size).toBeGreaterThan(0);
      const leakedOverlays = readdirSync(tmpdir()).filter((f) => {
        const m = /^mc-preview-overlay-(\d+)-.*\.zip$/i.exec(f);
        return m ? spawnedPids.has(Number(m[1])) : false;
      });
      expect(leakedOverlays).toEqual([]);
    } finally {
      safeRm(vault);
    }
  }, 120_000);
});
