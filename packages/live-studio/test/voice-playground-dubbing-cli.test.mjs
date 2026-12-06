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

test("an actual HTTP retry cannot start a paid request after the CLI disconnects during preflight", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dubbing-http-retry-")),
    archive = join(dir, "archive"),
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
    aborted = false,
    enter,
    release,
    settle,
    disconnect;
  const entered = new Promise((resolve) => {
      enter = resolve;
    }),
    gate = new Promise((resolve) => {
      release = resolve;
    }),
    settled = new Promise((resolve) => {
      settle = resolve;
    }),
    disconnected = new Promise((resolve) => {
      disconnect = resolve;
    });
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
        init.signal.addEventListener(
          "abort",
          () => {
            aborted = true;
          },
          { once: true },
        );
        enter();
        await gate;
      }
      return Response.json({
        id: "remote",
        status: reads === 1 ? "completed" : "failed",
        provider: "elevenlabs",
        voice_id: "actor",
        source_lang: "en",
        target_lang: "vi",
      });
    },
  });
  const api = playgroundExtensions(pg),
    server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) => {
        request.signal.addEventListener("abort", () => disconnect(), { once: true });
        const target = new URL(request.url);
        target.pathname = target.pathname.replace("/api/voice/playground", "");
        return api.fetch(new Request(target, request)).finally(() => settle());
      },
    });
  try {
    const pending = run(
      [
        "dubbing",
        "retry",
        "saved",
        "--server",
        server.url.href,
        "--scope",
        "project",
        "--yes",
        "--wait",
        "1",
        "--checkpoint",
        join(dir, "run.json"),
      ],
      { fetchImpl: fetch },
    );
    await entered;
    const result = await pending;
    expect(result.code).toBe(1);
    await disconnected;
    release();
    await settled;
    await pg.waitForAllJobs();
    expect(paid).toBe(0);
    expect(aborted).toBe(true);
  } finally {
    release();
    await server.stop(true);
    pg.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
