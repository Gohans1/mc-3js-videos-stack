import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import { favoriteLists } from "../../packages/live-studio/src/favorites.mjs";
import { type Entry, run as findRun } from "../find";
import { assetFromEntry, assetKey, readManifest } from "../semantic/catalog";
import { createEmbedder, MODEL, normalize } from "../semantic/model";
import { fuseRanks, searchIndex } from "../semantic/search";
import { openIndex } from "../semantic/store";
import { ROOT } from "../vault.mjs";

const vector = (axis: number) => Array.from({ length: 768 }, (_, i) => (i === axis ? 2 : 0));

test("embedder format and vector validation", async () => {
  expect(() => normalize([1, 2], 768)).toThrow(/dimension/);
  expect(() => normalize(Array(768).fill(0), 768)).toThrow(/zero/);
  const bad = vector(0);
  bad[3] = NaN;
  expect(() => normalize(bad, 768)).toThrow(/finite/);

  let received: unknown;
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      received = await req.json();
      return Response.json({ data: [{ index: 0, embedding: vector(1) }], usage: { prompt_tokens: 12 } });
    },
  });
  try {
    const embed = createEmbedder({ provider: "openrouter", apiKey: "offline-test", endpoint: `${server.url}embeddings` });
    const res = await embed([{ type: "text", text: "rain" }]);
    expect(res.vector[1]).toBe(1);
    expect((received as Record<string, unknown>).model).toBe(MODEL);
  } finally {
    server.stop(true);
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
