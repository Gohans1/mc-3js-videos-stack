import { afterEach, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { Document, NodeIO } from "@gltf-transform/core";

import { keywordSearch } from "../find.ts";
import { collectUsedCredits, findUnusedFilmAssets, pickPolyHavenTextureFormat } from "../real-asset.ts";
import {
  hasActiveNonBlankTabs,
  parseBrowserPort,
  resolveChromeBinary,
} from "../real-asset/browser.ts";
import { encodeKtx2Fallback } from "../real-asset/compress.ts";
import { glbBounds, slimModel } from "../real-asset/glb.ts";
import { commitStageDir, parseJsonSafe, partPath } from "../real-asset/ledger.ts";
import { matchScore } from "../real-asset/lists.ts";
import { modelParts, partsText } from "../real-asset/parts.ts";
import { scanMpfbAssets } from "../real-cast/browse.ts";
import { runMachineCheck } from "../setup_check.ts";

const REPO_ROOT = resolve(import.meta.dir, "../..");
const temps: string[] = [];

const makeTempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
};

afterEach(() => {
  while (temps.length) {
    const dir = temps.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("real-asset ledger, browser, glb, lists, parts & compress fixes", () => {
  it("parses UTF-8 BOM JSON and commits stage dirs atomically", () => {
    expect(parseJsonSafe<{ a: number }>('\uFEFF{"a": 42}\n')).toEqual({ a: 42 });
    const tmp = makeTempDir("ra-ledger-");
    const dest = join(tmp, "barrel");
    const stage = `${dest}.staging`;
    mkdirSync(dest, { recursive: true });
    writeFileSync(join(dest, "old.txt"), "old");
    mkdirSync(stage, { recursive: true });
    writeFileSync(join(stage, "new.txt"), "new");
    commitStageDir(stage, dest);
    expect(existsSync(join(dest, "new.txt"))).toBe(true);
    expect(existsSync(join(dest, "old.txt"))).toBe(false);
    expect(existsSync(stage)).toBe(false);
    const part = partPath(join(tmp, "out.glb"), ".glb");
    expect(part).toContain(`.${process.pid}.`);
    expect(part.endsWith(".glb")).toBe(true);
  });

  it("validates browser ports, discovers chrome via PATH, and detects active non-blank tabs", async () => {
    expect(parseBrowserPort("9444")).toBe(9444);
    expect(parseBrowserPort("80")).toBe(9334);
    expect(parseBrowserPort("70000")).toBe(9334);
    expect(parseBrowserPort("abc")).toBe(9334);

    expect(resolveChromeBinary("chrome", () => "/usr/bin/chrome")).toBe("/usr/bin/chrome");
    expect(resolveChromeBinary("/nonexistent/dir/chrome", () => "/usr/bin/chrome")).toBeNull();

    const activeFetch = (async () =>
      new Response(JSON.stringify([{ type: "page", url: "https://www.fab.com/" }]), {
        status: 200,
      })) as unknown as typeof fetch;
    expect(await hasActiveNonBlankTabs("http://127.0.0.1:9334", 500, activeFetch)).toBe(true);

    const blankFetch = (async () =>
      new Response(
        JSON.stringify([
          { type: "page", url: "about:blank" },
          { type: "page", url: "chrome://newtab/" },
        ]),
        { status: 200 },
      )) as unknown as typeof fetch;
    expect(await hasActiveNonBlankTabs("http://127.0.0.1:9334", 500, blankFetch)).toBe(false);
  });

  it("ranks exact word matches above prefix-only matches in matchScore", () => {
    const exact = matchScore(["cat"], "cat", ["cat"]);
    const prefix = matchScore(["caterpillar"], "caterpillar", ["cat"]);
    expect(exact).toBeGreaterThan(prefix);
  });

  it("scales normalized quantized POSITION bounds in glbBounds and handles malformed sibling gltf in slimModel", async () => {
    const tmp = makeTempDir("ra-glb-");
    const glbPath = join(tmp, "quantized.glb");
    const bin = Buffer.alloc(12);
    const json = JSON.stringify({
      asset: { version: "2.0" },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      accessors: [
        {
          bufferView: 0,
          componentType: 5122,
          count: 1,
          type: "VEC3",
          normalized: true,
          min: [-32767, 0, -16383],
          max: [32767, 32767, 16383],
        },
      ],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 8 }],
      buffers: [{ byteLength: 12 }],
    });
    const jsonBuf = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4, " "), "utf8");
    const header = Buffer.alloc(12);
    header.writeUInt32LE(0x46546c67, 0);
    header.writeUInt32LE(2, 4);
    header.writeUInt32LE(12 + 8 + jsonBuf.length + 8 + bin.length, 8);
    const jHdr = Buffer.alloc(8);
    jHdr.writeUInt32LE(jsonBuf.length, 0);
    jHdr.writeUInt32LE(0x4e4f534a, 4);
    const bHdr = Buffer.alloc(8);
    bHdr.writeUInt32LE(bin.length, 0);
    bHdr.writeUInt32LE(0x004e4942, 4);
    writeFileSync(glbPath, Buffer.concat([header, jHdr, jsonBuf, bHdr, bin]));

    const bounds = glbBounds(glbPath);
    expect(bounds).not.toBeNull();
    expect(bounds!.min[0]).toBeCloseTo(-1, 3);
    expect(bounds!.size[0]).toBeCloseTo(2, 3);
    expect(bounds!.size[1]).toBeCloseTo(1, 3);

    const doc = new Document();
    const buf = doc.createBuffer();
    const pos = doc
      .createAccessor()
      .setBuffer(buf)
      .setType("VEC3")
      .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]));
    const uv = doc
      .createAccessor()
      .setBuffer(buf)
      .setType("VEC2")
      .setArray(new Float32Array([0, 0, 1, 0, 0, 1]));
    const prim = doc.createPrimitive().setAttribute("POSITION", pos).setAttribute("TEXCOORD_0", uv);
    const mesh = doc.createMesh("Tri").addPrimitive(prim);
    doc.createScene("Scene").addChild(doc.createNode("TriNode").setMesh(mesh));
    const triGlb = join(tmp, "tri.glb");
    await new NodeIO().write(triGlb, doc);
    writeFileSync(join(tmp, "broken.gltf"), "{not valid json");
    const slim = await slimModel(triGlb, tmp);
    expect(slim.facesAfter).toBe(1);

    const parts = await modelParts(triGlb);
    expect(parts.tris).toBe(1);
    expect(parts.uvs).toContain("TEXCOORD_0");
    expect(partsText(parts)).toContain("1 tris");
  });

  it("restores console.log cleanly across concurrent encodeKtx2Fallback calls", async () => {
    const origLog = console.log;
    const rgba = new Uint8Array(4 * 4 * 4).fill(255);
    await Promise.all([
      encodeKtx2Fallback(rgba, 4, 4, true),
      encodeKtx2Fallback(rgba, 4, 4, false),
    ]);
    expect(console.log).toBe(origLog);
  });
});

