import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openSharedArchive } from "../src/voice-playground-archive.mjs";
import { wrapPcm16ToWav } from "../src/voice-playground-genvoice.mjs";
import { playgroundExtensions } from "../src/voice-playground-routes.mjs";
import { openVoicePlayground } from "../src/voice-playground.mjs";

test.each([
  "invalid captions",
  "invalid original",
  "unavailable original",
  "unavailable captions",
  "mislabeled WAV",
])(
  "Cloud import preserves valid Dubbing media and reports unusable companions (%s)",
  async (scenario) => {
    const dir = mkdtempSync(join(tmpdir(), "dubbing-archive-companion-"));
    const audio = wrapPcm16ToWav(Buffer.alloc(8000), 16000);
    const resultUrl = "https://cdn.invalid/result.mp3";
    const sourceUrl = "https://cdn.invalid/source.mp3";
    const subtitleUrl = "https://cdn.invalid/vi.srt";
    const captions = "1\n00:00:00,000 --> 00:00:00,500\n42\n";
    let corrected = false,
      resultReads = 0;
    const task = {
      id: "cloud",
      status: "completed",
      provider: "minimax",
      voice_id: "narrator",
      source_lang: "en",
      target_lang: "vi",
      ...(["invalid original", "unavailable original", "mislabeled WAV"].includes(scenario)
        ? { source_audio_url: sourceUrl }
        : {}),
      result: {
        audio_url: resultUrl,
        ...(scenario !== "unavailable original" && { srt_url: subtitleUrl }),
      },
    };
    const pg = openVoicePlayground({
      dir,
      env: { GENVOICE_API_KEY: "fixture" },
      configFile: join(dir, "no-config"),
      secretsFile: join(dir, "no-secrets"),
      lookup: async () => [{ address: "8.8.8.8", family: 4 }],
      fetchImpl: async (url, options) => {
        expect(options?.method ?? "GET").toBe("GET");
        if (url === resultUrl) {
          resultReads++;
          return new Response(audio, { headers: { "content-type": "audio/mpeg" } });
        }
        if (url === sourceUrl) {
          if (scenario === "unavailable original") return new Response(null, { status: 403 });
          if (scenario === "invalid original" && !corrected)
            return new Response("<html>Temporarily unavailable</html>");
          return new Response(audio);
        }
        if (url === subtitleUrl) {
          if (scenario === "unavailable captions") return new Response(null, { status: 410 });
          if (scenario === "invalid captions" && !corrected)
            return new Response("<html>Temporarily unavailable</html>", {
              headers: { "content-type": "text/html" },
            });
          return new Response(captions);
        }
        return Response.json(task);
      },
    });
    const api = playgroundExtensions(pg);
    const importTask = () =>
      api.request("/dubbing/import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: '{"taskId":"cloud"}',
      });
    try {
      if (scenario === "invalid captions" || scenario === "invalid original") {
        expect((await importTask()).status).toBe(400);
        expect(pg.listDubbing()[0].phase).toBe("download_interrupted");
        expect(pg.listItems()).toEqual([]);
        corrected = true;
      }
      const response = await importTask();
      expect(response.status).toBe(201);
      const { job } = await response.json();
      expect(job.phase).toBe("completed");
      const item = pg.getItem(job.itemId);
      expect(item.mimeType).toBe("audio/wav");
      expect(item.audioFile).toEndWith(".wav");
      const unavailable =
        scenario === "unavailable original"
          ? ["original"]
          : scenario === "unavailable captions"
            ? ["subtitles"]
            : [];
      expect(job.unavailableAssets ?? []).toEqual(unavailable);
      if (scenario === "mislabeled WAV" || scenario === "invalid original") {
        expect(item.dubbing.sourceFile).toEndWith(".wav");
        const source = await api.request(`/items/${item.id}/dubbing/source?download=1`);
        expect(source.headers.get("content-type")).toMatch(/^audio\/(?:x-)?wav\b/);
        expect(Buffer.from(await source.arrayBuffer())).toEqual(audio);
      }
      const result = await api.request(`/items/${item.id}/dubbing/result?download=1`);
      expect(result.headers.get("content-type")).toMatch(/^audio\/(?:x-)?wav\b/);
      expect(Buffer.from(await result.arrayBuffer())).toEqual(audio);
      if (scenario === "unavailable original") expect(item.dubbing.sourceFile).toBeUndefined();
      if (scenario === "unavailable captions") expect(item.srtFile).toBeUndefined();
      if (scenario === "mislabeled WAV" || scenario === "invalid captions") {
        expect(item.srtText).toBe(captions);
        expect(item.text).toBe("42");
      }
      expect(resultReads).toBe(1);
    } finally {
      pg.close();
      await pg.waitForDubbing();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

test.each(["ogg original", "extensionless MP4 result"])(
  "Cloud import keeps the observed media type through archive and reuse (%s)",
  async (scenario) => {
    const dir = mkdtempSync(join(tmpdir(), "dubbing-observed-format-"));
    const video = scenario === "extensionless MP4 result";
    const encoded = join(dir, video ? "fixture.mp4" : "fixture.ogg");
    const providerResult = "https://cdn.invalid/result?token=fixture";
    const providerOriginal = "https://cdn.invalid/source.mp3";
    const audio = wrapPcm16ToWav(Buffer.alloc(8000), 16000);
    const args = ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=440"];
    if (video)
      args.push("-f", "lavfi", "-i", "color=c=blue:s=160x90:r=5", "-c:v", "libx264", "-c:a", "aac");
    let fixture;
    const pg = openVoicePlayground({
      dir,
      env: { GENVOICE_API_KEY: "fixture" },
      configFile: join(dir, "no-config"),
      secretsFile: join(dir, "no-secrets"),
      lookup: async () => [{ address: "8.8.8.8", family: 4 }],
      fetchImpl: async (url, options) => {
        expect(options?.method ?? "GET").toBe("GET");
        if (url === providerResult) return new Response(video ? fixture : audio);
        if (url === providerOriginal) return new Response(fixture);
        return Response.json({
          id: "cloud",
          status: "completed",
          provider: "minimax",
          voice_id: "narrator",
          source_lang: "en",
          target_lang: "vi",
          ...(!video && {
            source_audio_url: providerOriginal,
            metadata: { source_file_name: "source.ogg" },
          }),
          result: { audio_url: providerResult },
        });
      },
    });
    const api = playgroundExtensions(pg);
    try {
      execFileSync("ffmpeg", [...args, "-t", "0.5", encoded], {
        windowsHide: true,
        timeout: 30000,
      });
      fixture = readFileSync(encoded);
      const imported = await api.request("/dubbing/import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: '{"taskId":"cloud"}',
      });
      expect(imported.status).toBe(201);
      const { job } = await imported.json();
      expect(job.phase).toBe("completed");
      const item = pg.getItem(job.itemId);
      const asset = video ? "result" : "source";
      const read = await api.request(`/items/${item.id}/dubbing/${asset}?download=1`);
      expect(read.status).toBe(200);
      expect(Buffer.from(await read.arrayBuffer())).toEqual(fixture);
      if (video) {
        expect(item.dubbing.resultFile).toEndWith(".mp4");
        expect(item.audioFile).toEndWith(".mp3");
        expect(read.headers.get("content-type")).toMatch(/^video\/mp4\b/);
      } else {
        expect(item.dubbing.sourceFile).toEndWith(".ogg");
        expect(read.headers.get("content-type")).toMatch(/^(audio|application)\/ogg\b/);
        const copy = () =>
          api.request("/dubbing/sources", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ itemId: item.id, asset: "source" }),
          });
        const staged = await copy();
        expect(staged.status).toBe(201);
        const { source } = await staged.json();
        expect(source).toMatchObject({ phase: "prepared", hasVideo: false });
        expect(source.filename).toBe("source.wav");
        expect((await (await copy()).json()).source.id).toBe(source.id);
        const copied = await api.request(`/items/${item.id}/copies`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: '{"scope":"global"}',
        });
        expect(copied.status).toBe(201);
        const { item: global } = await copied.json();
        const globalSource = await api.request(`/items/${global.id}/dubbing/source?scope=global`);
        expect(globalSource.status).toBe(200);
        expect(Buffer.from(await globalSource.arrayBuffer())).toEqual(fixture);
      }
    } finally {
      pg.close();
      await pg.waitForDubbing();
      rmSync(dir, { recursive: true, force: true });
    }
  },
  30000,
);

