import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  acceptDubbingJob,
  dubbingSnapshot,
  loadCloudDubbingHistory,
  loadDubbingJobs,
  onDubbingNotice,
  stageDubbingUpload,
} from "../app/sound/voice-dubbing-client";
import { wrapPcm16ToWav } from "../src/voice-playground-genvoice.mjs";
import { playgroundExtensions } from "../src/voice-playground-routes.mjs";
import { openVoicePlayground } from "../src/voice-playground.mjs";

test.each([
  ["stable", ["a", "b", "c", "d"], true, [0, 1, 0]],
  ["transient anchor error", ["b", "c", "d"], true, [0, 1, 0, 0, 1]],
  ["failed reconciliation", null, true, [0, 1, 0, 0]],
  ["persistent anchor error", ["a", "b", "c", "d"], false, [0, 1, 0, 0]],
])(
  "Cloud history preserves page boundaries and accounts for unavailable pages (%s)",
  async (scenario, expected, verified, expectedRequests) => {
    const initial = ["a", "b", "c", "d"];
    const removed = ["b", "c", "d"];
    const originalFetch = globalThis.fetch;
    const signal = new AbortController().signal;
    const requests = [];
    let appending = false,
      anchorReads = 0;
    try {
      globalThis.fetch = async (url) => {
        const input = url instanceof Request ? url.url : url;
        const page = Number(new URL(input, "http://fixture").searchParams.get("page"));
        requests.push(page);
        if (appending && page === 0) {
          anchorReads++;
          const unavailable =
            (scenario === "transient anchor error" && anchorReads === 1) ||
            (scenario === "failed reconciliation" && anchorReads === 2) ||
            scenario === "persistent anchor error";
          if (unavailable)
            return Response.json({ error: "History temporarily unavailable" }, { status: 503 });
        }
        const rows =
          appending && ["transient anchor error", "failed reconciliation"].includes(scenario)
            ? removed
            : initial;
        return Response.json({
          tasks: rows.slice(page * 2, page * 2 + 2).map((id) => ({ id })),
          hasMore: (page + 1) * 2 < rows.length,
        });
      };
      const { history } = await loadCloudDubbingHistory(
        "project",
        { kind: "refresh", through: 0 },
        signal,
      );
      appending = true;
      const next = loadCloudDubbingHistory(
        "project",
        { kind: "append", previous: history },
        signal,
      );
      if (expected) {
        const { history: result } = await next;
        expect(result.tasks.map((task) => task.id)).toEqual(expected);
        expect(result.verified).toBe(verified);
        expect(result.hasMore).toBe(false);
      } else {
        await expect(next).rejects.toThrow("History temporarily unavailable");
      }
      expect(history.tasks.map((task) => task.id)).toEqual(["a", "b"]);
      expect(history.hasMore).toBe(true);
      expect(requests).toEqual(expectedRequests);
    } finally {
      globalThis.fetch = originalFetch;
    }
  },
);

test("Dubbing job updates follow the saved revision when the server clock moves backward", () => {
  const fixture = { id: "clock-change", createdAt: "2026-11-30T08:00:00Z" };
  const read = () => dubbingSnapshot().jobs.find((job) => job.id === fixture.id);
  acceptDubbingJob(
    { ...fixture, updatedAt: "2026-11-30T08:01:00Z", stateRevision: 1, phase: "prepared" },
    false,
  );
  acceptDubbingJob(
    { ...fixture, updatedAt: "2026-11-30T07:59:00Z", stateRevision: 3, phase: "failed" },
    false,
  );
  expect(read()).toMatchObject({ phase: "failed", stateRevision: 3 });
  acceptDubbingJob(
    { ...fixture, updatedAt: "2026-11-30T08:02:00Z", stateRevision: 2, phase: "processing" },
    false,
  );
  expect(read()).toMatchObject({ phase: "failed", stateRevision: 3 });
});

