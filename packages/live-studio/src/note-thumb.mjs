import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { join } from "node:path";

const NOTE_THUMB_MAX_ENTRIES = 256;
const NOTE_THUMB_MAX_BYTES = 16 * 1024 * 1024;
const NOTE_THUMB_MAX_CONCURRENCY = 4;

export const createNoteImageHandler = ({ baseDir, getPicture }) => {
  const noteThumbCache = new Map();
  let noteThumbBytes = 0;
  const noteThumbInFlight = new Map();
  let noteThumbActive = 0;
  const noteThumbQueue = [];

  const withNoteThumbSlot = async (fn) => {
    if (noteThumbActive >= NOTE_THUMB_MAX_CONCURRENCY) {
      await new Promise((resume) => noteThumbQueue.push(resume));
    }
    noteThumbActive++;
    try {
      return await fn();
    } finally {
      noteThumbActive--;
      noteThumbQueue.shift()?.();
    }
  };

  const getCachedThumb = (key) => {
    const hit = noteThumbCache.get(key);
    if (!hit) return null;
    noteThumbCache.delete(key);
    noteThumbCache.set(key, hit);
    return hit;
  };

  const setCachedThumb = (key, bytes) => {
    if (bytes.length > NOTE_THUMB_MAX_BYTES) return;
    const existing = noteThumbCache.get(key);
    if (existing) {
      noteThumbBytes -= existing.length;
      noteThumbCache.delete(key);
    }
    while (
      noteThumbCache.size >= NOTE_THUMB_MAX_ENTRIES ||
      noteThumbBytes + bytes.length > NOTE_THUMB_MAX_BYTES
    ) {
      const oldestKey = noteThumbCache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = noteThumbCache.get(oldestKey);
      noteThumbCache.delete(oldestKey);
      if (oldest) noteThumbBytes -= oldest.length;
    }
    noteThumbCache.set(key, bytes);
    noteThumbBytes += bytes.length;
  };

  const resizeNoteImage = (pic, ext, width) =>
    withNoteThumbSlot(
      () =>
        new Promise((done) => {
          const codec =
            ext === "png"
              ? ["png"]
              : ext === "webp"
                ? ["libwebp", "-q:v", "80"]
                : ["mjpeg", "-q:v", "4"];
          let settled = false;
          const finish = (out) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            done(out);
          };
          const child = spawn(
            "ffmpeg",
            [
              "-v",
              "error",
              "-i",
              "pipe:0",
              "-frames:v",
              "1",
              "-vf",
              `scale=min(${width}\\,iw):-1`,
              "-f",
              "image2pipe",
              "-vcodec",
              ...codec,
              "pipe:1",
            ],
            { stdio: ["pipe", "pipe", "ignore"], windowsHide: true },
          );
          const timer = setTimeout(() => {
            child.kill();
            finish(null);
          }, 8000);
          const chunks = [];
          let total = 0;
          child.stdout.on("data", (chunk) => {
            total += chunk.length;
            if (total > NOTE_THUMB_MAX_BYTES) {
              child.kill();
              finish(null);
              return;
            }
            chunks.push(chunk);
          });
          child.once("error", () => finish(null));
          child.once("close", (code) => {
            if (code !== 0 || total === 0) {
              finish(null);
              return;
            }
            finish(Buffer.concat(chunks, total));
          });
          child.stdin.on("error", () => {});
          child.stdin.end(pic);
        }),
    );

  return async (c) => {
    const name = c.req.param("name");
    const ext = name.split(".").pop();
    const contentType =
      ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
    const rawW = c.req.query("w");
    const parsedW = rawW !== undefined && rawW !== "" ? Number.parseInt(rawW, 10) : NaN;
    const width =
      Number.isFinite(parsedW) && parsedW > 0 ? Math.max(64, Math.min(1024, parsedW)) : null;
    const diskPath = baseDir ? join(baseDir, "notes/img", name) : null;
    let st = null;
    if (diskPath) {
      try {
        const info = statSync(diskPath);
        if (info.isFile()) st = info;
      } catch {}
    }
    if (st) {
      const diskKey = width
        ? `${diskPath}:${st.mtimeMs}:${st.size}:${width}`
        : `${diskPath}:${st.mtimeMs}:${st.size}`;
      const etag = `"${Bun.hash(diskKey).toString(16)}"`;
      c.header("content-type", contentType);
      c.header("cache-control", "max-age=31536000, immutable");
      c.header("etag", etag);
      if (c.req.header("if-none-match") === etag) return c.body(null, 304);
      if (width) {
        const hit = getCachedThumb(diskKey);
        if (hit) return c.body(hit);
      }
    }
    const pic = getPicture(name);
    if (!pic) return c.body(null, 404);
    c.header("content-type", contentType);
    c.header("cache-control", "max-age=31536000, immutable");
    if (!width) {
      if (st && st.size === pic.length) {
        c.header("etag", `"${Bun.hash(`${diskPath}:${st.mtimeMs}:${st.size}`).toString(16)}"`);
      }
      return c.body(pic);
    }
    const cacheKey =
      st && st.size === pic.length
        ? `${diskPath}:${st.mtimeMs}:${st.size}:${width}`
        : `mem:${name}:${pic.length}:${createHash("sha1").update(pic).digest("base64url")}:${width}`;
    const hit = getCachedThumb(cacheKey);
    if (hit) return c.body(hit);
    let job = noteThumbInFlight.get(cacheKey);
    if (!job) {
      job = resizeNoteImage(pic, ext, width)
        .then((resized) => {
          if (resized && resized.length > 0) setCachedThumb(cacheKey, resized);
          return resized;
        })
        .finally(() => {
          noteThumbInFlight.delete(cacheKey);
        });
      noteThumbInFlight.set(cacheKey, job);
    }
    const resized = await job;
    return c.body(resized && resized.length > 0 ? resized : pic);
  };
};