test.each(["caller", "workspace"])(
  "Cloud history cancels its provider read after %s cancellation",
  async (owner) => {
    const dir = mkdtempSync(join(tmpdir(), "dubbing-cloud-cancel-"));
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    const pg = openVoicePlayground({
      dir,
      env: { GENVOICE_API_KEY: "fixture" },
      configFile: join(dir, "no-config"),
      secretsFile: join(dir, "no-secrets"),
      lookup: async () => [{ address: "8.8.8.8", family: 4 }],
      fetchImpl: async (_, { signal }) => {
        entered.resolve(signal);
        await release.promise;
        signal?.throwIfAborted();
        return Response.json({ tasks: [], has_more: false });
      },
    });
    const api = playgroundExtensions(pg);
    const caller = new AbortController();
    const response = api.request(
      new Request("http://fixture/dubbing/cloud?page=0", { signal: caller.signal }),
    );
    try {
      const signal = await Promise.race([
        entered.promise,
        response.then(() => {
          throw Error("Provider history was not requested");
        }),
      ]);
      if (owner === "caller") caller.abort();
      else pg.close();
      expect(signal?.aborted).toBe(true);
    } finally {
      release.resolve();
      await response;
      pg.close();
      await pg.waitForDubbing();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

test("importing a processing Cloud task watches and saves it without another command", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dubbing-import-observe-"));
  const audio = wrapPcm16ToWav(Buffer.alloc(8000), 16000);
  let reads = 0,
    downloads = 0;
  const pg = openVoicePlayground({
    dir,
    pollIntervalMs: 1,
    env: { GENVOICE_API_KEY: "fixture" },
    configFile: join(dir, "no-config"),
    secretsFile: join(dir, "no-secrets"),
    lookup: async () => [{ address: "8.8.8.8", family: 4 }],
    fetchImpl: async (url, options) => {
      expect(options?.method ?? "GET").toBe("GET");
      if (url.endsWith(".mp3")) {
        downloads++;
        return new Response(audio);
      }
      return Response.json({
        id: "cloud",
        status: ++reads === 1 ? "processing" : "completed",
        provider: "minimax",
        voice_id: "narrator",
        source_lang: "en",
        target_lang: "vi",
        result: { audio_url: "https://cdn.invalid/result.mp3" },
      });
    },
  });
  const api = playgroundExtensions(pg);
  try {
    const response = await api.request("/dubbing/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"taskId":"cloud"}',
    });
    expect(response.status).toBe(201);
    const { job } = await response.json();
    expect(job.phase).toBe("processing");
    await pg.waitForDubbing();
    const saved = pg.getDubbing(job.id);
    expect(saved.phase).toBe("completed");
    expect(pg.getItem(saved.itemId)).toMatchObject({ bytes: audio.length });
    expect(reads).toBe(2);
    expect(downloads).toBe(1);
  } finally {
    pg.close();
    await pg.waitForDubbing();
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each(["accepted", "rejected"])(
  "a Cloud delete fences observation until its outcome is known (%s)",
  async (outcome) => {
    const dir = mkdtempSync(join(tmpdir(), "dubbing-delete-observe-"));
    const history = Promise.withResolvers(),
      historyStarted = Promise.withResolvers();
    const deletion = Promise.withResolvers(),
      deletionStarted = Promise.withResolvers();
    let historyReads = 0,
      downloads = 0;
    const pg = openVoicePlayground({
      dir,
      pollIntervalMs: 1,
      env: { GENVOICE_API_KEY: "fixture" },
      configFile: join(dir, "no-config"),
      secretsFile: join(dir, "no-secrets"),
      lookup: async () => [{ address: "8.8.8.8", family: 4 }],
      fetchImpl: async (url, options = {}) => {
        if (options.method === "DELETE") {
          deletionStarted.resolve();
          await deletion.promise;
          return outcome === "accepted"
            ? Response.json({ deleted: true })
            : Response.json({ detail: "Deletion forbidden" }, { status: 403 });
        }
        if (url.endsWith(".mp3")) {
          downloads++;
          return new Response(wrapPcm16ToWav(Buffer.alloc(8000), 16000));
        }
        if (++historyReads > 1) {
          historyStarted.resolve();
          await history.promise;
        }
        return Response.json({
          id: "cloud",
          status: historyReads === 1 ? "processing" : "completed",
          provider: "minimax",
          voice_id: "narrator",
          source_lang: "en",
          target_lang: "vi",
          result: { audio_url: "https://cdn.invalid/result.mp3" },
        });
      },
    });
    const api = playgroundExtensions(pg);
    let refresh, remove;
    try {
      const imported = await pg.importDubbing("cloud");
      const observing = pg.waitForDubbing();
      const path = `/dubbing/${imported.id}`;
      await historyStarted.promise;
      refresh = api.request(`${path}/refresh`, { method: "POST" });
      remove = api.request(`${path}/cloud`, { method: "DELETE" });
      await deletionStarted.promise;
      expect((await api.request(`${path}/refresh`, { method: "POST" })).status).toBe(409);
      expect(historyReads).toBe(2);
      if (outcome === "accepted") {
        deletion.resolve();
        expect((await (await remove).json()).job.phase).toBe("unavailable");
      }
      history.resolve();
      expect((await refresh).status).toBe(409);
      expect(downloads).toBe(0);
      expect(pg.listItems()).toEqual([]);
      if (outcome === "rejected") {
        deletion.resolve();
        expect((await remove).status).toBe(403);
      }
      await observing;
      if (outcome === "accepted") {
        expect(pg.listItems()).toEqual([]);
      } else {
        expect(pg.getDubbing(imported.id)).toMatchObject({ phase: "completed" });
        expect(pg.listItems()).toHaveLength(1);
        expect(downloads).toBe(1);
      }
    } finally {
      deletion.resolve();
      history.resolve();
      await Promise.allSettled([refresh, remove]);
      pg.close();
      await pg.waitForDubbing();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

test("legacy Dubbing link candidates cannot archive or change a Cloud task without verification", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dubbing-legacy-candidate-"));
  const db = openSharedArchive(dir);
  db.mutate("dubbing-jobs", (rows) =>
    rows.push({
      id: "legacy",
      phase: "uncertain",
      taskId: "cloud",
      upload: { phase: "uncertain" },
      linkedAt: "2026-11-01T12:00:00Z",
      sourceName: "intended.wav",
      settings: {
        provider: "minimax",
        sourceLanguage: "en",
        targetLanguage: "vi",
        voiceId: "intended",
      },
    }),
  );
  db.close();
  const methods = [];
  const audio = wrapPcm16ToWav(Buffer.alloc(8000), 16000);
  const pg = openVoicePlayground({
    dir,
    env: { GENVOICE_API_KEY: "fixture" },
    configFile: join(dir, "no-config"),
    secretsFile: join(dir, "no-secrets"),
    lookup: async () => [{ address: "8.8.8.8", family: 4 }],
    fetchImpl: async (url, options = {}) => {
      methods.push(options.method ?? "GET");
      if (url.endsWith(".mp3")) return new Response(audio);
      return Response.json({
        id: "cloud",
        status: "completed",
        provider: "minimax",
        voice_id: "different",
        source_lang: "en",
        target_lang: "vi",
        result: { audio_url: "https://cdn.invalid/result.mp3" },
      });
    },
  });
  const api = playgroundExtensions(pg);
  try {
    expect((await api.request("/dubbing/legacy/cloud", { method: "DELETE" })).status).toBe(409);
    expect((await api.request("/dubbing/legacy/retry", { method: "POST" })).status).toBe(409);
    expect(methods).toEqual([]);
    expect((await api.request("/dubbing/legacy/refresh", { method: "POST" })).status).toBe(409);
    expect(pg.getDubbing("legacy").itemId).toBeUndefined();
    const imported = await api.request("/dubbing/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"taskId":"cloud"}',
    });
    expect(imported.status).toBe(201);
    const { job } = await imported.json();
    expect(job.id).not.toBe("legacy");
    expect(job).toMatchObject({ phase: "completed", settings: { voiceId: "different" } });
    expect(pg.getDubbing("legacy").phase).toBe("uncertain");
    expect(methods).toEqual(["GET", "GET", "GET"]);
  } finally {
    pg.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("closing Studio cancels a pending Cloud Dubbing transfer", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dubbing-close-import-"));
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const pg = openVoicePlayground({
    dir,
    env: { GENVOICE_API_KEY: "fixture" },
    configFile: join(dir, "no-config"),
    secretsFile: join(dir, "no-secrets"),
    lookup: async () => [{ address: "8.8.8.8", family: 4 }],
    fetchImpl: async (url, { signal }) => {
      if (url === "https://cdn.invalid/result.mp3") {
        entered.resolve(signal);
        await release.promise;
        signal.throwIfAborted();
        return new Response(wrapPcm16ToWav(Buffer.alloc(8000), 16000));
      }
      return Response.json({
        id: "cloud",
        status: "completed",
        provider: "minimax",
        voice_id: "narrator",
        source_lang: "en",
        target_lang: "vi",
        result: { audio_url: "https://cdn.invalid/result.mp3" },
      });
    },
  });
  const api = playgroundExtensions(pg);
  const opened = api.request("/dubbing/import", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: '{"taskId":"cloud"}',
  });
  try {
    const signal = await Promise.race([
      entered.promise,
      opened.then(() => {
        throw Error("Import finished without opening the result transfer");
      }),
    ]);
    const active = pg.listDubbing()[0];
    expect((await api.request(`/dubbing/${active.id}/cloud`, { method: "DELETE" })).status).toBe(
      409,
    );
    pg.close();
    expect(signal.aborted).toBe(true);
  } finally {
    release.resolve();
    await opened;
    pg.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("recovery links refuse another paid source and track the verified task until it archives", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dubbing-link-identity-"));
  const audio = wrapPcm16ToWav(Buffer.alloc(8000), 16000);
  const finish = Promise.withResolvers();
  let submissions = 0,
    secondReads = 0,
    sourceName = "different.wav";
  const settings = {
    provider: "minimax",
    sourceLanguage: "en",
    targetLanguage: "vi",
    voiceId: "narrator",
  };
  const task = (id, status, filename) => ({
    id,
    status,
    provider: settings.provider,
    source_lang: settings.sourceLanguage,
    target_lang: settings.targetLanguage,
    voice_id: settings.voiceId,
    metadata: { source_file_name: filename },
    ...(status === "completed" && { result: { audio_url: `https://cdn.invalid/${id}.mp3` } }),
  });
  const pg = openVoicePlayground({
    dir,
    env: { GENVOICE_API_KEY: "fixture" },
    configFile: join(dir, "no-config"),
    secretsFile: join(dir, "no-secrets"),
    pollIntervalMs: 1,
    lookup: async () => [{ address: "8.8.8.8", family: 4 }],
    fetchImpl: async (url) => {
      const path = new URL(url).pathname;
      if (path.endsWith("/init"))
        return Response.json({ upload_id: "upload", chunk_size: 1024 * 1024 });
      if (path.endsWith("/chunk")) return Response.json({ received: true });
      if (path.endsWith("/complete")) {
        if (++submissions === 1) return Response.json({ task_id: "first" });
        throw Error("Paid submission reply lost");
      }
      if (path.endsWith(".mp3")) return new Response(audio);
      if (path.endsWith("/first")) return Response.json(task("first", "completed", "scene.wav"));
      if (path.endsWith("/second")) {
        if (++secondReads <= 2) return Response.json(task("second", "processing", sourceName));
        await finish.promise;
        return Response.json(task("second", "completed", sourceName));
      }
      throw Error("Unexpected simulated provider request");
    },
  });
  const api = playgroundExtensions(pg);
  const link = (job, taskId) =>
    api.request(`/dubbing/${job.id}/link`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ taskId }),
    });
  try {
    const firstSource = await pg.stageDubbingFile(new File([audio], "scene.wav"));
    const first = pg.prepareDubbing({ ...settings, sourceId: firstSource.id });
    pg.submitDubbing(first.id);
    await pg.waitForDubbing();
    expect(pg.getDubbing(first.id).phase).toBe("completed");

    const differentAudio = wrapPcm16ToWav(Buffer.alloc(8000, 1), 16000);
    const secondSource = await pg.stageDubbingFile(new File([differentAudio], "scene.wav"));
    const second = pg.prepareDubbing({ ...settings, sourceId: secondSource.id });
    const wrongQuote = await link(second, "first");
    expect(wrongQuote.status).toBe(409);
    expect(pg.getDubbing(second.id)).toMatchObject({ phase: "prepared" });
    expect(pg.getDubbing(second.id).taskId).toBeUndefined();
    pg.submitDubbing(second.id);
    await pg.waitForDubbing();
    expect(pg.getDubbing(second.id).phase).toBe("uncertain");
    const wrongTask = await link(second, "first");
    expect(wrongTask.status).toBe(409);
    expect((await wrongTask.json()).error).toContain("another paid submission");
    const wrongFile = await link(second, "second");
    expect(wrongFile.status).toBe(409);
    expect((await wrongFile.json()).error).toContain("different source file");
    expect(pg.getDubbing(second.id).taskId).toBeUndefined();

    sourceName = "scene.wav";
    const accepted = await link(second, "second");
    expect(accepted.status).toBe(200);
    expect((await accepted.json()).job).toMatchObject({ phase: "processing", taskId: "second" });
    finish.resolve();
    await pg.waitForDubbing();
    expect(pg.getDubbing(second.id)).toMatchObject({ phase: "completed", taskId: "second" });
    expect(submissions).toBe(2);
  } finally {
    finish.resolve();
    pg.close();
    await pg.waitForDubbing();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Dubbing API stages a source, quotes before billing and archives a completed take with its original and subtitles", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dubbing-api-"));
  const output = join(dir, "result.mp3");
  execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=16000",
      "-t",
      "0.4",
      output,
    ],
    { windowsHide: true, timeout: 30000 },
  );
  const source = wrapPcm16ToWav(Buffer.alloc(16000 * 2 * 0.4), 16000);
  let paid = 0;
  const pg = openVoicePlayground({
    dir,
    env: { GENVOICE_API_KEY: "fixture-only" },
    configFile: join(dir, "no-config.json"),
    secretsFile: join(dir, "no-secrets.env"),
    lookup: async () => [{ address: "8.8.8.8", family: 4 }],
    pollIntervalMs: 1,
    fetchImpl: async (url, init = {}) => {
      const path = new URL(url).pathname;
      if (path.endsWith("/init"))
        return Response.json({ upload_id: "upload_one", chunk_size: 1024 * 1024 });
      if (path.endsWith("/chunk")) return Response.json({ received: true });
      if (path.endsWith("/complete")) {
        paid++;
        return Response.json({ task_id: "cloud_one" });
      }
      if (path.endsWith("/cloud_one"))
        return Response.json({
          id: "cloud_one",
          status: "completed",
          provider: "elevenlabs",
          source_lang: "en",
          target_lang: "vi",
          voice_id: "actor",
          credits_deducted: 20,
          result: {
            audio_url: "https://cdn.invalid/result.mp3",
            srt_url: "https://cdn.invalid/vi.srt",
          },
        });
      if (path.endsWith("/vi.srt"))
        return new Response("1\n00:00:00,000 --> 00:00:00,400\nXin chào.\n");
      if (path.endsWith("/result.mp3")) {
        expect(new Headers(init.headers).has("xi-api-key")).toBe(false);
        return new Response(Bun.file(output));
      }
      throw new Error(`Unexpected fixture request ${path}`);
    },
  });
  const app = playgroundExtensions(pg);
  const send = (path, input, method = "POST") =>
    app.request(path, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
  try {
    expect((await app.request("/dubbing/missing/submit", { method: "POST" })).status).toBe(404);
    expect(
      (
        await send("/dubbing", {
          sourceId: "missing",
          sourceLanguage: "auto",
          targetLanguage: "vi",
          voiceId: "actor",
        })
      ).status,
    ).toBe(400);
    const initial = await send("/dubbing/sources", { filename: "scene.wav", bytes: source.length });
    expect(initial.status).toBe(201);
    const { source: upload } = await initial.json();
    const chunk = await app.request(`/dubbing/sources/${upload.id}/chunks/0`, {
      method: "PUT",
      body: source,
    });
    expect(chunk.status).toBe(200);
    expect(
      (await app.request(`/dubbing/sources/${upload.id}/complete`, { method: "POST" })).status,
    ).toBe(200);
    const preparation = await send("/dubbing", {
      sourceId: upload.id,
      provider: "elevenlabs",
      sourceLanguage: "en",
      targetLanguage: "vi",
      voiceId: "actor",
    });
    expect(preparation.status).toBe(201);
    const { job } = await preparation.json();
    expect(job.estimatedCredits).toBe(20);
    expect(paid).toBe(0);
    expect((await app.request(`/dubbing/${job.id}/submit`, { method: "POST" })).status).toBe(202);
    await pg.waitForAllJobs();
    const { job: completed } = await (await app.request(`/dubbing/${job.id}`)).json();
    expect(completed.phase).toBe("completed");
    expect(completed.creditsDeducted).toBe(20);
    expect(pg.getItem(completed.itemId)).toMatchObject({
      kind: "dubbing",
      languageCode: "vi",
      text: "Xin chào.",
    });
    const original = await app.request(`/dubbing/sources/${upload.id}/file`);
    expect(original.status).toBe(200);
    expect(Buffer.from(await original.arrayBuffer())).toEqual(source);
    const slice = await app.request(`/dubbing/sources/${upload.id}/file`, {
      headers: { range: "bytes=0-3" },
    });
    expect(slice.status).toBe(206);
    expect(Buffer.from(await slice.arrayBuffer()).toString()).toBe("RIFF");
    expect(readFileSync(pg.audioFile(pg.getItem(completed.itemId).audioFile))).toEqual(
      readFileSync(output),
    );
    expect(paid).toBe(1);
    expect((await app.request(`/dubbing/${job.id}/submit`, { method: "POST" })).status).toBe(409);
    expect(paid).toBe(1);
  } finally {
    pg.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("audio editing creates an independent result and deleting it preserves the original Dubbing video", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dubbing-edit-video-")),
    movie = join(dir, "source.mp4");
  execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=blue:s=160x90:r=5",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=44100",
      "-t",
      "0.4",
      "-c:v",
      "libx264",
      "-c:a",
      "aac",
      movie,
    ],
    { windowsHide: true, timeout: 30000 },
  );
  const originalBytes = readFileSync(movie);
  const pg = openVoicePlayground({
    dir: join(dir, "archive"),
    globalDir: join(dir, "global"),
    env: { GENVOICE_API_KEY: "fixture-only" },
    configFile: join(dir, "no-config"),
    secretsFile: join(dir, "no-secrets"),
    lookup: async () => [{ address: "8.8.8.8", family: 4 }],
    fetchImpl: async (url, init = {}) => {
      if (init.method && init.method !== "GET") throw Error("Audio editing must not generate");
      return new URL(url).pathname.endsWith("/remote")
        ? Response.json({
            id: "remote",
            status: "completed",
            provider: "elevenlabs",
            voice_id: "actor",
            source_lang: "en",
            target_lang: "vi",
            metadata: { original_video_url: "https://cdn.invalid/source.mp4" },
            result: { audio_url: "https://cdn.invalid/result.mp4" },
          })
        : new Response(Bun.file(movie));
    },
  });
  try {
    const job = await pg.importDubbing("remote"),
      original = pg.getItem(job.itemId);
    const edit = await pg.startRegionEdit(original.id, {
      mode: "local",
      from: 0,
      to: 0.2,
      gainDb: -6,
    });
    const version = await pg.waitForJob(edit.job.id);
    expect(pg.dubbingAsset(version.id, "result")).toEndWith(".wav");
    expect(readFileSync(pg.dubbingAsset(original.id, "result"))).toEqual(originalBytes);
    await pg.deleteItem(version.id);
    expect(readFileSync(pg.dubbingAsset(original.id, "result"))).toEqual(originalBytes);
    const global = await pg.copyToScope(original.id, "global");
    expect(readFileSync(pg.forScope("global").dubbingAsset(global.id, "result"))).toEqual(
      originalBytes,
    );
  } finally {
    pg.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("covered MP3 is audio and an already-submitted attempt recovers from old video metadata without another charge", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dubbing-mp3-cover-")),
    archive = join(dir, "archive"),
    source = join(dir, "source.mp3"),
    result = join(dir, "result.mp3");
  execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=44100",
      "-f",
      "lavfi",
      "-i",
      "color=c=blue:s=160x90:r=1",
      "-map",
      "0:a",
      "-map",
      "1:v",
      "-c:a",
      "libmp3lame",
      "-c:v",
      "mjpeg",
      "-disposition:v",
      "attached_pic",
      "-t",
      "0.4",
      source,
    ],
    { windowsHide: true, timeout: 30000 },
  );
  execFileSync("ffmpeg", ["-v", "error", "-i", source, "-vn", "-c:a", "copy", result], {
    windowsHide: true,
    timeout: 30000,
  });
  let paid = 0;
  const pg = openVoicePlayground({
    dir: archive,
    globalDir: join(dir, "global"),
    env: { GENVOICE_API_KEY: "fixture-only" },
    configFile: join(dir, "no-config"),
    secretsFile: join(dir, "no-secrets"),
    lookup: async () => [{ address: "8.8.8.8", family: 4 }],
    fetchImpl: async (url, init = {}) => {
      if (init.method && init.method !== "GET") {
        paid++;
        throw Error("Recover the existing task, do not generate again");
      }
      return new URL(url).pathname.endsWith("/remote")
        ? Response.json({
            id: "remote",
            status: "completed",
            provider: "elevenlabs",
            voice_id: "actor",
            source_lang: "en",
            target_lang: "vi",
            credits_deducted: 20,
            result: { audio_url: "https://cdn.invalid/result.mp3" },
          })
        : new Response(Bun.file(result));
    },
  });
  try {
    const staged = await pg.stageDubbingFile(new File([Bun.file(source)], "source.mp3"));
    expect(staged.hasVideo).toBe(false);
    const store = openSharedArchive(archive);
    store.mutate("dubbing-sources", (rows) => {
      rows.find((row) => row.id === staged.id).hasVideo = true;
    });
    store.mutate("dubbing-jobs", (rows) =>
      rows.push({
        id: "legacy",
        taskId: "remote",
        phase: "download_interrupted",
        settings: {
          sourceId: staged.id,
          provider: "elevenlabs",
          voiceId: "actor",
          sourceLanguage: "en",
          targetLanguage: "vi",
          modelId: "eleven_v3",
        },
        createdAt: new Date().toISOString(),
        creditsDeducted: 20,
        downloads: {
          result: {
            url: "https://cdn.invalid/result.mp3",
            phase: "completed",
            bytes: Bun.file(result).size,
          },
        },
      }),
    );
    store.close();
    mkdirSync(join(archive, "video"), { recursive: true });
    writeFileSync(join(archive, "video", "pg_legacy.mp4"), readFileSync(result));
    const recovered = await pg.refreshDubbing("legacy");
    expect(recovered.phase).toBe("completed");
    expect(recovered.creditsDeducted).toBe(20);
    expect(pg.getDubbingSource(staged.id).hasVideo).toBe(false);
    expect(pg.dubbingAsset(recovered.itemId, "result")).toEndWith(".mp3");
    expect(readFileSync(pg.dubbingSourcePath(staged.id))).toEqual(readFileSync(source));
    expect(paid).toBe(0);
  } finally {
    pg.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
