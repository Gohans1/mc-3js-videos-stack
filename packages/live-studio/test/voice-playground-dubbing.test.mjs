import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openSharedArchive } from "../src/voice-playground-archive.mjs";
import { downloadDubbingFile } from "../src/voice-playground-dubbing-download.mjs";
import { createPlaygroundDubbing } from "../src/voice-playground-dubbing.mjs";
import { wrapPcm16ToWav } from "../src/voice-playground-genvoice.mjs";
import { openVoicePlayground } from "../src/voice-playground.mjs";

test("Studio startup keeps watching an accepted Dubbing through a temporary provider outage", async () => {
  const root = mkdtempSync(join(tmpdir(), "dub-watch-restart-"));
  const reading = Promise.withResolvers();
  const audio = wrapPcm16ToWav(Buffer.alloc(8000), 16000);
  let phase = "processing",
    paid = 0,
    failNext = false;
  const startupStatuses = [];
  const options = {
    dir: root,
    env: { GENVOICE_API_KEY: "fixture" },
    pollIntervalMs: 5,
    configFile: join(root, "no-config"),
    secretsFile: join(root, "no-secrets"),
    lookup: async () => [{ address: "8.8.8.8", family: 4 }],
    fetchImpl: async (url) => {
      const path = new URL(url).pathname;
      if (path.endsWith("/init"))
        return Response.json({ upload_id: "one", chunk_size: 1024 * 1024 });
      if (path.endsWith("/chunk")) return Response.json({ received: true });
      if (path.endsWith("/complete")) {
        paid++;
        return Response.json({ task_id: "cloud" });
      }
      if (path.endsWith(".mp3")) return new Response(audio);
      reading.resolve();
      if (failNext) {
        failNext = false;
        startupStatuses.push(503);
        return Response.json({ detail: "Temporary outage" }, { status: 503 });
      }
      if (phase === "completed") startupStatuses.push(200);
      return Response.json({
        id: "cloud",
        status: phase,
        result: { audio_url: "https://cdn.invalid/result.mp3" },
      });
    },
  };
  let studio = openVoicePlayground(options);
  try {
    const source = await studio.stageDubbingFile(new File([audio], "recording.wav"));
    const job = studio.prepareDubbing({
      sourceId: source.id,
      provider: "minimax",
      sourceLanguage: "en",
      targetLanguage: "vi",
      voiceId: "narrator",
    });
    studio.submitDubbing(job.id);
    await reading.promise;
    expect(studio.getDubbing(job.id).phase).toBe("processing");
    studio.close();
    await studio.waitForDubbing();
    phase = "completed";
    failNext = true;
    studio = openVoicePlayground(options);
    studio.resumeDubbingObservations();
    await studio.waitForDubbing();
    const restored = studio.getDubbing(job.id);
    expect(restored).toMatchObject({ phase: "completed", taskId: "cloud" });
    expect(studio.getItem(restored.itemId)).toMatchObject({ bytes: audio.length });
    expect(paid).toBe(1);
    expect(startupStatuses).toEqual([503, 200]);
  } finally {
    studio.close();
    await studio.waitForDubbing();
    rmSync(root, { recursive: true, force: true });
  }
});

