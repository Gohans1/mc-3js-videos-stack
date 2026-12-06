import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { Readable } from "node:stream";

import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { serveStatic } from "hono/bun";
import { html } from "hono/html";
import { HTTPException } from "hono/http-exception";
import { streamSSE } from "hono/streaming";

import { pickDefaultLiteVideo } from "./compare-video-meta.ts";
import {
  listCompareVideos,
  probeCompareVideo,
  resolveCompareVideoFile,
} from "./compare-videos.mjs";
import { parseFileJson } from "./file-json.ts";
import { filmVersionAsync } from "./film-version.mjs";
import { ratioOf } from "./frame.ts";
import { createBrotliJsonSlot } from "./json-slot.mjs";
import { createLitePreviews, LITE_PREVIEW_VERSION, liteVideoVersion } from "./lite-preview.mjs";
import { NOTE_OPERATION_HEADER, parseNoteOperationId } from "./note-operation.ts";
import { createNoteImageHandler } from "./note-thumb.mjs";
import { createNotesGetHandler } from "./notes-query.mjs";
import { createNotes, noteForRead, watchNotesFile } from "./notes.mjs";
import { compileTiming } from "./timing.mjs";
import { warp } from "./warp.mjs";

export { pickDefaultLiteVideo };

const VIDEO_MIME = {
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
};

