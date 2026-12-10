import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  downloadBytes,
  getJson,
  HttpError,
  searchSketchfabPages,
  stockSketchfabEntry,
} from "../real-asset/get-json";

const answer = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, statusText: status === 200 ? "OK" : "Not Found" });

test("a source that hangs once is asked again and its answer is returned", async () => {
  let asked = 0;
  const flaky = async () => {
    asked += 1;
    if (asked === 1) throw new DOMException("The operation timed out.", "TimeoutError");
    return answer({ name: "barrel" });
  };
  expect(await getJson("https://api.sketchfab.com/v3/models/abc", {}, flaky)).toEqual({
    name: "barrel",
  });
  expect(asked).toBe(2);
});

test("a source that never answers is named, with the shelf as the way on", async () => {
  const dead = async () => {
    throw new DOMException("The operation timed out.", "TimeoutError");
  };
  const failure = getJson("https://api.sketchfab.com/v3/search?q=barrel", {}, dead);
  await expect(failure).rejects.toThrow("api.sketchfab.com did not answer");
  await expect(failure).rejects.toThrow("bun run real-asset shelf");
});

test("an answered error is reported at once, without asking again", async () => {
  let asked = 0;
  const missing = async () => {
    asked += 1;
    return answer({}, 404);
  };
  const failure = getJson("https://api.polyhaven.com/info/nope", {}, missing);
  await expect(failure).rejects.toBeInstanceOf(HttpError);
  expect(asked).toBe(1);
});

test("transient HTTP 504/502/503/429 responses retry and succeed when a later attempt returns 200", async () => {
  for (const status of [504, 502, 503, 429]) {
    let asked = 0;
    const flaky = async () => {
      asked += 1;
      if (asked === 1) return answer({}, status);
      return answer({ ok: true, status });
    };
    expect(await getJson("https://api.sketchfab.com/v3/search?q=mailbox", {}, flaky)).toEqual({
      ok: true,
      status,
    });
    expect(asked).toBe(2);
  }
});

test("downloadBytes retries transient 503/network/truncated failures while failing immediately on 404", async () => {
  let transientCalls = 0;
  const payload = new Uint8Array([1, 2, 3, 4]);
  const flaky503 = async () => {
    transientCalls += 1;
    if (transientCalls === 1) return answer({}, 503);
    return new Response(payload, { status: 200 });
  };
  expect(await downloadBytes("https://example.com/a.glb", { ask: flaky503, retryDelayMs: 0 })).toEqual(
    payload,
  );
  expect(transientCalls).toBe(2);

  let sizeCalls = 0;
  const truncated = async () => {
    sizeCalls += 1;
    return new Response(sizeCalls === 1 ? new Uint8Array([1, 2]) : payload, { status: 200 });
  };
  expect(
    await downloadBytes("https://example.com/b.glb", { size: 4, ask: truncated, retryDelayMs: 0 }),
  ).toEqual(payload);
  expect(sizeCalls).toBe(2);

  let notFoundCalls = 0;
  const missing = async () => {
    notFoundCalls += 1;
    return answer({}, 404);
  };
  await expect(
    downloadBytes("https://example.com/missing.glb", { ask: missing, retryDelayMs: 0 }),
  ).rejects.toThrow("download failed (404)");
  expect(notFoundCalls).toBe(1);
});

test("stockSketchfabEntry skips remote Sketchfab calls when prefetched metadata is supplied", async () => {
  const shelfDir = mkdtempSync(join(tmpdir(), "sf-shelf-"));
  try {
    const glb = join(shelfDir, "sketchfab", "abc123.glb");
    mkdirSync(join(shelfDir, "sketchfab"), { recursive: true });
    writeFileSync(glb, new Uint8Array(1024));
    let apiCalls = 0;
    let dlCalls = 0;
    const entry = await stockSketchfabEntry("abc123", false, {
      shelfDir,
      sfLicenses: ["cc0", "by", "by-sa"],
      sketchfab: async () => {
        apiCalls += 1;
        throw new Error("unexpected network call");
      },
      shelve: async () => {
        dlCalls += 1;
        return glb;
      },
      prefetched: {
        m: {
          name: "Mailbox",
          license: { slug: "by", fullName: "CC BY 4.0", url: "https://creativecommons.org/licenses/by/4.0/" },
          categories: [{ name: "Props" }],
          tags: [{ name: "mailbox" }],
          faceCount: 500,
          user: { displayName: "Maker" },
          viewerUrl: "https://sketchfab.com/3d-models/abc123",
        },
        dl: { glb: { url: "https://cdn.example.com/abc123.glb", size: 1024 } },
      },
    });
    expect(apiCalls).toBe(0);
    expect(dlCalls).toBe(0);
    expect(entry).toMatchObject({
      id: "sketchfab:abc123",
      name: "Mailbox",
      author: "Maker",
      license: "CC BY 4.0",
      files: ["sketchfab/abc123.glb"],
    });
  } finally {
    rmSync(shelfDir, { recursive: true, force: true });
  }
});

test("searchSketchfabPages defaults to cc0+by, adds by-sa only with allowShareAlike, and survives partial failure", async () => {
  const defaultPaths: string[] = [];
  const warnings: string[] = [];
  const rows = await searchSketchfabPages("mailbox", 4, {
    fetchPage: async (path) => {
      defaultPaths.push(path);
      if (path.includes("license=by")) throw new Error("504 Gateway Time-out");
      return { results: [{ uid: "u1", name: "Box", license: { label: "CC0" } }] };
    },
    pickPicture: () => undefined,
    warn: (m) => warnings.push(m),
  });
  expect(defaultPaths.some((p) => p.includes("license=by-sa"))).toBe(false);
  expect(rows.map((r) => r.id)).toEqual(["sketchfab:u1"]);
  expect(warnings).toHaveLength(1);

  const saPaths: string[] = [];
  await searchSketchfabPages("mailbox", 4, {
    allowShareAlike: true,
    fetchPage: async (path) => {
      saPaths.push(path);
      return { results: [] };
    },
    pickPicture: () => undefined,
  });
  expect(saPaths.some((p) => p.includes("license=by-sa"))).toBe(true);

  await expect(
    searchSketchfabPages("mailbox", 4, {
      fetchPage: async () => {
        throw new Error("all timed out");
      },
      pickPicture: () => undefined,
      warn: () => {},
    }),
  ).rejects.toThrow("all timed out");
});
