import assert from "node:assert/strict";
import { createReadStream, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { brotliDecompressSync, gunzipSync } from "node:zlib";

import {
  createApi,
  createPackedCache,
  PACKED,
  PACKED_ENTRY_MAX_BYTES,
  PACKED_MAX_BYTES,
  PACKED_MAX_ENTRIES,
} from "../src/api.mjs";

test("PACKED excludes already-compressed and large binary formats so static routes stream without Brotli or packed cache bloat", async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), "studio-packed-skip-"));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));

  const binaryFiles = [
    "assets.zip",
    "plugin.jar",
    "character.glb",
    "music.wav",
    "clip.flac",
    "step.ogg",
    "track.mp3",
    "video.mp4",
    "preview.webm",
    "tex.ktx2",
    "decoder.wasm",
  ];
  const compressiblePayload = Buffer.from("A".repeat(32_768));
  for (const name of binaryFiles) {
    assert.equal(PACKED.test(name), true, `PACKED should match ${name}`);
    assert.equal(PACKED.test(name.toUpperCase()), true, `PACKED should match ${name.toUpperCase()}`);
    writeFileSync(join(tmp, name), compressiblePayload);
  }
  const textFile = "manifest.json";
  assert.equal(PACKED.test(textFile), false);
  const jsonPayload = Buffer.from(JSON.stringify({ items: Array.from({ length: 400 }, (_, i) => `item-${i}`) }));
  writeFileSync(join(tmp, textFile), jsonPayload);

  const openedFiles = [];
  const packedCache = createPackedCache();
  const app = createApi(
    {
      PUBLIC: tmp,
      openRead: (file, range) => {
        openedFiles.push(file);
        return createReadStream(file, range);
      },
    },
    { page: { dir: tmp }, events: new Set(), packedCache },
  );

  for (const name of binaryFiles) {
    const res = await app.request(`/${name}`, {
      headers: { "accept-encoding": "br, gzip" },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-encoding"), null, `${name} must not be Brotli-encoded`);
    assert.equal(res.headers.get("content-length"), String(compressiblePayload.length));
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), compressiblePayload);
  }

  assert.equal(openedFiles.length, binaryFiles.length);
  assert.equal(packedCache.size, 0);
  assert.equal(packedCache.bytes, 0);

  const jsonRes = await app.request(`/${textFile}`, {
    headers: { "accept-encoding": "br" },
  });
  assert.equal(jsonRes.status, 200);
  assert.equal(jsonRes.headers.get("content-encoding"), "br");
  assert.equal(jsonRes.headers.get("vary"), "accept-encoding");
  assert.deepEqual(brotliDecompressSync(Buffer.from(await jsonRes.arrayBuffer())), jsonPayload);
  assert.equal(packedCache.size, 1);
  assert.ok(packedCache.bytes > 0);
});

