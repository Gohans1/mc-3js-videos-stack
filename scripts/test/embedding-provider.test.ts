import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BudgetError, openBudget } from "../semantic/budget";
import { runIndex } from "../semantic/engine";
import { createEmbedder, EmbeddingError } from "../semantic/model";
import { openIndex } from "../semantic/store";

test("SQLite backup creates an independent resumable snapshot and refuses overwrite", () => {
  const folder = mkdtempSync(join(tmpdir(), "semantic-backup-"));
  const index = openIndex(":memory:");
  try {
    const asset = { key: "a", title: "Rain", text: "Rain" };
    index.stage(asset, "bytes", [{ from: 0, to: 1 }, { from: 1, to: 2 }]);
    index.complete(index.pending("a")[0]!, {
      vector: Array.from({ length: 768 }, (_, i) => (i ? 0 : 1)),
      usage: {},
    });
    const target = join(folder, "snapshot.sqlite");
    index.backup(target);
    expect(() => index.backup(target)).toThrow(/exists/);
    index.remove("a", true);
    const restored = openIndex(target);
    expect(restored.ready()).toEqual(["a"]);
    expect(restored.pending("a")).toHaveLength(1);
    restored.close();
  } finally {
    index.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

test("Gemini request sends normalized multimodal payload, redacts 429 secrets, and parses daily quota metadata", async () => {
  let body: unknown;
  let credential = "";
  let mode: "ok" | "redacted" | "daily" = "ok";
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      credential = request.headers.get("x-goog-api-key") ?? "";
      body = await request.json();
      if (mode === "ok") {
        return Response.json({ embedding: { values: Array.from({ length: 768 }, (_, i) => (i === 1 ? 2 : 0)) } });
      }
      if (mode === "redacted") {
        return Response.json(
          { error: { message: "offline-secret private body", status: "RESOURCE_EXHAUSTED" } },
          { status: 429, headers: { "retry-after": "60" } },
        );
      }
      return Response.json(
        {
          error: {
            message: "offline-secret",
            details: [
              { violations: [{ quotaId: "EmbedContentRequestsPerDayPerProjectPerModel-FreeTier" }] },
              { retryDelay: "3.5s" },
            ],
          },
        },
        { status: 429 },
      );
    },
  });
  try {
    const embed = createEmbedder({ apiKey: "offline-secret", endpoint: String(server.url) });
    const result = await embed([
      { type: "text", text: "short metallic impact" },
      { type: "input_audio", input_audio: { data: "data:audio/mp3;base64,AA==", format: "mp3" } },
    ]);
    expect(result.vector[1]).toBe(1);
    expect(credential).toBe("offline-secret");
    expect(body).toEqual({
      model: "models/gemini-embedding-2",
      outputDimensionality: 768,
      content: {
        parts: [
          { text: "short metallic impact" },
          { inlineData: { mimeType: "audio/mp3", data: "AA==" } },
        ],
      },
    });

    mode = "redacted";
    const err1 = await embed([{ type: "text", text: "rain" }]).catch((e) => e);
    expect([err1.status, err1.retryAfterMs, err1.quotaScope]).toEqual([429, 60000, "unknown"]);
    expect(err1.message).not.toContain("offline-secret");
    expect(err1.message).not.toContain("private body");

    mode = "daily";
    const err2 = await embed([{ type: "text", text: "rain" }]).catch((e) => e);
    expect([err2.quotaScope, err2.retryAfterMs]).toEqual(["day", 3500]);
    expect(err2.message).not.toContain("offline-secret");
  } finally {
    server.stop(true);
  }
});

test("budget reserves before HTTP, retries transient 503, and halts without retrying on daily/deadline limits", async () => {
  const budget = openBudget(":memory:", 2);
  const index = openIndex(":memory:");
  let requests = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      requests++;
      return requests === 1
        ? Response.json({}, { status: 503, headers: { "retry-after": "0" } })
        : Response.json({ embedding: { values: Array.from({ length: 768 }, (_, i) => (i ? 0 : 1)) } });
    },
  });
  try {
    const res = await runIndex([{ key: "a", title: "Rain", text: "rain" }], index, {
      allowApi: true,
      maxRequests: 2,
      deadline: Date.now() + 3000,
      retries: 1,
      embed: createEmbedder({
        apiKey: "offline",
        endpoint: String(server.url),
        beforeRequest: () => budget.reserve(),
      }),
    });
    expect([res.stopped, res.requests, budget.status().used]).toEqual(["complete", 2, 2]);

    const idx2 = openIndex(":memory:");
    let budgetCalls = 0;
    const stopped = await runIndex([{ key: "b", title: "Wind", text: "wind" }], idx2, {
      allowApi: true,
      maxRequests: 10,
      deadline: Date.now() + 3000,
      retries: 2,
      embed: async () => {
        budgetCalls++;
        throw new BudgetError(1, "2026-11-17");
      },
    });
    expect([stopped.stopped, budgetCalls]).toEqual(["daily-limit", 1]);

    for (const quotaScope of ["unknown", "day"] as const) {
      let quotaCalls = 0;
      const q = await runIndex([{ key: "c", title: "Echo", text: "echo" }], idx2, {
        allowApi: true,
        maxRequests: 10,
        deadline: Date.now() + 3000,
        retries: 2,
        embed: async () => {
          quotaCalls++;
          throw new EmbeddingError(429, 60000, "gemini", quotaScope);
        },
      });
      expect(q.stopped).toBe(quotaScope === "day" ? "error" : "time-limit");
      expect(quotaCalls).toBe(1);
    }
    idx2.close();
  } finally {
    index.close();
    budget.close();
    server.stop(true);
  }
});