test("a Dubbing list keeps live revisions and announces fetched completions once", async () => {
  const initial = {
    phase: "processing",
    createdAt: "2026-11-30T10:00:00Z",
    updatedAt: "2026-11-30T10:00:00Z",
    stateRevision: 1,
    settings: { targetLanguage: "vi" },
  };
  const live = { ...initial, id: "live-revision" };
  const observed = { ...initial, id: "fetched-completion" };
  const projected = { ...initial, id: "live-projection", phase: "failed" };
  acceptDubbingJob(live, false);
  acceptDubbingJob(observed, false);
  acceptDubbingJob(projected, false);
  const response = Promise.withResolvers();
  const before = globalThis.fetch;
  const received = [];
  const unsubscribe = onDubbingNotice((message) => received.push(message));
  const freshJobs = [
    { ...observed, stateRevision: 2, phase: "completed", itemId: "recording" },
    { ...live, stateRevision: 2, phase: "failed" },
    projected,
  ];
  try {
    globalThis.fetch = async () => response.promise;
    const pending = loadDubbingJobs();
    acceptDubbingJob({ ...live, stateRevision: 3, progress: 75 });
    acceptDubbingJob({ ...projected, phase: "unavailable" });
    response.resolve(Response.json({ jobs: freshJobs }));
    await pending;
    const read = (id) => dubbingSnapshot().jobs.find((job) => job.id === id);
    expect(read(live.id)).toMatchObject({ phase: "processing", stateRevision: 3, progress: 75 });
    expect(read(projected.id)).toMatchObject({ phase: "unavailable", stateRevision: 1 });
    expect(read(observed.id)).toMatchObject({ phase: "completed", itemId: "recording" });
    expect(received).toEqual(["Dubbing ready: Recording → vi. Open it in Jobs."]);
    globalThis.fetch = async () =>
      Response.json({
        jobs: freshJobs.map((row) =>
          row.id === projected.id ? { ...row, phase: "superseded" } : row,
        ),
      });
    await loadDubbingJobs();
    expect(read(projected.id)).toMatchObject({ phase: "superseded", stateRevision: 1 });
    expect(received).toHaveLength(1);
  } finally {
    globalThis.fetch = before;
    unsubscribe();
  }
});

test("browser Dubbing upload resumes a lost acknowledgement from the server's confirmed chunks without generating", async () => {
  const root = mkdtempSync(join(tmpdir(), "dubbing-browser-upload-"));
  const pg = openVoicePlayground({
      dir: root,
      env: {},
      configFile: join(root, "no-config"),
      secretsFile: join(root, "no-secrets"),
      fetchImpl: () => {
        throw Error("Staging must not use GenVoice");
      },
    }),
    api = playgroundExtensions(pg);
  const file = new File([wrapPcm16ToWav(Buffer.alloc(16000 * 2 * 0.4), 16000)], " scene.wav", {
    lastModified: 123,
  });
  let saved,
    lost = false,
    chunkRequests = 0;
  const transport = async (path, init) => {
    const response = await api.request(path.replace("/api/voice/playground", ""), init);
    if (path.includes("/chunks/")) {
      chunkRequests++;
      if (!lost) {
        lost = true;
        throw Error("Disconnected after server saved the chunk");
      }
    }
    return response;
  };
  try {
    await expect(
      stageDubbingUpload(file, "project", {
        fetchImpl: transport,
        onProgress: (source) => {
          saved = source;
        },
      }),
    ).rejects.toThrow("Disconnected");
    expect(saved.id).toBeTruthy();
    const differentBytes = new Uint8Array(await file.arrayBuffer());
    differentBytes[differentBytes.length - 1] = 1;
    const different = new File([differentBytes], file.name, { lastModified: file.lastModified });
    await expect(
      stageDubbingUpload(different, "project", { fetchImpl: transport, sourceId: saved.id }),
    ).rejects.toThrow("same original");
    const source = await stageDubbingUpload(file, "project", {
      fetchImpl: transport,
      sourceId: saved.id,
    });
    expect(source.phase).toBe("prepared");
    expect(chunkRequests).toBe(1);
    expect(readFileSync(pg.dubbingSourcePath(source.id))).toEqual(
      Buffer.from(await file.arrayBuffer()),
    );
    await expect(
      stageDubbingUpload(different, "project", { fetchImpl: transport, sourceId: saved.id }),
    ).rejects.toThrow("same original");
    expect(pg.listDubbing()).toEqual([]);
  } finally {
    pg.close();
    rmSync(root, { recursive: true, force: true });
  }
});