test("createPackedCache enforces 24 MiB default byte cap, LRU touch on hit, count cap, and 8 MiB single-entry limit", async () => {
  assert.equal(PACKED_MAX_ENTRIES, 400);
  assert.equal(PACKED_MAX_BYTES, 24 * 1024 * 1024);
  assert.equal(PACKED_ENTRY_MAX_BYTES, 8 * 1024 * 1024);

  const cache = createPackedCache({ maxEntries: 10, maxBytes: 100, maxEntryBytes: 60 });
  const bufA = Buffer.alloc(40, 1);
  const bufB = Buffer.alloc(40, 2);
  const bufC = Buffer.alloc(40, 3);
  const bufTooBig = Buffer.alloc(61, 4);

  assert.equal(cache.set("a", bufA), true);
  assert.equal(cache.set("b", bufB), true);
  assert.equal(cache.size, 2);
  assert.equal(cache.bytes, 80);

  assert.equal(cache.get("a"), bufA);

  assert.equal(cache.set("c", bufC), true);
  assert.equal(cache.size, 2);
  assert.equal(cache.bytes, 80);
  assert.equal(cache.has("a"), true);
  assert.equal(cache.has("b"), false);
  assert.equal(cache.has("c"), true);

  assert.equal(cache.set("huge", bufTooBig), false);
  assert.equal(cache.has("huge"), false);
  assert.equal(cache.size, 2);
  assert.equal(cache.bytes, 80);

  assert.equal(cache.delete("a"), true);
  assert.equal(cache.size, 1);
  assert.equal(cache.bytes, 40);

  let loadCalls = 0;
  const [r1, r2] = await Promise.all([
    cache.getOrLoad("k1", async () => {
      loadCalls++;
      return Buffer.alloc(30, 5);
    }),
    cache.getOrLoad("k1", async () => {
      loadCalls++;
      return Buffer.alloc(30, 6);
    }),
  ]);
  assert.equal(loadCalls, 1);
  assert.equal(r1, r2);
  assert.equal(cache.bytes, 70);

  const oversized = await cache.getOrLoad("oversized", async () => Buffer.alloc(65, 7));
  assert.equal(oversized.byteLength, 65);
  assert.equal(cache.has("oversized"), false);
  assert.equal(cache.bytes, 70);

  await assert.rejects(
    cache.getOrLoad("boom", async () => {
      throw new Error("compress failed");
    }),
    /compress failed/,
  );
  assert.equal(cache.has("boom"), false);
  assert.equal(cache.bytes, 70);

  const countCapped = createPackedCache({ maxEntries: 2, maxBytes: 1024, maxEntryBytes: 512 });
  countCapped.set("x1", Buffer.alloc(1));
  countCapped.set("x2", Buffer.alloc(1));
  countCapped.set("x3", Buffer.alloc(1));
  assert.equal(countCapped.size, 2);
  assert.equal(countCapped.has("x1"), false);
  assert.equal(countCapped.has("x2"), true);
  assert.equal(countCapped.has("x3"), true);
});

test("static Brotli responses stay under packedCache byte budget across multiple distinct files", async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), "studio-packed-lru-http-"));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));

  for (let i = 0; i < 6; i++) {
    const content = JSON.stringify({
      index: i,
      rows: Array.from({ length: 120 }, (_, j) => `file-${i}-row-${j}-${(i * 31 + j * 17) % 97}`),
    });
    writeFileSync(join(tmp, `doc-${i}.json`), content);
  }

  const packedCache = createPackedCache({ maxEntries: 400, maxBytes: 500, maxEntryBytes: 400 });
  const app = createApi(
    {
      PUBLIC: tmp,
      openRead: (file, range) => createReadStream(file, range),
    },
    { page: { dir: tmp }, events: new Set(), packedCache },
  );

  for (let i = 0; i < 6; i++) {
    const res = await app.request(`/doc-${i}.json`, {
      headers: { "accept-encoding": "br" },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-encoding"), "br");
    const parsed = JSON.parse(
      brotliDecompressSync(Buffer.from(await res.arrayBuffer())).toString("utf8"),
    );
    assert.equal(parsed.index, i);
    assert.ok(packedCache.bytes <= 500, `packedCache.bytes (${packedCache.bytes}) exceeded 500`);
  }
  assert.ok(packedCache.size < 6);
});

