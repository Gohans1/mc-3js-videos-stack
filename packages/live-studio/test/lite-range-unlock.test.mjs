import assert from "node:assert/strict";
import { createReadStream, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { createApi } from "../src/api.mjs";
import { createLiteApi } from "../src/lite-api.mjs";

const SIZE = 3 * 1024 * 1024;
const EXPECTED_CHUNK = 2 * 1024 * 1024;

const makeSampleBytes = () => {
  const buf = Buffer.allocUnsafe(SIZE);
  for (let i = 0; i < SIZE; i += 4) buf.writeUInt32LE(i, i);
  return buf;
};

const makeFilm = (t, prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  mkdirSync(join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "renders"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 5;\n");
  writeFileSync(
    join(dir, "src/edit.json"),
    JSON.stringify({ voice: { edits: {}, warp: [] }, beats: {}, end: 5 }),
  );
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "range-unlock-film" }));
  return dir;
};

test("studio:lite caps open-ended Range: bytes=0- and releases file handle immediately so renameSync succeeds while paused", async (t) => {
  const dir = makeFilm(t, "lite-range-unlock-");
  const target = join(dir, "renders/draft.mp4");
  const sample = makeSampleBytes();
  writeFileSync(target, sample);

  const api = createLiteApi({
    projectDir: dir,
    page: { dir, html: () => null, error: () => null },
  });
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (req) => api.fetch(req) });
  t.after(() => server.stop(true));

  const res = await fetch(`${server.url}api/compare-videos/file?path=renders/draft.mp4`, {
    headers: { range: "bytes=0-" },
  });
  assert.equal(res.status, 206);
  assert.equal(res.headers.get("content-range"), `bytes 0-${EXPECTED_CHUNK - 1}/${SIZE}`);
  assert.equal(res.headers.get("content-length"), String(EXPECTED_CHUNK));

  const replacement = join(dir, "renders/draft.new.mp4");
  writeFileSync(replacement, Buffer.from("updated-mix"));
  renameSync(replacement, target);

  const got = Buffer.from(await res.arrayBuffer());
  assert.equal(got.byteLength, EXPECTED_CHUNK);
  assert.equal(got.equals(sample.subarray(0, EXPECTED_CHUNK)), true);
});

test("studio api.mjs caps open-ended Range: bytes=0- and releases file handle immediately so renameSync succeeds while paused", async (t) => {
  const dir = makeFilm(t, "api-range-unlock-");
  const target = join(dir, "renders/draft.mp4");
  const sample = makeSampleBytes();
  writeFileSync(target, sample);

  const api = createApi(
    {
      PROJECT: dir,
      RENDERS: join(dir, "renders"),
      PUBLIC: join(dir, "assets/public"),
      openRead: (file, range) => createReadStream(file, range),
    },
    {
      page: { html: () => null, error: () => null, dir },
      events: new Set(),
      send: () => {},
    },
  );
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (req) => api.fetch(req) });
  t.after(() => server.stop(true));

  const res = await fetch(`${server.url}api/compare-videos/file?path=renders/draft.mp4`, {
    headers: { range: "bytes=0-" },
  });
  assert.equal(res.status, 206);
  assert.equal(res.headers.get("content-range"), `bytes 0-${EXPECTED_CHUNK - 1}/${SIZE}`);
  assert.equal(res.headers.get("content-length"), String(EXPECTED_CHUNK));

  const replacement = join(dir, "renders/draft.new.mp4");
  writeFileSync(replacement, Buffer.from("updated-mix"));
  renameSync(replacement, target);

  const got = Buffer.from(await res.arrayBuffer());
  assert.equal(got.byteLength, EXPECTED_CHUNK);
  assert.equal(got.equals(sample.subarray(0, EXPECTED_CHUNK)), true);
});
