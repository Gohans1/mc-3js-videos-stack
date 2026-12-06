import assert from "node:assert/strict";
import { createReadStream, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { brotliDecompressSync } from "node:zlib";

import { createApi } from "../src/api.mjs";
import { openVoiceLibrary } from "../src/voice-library.mjs";

test("a deleted sound returns a readable error to analysis and processing controls", async () => {
  const app = createApi(
    { sound: { fileOf: () => null }, PUBLIC: "." },
    { page: { dir: "." }, events: {} },
  );
  for (const job of ["beats", "process"]) {
    const response = await app.request(`/api/sound/${job}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "deleted", start: 0, duration: 12, loop: false }),
    });
    assert.equal(response.status, 404);
    assert.match((await response.json()).error, /sound file is unavailable/i);
  }
});

test("sfx routes stream .ogg files with audio/ogg content-type across both .wav and .ogg URLs", async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), "studio-sfx-ogg-"));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const oggFile = join(tmp, "mc-step-stone-1.ogg");
  const payload = Buffer.from("OggS\0\x02test-vorbis-stream");
  writeFileSync(oggFile, payload);

  const app = createApi(
    {
      sound: {
        fileOf: (name) => (name === "mc-step-stone-1" ? oggFile : null),
        peaks: (name) => (name === "mc-step-stone-1" ? { step: 0.02, peaks: [0.25, 0.75] } : null),
      },
      openRead: (file, range) => createReadStream(file, range),
      PUBLIC: tmp,
    },
    { page: { dir: tmp }, events: new Set() },
  );

  for (const ext of ["wav", "ogg"]) {
    const res = await app.request(`/api/sfx/mc-step-stone-1.${ext}`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "audio/ogg");
    assert.equal(res.headers.get("accept-ranges"), "bytes");
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), payload);

    const rangeRes = await app.request(`/api/sfx/mc-step-stone-1.${ext}`, {
      headers: { range: "bytes=0-7" },
    });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get("content-type"), "audio/ogg");
    assert.equal(rangeRes.headers.get("content-range"), `bytes 0-7/${payload.length}`);
    assert.deepEqual(Buffer.from(await rangeRes.arrayBuffer()), payload.subarray(0, 8));
  }

  const peaksRes = await app.request("/api/sfx/mc-step-stone-1/peaks");
  assert.equal(peaksRes.status, 200);
  assert.deepEqual(await peaksRes.json(), { step: 0.02, peaks: [0.25, 0.75] });
  assert.equal((await app.request("/api/sfx/missing-sound/peaks")).status, 404);
});

test("GET /api/sound compresses large library payloads with Brotli, supports If-None-Match 304, and omits library on ?lanes=1", async () => {
  let libraryCalls = 0;
  const bigLibrary = Array.from({ length: 200 }, (_, i) => ({
    name: `sfx-item-${i}`,
    seconds: 1.25,
    title: `Sound Effect Item ${i}`,
    source: "mixkit",
    kind: "sfx",
    origin: "real",
  }));
  const app = createApi(
    {
      sound: {
        read: () => ({ version: "v1", data: { beds: [], sfx: [] } }),
        library: () => {
          libraryCalls++;
          return bigLibrary;
        },
        fileOf: (n) => (n === "tap" ? "tap.wav" : null),
      },
      liveLanes: () => true,
      measureSound: async () => ({ loudness: -14, peak: -1 }),
      PUBLIC: ".",
    },
    { page: { dir: "." }, events: new Set() },
  );

  const fullRes = await app.request("/api/sound", {
    headers: { "accept-encoding": "br, gzip" },
  });
  assert.equal(fullRes.status, 200);
  assert.equal(fullRes.headers.get("content-encoding"), "br");
  const etag = fullRes.headers.get("etag");
  assert.ok(etag);
  const decoded = JSON.parse(
    brotliDecompressSync(Buffer.from(await fullRes.arrayBuffer())).toString("utf8"),
  );
  assert.equal(decoded.library.length, 200);
  assert.equal(decoded.live, true);
  assert.equal(libraryCalls, 1);

  const cachedRes = await app.request("/api/sound", {
    headers: { "if-none-match": etag, "accept-encoding": "br" },
  });
  assert.equal(cachedRes.status, 304);

  const callsBeforeLanes = libraryCalls;
  const lanesRes = await app.request("/api/sound?lanes=1");
  assert.equal(lanesRes.status, 200);
  const lanesBody = await lanesRes.json();
  assert.equal(lanesBody.library, undefined);
  assert.equal(lanesBody.live, true);
  assert.equal(lanesBody.version, "v1");
  assert.equal(libraryCalls, callsBeforeLanes, "?lanes=1 must skip film.sound.library()");

  const badTryRes = await app.request("/api/sound/measure", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      list: "sfx",
      i: 0,
      data: { beds: [], sfx: [{ at: 0, name: "tap", gain: 0, try: ["missing_alt"] }] },
    }),
  });
  assert.equal(badTryRes.status, 404);
});

test("GET / drops cached ?v= boot tags when film-local SFX overrides change resolved path or source .wav", async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), "studio-sfx-tag-evict-"));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const vaultWav = join(tmp, "vault-hit.wav");
  const localWav = join(tmp, "local-hit.wav");
  const smallWebm = join(tmp, "hit.webm");
  writeFileSync(vaultWav, Buffer.from("RIFFvault000"));
  writeFileSync(localWav, Buffer.from("RIFFlocalOverride000"));
  writeFileSync(smallWebm, Buffer.from("webm-small-v1"));

  let currentWav = vaultWav;
  const app = createApi(
    {
      NAME: "tag-test",
      ratio: () => "16:9",
      sound: {
        read: () => ({ version: "v1", data: { beds: [], sfx: [] } }),
        fileOf: (name) => (name === "hit" ? currentWav : null),
      },
      smallSfx: async (name) => (name === "hit" ? smallWebm : null),
      openRead: (file, range) => createReadStream(file, range),
      PUBLIC: tmp,
    },
    {
      page: {
        dir: tmp,
        html: () => "<!doctype html><html><head></head><body></body></html>",
      },
      events: new Set(),
      build: () => "b1",
    },
  );

  const extractTags = async () => {
    const res = await app.request("/");
    assert.equal(res.status, 200);
    const html = await res.text();
    const match = html.match(/window\.__STUDIO_BOOT=(\{.*?\});/);
    assert.ok(match, "expected __STUDIO_BOOT in GET / response");
    return JSON.parse(match[1]).tags;
  };

  assert.equal((await app.request("/api/sfx/hit.wav")).status, 200);
  assert.equal((await app.request("/api/sfx/hit.webm")).status, 200);
  const tagsBefore = await extractTags();
  assert.ok(tagsBefore["/api/sfx/hit.wav"]);
  assert.ok(tagsBefore["/api/sfx/hit.webm"]);

  currentWav = localWav;
  const tagsAfterPathChange = await extractTags();
  assert.equal(tagsAfterPathChange["/api/sfx/hit.wav"], undefined);
  assert.equal(tagsAfterPathChange["/api/sfx/hit.webm"], undefined);

  assert.equal((await app.request("/api/sfx/hit.webm")).status, 200);
  assert.ok((await extractTags())["/api/sfx/hit.webm"]);
  writeFileSync(localWav, Buffer.from("RIFFlocalOverrideModifiedSize0000"));
  assert.equal((await extractTags())["/api/sfx/hit.webm"], undefined);
});

test("GET /api/sound?used=1 returns only referenced sounds and ?library=1 returns full library with 304", async () => {
  let libraryCalls = 0;
  const fullLibrary = [
    { name: "bed_a", seconds: 5, title: "Bed A", source: "mixkit", kind: "bed", origin: "real" },
    {
      name: "sfx_used",
      seconds: 0.5,
      title: "Used",
      source: "mixkit",
      kind: "sfx",
      origin: "real",
    },
    { name: "sfx_try", seconds: 0.5, title: "Try", source: "mixkit", kind: "sfx", origin: "real" },
    {
      name: "sfx_unused",
      seconds: 0.5,
      title: "Unused",
      source: "mixkit",
      kind: "sfx",
      origin: "real",
    },
  ];
  const app = createApi(
    {
      sound: {
        read: () => ({
          version: "v2",
          data: {
            beds: [{ name: "bed_a", from: 0, to: 4, gain: 0 }],
            sfx: [{ name: "sfx_used", at: 1, gain: 0, try: ["sfx_try"] }],
          },
        }),
        library: () => {
          libraryCalls++;
          return fullLibrary;
        },
        fileOf: () => null,
      },
      liveLanes: () => false,
      PUBLIC: ".",
    },
    { page: { dir: "." }, events: new Set() },
  );

  const usedRes = await app.request("/api/sound?used=1");
  assert.equal(usedRes.status, 200);
  const usedBody = await usedRes.json();
  assert.deepEqual(
    usedBody.library.map((x) => x.name),
    ["bed_a", "sfx_used", "sfx_try"],
  );
  assert.equal(usedBody.version, "v2");

  const libRes = await app.request("/api/sound?library=1");
  assert.equal(libRes.status, 200);
  const libEtag = libRes.headers.get("etag");
  assert.ok(libEtag);
  const libBody = await libRes.json();
  assert.equal(libBody.library.length, 4);
  assert.equal(libraryCalls, 2);

  assert.equal(
    (await app.request("/api/sound?library=1", { headers: { "if-none-match": libEtag } })).status,
    304,
  );
});

test("GET / evicts /api/mix_small.webm ?v= boot tag when film.MIX changes without a sound.json version bump", async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), "studio-mix-small-tag-"));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const mixWav = join(tmp, "mix.wav");
  const mixSmall = join(tmp, "mix_small.webm");
  writeFileSync(mixWav, Buffer.from("RIFFmix-v1"));
  writeFileSync(mixSmall, Buffer.from("webm-small-v1"));

  let smallCalls = 0;
  const app = createApi(
    {
      NAME: "mix-tag-test",
      ratio: () => "16:9",
      MIX: mixWav,
      MIX_SMALL: mixSmall,
      sound: {
        read: () => ({ version: "same-ver", data: { beds: [], sfx: [] } }),
        fileOf: () => null,
      },
      smallMix: async () => {
        smallCalls++;
      },
      openRead: (file, range) => createReadStream(file, range),
      PUBLIC: tmp,
    },
    {
      page: {
        dir: tmp,
        html: () => "<!doctype html><html><head></head><body></body></html>",
      },
      events: new Set(),
      build: () => "b1",
    },
  );

  const extractTags = async () => {
    const res = await app.request("/");
    assert.equal(res.status, 200);
    const match = (await res.text()).match(/window\.__STUDIO_BOOT=(\{.*?\});/);
    return JSON.parse(match[1]).tags;
  };

  const first = await app.request("/api/mix_small.webm");
  assert.equal(first.status, 200);
  assert.equal(smallCalls, 1);
  assert.ok((await extractTags())["/api/mix_small.webm"]);

  writeFileSync(mixWav, Buffer.from("RIFFmix-v2-different-audio-length"));
  assert.equal((await extractTags())["/api/mix_small.webm"], undefined);
});

test("GET /api/sfx/:name.wav?start=&dur= serves exact PCM byte-range slices and falls back cleanly", async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), "studio-sfx-slice-api-"));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const wavFile = join(tmp, "long-bgm.wav");
  const rate = 8000;
  const frames = rate * 10;
  const pcm = Buffer.alloc(frames * 2);
  for (let i = 0; i < frames; i++) pcm.writeInt16LE(((i * 19) % 30000) - 15000, i * 2);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  const fullBytes = Buffer.concat([header, pcm]);
  writeFileSync(wavFile, fullBytes);

  const oggFile = join(tmp, "voice.ogg");
  const oggPayload = Buffer.from("OggS\0\x02vorbis-payload");
  writeFileSync(oggFile, oggPayload);

  const app = createApi(
    {
      sound: {
        fileOf: (name) => (name === "long-bgm" ? wavFile : name === "voice" ? oggFile : null),
      },
      openRead: (file, range) => createReadStream(file, range),
      PUBLIC: tmp,
    },
    { page: { dir: tmp }, events: new Set() },
  );

  const sliceRes = await app.request("/api/sfx/long-bgm.wav?start=2&dur=1.5");
  assert.equal(sliceRes.status, 200);
  assert.equal(sliceRes.headers.get("content-type"), "audio/wav");
  assert.equal(sliceRes.headers.get("x-audio-slice-start"), "2");
  assert.equal(sliceRes.headers.get("x-audio-full-duration"), "10");
  const sliceBuf = Buffer.from(await sliceRes.arrayBuffer());
  assert.equal(sliceBuf.length, 44 + Math.round(1.5 * rate) * 2);
  assert.deepEqual(sliceBuf.subarray(44), pcm.subarray(2 * rate * 2, Math.round(3.5 * rate) * 2));

  const etag = sliceRes.headers.get("etag");
  assert.ok(etag);
  const cachedRes = await app.request("/api/sfx/long-bgm.wav?start=2&dur=1.5", {
    headers: { "if-none-match": etag },
  });
  assert.equal(cachedRes.status, 304);

  const wideRes = await app.request("/api/sfx/long-bgm.wav?start=0&dur=9");
  assert.equal(wideRes.status, 200);
  assert.equal(wideRes.headers.get("x-audio-slice-start"), null);
  assert.deepEqual(Buffer.from(await wideRes.arrayBuffer()), fullBytes);

  const oggRes = await app.request("/api/sfx/voice.wav?start=0&dur=1");
  assert.equal(oggRes.status, 200);
  assert.equal(oggRes.headers.get("content-type"), "audio/ogg");
  assert.equal(oggRes.headers.get("x-audio-slice-start"), null);
  assert.deepEqual(Buffer.from(await oggRes.arrayBuffer()), oggPayload);

  const fallbackApp = createApi(
    {
      sound: {
        fileOf: (name) => (name === "long-bgm" ? wavFile : null),
        readWavSlice: async () => null,
      },
      openRead: (file, range) => createReadStream(file, range),
      PUBLIC: tmp,
    },
    { page: { dir: tmp }, events: new Set() },
  );
  const readNullRes = await fallbackApp.request("/api/sfx/long-bgm.wav?start=2&dur=1.5");
  assert.equal(readNullRes.status, 200);
  assert.equal(readNullRes.headers.get("x-audio-slice-start"), null);
  assert.equal(readNullRes.headers.get("x-audio-full-duration"), null);
  assert.deepEqual(Buffer.from(await readNullRes.arrayBuffer()), fullBytes);
});

test("GET /api/sound?used=1 prefers film.sound.usedLibrary without calling film.sound.library()", async () => {
  let libraryCalls = 0;
  let usedCalls = 0;
  const usedItems = [
    { name: "bed_a", seconds: 5, title: "Bed A", source: "mixkit", kind: "bgm", origin: "real" },
  ];
  const fullItems = [
    ...usedItems,
    { name: "unused", seconds: 1, title: "Unused", source: "mixkit", kind: "sfx", origin: "real" },
  ];
  const app = createApi(
    {
      sound: {
        read: () => ({
          version: "v3",
          data: { beds: [{ name: "bed_a", from: 0, to: 4, gain: 0 }], sfx: [] },
        }),
        usedLibrary: () => {
          usedCalls++;
          return usedItems;
        },
        library: () => {
          libraryCalls++;
          return fullItems;
        },
        fileOf: () => null,
      },
      liveLanes: () => true,
      PUBLIC: ".",
    },
    { page: { dir: "." }, events: new Set() },
  );

  const usedRes = await app.request("/api/sound?used=1");
  assert.equal(usedRes.status, 200);
  const usedBody = await usedRes.json();
  assert.deepEqual(usedBody.library, usedItems);
  assert.equal(usedCalls, 1);
  assert.equal(libraryCalls, 0);

  const etag = usedRes.headers.get("etag");
  assert.ok(etag);
  assert.equal(
    (await app.request("/api/sound?used=1", { headers: { "if-none-match": etag } })).status,
    304,
  );

  const libRes = await app.request("/api/sound?library=1");
  assert.equal(libRes.status, 200);
  assert.equal((await libRes.json()).library.length, 2);
  assert.equal(libraryCalls, 1);
});

test("POST /api/sound/process forwards bits=16 only for non-small preview requests", async () => {
  const calls = [];
  const app = createApi(
    {
      sound: { fileOf: (name) => (name === "vo" ? "vo.wav" : null) },
      processSound: async (name, settings, small, bits) => {
        calls.push({ name, small, bits });
        return Buffer.from(small ? "webm" : `wav-${bits}`);
      },
      PUBLIC: ".",
    },
    { page: { dir: "." }, events: new Set() },
  );

  const reqBody = JSON.stringify({ name: "vo", start: 0, duration: 2, loop: false });
  const r16 = await app.request("/api/sound/process?bits=16", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: reqBody,
  });
  assert.equal(r16.status, 200);
  assert.equal(r16.headers.get("content-type"), "audio/wav");

  const r32 = await app.request("/api/sound/process", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: reqBody,
  });
  assert.equal(r32.status, 200);
  assert.equal(r32.headers.get("content-type"), "audio/wav");

  const rSmall = await app.request("/api/sound/process?small=1&bits=16", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: reqBody,
  });
  assert.equal(rSmall.status, 200);
  assert.equal(rSmall.headers.get("content-type"), "audio/webm");

  assert.deepEqual(calls, [
    { name: "vo", small: false, bits: 16 },
    { name: "vo", small: false, bits: 32 },
    { name: "vo", small: true, bits: 32 },
  ]);
});

test("GET /api/voice/library?meta=1 uses sidecar meta cache without loading voices and invalidates on file change", async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), "studio-voice-meta-sidecar-"));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const cacheFile = join(tmp, "shared-en.json");
  const makeCatalog = (count) => ({
    version: 1,
    syncedAt: "2026-11-15T00:00:00.000Z",
    totalScanned: count + 5,
    totalEnglish: count,
    totalEnglishV4: count,
    truncated: false,
    source: "genvoice",
    voices: Array.from({ length: count }, (_, i) => ({
      id: `v_${i}`,
      name: `Voice ${i}`,
      category: "professional",
      useCase: "narrative_story",
      gender: "male",
      age: "middle_aged",
      accent: "american",
      descriptive: "calm",
      description: "Steady narrator voice.",
      previewUrl: "https://storage.googleapis.com/eleven-public-prod/premade/sample.mp3",
      v4: true,
      v4Post: true,
      v4Turbo: false,
      v4Fast: false,
      rate: 1,
      free: true,
      usage1y: 1000,
      usage7d: 100,
      clones: 10,
      likes: 5,
      featured: false,
      addedAt: 1750000000,
    })),
  });
  writeFileSync(cacheFile, JSON.stringify(makeCatalog(80)));

  const vl1 = openVoiceLibrary({ cacheFile, env: {}, autoSync: false });
  const app1 = createApi(
    { PROJECT: tmp, PUBLIC: tmp },
    { page: { dir: tmp }, events: new Set(), send: () => {}, voiceLibrary: vl1 },
  );

  const meta1 = await app1.request("/api/voice/library?meta=1");
  assert.equal(meta1.status, 200);
  assert.equal((await meta1.json()).totalEnglishV4, 80);

  const { existsSync } = await import("node:fs");
  assert.equal(existsSync(`${cacheFile}.meta.json`), true);

  const vl2 = openVoiceLibrary({ cacheFile, env: {}, autoSync: false });
  const app2 = createApi(
    { PROJECT: tmp, PUBLIC: tmp },
    { page: { dir: tmp }, events: new Set(), send: () => {}, voiceLibrary: vl2 },
  );
  const meta2 = await app2.request("/api/voice/library?meta=1");
  assert.equal(meta2.status, 200);
  const metaBody2 = await meta2.json();
  assert.equal(metaBody2.totalEnglishV4, 80);
  assert.equal("voices" in metaBody2, false);

  const br1 = await app2.request("/api/voice/library", {
    headers: { "accept-encoding": "br" },
  });
  assert.equal(br1.status, 200);
  assert.equal(br1.headers.get("content-encoding"), "br");
  const etag1 = br1.headers.get("etag");
  assert.ok(etag1);
  const decoded1 = JSON.parse(
    brotliDecompressSync(Buffer.from(await br1.arrayBuffer())).toString("utf8"),
  );
  assert.equal(decoded1.voices.length, 80);

  const br304 = await app2.request("/api/voice/library", {
    headers: { "accept-encoding": "br", "if-none-match": etag1 },
  });
  assert.equal(br304.status, 304);

  const raw1 = await app2.request("/api/voice/library");
  assert.equal(raw1.status, 200);
  assert.equal(raw1.headers.get("content-encoding"), null);
  assert.equal((await raw1.json()).voices.length, 80);

  writeFileSync(cacheFile, JSON.stringify(makeCatalog(85)));
  const meta3 = await app2.request("/api/voice/library?meta=1");
  assert.equal(meta3.status, 200);
  assert.equal((await meta3.json()).totalEnglishV4, 85);

  const br2 = await app2.request("/api/voice/library", {
    headers: { "accept-encoding": "br", "if-none-match": etag1 },
  });
  assert.equal(br2.status, 200);
  const decoded2 = JSON.parse(
    brotliDecompressSync(Buffer.from(await br2.arrayBuffer())).toString("utf8"),
  );
  assert.equal(decoded2.voices.length, 85);
});