const readJsonSafe = (file) => {
  if (!file || !existsSync(file)) return null;
  try {
    return parseFileJson(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

const FILM_META_CACHE_MAX = 32;
const filmMetaCache = new Map();

const fileStamp = (file) => {
  if (!file) return "none";
  try {
    const st = statSync(file, { throwIfNoEntry: false });
    return st?.isFile() ? `${st.size}:${st.mtimeMs}:${st.ctimeMs}` : "missing";
  } catch {
    return "missing";
  }
};

export const readLiteFilmMeta = (projectDir, port = null) => {
  const root = resolve(projectDir);
  const pkgPath = join(root, "package.json");
  const editPath = join(root, "src/edit.json");
  const pkgStamp = fileStamp(pkgPath);
  const editStamp = fileStamp(editPath);
  const cacheKey = `${root}\0${port ?? ""}`;
  const cached = filmMetaCache.get(cacheKey);
  if (
    cached &&
    cached.pkgStamp === pkgStamp &&
    cached.editStamp === editStamp &&
    fileStamp(cached.shotsPath) === cached.shotsStamp &&
    fileStamp(cached.timingPath) === cached.timingStamp
  ) {
    return cached.meta;
  }

  const pkg = readJsonSafe(pkgPath) ?? {};
  const conf = pkg["live-studio"] ?? {};
  const name = typeof pkg.name === "string" && pkg.name.trim() ? pkg.name : basename(root);
  const ratio = ratioOf(pkg);
  const edit = readJsonSafe(editPath);
  const shotsPath =
    typeof conf.shotsTimeline === "string" && conf.shotsTimeline
      ? join(root, conf.shotsTimeline)
      : null;
  const timingPath =
    typeof conf.timingTimeline === "string" && conf.timingTimeline
      ? join(root, conf.timingTimeline)
      : null;
  const rawShots = shotsPath ? readJsonSafe(shotsPath) : null;
  const timing = timingPath ? (readJsonSafe(timingPath) ?? {}) : {};
  const voiceWarp = Array.isArray(edit?.voice?.warp) ? edit.voice.warp : [];
  const hasEnd = typeof edit?.end === "number" && Number.isFinite(edit.end) && edit.end > 0;
  let duration = 0;
  let clock = null;
  if (hasEnd) {
    try {
      const sourceDuration = warp(voiceWarp, edit.end, 0, 1);
      clock = compileTiming(timing, sourceDuration);
      duration =
        Number.isFinite(clock.duration) && clock.duration > 0 ? +clock.duration.toFixed(3) : 0;
    } catch {
      duration = +edit.end.toFixed(3);
    }
  }
  const shots = Array.isArray(rawShots)
    ? rawShots
        .filter((s) => Number.isFinite(s?.t))
        .map((s) => {
          const sceneT = warp(voiceWarp, s.t, 0, 1);
          const heardT = clock ? clock.outputAt(sceneT, "after") : sceneT;
          return {
            t: +heardT.toFixed(3),
            name: typeof s.name === "string" ? s.name : "",
          };
        })
    : [];
  const meta = {
    name,
    ratio,
    project: root,
    port: port ?? null,
    lite: true,
    duration,
    shots: shots.length ? shots : [{ t: 0, name: "" }],
  };
  if (filmMetaCache.size >= FILM_META_CACHE_MAX && !filmMetaCache.has(cacheKey)) {
    filmMetaCache.delete(filmMetaCache.keys().next().value);
  }
  filmMetaCache.set(cacheKey, {
    pkgStamp,
    editStamp,
    shotsPath,
    shotsStamp: fileStamp(shotsPath),
    timingPath,
    timingStamp: fileStamp(timingPath),
    meta,
  });
  return meta;
};

const videoBody = (file, range) => {
  if (typeof Bun !== "undefined") {
    const bunFile = Bun.file(file);
    return range ? bunFile.slice(range.start, range.end + 1) : bunFile;
  }
  return Readable.toWeb(createReadStream(file, range));
};

const sendVideoFile = (
  c,
  file,
  { download = false, sourceVersion, stat = statSync(file) } = {},
) => {
  const { size, mtimeMs } = stat;
  const ext = extname(file).toLowerCase();
  const safeName = basename(file).replace(/[^A-Za-z0-9._-]/g, "_");
  const headers = new Headers({
    "content-type": VIDEO_MIME[ext] ?? "application/octet-stream",
    "content-disposition": download ? `attachment; filename="${safeName}"` : "inline",
    "x-content-type-options": "nosniff",
    "accept-ranges": "bytes",
  });

  const rawTag = liteVideoVersion({ size, mtimeMs });
  const tag = `"${rawTag}"`;
  const head = c.req.method === "HEAD";
  const ifRange = c.req.header("if-range");
  const range = !head && (!ifRange || ifRange === tag) ? c.req.header("range") : undefined;

  if (c.req.query("v") === (sourceVersion ?? rawTag)) {
    headers.set("cache-control", "public, max-age=31536000, immutable");
  } else {
    headers.set("etag", tag);
    headers.set("cache-control", "no-cache");
    if (c.req.header("if-none-match") === tag) return new Response(null, { status: 304, headers });
  }

  const m = /^bytes=(\d*)-(\d*)$/.exec((range ?? "").trim());
  if (m && (m[1] || m[2])) {
    let a;
    let b;
    if (!m[1] && m[2]) {
      const suffix = Number(m[2]);
      if (!Number.isFinite(suffix) || suffix <= 0 || size <= 0) {
        headers.set("content-range", `bytes */${size}`);
        return new Response(null, { status: 416, headers });
      }
      a = Math.max(0, size - suffix);
      b = size - 1;
    } else {
      a = Number(m[1]);
      b = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    }
    if (a > b || a < 0 || b >= size) {
      headers.set("content-range", `bytes */${size}`);
      return new Response(null, { status: 416, headers });
    }
    headers.set("content-range", `bytes ${a}-${b}/${size}`);
    headers.set("content-length", String(b - a + 1));
    return new Response(videoBody(file, { start: a, end: b }), { status: 206, headers });
  }

  headers.set("content-length", String(size));
  return new Response(head ? null : videoBody(file), { status: 200, headers });
};

export const createLiteApi = ({
  projectDir,
  page,
  port = null,
  notes = createNotes(projectDir),
}) => {
  const root = resolve(projectDir);
  const app = new Hono();
  const previews = createLitePreviews(root);
  const sseClients = new Set();
  let notesWatcher = null;
  const sendEvent = (event, data = "") => {
    for (const stream of sseClients) stream.writeSSE({ event, data: String(data) });
  };
  const syncNotesWatcher = () => {
    if (sseClients.size > 0 && !notesWatcher && notes?.file) {
      notesWatcher = watchNotesFile(
        notes.file,
        () => sendEvent("notes"),
        { debounceMs: 80 },
      );
    } else if (sseClients.size === 0 && notesWatcher) {
      notesWatcher.close();
      notesWatcher = null;
    }
  };

  const fresh = (c, data) => {
    c.header("cache-control", "no-store");
    return c.json(data);
  };
  const filmSlot = createBrotliJsonSlot({ noStore: true });
  const compareSlot = createBrotliJsonSlot({ noStore: true });
  let noteSchemasPromise = null;
  const loadNoteSchemas = () => (noteSchemasPromise ??= import("./note-input.mjs"));
  const handleNotesGet = createNotesGetHandler({
    getDir: () => root,
    readNotes: () => notes.read(),
    getStamp: typeof notes.stamp === "function" ? () => notes.stamp() : null,
  });
  const handleNoteImage = createNoteImageHandler({
    baseDir: root,
    getPicture: (name) => notes.picture(name),
  });

  app.get("/", (c) => {
    c.header("cache-control", "no-cache");
    const built = page.html();
    if (!built) {
      return c.html(
        html`<!doctype html><meta charset="utf-8" /><title>Live Studio Lite</title>
          <pre style="white-space:pre-wrap">
Live Studio Lite could not be built yet.<br><br>${page.error() ?? ""}</pre>`,
        503,
      );
    }
    const bootJson = JSON.stringify({ film: readLiteFilmMeta(root, port) }).replace(
      /</g,
      "\\u003c",
    );
    const boot = `<script>window.__LITE_BOOT=${bootJson};</script>`;
    return c.html(
      built.includes('<script type="module"')
        ? built.replace('<script type="module"', () => `${boot}<script type="module"`)
        : built.replace("</head>", () => `${boot}</head>`),
    );
  });

  app.get(
    "/_lite/*",
    serveStatic({
      root: page.dir,
      precompressed: true,
      onFound: (_, c) => c.header("cache-control", "public, max-age=31536000, immutable"),
    }),
  );

  app.get("/api/events", (c) =>
    streamSSE(c, async (stream) => {
      const gone = new Promise((done) => {
        stream.onAbort(done);
        if (stream.aborted) done();
      });
      sseClients.add(stream);
      syncNotesWatcher();
      await stream.writeSSE({ event: "hello", data: JSON.stringify(readLiteFilmMeta(root, port)) });
      const alive = setInterval(() => stream.write(": alive\n\n"), 25e3);
      await gone;
      clearInterval(alive);
      sseClients.delete(stream);
      syncNotesWatcher();
    }),
  );

  app.get("/api/film.json", (c) => {
    const rawStr = JSON.stringify(readLiteFilmMeta(root, port));
    return filmSlot(c, (entry) => entry.rawStr === rawStr, () => Buffer.from(rawStr), { rawStr });
  });

  app.get("/api/compare-videos", (c) => {
    const catalog = listCompareVideos(root);
    const rawStr = JSON.stringify({ ...catalog, defaultPath: pickDefaultLiteVideo(catalog.videos) });
    return compareSlot(
      c,
      (entry) => entry.rawStr === rawStr,
      () => Buffer.from(rawStr),
      { rawStr },
    );
  });

  app.get("/api/compare-videos/probe", async (c) => {
    const probed = await probeCompareVideo(root, c.req.query("path"));
    if (!probed.ok) return c.json({ error: probed.error }, probed.status);
    const { ok: _ok, ...meta } = probed;
    return fresh(c, meta);
  });

  const withVideo = (c, handle) => {
    const resolved = resolveCompareVideoFile(root, c.req.query("path"));
    if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);
    try {
      return handle(resolved, statSync(resolved.file));
    } catch (err) {
      if (err?.code === "ENOENT") return c.json({ error: "Video file not found" }, 404);
      throw err;
    }
  };

  app.get("/api/compare-videos/preview", (c) =>
    withVideo(c, async (video, stat) => {
      if (c.req.query("v") !== liteVideoVersion(stat)) {
        return c.json({ error: "Video changed. Refresh the catalog to reload it." }, 409);
      }
      const preview = await previews.prepare(video, stat);
      return fresh(c, preview ? { preview, previewVersion: LITE_PREVIEW_VERSION } : { preview });
    }),
  );

  app.get("/api/compare-videos/file", (c) => {
    return withVideo(c, (video, stat) => {
      const download = c.req.query("download") === "1";
      const previewVersion = c.req.query("preview");
      const preview =
        !download && (previewVersion === "1" || previewVersion === LITE_PREVIEW_VERSION);
      const requestedVersion = c.req.query("v");
      const sourceVersion = liteVideoVersion(stat);
      if ((preview || requestedVersion !== undefined) && requestedVersion !== sourceVersion) {
        c.header("cache-control", "no-store");
        return c.json({ error: "Video changed. Refresh the catalog to reload it." }, 409);
      }
      if (!preview) return sendVideoFile(c, video.file, { download, stat });
      return sendVideoFile(c, previews.file(video, sourceVersion), {
        sourceVersion: previewVersion === LITE_PREVIEW_VERSION ? sourceVersion : undefined,
      });
    });
  });

  const notesPostBodyLimit = bodyLimit({
    maxSize: 24 * 1024 * 1024,
    onError: (c) => c.json({ error: "Payload exceeds 24 MB limit" }, 413),
  });
  app.on("POST", ["/api/notes", "/api/notes/*", "/notes/*"], notesPostBodyLimit);

  app.get("/api/notes", handleNotesGet);
  app.get("/api/notes/:id{[a-z0-9]+}", (c) => {
    const id = c.req.param("id");
    const hit = notes.read().find((n) => n?.id === id);
    if (!hit) return c.body(null, 404);
    return fresh(c, noteForRead(hit));
  });

  app.post("/api/notes", async (c) => {
    let raw;
    try {
      raw = await c.req.json();
    } catch {
      return c.text("Malformed JSON", 400);
    }
    const { NoteIn } = await loadNoteSchemas();
    const parsed = NoteIn.safeParse(raw);
    if (!parsed.success) return c.json({ success: false, error: parsed.error }, 400);
    notes.add(parsed.data, { version: await filmVersionAsync(root) });
    notesWatcher?.sync();
    sendEvent("notes");
    return c.text("ok");
  });

  app.on("POST", ["/api/notes/:id{[a-z0-9]+}", "/notes/:id{[a-z0-9]+}"], async (c) => {
    let raw;
    try {
      raw = await c.req.json();
    } catch {
      return c.text("Malformed JSON", 400);
    }
    const { NoteChange } = await loadNoteSchemas();
    const parsed = NoteChange.safeParse(raw);
    if (!parsed.success) return c.json({ success: false, error: parsed.error }, 400);
    const key = c.req.header(NOTE_OPERATION_HEADER);
    const operationId = parseNoteOperationId(key);
    if (key !== undefined && !operationId) return c.text("Invalid note operation ID", 400);
    const r = notes.change(c.req.param("id"), parsed.data, operationId);
    if (!r.ok) return c.text(r.why, r.status ?? 409);
    notesWatcher?.sync();
    sendEvent("notes");
    return c.text("ok");
  });

  app.get(
    "/api/note-img/:name{[a-z0-9]+(_crop|_strip|_f\\d+|_r\\d+|_fix\\d+)?\\.(jpg|jpeg|png|webp)}",
    handleNoteImage,
  );

  app.onError((e, c) => {
    console.log(`${c.req.method} ${c.req.path}: ${e.message}`);
    return e instanceof HTTPException ? e.getResponse() : c.body(null, 500);
  });

  return app;
};
