import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import { favoriteLists } from "../../packages/live-studio/src/favorites.mjs";
import { type Entry, run as findRun } from "../find";
import { assetFromEntry, assetKey, readManifest } from "../semantic/catalog";
import { runIndex } from "../semantic/engine";
import { chunks, inputFor, segmentsFor, sourceHash } from "../semantic/media";
import { createEmbedder, MODEL, normalize } from "../semantic/model";
import { fuseRanks, searchIndex } from "../semantic/search";
import { openIndex } from "../semantic/store";
import { ROOT } from "../vault.mjs";

const vector = (axis: number) => Array.from({ length: 768 }, (_, i) => (i === axis ? 2 : 0));

test("embedder format, vector validation, chunks, and content-hash identity", async () => {
  expect(() => normalize([1, 2], 768)).toThrow(/dimension/);
  expect(() => normalize(Array(768).fill(0), 768)).toThrow(/zero/);
  const bad = vector(0);
  bad[3] = NaN;
  expect(() => normalize(bad, 768)).toThrow(/finite/);
  expect(chunks(61)).toEqual([{ from: 0, to: 30 }, { from: 30, to: 60 }, { from: 60, to: 61 }]);
  expect(() => chunks(0)).toThrow(/duration/);

  let received: unknown;
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      received = await req.json();
      return Response.json({ data: [{ index: 0, embedding: vector(1) }], usage: { prompt_tokens: 12 } });
    },
  });
  const folder = mkdtempSync(join(tmpdir(), "semantic-hash-"));
  const file = join(folder, "input.wav");
  try {
    const embed = createEmbedder({ provider: "openrouter", apiKey: "offline-test", endpoint: `${server.url}embeddings` });
    const res = await embed([{ type: "text", text: "rain" }]);
    expect(res.vector[1]).toBe(1);
    expect((received as Record<string, unknown>).model).toBe(MODEL);

    writeFileSync(file, "AAAA");
    const before = statSync(file);
    const first = await sourceHash({ key: "x", title: "x", text: "", media: { kind: "audio", file } }, Date.now() + 5000);
    writeFileSync(file, "BBBB");
    utimesSync(file, before.atime, before.mtime);
    expect(await sourceHash({ key: "x", title: "x", text: "", media: { kind: "audio", file } }, Date.now() + 5000)).not.toBe(first);
  } finally {
    server.stop(true);
    rmSync(folder, { recursive: true, force: true });
  }
});

