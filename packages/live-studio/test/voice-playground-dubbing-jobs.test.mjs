import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openSharedArchive } from "../src/voice-playground-archive.mjs";
import { createDubbingJobs } from "../src/voice-playground-dubbing-jobs.mjs";
import { createDubbingSources } from "../src/voice-playground-dubbing-sources.mjs";

test.each(["failed", "cancelled", "canceled", "expired"])(
  "Dubbing treats %s as a finished cloud task",
  async (status) => {
    const root = mkdtempSync(join(tmpdir(), "dub-terminal-"));
    const store = openSharedArchive(root);
    const data = {
      id: "remote",
      status,
      provider: "minimax",
      voice_id: "narrator",
      source_lang: "en",
      target_lang: "vi",
      detail_error: `Task ${status}`,
    };
    const jobs = createDubbingJobs({ store, request: async () => ({ data }) });
    try {
      expect(await jobs.importObserved(data)).toMatchObject({
        phase: "failed",
        remoteStatus: status,
        error: `Task ${status}`,
      });
    } finally {
      store.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test.each([0, 1])(
  "closing refresh caller %i does not cancel the other Dubbing observer",
  async (index) => {
    const root = mkdtempSync(join(tmpdir(), "dub-refresh-cancel-"));
    const store = openSharedArchive(root);
    const response = Promise.withResolvers();
    const task = {
      id: "cloud",
      status: "pending",
      provider: "minimax",
      voice_id: "narrator",
      source_lang: "en",
      target_lang: "vi",
    };
    const callers = [new AbortController(), new AbortController()];
    const request = async (_, { signal }) => {
      requests++;
      const data = await response.promise;
      signal.throwIfAborted();
      return { data };
    };
    let requests = 0;
    const jobs = createDubbingJobs({ store, request });
    try {
      const job = jobs.adopt(task);
      const pending = callers.map(({ signal }) => jobs.refresh(job.id, { signal }));
      const outcomes = Promise.allSettled(pending);
      callers[index].abort(Error("Caller left"));
      response.resolve({ ...task, status: "failed" });
      const results = await outcomes;
      expect(results[index]).toMatchObject({
        status: "rejected",
        reason: { message: "Caller left" },
      });
      expect(results[1 - index]).toMatchObject({ status: "fulfilled", value: { phase: "failed" } });
      expect(requests).toBe(1);
    } finally {
      response.resolve(task);
      store.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test.each([
  { dispatch: false, phase: "failed", paid: 1 },
  { dispatch: true, phase: "uncertain", paid: 0 },
  { dispatch: undefined, phase: "uncertain", paid: 0 },
])(
  "a crashed Dubbing retry with dispatch=$dispatch recovers as $phase",
  async ({ dispatch, phase, paid }) => {
    const root = mkdtempSync(join(tmpdir(), "dub-retry-dispatch-"));
    const store = openSharedArchive(root);
    const task = {
      id: "cloud",
      status: "failed",
      provider: "minimax",
      voice_id: "narrator",
      source_lang: "en",
      target_lang: "vi",
    };
    let posts = 0;
    const request = async (_, options) => {
      if (options?.method === "POST") {
        posts++;
        throw Object.assign(Error("Fixture rejected payment"), { status: 402 });
      }
      return { data: task };
    };
    try {
      const previous = await createDubbingJobs({ store, request }).importObserved(task);
      store.mutate("dubbing-jobs", (rows) =>
        rows.unshift({
          id: "crashed-retry",
          taskId: task.id,
          phase: "retrying",
          retry: true,
          retryAcknowledged: false,
          retryDispatchStarted: dispatch,
        }),
      );
      const reopened = createDubbingJobs({ store, request });
      expect(reopened.get("crashed-retry").phase).toBe(phase);
      if (paid) expect(await reopened.retry(previous.id)).toMatchObject({ phase: "failed" });
      else await expect(reopened.retry(previous.id)).rejects.toMatchObject({ status: 409 });
      expect(posts).toBe(paid);
    } finally {
      store.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test.each(["init", "chunk", "complete", "owner closes"])(
  "two open Studios charge for a job once (%s)",
  async (scenario) => {
    const root = mkdtempSync(join(tmpdir(), "dub-upload-owner-"));
    const firstStore = openSharedArchive(root);
    const secondStore = openSharedArchive(root);
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    const stopped = scenario === "owner closes";
    const heldPhase = stopped ? "init" : scenario;
    let closed = false;
    const completions = [];
    const sources = createDubbingSources({
      dir: root,
      store: firstStore,
      chunkSize: 4,
      probe: async () => ({ hasAudio: true, hasVideo: false, durationSeconds: 12 }),
    });
    const request =
      (caller) =>
      async (path, init = {}) => {
        const phase = path.split("/").at(-1);
        if (caller === "first" && phase === heldPhase) {
          entered.resolve();
          await release.promise;
          if (closed) throw Error("Studio closed");
        }
        if (phase === "init") return { data: { upload_id: caller, chunk_size: 4 } };
        if (phase === "chunk") return { data: {} };
        if (phase === "complete") {
          completions.push(init.body.get("upload_id"));
          return { data: { task_id: `task_${caller}` } };
        }
        throw Error(`Unexpected Dubbing request ${path}`);
      };
    let pending;
    try {
      const source = await sources.init({ filename: "scene.wav", bytes: 4 });
      await sources.append(source.id, 0, new Blob(["wav!"]));
      await sources.complete(source.id);
      const first = createDubbingJobs({
        store: firstStore,
        sources,
        request: request("first"),
        isClosed: () => closed,
      });
      const job = first.prepare({
        sourceId: source.id,
        sourceLanguage: "en",
        targetLanguage: "vi",
        provider: "minimax",
        voiceId: "narrator",
      });
      pending = first.submit(job.id);
      await entered.promise;
      const second = createDubbingJobs({ store: secondStore, sources, request: request("second") });
      expect(second.get(job.id).phase).toBe(heldPhase === "complete" ? "submitting" : "uploading");
      await expect(second.submit(job.id)).rejects.toMatchObject({ status: 409 });
      closed = stopped;
      release.resolve();
      if (stopped) {
        await expect(pending).rejects.toThrow("Studio closed");
        expect(second.get(job.id).phase).toBe("upload_interrupted");
        await second.submit(job.id);
      } else await pending;
      const owner = stopped ? "second" : "first";
      expect(second.get(job.id)).toMatchObject({ phase: "processing", taskId: `task_${owner}` });
      expect(completions).toEqual([owner]);
    } finally {
      release.resolve();
      await pending?.catch(() => {});
      firstStore.close();
      secondStore.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test("retry refuses history belonging to a different cloud task before charging", async () => {
  const root = mkdtempSync(join(tmpdir(), "dub-retry-mismatched-history-"));
  const store = openSharedArchive(root);
  let paid = 0;
  let historyId = "requested-task";
  const jobs = createDubbingJobs({
    store,
    request: async (_, init = {}) => {
      if (init.method === "POST") paid++;
      return { data: { id: historyId, status: "failed" } };
    },
  });
  try {
    const prior = jobs.adopt({
      id: "requested-task",
      status: "failed",
      provider: "minimax",
      voice_id: "narrator",
      source_lang: "en",
      target_lang: "vi",
    });
    expect((await jobs.refresh(prior.id)).phase).toBe("failed");
    historyId = "different-task";
    await expect(jobs.retry(prior.id)).rejects.toMatchObject({ status: 502 });
    expect(paid).toBe(0);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("import preserves a saved retry when Cloud provides a strictly newer version of the same URL", async () => {
  const root = mkdtempSync(join(tmpdir(), "dub-newer-than-retry-"));
  const store = openSharedArchive(root);
  const task = {
    id: "cloud",
    status: "completed",
    provider: "minimax",
    voice_id: "narrator",
    source_lang: "en",
    target_lang: "vi",
    credits_deducted: 20,
    updated_at: "2026-11-01T10:00:02Z",
    result: { audio_url: "https://cdn.invalid/result.mp3" },
  };
  const original = {
    id: "prior-retry",
    taskId: task.id,
    retry: true,
    phase: "completed",
    itemId: "previous-media",
    remoteStatus: "completed",
    remoteUpdatedAt: "2026-11-01T10:00:01Z",
    creditsDeducted: 20,
    downloads: { result: { url: task.result.audio_url } },
  };
  store.mutate("dubbing-jobs", (rows) => rows.push(original));
  let archives = 0;
  const jobs = createDubbingJobs({
    store,
    archive: async () => {
      archives++;
      return { id: "next-media" };
    },
  });
  try {
    const imported = await jobs.importObserved(task);
    expect(imported).toMatchObject({
      phase: "completed",
      itemId: "next-media",
      creditsDeducted: 20,
    });
    expect(imported.id).not.toBe(original.id);
    expect(jobs.get(original.id).itemId).toBe("previous-media");
    expect((await jobs.importObserved(task)).id).toBe(imported.id);
    expect(archives).toBe(1);
    await expect(
      jobs.importObserved({ ...task, updated_at: "2026-11-01T10:00:00Z" }),
    ).rejects.toMatchObject({ status: 409 });
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test.each(["prepared", "upload_interrupted"])(
  "a %s job only binds a verified task and then cannot submit it again",
  async (phase) => {
    const root = mkdtempSync(join(tmpdir(), "dub-linked-job-"));
    const store = openSharedArchive(root);
    store.mutate("dubbing-jobs", (jobs) =>
      jobs.push({ id: "local", phase, settings: { targetLanguage: "vi" } }),
    );
    let completed = false;
    const jobs = createDubbingJobs({
      store,
      request: async (path) => {
        if (path.endsWith("/incorrect"))
          throw Object.assign(Error("Task not found"), { status: 404 });
        if (path.endsWith("/other"))
          return { data: { id: "other", status: "processing", target_lang: "fr" } };
        return {
          data: {
            id: "linked",
            status: completed ? "completed" : "processing",
            result: { audio_url: "https://fixture.invalid/result.mp3" },
          },
        };
      },
      archive: async () => ({ id: "original-recording" }),
    });
    try {
      await expect(jobs.link("local", "incorrect")).rejects.toMatchObject({ status: 404 });
      await expect(jobs.link("local", "other")).rejects.toMatchObject({ status: 409 });
      expect(jobs.get("local").phase).toBe(phase);
      expect(jobs.get("local").taskId).toBeUndefined();
      await jobs.link("local", "linked");
      expect(jobs.get("local")).toMatchObject({ phase: "processing", taskId: "linked" });
      await expect(jobs.submit("local")).rejects.toMatchObject({ status: 409 });
      completed = true;
      expect(await jobs.refresh("local")).toMatchObject({
        phase: "completed",
        itemId: "original-recording",
        taskId: "linked",
      });
    } finally {
      store.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test("a submitted dubbing survives restart, archives its completed result and preserves the original without another paid completion", async () => {
  const root = mkdtempSync(join(tmpdir(), "dub-jobs-"));
  let store = openSharedArchive(root),
    paid = 0,
    done = false,
    archives = 0;
  const request = async (path, init = {}) => {
    if (path.endsWith("/init")) return { data: { upload_id: "upload_one", chunk_size: 4 } };
    if (path.endsWith("/chunk")) return { data: { received: true } };
    if (path.endsWith("/complete")) {
      paid++;
      expect(init.body.get("source_language")).toBe("en");
      expect(init.body.get("target_language")).toBe("vi");
      expect(init.body.get("voice_id")).toBe("Wise_Woman");
      return { data: { task_id: "task_one", status: "pending" } };
    }
    return {
      data: {
        id: "task_one",
        status: done ? "completed" : "processing",
        progress: done ? 100 : 30,
        credits_deducted: 600,
        result: done
          ? { audio_url: "https://cdn.invalid/dub.mp4", srt_url: "https://cdn.invalid/vi.srt" }
          : undefined,
      },
    };
  };
  const sourcesFor = () =>
    createDubbingSources({
      dir: root,
      store,
      probe: async () => ({ hasAudio: true, hasVideo: true, durationSeconds: 12 }),
      chunkSize: 4,
    });
  const archive = async () => {
    archives++;
    await Bun.write(join(root, "archived.mp4"), "dubbed result");
    return { id: "recording_one" };
  };
  try {
    let sources = sourcesFor(),
      jobs = createDubbingJobs({ store, sources, request, archive });
    const source = await sources.init({ filename: "scene.mp4", bytes: 6 });
    await sources.append(source.id, 0, new Blob(["abcd"]));
    await sources.append(source.id, 1, new Blob(["ef"]));
    await sources.complete(source.id);
    const prepared = jobs.prepare({
      sourceId: source.id,
      sourceLanguage: "en",
      targetLanguage: "vi",
      provider: "minimax",
      voiceId: "Wise_Woman",
      voiceName: "Wise Woman",
    });
    expect(prepared).toMatchObject({ phase: "prepared", estimatedCredits: 600 });
    expect((await jobs.submit(prepared.id)).taskId).toBe("task_one");
    await jobs.refresh(prepared.id);
    store.close();
    store = openSharedArchive(root);
    sources = sourcesFor();
    jobs = createDubbingJobs({ store, sources, request, archive });
    done = true;
    const complete = await jobs.refresh(prepared.id);
    expect(complete).toMatchObject({
      phase: "completed",
      itemId: "recording_one",
      creditsDeducted: 600,
    });
    expect(readFileSync(sources.path(source.id), "utf8")).toBe("abcdef");
    await jobs.refresh(prepared.id);
    expect(archives).toBe(1);
    expect(paid).toBe(1);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a confirmed retry can finish after a dated processing observation when the previous completion was undated", async () => {
  const root = mkdtempSync(join(tmpdir(), "dub-retry-dated-progress-"));
  const store = openSharedArchive(root);
  store.mutate("dubbing-jobs", (jobs) =>
    jobs.push({ id: "old", taskId: "cloud", phase: "failed", settings: {} }),
  );
  let history = { id: "cloud", status: "failed" };
  const jobs = createDubbingJobs({
    store,
    request: async (_, { method = "GET" } = {}) => ({
      data: method === "POST" ? { task_id: "cloud" } : history,
    }),
  });
  try {
    const retry = await jobs.retry("old");
    const processingTime = "2026-12-01T00:01:00Z";
    history = { id: "cloud", status: "processing", updated_at: processingTime };
    expect((await jobs.refresh(retry.id)).phase).toBe("processing");
    for (const updated_at of [undefined, "2026-12-01T00:00:00Z", processingTime]) {
      history = { id: "cloud", status: "failed", updated_at };
      expect((await jobs.refresh(retry.id)).phase).toBe("processing");
    }
    history = { id: "cloud", status: "failed", updated_at: "2026-12-01T00:02:00Z" };
    expect(await jobs.refresh(retry.id)).toMatchObject({ phase: "failed", remoteStatus: "failed" });
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a lost final submission response cannot be resubmitted and can link its existing history task for free recovery", async () => {
  const root = mkdtempSync(join(tmpdir(), "dub-jobs-lost-")),
    store = openSharedArchive(root);
  let paid = 0;
  const sources = createDubbingSources({
    dir: root,
    store,
    probe: async () => ({ hasAudio: true, durationSeconds: 1 }),
    chunkSize: 4,
  });
  const request = async (path) => {
    if (path.endsWith("/init")) return { data: { upload_id: "upload_lost", chunk_size: 4 } };
    if (path.endsWith("/chunk")) return { data: { received: true } };
    if (path.endsWith("/complete")) {
      paid++;
      throw new Error("Response lost");
    }
    return {
      data: {
        id: "existing_task",
        status: "completed",
        credits_deducted: 50,
        result: { audio_url: "https://cdn.invalid/result.mp3" },
      },
    };
  };
  const jobs = createDubbingJobs({
    store,
    sources,
    request,
    archive: async () => ({ id: "recovered_audio" }),
  });
  try {
    const source = await sources.init({ filename: "scene.mp3", bytes: 3 });
    await sources.append(source.id, 0, new Blob(["abc"]));
    await sources.complete(source.id);
    const job = jobs.prepare({
      sourceId: source.id,
      sourceLanguage: "en",
      targetLanguage: "vi",
      provider: "capcut",
      voiceId: "vietnamese_actor",
      voiceLanguage: "vi",
    });
    await expect(jobs.submit(job.id)).rejects.toThrow("Response lost");
    expect(jobs.get(job.id).phase).toBe("uncertain");
    await expect(jobs.submit(job.id)).rejects.toThrow("history");
    expect(await jobs.link(job.id, "existing_task")).toMatchObject({
      phase: "completed",
      itemId: "recovered_audio",
    });
    expect(paid).toBe(1);
    expect(readFileSync(sources.path(source.id), "utf8")).toBe("abc");
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("known CapCut language mismatches are rejected before any native upload or billing", () => {
  const root = mkdtempSync(join(tmpdir(), "dub-jobs-language-")),
    store = openSharedArchive(root);
  const jobs = createDubbingJobs({
    store,
    sources: { get: () => ({ phase: "prepared", durationSeconds: 1 }) },
    request: () => {
      throw new Error("Unexpected network");
    },
  });
  try {
    expect(() =>
      jobs.prepare({
        sourceId: "source",
        sourceLanguage: "en",
        targetLanguage: "vi",
        provider: "capcut",
        voiceId: "actor_en",
        voiceLanguage: "en",
      }),
    ).toThrow("matches");
    expect(jobs.list()).toEqual([]);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("native dubbing completion describes the original WAV source with its actual MIME type", async () => {
  const root = mkdtempSync(join(tmpdir(), "dub-jobs-mime-")),
    store = openSharedArchive(root);
  const sources = createDubbingSources({
    dir: root,
    store,
    probe: async () => ({ hasAudio: true, durationSeconds: 1 }),
    chunkSize: 4,
  });
  let contentType;
  const jobs = createDubbingJobs({
    store,
    sources,
    request: async (path, init) => {
      if (path.endsWith("/init")) return { data: { upload_id: "mime_upload", chunk_size: 4 } };
      if (path.endsWith("/chunk")) return { data: { received: true } };
      contentType = init.body.get("content_type");
      return { data: { task_id: "mime_task" } };
    },
  });
  try {
    const source = await sources.init({ filename: "scene.wav", bytes: 3 });
    await sources.append(source.id, 0, new Blob(["abc"]));
    await sources.complete(source.id);
    await jobs.submit(
      jobs.prepare({
        sourceId: source.id,
        sourceLanguage: "en",
        targetLanguage: "vi",
        provider: "elevenlabs",
        voiceId: "narrator",
      }).id,
    );
    expect(contentType).toMatch(/^audio\/(x-)?wav$/);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("an interrupted chunk upload can continue after restart without repeating confirmed chunks or the paid completion", async () => {
  const root = mkdtempSync(join(tmpdir(), "dub-jobs-upload-restart-"));
  let store = openSharedArchive(root),
    chunks = 0,
    paid = 0,
    failChunk = true;
  const request = async (path) => {
    if (path.endsWith("/init")) return { data: { upload_id: "resume_upload", chunk_size: 3 } };
    if (path.endsWith("/chunk")) {
      chunks++;
      if (failChunk && chunks === 2) throw Error("Network stopped");
      return { data: { received: true } };
    }
    paid++;
    return { data: { task_id: "resume_task" } };
  };
  const setup = () => {
    const sources = createDubbingSources({
      dir: root,
      store,
      probe: async () => ({ hasAudio: true, durationSeconds: 1 }),
      chunkSize: 3,
    });
    return { sources, jobs: createDubbingJobs({ store, sources, request }) };
  };
  try {
    let { sources, jobs } = setup();
    const source = await sources.init({ filename: "scene.mp3", bytes: 6 });
    await sources.append(source.id, 0, new Blob(["abc"]));
    await sources.append(source.id, 1, new Blob(["def"]));
    await sources.complete(source.id);
    const job = jobs.prepare({
      sourceId: source.id,
      sourceLanguage: "en",
      targetLanguage: "vi",
      voiceId: "Wise_Woman",
    });
    await expect(jobs.submit(job.id)).rejects.toThrow("Network stopped");
    expect(jobs.get(job.id).phase).toBe("upload_interrupted");
    store.close();
    store = openSharedArchive(root);
    ({ sources, jobs } = setup());
    failChunk = false;
    expect((await jobs.submit(job.id)).phase).toBe("processing");
    expect(chunks).toBe(3);
    expect(paid).toBe(1);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
test("reopening a process killed before paid completion keeps the upload recoverable", () => {
  const root = mkdtempSync(join(tmpdir(), "dub-jobs-killed-")),
    store = openSharedArchive(root);
  try {
    store.mutate("dubbing-jobs", (rows) =>
      rows.push({ id: "saved", phase: "uploading", upload: { phase: "uploading", uploaded: [0] } }),
    );
    const jobs = createDubbingJobs({ store });
    expect(jobs.get("saved").phase).toBe("upload_interrupted");
    store.mutate("dubbing-jobs", (rows) =>
      rows.push({
        id: "unconfirmed",
        phase: "submitting",
        upload: { phase: "submitting", uploaded: [0] },
      }),
    );
    const reopened = createDubbingJobs({ store });
    expect(reopened.get("unconfirmed").phase).toBe("uncertain");
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
test("documented languages beyond the preferred English and Vietnamese remain available to AI clients", () => {
  const root = mkdtempSync(join(tmpdir(), "dub-jobs-languages-")),
    store = openSharedArchive(root);
  const jobs = createDubbingJobs({
    store,
    sources: { get: () => ({ phase: "prepared", durationSeconds: 1, filename: "scene.wav" }) },
  });
  try {
    expect(
      jobs.prepare({
        sourceId: "source",
        sourceLanguage: "en",
        targetLanguage: "ja",
        provider: "elevenlabs",
        voiceId: "actor",
      }).settings.targetLanguage,
    ).toBe("ja");
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("explicit paid retry creates a separate saved version and never overwrites the original recording or its fee", async () => {
  const root = mkdtempSync(join(tmpdir(), "dub-jobs-retry-")),
    store = openSharedArchive(root);
  let retries = 0;
  store.mutate("dubbing-jobs", (rows) =>
    rows.push({
      id: "original",
      taskId: "existing",
      phase: "completed",
      itemId: "old_recording",
      creditsDeducted: 50,
      estimatedCredits: 50,
      settings: {
        sourceLanguage: "en",
        targetLanguage: "vi",
        provider: "elevenlabs",
        voiceId: "actor",
        modelId: "eleven_v3",
      },
    }),
  );
  const jobs = createDubbingJobs({
    store,
    request: async (path, init = {}) => {
      if (init.method === "POST") {
        retries++;
        return { data: { task_id: "existing", status: "pending" } };
      }
      return {
        data: {
          id: "existing",
          status: "completed",
          updated_at: "2026-11-17T02:00:00Z",
          credits_deducted: 50,
          result: { audio_url: "https://cdn.invalid/retry.mp3" },
        },
      };
    },
    archive: async (_, job) => ({ id: `item_${job.id}` }),
  });
  try {
    const rerun = await jobs.retry("original");
    expect(rerun.id).not.toBe("original");
    expect(rerun.phase).toBe("processing");
    expect(rerun.creditsDeducted).toBeUndefined();
    const completed = await jobs.refresh(rerun.id);
    expect(completed.itemId).not.toBe("old_recording");
    expect(jobs.get("original")).toMatchObject({
      itemId: "old_recording",
      creditsDeducted: 50,
      phase: "completed",
    });
    expect(retries).toBe(1);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
test("two history rows cannot retry the same cloud task at the same time", async () => {
  const root = mkdtempSync(join(tmpdir(), "dub-retry-owner-"));
  const store = openSharedArchive(root);
  const history = Promise.withResolvers();
  let submissions = 0;
  store.mutate("dubbing-jobs", (rows) =>
    rows.push(
      { id: "original", taskId: "task", phase: "completed", settings: {} },
      { id: "completed-retry", taskId: "task", phase: "completed", settings: {} },
    ),
  );
  const jobs = createDubbingJobs({
    store,
    request: async (_, options = {}) => {
      if (options.method !== "POST") return history.promise;
      submissions++;
      return { data: { task_id: "task" } };
    },
  });
  try {
    const pending = Promise.allSettled([jobs.retry("original"), jobs.retry("completed-retry")]);
    history.resolve({ data: { id: "task", status: "completed" } });
    const outcomes = await pending;
    expect(submissions).toBe(1);
    expect(outcomes[1]).toMatchObject({ status: "rejected", reason: { status: 409 } });
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a Dubbing retry keeps its paid result until its interrupted download is archived", async () => {
  const root = mkdtempSync(join(tmpdir(), "dub-retain-paid-result-"));
  const firstStore = openSharedArchive(root);
  const secondStore = openSharedArchive(root);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const archived = [];
  let generation = 1,
    blocked = false,
    pending;
  firstStore.mutate("dubbing-jobs", (rows) =>
    rows.push({
      id: "original",
      taskId: "cloud",
      phase: "completed",
      itemId: "first",
      settings: {},
    }),
  );
  const request = async (_, options = {}) => {
    if (options.method === "POST") {
      generation++;
      return { data: { task_id: "cloud" } };
    }
    return {
      data: {
        id: "cloud",
        status: "completed",
        updated_at: `2026-11-30T16:00:0${generation}Z`,
        result: { audio_url: `https://cdn.invalid/take-${generation}.mp3` },
      },
    };
  };
  const archive = async (history) => {
    if (!blocked) {
      blocked = true;
      entered.resolve();
      await release.promise;
      throw Error("Connection lost");
    }
    archived.push(history.result.audio_url);
    return { id: "second" };
  };
  try {
    const first = createDubbingJobs({ store: firstStore, request, archive });
    const retry = await first.retry("original");
    pending = first.refresh(retry.id);
    await entered.promise;
    const second = createDubbingJobs({ store: secondStore, request, archive });
    await expect(second.retry("original")).rejects.toMatchObject({ status: 409 });
    release.resolve();
    await expect(pending).rejects.toThrow("Connection lost");
    expect(second.get(retry.id).phase).toBe("download_interrupted");
    await expect(second.retry("original")).rejects.toMatchObject({ status: 409 });
    expect(await second.refresh(retry.id)).toMatchObject({ phase: "completed", itemId: "second" });
    expect(archived).toEqual(["https://cdn.invalid/take-2.mp3"]);
    expect((await second.retry("original")).phase).toBe("processing");
    expect(generation).toBe(3);
  } finally {
    release.resolve();
    await pending?.catch(() => {});
    firstStore.close();
    secondStore.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test.each([undefined, 408])(
  "lost retry acknowledgement (%s) cannot mistake the unchanged previous result for a new recording",
  async (httpStatus) => {
    const root = mkdtempSync(join(tmpdir(), "dub-jobs-retry-lost-")),
      store = openSharedArchive(root);
    let archives = 0;
    let posts = 0;
    store.mutate("dubbing-jobs", (rows) =>
      rows.push({
        id: "old",
        taskId: "existing",
        phase: "completed",
        itemId: "old_recording",
        settings: {},
      }),
    );
    const jobs = createDubbingJobs({
      store,
      request: async (_, init = {}) => {
        if (init.method === "POST") {
          posts++;
          throw Object.assign(Error("Lost acknowledgement"), { status: httpStatus });
        }
        return {
          data: {
            id: "existing",
            status: "completed",
            updated_at: "2026-11-17T02:00:00Z",
            result: { audio_url: "https://cdn.invalid/previous.mp3" },
          },
        };
      },
      archive: async () => {
        archives++;
        return { id: "wrong" };
      },
    });
    try {
      const retry = await jobs.retry("old");
      expect(retry.phase).toBe("uncertain");
      expect((await jobs.refresh(retry.id)).phase).toBe("uncertain");
      expect(archives).toBe(0);
      await expect(jobs.retry("old")).rejects.toMatchObject({ status: 409 });
      expect(posts).toBe(1);
      expect(jobs.get("old").itemId).toBe("old_recording");
    } finally {
      store.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test.each([
  "acknowledged",
  "lost acknowledgment",
  "same timestamp",
  "changed fee",
  "changed subtitles",
])("a Dubbing retry requires new result evidence (%s)", async (scenario) => {
  const root = mkdtempSync(join(tmpdir(), "dub-retry-result-"));
  const store = openSharedArchive(root);
  store.mutate("dubbing-jobs", (rows) =>
    rows.push({
      id: "original",
      taskId: "cloud",
      phase: "completed",
      itemId: "first",
      settings: {},
    }),
  );
  const archived = [];
  const acknowledged = scenario !== "lost acknowledgment";
  const sameTime = ["same timestamp", "changed fee", "changed subtitles"].includes(scenario);
  let url = "https://cdn.invalid/original.mp3?signature=old";
  let subtitles = "https://cdn.invalid/before.srt?signature=old";
  let fee = 10;
  let status = "completed";
  const jobs = createDubbingJobs({
    store,
    request: async (_, options = {}) => {
      if (options.method === "POST") {
        if (!acknowledged) throw Error("Lost acknowledgment");
        return { data: { task_id: "cloud" } };
      }
      return {
        data: {
          id: "cloud",
          status,
          result: { audio_url: url, srt_url: subtitles },
          credits_deducted: fee,
          ...(sameTime ? { updated_at: "2026-11-30T10:00:01Z" } : {}),
        },
      };
    },
    archive: async (data) => {
      archived.push(data.result);
      return { id: "second" };
    },
  });
  try {
    const retry = await jobs.retry("original");
    if (scenario === "acknowledged") {
      status = "processing";
      expect((await jobs.refresh(retry.id)).phase).toBe("processing");
      status = "completed";
    }
    url = "https://cdn.invalid/original.mp3?signature=rotated";
    subtitles = "https://cdn.invalid/before.srt?signature=rotated";
    expect((await jobs.refresh(retry.id)).phase).toBe(acknowledged ? "processing" : "uncertain");
    expect(archived).toEqual([]);
    if (scenario === "changed fee") fee = 25;
    else if (scenario === "changed subtitles") subtitles = "https://cdn.invalid/after.srt";
    else url = "https://cdn.invalid/new.mp3";
    expect(await jobs.refresh(retry.id)).toMatchObject({
      phase: "completed",
      itemId: "second",
      creditsDeducted: fee,
    });
    expect(archived).toEqual([{ audio_url: url, srt_url: subtitles }]);
    expect(jobs.get("original").itemId).toBe("first");
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test.each([
  { fee: 10, quote: 10, phase: "processing" },
  { fee: 25, quote: 10, phase: "processing" },
  { fee: 25, quote: 25, phase: "processing" },
  { fee: 25, phase: "processing" },
  { fee: 25, quote: 10, capturedFee: 10, phase: "completed" },
  { fee: 10, quote: 10, missingTime: true, phase: "processing" },
])(
  "a Dubbing retry with fee $fee, quote $quote, captured fee $capturedFee and missing time $missingTime is $phase",
  async ({ fee, quote, capturedFee, missingTime, phase }) => {
    const dir = mkdtempSync(join(tmpdir(), "dub-legacy-first-status-"));
    const store = openSharedArchive(dir);
    const at = "2026-11-29T10:30:00Z";
    store.mutate("dubbing-jobs", (rows) =>
      rows.push(
        {
          id: "retry",
          taskId: "cloud",
          phase: "processing",
          retry: true,
          retryAcknowledged: true,
          previousJobId: "original",
          previousRemoteUpdatedAt: missingTime ? undefined : at,
          estimatedCredits: quote,
          previousCreditsDeducted: capturedFee,
        },
        { id: "original", taskId: "cloud", phase: "failed", creditsDeducted: 10 },
      ),
    );
    const jobs = createDubbingJobs({
      store,
      request: async () => ({
        data: {
          id: "cloud",
          status: "completed",
          updated_at: at,
          credits_deducted: fee,
          result: { audio_url: "https://fixture.invalid/retry.mp3" },
        },
      }),
      archive: async () => ({ id: "new-media" }),
    });
    try {
      const result = await jobs.refresh("retry");
      expect(result.phase).toBe(phase);
      expect(result.itemId).toBe(phase === "completed" ? "new-media" : undefined);
      if (phase === "completed") expect(result.creditsDeducted).toBe(fee);
      expect(jobs.get("original")).toMatchObject({ phase: "failed", creditsDeducted: 10 });
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

test.each(["rejected retry", "older selected job"])(
  "a legacy retry keeps the previous result after a %s",
  async (scenario) => {
    const dir = mkdtempSync(join(tmpdir(), "dub-legacy-predecessor-"));
    const store = openSharedArchive(dir);
    const at = "2026-11-29T10:30:00Z";
    const rejected = scenario === "rejected retry";
    const original = {
      id: "original",
      taskId: "cloud",
      phase: rejected ? "completed" : "failed",
      creditsDeducted: 10,
    };
    const middle = {
      id: "middle",
      taskId: "cloud",
      retry: true,
      previousJobId: original.id,
      ...(rejected
        ? { phase: "failed", retryAcknowledged: false }
        : { phase: "completed", creditsDeducted: 25 }),
    };
    const fee = rejected ? 10 : 25;
    const current = {
      id: "latest",
      taskId: "cloud",
      phase: "processing",
      retry: true,
      retryAcknowledged: true,
      previousJobId: rejected ? middle.id : original.id,
      previousRemoteUpdatedAt: at,
      estimatedCredits: fee,
    };
    store.mutate("dubbing-jobs", (rows) => rows.push(current, middle, original));
    let archived = 0;
    let remote = {
      id: "cloud",
      status: "completed",
      updated_at: at,
      credits_deducted: fee,
      result: { audio_url: "https://fixture.invalid/previous.mp3" },
    };
    const jobs = createDubbingJobs({
      store,
      request: async () => ({ data: remote }),
      archive: async () => {
        archived++;
        return { id: "confirmed" };
      },
    });
    try {
      expect((await jobs.refresh(current.id)).phase).toBe("processing");
      expect(archived).toBe(0);
      remote = { ...remote, updated_at: "2026-11-29T10:30:01Z", credits_deducted: 30 };
      expect(await jobs.refresh(current.id)).toMatchObject({
        phase: "completed",
        creditsDeducted: 30,
        itemId: "confirmed",
      });
      expect(archived).toBe(1);
      expect(jobs.get(original.id).creditsDeducted).toBe(10);
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

test.each(["processing first", "completion first", "completion at the same timestamp"])(
  "overlapping Dubbing refreshes archive the newer completion once (%s)",
  async (order) => {
    const dir = mkdtempSync(join(tmpdir(), "dub-observation-clock-"));
    const first = openSharedArchive(dir);
    const second = openSharedArchive(dir);
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    const processing = { id: "cloud", status: "processing", updated_at: "2026-11-30T10:00:01Z" };
    const completed = {
      id: "cloud",
      status: "completed",
      updated_at:
        order === "completion at the same timestamp"
          ? processing.updated_at
          : "2026-11-30T10:00:02Z",
      result: { audio_url: "https://cdn.invalid/final.mp3" },
    };
    const held = order === "completion first" ? processing : completed;
    const free = order === "completion first" ? completed : processing;
    let archives = 0,
      pending;
    const archive = async () => {
      archives++;
      return { id: "archived" };
    };
    first.mutate("dubbing-jobs", (rows) =>
      rows.push({
        id: "local",
        phase: "processing",
        taskId: "cloud",
        settings: {},
      }),
    );
    const a = createDubbingJobs({
      store: first,
      archive,
      request: async () => ({ data: free }),
    });
    const b = createDubbingJobs({
      store: second,
      archive,
      request: () => {
        entered.resolve();
        return release.promise;
      },
    });
    try {
      pending = b.refresh("local");
      await entered.promise;
      await a.refresh("local");
      release.resolve({ data: held });
      await pending;
      expect(a.get("local")).toMatchObject({ phase: "completed", itemId: "archived" });
      expect(archives).toBe(1);
    } finally {
      release.resolve({ data: held });
      await pending?.catch(() => {});
      first.close();
      second.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

test("malformed provider history cannot become an archived recording", async () => {
  const root = mkdtempSync(join(tmpdir(), "dub-invalid-history-")),
    store = openSharedArchive(root);
  store.mutate("dubbing-jobs", (rows) =>
    rows.push({ id: "saved", taskId: "cloud", phase: "processing", settings: {} }),
  );
  const jobs = createDubbingJobs({
    store,
    request: async () => ({
      data: {
        id: "cloud",
        status: "completed",
        metadata: { voice_name: { bad: "shape" } },
        result: { audio_url: "https://cdn.invalid/result.mp3" },
      },
    }),
    archive: async () => ({ id: "invalid_recording" }),
  });
  try {
    await expect(jobs.refresh("saved")).rejects.toThrow("Invalid Dubbing history");
    expect(jobs.get("saved").itemId).toBeUndefined();
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