test.each(["project", "global"])(
  "%s cloud import restores a removed recording and preserves it if a newer result appears",
  async (scope) => {
    const root = mkdtempSync(join(tmpdir(), "dub-deleted-recording-"));
    const audio = wrapPcm16ToWav(Buffer.alloc(8000), 16000);
    const replacementAudio = wrapPcm16ToWav(Buffer.alloc(8000, 1), 16000);
    let bytes = audio;
    const task = {
      id: "cloud",
      status: "completed",
      source_lang: "en",
      target_lang: "vi",
      provider: "minimax",
      voice_id: "narrator",
      credits_deducted: scope === "project" ? 20 : 10,
      updated_at: "2026-11-01T10:00:00Z",
      result: { audio_url: "https://cdn.invalid/result.mp3" },
    };
    let downloads = 0;
    const studio = openVoicePlayground({
      dir: root,
      scope,
      env: { GENVOICE_API_KEY: "fixture" },
      configFile: join(root, "no-config"),
      secretsFile: join(root, "no-secrets"),
      lookup: async () => [{ address: "8.8.8.8", family: 4 }],
      fetchImpl: async (url, options) => {
        expect(options?.method ?? "GET").toBe("GET");
        if (url === task.result.audio_url) {
          downloads++;
          return new Response(bytes);
        }
        return Response.json(new URL(url).searchParams.has("page") ? { tasks: [task] } : task);
      },
    });
    try {
      const original = await studio.importDubbing(task.id);
      expect((await studio.listCloudDubbing()).tasks[0].recordingJobId).toBe(original.id);
      if (scope === "global")
        expect(
          (await studio.forScope("project").listCloudDubbing()).tasks[0].recordingJobId,
        ).toBeUndefined();
      expect(await studio.deleteItem(original.itemId)).toBe(true);
      expect(studio.listDubbing()[0]).toMatchObject({ phase: "archive_removed" });
      expect((await studio.listCloudDubbing()).tasks[0].recordingJobId).toBeUndefined();
      expect((await studio.refreshDubbing(original.id)).itemId).toBeUndefined();
      expect(downloads).toBe(1);
      const restored = await studio.importDubbing(task.id);
      expect(restored.itemId).toBe(original.itemId);
      expect(studio.getItem(restored.itemId)).toMatchObject({
        kind: "dubbing",
        bytes: audio.length,
      });
      expect(restored.phase).toBe("completed");
      expect(downloads).toBe(2);
      bytes = replacementAudio;
      if (scope === "project") task.updated_at = "2026-11-01T10:00:01Z";
      else {
        task.credits_deducted = 20;
        task.result.audio_url = "https://cdn.invalid/updated.mp3";
      }
      expect((await studio.listCloudDubbing()).tasks[0].recordingJobId).toBeUndefined();
      const updated = await studio.importDubbing(task.id);
      expect(updated).toMatchObject({ phase: "completed", creditsDeducted: 20 });
      expect(updated.itemId).not.toBe(restored.itemId);
      expect(studio.getItem(restored.itemId)).toMatchObject({
        kind: "dubbing",
        bytes: audio.length,
      });
      expect(readFileSync(studio.audioFile(studio.getItem(restored.itemId).audioFile))).toEqual(
        audio,
      );
      expect(readFileSync(studio.audioFile(studio.getItem(updated.itemId).audioFile))).toEqual(
        replacementAudio,
      );
      expect(downloads).toBe(3);
    } finally {
      studio.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test.each(["recording", "global source"])(
  "canceling one caller preserves a second caller's staging of the same %s",
  async (kind) => {
    const root = mkdtempSync(join(tmpdir(), "dub-source-callers-"));
    const studio = openVoicePlayground({ dir: root, env: {} });
    const audio = wrapPcm16ToWav(Buffer.alloc(8000), 16000);
    try {
      let stage;
      if (kind === "recording") {
        const item = await studio.acceptCopy({ kind: "tts", title: "Test" }, [
          ["audioFile", "audio", audio, "recording.wav"],
        ]);
        stage = (signal) => studio.stageDubbingRecording(item.id, { signal });
      } else {
        const global = studio.forScope("global");
        const source = await global.stageDubbingFile(new File([audio], "recording.wav"));
        stage = (signal) => studio.stageDubbingSourceCopy(source.id, "global", { signal });
      }
      const caller = new AbortController();
      const outcomes = Promise.allSettled([stage(caller.signal), stage()]);
      caller.abort(Error("First caller canceled"));
      const [first, second] = await outcomes;
      expect(first).toMatchObject({
        status: "rejected",
        reason: { message: "First caller canceled" },
      });
      expect(second).toMatchObject({ status: "fulfilled", value: { phase: "prepared" } });
      expect(readFileSync(studio.dubbingSourcePath(second.value.id))).toEqual(audio);
    } finally {
      studio.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test.each([
  "observer abort",
  "restart before job commit",
  "restart with cloud deletion",
  "confirmed zero charge",
  "legacy zero charge",
])("a published Dubbing keeps its bytes and fee after %s", async (interruption) => {
  const root = mkdtempSync(join(tmpdir(), "dub-published-"));
  const abort = new AbortController();
  const calls = [];
  const initialFee = interruption.endsWith("zero charge") ? 0 : 10;
  let take = 1;
  const settings = {
    dir: root,
    env: { GENVOICE_API_KEY: "fixture-only" },
    configFile: join(root, "no-config.json"),
    secretsFile: join(root, "no-secrets.env"),
    lookup: async () => [{ address: "8.8.8.8", family: 4 }],
    fetchImpl: async (url) => {
      const path = new URL(url).pathname;
      calls.push(path);
      if (path.endsWith("/aidubbing/history/cloud")) {
        return Response.json({
          id: "cloud",
          status: "completed",
          source_lang: "en",
          target_lang: "vi",
          provider: "minimax",
          voice_id: "narrator",
          credits_deducted: take === 1 ? initialFee : 20,
          updated_at: `2026-12-01T00:0${take}:00Z`,
          result: {
            audio_url: `https://cdn.invalid/take-${take}.mp3`,
            srt_url: `https://cdn.invalid/take-${take}.srt`,
          },
        });
      }
      if (path.endsWith(".mp3"))
        return new Response(wrapPcm16ToWav(Buffer.alloc(8000 * take, take), 16000));
      if (path.endsWith(".srt"))
        return new Response(`1\n00:00:00,000 --> 00:00:00,200\nTake ${take}`);
      throw Error(`Unexpected provider request ${path}`);
    },
  };
  const studio = openVoicePlayground({
    ...settings,
    onEvent(event) {
      if (event.type === "item" && interruption === "observer abort") abort.abort();
    },
  });
  let reopened;
  try {
    const first = await studio.importDubbing("cloud", { signal: abort.signal });
    const original = studio.getItem(first.itemId);
    const audio = readFileSync(studio.audioFile(original.audioFile));
    const subtitle = readFileSync(join(root, "srt", original.srtFile), "utf8");
    studio.close();
    if (interruption === "legacy zero charge") {
      const index = join(root, "items.json");
      const saved = JSON.parse(readFileSync(index, "utf8"));
      delete saved.items[0].creditsReported;
      delete saved.items[0].creditsSource;
      writeFileSync(index, JSON.stringify(saved));
    }
    if (interruption.startsWith("restart")) {
      const store = openSharedArchive(root);
      try {
        store.mutate("dubbing-jobs", ([job]) => {
          job.phase = "downloading";
          delete job.itemId;
        });
      } finally {
        store.close();
      }
      if (interruption === "restart with cloud deletion") {
        const shared = openSharedArchive(join(root, "global"));
        try {
          shared.mutate("dubbing-deletions", (rows) =>
            rows.push({ taskId: "cloud", deletedAt: new Date().toISOString() }),
          );
        } finally {
          shared.close();
        }
      }
    }
    const previousCalls = calls.slice();
    take = 2;
    reopened = openVoicePlayground(settings);
    expect(reopened.listDubbing().find((job) => job.id === first.id)).toMatchObject({
      phase: "completed",
      itemId: first.itemId,
      creditsDeducted: initialFee,
    });
    expect(await reopened.refreshDubbing(first.id)).toMatchObject({
      phase: "completed",
      itemId: first.itemId,
      creditsDeducted: initialFee,
    });
    expect(reopened.getItem(first.itemId)).toMatchObject({
      text: "Take 1",
      creditsDeducted: initialFee,
      ...(interruption !== "legacy zero charge" && { creditsReported: true }),
    });
    expect(readFileSync(reopened.audioFile(original.audioFile))).toEqual(audio);
    expect(readFileSync(join(root, "srt", original.srtFile), "utf8")).toBe(subtitle);
    expect(calls).toEqual(previousCalls);
  } finally {
    studio.close();
    reopened?.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("Dubbing source staging, honest quote, background completion and private-project history integrate through persistent real storage", async () => {
  const root = mkdtempSync(join(tmpdir(), "dubbing-controller-")),
    global = openSharedArchive(join(root, "global"));
  const stores = [],
    controllers = [];
  let paid = 0;
  const mp3 = join(root, "result.mp3");
  execFileSync(
    "ffmpeg",
    ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=16000", "-t", "0.4", mp3],
    { windowsHide: true, timeout: 30000 },
  );
  const remote = {
    id: "cloud_one",
    status: "completed",
    source_lang: "en",
    target_lang: "vi",
    provider: "elevenlabs",
    voice_id: "actor",
    credits_deducted: 20,
    result: { audio_url: "https://cdn.invalid/result.mp3", srt_url: "https://cdn.invalid/vi.srt" },
  };
  const request = async (path) => {
    if (path.endsWith("/init"))
      return { data: { upload_id: "upload_one", chunk_size: 1024 * 1024 } };
    if (path.endsWith("/chunk")) return { data: { received: true } };
    if (path.endsWith("/complete")) {
      paid++;
      return { data: { task_id: "cloud_one" } };
    }
    return { data: path.includes("?") ? { tasks: [remote], has_more: false } : remote };
  };
  const make = (projectKey, scope = "project") => {
    const dir = join(root, scope === "global" ? "global" : projectKey),
      store = scope === "global" ? global : openSharedArchive(dir);
    if (store !== global) stores.push(store);
    const controller = createPlaygroundDubbing({
      scope,
      projectKey,
      storageDir: dir,
      metadata: () => store,
      shared: () => global,
      request,
      apiBase: () => "https://api.genvoice.pro/v1",
      download: (options) =>
        downloadDubbingFile({
          ...options,
          checkUrl: async () => {},
          fetchImpl: async (url) =>
            new Response(
              url.endsWith(".srt")
                ? "1\n00:00:00,000 --> 00:00:00,400\nXin chào.\n"
                : Bun.file(mp3),
            ),
        }),
      saveItem: async (item) => {
        store.mutate("items", (rows) => {
          if (!rows.some((row) => row.id === item.id)) rows.push(item);
        });
        return store.list("items").find((row) => row.id === item.id);
      },
      pollMs: 1,
      maxWatchMs: 5000,
    });
    controllers.push(controller);
    return controller;
  };
  try {
    const a = make("a"),
      source = await a.stageDubbingFile(
        new File([wrapPcm16ToWav(Buffer.alloc(16000 * 2 * 0.4), 16000)], "scene.wav", {
          lastModified: 123,
        }),
      );
    const prepared = a.prepareDubbing({
      sourceId: source.id,
      provider: "elevenlabs",
      sourceLanguage: "en",
      targetLanguage: "vi",
      voiceId: "actor",
    });
    expect(prepared.estimatedCredits).toBe(20);
    expect(paid).toBe(0);
    expect(a.submitDubbing(prepared.id).phase).toBe("uploading");
    await a.waitForDubbing();
    expect(a.getDubbing(prepared.id)).toMatchObject({ phase: "completed", creditsDeducted: 20 });
    expect(paid).toBe(1);
    const b = make("b");
    expect((await b.listCloudDubbing()).tasks).toEqual([]);
    await expect(b.importDubbing("cloud_one")).rejects.toThrow("another project");
    expect((await a.listCloudDubbing()).tasks[0].id).toBe("cloud_one");
    expect(readFileSync(a.dubbingSourcePath(source.id))).toEqual(
      Buffer.from(
        await new File(
          [wrapPcm16ToWav(Buffer.alloc(16000 * 2 * 0.4), 16000)],
          "scene.wav",
        ).arrayBuffer(),
      ),
    );
  } finally {
    for (const c of controllers) c.closeDubbing();
    for (const store of stores) store.close();
    global.close();
    rmSync(root, { recursive: true, force: true });
  }
});