describe("real-asset CLI credits, unused/prune, format fallback & exit codes", () => {
  it("falls back to png when jpg is missing in Poly Haven texture metadata", () => {
    expect(pickPolyHavenTextureFormat({ png: { url: "https://x/a.png", size: 123 } })).toEqual({
      format: "png",
      file: { url: "https://x/a.png", size: 123 },
    });
  });

  it("resolves soundTimeline, choices.json, dialogue SFX, mc-sound credits, and dynamic warnings", () => {
    const tmp = makeTempDir("ra-credits-");
    const film = join(tmp, "film");
    const localVault = join(tmp, "vault");
    mkdirSync(join(film, "src/timelines"), { recursive: true });
    mkdirSync(join(film, "assets/public/models"), { recursive: true });
    mkdirSync(join(localVault, "sound"), { recursive: true });
    mkdirSync(join(localVault, "mc-sound"), { recursive: true });

    writeFileSync(
      join(film, "package.json"),
      JSON.stringify({ name: "film", "live-studio": { soundTimeline: "src/timelines/custom.json" } }),
    );
    writeFileSync(
      join(film, "src/timelines/custom.json"),
      JSON.stringify({
        narration: "voice_main",
        beds: [{ name: "rain_bed" }, { name: "muted_bed" }],
        sfx: [
          { name: "voice_main" },
          { name: "door_creak", dialogue: true },
          { name: "pop_base", try: ["pop_alt"] },
        ],
      }),
    );
    writeFileSync(
      join(film, "choices.json"),
      JSON.stringify({
        muted_bed: { set: "off" },
        pop_base: { set: "pop_alt" },
      }),
    );
    writeFileSync(
      join(film, "src/world.ts"),
      "export async function load(id: string) { return loadModel(`models/${id}.glb`); }\n",
    );
    writeFileSync(join(film, "assets/public/models/crate.glb"), "stub");
    writeFileSync(join(film, "assets/public/models/extra.glb"), "stub");
    writeFileSync(
      join(film, "assets/public/models/SOURCES.json"),
      JSON.stringify({
        "crate.glb": { title: "Crate", author: "Artist", license: "CC BY 4.0" },
        "extra.glb": { title: "Extra", author: "Artist", license: "CC BY 4.0" },
      }),
    );
    writeFileSync(
      join(localVault, "sound/SOURCES.json"),
      JSON.stringify({
        rain_bed: { title: "Rain", author: "Foley", license: "CC BY 4.0" },
        muted_bed: { title: "Muted", author: "Foley", license: "CC BY 4.0" },
        door_creak: { title: "Door", author: "Foley", license: "CC BY 4.0" },
        voice_main: { title: "Narration", author: "Voice", license: "CC BY 4.0" },
      }),
    );
    writeFileSync(
      join(localVault, "mc-sound/SOURCES.json"),
      JSON.stringify({
        pop_alt: { title: "Pop Alt", author: "MC", license: "CC0 1.0" },
      }),
    );

    const credits = collectUsedCredits(film, { used: true, localVault });
    const files = credits.rows.map((r) => r.file);
    expect(files).toContain("vault/sound/rain_bed");
    expect(files).toContain("vault/sound/door_creak");
    expect(files).toContain("vault/mc-sound/pop_alt");
    expect(files).not.toContain("vault/sound/muted_bed");
    expect(files).not.toContain("vault/sound/voice_main");
    expect(credits.warnings.length).toBeGreaterThan(0);

    writeFileSync(
      join(film, "src/world.ts"),
      'loadModel("models/crate.glb");\n',
    );
    const { unused } = findUnusedFilmAssets(film);
    expect(unused.map((u) => u.file)).toEqual(["assets/public/models/extra.glb"]);
  });

  it("counts the files of an imported film-worlds place as used, for credits and for prune", () => {
    const film = makeTempDir("ra-world-used-");
    const world = join(film, "assets/public/worlds/grand-buffet/models");
    const clips = join(film, "assets/public/motion/mixamo");
    for (const dir of [world, clips, join(film, "src")]) mkdirSync(dir, { recursive: true });
    const ledger = (dir: string, file: string, license: string) => {
      writeFileSync(join(dir, file), "x");
      writeFileSync(join(dir, "SOURCES.json"), JSON.stringify({ [file]: { title: file, author: "A", license } }));
    };
    ledger(world, "lobster.glb", "CC BY 4.0");
    ledger(clips, "Standing_Idle_c9c831cf.fbx", "Mixamo (Adobe)");
    writeFileSync(join(film, "src/world.ts"), 'import { loadPart } from "film-worlds/grand-buffet";\n');

    expect(collectUsedCredits(film, { used: true }).must.map((r) => r.title)).toEqual(["lobster.glb"]);
    expect(findUnusedFilmAssets(film).unused).toEqual([]);

    writeFileSync(join(film, "src/world.ts"), "");
    expect(findUnusedFilmAssets(film).unused).toHaveLength(2);
  });

  it("exits 2 on CLI usage error and 1 on runtime error", () => {
    const usage = spawnSync("bun", ["scripts/real-asset.ts", "not-a-command"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      windowsHide: true,
    });
    expect(usage.status).toBe(2);

    const corrupt = join(makeTempDir("ra-corrupt-"), "corrupt.glb");
    writeFileSync(corrupt, "not a glb");
    const runtime = spawnSync("bun", ["scripts/real-asset.ts", "compress", corrupt], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      windowsHide: true,
    });
    expect(runtime.status).toBe(1);
  });
});

