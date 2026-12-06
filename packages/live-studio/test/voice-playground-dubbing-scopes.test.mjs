import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openSharedArchive } from "../src/voice-playground-archive.mjs";
import { downloadDubbingFile } from "../src/voice-playground-dubbing-download.mjs";
import { createPlaygroundDubbing } from "../src/voice-playground-dubbing.mjs";
import { wrapPcm16ToWav } from "../src/voice-playground-genvoice.mjs";
import { playgroundExtensions } from "../src/voice-playground-routes.mjs";
import { openVoicePlayground } from "../src/voice-playground.mjs";

test("a delay reading Dubbing history cannot authorize a retry against a replaced attempt", async () => {
  const root = mkdtempSync(join(tmpdir(), "dub-retry-generation-"));
  const store = openSharedArchive(root);
  const other = openSharedArchive(root);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const history = { data: { id: "cloud", status: "failed" } };
  let completions = 0,
    pending;
  store.mutate("dubbing-jobs", (rows) =>
    rows.push({ id: "original", taskId: "cloud", phase: "failed", settings: {} }),
  );
  const studio = createPlaygroundDubbing({
    scope: "global",
    storageDir: root,
    metadata: () => store,
    shared: () => store,
    request: async (_, options = {}) => {
      if (options.method === "POST") {
        completions++;
        throw Error("Mock paid response lost");
      }
      entered.resolve();
      return release.promise;
    },
  });
  try {
    pending = studio.retryDubbing("original");
    await entered.promise;
    other.mutate("dubbing-jobs", (rows) =>
      rows.push({
        id: "finished",
        taskId: "cloud",
        phase: "completed",
        retry: true,
        itemId: "saved",
      }),
    );
    other.mutate("dubbing-bindings", (rows) =>
      rows.push({
        jobId: "finished",
        taskId: "cloud",
        scope: "global",
        retry: true,
        retryPending: false,
      }),
    );
    release.resolve(history);
    expect(await pending.catch((error) => error)).toMatchObject({ status: 409 });
    expect(completions).toBe(0);
    expect(studio.getDubbing("finished").itemId).toBe("saved");
  } finally {
    release.resolve(history);
    await pending?.catch(() => {});
    studio.closeDubbing();
    store.close();
    other.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a cloud deletion recorded during preflight prevents the paid retry", async () => {
  const root = mkdtempSync(join(tmpdir(), "dub-deleted-retry-"));
  const store = openSharedArchive(root);
  store.mutate("dubbing-jobs", (jobs) =>
    jobs.push({
      id: "saved",
      taskId: "cloud",
      phase: "completed",
      itemId: "recording",
      settings: {},
    }),
  );
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const methods = [];
  const studio = createPlaygroundDubbing({
    scope: "global",
    storageDir: root,
    metadata: () => store,
    shared: () => store,
    request: async (_, { method = "GET" } = {}) => {
      methods.push(method);
      if (method === "GET") {
        entered.resolve();
        await release.promise;
        return { data: { id: "cloud", status: "completed" } };
      }
      return { data: { task_id: "cloud" } };
    },
  });
  let pending;
  try {
    pending = studio.retryDubbing("saved").catch((error) => error);
    await entered.promise;
    await studio.deleteCloudDubbing("saved");
    release.resolve();
    expect(await pending).toMatchObject({ status: 409 });
    expect(methods).toEqual(["GET", "DELETE"]);
    expect(store.list("dubbing-jobs").map(({ id }) => id)).toEqual(["saved"]);
  } finally {
    release.resolve();
    studio.closeDubbing();
    await pending;
    await studio.waitForDubbing();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test.each(["import", "link"])(
  "Project %s rechecks who owns the result after the history read",
  async (operation) => {
    const root = mkdtempSync(join(tmpdir(), "dub-project-owner-"));
    const shared = openSharedArchive(join(root, "global"));
    const project = (id) => join(root, id);
    const stores = ["first", "second"].map((id) => openSharedArchive(project(id)));
    const history = {
      id: "cloud",
      status: "completed",
      provider: "minimax",
      voice_id: "narrator",
      source_lang: "en",
      target_lang: "vi",
      result: { audio_url: "https://fixture.invalid/dub.mp3" },
    };
    const media = wrapPcm16ToWav(Buffer.alloc(8000), 16000);
    const entered = Promise.withResolvers(),
      release = Promise.withResolvers();
    let secondaryDownloads = 0;
    stores[1].mutate("dubbing-jobs", (jobs) =>
      jobs.push({ id: "saved", phase: "uncertain", settings: {} }),
    );
    const controllers = ["first", "second"].map((id, index) =>
      createPlaygroundDubbing({
        scope: "project",
        projectKey: project(id),
        storageDir: project(id),
        metadata: () => stores[index],
        shared: () => shared,
        request: async () => {
          if (index === 1) {
            entered.resolve();
            await release.promise;
          }
          return { data: history };
        },
        apiBase: () => "https://fixture.invalid",
        download: (options) =>
          downloadDubbingFile({
            ...options,
            checkUrl: async () => {},
            fetchImpl: async () => {
              if (index === 1) secondaryDownloads++;
              return new Response(media);
            },
          }),
        saveItem: (item) =>
          stores[index].mutate("items", (rows) => {
            rows.push(item);
            return item;
          }),
      }),
    );
    const [first, second] = controllers;
    let pending;
    try {
      pending = (
        operation === "link" ? second.linkDubbing("saved", "cloud") : second.importDubbing("cloud")
      ).catch((error) => error);
      await entered.promise;
      expect((await first.importDubbing("cloud")).phase).toBe("completed");
      release.resolve();
      expect(await pending).toMatchObject({ status: 403 });
      expect(secondaryDownloads).toBe(0);
      expect(stores[1].list("items")).toEqual([]);
      expect(stores[1].list("dubbing-jobs")[0].taskId).toBeUndefined();
    } finally {
      release.resolve();
      await pending;
      for (const controller of controllers) controller.closeDubbing();
      await Promise.all(controllers.map((controller) => controller.waitForDubbing()));
      for (const store of stores) store.close();
      shared.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test.each(["DELETE", "POST"])(
  "the first cloud claim excludes a competing operation while %s runs",
  async (firstMethod) => {
    const root = mkdtempSync(join(tmpdir(), "dub-cloud-claim-"));
    const firstStore = openSharedArchive(root),
      secondStore = openSharedArchive(root);
    firstStore.mutate("dubbing-jobs", (jobs) =>
      jobs.push({
        id: "saved",
        taskId: "cloud",
        phase: "completed",
        itemId: "recording",
        settings: {},
      }),
    );
    const entered = Promise.withResolvers(),
      release = Promise.withResolvers();
    const methods = [];
    const options = (store) => ({
      scope: "global",
      storageDir: root,
      metadata: () => store,
      shared: () => store,
      request: async (_, { method = "GET" } = {}) => {
        methods.push(method);
        if (method === firstMethod) {
          entered.resolve();
          await release.promise;
        }
        if (method === "POST")
          throw Object.assign(Error("Fixture payment declined"), { status: 402 });
        return { data: { id: "cloud", status: "completed" } };
      },
    });
    const first = createPlaygroundDubbing(options(firstStore)),
      second = createPlaygroundDubbing(options(secondStore));
    let running;
    try {
      running =
        firstMethod === "DELETE" ? first.deleteCloudDubbing("saved") : first.retryDubbing("saved");
      await entered.promise;
      const competing =
        firstMethod === "DELETE"
          ? second.retryDubbing("saved")
          : second.deleteCloudDubbing("saved");
      await expect(competing).rejects.toMatchObject({ status: 409 });
      release.resolve();
      await running;
      expect(methods).toEqual(firstMethod === "DELETE" ? ["DELETE"] : ["GET", "POST"]);
      expect(first.getDubbing("saved")).toMatchObject({ phase: "completed", itemId: "recording" });
    } finally {
      release.resolve();
      await running?.catch(() => {});
      first.closeDubbing();
      second.closeDubbing();
      await Promise.all([first.waitForDubbing(), second.waitForDubbing()]);
      firstStore.close();
      secondStore.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test.each([400, 403, 503])(
  "a DELETE failure changes task availability only when the outcome is unknown (%s)",
  async (status) => {
    const root = mkdtempSync(join(tmpdir(), "dub-delete-recovery-"));
    const store = openSharedArchive(root);
    store.mutate("dubbing-jobs", (jobs) =>
      jobs.push({
        id: "saved",
        taskId: "cloud",
        phase: "completed",
        itemId: "recording",
        settings: {},
      }),
    );
    const studio = createPlaygroundDubbing({
      scope: "global",
      storageDir: root,
      metadata: () => store,
      shared: () => store,
      request: async (_, { method = "GET" } = {}) => {
        if (method === "DELETE") throw Object.assign(Error("Fixture delete failure"), { status });
        if (method === "POST")
          throw Object.assign(Error("Fixture rejects payment"), { status: 402 });
        return { data: { id: "cloud", status: "completed" } };
      },
    });
    try {
      await expect(studio.deleteCloudDubbing("saved")).rejects.toMatchObject({ status });
      if (status === 503) {
        expect(store.list("dubbing-deletions")).toEqual([{ taskId: "cloud", phase: "uncertain" }]);
        await expect(studio.retryDubbing("saved")).rejects.toMatchObject({ status: 409 });
      } else {
        expect(store.list("dubbing-deletions")).toEqual([]);
        expect(await studio.retryDubbing("saved")).toMatchObject({
          phase: "failed",
          error: "Fixture rejects payment",
        });
      }
    } finally {
      studio.closeDubbing();
      await studio.waitForDubbing();
      store.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test.each(["HTTP failure", "invalid media"])(
  "only one Global view writes a Dubbing archive, and another resumes after %s",
  async (failure) => {
    const root = mkdtempSync(join(tmpdir(), "dubbing-archive-owner-"));
    const first = openSharedArchive(root);
    const second = openSharedArchive(root);
    const entry = Promise.withResolvers();
    const reply = Promise.withResolvers();
    const media = wrapPcm16ToWav(Buffer.alloc(16000 * 2 * 0.25), 16000);
    let history = {
      id: "archive-task",
      status: "failed",
      provider: "minimax",
      voice_id: "narrator",
      source_lang: "en",
      target_lang: "vi",
      updated_at: "2026-11-17T02:00:00Z",
    };
    let downloads = 0;
    const workstation = (store, fetchImpl) =>
      createPlaygroundDubbing({
        scope: "global",
        storageDir: root,
        metadata: () => store,
        shared: () => store,
        request: async (_, init = {}) => {
          if (init.method === "POST") throw Error("Lost acknowledgement");
          return { data: history };
        },
        apiBase: () => "https://api.invalid",
        download: (options) =>
          downloadDubbingFile({ ...options, fetchImpl, checkUrl: async () => {} }),
        saveItem: (item) =>
          store.mutate("items", (rows) => {
            rows.push(item);
            return item;
          }),
      });
    const a = workstation(first, async () => {
      downloads++;
      entry.resolve();
      return reply.promise;
    });
    const b = workstation(second, async () => {
      downloads++;
      return new Response(media);
    });
    let interrupted;
    try {
      const original = await a.importDubbing(history.id);
      const retry = await a.retryDubbing(original.id);
      history = {
        ...history,
        status: "completed",
        updated_at: "2026-11-17T02:01:00Z",
        result: { audio_url: "https://cdn.invalid/dub.mp3" },
      };
      interrupted = a.refreshDubbing(retry.id).catch((error) => error.message);
      await entry.promise;
      expect((await b.refreshDubbing(retry.id)).phase).toBe("downloading");
      expect(downloads).toBe(1);
      reply.resolve(
        failure === "HTTP failure"
          ? new Response(null, { status: 503 })
          : new Response("invalid media", { headers: { "content-length": "13" } }),
      );
      expect(await interrupted).toMatch(failure === "HTTP failure" ? /503/ : /ffprobe/);
      expect(b.getDubbing(retry.id).phase).toBe("download_interrupted");
      if (failure === "HTTP failure") {
        const completed = history;
        for (const status of ["processing", "failed"]) {
          history = { ...completed, status, progress: 23 };
          expect((await b.refreshDubbing(retry.id)).phase).toBe("download_interrupted");
        }
        history = completed;
      }
      const archived = await b.refreshDubbing(retry.id);
      expect(archived.phase).toBe("completed");
      expect(first.list("items").map((item) => item.id)).toEqual([archived.itemId]);
      expect(downloads).toBe(2);
    } finally {
      reply.resolve(new Response(null, { status: 503 }));
      await interrupted;
      a.closeDubbing();
      b.closeDubbing();
      first.close();
      second.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test.each([
  ["global", "accepted"],
  ["project", "accepted"],
  ["project", "accepted with legacy bindings"],
  ["global", "rejected"],
  ["project", "rejected"],
])("the original Dubbing result survives a %s retry that is %s", async (retryScope, outcome) => {
  const root = mkdtempSync(join(tmpdir(), "dub-retry-history-"));
  const media = wrapPcm16ToWav(Buffer.alloc(8000), 16000);
  const dirs = { global: join(root, "global"), project: join(root, "voice", "playground") };
  const stores = {
    global: openSharedArchive(dirs.global),
    project: openSharedArchive(dirs.project),
  };
  let paid = 0;
  const rejected = outcome === "rejected";
  let history = {
    id: "task",
    status: rejected ? "completed" : "failed",
    provider: "minimax",
    voice_id: "narrator",
    source_lang: "en",
    target_lang: "vi",
    credits_deducted: 10,
    updated_at: "2026-12-01T00:00:00Z",
    ...(rejected ? { result: { audio_url: "https://fixture.invalid/old.mp3" } } : {}),
  };
  let historyReads = 0;
  const make = (scope) =>
    createPlaygroundDubbing({
      scope,
      projectKey: root,
      storageDir: dirs[scope],
      metadata: () => stores[scope],
      shared: () => stores.global,
      request: async (_, options = {}) => {
        if (options.method === "POST") {
          paid++;
          if (rejected) throw Object.assign(Error("Insufficient credits"), { status: 402 });
          throw Error("Lost acknowledgement");
        }
        historyReads++;
        return { data: history };
      },
      apiBase: () => "https://fixture.invalid",
      download: (options) =>
        downloadDubbingFile({
          ...options,
          checkUrl: async () => {},
          fetchImpl: async () => new Response(media),
        }),
      saveItem: (item) =>
        stores[scope].mutate("items", (rows) => {
          rows.push(item);
          return item;
        }),
    });
  const global = make("global"),
    project = make("project");
  try {
    const original = await global.importDubbing(history.id);
    expect(historyReads).toBe(1);
    const controller = retryScope === "global" ? global : project;
    const retryBase = retryScope === "global" ? original : await project.importDubbing(history.id);
    const retry = await controller.retryDubbing(retryBase.id);
    if (rejected) {
      expect(retry).toMatchObject({ phase: "failed", error: "Insufficient credits" });
      expect(await global.importDubbing(history.id)).toMatchObject({
        id: original.id,
        itemId: original.itemId,
        phase: "completed",
        creditsDeducted: 10,
      });
      expect(stores.global.list("items").map((item) => item.id)).toEqual([original.itemId]);
      expect(paid).toBe(1);
      return;
    }
    history = {
      ...history,
      status: "completed",
      credits_deducted: 25,
      updated_at: "2026-12-01T00:01:00Z",
      result: { audio_url: "https://fixture.invalid/dub.mp3" },
    };
    const result = await controller.refreshDubbing(retry.id);
    expect(result).toMatchObject({ phase: "completed", creditsDeducted: 25 });
    if (outcome.endsWith("legacy bindings")) {
      stores.global.mutate("dubbing-bindings", (rows) => {
        for (const row of rows) {
          delete row.retry;
          delete row.retryPending;
          delete row.retryRejected;
        }
      });
    }
    expect(await global.refreshDubbing(original.id)).toMatchObject({
      phase: "failed",
      creditsDeducted: 10,
    });
    expect(
      [...stores.global.list("items"), ...stores.project.list("items")].map((item) => item.id),
    ).toEqual([result.itemId]);
    const other = retryScope === "global" ? project : global;
    const currentHistory = history;
    history = {
      ...currentHistory,
      updated_at: "2026-12-01T00:00:00Z",
      credits_deducted: 10,
      result: { audio_url: "https://fixture.invalid/stale.mp3" },
    };
    await expect(other.importDubbing(history.id)).rejects.toMatchObject({ status: 409 });
    expect(
      [...stores.global.list("items"), ...stores.project.list("items")].map((item) => item.id),
    ).toEqual([result.itemId]);
    history = currentHistory;
    const imported = await other.importDubbing(history.id);
    expect(imported).toMatchObject({ phase: "completed", creditsDeducted: 25 });
    expect(imported.id).not.toBe(original.id);
    expect(global.getDubbing(original.id)).toMatchObject({
      phase: "failed",
      creditsDeducted: 10,
    });
    expect(paid).toBe(1);
  } finally {
    global.closeDubbing();
    project.closeDubbing();
    await Promise.all([global.waitForDubbing(), project.waitForDubbing()]);
    stores.global.close();
    stores.project.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test.each([
  "updated_at",
  "credits_deducted",
  "audio_url",
  "stale subtitles",
  "first timestamp",
  "metadata",
  "new timestamp without metadata",
  "new timestamp without subtitles",
  "signed URL",
  "legacy checkpoint",
])(
  "Dubbing resumes the confirmed artifact after history changes %s",
  async (missing) => {
    const dir = mkdtempSync(join(tmpdir(), "dub-confirmed-artifact-"));
    const store = openSharedArchive(dir);
    const taskId = "cloud";
    const settings = {
      provider: "minimax",
      voiceId: "narrator",
      sourceLanguage: "en",
      targetLanguage: "vi",
    };
    store.mutate("dubbing-jobs", (rows) =>
      rows.push({ id: "original", taskId, phase: "completed", itemId: "old", settings }),
    );
    const video = [
      "metadata",
      "new timestamp without metadata",
      "signed URL",
      "legacy checkpoint",
    ].includes(missing);
    const firstTimestamp = missing === "first timestamp";
    const newerTimestamp = missing === "updated_at" || missing === "signed URL";
    const replaceResult =
      missing === "new timestamp without metadata" || missing === "new timestamp without subtitles";
    const originalVideo = "https://fixture.invalid/original.mp4";
    const audio = `https://fixture.invalid/${video ? "output" : "audio.mp3"}`;
    const previous = {
      id: taskId,
      status: "completed",
      updated_at: firstTimestamp ? undefined : "2026-12-01T00:00:00Z",
      credits_deducted: 10,
      result: {
        audio_url: `${audio}?take=${missing === "stale subtitles" ? "current" : "original"}`,
        ...(missing === "stale subtitles" && { srt_url: "https://fixture.invalid/previous.srt" }),
      },
    };
    const current = {
      ...previous,
      updated_at: newerTimestamp ? "2026-12-01T00:01:00Z" : previous.updated_at,
      credits_deducted: newerTimestamp ? 10 : 11,
      ...(video ? { metadata: { original_video_url: originalVideo } } : {}),
      result: {
        audio_url: `${audio}?take=current`,
        srt_url: "https://fixture.invalid/translation.srt",
      },
    };
    let history = previous,
      subtitlesReady = false;
    const requests = [];
    const expectedDownloads = [
      current.result.audio_url,
      ...(video ? [originalVideo] : []),
      current.result.srt_url,
    ];
    let media = wrapPcm16ToWav(Buffer.alloc(8000), 16000);
    if (video) {
      const file = join(dir, "fixture.mp4");
      execFileSync(
        "ffmpeg",
        [
          "-v",
          "error",
          "-f",
          "lavfi",
          "-i",
          "color=s=64x64:r=5",
          "-f",
          "lavfi",
          "-i",
          "sine=frequency=440",
          "-t",
          "0.4",
          "-c:v",
          "libx264",
          "-c:a",
          "aac",
          file,
        ],
        { windowsHide: true, timeout: 30000 },
      );
      media = readFileSync(file);
    }
    const controller = createPlaygroundDubbing({
      scope: "global",
      storageDir: dir,
      metadata: () => store,
      shared: () => store,
      request: async (_, options = {}) => {
        if (options.method === "POST") throw Error("Acknowledgement lost");
        return { data: history };
      },
      apiBase: () => "https://fixture.invalid",
      download: (options) =>
        downloadDubbingFile({
          ...options,
          checkUrl: async () => {},
          fetchImpl: async (url) => {
            requests.push(url);
            if (!url.endsWith(".srt")) return new Response(media);
            return subtitlesReady
              ? new Response("1\n00:00:00,000 --> 00:00:00,200\nNew translation")
              : new Response(null, { status: 503 });
          },
        }),
      saveItem: (item) =>
        store.mutate("items", (items) => {
          items.push(item);
          return item;
        }),
    });
    try {
      const next = await controller.retryDubbing("original");
      if (firstTimestamp) {
        history = { ...previous, status: "processing", updated_at: "2026-12-01T00:00:30Z" };
        expect((await controller.refreshDubbing(next.id)).phase).toBe("processing");
      }
      history = current;
      await expect(controller.refreshDubbing(next.id)).rejects.toThrow(/503/);
      expect(controller.getDubbing(next.id).downloads.result.phase).toBe("completed");
      history = { ...previous, updated_at: undefined, credits_deducted: undefined };
      expect((await controller.refreshDubbing(next.id)).phase).toBe("download_interrupted");
      expect(requests).toEqual(expectedDownloads);
      if (missing === "legacy checkpoint") {
        store.mutate("dubbing-jobs", (rows) => {
          const saved = rows.find((row) => row.id === next.id);
          delete saved.archiveVersion;
          delete saved.confirmedArchive;
          delete saved.derivedAudioReady;
          delete saved.remoteUpdatedAt;
          delete saved.previousCreditsDeducted;
          delete saved.previousResultPath;
          saved.retryAcknowledged = true;
        });
      }
      if (missing === "audio_url") {
        history = { ...current, result: { srt_url: current.result.srt_url } };
      } else if (missing === "new timestamp without metadata") {
        history = { ...current, metadata: undefined, updated_at: "2026-12-01T00:02:00Z" };
      } else if (missing === "new timestamp without subtitles") {
        history = {
          ...current,
          updated_at: "2026-12-01T00:02:00Z",
          result: { audio_url: current.result.audio_url },
        };
      } else if (missing === "stale subtitles") {
        history = current;
      } else if (firstTimestamp) {
        history = { ...current, updated_at: "2026-12-01T00:01:00Z", credits_deducted: undefined };
      } else if (missing === "signed URL") {
        history = {
          ...current,
          credits_deducted: undefined,
          metadata: undefined,
          result: { audio_url: `${audio}?take=renewed` },
        };
      } else {
        history = {
          ...current,
          [missing === "legacy checkpoint" ? "metadata" : missing]: undefined,
        };
      }
      subtitlesReady = true;
      expect(await controller.refreshDubbing(next.id)).toMatchObject({
        phase: "completed",
        creditsDeducted: current.credits_deducted,
      });
      const resumedDownloads = replaceResult
        ? [current.result.audio_url, current.result.srt_url]
        : [current.result.srt_url];
      expect(requests).toEqual([...expectedDownloads, ...resumedDownloads]);
      const [item] = store.list("items");
      expect(item.text).toBe("New translation");
      if (video) {
        expect(item.dubbing.resultFile).toEndWith(".mp4");
        expect(item.dubbing.sourceFile).toEndWith(".mp4");
      }
    } finally {
      controller.closeDubbing();
      await controller.waitForDubbing();
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
  30000,
);

test("a successful Dubbing claim follows the latest attempt after a clock correction", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dub-backwards-clock-"));
  const store = openSharedArchive(dir);
  const future = new Date(Date.now() + 600_000).toISOString();
  store.mutate("dubbing-jobs", (rows) =>
    rows.push(
      {
        id: "latest",
        taskId: "cloud",
        retry: true,
        phase: "completed",
        itemId: "saved",
        createdAt: future,
      },
      {
        id: "selected",
        taskId: "cloud",
        retry: true,
        phase: "completed",
        itemId: "older",
        settings: {},
        createdAt: new Date(Date.now() + 300_000).toISOString(),
      },
    ),
  );
  let posts = 0,
    polls = 0;
  const controller = createPlaygroundDubbing({
    scope: "global",
    storageDir: dir,
    metadata: () => store,
    shared: () => store,
    pollMs: 100,
    maxWatchMs: 2000,
    request: async (_, options = {}) => {
      if (options.method === "POST") {
        posts++;
        return { data: { task_id: "cloud" } };
      }
      if (posts) polls++;
      return { data: { id: "cloud", status: posts ? "processing" : "completed" } };
    },
  });
  try {
    const next = await controller.retryDubbing("selected");
    expect(next).toMatchObject({
      phase: "processing",
      previousJobId: "selected",
      previousClaimId: "latest",
    });
    expect((await controller.refreshDubbing(next.id)).phase).toBe("processing");
    expect(posts).toBe(1);
    expect(polls).toBeGreaterThanOrEqual(1);
  } finally {
    controller.closeDubbing();
    await controller.waitForDubbing();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each([false, true])(
  "cold Cloud history keeps the newest result after restoring a Project (old links: %s)",
  async (linked) => {
    const root = mkdtempSync(join(tmpdir(), "dub-cold-project-"));
    const projectKey = join(root, "moved"),
      projectDir = join(projectKey, "voice", "playground");
    const shared = openSharedArchive(join(root, "global")),
      project = openSharedArchive(projectDir);
    const saved = [
      {
        id: "newest",
        taskId: "main",
        retry: true,
        phase: "completed",
        itemId: "new-file",
        creditsDeducted: 25,
      },
      {
        id: "earlier",
        taskId: "main",
        retry: true,
        phase: "completed",
        itemId: "old-file",
        creditsDeducted: 10,
      },
      { id: "original", taskId: "other", phase: "completed", itemId: "other-file" },
    ];
    project.mutate("dubbing-jobs", (rows) => rows.push(...saved));
    if (linked)
      shared.mutate("dubbing-bindings", (rows) =>
        rows.push(
          ...saved.toReversed().map((job) => ({
            taskId: job.taskId,
            jobId: job.id,
            scope: "project",
            projectKey: join(root, "old"),
          })),
        ),
      );
    const controller = createPlaygroundDubbing({
      scope: "project",
      projectKey,
      storageDir: projectDir,
      metadata: () => project,
      shared: () => shared,
      request: async (path) => ({
        data: path.includes("?")
          ? { tasks: ["main", "other"].map((id) => ({ id, status: "completed" })) }
          : { id: path.split("/").at(-1), status: "completed" },
      }),
    });
    try {
      if (linked)
        expect((await controller.listCloudDubbing()).tasks.map((task) => task.id)).toEqual([
          "main",
          "other",
        ]);
      expect(await controller.importDubbing("main")).toMatchObject({
        id: "newest",
        itemId: "new-file",
        creditsDeducted: 25,
      });
      expect(await controller.importDubbing("other")).toMatchObject({
        id: "original",
        itemId: "other-file",
      });
    } finally {
      controller.closeDubbing();
      await controller.waitForDubbing();
      shared.close();
      project.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test.each([false, true])(
  "restored Dubbing attempts follow creation order across archives (newer opened first: %s)",
  async (newerFirst) => {
    const root = mkdtempSync(join(tmpdir(), "dub-restore-across-projects-"));
    const shared = openSharedArchive(join(root, "global"));
    const attempts = [false, true].map((newer) => {
      const projectKey = join(root, newer ? "newer" : "older");
      const storageDir = join(projectKey, "voice", "playground");
      const store = openSharedArchive(storageDir);
      const id = newer ? "newest" : "older";
      const at = newer ? "2026-12-01T00:02:00Z" : "2026-12-01T00:01:00Z";
      store.mutate("dubbing-jobs", (rows) =>
        rows.push({
          id,
          taskId: "cloud",
          retry: true,
          phase: newer ? "processing" : "completed",
          itemId: newer ? undefined : "previous-recording",
          createdAt: at,
          updatedAt: at,
        }),
      );
      return { projectKey, storageDir, store, id };
    });
    let requests = 0;
    const controllers = attempts.map(({ projectKey, storageDir, store }) =>
      createPlaygroundDubbing({
        scope: "project",
        projectKey,
        storageDir,
        metadata: () => store,
        shared: () => shared,
        request: async () => {
          requests++;
          return { data: { id: "cloud", status: "processing" } };
        },
      }),
    );
    try {
      for (const index of newerFirst ? [1, 0] : [0, 1])
        controllers[index].getDubbing(attempts[index].id);
      expect((await controllers[1].refreshDubbing("newest")).phase).toBe("processing");
      expect(controllers[0].getDubbing("older").itemId).toBe("previous-recording");
      expect(requests).toBe(1);
    } finally {
      for (const controller of controllers) controller.closeDubbing();
      await Promise.all(controllers.map((controller) => controller.waitForDubbing()));
      for (const { store } of attempts) store.close();
      shared.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test.each([false, true])(
  "listing Dubbing reads each archive a bounded number of times (shared task: %s)",
  (sharedTask) => {
    const dir = mkdtempSync(join(tmpdir(), "dub-list-archive-reads-"));
    const store = openSharedArchive(dir);
    const jobs = Array.from({ length: 50 }, (_, index) => ({
      id: `job${index}`,
      taskId: sharedTask ? "cloud" : `cloud${index}`,
      phase: "failed",
      retry: true,
    }));
    store.mutate("dubbing-jobs", (rows) => rows.push(...jobs));
    let reads = 0;
    const archive = {
      ...store,
      list(name) {
        if (name === "dubbing-jobs") reads++;
        return store.list(name);
      },
    };
    const controller = createPlaygroundDubbing({
      scope: "global",
      storageDir: dir,
      metadata: () => archive,
      shared: () => archive,
    });
    try {
      controller.listDubbing();
      reads = 0;
      expect(controller.listDubbing().map(({ id, phase }) => ({ id, phase }))).toEqual(
        jobs.map(({ id, phase }) => ({ id, phase })),
      );
      expect(reads).toBeLessThanOrEqual(2);
    } finally {
      controller.closeDubbing();
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

test("an unavailable legacy Project cannot rewrite the latest Dubbing result onto an older Global attempt", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dub-legacy-project-moved-"));
  const globalDir = join(dir, "global");
  const newProject = join(dir, "moved-project");
  const projectDir = join(newProject, "voice", "playground");
  const shared = openSharedArchive(globalDir),
    project = openSharedArchive(projectDir);
  const taskId = "cloud";
  shared.mutate("dubbing-jobs", (rows) =>
    rows.push({ id: "original", taskId, phase: "failed", creditsDeducted: 10 }),
  );
  project.mutate("dubbing-jobs", (rows) =>
    rows.push({ id: "retry", taskId, phase: "processing", retry: true }),
  );
  shared.mutate("dubbing-bindings", (rows) =>
    rows.push(
      { taskId, jobId: "original", scope: "global" },
      { taskId, jobId: "retry", scope: "project", projectKey: join(dir, "old-project") },
    ),
  );
  let requests = 0;
  const open = (scope, store, projectKey, storageDir) =>
    createPlaygroundDubbing({
      scope,
      metadata: () => store,
      shared: () => shared,
      projectKey,
      storageDir,
      request: async () => {
        requests++;
        return { data: { id: taskId, status: "processing" } };
      },
    });
  const global = open("global", shared, newProject, globalDir);
  const located = open("project", project, newProject, projectDir);
  try {
    expect(await global.refreshDubbing("original")).toMatchObject({
      phase: "failed",
      creditsDeducted: 10,
      error: expect.stringContaining("reopened"),
    });
    expect(requests).toBe(0);
    await expect(global.importDubbing(taskId)).rejects.toMatchObject({ status: 409 });
    expect(located.getDubbing("retry").phase).toBe("processing");
    expect(await global.refreshDubbing("original")).toMatchObject({
      phase: "failed",
      creditsDeducted: 10,
    });
    expect((await located.refreshDubbing("retry")).phase).toBe("processing");
    expect(requests).toBe(2);
  } finally {
    global.closeDubbing();
    located.closeDubbing();
    await Promise.all([global.waitForDubbing(), located.waitForDubbing()]);
    shared.close();
    project.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each([false, true])(
  "a relocated Project keeps one Dubbing attempt and its original order (newer attempt: %s)",
  async (newer) => {
    const root = mkdtempSync(join(tmpdir(), "dub-legacy-reopen-order-"));
    const globalDir = join(root, "global"),
      projectKey = join(root, "moved");
    const projectDir = join(projectKey, "voice", "playground");
    const shared = openSharedArchive(globalDir),
      project = openSharedArchive(projectDir);
    const taskId = "cloud";
    project.mutate("dubbing-jobs", (rows) =>
      rows.push({
        id: "old",
        taskId,
        retry: true,
        phase: "completed",
        itemId: "archived",
        settings: {},
      }),
    );
    shared.mutate("dubbing-bindings", (rows) =>
      rows.push({ taskId, jobId: "old", scope: "project", projectKey: join(root, "before") }),
    );
    if (newer) {
      shared.mutate("dubbing-jobs", (rows) =>
        rows.push({ id: "current", taskId, retry: true, phase: "processing" }),
      );
      shared.mutate("dubbing-bindings", (rows) =>
        rows.push({ taskId, jobId: "current", scope: "global", retry: true }),
      );
    }
    const methods = [];
    const open = (scope, store, storageDir) =>
      createPlaygroundDubbing({
        scope,
        projectKey,
        storageDir,
        metadata: () => store,
        shared: () => shared,
        request: async (_, options = {}) => {
          methods.push(options.method ?? "GET");
          if (options.method === "POST")
            throw Object.assign(Error("Insufficient credits"), { status: 402 });
          return { data: { id: taskId, status: newer ? "processing" : "completed" } };
        },
      });
    const global = open("global", shared, globalDir),
      moved = open("project", project, projectDir);
    try {
      if (newer) expect((await global.refreshDubbing("current")).phase).toBe("processing");
      expect(moved.getDubbing("old").itemId).toBe("archived");
      if (newer) {
        expect((await global.refreshDubbing("current")).phase).toBe("processing");
        expect(methods).toEqual(["GET", "GET"]);
      } else {
        expect(await moved.retryDubbing("old")).toMatchObject({
          phase: "failed",
          error: "Insufficient credits",
        });
        expect(methods).toEqual(["GET", "POST"]);
      }
    } finally {
      global.closeDubbing();
      moved.closeDubbing();
      await Promise.all([global.waitForDubbing(), moved.waitForDubbing()]);
      shared.close();
      project.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test("a stale Dubbing row copied from a Project does not block retry of the current result", async () => {
  const root = mkdtempSync(join(tmpdir(), "dub-copy-pending-"));
  const sourceKey = join(root, "source"),
    copiedKey = join(root, "copy");
  const sourceDir = join(sourceKey, "voice", "playground"),
    copiedDir = join(copiedKey, "voice", "playground");
  const source = openSharedArchive(sourceDir),
    copied = openSharedArchive(copiedDir);
  const shared = openSharedArchive(join(root, "global"));
  const taskId = "cloud",
    before = "2026-11-01T00:00:00Z",
    later = "2026-11-01T00:01:00Z";
  const original = {
    id: "old",
    taskId,
    retry: true,
    retryAcknowledged: true,
    phase: "failed",
    updatedAt: later,
  };
  source.mutate("dubbing-jobs", (rows) => rows.push(original));
  copied.mutate("dubbing-jobs", (rows) =>
    rows.push(
      { id: "imported", taskId, importedRetryId: "current", phase: "failed", settings: {} },
      { ...original, phase: "processing", updatedAt: before },
    ),
  );
  shared.mutate("dubbing-jobs", (rows) =>
    rows.push({ id: "current", taskId, retry: true, phase: "failed" }),
  );
  shared.mutate("dubbing-bindings", (rows) =>
    rows.push(
      { taskId, jobId: "old", scope: "project", projectKey: sourceKey },
      { taskId, jobId: "current", scope: "global" },
    ),
  );
  const methods = [];
  const controller = createPlaygroundDubbing({
    scope: "project",
    projectKey: copiedKey,
    storageDir: copiedDir,
    metadata: () => copied,
    shared: () => shared,
    request: async (_, options = {}) => {
      methods.push(options.method ?? "GET");
      if (options.method === "POST")
        throw Object.assign(Error("Insufficient credits"), { status: 402 });
      return { data: { id: taskId, status: "failed" } };
    },
  });
  try {
    expect((await controller.refreshDubbing("old")).phase).toBe("superseded");
    expect(await controller.retryDubbing("imported")).toMatchObject({
      phase: "failed",
      error: "Insufficient credits",
    });
    expect(methods).toEqual(["GET", "POST"]);
  } finally {
    controller.closeDubbing();
    await controller.waitForDubbing();
    shared.close();
    source.close();
    copied.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test.each([
  ["global", "download_interrupted"],
  ["project", "processing"],
  ["project", "download_interrupted"],
  ["restored project", "download_interrupted"],
])(
  "a historical %s attempt in %s cannot lock out the completed newer attempt",
  async (scope, phase) => {
    const root = mkdtempSync(join(tmpdir(), "dub-historical-"));
    const projectKey = join(root, "project");
    const projectDir = join(projectKey, "voice", "playground");
    const globalDir = join(root, "global");
    const globalStore = openSharedArchive(globalDir);
    const projectStore = openSharedArchive(projectDir);
    const olderStore = scope === "global" ? globalStore : projectStore;
    const older = {
      id: "older",
      taskId: "cloud",
      retry: true,
      phase,
      settings: {},
      createdAt: "2026-11-01T00:00:00Z",
      updatedAt: "2026-11-01T00:01:00Z",
    };
    olderStore.mutate("dubbing-jobs", (jobs) => jobs.push(older));
    globalStore.mutate("dubbing-jobs", (jobs) =>
      jobs.unshift({
        id: "current",
        taskId: "cloud",
        retry: true,
        phase: "completed",
        itemId: "preserved",
        settings: {},
        createdAt: "2026-11-02T00:00:00Z",
        previousClaimId: "older",
      }),
    );
    if (scope === "restored project") {
      globalStore.mutate("dubbing-bindings", (rows) =>
        rows.push({
          taskId: "cloud",
          jobId: "older",
          scope: "project",
          projectKey,
          retry: true,
          retryPending: false,
          retryRejected: false,
          attemptCreatedAt: older.createdAt,
          stateUpdatedAt: "2026-11-01T00:02:00Z",
        }),
      );
    }
    const methods = [];
    const open = (scope, store, storageDir) =>
      createPlaygroundDubbing({
        scope,
        projectKey,
        storageDir,
        metadata: () => store,
        shared: () => globalStore,
        request: async (_, { method = "GET" } = {}) => {
          methods.push(method);
          if (method === "POST")
            throw Object.assign(Error("Fixture rejects payment"), { status: 402 });
          return { data: { id: "cloud", status: "completed" } };
        },
      });
    const global = open("global", globalStore, globalDir);
    const project = open("project", projectStore, projectDir);
    try {
      const old = olderStore === globalStore ? global : project;
      expect((await old.refreshDubbing("older")).phase).toBe("superseded");
      expect(global.getDubbing("current").phase).toBe("completed");
      expect(olderStore.list("dubbing-jobs").find(({ id }) => id === "older")).toEqual(older);
      if (scope === "restored project") {
        const binding = globalStore.list("dubbing-bindings").find(({ jobId }) => jobId === "older");
        expect(binding.retryPending).toBe(false);
      }
      expect(await global.retryDubbing("current")).toMatchObject({
        phase: "failed",
        error: "Fixture rejects payment",
      });
      expect(methods).toEqual(["GET", "POST"]);
    } finally {
      global.closeDubbing();
      project.closeDubbing();
      await Promise.all([global.waitForDubbing(), project.waitForDubbing()]);
      globalStore.close();
      projectStore.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test("a confirmed Dubbing state follows a Project copy after the workstation clock moves backwards", async () => {
  const root = mkdtempSync(join(tmpdir(), "dub-moved-clock-"));
  const shared = openSharedArchive(join(root, "global"));
  const sourceKey = join(root, "source");
  const copyKey = join(root, "copy");
  const libraryDir = (key) => join(key, "voice", "playground");
  const methods = [];
  const open = (key, store) =>
    createPlaygroundDubbing({
      scope: "project",
      projectKey: key,
      storageDir: libraryDir(key),
      metadata: () => store,
      shared: () => shared,
      request: async (_, { method = "GET" } = {}) => {
        methods.push(method);
        if (method === "POST")
          throw Object.assign(Error("Fixture rejects payment"), { status: 402 });
        return { data: { id: "cloud", status: "failed", updated_at: "2026-12-01T01:00:00Z" } };
      },
    });
  const sourceStore = openSharedArchive(libraryDir(sourceKey));
  const source = open(sourceKey, sourceStore);
  let copyStore, copy;
  try {
    sourceStore.mutate("dubbing-jobs", (jobs) =>
      jobs.push({
        id: "retry",
        taskId: "cloud",
        phase: "processing",
        retry: true,
        retryAcknowledged: true,
        settings: {},
        createdAt: "2026-12-01T00:00:00Z",
        updatedAt: "2099-12-01T00:00:00Z",
        previousRemoteUpdatedAt: "2026-12-01T00:00:00Z",
      }),
    );
    expect(source.getDubbing("retry").phase).toBe("processing");
    source.closeDubbing();
    sourceStore.close();
    cpSync(sourceKey, copyKey, { recursive: true });
    copyStore = openSharedArchive(libraryDir(copyKey));
    copy = open(copyKey, copyStore);
    expect((await copy.refreshDubbing("retry")).phase).toBe("failed");
    expect(await copy.retryDubbing("retry")).toMatchObject({
      phase: "failed",
      error: "Fixture rejects payment",
    });
    expect(methods).toEqual(["GET", "GET", "POST"]);
  } finally {
    copy?.closeDubbing();
    await copy?.waitForDubbing();
    copyStore?.close();
    source.closeDubbing();
    sourceStore.close();
    shared.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("opening another Project controller during a retry claim cannot publish a phantom retry", async () => {
  const root = mkdtempSync(join(tmpdir(), "dub-claim-startup-"));
  const projectKey = join(root, "project");
  const dir = join(projectKey, "voice", "playground");
  const shared = openSharedArchive(join(root, "global"));
  const firstStore = openSharedArchive(dir),
    secondStore = openSharedArchive(dir);
  const methods = [];
  const open = (store) =>
    createPlaygroundDubbing({
      scope: "project",
      storageDir: dir,
      projectKey,
      metadata: () => store,
      shared: () => shared,
      request: async (_, { method = "GET" } = {}) => {
        methods.push(method);
        if (method === "POST")
          throw Object.assign(Error("Fixture rejects payment"), { status: 402 });
        return { data: { id: "cloud", status: "failed" } };
      },
    });
  const second = open(secondStore);
  let opened = false;
  firstStore.mutate("dubbing-jobs", (jobs) =>
    jobs.push({ id: "original", taskId: "cloud", phase: "failed", settings: {} }),
  );
  const first = open({
    ...firstStore,
    mutate(collection, change) {
      const result = firstStore.mutate(collection, change);
      if (
        !opened &&
        collection === "dubbing-jobs" &&
        firstStore.list(collection).some((job) => job.phase === "retrying")
      ) {
        opened = true;
        second.listDubbing();
      }
      return result;
    },
  });
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await first.retryDubbing("original")).toMatchObject({
        phase: "failed",
        error: "Fixture rejects payment",
      });
    }
    expect(opened).toBe(true);
    expect(methods).toEqual(["GET", "POST", "GET", "POST"]);
    expect(shared.list("dubbing-bindings").every((binding) => !binding.retryPending)).toBe(true);
  } finally {
    first.closeDubbing();
    second.closeDubbing();
    await Promise.all([first.waitForDubbing(), second.waitForDubbing()]);
    firstStore.close();
    secondStore.close();
    shared.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a replaced Project Dubbing row stops polling and lets the current attempt be retried", async () => {
  const root = mkdtempSync(join(tmpdir(), "dub-superseded-"));
  const globalStore = openSharedArchive(join(root, "global"));
  const projectStore = openSharedArchive(join(root, "project"));
  let paid = 0;
  let history = {
    id: "task",
    status: "processing",
    provider: "minimax",
    voice_id: "narrator",
    source_lang: "en",
    target_lang: "vi",
    updated_at: "2026-12-01T00:00:00Z",
  };
  const open = (scope, store) =>
    createPlaygroundDubbing({
      scope,
      projectKey: root,
      storageDir: join(root, scope),
      metadata: () => store,
      shared: () => globalStore,
      request: async (_, options = {}) => {
        if (options.method === "POST") {
          paid++;
          throw Error("Lost acknowledgement");
        }
        return { data: history };
      },
    });
  const global = open("global", globalStore),
    project = open("project", projectStore);
  try {
    const first = await global.importDubbing(history.id);
    const olderProject = await project.importDubbing(history.id);
    expect(olderProject.phase).toBe("processing");
    history = { ...history, status: "failed", updated_at: "2026-12-01T00:01:00Z" };
    expect((await global.refreshDubbing(first.id)).phase).toBe("failed");
    const retry = await global.retryDubbing(first.id);
    expect((await project.refreshDubbing(olderProject.id)).phase).toBe("superseded");
    history = { ...history, updated_at: "2026-12-01T00:02:00Z" };
    expect((await global.refreshDubbing(retry.id)).phase).toBe("failed");
    const current = await project.importDubbing(history.id);
    expect(current.id).not.toBe(olderProject.id);
    expect((await project.retryDubbing(current.id)).phase).toBe("uncertain");
    expect(paid).toBe(2);
  } finally {
    global.closeDubbing();
    project.closeDubbing();
    await Promise.all([global.waitForDubbing(), project.waitForDubbing()]);
    globalStore.close();
    projectStore.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test.each([
  ["processing", true],
  ["failed", true],
  ["processing", false],
])(
  "an older Global observation cannot replace a newer %s retry (provider timestamps: %s)",
  async (newerPhase, timestamps) => {
    const root = mkdtempSync(join(tmpdir(), "dubbing-observation-order-"));
    const globalDir = join(root, "global");
    const first = openSharedArchive(globalDir);
    const second = openSharedArchive(globalDir);
    const remote = {
      id: "observed-task",
      status: "failed",
      ...(timestamps ? { updated_at: "2026-11-17T02:00:00Z" } : {}),
      provider: "minimax",
      voice_id: "narrator",
      source_lang: "en",
      target_lang: "vi",
    };
    const latest = {
      ...remote,
      status: newerPhase,
      ...(timestamps ? { updated_at: "2026-11-17T02:02:00Z" } : {}),
    };
    const older = {
      ...remote,
      status: newerPhase === "processing" ? "failed" : "processing",
      ...(timestamps ? { updated_at: "2026-11-17T02:01:00Z" } : {}),
    };
    const delayed = Promise.withResolvers();
    let delayHistory = false;
    const workstation = (projectKey, store, request) =>
      createPlaygroundDubbing({
        scope: "global",
        projectKey,
        storageDir: globalDir,
        metadata: () => store,
        shared: () => store,
        request,
      });
    const a = workstation(join(root, "first"), first, async (_, init = {}) => {
      if (init.method === "POST") throw Error("Lost acknowledgement");
      return delayHistory ? delayed.promise : { data: remote };
    });
    const b = workstation(join(root, "second"), second, async () => ({ data: latest }));
    try {
      const original = await a.importDubbing(remote.id);
      const submitted = await a.retryDubbing(original.id);
      expect(submitted.phase).toBe("uncertain");
      delayHistory = true;
      const request = a.refreshDubbing(submitted.id);
      expect((await b.refreshDubbing(submitted.id)).phase).toBe(newerPhase);
      delayed.resolve({ data: older });
      expect((await request).phase).toBe(newerPhase);
      expect(b.getDubbing(submitted.id).phase).toBe(newerPhase);
    } finally {
      delayed.resolve({ data: older });
      a.closeDubbing();
      b.closeDubbing();
      first.close();
      second.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test("opening another Global view preserves a Dubbing retry that still owns its pending POST", async () => {
  const root = mkdtempSync(join(tmpdir(), "dubbing-live-retry-"));
  const first = openSharedArchive(root);
  const second = openSharedArchive(root);
  const entered = Promise.withResolvers();
  const receipt = Promise.withResolvers();
  let history = {
    id: "same-job",
    status: "failed",
    provider: "minimax",
    voice_id: "narrator",
    source_lang: "en",
    target_lang: "vi",
    updated_at: "2026-11-17T02:00:00Z",
  };
  const studio = (store) =>
    createPlaygroundDubbing({
      scope: "global",
      storageDir: root,
      metadata: () => store,
      shared: () => store,
      request: async (_, init = {}) => {
        if (init.method === "POST") {
          entered.resolve();
          return receipt.promise;
        }
        return { data: history };
      },
    });
  const a = studio(first);
  const b = studio(second);
  let retry;
  try {
    const original = await a.importDubbing(history.id);
    retry = a.retryDubbing(original.id);
    await entered.promise;
    const attempt = b.listDubbing().find((row) => row.retry);
    history = { ...history, updated_at: "2026-11-17T02:01:00Z" };
    expect((await b.refreshDubbing(attempt.id)).phase).toBe("retrying");
    receipt.resolve({ data: { task_id: history.id } });
    await retry;
    expect((await b.refreshDubbing(attempt.id)).phase).toBe("failed");
    expect(a.getDubbing(attempt.id).phase).toBe("failed");
  } finally {
    receipt.resolve({ data: { task_id: history.id } });
    await Promise.allSettled([retry]);
    a.closeDubbing();
    b.closeDubbing();
    await Promise.all([a.waitForDubbing(), b.waitForDubbing()]);
    first.close();
    second.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test.each([
  ["global", "lost acknowledgement"],
  ["project", "lost acknowledgement"],
  ["global", "pre-upgrade record"],
  ["project", "pre-upgrade record"],
  ["global", "acknowledged with stale history"],
  ["global", "acknowledged with stale history after progress"],
  ["global", "definitive payment rejection"],
  ["global", "settled from a different Global view"],
])(
  "paid Dubbing retry ownership stays consistent across %s and its other scope (%s)",
  async (firstScope, condition) => {
    const root = mkdtempSync(join(tmpdir(), "dubbing-retry-scopes-"));
    const dirs = { global: join(root, "global"), project: join(root, "voice", "playground") };
    const stores = {
      global: openSharedArchive(dirs.global),
      project: openSharedArchive(dirs.project),
    };
    const remote = {
      id: "shared-task",
      status: "failed",
      updated_at: "2026-11-17T02:00:00Z",
      provider: "minimax",
      voice_id: "narrator",
      source_lang: "en",
      target_lang: "vi",
    };
    let paidRetries = 0;
    let history = remote;
    const acknowledged = condition.startsWith("acknowledged");
    const rejected = condition === "definitive payment rejection";
    const settledFromOtherView = condition === "settled from a different Global view";
    const request = async (_, init = {}) => {
      if (init.method === "POST") {
        paidRetries++;
        if (rejected && paidRetries === 1)
          throw Object.assign(Error("Insufficient credits"), { status: 402 });
        if (acknowledged || rejected) return { data: { task_id: remote.id } };
        throw Error("Lost acknowledgement");
      }
      return { data: history };
    };
    const open = (scope, projectKey = root) =>
      createPlaygroundDubbing({
        scope,
        projectKey,
        storageDir: dirs[scope],
        metadata: () => stores[scope],
        shared: () => stores.global,
        request,
      });
    const first = open(firstScope);
    const otherScope = firstScope === "global" ? "project" : "global";
    let other = open(otherScope);
    try {
      const globalController = firstScope === "global" ? first : other;
      const projectController = firstScope === "project" ? first : other;
      const jobs = {
        global: await globalController.importDubbing(remote.id),
        project: await projectController.importDubbing(remote.id),
      };
      const firstJob = jobs[firstScope];
      const otherJob = jobs[otherScope];
      const retry = await first.retryDubbing(firstJob.id);
      if (condition.endsWith("after progress")) {
        history = { ...remote, status: "processing", updated_at: "2026-11-17T02:01:00Z" };
        await first.refreshDubbing(retry.id);
        await first.refreshDubbing(retry.id);
        history = remote;
      }
      const observed = await first.refreshDubbing(retry.id);
      expect(observed.phase).toBe(rejected ? "failed" : acknowledged ? "processing" : "uncertain");
      first.closeDubbing();
      other.closeDubbing();
      await Promise.all([first.waitForDubbing(), other.waitForDubbing()]);
      if (condition === "pre-upgrade record") {
        stores.global.mutate("dubbing-bindings", (rows) => {
          for (const binding of rows) delete binding.retryPending;
        });
      }
      stores.global.close();
      stores.global = openSharedArchive(dirs.global);
      if (settledFromOtherView) {
        const otherGlobalView = open("global", join(root, "second-project"));
        try {
          history = { ...remote, updated_at: "2026-11-17T02:01:00Z" };
          expect((await otherGlobalView.refreshDubbing(retry.id)).phase).toBe("failed");
        } finally {
          otherGlobalView.closeDubbing();
        }
      }
      other = open(otherScope);
      if (rejected || settledFromOtherView) {
        await other.retryDubbing(otherJob.id);
        expect(paidRetries).toBe(2);
      } else {
        await expect(other.retryDubbing(otherJob.id)).rejects.toMatchObject({ status: 409 });
        expect(paidRetries).toBe(1);
      }
    } finally {
      other.closeDubbing();
      first.closeDubbing();
      await Promise.all([first.waitForDubbing(), other.waitForDubbing()]);
      stores.global.close();
      stores.project.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test("a Global dubbing copy owns its video, audio, original source and translated subtitles independently of its project", async () => {
  const root = mkdtempSync(join(tmpdir(), "dubbing-scopes-"));
  const dir = join(root, "project-a"),
    globalDir = join(root, "global");
  const item = {
    id: "pg_dub_one",
    kind: "dubbing",
    title: "Vietnamese scene",
    audioFile: "pg_dub_one.mp3",
    srtFile: "pg_dub_one.srt",
    dubbing: {
      taskId: "cloud_one",
      sourceFile: "dubsrc_one.mp4",
      resultFile: "pg_dub_one.mp4",
      sourceLanguage: "en",
      targetLanguage: "vi",
    },
    createdAt: new Date().toISOString(),
  };
  for (const folder of ["audio", "srt", "video", "sources"])
    mkdirSync(join(dir, folder), { recursive: true });
  writeFileSync(join(dir, "items.json"), JSON.stringify({ items: [item] }));
  writeFileSync(join(dir, "audio", item.audioFile), "audio bytes");
  writeFileSync(join(dir, "srt", item.srtFile), "translated words");
  writeFileSync(join(dir, "video", item.dubbing.resultFile), "dubbed video bytes");
  writeFileSync(join(dir, "sources", item.dubbing.sourceFile), "original source bytes");
  const a = openVoicePlayground({
    dir,
    globalDir,
    env: {},
    configFile: join(root, "no-config"),
    secretsFile: join(root, "no-secrets"),
  });
  const b = openVoicePlayground({
    dir: join(root, "project-b"),
    globalDir,
    env: {},
    configFile: join(root, "no-config"),
    secretsFile: join(root, "no-secrets"),
  });
  try {
    expect(b.listItems({ includeGlobal: true })).toEqual([]);
    const copy = await a.copyToScope(item.id, "global");
    const global = b.forScope("global");
    expect(b.listItems({ includeGlobal: true }).map((entry) => entry.id)).toEqual([copy.id]);
    expect(readFileSync(global.dubbingAsset(copy.id, "source"), "utf8")).toBe(
      "original source bytes",
    );
    expect(readFileSync(global.dubbingAsset(copy.id, "result"), "utf8")).toBe("dubbed video bytes");
    expect(readFileSync(global.audioFile(copy.audioFile), "utf8")).toBe("audio bytes");
    expect(readFileSync(global.srtFile(copy.srtFile), "utf8")).toBe("translated words");
    const legacy = await a.acceptCopy(
      {
        ...item,
        version: {
          rootId: item.id,
          parentId: item.id,
          edit: { mode: "local", from: 0, to: 0.1 },
          regionSeconds: 0.1,
        },
      },
      [["audioFile", "audio", Buffer.from("legacy edited audio"), "legacy.wav"]],
    );
    await a.deleteItem(legacy.id);
    expect(readFileSync(a.dubbingAsset(item.id, "result"), "utf8")).toBe("dubbed video bytes");
    await a.deleteItem(item.id);
    expect(readFileSync(global.dubbingAsset(copy.id, "result"), "utf8")).toBe("dubbed video bytes");
    expect(readFileSync(join(dir, "sources", item.dubbing.sourceFile), "utf8")).toBe(
      "original source bytes",
    );
  } finally {
    a.close();
    b.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a Dubbing template keeps full settings and an independent Global source for future projects", async () => {
  const root = mkdtempSync(join(tmpdir(), "dubbing-template-")),
    globalDir = join(root, "global");
  const options = {
    globalDir,
    env: {},
    configFile: join(root, "no-config"),
    secretsFile: join(root, "no-secrets"),
  };
  const a = openVoicePlayground({ ...options, project: join(root, "a") }),
    b = openVoicePlayground({ ...options, project: join(root, "b") });
  const original = wrapPcm16ToWav(Buffer.alloc(16000 * 2 * 0.4), 16000),
    api = playgroundExtensions(a);
  try {
    const source = await a.stageDubbingFile(new File([original], "scene.wav"));
    const response = await api.request("/templates", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: "Vietnamese narrator",
        draft: {
          mode: "dubbing",
          dubbing: {
            sourceId: source.id,
            sourceLanguage: "en",
            targetLanguage: "vi",
            provider: "minimax",
            voiceId: "Wise_Woman",
            ttsVoiceId: "123",
            voiceName: "Wise Woman",
          },
        },
      }),
    });
    expect(response.status).toBe(201);
    const { template } = await response.json();
    const global = await a.copyTemplateToScope(template.id, "global");
    const repeats = await Promise.all([
      a.copyTemplateToScope(template.id, "global"),
      a.copyTemplateToScope(template.id, "global"),
    ]);
    expect(new Set([global.id, ...repeats.map((copy) => copy.id)]).size).toBe(3);
    expect(repeats.map((copy) => copy.draft.dubbing.sourceId)).toEqual([
      global.draft.dubbing.sourceId,
      global.draft.dubbing.sourceId,
    ]);
    expect(global.draft.dubbing.sourceId).not.toBe(source.id);
    expect(global.draft.dubbing).toMatchObject({
      sourceLanguage: "en",
      targetLanguage: "vi",
      provider: "minimax",
      voiceId: "Wise_Woman",
      ttsVoiceId: "123",
    });
    const saved = b.listTemplates({ includeGlobal: true })[0];
    expect(
      readFileSync(b.forScope("global").dubbingSourcePath(saved.draft.dubbing.sourceId)),
    ).toEqual(original);
    const copied = await playgroundExtensions(b).request("/dubbing/sources", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sourceId: saved.draft.dubbing.sourceId, sourceScope: "global" }),
    });
    expect(copied.status).toBe(201);
    const projectSource = (await copied.json()).source;
    expect(projectSource.id).not.toBe(saved.draft.dubbing.sourceId);
    expect(readFileSync(b.dubbingSourcePath(projectSource.id))).toEqual(original);
    const edited = await b.forScope("global").saveTemplate({
      id: saved.id,
      title: "Second version",
      draft: {
        ...saved.draft,
        dubbing: { ...saved.draft.dubbing, voiceId: "Other_Actor", ttsVoiceId: "456" },
      },
    });
    expect(edited.draft.dubbing.sourceId).toBe(saved.draft.dubbing.sourceId);
    expect(a.listTemplates()[0].draft.dubbing.voiceId).toBe("Wise_Woman");

    const globalStudio = b.forScope("global");
    rmSync(globalStudio.dubbingSourcePath(global.draft.dubbing.sourceId));
    const restored = await a.copyTemplateToScope(template.id, "global");
    expect(restored.draft.dubbing.sourceId).not.toBe(global.draft.dubbing.sourceId);
    expect(readFileSync(globalStudio.dubbingSourcePath(restored.draft.dubbing.sourceId))).toEqual(
      original,
    );
  } finally {
    a.close();
    b.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a saved Global recording can supply a reusable Dubbing source without downloading and re-uploading it in the browser", async () => {
  const root = mkdtempSync(join(tmpdir(), "dubbing-recording-source-")),
    dir = join(root, "global"),
    audio = wrapPcm16ToWav(Buffer.alloc(16000 * 2 * 0.4), 16000);
  mkdirSync(join(dir, "audio"), { recursive: true });
  writeFileSync(join(dir, "audio", "recording.wav"), audio);
  const pg = openVoicePlayground({
    dir: join(root, "project"),
    globalDir: dir,
    env: {},
    configFile: join(root, "no-config"),
    secretsFile: join(root, "no-secrets"),
    fetchImpl: () => {
      throw Error("Source copies are local and free");
    },
  });
  const global = pg.forScope("global"),
    api = playgroundExtensions(pg);
  try {
    const item = await global.acceptCopy(
      {
        id: "recording",
        kind: "tts",
        title: "Saved narration",
        audioFile: "recording.wav",
        createdAt: new Date().toISOString(),
      },
      [["audioFile", "audio", audio, "recording.wav"]],
    );
    const request = () =>
      api.request("/dubbing/sources?scope=global", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ itemId: item.id, asset: "audio" }),
      });
    const response = await request();
    expect(response.status).toBe(201);
    const { source } = await response.json();
    expect(source.phase).toBe("prepared");
    expect(source.filename).toBe("Saved narration.wav");
    expect(readFileSync(global.dubbingSourcePath(source.id))).toEqual(audio);
    expect((await (await request()).json()).source.id).toBe(source.id);
    await global.deleteItem(item.id);
    expect(readFileSync(global.dubbingSourcePath(source.id))).toEqual(audio);
  } finally {
    pg.close();
    rmSync(root, { recursive: true, force: true });
  }
});
