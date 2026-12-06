import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openSharedArchive } from "../src/voice-playground-archive.mjs";
import { runVoicePlaygroundCli } from "../src/voice-playground-cli.mjs";
import { playgroundExtensions } from "../src/voice-playground-routes.mjs";
import { openVoicePlayground } from "../src/voice-playground.mjs";

const run = async (args, options = {}) => {
  const output = [],
    errors = [];
  const code = await runVoicePlaygroundCli(args, {
    out: (value) => output.push(value),
    err: (value) => errors.push(value),
    ...options,
  });
  return { code, output: output.join("\n"), errors: errors.join("\n") };
};

test("a wall-clock correction cannot extend Dubbing resume's shared wait budget", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dubbing-cli-monotonic-"));
  const checkpoint = join(dir, "run.json");
  const job = { id: "saved", phase: "processing", taskId: "remote" };
  writeFileSync(
    checkpoint,
    JSON.stringify({
      version: 1,
      command: "dubbing submit",
      dubbingId: job.id,
      server: "http://studio.invalid",
      project: dir,
      scope: "project",
      jobs: [],
      items: [],
    }),
  );
  const before = Date.now;
  let aborted = false;
  try {
    const result = await run(["resume", checkpoint, "--wait", "1"], {
      fetchImpl: async (_, { method, signal }) => {
        if (method === "GET") {
          Date.now = () => before() - 10000;
          return Response.json({ job });
        }
        return new Promise((_, reject) => {
          signal.addEventListener(
            "abort",
            () => {
              aborted = true;
              reject(signal.reason);
            },
            { once: true },
          );
        });
      },
    });
    expect(result.code).toBe(1);
    expect(result.errors).toContain("Wait limit reached");
    expect(aborted).toBe(true);
    expect(JSON.parse(readFileSync(checkpoint, "utf8")).dubbingId).toBe(job.id);
  } finally {
    Date.now = before;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an interrupted streamed export preserves the file previously saved at --out", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dubbing-export-interrupted-")),
    out = join(dir, "original.mp3");
  writeFileSync(out, "previous export");
  try {
    const result = await run(
      [
        "items",
        "export",
        "recording",
        "--server",
        "http://studio.invalid",
        "--scope",
        "global",
        "--input",
        JSON.stringify({ format: "source" }),
        "--out",
        out,
      ],
      {
        fetchImpl: async () => {
          let reads = 0;
          return new Response(
            new ReadableStream({
              pull(controller) {
                if (reads++ === 0) controller.enqueue(new TextEncoder().encode("partial"));
                else controller.error(Error("Connection lost"));
              },
            }),
          );
        },
      },
    );
    expect(result.code).toBe(1);
    expect(readFileSync(out, "utf8")).toBe("previous export");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("HTTP retry checkpoints distinguish a canceled preflight from a saved attempt after a lost reply", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dubbing-http-retry-")),
    archive = join(dir, "archive"),
    checkpoint = join(dir, "run.json"),
    store = openSharedArchive(archive);
  store.mutate("dubbing-jobs", (rows) =>
    rows.push({
      id: "saved",
      taskId: "remote",
      phase: "completed",
      settings: {
        provider: "elevenlabs",
        voiceId: "actor",
        sourceLanguage: "en",
        targetLanguage: "vi",
        modelId: "eleven_v3",
      },
      createdAt: new Date().toISOString(),
    }),
  );
  store.close();
  let paid = 0,
    reads = 0,
    aborted = false;
  const entered = Promise.withResolvers(),
    gate = Promise.withResolvers(),
    settled = Promise.withResolvers(),
    disconnected = Promise.withResolvers();
  const pg = openVoicePlayground({
    dir: archive,
    globalDir: join(dir, "global"),
    env: { GENVOICE_API_KEY: "fixture-only" },
    configFile: join(dir, "no-config"),
    secretsFile: join(dir, "no-secrets"),
    pollIntervalMs: 1,
    fetchImpl: async (_, init = {}) => {
      if (init.method === "POST") {
        paid++;
        return Response.json({ task_id: "remote", status: "pending" });
      }
      if (++reads === 1) {
        aborted = init.signal.aborted;
        init.signal.addEventListener("abort", () => (aborted = true), { once: true });
        entered.resolve();
        await gate.promise;
      }
      return Response.json({
        id: "remote",
        status: reads === 1 ? "completed" : "failed",
        provider: "elevenlabs",
        voice_id: "actor",
        source_lang: "en",
        target_lang: "vi",
        updated_at: new Date(Date.UTC(2026, 10, 17, 0, 0, reads)).toISOString(),
      });
    },
  });
  const api = playgroundExtensions(pg),
    server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) => {
        request.signal.addEventListener("abort", () => disconnected.resolve(), { once: true });
        const target = new URL(request.url);
        target.pathname = target.pathname.replace("/api/voice/playground", "");
        return api.fetch(new Request(target, request)).finally(() => settled.resolve());
      },
    });
  const retryArgs = (file, wait) => [
    "dubbing",
    "retry",
    "saved",
    "--server",
    server.url.href,
    "--scope",
    "project",
    "--yes",
    "--wait",
    wait,
    "--checkpoint",
    file,
  ];
  try {
    const pending = run(retryArgs(checkpoint, "1"), { fetchImpl: fetch });
    await entered.promise;
    expect((await pending).code).toBe(1);
    await disconnected.promise;
    gate.resolve();
    await settled.promise;
    await pg.waitForAllJobs();
    expect(paid).toBe(0);
    expect(aborted).toBe(true);

    const unrelated = await pg.retryDubbing("saved");
    await pg.waitForDubbing();
    expect(pg.getDubbing(unrelated.id).phase).toBe("failed");
    const resumed = await run(["resume", checkpoint, "--wait", "5"], { fetchImpl: fetch });
    expect(resumed.code).toBe(1);
    expect(resumed.errors).toContain("No saved Dubbing attempt matches this checkpoint");
    expect(JSON.parse(readFileSync(checkpoint, "utf8")).dubbingId).toBeUndefined();
    expect(paid).toBe(1);

    const lost = join(dir, "lost-reply.json");
    const interrupted = await run(retryArgs(lost, "5"), {
      fetchImpl: async (url, init) => {
        const response = await fetch(url, init);
        if (init?.method === "POST" && new URL(url).pathname.endsWith("/retry") && response.ok) {
          await response.body?.cancel();
          throw Error("Retry reply lost");
        }
        return response;
      },
    });
    expect(interrupted.code).toBe(1);
    expect(interrupted.errors).toContain("Retry reply lost");
    await pg.waitForDubbing();
    const pendingReceipt = JSON.parse(readFileSync(lost, "utf8"));
    expect(pendingReceipt.dubbingId).toBeUndefined();
    const attempt = pg.listDubbing().find((job) => job.requestId === pendingReceipt.id);
    expect(attempt).toBeDefined();
    const observed = await run(["resume", lost, "--wait", "5"], { fetchImpl: fetch });
    expect(observed.code).toBe(1);
    expect(JSON.parse(readFileSync(lost, "utf8")).dubbingId).toBe(attempt.id);
    await expect(pg.retryDubbing("saved", { requestId: pendingReceipt.id })).rejects.toMatchObject({
      status: 409,
    });
    expect(paid).toBe(2);
  } finally {
    gate.resolve();
    await server.stop(true);
    pg.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