test("GET /api/sound and GET /api/sound?library=1 return bit-for-bit identical JSON across br, gzip, identity, and 304 without inflating packed", async () => {
  let version = "v1";
  let library = Array.from({ length: 180 }, (_, i) => ({
    name: `sound_${i}`,
    seconds: 1.5,
    title: `Sound Effect Number ${i}`,
    source: "mixkit",
    kind: "sfx",
    origin: "real",
  }));
  const packedCache = createPackedCache();
  const app = createApi(
    {
      sound: {
        read: () => ({ version, data: { beds: [], sfx: [] } }),
        library: () => library,
        fileOf: () => null,
      },
      liveLanes: () => true,
      PUBLIC: ".",
    },
    { page: { dir: "." }, events: new Set(), packedCache },
  );

  for (const path of ["/api/sound", "/api/sound?library=1"]) {
    const brRes = await app.request(path, { headers: { "accept-encoding": "br" } });
    assert.equal(brRes.status, 200);
    assert.equal(brRes.headers.get("content-encoding"), "br");
    assert.equal(brRes.headers.get("vary"), "accept-encoding");
    assert.equal(brRes.headers.get("content-type"), "application/json");
    const etag = brRes.headers.get("etag");
    assert.ok(etag);
    const brRaw = brotliDecompressSync(Buffer.from(await brRes.arrayBuffer()));

    const idRes = await app.request(path, { headers: { "accept-encoding": "identity" } });
    assert.equal(idRes.status, 200);
    assert.equal(idRes.headers.get("content-encoding"), null);
    assert.equal(idRes.headers.get("vary"), "accept-encoding");
    assert.equal(idRes.headers.get("etag"), etag);
    const idRaw = Buffer.from(await idRes.arrayBuffer());
    assert.equal(Buffer.compare(idRaw, brRaw), 0);

    const gzRes = await app.request(path, { headers: { "accept-encoding": "gzip" } });
    assert.equal(gzRes.status, 200);
    assert.equal(gzRes.headers.get("content-encoding"), "gzip");
    assert.equal(gzRes.headers.get("vary"), "accept-encoding");
    assert.equal(gzRes.headers.get("etag"), etag);
    const gzRaw = gunzipSync(Buffer.from(await gzRes.arrayBuffer()));
    assert.equal(Buffer.compare(gzRaw, brRaw), 0);

    for (const enc of ["br", "identity"]) {
      const notMod = await app.request(path, {
        headers: { "accept-encoding": enc, "if-none-match": etag },
      });
      assert.equal(notMod.status, 304);
      assert.equal(notMod.headers.get("etag"), etag);
      assert.equal(notMod.headers.get("vary"), "accept-encoding");
      assert.equal((await notMod.arrayBuffer()).byteLength, 0);
    }

    const rawTag = etag.slice(1, -1);
    const sep = path.includes("?") ? "&" : "?";
    const immRes = await app.request(`${path}${sep}v=${encodeURIComponent(rawTag)}`, {
      headers: { "accept-encoding": "br" },
    });
    assert.equal(immRes.status, 200);
    assert.equal(immRes.headers.get("cache-control"), "public, max-age=31536000, immutable");
    assert.equal(Buffer.compare(brotliDecompressSync(Buffer.from(await immRes.arrayBuffer())), brRaw), 0);
  }

  assert.equal(packedCache.size, 0);
  assert.equal(packedCache.bytes, 0);

  const prevEtag = (
    await app.request("/api/sound", { headers: { "accept-encoding": "br" } })
  ).headers.get("etag");
  version = "v2";
  library = [
    ...library,
    {
      name: "sound_new",
      seconds: 2.0,
      title: "New Sound",
      source: "mixkit",
      kind: "sfx",
      origin: "real",
    },
  ];

  const coldIdRes = await app.request("/api/sound", {
    headers: { "accept-encoding": "identity", "if-none-match": prevEtag },
  });
  assert.equal(coldIdRes.status, 200);
  assert.equal(coldIdRes.headers.get("content-encoding"), null);
  const newEtag = coldIdRes.headers.get("etag");
  assert.notEqual(newEtag, prevEtag);
  const coldIdRaw = Buffer.from(await coldIdRes.arrayBuffer());
  assert.equal(JSON.parse(coldIdRaw.toString("utf8")).library.length, 181);

  const warmBrRes = await app.request("/api/sound", {
    headers: { "accept-encoding": "br" },
  });
  assert.equal(warmBrRes.status, 200);
  assert.equal(warmBrRes.headers.get("content-encoding"), "br");
  assert.equal(warmBrRes.headers.get("etag"), newEtag);
  assert.equal(
    Buffer.compare(brotliDecompressSync(Buffer.from(await warmBrRes.arrayBuffer())), coldIdRaw),
    0,
  );
});