describe("real-cast, find, asset, vault, setup_check & new_film fixes", () => {
  it("scans nested MPFB asset subdirectories recursively and exits 2 on real-cast usage error", () => {
    const tmp = makeTempDir("rc-browse-");
    const nested = join(tmp, "clothes", "urban", "jacket_01");
    mkdirSync(nested, { recursive: true });
    writeFileSync(
      join(nested, "jacket_01.mhclo"),
      "# author: MakeHuman\n# license: CC0\n# tag: coat\n",
    );
    const items = scanMpfbAssets(tmp, ["clothes"]);
    expect(items.some((a) => a.name.includes("jacket_01"))).toBe(true);

    const usage = spawnSync("bun", ["scripts/real-cast.ts", "--bogus-flag-xyz"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      windowsHide: true,
    });
    expect(usage.status).toBe(2);
  });

  it("demotes synth SFX below real recordings in keywordSearch by default", () => {
    const ranked = keywordSearch(
      [
        {
          kind: "sfx",
          id: "synth_boom",
          cat: "sfx",
          title: "explosion impact",
          about: "synth explosion",
          data: { origin: "synth" },
        },
        {
          kind: "sfx",
          id: "real_boom",
          cat: "sfx",
          title: "explosion impact",
          about: "recorded explosion",
          data: { origin: "freesound" },
        },
      ],
      "explosion",
      ["sfx"],
      { preferRealSfx: true },
    );
    expect(ranked.matches[0]?.id).toBe("real_boom");
    expect(ranked.matches[1]?.id).toBe("synth_boom");
  });

  it("supports asset --dry-run, new_film real-film default, loadRootEnv, and single-interpreter python qc check", () => {
    const tmp = makeTempDir("ra-tools-");
    const film = join(tmp, "film");
    mkdirSync(join(film, "src"), { recursive: true });
    writeFileSync(join(film, "src/scene.ts"), "export {};\n");
    const pkgPath = join(film, "package.json");
    writeFileSync(pkgPath, JSON.stringify({ name: "film" }));
    const dry = spawnSync(
      "bun",
      ["scripts/asset.mjs", "pick", "block:minecraft:stone", "--film", film, "--dry-run"],
      { cwd: REPO_ROOT, encoding: "utf8", windowsHide: true },
    );
    expect(dry.status, dry.stderr).toBe(0);
    expect(JSON.parse(dry.stdout).dryRun).toBe(true);
    expect(existsSync(join(film, "pack/picks.json"))).toBe(false);

    const nfHelp = spawnSync("bun", ["scripts/new_film.ts", "--help"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      windowsHide: true,
    });
    expect(nfHelp.status).toBe(0);
    expect(nfHelp.stdout).toContain("studio:lite --detach");
    expect(nfHelp.stdout).toContain("real-film");

    const vaultUrl = new URL("../vault.mjs", import.meta.url).href;
    const nodeVault = spawnSync(
      "node",
      ["-e", `import(${JSON.stringify(vaultUrl)}).then((m) => process.exit(m.ROOT ? 0 : 1))`],
      { cwd: REPO_ROOT, encoding: "utf8", windowsHide: true },
    );
    if (!nodeVault.error) expect(nodeVault.status).toBe(0);

    const fakeRepo = makeTempDir("ra-chk-");
    mkdirSync(join(fakeRepo, ".venv", "Scripts"), { recursive: true });
    writeFileSync(join(fakeRepo, ".venv", "Scripts", "python.exe"), "");
    const report = runMachineCheck({
      profile: "real-film",
      repoRoot: fakeRepo,
      vaultRoot: join(fakeRepo, "vault"),
      externalRoot: join(fakeRepo, "ext"),
      homeDir: fakeRepo,
      probeTool: (name) =>
        name === "python"
          ? { path: "C:/Python/python.exe", version: "3.14.0", exitCode: 0 }
          : { path: `/bin/${name}`, version: "1.0", exitCode: 0 },
      probePythonModules: (py) =>
        py.includes(".venv")
          ? { cv2: true, numpy: true, scipy: false, scenedetect: true, PIL: false, librosa: false, soundfile: false }
          : { cv2: false, numpy: true, scipy: true, librosa: true, soundfile: true, PIL: true, scenedetect: false },
    });
    const qcCheck = report.sections.core.find((c) => c.id === "python-qc-modules");
    expect(qcCheck?.status).toBe("fail");
  });
});