test("catalog metadata privacy, manifest validation, and HTML preview video/poster fallback", () => {
  const root = mkdtempSync(join(tmpdir(), "semantic-cat-"));
  const previewDir = join(root, "vault/openfilm/library/transitions/wipe");
  mkdirSync(previewDir, { recursive: true });
  try {
    const sfxEntry: Entry = {
      kind: "sfx",
      id: "rain",
      src: "minecraft",
      title: "Rain",
      cat: "weather",
      about: "Rain on a roof",
      data: { file: "vault/rain.ogg", license: "private-license-marker" },
    };
    const asset = assetFromEntry(sfxEntry);
    expect(asset.media?.kind).toBe("audio");
    expect(asset.text).not.toContain("private-license-marker");
    expect(assetKey(sfxEntry)).not.toBe(assetKey({ ...sfxEntry, src: "this-film" }));

    const htmlEntry: Entry = {
      kind: "asset",
      id: "of-wipe",
      src: "openfilm",
      cat: "transition",
      title: "Wipe",
      about: "Soft wipe",
      data: { file: "vault/openfilm/library/transitions/wipe/files/wipe.html", upstreamId: "transitions/wipe" },
    };
    writeFileSync(join(previewDir, "poster.jpg"), "poster");
    expect(assetFromEntry(htmlEntry, root).media).toEqual({ kind: "image", file: join(previewDir, "poster.jpg") });
    writeFileSync(join(previewDir, "preview.mp4"), "video");
    expect(assetFromEntry(htmlEntry, root).media).toEqual({ kind: "video", file: join(previewDir, "preview.mp4") });
    rmSync(join(previewDir, "preview.mp4"));
    rmSync(join(previewDir, "poster.jpg"));
    expect(assetFromEntry(htmlEntry, root).media).toBeUndefined();

    const mf = join(root, "assets.json");
    writeFileSync(mf, JSON.stringify([{ key: "x", title: "A", text: "" }, { key: "x", title: "B", text: "" }]));
    expect(() => readManifest(mf)).toThrow(/Duplicate/);

    const catalog = join(root, "motion/catalog");
    mkdirSync(catalog, { recursive: true });
    writeFileSync(join(catalog, "mixamo.jsonl"), JSON.stringify({ ref: "mixamo/shared_fixture", dur: 1, start: "stand", end: "stand" }) + "\n");
    const findUrl = new URL("../find.ts", import.meta.url).href;
    const mocapRes = spawnSync(
      process.execPath,
      ["--no-env-file", "-e", `import {allEntries} from ${JSON.stringify(findUrl)}; console.log(JSON.stringify(allEntries(false,${JSON.stringify(root)}).filter(e=>e.kind==='mocap').map(e=>e.id)))`],
      { env: { ...process.env, MC_VAULT_ROOT: root, MC_VAULT_EXTERNAL: root }, encoding: "utf8", timeout: 10000 },
    );
    expect(mocapRes.status, mocapRes.stderr).toBe(0);
    expect(JSON.parse(mocapRes.stdout)).toEqual(["mixamo/shared_fixture"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("local OGG, image, and video encode cleanly to joint model inputs", async () => {
  const folder = mkdtempSync(join(tmpdir(), "semantic-media-"));
  const make = (args: string[]) => expect(spawnSync("ffmpeg", ["-v", "error", "-y", ...args], { timeout: 10000 }).status).toBe(0);
  try {
    make(["-f", "lavfi", "-i", "sine=duration=180.2", join(folder, "audio.ogg")]);
    make(["-f", "lavfi", "-i", "color=c=red:s=64x64:d=1", "-frames:v", "1", join(folder, "image.png")]);
    make(["-f", "lavfi", "-i", "color=c=blue:s=64x64:d=0.2", "-c:v", "libx264", join(folder, "video.mp4")]);
    for (const [kind, filename, type] of [["audio", "audio.ogg", "input_audio"], ["image", "image.png", "image_url"], ["video", "video.mp4", "input_video"]] as const) {
      const asset = { key: filename, title: "Test", text: "Local", media: { kind, file: join(folder, filename) } };
      const input = await inputFor(asset, segmentsFor(asset)[0]!, Date.now() + 15000);
      expect(input[1]?.type).toBe(type);
      expect(JSON.stringify(input[1])).toContain(";base64,");
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}, 20000);

test("index persistence, resume, request/time limits, stale hiding, and foreign SQLite guard", async () => {
  const folder = mkdtempSync(join(tmpdir(), "semantic-store-"));
  const dbFile = join(folder, "index.sqlite");
  let index = openIndex(dbFile);
  const assets = [{ key: "a", title: "Rain", text: "rain" }, { key: "b", title: "Door", text: "door" }];
  let fail = true;
  const embed = async (parts: import("../semantic/model").Part[]) => {
    if (JSON.stringify(parts).includes("Door") && fail) throw new Error("offline failure");
    return { vector: vector(JSON.stringify(parts).includes("Door") ? 1 : 0), usage: {} };
  };
  try {
    await assert.rejects(runIndex(assets, index, { embed, allowApi: false, maxRequests: 10, deadline: Date.now() + 5000 }), /opt-in/);
    expect((await runIndex(assets, index, { embed, allowApi: true, maxRequests: 10, deadline: Date.now() + 5000 })).stopped).toBe("error");
    index.close();
    index = openIndex(dbFile);
    fail = false;
    const resumed = await runIndex(assets, index, { embed, allowApi: true, maxRequests: 10, deadline: Date.now() + 5000 });
    expect(resumed.requests).toBe(1);
    expect(resumed.stopped).toBe("complete");
    expect(() => index.redo("a", 500)).toThrow(/chunk/);

    const badMedia = { key: "a", title: "New", text: "door", media: { kind: "audio" as const, file: join(folder, "absent.ogg") } };
    expect((await runIndex([badMedia], index, { allowApi: true, embed, maxRequests: 10, deadline: Date.now() + 5000 })).stopped).toBe("error");
    expect(index.ready()).not.toContain("a");
    expect(index.status().assetErrors).toHaveLength(1);

    const otherFile = join(folder, "other.sqlite");
    const db = new Database(otherFile);
    db.run("CREATE TABLE decisions(name TEXT); INSERT INTO decisions VALUES ('keep')");
    expect(() => openIndex(otherFile).close()).toThrow(/not an embedding index/);
    expect(db.query("SELECT * FROM decisions").all()).toEqual([{ name: "keep" }]);
    db.close();
  } finally {
    index.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

test("hybrid search filters before ranking, caches queries, supports relative DB paths, and paginates", async () => {
  const folder = mkdtempSync(join(tmpdir(), "semantic-search-"));
  const file = join(folder, "index.sqlite");
  const index = openIndex(file);
  const favs = favoriteLists(join(folder, "favorites"));
  const entries: Entry[] = [
    { kind: "sfx", id: "rain-a", cat: "weather", title: "Rain A", about: "steady rain", secs: 60, data: { file: relative(ROOT, join(folder, "rain.ogg")), license: "CC0" } },
    { kind: "bgm", id: "sad-bgm", cat: "sad", title: "Sad", about: "sad", data: { family: "sad", variant: 1 } },
  ];
  try {
    for (const [axis, entry] of entries.entries()) {
      const asset = assetFromEntry(entry);
      index.stage(asset, "fixture", [{ from: 0, to: 30 }, { from: 30, to: 60 }]);
      for (const p of index.pending(asset.key)) index.complete(p, { vector: vector(axis), usage: {} });
    }
    let calls = 0;
    await searchIndex(index, "water", new Set(entries.map(assetKey)), {
      allowApi: true,
      embed: async () => (calls++, { vector: vector(0), usage: {} }),
    });
    expect(calls).toBe(1);
    expect(fuseRanks(["a", "b"], ["b", "c"])[0]).toBe("b");

    const hybrid = JSON.parse(await findRun(["--semantic", "--json", "--db", file, "--kind", "sfx", "water"], entries, undefined, undefined, favs));
    expect(hybrid.mode).toBe("hybrid");
    expect(hybrid.results[0]).toMatchObject({ id: "rain-a", license: "CC0" });
    expect(hybrid.results[0]).not.toHaveProperty("data");

    const fallback = JSON.parse(await findRun(["--semantic", "--json", "--db", join(folder, "missing.sqlite"), "rain"], entries, undefined, undefined, favs));
    expect(fallback.mode).toBe("keyword-fallback");

    index.close();
    const modUrl = new URL("../semantic/search.ts", import.meta.url).href;
    const rel = spawnSync(
      process.execPath,
      ["-e", `import {hybridSearch} from ${JSON.stringify(modUrl)}; const h=await hybridSearch('water',${JSON.stringify(entries)},[],{allowApi:false,file:'index.sqlite'}); if(h[0]?.id!=='rain-a')throw new Error('miss');`],
      { cwd: folder, encoding: "utf8" },
    );
    expect(rel.status, rel.stderr).toBe(0);
  } finally {
    index.close();
    rmSync(folder, { recursive: true, force: true });
  }
});
