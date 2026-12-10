import { afterEach, describe, expect, test } from "bun:test";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createApi } from "../src/api.mjs";
import { openFavorites } from "../src/favorites.mjs";
import { openVoiceLibrary } from "../src/voice-library.mjs";
import {
  assertSafeMediaUrl,
  isNonGlobalIp,
  isRawHeaderlessPcm,
  wrapPcm16ToWav,
} from "../src/voice-playground-genvoice.mjs";
import { openVoicePlayground } from "../src/voice-playground.mjs";
import { openVoice } from "../src/voice.mjs";

const tempDirs = [];
const playgroundControllers = [];
const makeDir = (prefix = "vp-api-") => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  for (const controller of playgroundControllers.splice(0)) controller.close();
  while (tempDirs.length) rmSync(tempDirs.pop(), { recursive: true, force: true });
});

const jsonRes = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const pgPath = (sub) => `/api/voice/playground${sub}`;
const post = (api, sub, body, headers = {}) =>
  api.request(pgPath(sub), {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
const getJson = async (api, sub) => (await api.request(pgPath(sub))).json();
const postJsonData = async (api, sub, body, headers) =>
  (await post(api, sub, body, headers)).json();
const pgFetch =
  (route) =>
  async (raw, init = {}) => {
    const path = new URL(raw).pathname;
    const res = await route(String(raw), path, init);
    if (res) return res;
    if (path.endsWith("/models") || path.endsWith("/languages")) return jsonRes([]);
    if (path.endsWith("/default-voices")) return jsonRes({ voices: [], has_more: false });
    return jsonRes({}, 404);
  };
const completed = (id, url, extra = {}) =>
  jsonRes({ id, status: "completed", result: { audio_url: url }, ...extra });
const req = (api, sub, init) => api.request(pgPath(sub), init);
const del = (api, sub) => req(api, sub, { method: "DELETE" });

let mp3Fixture;
const makeMinimalMp3 = () => {
  if (!mp3Fixture) {
    const cmd =
      "ffmpeg -v error -f lavfi -i sine=frequency=250:sample_rate=44100 -t 0.12 -c:a libmp3lame -b:a 128k -f mp3 pipe:1";
    const res = Bun.spawnSync(cmd.split(" "), {
      windowsHide: true,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 10_000,
    });
    if (!res.success) throw new Error(res.stderr.toString());
    mp3Fixture = res.stdout;
  }
  return mp3Fixture;
};

const json = (p, v) => writeFileSync(p, JSON.stringify(v));
const makeHarness = (opts = {}) => {
  const dir = makeDir("vp-film-");
  for (const sub of ["src", "assets/public", "voice/takes", "voice/try"])
    mkdirSync(join(dir, sub), { recursive: true });
  json(join(dir, "src/edit.json"), {
    voice: { lines: [], edits: {}, warp: [] },
    takes: [{ id: "01", t: 1.5, voice: "TestNarrator00000001", text: "[low] Take one." }],
    beats: {},
  });
  const cacheFile = join(dir, "shared-en.json");
  json(cacheFile, {
    version: 1,
    syncedAt: "2026-11-15T00:00:00Z",
    totalScanned: 1,
    totalEnglish: 1,
    totalEnglishV4: 1,
    voices: [],
  });
  const voice = openVoice(dir);
  const voiceLibrary = openVoiceLibrary({ project: dir, cacheFile, autoSync: false, env: {} });
  const playgroundDir = join(dir, "voice/playground");
  const voicePlayground = openVoicePlayground({
    dir: playgroundDir,
    project: dir,
    configFile: opts.configFile ?? join(dir, "pg-config.json"),
    secretsFile: opts.secretsFile ?? join(dir, "missing.env"),
    env: opts.env ?? { GENVOICE_API_KEY: "gv_test_secret_9988" },
    fetchImpl: opts.fetchImpl,
    lookup: opts.lookup ?? (async () => [{ address: "93.184.216.34", family: 4 }]),
    pollIntervalMs: 2,
    maxPollMs: 3000,
    voice,
    voiceLibrary,
    onEvent: () => {},
    onVoiceChanged: () => {},
  });
  playgroundControllers.push(voicePlayground);
  const noop = () => ({ error: "none" });
  const noopNotes = { read: () => [], add: () => ({}), change: () => ({}), picture: () => null };
  const api = createApi(
    {
      PROJECT: dir,
      PUBLIC: join(dir, "assets/public"),
      EDIT: join(dir, "src/edit.json"),
      sound: null,
      voice,
      readChoices: () => ({}),
      trials: () => null,
      notes: noopNotes,
      openRead: (f, r) => createReadStream(f, r),
    },
    {
      page: { dir, html: () => "<html><head></head><body></body></html>", error: () => null },
      events: new Set(),
      send: () => {},
      lessons: { list: () => [], read: noop, write: noop, create: noop },
      voiceLibrary,
      voicePlayground,
      favorites: openFavorites(join(dir, "favorites/default.json")),
    },
  );
  return { dir, playgroundDir, api, voicePlayground };
};

test("a deleted cloned voice cannot spend generation credits through TTS or a Dialogue role", async () => {
  let paidPosts = 0;
  const { api } = makeHarness({
    fetchImpl: async (_url, init = {}) => {
      if (init.method === "POST") paidPosts++;
      return jsonRes(
        init.method === "DELETE"
          ? { success: true }
          : {
              voices: [
                {
                  id: "own_clone",
                  voice_name: "My voice",
                  language_tag: "Vietnamese",
                  status: "done",
                },
              ],
            },
      );
    },
  });
  const adopted = await postJsonData(api, "/clones/adopt", {
    remoteId: "own_clone",
    permissionConfirmed: true,
  });
  expect(
    (await api.request(pgPath(`/clones/${adopted.clone.id}/cloud`), { method: "DELETE" })).status,
  ).toBe(200);
  for (const [route, input] of [
    [
      "/tts",
      { provider: "minimax", voiceId: "own_clone", modelId: "speech-2.8-hd", text: "Xin chào" },
    ],
    [
      "/dialogue",
      {
        text: "Alex: Xin chào\nBob: Chào bạn",
        speakers: {
          Alex: { provider: "minimax", voice_id: "own_clone", model_id: "speech-2.8-hd" },
          Bob: { voice_id: "other", model_id: "eleven_v4" },
        },
      },
    ],
  ]) {
    const res = await post(api, route, input);
    expect([res.status, (await res.json()).error.includes("deleted")]).toEqual([400, true]);
  }
  expect(paidPosts).toBe(0);
});

test("the charge observed during Speech processing remains provisional until final History", async () => {
  const wav = wrapPcm16ToWav(Buffer.alloc(32000, 20), 16000);
  let polls = 0;
  const { voicePlayground } = makeHarness({
    fetchImpl: pgFetch(async (_raw, path, init) => {
      if (path.endsWith("/text-to-speech/narrator") && init.method === "POST")
        return jsonRes({ id: "fee_pending" }, 202);
      if (path.endsWith("/history/fee_pending")) {
        if (++polls === 1) return jsonRes({ status: "processing", credits_deducted: 3 });
        return completed("fee_pending", "https://cdn.example.com/take.wav", {
          ...(polls >= 3 ? { credits_deducted: 7 } : {}),
          result: {
            audio_url: "https://cdn.example.com/take.wav",
            srt_url: "https://cdn.example.com/take.srt",
          },
        });
      }
      if (path === "/take.wav") return new Response(wav);
      if (path === "/take.srt") return new Response("1\n00:00:00,000 --> 00:00:01,000\nChào.");
      return null;
    }),
  });
  await voicePlayground.startTts({ text: "Chào.", voiceId: "narrator", exportTranscript: true });
  await voicePlayground.waitForAllJobs();
  const original = voicePlayground.listItems()[0];
  expect(original).toMatchObject({
    creditsDeducted: 3,
    creditsSource: "processing",
    srtText: expect.stringContaining("Chào."),
  });
  expect(await voicePlayground.importRemoteTask("fee_pending")).toMatchObject({
    item: { id: original.id, creditsDeducted: 7, creditsSource: "history" },
  });
  expect(polls).toBe(3);
});

test("a canceled Speech task stops polling and keeps the provider's error", async () => {
  let polls = 0;
  const { voicePlayground } = makeHarness({
    fetchImpl: pgFetch(async (_raw, path, init) => {
      if (path.endsWith("/text-to-speech/narrator") && init.method === "POST")
        return jsonRes({ id: "cancelled_task" }, 202);
      if (path.endsWith("/history/cancelled_task")) {
        polls++;
        return jsonRes({ status: "cancelled", detail_error: "Rendering canceled upstream" });
      }
      return null;
    }),
  });
  await voicePlayground.startTts({ text: "Chào.", voiceId: "narrator" });
  await voicePlayground.waitForAllJobs();
  expect(voicePlayground.listJobs()).toMatchObject([
    { remoteTaskId: "cancelled_task", status: "failed", error: "Rendering canceled upstream" },
  ]);
  expect(polls).toBe(1);
});

test("Speech refuses an expired submission and preserves a recoverable run identity before charging", async () => {
  let posts = 0;
  const {
    api,
    voicePlayground,
    dir: project,
  } = makeHarness({
    fetchImpl: pgFetch(async (_raw, path, init) => {
      if (init.method === "POST" && path.endsWith("/text-to-speech/narrator")) {
        posts++;
        return jsonRes({ id: "paid_run" }, 202);
      }
      if (path.endsWith("/history/paid_run"))
        return completed("paid_run", "https://cdn.example.com/run.wav", { credits_deducted: 0 });
      if (path === "/run.wav") return new Response(wrapPcm16ToWav(Buffer.alloc(32000, 17), 16000));
      return null;
    }),
  });
  const send = (deadline) =>
    post(
      api,
      "/tts/batch",
      { entries: [{ text: "Voice audition.", voiceId: "narrator" }] },
      {
        "x-voice-playground-run": "test-speech-run",
        "x-voice-playground-deadline": String(deadline),
      },
    );
  expect((await send(Date.now() - 1)).status).toBe(408);
  expect(posts).toBe(0);
  const launched = await send(Date.now() + 30_000);
  expect(launched.status).toBe(202);
  const {
    jobs: [job],
  } = await launched.json();
  await voicePlayground.waitForAllJobs();
  expect((await (await send(Date.now() + 30_000)).json()).jobs).toMatchObject([
    { id: job.id, status: "completed" },
  ]);
  const reopened = openVoicePlayground({ project });
  try {
    expect(reopened.getSpeechRun("test-speech-run")).toMatchObject({
      jobs: [
        {
          id: job.id,
          status: "completed",
          itemId: job.id,
          remoteTaskId: "paid_run",
          creditsDeducted: 0,
        },
      ],
    });
  } finally {
    reopened.close();
  }
  expect(posts).toBe(1);
});

test("concurrent Cloud recovery keeps the media of the same take after loss of the index", async () => {
  const wav = wrapPcm16ToWav(Buffer.alloc(32000, 10), 16000);
  let recovering = false,
    recoveringDownloads = 0,
    submissions = 0;
  const bothDownloading = Promise.withResolvers();
  const fetchImpl = pgFetch(async (_raw, path, init) => {
    if (path.endsWith("/text-to-speech/narrator") && init.method === "POST") {
      submissions++;
      return jsonRes({ id: "recover_twice" }, 202);
    }
    if (path.endsWith("/history/recover_twice"))
      return completed("recover_twice", "https://cdn.example.com/once.wav", {
        credits_deducted: 7,
      });
    if (path === "/once.wav") {
      if (recovering) {
        if (++recoveringDownloads === 2) bothDownloading.resolve();
        await bothDownloading.promise;
      }
      return new Response(wav);
    }
    return null;
  });
  const { voicePlayground, dir, playgroundDir } = makeHarness({ fetchImpl });
  const {
    jobs: [original],
  } = await voicePlayground.startTts({ voiceId: "narrator", text: "Chào." });
  await voicePlayground.waitForAllJobs();
  rmSync(join(playgroundDir, "items.json"));
  const reopened = openVoicePlayground({
    dir: playgroundDir,
    project: dir,
    globalDir: join(playgroundDir, "global"),
    fetchImpl,
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    configFile: join(dir, "other-voice.json"),
    secretsFile: join(dir, "missing.env"),
    env: { GENVOICE_API_KEY: "fixture-only" },
  });
  recovering = true;
  try {
    const results = await Promise.all([
      voicePlayground.importRemoteTask("recover_twice"),
      reopened.importRemoteTask("recover_twice"),
    ]);
    expect(results.map(({ item }) => item.id)).toEqual([original.id, original.id]);
    expect(voicePlayground.listItems()).toHaveLength(1);
    expect(readFileSync(voicePlayground.audioFile(results[0].item.audioFile))).toEqual(wav);
    expect(submissions).toBe(1);
  } finally {
    reopened.close();
  }
});

test("archive expiry removes only eligible audio beyond the retention period", async () => {
  const { api, playgroundDir } = makeHarness();
  const old = "2025-01-01T00:00:00Z";
  const audio = join(playgroundDir, "audio");
  mkdirSync(audio, { recursive: true });
  const aliases = { shared_expired: "Shared.wav", shared_active: "shared.wav" };
  const items = [
    { id: "expired", title: "Expired", archivedAt: old },
    { id: "protected", title: "A film uses this", archivedAt: old, sourceTakeId: "01" },
    { id: "parent", title: "Original", archivedAt: old },
    { id: "replacement", title: "Replacement phrase", archivedAt: old },
    { id: "shared_expired", title: "Expired alias", archivedAt: old },
    { id: "shared_active", title: "Active alias" },
    {
      id: "edit",
      title: "Edited take",
      archivedAt: old,
      sourceTakeId: "02",
      version: { parentId: "parent", rootId: "parent", replacement: { id: "replacement" } },
    },
    { id: "new", title: "Recently archived", archivedAt: new Date().toISOString() },
    { id: "active", title: "Active" },
  ].map((item) => ({
    ...item,
    kind: "tts",
    audioFile: aliases[item.id] ?? `${item.id}.wav`,
    createdAt: old,
  }));
  const wav = wrapPcm16ToWav(Buffer.alloc(16000 * 2), 16000);
  for (const item of items) writeFileSync(join(audio, item.audioFile), wav);
  json(join(playgroundDir, "items.json"), { items });
  expect(await getJson(api, "/recordings/expired")).toMatchObject({
    retentionDays: 30,
    eligible: [{ id: "expired" }],
    protected: 5,
  });
  expect(
    (await postJsonData(api, "/recordings/purge-expired", { ids: items.map(({ id }) => id) }))
      .purged,
  ).toEqual(["expired"]);
  expect(existsSync(join(audio, "expired.wav"))).toBe(false);
  expect(existsSync(join(audio, "shared.wav"))).toBe(true);
  for (const id of ["protected", "parent", "replacement", "edit", "new", "active"])
    expect(existsSync(join(audio, `${id}.wav`))).toBe(true);
});

test.each(["tts", "stt"])(
  "%s task errors redact the API key before reaching the client",
  async (mode) => {
    const key = "gv_test_secret_9988";
    const { api, voicePlayground } = makeHarness({
      fetchImpl: pgFetch(async (_raw, _path, init) => {
        if (init.method === "POST") return jsonRes({ task_id: "failed_task" }, 202);
        return jsonRes({
          status: "failed",
          detail_error: `Generation failed with xi-api-key: ${key}`,
        });
      }),
    });
    let error;
    if (mode === "tts") {
      await voicePlayground.startTts({ voiceId: "v1", text: "Hello" });
      await voicePlayground.waitForAllJobs();
      error = voicePlayground.listJobs()[0].error;
    } else {
      const form = new FormData();
      form.set("file", new File([makeMinimalMp3()], "audio.mp3", { type: "audio/mpeg" }));
      form.set("languageCode", "en");
      error = (await (await api.request(pgPath("/stt"), { method: "POST", body: form })).json())
        .error;
    }
    expect(error).toContain("Generation failed");
    expect(error).not.toContain(key);
  },
);

describe("GenVoice Voice Playground API security & hardening", () => {
  test("key resolution priority, masking, override reset, and HTML SPA fallback error detection", async () => {
    const tmp = makeDir("vp-secrets-");
    const secretsFile = join(tmp, "genvoice.env");
    writeFileSync(secretsFile, 'export GENVOICE_API_KEY="gv_file_secret_4321"\n');

    const seenKeys = [];
    const { api, voicePlayground } = makeHarness({
      secretsFile,
      env: {},
      fetchImpl: async (url, init) => {
        const key = String(init?.headers?.["xi-api-key"] ?? "");
        seenKeys.push(key);
        if (String(url).endsWith("/auth/me")) {
          return key === "gv_bad_401"
            ? jsonRes({ detail: "Invalid API key" }, 401)
            : jsonRes({ id: "u1", credit_balance: 481800 });
        }
        return new Response("<!doctype html><html><body>SPA</body></html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        });
      },
    });

    const st = await getJson(api, "/status?live=1");
    expect(st.source).toBe("secrets_file");
    expect(st.maskedKey).not.toContain("gv_file_secret");
    expect(st.maskedKey.endsWith("4321")).toBe(true);

    expect((await post(api, "/config", { apiBase: "http://evil.example/v1" })).status).toBe(400);
    expect((await post(api, "/config", { apiKey: "gv_bad_401" })).status).toBe(401);
    expect((await getJson(api, "/status")).source).toBe("secrets_file");

    const saved = await postJsonData(api, "/config", { apiKey: "gv_manual_override_7777" });
    expect(saved.source).toBe("override");
    expect(seenKeys).toContain("gv_file_secret_4321");
    expect(seenKeys).toContain("gv_manual_override_7777");

    const cleared = await postJsonData(api, "/config", { clearOverride: true });
    expect(cleared.source).toBe("secrets_file");
    expect(cleared.hasOverride).toBe(false);
    await expect(voicePlayground.fetchRemoteHistory()).rejects.toThrow(/HTML|JSON|unsupported/i);
  });

  test("isNonGlobalIp, assertSafeMediaUrl, and 302 redirect guards block SSRF and DNS rebinding", async () => {
    for (const ip of "127.0.0.1 10.0.0.5 172.16.0.1 192.168.1.1 169.254.169.254 ::1 ::ffff:127.0.0.1 fc00::1 fe80::1 64:ff9b::10.0.0.1 2002:0a00:0001::1".split(
      " ",
    ))
      expect(isNonGlobalIp(ip)).toBe(true);
    expect(isNonGlobalIp("93.184.216.34")).toBe(false);

    const publicLookup = async () => [{ address: "93.184.216.34", family: 4 }];
    await expect(
      assertSafeMediaUrl(
        "https://cdn.example/clip.mp3",
        "https://api.genvoice.pro/v1",
        publicLookup,
      ),
    ).resolves.toBeUndefined();
    for (const [url, lookup, err] of [
      ["http://cdn.example/clip.mp3", publicLookup, /protocol/i],
      ["https://localhost/clip.mp3", publicLookup, /local/i],
      ["https://169.254.169.254/latest", publicLookup, /non-global/i],
      ["https://rebound.example/a.mp3", async () => [{ address: "10.0.0.8", family: 4 }], /DNS/i],
    ])
      await expect(assertSafeMediaUrl(url, "https://api.genvoice.pro/v1", lookup)).rejects.toThrow(
        err,
      );

    const { api, voicePlayground } = makeHarness({
      fetchImpl: pgFetch(async (u) => {
        if (u.includes("/text-to-speech/"))
          return jsonRes({ id: "task_redir", status: "pending" }, 202);
        if (u.endsWith("/history/task_redir"))
          return completed("task_redir", "https://cdn.example/redir.mp3");
        if (u === "https://cdn.example/redir.mp3")
          return new Response(null, {
            status: 302,
            headers: { location: "https://169.254.169.254/latest/meta-data" },
          });
        return null;
      }),
    });
    expect((await post(api, "/tts", { voiceId: "v_1", text: "Redirect guard test" })).status).toBe(
      202,
    );
    await voicePlayground.waitForAllJobs();
    const job = voicePlayground.listJobs().find((j) => j.remoteTaskId === "task_redir");
    expect(job?.status).toBe("failed");
    expect(job?.error).toMatch(/non-global/i);
    expect(voicePlayground.listItems().length).toBe(0);
  });

  test("SSRF & key-exfil config guards, >20MB limit, audio/remote ID traversal, and unsafe preview URL stripping", async () => {
    const mp3 = makeMinimalMp3();
    let nextIp = "93.184.216.34",
      historyFetchCount = 0;
    const seenConfigUrls = [];
    const { api, playgroundDir, voicePlayground, dir } = makeHarness({
      lookup: async () => [{ address: nextIp, family: 4 }],
      fetchImpl: pgFetch(async (u) => {
        if (u.includes("/auth/me")) {
          seenConfigUrls.push(u);
          return jsonRes({ id: "u", credit_balance: 500 });
        }
        if (u.includes("/default-voices"))
          return jsonRes({
            voices: [
              { voice_id: "v_safe", name: "Safe", preview_url: "https://cdn.example/safe.mp3" },
              { voice_id: "v_xss", name: "Bad", preview_url: "javascript:alert(1)" },
            ],
          });
        if (u.endsWith("/history/remote_hist_1")) {
          historyFetchCount++;
          await Promise.resolve();
          return completed("remote_hist_1", "https://cdn.example/remote.mp3", {
            voice_id: "TestNarrator00000001",
            model_id: "eleven_v4",
            text: "Remote clip",
          });
        }
        if (u.endsWith("/remote.mp3"))
          return new Response(mp3, { status: 200, headers: { "content-type": "audio/mpeg" } });
        return null;
      }),
    });

    const cat = await getJson(api, "/catalog");
    expect(cat.defaultVoices.map((v) => [v.id, v.previewUrl])).toEqual([
      ["v_safe", "https://cdn.example/safe.mp3"],
      ["v_xss", ""],
    ]);

    const st = async (p) => (await p).status;
    const cfg = (b) => post(api, "/config", b);
    expect(await st(cfg({ apiBase: "https://169.254.169.254/v1", apiKey: "gv_custom_1" }))).toBe(
      400,
    );
    expect(await st(cfg({ apiBase: "https://evil-proxy.example/v1" }))).toBe(400);
    nextIp = "10.0.0.5";
    expect(await st(cfg({ apiBase: "https://rebound.example/v1", apiKey: "gv_custom_1" }))).toBe(
      400,
    );
    nextIp = "93.184.216.34";
    expect(seenConfigUrls.length).toBe(0);
    expect(await st(cfg({ apiBase: "http://127.0.0.1:8787/v1", apiKey: "gv_local_1" }))).toBe(200);
    for (const bad of [{ apiKey: "" }, { apiKey: "gv_bad\nkey" }])
      expect(await st(cfg(bad))).toBe(400);

    const [r1, r2] = await Promise.all([
      post(api, "/remote-history/import", { taskId: "remote_hist_1" }),
      post(api, "/remote-history/import", { taskId: "remote_hist_1" }),
    ]);
    expect([r1.status, r2.status, historyFetchCount]).toEqual([200, 200, 1]);

    expect(await st(req(api, "/audio/..%2F..%2Fedit.json"))).toBe(404);
    for (const badId of ["..", ".", "foo/bar", "v1?evil=1"]) {
      expect(await st(post(api, "/tts", { voiceId: badId, text: "Hello" }))).toBe(400);
      expect(await st(post(api, "/remote-history/import", { taskId: badId, kind: "tts" }))).toBe(
        400,
      );
    }

    const hugeInit = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: Buffer.alloc(21 * 1024 * 1024, 32),
    };
    expect(await st(req(api, "/tts", hugeInit))).toBe(413);
    const badDial = {
      text: "[__proto__]: Hack",
      speakers: JSON.parse('{"__proto__":{"voice_id":"v1"}}'),
    };
    await expect(voicePlayground.startDialogue(badDial)).rejects.toThrow(/speaker/i);
    writeFileSync(join(playgroundDir, "audio", "pg_bad_ogg.ogg"), Buffer.from("not-valid-ogg"));
    const curStore = JSON.parse(await Bun.file(join(playgroundDir, "items.json")).text());
    curStore.items.unshift({
      id: "pg_bad_ogg",
      kind: "tts",
      audioFile: "pg_bad_ogg.ogg",
      mimeType: "audio/ogg",
      createdAt: "2026-11-16T00:00:00Z",
    });
    json(join(playgroundDir, "items.json"), curStore);
    expect(await st(post(api, "/promote", { itemId: "pg_bad_ogg", takeId: "01" }))).toBe(422);
    expect(readdirSync(join(dir, "voice", "try")).some((f) => f.includes("pg_bad_ogg"))).toBe(
      false,
    );
  });

  test("smart PCM WAV detection, TTS advanced param fallback, and VC retry source preservation across delete", async () => {
    const mp3 = makeMinimalMp3();
    const rawPcm = Buffer.alloc(128, 0x07);
    for (const [buf, u, mt, ok] of [
      [mp3, "https://cdn.example/x.mp3", "audio/mpeg", false],
      [
        Buffer.from([0xff, 0xfb, 0x90, 0x00, 1, 2]),
        "https://cdn.example/blob",
        "application/octet-stream",
        false,
      ],
      [Buffer.from("OggS\x00\x02"), "https://cdn.example/blob", "", false],
      [rawPcm, "https://cdn.example/raw.pcm", "application/octet-stream", true],
    ])
      expect(isRawHeaderlessPcm(buf, u, mt)).toBe(ok);

    const ttsPayloads = [];
    let vcCallCount = 0;
    const retryPollBarrier = Promise.withResolvers();
    const retryPollReached = Promise.withResolvers();

    const { api, playgroundDir, voicePlayground } = makeHarness({
      fetchImpl: pgFetch(async (u, _path, init) => {
        if (u.endsWith("/models"))
          return jsonRes([
            {
              model_id: "eleven_multilingual_sts_v2",
              name: "STS v2",
              can_do_text_to_speech: false,
              can_do_voice_conversion: true,
            },
          ]);
        if (u.includes("/text-to-speech/")) {
          const parsed = JSON.parse(String(init.body));
          ttsPayloads.push(parsed);
          return parsed.seed != null
            ? jsonRes({ detail: "Unsupported advanced parameters" }, 422)
            : jsonRes({ id: "task_tts_fallback", status: "pending" }, 202);
        }
        if (u.endsWith("/history/task_tts_fallback"))
          return completed("task_tts_fallback", "https://cdn.example/fb.mp3");
        if (u.endsWith("/history/remote_pcm_1"))
          return completed("remote_pcm_1", "https://cdn.example/raw.pcm", {
            text: "Remote PCM",
            metadata: { voice_id: "v_pcm", output_format: "pcm_24000" },
          });
        if (u.endsWith("/raw.pcm"))
          return new Response(rawPcm, {
            status: 200,
            headers: { "content-type": "application/octet-stream" },
          });
        if (u.endsWith("/fb.mp3") || u.endsWith("/vc.mp3"))
          return new Response(mp3, { status: 200, headers: { "content-type": "audio/mpeg" } });
        if (u.endsWith("/v1/voice-changer"))
          return jsonRes({ task_id: `vc_race_${++vcCallCount}`, status: "pending" }, 202);
        if (u.endsWith("/v1/voice-changer/history/vc_race_1"))
          return completed("vc_race_1", "https://cdn.example/vc.mp3");
        if (u.endsWith("/v1/voice-changer/history/vc_race_2")) {
          retryPollReached.resolve();
          await retryPollBarrier.promise;
          return completed("vc_race_2", "https://cdn.example/vc.mp3");
        }
        return null;
      }),
    });

    await post(api, "/tts", {
      voiceId: "v1",
      modelId: "eleven_v4",
      text: "Xin chào thế giới hôm nay!",
      seed: 777,
    });
    await voicePlayground.waitForAllJobs();
    expect([ttsPayloads.length, ttsPayloads[0].language_code, ttsPayloads[1].seed]).toEqual([
      2,
      "vi",
      undefined,
    ]);

    const { item: pcmItem } = await postJsonData(api, "/remote-history/import", {
      taskId: "remote_pcm_1",
      kind: "tts",
    });
    expect(pcmItem?.audioFile?.endsWith(".wav")).toBe(true);
    expect(
      readFileSync(join(playgroundDir, "audio", pcmItem.audioFile))
        .subarray(0, 4)
        .toString("ascii"),
    ).toBe("RIFF");

    const vcForm = new FormData();
    vcForm.set("audio", new File([mp3], "source.mp3", { type: "audio/mpeg" }));
    vcForm.set("voiceId", "v1");
    expect((await req(api, "/voice-changer", { method: "POST", body: vcForm })).status).toBe(202);
    await voicePlayground.waitForAllJobs();
    const firstVc = voicePlayground.listItems().find((x) => x.remoteTaskId === "vc_race_1");
    const vcId = encodeURIComponent(firstVc.id);
    const sourcePath = join(playgroundDir, "sources", firstVc.voiceChanger.sourceFile);
    expect(existsSync(sourcePath)).toBe(true);

    expect((await post(api, `/items/${vcId}/retry`, { voiceId: "v2" })).status).toBe(202);
    await retryPollReached.promise;
    expect((await del(api, `/items/${vcId}`)).status).toBe(200);
    expect(existsSync(sourcePath)).toBe(true);
    retryPollBarrier.resolve();
    await voicePlayground.waitForAllJobs();
    const retriedVc = voicePlayground.listItems().find((x) => x.remoteTaskId === "vc_race_2");
    expect([retriedVc?.voiceChanger?.sourceFile, existsSync(sourcePath)]).toEqual([
      firstVc.voiceChanger.sourceFile,
      true,
    ]);
  });
});
