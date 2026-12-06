import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

import { downloadDubbingFile } from "../src/voice-playground-dubbing-download.mjs";
import { wrapPcm16ToWav } from "../src/voice-playground-genvoice.mjs";

const directUrlHash = (url) => createHash("sha256").update(url).digest("hex");

test.each(["same destination", "changed destination", "legacy checkpoint"])(
  "range requests only target their checkpointed redirect resource (%s)",
  async (scenario) => {
    const root = mkdtempSync(join(tmpdir(), "dub-redirect-range-"));
    const destination = join(root, "result.wav");
    const url = "https://cdn.invalid/result.wav";
    const original = "https://storage.invalid/original.wav?token=original-test-token";
    const replacement = "https://storage.invalid/replacement.wav?token=replacement-test-token";
    const first = wrapPcm16ToWav(Buffer.alloc(16000, 1), 16000);
    const next = wrapPcm16ToWav(Buffer.alloc(16000, 2), 16000);
    const prefix = 4000;
    const requests = [];
    let checkpoint,
      interrupted = true;
    const changed = scenario === "changed destination";
    const options = {
      url,
      destination,
      maxBytes: first.length,
      checkUrl: async () => {},
      save: async (value) => {
        checkpoint = value;
      },
      fetchImpl: async (target, { headers }) => {
        requests.push([target, headers.Range]);
        if (target === url)
          return new Response(null, {
            status: 302,
            headers: { Location: !interrupted && changed ? replacement : original },
          });
        const bytes = target === original ? first : next;
        return headers.Range
          ? new Response(bytes.subarray(prefix), {
              status: 206,
              headers: {
                ETag: '"1"',
                "Content-Range": `bytes ${prefix}-${bytes.length - 1}/${bytes.length}`,
              },
            })
          : new Response(interrupted ? bytes.subarray(0, prefix) : bytes, {
              headers: { ETag: '"1"', "Content-Length": String(bytes.length) },
            });
      },
    };
    try {
      await expect(downloadDubbingFile(options)).rejects.toThrow("incomplete");
      expect(checkpoint.bytes).toBe(prefix);
      expect(JSON.stringify(checkpoint)).not.toContain("original-test-token");
      if (scenario === "legacy checkpoint") delete checkpoint.effectiveUrlHash;
      interrupted = false;
      await downloadDubbingFile({ ...options, checkpoint });
      expect(requests.slice(2)).toEqual([
        [url, undefined],
        [
          changed ? replacement : original,
          scenario === "same destination" ? "bytes=4000-" : undefined,
        ],
      ]);
      expect(readFileSync(destination)).toEqual(changed ? next : first);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test("a gzip-encoded response is validated using the decoded bytes", async () => {
  const root = mkdtempSync(join(tmpdir(), "dub-gzip-"));
  const destination = join(root, "subtitles.srt");
  const subtitles = "1\n00:00:00,000 --> 00:00:01,000\nTranslation\n".repeat(40);
  const encoded = gzipSync(subtitles);
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () =>
      new Response(encoded, {
        headers: {
          "Content-Encoding": "gzip",
          "Content-Length": String(encoded.length),
          ETag: '"compressed"',
        },
      }),
  });
  let checkpoint;
  try {
    const result = await downloadDubbingFile({
      url: server.url.href,
      destination,
      maxBytes: 8192,
      checkUrl: async () => {},
      fetchImpl: fetch,
      signal: AbortSignal.timeout(10000),
      save: (saved) => {
        checkpoint = saved;
      },
    });
    expect(result.bytes).toBe(Buffer.byteLength(subtitles));
    expect(readFileSync(destination, "utf8")).toBe(subtitles);
    expect(checkpoint.etag).toBeNull();
  } finally {
    server.stop(true);
    rmSync(root, { recursive: true, force: true });
  }
});

test("an interrupted result resumes the same entity into its saved file without buffering the whole media", async () => {
  const root = mkdtempSync(join(tmpdir(), "dub-download-")),
    destination = join(root, "result.mp4");
  let checkpoint = {},
    requests = 0;
  const fetchImpl = async (url, init) => {
    requests++;
    if (requests === 1) {
      let reads = 0;
      return new Response(
        new ReadableStream({
          pull(c) {
            if (reads++ === 0) c.enqueue(new TextEncoder().encode("abc"));
            else c.error(new Error("Connection lost"));
          },
        }),
        { headers: { ETag: '"same"', "Content-Length": "6" } },
      );
    }
    expect(init.headers.Range).toBe("bytes=3-");
    expect(init.headers["If-Range"]).toBe('"same"');
    return new Response("def", {
      status: 206,
      headers: { ETag: '"same"', "Content-Range": "bytes 3-5/6", "Content-Length": "3" },
    });
  };
  const options = {
    url: "https://cdn.invalid/result.mp4",
    destination,
    maxBytes: 20,
    fetchImpl,
    checkUrl: async () => {},
    save: async (next) => {
      checkpoint = next;
    },
  };
  try {
    await expect(downloadDubbingFile({ ...options, checkpoint })).rejects.toThrow(
      "Connection lost",
    );
    expect(existsSync(destination)).toBe(false);
    expect(readFileSync(`${destination}.part`, "utf8")).toBe("abc");
    const result = await downloadDubbingFile({ ...options, checkpoint });
    expect(result.bytes).toBe(6);
    expect(readFileSync(destination, "utf8")).toBe("abcdef");
    expect(checkpoint.phase).toBe("completed");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a server returning a changed full entity replaces the partial file instead of joining incompatible media", async () => {
  const root = mkdtempSync(join(tmpdir(), "dub-download-new-")),
    destination = join(root, "result.mp4");
  writeFileSync(`${destination}.part`, "old");
  try {
    await downloadDubbingFile({
      url: "https://cdn.invalid/file",
      destination,
      maxBytes: 20,
      checkpoint: { url: "https://cdn.invalid/file", etag: '"old"', bytes: 3 },
      checkUrl: async () => {},
      fetchImpl: async (_, { headers }) => {
        expect(headers.Range).toBeUndefined();
        return new Response("replacement", { headers: { ETag: '"new"' } });
      },
      save: async () => {},
    });
    expect(readFileSync(destination, "utf8")).toBe("replacement");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the new entity checkpoint cannot authorize bytes from the previous partial", async () => {
  const root = mkdtempSync(join(tmpdir(), "dub-download-checkpoint-order-"));
  const destination = join(root, "result.mp4");
  const url = "https://cdn.invalid/result.mp4";
  const oldPartial = { url, phase: "interrupted", etag: '"v1"', bytes: 3, total: 6 };
  let checkpoint = oldPartial;
  writeFileSync(`${destination}.part`, "OLD");
  try {
    await expect(
      downloadDubbingFile({
        url,
        destination,
        checkpoint,
        maxBytes: 20,
        checkUrl: async () => {},
        fetchImpl: async () =>
          new Response("NEWBBB", { headers: { ETag: '"v2"', "Content-Length": "6" } }),
        save: async (saved) => {
          checkpoint = saved;
          expect(readFileSync(`${destination}.part`, "utf8")).toBe("");
          throw Error("Interrupted after saving new entity");
        },
      }),
    ).rejects.toThrow("Interrupted after saving new entity");
    expect(checkpoint.etag).toBe('"v2"');
    await downloadDubbingFile({
      url,
      destination,
      checkpoint,
      maxBytes: 20,
      checkUrl: async () => {},
      fetchImpl: async (_, { headers }) => {
        expect(headers.Range).toBeUndefined();
        return new Response("NEWBBB", { headers: { ETag: '"v2"', "Content-Length": "6" } });
      },
    });
    expect(readFileSync(destination, "utf8")).toBe("NEWBBB");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test.each([false, true])(
  "a zero-byte checkpoint trusts the file only after initialization (%s)",
  async (partInitialized) => {
    const root = mkdtempSync(join(tmpdir(), "dub-download-prefix-"));
    const destination = join(root, "result.mp4");
    const url = "https://cdn.invalid/result.mp4";
    writeFileSync(`${destination}.part`, partInitialized ? "NEW" : "OLD");
    try {
      await downloadDubbingFile({
        url,
        destination,
        maxBytes: 20,
        checkpoint: {
          url,
          effectiveUrlHash: directUrlHash(url),
          phase: "downloading",
          etag: '"v2"',
          bytes: 0,
          ...(partInitialized && { partInitialized }),
        },
        checkUrl: async () => {},
        fetchImpl: async (_, { headers }) => {
          expect(headers.Range).toBe(partInitialized ? "bytes=3-" : undefined);
          return partInitialized
            ? new Response("BBB", {
                status: 206,
                headers: { ETag: '"v2"', "Content-Range": "bytes 3-5/6" },
              })
            : new Response("NEWBBB", { headers: { ETag: '"v2"', "Content-Length": "6" } });
        },
      });
      expect(readFileSync(destination, "utf8")).toBe("NEWBBB");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test("an oversized streamed result cannot replace an existing output, and redirects are checked before fetching their targets", async () => {
  const root = mkdtempSync(join(tmpdir(), "dub-download-limits-")),
    destination = join(root, "result.mp4");
  writeFileSync(destination, "previous");
  try {
    await expect(
      downloadDubbingFile({
        url: "https://cdn.invalid/file",
        destination,
        maxBytes: 4,
        checkUrl: async () => {},
        fetchImpl: async () => new Response("oversized"),
        save: async () => {},
      }),
    ).rejects.toThrow("limit");
    expect(readFileSync(destination, "utf8")).toBe("previous");
    let fetches = 0;
    await expect(
      downloadDubbingFile({
        url: "https://cdn.invalid/file",
        destination,
        maxBytes: 4,
        checkUrl: async (url) => {
          if (url.includes("127.0.0.1")) throw new Error("Private target");
        },
        fetchImpl: async () => {
          fetches++;
          return new Response(null, {
            status: 302,
            headers: { location: "http://127.0.0.1/private" },
          });
        },
        save: async () => {},
      }),
    ).rejects.toThrow("Private target");
    expect(fetches).toBe(1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a fully received partial left before a crash recovers from HTTP416 with one free full download", async () => {
  const root = mkdtempSync(join(tmpdir(), "dub-full-part-")),
    destination = join(root, "result.mp4");
  const url = "https://cdn.invalid/result.mp4";
  writeFileSync(`${destination}.part`, "abcdef");
  let requests = 0;
  try {
    const result = await downloadDubbingFile({
      url,
      destination,
      maxBytes: 20,
      checkpoint: { url, effectiveUrlHash: directUrlHash(url), etag: '"same"', bytes: 6 },
      checkUrl: async () => {},
      fetchImpl: async (_, init) => {
        requests++;
        if (init.headers.Range)
          return new Response(null, { status: 416, headers: { "Content-Range": "bytes */6" } });
        return new Response("abcdef", { headers: { ETag: '"same"', "Content-Length": "6" } });
      },
    });
    expect(result.bytes).toBe(6);
    expect(readFileSync(destination, "utf8")).toBe("abcdef");
    expect(requests).toBe(2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test("a mismatched resumed range never changes the partial or existing completed media", async () => {
  const root = mkdtempSync(join(tmpdir(), "dub-bad-range-")),
    destination = join(root, "result.mp4");
  const url = "https://cdn.invalid/result.mp4";
  writeFileSync(`${destination}.part`, "abc");
  writeFileSync(destination, "previous");
  try {
    await expect(
      downloadDubbingFile({
        url,
        destination,
        maxBytes: 20,
        checkpoint: { url, effectiveUrlHash: directUrlHash(url), etag: '"same"', bytes: 3 },
        checkUrl: async () => {},
        fetchImpl: async () =>
          new Response("def", {
            status: 206,
            headers: { ETag: '"same"', "Content-Range": "bytes 2-4/6" },
          }),
      }),
    ).rejects.toThrow("invalid partial range");
    expect(readFileSync(`${destination}.part`, "utf8")).toBe("abc");
    expect(readFileSync(destination, "utf8")).toBe("previous");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test.each(["content-length", "stream"])(
  "an overlong partial response preserves the saved file and trusted prefix (%s)",
  async (framing) => {
    const root = mkdtempSync(join(tmpdir(), "dub-range-overrun-"));
    const destination = join(root, "result.wav");
    const url = "https://cdn.invalid/result.wav";
    const etag = '"same"';
    const headers = { ETag: etag, "Content-Range": "bytes 3-4/8" };
    if (framing === "content-length") headers["Content-Length"] = "5";
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(Buffer.from("de"));
        controller.enqueue(Buffer.from("XXX"));
        controller.close();
      },
    });
    writeFileSync(`${destination}.part`, "abc");
    writeFileSync(destination, "previous");
    let checkpoint;
    const options = {
      url,
      destination,
      maxBytes: 20,
      checkpoint: { url, effectiveUrlHash: directUrlHash(url), etag, bytes: 3 },
      checkUrl: async () => {},
      save: async (next) => {
        checkpoint = next;
      },
    };
    try {
      await expect(
        downloadDubbingFile({
          ...options,
          fetchImpl: async () => new Response(body, { status: 206, headers }),
        }),
      ).rejects.toThrow(/partial range/);
      expect(readFileSync(`${destination}.part`, "utf8")).toBe("abc");
      expect(readFileSync(destination, "utf8")).toBe("previous");
      if (framing === "stream")
        expect(checkpoint).toMatchObject({ phase: "interrupted", bytes: 3 });
      else expect(checkpoint).toBeUndefined();
      await downloadDubbingFile({
        ...options,
        checkpoint: checkpoint ?? options.checkpoint,
        fetchImpl: async (_, { headers }) => {
          expect(headers.Range).toBe("bytes=3-");
          return new Response("defgh", {
            status: 206,
            headers: { ETag: etag, "Content-Range": "bytes 3-7/8", "Content-Length": "5" },
          });
        },
      });
      expect(readFileSync(destination, "utf8")).toBe("abcdefgh");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test.each([false, true])(
  "a resumed result only appends bytes with a matching modification date (changed: %s)",
  async (changed) => {
    const root = mkdtempSync(join(tmpdir(), "dub-date-validator-"));
    const destination = join(root, "result.wav");
    const url = "https://cdn.invalid/result.wav";
    const lastModified = "Sun, 29 Nov 2026 00:00:00 GMT";
    const remoteDate = changed ? "Mon, 30 Nov 2026 00:00:00 GMT" : lastModified;
    const requests = [];
    let checkpoint;
    try {
      await expect(
        downloadDubbingFile({
          url,
          destination,
          maxBytes: 20,
          checkUrl: async () => {},
          save: async (value) => {
            checkpoint = value;
          },
          fetchImpl: async () =>
            new Response("abc", {
              headers: {
                Date: "Sun, 29 Nov 2026 00:02:00 GMT",
                "Last-Modified": lastModified,
                "Content-Length": "6",
              },
            }),
        }),
      ).rejects.toThrow("incomplete");
      await downloadDubbingFile({
        url,
        destination,
        maxBytes: 20,
        checkpoint,
        checkUrl: async () => {},
        fetchImpl: async (_, { headers }) => {
          requests.push(headers["If-Range"]);
          return headers.Range
            ? new Response("def", {
                status: 206,
                headers: { "Last-Modified": remoteDate, "Content-Range": "bytes 3-5/6" },
              })
            : new Response("uvwxyz", { headers: { "Last-Modified": remoteDate } });
        },
      });
      expect(readFileSync(destination, "utf8")).toBe(changed ? "uvwxyz" : "abcdef");
      expect(requests).toEqual(changed ? [lastModified, undefined] : [lastModified]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test.each([
  ["same second", { Date: "Mon, 30 Nov 2026 12:00:00 GMT" }],
  ["no response date", {}],
  ["weak tag", { Date: "Mon, 30 Nov 2026 12:02:00 GMT", ETag: 'W/"same"' }],
  ["malformed tag", { Date: "Mon, 30 Nov 2026 12:02:00 GMT", ETag: "same" }],
  ["legacy checkpoint", { Date: "Mon, 30 Nov 2026 12:02:00 GMT" }],
])(
  "a weak or unverified validator cannot splice different recordings (%s)",
  async (scenario, metadata) => {
    const root = mkdtempSync(join(tmpdir(), "dub-weak-validator-"));
    const destination = join(root, "result.wav");
    const url = "https://cdn.invalid/result.wav";
    const original = wrapPcm16ToWav(Buffer.alloc(16000, 1), 16000);
    const updated = wrapPcm16ToWav(Buffer.alloc(16000, 2), 16000);
    const prefix = 4000;
    let checkpoint;
    const requests = [];
    const options = {
      url,
      destination,
      maxBytes: original.length,
      checkUrl: async () => {},
      save: async (value) => {
        checkpoint = value;
      },
      fetchImpl: async (_, { headers }) => {
        requests.push(headers.Range);
        const first = requests.length === 1;
        const responseHeaders = {
          ...metadata,
          "Last-Modified": "Mon, 30 Nov 2026 12:00:00 GMT",
        };
        return headers.Range
          ? new Response(updated.subarray(prefix), {
              status: 206,
              headers: {
                ...responseHeaders,
                "Content-Range": `bytes ${prefix}-${updated.length - 1}/${updated.length}`,
              },
            })
          : new Response(first ? original.subarray(0, prefix) : updated, {
              headers: { ...responseHeaders, "Content-Length": String(updated.length) },
            });
      },
    };
    try {
      await expect(downloadDubbingFile(options)).rejects.toThrow("incomplete");
      if (scenario === "legacy checkpoint") delete checkpoint.lastModifiedStrong;
      await downloadDubbingFile({ ...options, checkpoint });
      expect(requests).toEqual([undefined, undefined]);
      expect(readFileSync(destination)).toEqual(updated);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test("an expired observer stops before fetching or changing saved media", async () => {
  const root = mkdtempSync(join(tmpdir(), "dub-aborted-")),
    destination = join(root, "result.mp4");
  let fetched = false;
  const abort = new AbortController();
  abort.abort(new Error("Observer deadline"));
  writeFileSync(destination, "previous");
  try {
    await expect(
      downloadDubbingFile({
        url: "https://cdn.invalid/file",
        destination,
        maxBytes: 20,
        signal: abort.signal,
        checkUrl: async () => {},
        fetchImpl: async () => {
          fetched = true;
          return new Response("new");
        },
      }),
    ).rejects.toThrow("Observer deadline");
    expect(fetched).toBe(false);
    expect(readFileSync(destination, "utf8")).toBe("previous");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
