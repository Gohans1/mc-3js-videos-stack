import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { promisify } from "node:util";
import { brotliCompress, constants as zlibConsts } from "node:zlib";

import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { serveStatic } from "hono/bun";
import { html } from "hono/html";
import { HTTPException } from "hono/http-exception";
import { streamSSE } from "hono/streaming";
import * as z from "zod";

import { parseFileJson } from "./file-json.ts";
import { LOCAL as PROP_VAULT } from "../../../scripts/vault.mjs";
import { JevRunError } from "../../clip-catalog/jev.ts";
import { Activity, createActivity } from "./activity.mjs";
import { AUDIO_IMPORT_PATH, mountAudioAssets } from "./audio-assets.mjs";
import { BASIS_URL_PREFIX, basisAssetFile } from "./basis-assets.mjs";
import { BUFFERED_RANGE_MAX_BYTES, parseByteRange, readFileSlice } from "./byte-range.mjs";
import { CLI_CATEGORIES, CLI_COMMANDS } from "./cli-catalog.ts";
import { CliRunHttpError, createCliRunner, scanCliContext } from "./cli-runner.ts";
import { CliTemplateUpsertSchema, openCliTemplates } from "./cli-templates.ts";
import { createDraftTracker, mountCollaboration } from "./collaboration-api.mjs";
import { openEventJournal } from "./edit-protection.mjs";
import {
  atomicWriteManySync,
  backupBeforeSchemaUpgrade,
  SchemaVersionTooNewError,
  withFileLockSync,
} from "./safe-fs.mjs";
import {
  listCompareVideos,
  probeCompareVideo,
  resolveCompareVideoFile,
} from "./compare-videos.mjs";
import { SoundProcess, SoundTimeline } from "./contract.ts";
import { EaseTemplateUpload, openEaseTemplates } from "./ease-templates.mjs";
import { FavoriteChange, openFavorites } from "./favorites.mjs";
import { RATIOS } from "./frame.ts";
import { LutUpload, openGrades, PresetUpload } from "./grades.mjs";
import { mountHistory } from "./history-api.mjs";
import { LessonJevConfigSchema } from "./lesson-config.ts";
import { openLessonFiles } from "./lesson-files.mjs";
import {
  clearInspectCache,
  InspectInput,
  inspectLessons,
  inspectorInfo,
} from "./lesson-inspector.mjs";
import { writeLessonJson } from "./lesson-settings.mjs";
import { LESSON_PATH_MAX, LESSON_TEXT_MAX } from "./lesson-template.ts";
import { NoteChange, NoteIn } from "./note-input.mjs";
import { NOTE_OPERATION_HEADER, parseNoteOperationId } from "./note-operation.ts";
import { createNoteImageHandler } from "./note-thumb.mjs";
import { createNotesGetHandler } from "./notes-query.mjs";
import { noteForRead } from "./notes.mjs";
import { createBrotliJsonSlot, pickEncoding } from "./json-slot.mjs";
import { openFilmLut, openFilmResource, openOpenFilm } from "./openfilm.mjs";
import { createPortsService } from "./ports.mjs";
import { openPropLibrary } from "./prop-library.ts";
import { mountSoundJev } from "./sound-jev-api.mjs";
import { mountSoundKit } from "./sound-kit-api.mjs";
import { openSoundKit } from "./sound-kit.mjs";
import { planWavSlice, readWavSlice } from "./sound.mjs";
import { openVoiceLibrary } from "./voice-library.mjs";
import { assertInsideDir } from "./voice-map.mjs";
import {
  PlaygroundConfig,
  PlaygroundConnectionQuery,
  PlaygroundDialogue,
  PlaygroundImportRemote,
  PlaygroundPatch,
  PlaygroundPromote,
  PlaygroundRetry,
  PlaygroundStt,
  PlaygroundTts,
  PlaygroundVoiceChanger,
} from "./voice-playground-contract.ts";
import { inside } from "./voice-playground-genvoice.mjs";
import { voiceProjectId } from "./voice-playground-library.mjs";
import { srtAsWebVtt } from "./voice-playground-recordings.mjs";
import { playgroundExtensions, speechRequestOptions } from "./voice-playground-routes.mjs";
import { openVoicePlayground } from "./voice-playground.mjs";
import { weighFirstVisit } from "./weight.mjs";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".gltf": "application/json",
  ".glb": "model/gltf-binary",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".bin": "application/octet-stream",
  ".js": "text/javascript",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".webm": "audio/webm",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".m4a": "audio/mp4",
  ".srt": "text/plain; charset=utf-8",
  ".jar": "application/java-archive",
};
const LessonScope = z.enum(["film", "all"]).default("all");
const LessonSave = z.object({
  scope: LessonScope,
  path: z.string().max(LESSON_PATH_MAX),
  text: z.string().max(LESSON_TEXT_MAX),
  base: z.string().nullable(),
});
const LessonDelete = z.object({
  scope: LessonScope,
  path: z.string().max(LESSON_PATH_MAX),
  base: z.string().nullable(),
});
const Choose = z.object({ group: z.string().min(1), set: z.string(), gain: z.number().optional() });
const FilmChange = z.object({ ratio: z.enum(RATIOS) });
const PageProblems = z.object({ problems: z.array(z.string()) });
const SoundSave = z.object({ base: z.string(), data: z.looseObject({}) });
const SoundMeasure = z.object({
  list: z.enum(["beds", "sfx"]),
  i: z.number().int().nonnegative(),
  data: SoundTimeline,
});
const SfxPeaksBatch = z.object({
  names: z.array(z.string().min(1).max(256)).max(512),
});
const CamSave = z.object({ base: z.string(), data: z.array(z.looseObject({})) });
const ShotsSave = CamSave;
const TextSave = SoundSave;
const TogetherSave = z.object({
  files: z
    .array(z.object({ name: z.string(), base: z.string(), data: z.unknown() }))
    .min(1)
    .refine((fs) => new Set(fs.map((f) => f.name)).size === fs.length, "each file once"),
  actor: z.enum(["person", "agent"]).optional(),
});
const KeySave = z.object({
  base: z.string(),
  data: z.union([z.looseObject({}), z.array(z.unknown())]),
});
const PageWeight = z.object({
  files: z
    .array(z.object({ path: z.string().max(1000), bytes: z.number().nonnegative() }))
    .max(5000),
});
const VoiceUseTry = z.object({
  takeId: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
  tryFile: z.string().regex(/^[A-Za-z0-9_-]{1,120}\.(mp3|wav)$/),
});
export const PACKED =
  /\.(png|jpe?g|webp|avif|gif|webm|mp3|mp4|m4a|ogg|opus|flac|wav|woff2|ktx2|zip|jar|glb|wasm)$/i;
const PACK_MAX = 16 * 1024 * 1024;
export const PACKED_MAX_ENTRIES = 400;
export const PACKED_MAX_BYTES = 24 * 1024 * 1024;
export const PACKED_ENTRY_MAX_BYTES = 8 * 1024 * 1024;

export const createPackedCache = ({
  maxEntries = PACKED_MAX_ENTRIES,
  maxBytes = PACKED_MAX_BYTES,
  maxEntryBytes = PACKED_ENTRY_MAX_BYTES,
} = {}) => {
  const entries = new Map();
  const inFlight = new Map();
  let packedBytes = 0;

  const removeEntry = (key) => {
    const prev = entries.get(key);
    if (!prev) return false;
    entries.delete(key);
    packedBytes -= prev.bytes;
    return true;
  };

  const set = (key, value) => {
    const bytes = value ? value.byteLength : 0;
    if (bytes > maxEntryBytes || bytes > maxBytes) {
      removeEntry(key);
      return false;
    }
    removeEntry(key);
    while (entries.size > 0 && (entries.size >= maxEntries || packedBytes + bytes > maxBytes)) {
      const oldestKey = entries.keys().next().value;
      removeEntry(oldestKey);
    }
    if (maxEntries <= 0 || packedBytes + bytes > maxBytes) return false;
    entries.set(key, { value, bytes });
    packedBytes += bytes;
    return true;
  };

  const get = (key) => {
    const entry = entries.get(key);
    if (entry !== undefined) {
      entries.delete(key);
      entries.set(key, entry);
      return entry.value;
    }
    return inFlight.get(key);
  };

  const has = (key) => entries.has(key) || inFlight.has(key);

  const del = (key) => {
    const hadPending = inFlight.delete(key);
    const hadEntry = removeEntry(key);
    return hadPending || hadEntry;
  };

  const getOrLoad = (key, load) => {
    if (entries.has(key)) {
      const entry = entries.get(key);
      entries.delete(key);
      entries.set(key, entry);
      return Promise.resolve(entry.value);
    }
    const pending = inFlight.get(key);
    if (pending) return pending;
    let promise;
    promise = Promise.resolve()
      .then(load)
      .then(
        (value) => {
          if (inFlight.get(key) === promise) {
            inFlight.delete(key);
            set(key, value);
          }
          return value;
        },
        (err) => {
          if (inFlight.get(key) === promise) inFlight.delete(key);
          throw err;
        },
      );
    inFlight.set(key, promise);
    return promise;
  };

  const clear = () => {
    inFlight.clear();
    entries.clear();
    packedBytes = 0;
  };

  return {
    get,
    has,
    set,
    delete: del,
    getOrLoad,
    clear,
    get size() {
      return entries.size;
    },
    get bytes() {
      return packedBytes;
    },
  };
};

export const createApi = (
  film,
  {
    page,
    events,
    send,
    activity = createActivity(send),
    lessons = {
      all: openLessonFiles(),
      film: film?.PROJECT ? openLessonFiles(join(film.PROJECT, "lessons")) : null,
    },
    voiceLibrary = openVoiceLibrary({
      project: film?.PROJECT,
      autoSync: false,
      onEvent: () => send("voice-library"),
    }),
    favorites = openFavorites(),
    soundKit = openSoundKit(),
    soundKitSemanticDb,
    voicePlayground = openVoicePlayground({
      project: film?.PROJECT,
      voice: film?.voice,
      audioFavorites: favorites,
      cachedVoices: voiceLibrary.voices,
      onAudioFavoritesChanged: () => send("favorites"),
      onEvent: (payload) => send("voice-playground", JSON.stringify(payload)),
      onVoiceChanged: () => send("voice"),
    }),
    port = null,
    ports = null,
    cliRunner,
    cliTemplates,
    cliContextOpts,
    propVault = PROP_VAULT,
    writeManyFiles = atomicWriteManySync,
    packedCache = createPackedCache(),
    setIntervalFn = setInterval,
    clearIntervalFn = clearInterval,
    streamSSEFn = streamSSE,
  },
) => {
  const drafts = createDraftTracker();
  const journal = film?.PROJECT ? openEventJournal(film.PROJECT) : null;
  const portsService = ports ?? createPortsService({ repoRoot: film?.PROJECT, selfPort: port });
  const runner = cliRunner ?? createCliRunner(film, cliContextOpts);
  const templates = cliTemplates ?? openCliTemplates();
  const packed = packedCache,
    toBr = promisify(brotliCompress);
  let voiceCache = null;
  const squeeze = async (c, buf, tag, memoize = true) => {
    const how = pickEncoding(c.req.header("accept-encoding"));
    c.header("vary", "accept-encoding");
    if (!how) return buf;
    const brQuality = memoize ? (buf.length > 262_144 ? 5 : 9) : 4;
    const compress = () => {
      if (how === "gzip") {
        const small = Bun.gzipSync(buf, { level: 1 });
        return Promise.resolve(small.length < buf.length * 0.9 ? small : null);
      }
      return toBr(buf, { params: { [zlibConsts.BROTLI_PARAM_QUALITY]: brQuality } }).then(
        (small) => (small.length < buf.length * 0.9 ? small : null),
      );
    };
    const small = memoize ? await packed.getOrLoad(how + tag, compress) : await compress();
    if (!small) return buf;
    c.header("content-encoding", how);
    return small;
  };
  const servedTags = new Map();
  const currentSoundVersion = () => film.sound?.read?.()?.version ?? null;
  const statMeta = (p) => {
    try {
      const st = statSync(p);
      return { size: st.size, mtimeMs: Math.round(st.mtimeMs) };
    } catch {
      return null;
    }
  };
  const recordTag = (
    reqPath,
    tag,
    { file = null, isFileTag = false, onSound = false, sfxName = null, sourceFile = null } = {},
  ) => {
    if (!reqPath) return;
    const st = file ? statMeta(file) : null;
    if (file && !st) return;
    const resolvedSource = sourceFile ?? (sfxName ? (film.sound?.fileOf?.(sfxName) ?? null) : null);
    const sourceSt = resolvedSource ? statMeta(resolvedSource) : null;
    if (servedTags.size >= 400 && !servedTags.has(reqPath))
      servedTags.delete(servedTags.keys().next().value);
    servedTags.set(reqPath, {
      tag,
      file,
      isFileTag,
      size: st?.size ?? null,
      mtimeMs: st?.mtimeMs ?? null,
      sfxName,
      sourceFile: resolvedSource,
      sourceSize: sourceSt?.size ?? null,
      sourceMtimeMs: sourceSt?.mtimeMs ?? null,
      soundVer: onSound ? currentSoundVersion() : undefined,
    });
  };
  const currentTags = () => {
    const out = {},
      soundVer = currentSoundVersion();
    for (const [reqPath, entry] of servedTags) {
      if (entry.soundVer !== undefined && entry.soundVer !== soundVer) {
        servedTags.delete(reqPath);
        continue;
      }
      if (entry.sfxName) {
        const curSource = film.sound?.fileOf?.(entry.sfxName) ?? null;
        if (curSource !== entry.sourceFile) {
          servedTags.delete(reqPath);
          continue;
        }
      }
      if (entry.sourceFile && entry.sourceFile !== entry.file) {
        const cst = statMeta(entry.sourceFile);
        if (!cst || cst.size !== entry.sourceSize || cst.mtimeMs !== entry.sourceMtimeMs) {
          servedTags.delete(reqPath);
          continue;
        }
      }
      if (entry.file) {
        const st = statMeta(entry.file);
        if (!st) {
          servedTags.delete(reqPath);
          continue;
        }
        if (st.size !== entry.size || st.mtimeMs !== entry.mtimeMs) {
          if (entry.isFileTag) {
            entry.size = st.size;
            entry.mtimeMs = st.mtimeMs;
            entry.tag = `${st.size}-${st.mtimeMs}`;
          } else {
            servedTags.delete(reqPath);
            continue;
          }
        }
      }
      out[reqPath] = entry.tag;
    }
    return out;
  };
  const filmMeta = () => ({
    name: film.NAME,
    ratio: film.ratio(),
    video: Boolean(film.videoSource?.()),
    project: film?.PROJECT ?? null,
    port: port ?? null,
    has: film.features?.() ?? {
      cam: !!film.cam,
      lights: !!film.lights,
      shots: !!film.shots,
      text: !!film.text,
      adjustment: !!film.adjustment,
      timing: !!film.timing,
      keys: (film.keyFiles?.length ?? 0) > 0,
      sound: !!film.sound,
      voice: !!film.voice,
      voiceMap: film.VOICE_MAP ? existsSync(film.VOICE_MAP) : false,
      trials: true,
      choices: true,
      mix: film.MIX ? existsSync(film.MIX) : false,
    },
  });

  const text = async (c, buf, type = "application/json", knownTag, tagOpts) => {
    const tag = knownTag ?? `"${createHash("md5").update(buf).digest("base64url")}"`;
    const rawTag = tag.slice(1, -1);
    if (tagOpts) recordTag(tagOpts.path ?? c.req.path, rawTag, tagOpts);
    if (c.req.query("v") === rawTag) {
      c.header("cache-control", "public, max-age=31536000, immutable");
    } else {
      c.header("etag", tag);
      c.header("cache-control", "no-cache");
      if (c.req.header("if-none-match") === tag) return c.body(null, 304);
    }
    c.header("content-type", type);
    return c.body(await squeeze(c, buf, tag));
  };
  const fresh = (c, data) => {
    c.header("cache-control", "no-store");
    return c.json(data);
  };
  const jsonSlots = new Map();
  const freshJson = (c, key, data, opts) => {
    let slot = jsonSlots.get(key);
    if (!slot) {
      slot = createBrotliJsonSlot(opts);
      jsonSlots.set(key, slot);
    }
    const rawStr = JSON.stringify(data);
    return slot(
      c,
      (entry) => entry.rawStr === rawStr,
      () => Buffer.from(rawStr),
      { rawStr },
    );
  };
  const refJson = (c, key, ref, opts) => {
    let slot = jsonSlots.get(key);
    if (!slot) {
      slot = createBrotliJsonSlot(opts);
      jsonSlots.set(key, slot);
    }
    return slot(
      c,
      (entry) => entry.ref === ref && entry.version === ref.version,
      () => Buffer.from(JSON.stringify(ref)),
      { ref, version: ref.version },
    );
  };
  const safeErr = (e, fallback = "Audio processing failed") =>
    String(e?.message || fallback)
      .replace(
        /[A-Za-z]:[\\/][^\s"']+|\/(?:Users|home|tmp|var|etc|private|mnt)[\\/][^\s"']+/g,
        "<path>",
      )
      .slice(0, 240);
  const fileOrMissing = (c, file) =>
    existsSync(file)
      ? text(c, readFileSync(file), "application/json", undefined, {
          path: c.req.path,
          file,
          onSound: true,
        })
      : c.body(null, 404);

  const sendFile = async (
    c,
    file,
    {
      store = false,
      pack = false,
      onSound = false,
      sfxName = null,
      sourceFile = null,
      contentType = null,
      trackTag = true,
    } = {},
  ) => {
    const { size, mtimeMs } = statSync(file);
    c.header(
      "content-type",
      contentType ?? MIME[extname(file).toLowerCase()] ?? "application/octet-stream",
    );
    c.header("accept-ranges", "bytes");
    const rawTag = `${size}-${Math.round(mtimeMs)}`;
    const tag = `"${rawTag}"`;
    const head = c.req.method === "HEAD";
    const ifRange = c.req.header("if-range");
    const range = !head && (!ifRange || ifRange === tag) ? c.req.header("range") : undefined;
    if (trackTag) {
      recordTag(c.req.path, rawTag, { file, isFileTag: true, onSound, sfxName, sourceFile });
    }
    if (c.req.query("v") === rawTag) {
      c.header("cache-control", "public, max-age=31536000, immutable");
    } else if (store) {
      c.header("cache-control", "no-store");
    } else {
      c.header("etag", tag);
      c.header("cache-control", "no-cache");
      if (c.req.header("if-none-match") === tag) return c.body(null, 304);
    }
    if (!store) {
      const br = `${file}.br`;
      if (!range && /\bbr\b/.test(c.req.header("accept-encoding") ?? "") && existsSync(br)) {
        const copy = statSync(br);
        c.header("vary", "accept-encoding");
        if (copy.mtimeMs >= mtimeMs) {
          c.header("content-encoding", "br");
          c.header("content-length", String(copy.size));
          return c.body(head ? null : Readable.toWeb(film.openRead(br)));
        }
      }
      if (!head && pack && !range && size <= PACK_MAX)
        return c.body(await squeeze(c, readFileSync(file), `${file}\0${tag}`));
    }
    const parsedRange = parseByteRange(range, size);
    if (parsedRange) {
      if (parsedRange.invalid) {
        c.header("content-range", `bytes */${size}`);
        return c.body(null, 416);
      }
      const { start: a, end: b } = parsedRange;
      c.header("content-range", `bytes ${a}-${b}/${size}`);
      c.header("content-length", String(b - a + 1));
      const body =
        b - a + 1 <= BUFFERED_RANGE_MAX_BYTES
          ? readFileSlice(file, a, b)
          : Readable.toWeb(film.openRead(file, { start: a, end: b }));
      return c.body(body, 206);
    }
    c.header("content-length", String(size));
    return c.body(head ? null : Readable.toWeb(film.openRead(file)));
  };

  const app = new Hono();
  const openfilmPackage = film.PROJECT && join(film.PROJECT, "package.json");
  const openfilm =
    film.openfilm ??
    (film.PROJECT
      ? openOpenFilm(
          film.PROJECT,
          film.pkg?.["live-studio"] ??
            (existsSync(openfilmPackage)
              ? parseFileJson(readFileSync(openfilmPackage, "utf8"))["live-studio"]
              : {}) ??
            {},
        )
      : null);
  app.get("/_openfilm/*", (c) => openFilmResource(c.req.raw) ?? c.notFound());
  app.get("/api/openfilm", (c) =>
    openfilm ? freshJson(c, "openfilm", openfilm.read()) : noSound(c),
  );
  app.post(
    "/api/openfilm",
    bodyLimit({ maxSize: 20 * 1024 * 1024 }),
    zValidator("json", SoundSave),
    (c) => {
      try {
        const { base, data } = c.req.valid("json"),
          result = openfilm.write(base, data, { actor: "person" });
        return result.conflict
          ? c.json(result, 409)
          : result.problems
            ? c.json(result, 400)
            : c.json(result);
      } catch (error) {
        return c.json({ error: error.message }, 400);
      }
    },
  );
  app.post("/api/openfilm/use", bodyLimit({ maxSize: 1024 * 1024 }), async (c) => {
    try {
      return c.json(openfilm.use(await c.req.json()));
    } catch (error) {
      return c.json({ error: error.message }, 400);
    }
  });
  app.post("/api/openfilm/lut", bodyLimit({ maxSize: 1024 * 1024 }), async (c) => {
    try {
      return c.json(openFilmLut(film.PROJECT, (await c.req.json()).asset));
    } catch (error) {
      return c.json({ error: error.message }, 400);
    }
  });

  let lastBuiltHtml = null,
    lastBuildTag = "";
  const build = () => {
    const src = page.html() ?? "";
    if (src !== lastBuiltHtml) {
      lastBuiltHtml = src;
      lastBuildTag = createHash("md5").update(src).digest("base64url");
    }
    return lastBuildTag;
  };
  app.get("/", (c) => {
    c.header("cache-control", "no-cache");
    const built = page.html();
    if (!built)
      return c.html(
        html`<!doctype html><meta charset="utf-8" /><meta http-equiv="refresh" content="3" /><title>
            Studio
          </title>
          <pre
            style="white-space:pre-wrap"
          >The film's code has an error, so the page can't be built yet. It reloads once it's fixed.<br><br>${page.error() ?? ""}</pre>`,
        503,
      );
    const tags = currentTags();
    const bootJson = JSON.stringify({
      projectId: film.PROJECT ? voiceProjectId(film.PROJECT) : undefined,
      film: filmMeta(),
      contract: film.contract?.() ?? { files: [] },
      hasPageProblems: film.hasPageProblems?.() ?? false,
      tags,
    }).replace(/</g, "\\u003c");
    const headScript = `<meta name="live-build" content="${build()}"><script>window.__STUDIO_BOOT=${bootJson};(()=>{const b=window.__STUDIO_BOOT,h=b.film&&b.film.has,t=b.tags||{},p=window.__PREFETCH={};const f=(u)=>{p[u]=fetch(!u.includes("?")&&t[u]?u+"?v="+t[u]:u).then((r)=>(r.ok||r.status===404)?r:null,()=>null)};for(const u of["/api/shots.json","/api/notes","/api/favorites","/api/activity"])f(u);if(h)for(const[k,u]of[["timing","/api/timing"],["shots","/api/shots"],["voiceMap","/api/voice_map.json"],["voice","/api/voice"],["cam","/api/cam"],["lights","/api/lights"],["keys","/api/keys"],["text","/api/text"],["adjustment","/api/adjustment"],["sound","/api/sound?used=1"],["trials","/api/trials.json"],["choices","/api/choices.json"]])if(h[k])f(u)})();</script>`;
    const preloads = (film.preloads?.() ?? [])
      .map((href) => {
        // Match core/boot.ts's versioned fetch URL so the preload is consumed instead of downloading twice.
        const url = URL.parse(href, c.req.url);
        const tag =
          url &&
          !href.startsWith("//") &&
          !href.includes("?") &&
          !href.includes("#") &&
          url.origin === new URL(c.req.url).origin
            ? tags[url.pathname]
            : null;
        return html`<link
          rel="preload"
          as="fetch"
          href="${tag ? `${href}?v=${tag}` : href}"
          crossorigin="anonymous"
          fetchpriority="low"
        />`;
      })
      .join("");
    const boot = preloads + headScript;
    return c.html(
      built.includes('<script type="module"')
        ? built.replace('<script type="module"', () => `${boot}<script type="module"`)
        : built.replace("</head>", () => `${boot}</head>`),
    );
  });
  app.get(
    "/_studio/*",
    serveStatic({
      root: page.dir,
      precompressed: true,
      onFound: (_, c) => c.header("cache-control", "public, max-age=31536000, immutable"),
    }),
  );

  app.get("/api/events", (c) =>
    streamSSEFn(c, async (stream) => {
      // Hono tells only the listeners it already has when a page leaves, so listen before the first write can wait on it
      const clientId = c.req.query("clientId")?.trim() || null;
      let resolveGone;
      const gone = new Promise((done) => {
        resolveGone = done;
        stream.onAbort(done);
        if (stream.aborted) done();
      });
      events.add(stream);
      let alive = null;
      const cleanup = () => {
        if (alive) {
          clearIntervalFn(alive);
          alive = null;
        }
        events.delete(stream);
        if (clientId) drafts.clear(clientId);
        if (events.size === 0) drafts.clearAll();
        resolveGone?.();
      };
      try {
        await stream.writeSSE({ event: "hello", data: build() });
      } catch {
        cleanup();
        return;
      }
      alive = setIntervalFn(() => {
        void Promise.resolve()
          .then(() => stream.write(": alive\n\n"))
          .catch(cleanup);
      }, 25e3);
      await gone;
      cleanup();
    }),
  );
  const jsonBodyLimit = (maxSize, label) =>
    bodyLimit({
      maxSize,
      onError: (c) => c.json({ error: `Payload exceeds ${label} limit` }, 413),
    });
  const formatZodIssue = (error) => {
    const first = error?.issues?.[0];
    const path = first?.path?.join(".") || "input";
    return `${path}: ${first?.message ?? "Invalid input"}`;
  };
  const jsonValidator = (schema) =>
    zValidator("json", schema, (result, c) => {
      if (!result.success) return c.json({ error: formatZodIssue(result.error) }, 400);
    });
  const defaultPostBodyLimit = jsonBodyLimit(20 * 1024 * 1024, "20 MB");
  const notesPostBodyLimit = jsonBodyLimit(24 * 1024 * 1024, "24 MB");
  app.on("POST", ["/api/*", "/notes/*"], (c, next) => {
    if (
      c.req.path === AUDIO_IMPORT_PATH ||
      c.req.path === "/api/voice/playground/voice-changer" ||
      c.req.path === "/api/voice/playground/clones" ||
      c.req.path === "/api/voice/playground/stt" ||
      c.req.path === "/api/voice/playground/stt/jobs" ||
      c.req.path === "/api/voice/playground/sources"
    ) {
      return next();
    }
    if (c.req.path.startsWith("/api/notes") || c.req.path.startsWith("/notes/"))
      return notesPostBodyLimit(c, next);
    return defaultPostBodyLimit(c, next);
  });
  mountAudioAssets(app, { film, playground: voicePlayground, vault: propVault, send });

  const handleNotesGet = createNotesGetHandler({
    getDir: () => film.dir ?? film.PROJECT,
    readNotes: () => film.notes?.read?.() ?? [],
    getStamp: typeof film.notes?.stamp === "function" ? () => film.notes.stamp() : null,
  });
  app.get("/api/notes", handleNotesGet);
  app.get("/api/notes/:id{[a-z0-9]+}", (c) => {
    const id = c.req.param("id");
    const hit = film.notes?.read?.().find((n) => n?.id === id);
    if (!hit) return c.body(null, 404);
    return fresh(c, noteForRead(hit));
  });
  app.post("/api/notes", zValidator("json", NoteIn), async (c) => {
    film.notes.add(c.req.valid("json"), await film.stamp());
    film.syncNotes?.();
    send("notes");
    return c.text("ok");
  });
  app.on(
    "POST",
    ["/api/notes/:id{[a-z0-9]+}", "/notes/:id{[a-z0-9]+}"],
    zValidator("json", NoteChange),
    (c) => {
      const key = c.req.header(NOTE_OPERATION_HEADER);
      const operationId = parseNoteOperationId(key);
      if (key !== undefined && !operationId) return c.text("Invalid note operation ID", 400);
      const r = film.notes.change(c.req.param("id"), c.req.valid("json"), operationId);
      if (!r.ok) return c.text(r.why, r.status ?? 409);
      film.syncNotes?.();
      send("notes");
      return c.text("ok");
    },
  );
  const handleNoteImage = createNoteImageHandler({
    baseDir: film.dir ?? film.PROJECT,
    getPicture: (name) => film.notes?.picture?.(name) ?? null,
  });
  app.get(
    "/api/note-img/:name{[a-z0-9]+(_crop|_strip|_f\\d+|_r\\d+|_fix\\d+)?\\.(jpg|jpeg|png|webp)}",
    handleNoteImage,
  );

  app.get("/api/activity", (c) => fresh(c, activity.state()));
  app.post("/api/activity", zValidator("json", Activity), (c) => {
    activity.add(c.req.valid("json"));
    return c.text("ok");
  });

  const lessonAll =
    typeof lessons?.list === "function" ? lessons : (lessons?.all ?? openLessonFiles());
  const lessonFilmRaw = typeof lessons?.list === "function" ? null : (lessons?.film ?? null);
  const lessonFilm =
    lessonFilmRaw && resolve(lessonFilmRaw.dir) !== resolve(lessonAll.dir) ? lessonFilmRaw : null;
  const lessonStore = (scope) => (scope === "film" ? lessonFilm : lessonAll);
  const inspectOptions = {
    root: film.PROJECT,
    dir: lessonAll.dir,
    projectDir: lessonFilm?.dir ?? null,
  };
  app.get("/api/lessons/inspect", (c) => {
    try {
      return fresh(c, { ...inspectorInfo(inspectOptions), notes: film.notes?.read?.() ?? [] });
    } catch (e) {
      return c.json({ error: e.message }, 400);
    }
  });
  app.post(
    "/api/lessons/inspect",
    bodyLimit({ maxSize: 8 * 1024 * 1024 }),
    zValidator("json", InspectInput),
    async (c) => {
      try {
        return fresh(
          c,
          await inspectLessons(c.req.valid("json"), {
            ...inspectOptions,
            notes: film.notes?.read?.() ?? [],
          }),
        );
      } catch (e) {
        const outcome = e instanceof JevRunError ? e.outcome : undefined;
        return c.json({ error: e.message, outcome }, outcome === "not-started" ? 424 : 400);
      }
    },
  );
  app.put(
    "/api/lessons/inspect",
    bodyLimit({ maxSize: 256 * 1024 }),
    zValidator("json", LessonJevConfigSchema),
    (c) => {
      writeLessonJson(join(film.PROJECT, "notes/lessons-config.json"), c.req.valid("json"));
      return fresh(c, { saved: true });
    },
  );
  app.delete("/api/lessons/inspect-cache", (c) => {
    clearInspectCache(film.PROJECT);
    return fresh(c, { cleared: true });
  });
  app.get("/api/lessons", (c) =>
    freshJson(c, "lessons", {
      dir: lessonAll.dir.replaceAll("\\", "/"),
      ...(lessonFilm ? { projectDir: lessonFilm.dir.replaceAll("\\", "/") } : {}),
      files: [
        ...(lessonFilm ? lessonFilm.list().map((f) => ({ ...f, scope: "film" })) : []),
        ...lessonAll.list().map((f) => ({ ...f, scope: "all" })),
      ],
    }),
  );
  app.post("/api/lessons", zValidator("json", LessonSave), (c) => {
    const { scope, path, text, base } = c.req.valid("json");
    const store = lessonStore(scope);
    if (!store) return c.json({ error: "no project lessons folder", scope }, 400);
    const r = store.write(path, text, base);
    return c.json({ ...r, scope }, r.error ? 400 : r.conflict ? 409 : 200);
  });
  app.delete("/api/lessons", zValidator("json", LessonDelete), (c) => {
    const { scope, path, base } = c.req.valid("json");
    const store = lessonStore(scope);
    if (!store) return c.json({ error: "no project lessons folder", scope }, 400);
    const r = store.remove(path, base);
    return c.json({ ...r, scope }, r.error ? 400 : r.conflict ? 409 : 200);
  });

  app.on("GET", ["/api/edit.json", "/edit.json"], (c) => text(c, readFileSync(film.EDIT)));
  app.get("/api/voice_map.json", (c) => fileOrMissing(c, film.VOICE_MAP));
  app.get("/api/voice", (c) =>
    film.voice
      ? freshJson(c, "voice", voicePlayground.filmVoiceSnapshot?.() ?? film.voice.read())
      : c.body(null, 404),
  );
  app.get("/api/voice/audio/:kind/:file", (c) => {
    const f = film.voice?.audioFile(c.req.param("kind"), c.req.param("file"));
    return f ? sendFile(c, f, { onSound: true }) : c.body(null, 404);
  });
  app.post("/api/voice/use-try", zValidator("json", VoiceUseTry), async (c) => {
    if (!film.voice) return c.body(null, 404);
    const r = await film.voice.useTry(c.req.valid("json"));
    if (r.error) return c.json({ error: r.error }, r.status ?? 400);
    send("voice");
    return fresh(c, r);
  });
  app.get("/api/voice/library", async (c) => {
    const metaOnly = c.req.query("meta") === "1";
    if (!metaOnly) voiceLibrary.ensureWarm();
    if (metaOnly) return fresh(c, voiceLibrary.state());
    const hasKeyedBuffer =
      typeof voiceLibrary.payloadKey === "function" &&
      typeof voiceLibrary.payloadBuffer === "function";
    const info = hasKeyedBuffer
      ? voiceLibrary.payloadKey()
      : { state: voiceLibrary.state(), key: null };
    const st = info.state;
    if (st.status === "ready") {
      if (hasKeyedBuffer) {
        const how = pickEncoding(c.req.header("accept-encoding"));
        if (voiceCache?.key !== info.key) {
          if (voiceCache) {
            packed.delete(`br${voiceCache.tag}`);
            packed.delete(`gzip${voiceCache.tag}`);
          }
          const buf = voiceLibrary.payloadBuffer();
          const tag = `"${createHash("md5").update(buf).digest("base64url")}"`;
          voiceCache = { key: info.key, tag, buf: how ? null : buf };
          return text(c, buf, "application/json", tag);
        }
        if (c.req.query("v") === voiceCache.tag.slice(1, -1)) {
          c.header("cache-control", "public, max-age=31536000, immutable");
        } else {
          c.header("etag", voiceCache.tag);
          c.header("cache-control", "no-cache");
          if (c.req.header("if-none-match") === voiceCache.tag) return c.body(null, 304);
        }
        if (how) {
          const packedHit = packed.get(how + voiceCache.tag);
          if (packedHit) {
            c.header("vary", "accept-encoding");
            c.header("content-type", "application/json");
            const small = await packedHit;
            if (small) {
              c.header("content-encoding", how);
              return c.body(small);
            }
          }
        }
        const buf = voiceCache.buf ?? voiceLibrary.payloadBuffer();
        if (!how) voiceCache.buf = buf;
        return text(c, buf, "application/json", voiceCache.tag);
      }
      const json = voiceLibrary.payloadJson();
      if (!voiceCache || voiceCache.json !== json) {
        if (voiceCache) {
          packed.delete(`br${voiceCache.tag}`);
          packed.delete(`gzip${voiceCache.tag}`);
        }
        const buf = Buffer.from(json);
        const tag = `"${createHash("md5").update(buf).digest("base64url")}"`;
        voiceCache = { json, buf, tag };
      }
      return text(c, voiceCache.buf, "application/json", voiceCache.tag);
    }
    const buf = hasKeyedBuffer
      ? voiceLibrary.payloadBuffer()
      : Buffer.from(voiceLibrary.payloadJson());
    c.header("cache-control", "no-store");
    c.header("content-type", "application/json; charset=utf-8");
    return c.body(await squeeze(c, buf, null, false));
  });
  app.post("/api/voice/library/sync", (c) => {
    if (!voiceLibrary.hasKey()) {
      return c.json({ error: "Missing GENVOICE_API_KEY (or ELEVENLABS_API_KEY) on server" }, 400);
    }
    voiceLibrary.sync().catch(() => {});
    return c.json({ started: true, ...voiceLibrary.state() }, 202);
  });

  app.route(
    "/api/voice/playground",
    playgroundExtensions(voicePlayground, {
      favorites,
      onFavoritesChanged: () => send("favorites"),
      projectId: voiceProjectId(film.PROJECT),
    }),
  );
  app.get(
    "/api/voice/playground/status",
    zValidator("query", PlaygroundConnectionQuery),
    async (c) =>
      fresh(
        c,
        await c.get("playground").getStatus({
          live: c.req.query("live") === "1",
          ...c.req.valid("query"),
        }),
      ),
  );
  app.post("/api/voice/playground/config", jsonValidator(PlaygroundConfig), async (c) => {
    try {
      return fresh(c, await c.get("playground").setConfig(c.req.valid("json")));
    } catch (e) {
      return c.json({ error: e?.message ?? "Invalid Playground config" }, e?.status ?? 400);
    }
  });
  app.get(
    "/api/voice/playground/catalog",
    zValidator("query", PlaygroundConnectionQuery),
    async (c) =>
      fresh(
        c,
        await c
          .get("playground")
          .getCatalog({ ...c.req.valid("query"), refresh: c.req.query("refresh") === "1" }),
      ),
  );
  app.get(
    "/api/voice/playground/shared-voices",
    zValidator("query", PlaygroundConnectionQuery),
    async (c) => {
      try {
        const q = c.req.query();
        return fresh(c, await c.get("playground").searchSharedVoices(q));
      } catch (e) {
        return c.json({ error: e?.message ?? "Shared voices search failed" }, e?.status ?? 400);
      }
    },
  );
  app.get("/api/voice/playground/items", (c) =>
    fresh(c, {
      archiveIndexMissing: c.get("playground").hasArchiveIndex?.() === false,
      items: c.get("playground").listItems({
        includeGlobal: c.req.query("includeGlobal") === "1",
        includeArchived: c.req.query("includeArchived") === "1",
      }),
      jobs: c.get("playground").listJobs({ includeGlobal: c.req.query("includeGlobal") === "1" }),
      templates: [
        ...c
          .get("playground")
          .listTemplates({ includeGlobal: c.req.query("includeGlobal") === "1" }),
        ...(c.req.query("includeArchived") === "1"
          ? c.get("playground").listTemplates({
              includeGlobal: c.req.query("includeGlobal") === "1",
              archived: true,
            })
          : []),
      ],
      favoriteVoices: c.get("playground").listVoiceFavorites(),
      starredTakeUids: c.get("playground").listTakeFavorites(),
    }),
  );
  app.post("/api/voice/playground/tts", jsonValidator(PlaygroundTts.strict()), async (c) => {
    try {
      return c.json(
        await c.get("playground").startTts(c.req.valid("json"), speechRequestOptions(c)),
        202,
      );
    } catch (e) {
      return c.json({ error: e?.message ?? "TTS launch failed" }, e?.status ?? 400);
    }
  });
  app.post("/api/voice/playground/dialogue", jsonValidator(PlaygroundDialogue), async (c) => {
    try {
      return c.json(await c.get("playground").startDialogue(c.req.valid("json")), 202);
    } catch (e) {
      return c.json({ error: e?.message ?? "Dialogue launch failed" }, e?.status ?? 400);
    }
  });
  const parseJsonStrict = (raw, field, fallback) => {
    if (raw == null) return fallback;
    if (typeof raw !== "string") {
      throw Object.assign(new Error(`${field} must be JSON text`), { status: 400 });
    }
    if (!raw.trim()) return fallback;
    try {
      return JSON.parse(raw);
    } catch {
      throw Object.assign(new Error(`Invalid JSON in ${field}`), { status: 400 });
    }
  };
  const parseFiniteField = (raw, field) => {
    if (raw == null || raw === "") return undefined;
    if (typeof raw !== "string" || !raw.trim()) {
      throw Object.assign(new Error(`${field} must be a valid number`), { status: 400 });
    }
    const n = Number(raw);
    if (!Number.isFinite(n)) {
      throw Object.assign(new Error(`${field} must be a finite number`), { status: 400 });
    }
    return n;
  };
  const formStr = (raw) => (typeof raw === "string" ? raw.trim() : "");
  const validateSchema = (schema, candidate) => {
    const parsed = schema.safeParse(candidate);
    if (!parsed.success) {
      throw Object.assign(new Error(formatZodIssue(parsed.error)), {
        status: 400,
      });
    }
    return parsed.data;
  };
  app.post(
    "/api/voice/playground/voice-changer",
    jsonBodyLimit(55 * 1024 * 1024, "55 MB"),
    async (c) => {
      try {
        const ct = (c.req.header("content-type") ?? "").toLowerCase();
        let payload;
        if (ct.includes("multipart/form-data")) {
          const form = await c.req.formData();
          const file = form.get("audio");
          const bytes = file instanceof File ? Buffer.from(await file.arrayBuffer()) : undefined;
          const valid = validateSchema(PlaygroundVoiceChanger, {
            sourceFile: formStr(form.get("sourceFile")) || undefined,
            sourceItemId: formStr(form.get("sourceItemId")) || undefined,
            sourceTakeKind: formStr(form.get("sourceTakeKind")) || undefined,
            sourceTakeFile: formStr(form.get("sourceTakeFile")) || undefined,
            voiceId: formStr(form.get("voiceId")),
            voiceName: formStr(form.get("voiceName")) || undefined,
            modelId: formStr(form.get("modelId")) || undefined,
            removeBackgroundNoise:
              form.get("removeBackgroundNoise") !== null
                ? form.get("removeBackgroundNoise") === "true"
                : undefined,
            voiceSettings: parseJsonStrict(form.get("voiceSettings"), "voiceSettings", {}),
            seed: parseFiniteField(form.get("seed"), "seed"),
            name: formStr(form.get("name")) || undefined,
            notes: formStr(form.get("notes")) || undefined,
          });
          payload = {
            ...valid,
            fileBytes: bytes,
            fileName: file instanceof File ? file.name : undefined,
            mimeType: file instanceof File ? file.type : undefined,
          };
        } else {
          payload = validateSchema(PlaygroundVoiceChanger, await c.req.json());
        }
        return c.json(await c.get("playground").startVoiceChanger(payload), 202);
      } catch (e) {
        return c.json({ error: e?.message ?? "Voice changer failed" }, e?.status ?? 400);
      }
    },
  );
  const parseFormStringArray = (form, field, fallback) => {
    if (!form.has(field)) return fallback;
    const rawValues = form.getAll(field);
    const items = [];
    for (const entry of rawValues) {
      if (typeof entry !== "string") {
        throw Object.assign(new Error(`Invalid ${field} value`), { status: 400 });
      }
      const trimmed = entry.trim();
      if (!trimmed) continue;
      if (rawValues.length === 1 && trimmed.startsWith("[")) {
        let parsed;
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          throw Object.assign(new Error(`Invalid JSON in ${field}`), { status: 400 });
        }
        if (!Array.isArray(parsed) || parsed.some((v) => typeof v !== "string")) {
          throw Object.assign(new Error(`Invalid ${field} array`), { status: 400 });
        }
        return parsed.map((v) => v.trim()).filter(Boolean);
      }
      items.push(trimmed);
    }
    return items;
  };
  app.on(
    "POST",
    ["/api/voice/playground/stt", "/api/voice/playground/stt/jobs"],
    jsonBodyLimit(95 * 1024 * 1024, "95 MB"),
    async (c) => {
      try {
        const ct = (c.req.header("content-type") ?? "").toLowerCase();
        let payload;
        if (ct.includes("multipart/form-data")) {
          const form = await c.req.formData();
          const file = form.get("file");
          const bytes = file instanceof File ? Buffer.from(await file.arrayBuffer()) : undefined;
          const valid = validateSchema(PlaygroundStt, {
            itemId: formStr(form.get("itemId")) || undefined,
            sourceItemId: formStr(form.get("sourceItemId")) || undefined,
            sourceTakeKind: formStr(form.get("sourceTakeKind")) || undefined,
            sourceTakeFile: formStr(form.get("sourceTakeFile")) || undefined,
            languageCode: formStr(form.get("languageCode")) || undefined,
            timestampsGranularity: formStr(form.get("timestampsGranularity")) || "word",
            diarize: form.get("diarize") !== null ? form.get("diarize") === "true" : undefined,
            numSpeakers: parseFiniteField(form.get("numSpeakers"), "numSpeakers"),
            diarizationThreshold: parseFiniteField(
              form.get("diarizationThreshold"),
              "diarizationThreshold",
            ),
            tagAudioEvents:
              form.get("tagAudioEvents") !== null
                ? form.get("tagAudioEvents") === "true"
                : undefined,
            noVerbatim:
              form.get("noVerbatim") !== null ? form.get("noVerbatim") === "true" : undefined,
            temperature: parseFiniteField(form.get("temperature"), "temperature"),
            seed: parseFiniteField(form.get("seed"), "seed"),
            fileFormat: formStr(form.get("fileFormat")) || undefined,
            useMultiChannel:
              form.get("useMultiChannel") !== null
                ? form.get("useMultiChannel") === "true"
                : undefined,
            keyterms: parseFormStringArray(form, "keyterms", undefined),
            entityDetection: parseFormStringArray(form, "entityDetection", undefined),
            entityRedaction: parseFormStringArray(form, "entityRedaction", undefined),
            entityRedactionMode: formStr(form.get("entityRedactionMode")) || undefined,
            additionalFormats: parseFormStringArray(form, "additionalFormats", ["srt"]),
          });
          payload = {
            ...valid,
            fileBytes: bytes,
            fileName: file instanceof File ? file.name : undefined,
            mimeType: file instanceof File ? file.type : undefined,
          };
        } else {
          payload = validateSchema(PlaygroundStt, await c.req.json());
        }
        if (c.req.path.endsWith("/jobs"))
          return c.json(c.get("playground").startSpeechToText(payload), 202);
        return c.json(await c.get("playground").runSpeechToText(payload));
      } catch (e) {
        return c.json({ error: e?.message ?? "Speech-to-text failed" }, e?.status ?? 400);
      }
    },
  );
  app.patch("/api/voice/playground/items/:id", jsonValidator(PlaygroundPatch), async (c) => {
    try {
      const item = await c.get("playground").patchItem(c.req.param("id"), c.req.valid("json"));
      return item ? fresh(c, { item }) : c.json({ error: "Playground item not found" }, 404);
    } catch (e) {
      return c.json({ error: e?.message ?? "Failed to update item" }, e?.status ?? 500);
    }
  });
  app.delete("/api/voice/playground/items/:id", async (c) => {
    try {
      const item = await c.get("playground").patchItem(c.req.param("id"), { archived: true });
      return item
        ? fresh(c, { ok: true, archived: true, item })
        : c.json({ error: "Playground item not found" }, 404);
    } catch (e) {
      return c.json({ error: e?.message ?? "Failed to delete item" }, e?.status ?? 500);
    }
  });
  app.post("/api/voice/playground/items/:id/retry", jsonValidator(PlaygroundRetry), async (c) => {
    try {
      const r = await c
        .get("playground")
        .retryItem(c.req.param("id"), c.req.valid("json"), speechRequestOptions(c));
      return r ? c.json(r, 202) : c.json({ error: "Playground item not found" }, 404);
    } catch (e) {
      return c.json({ error: e?.message ?? "Retry failed" }, e?.status ?? 400);
    }
  });
  app.get("/api/voice/playground/remote-history", async (c) => {
    try {
      const page = parseFiniteField(c.req.query("page"), "page") ?? 0;
      const pageSize = parseFiniteField(c.req.query("pageSize"), "pageSize") ?? 30;
      return fresh(
        c,
        await c
          .get("playground")
          .fetchRemoteHistory({ page, pageSize, kind: c.req.query("kind") ?? "all" }),
      );
    } catch (e) {
      return c.json({ error: e?.message ?? "Could not fetch GenVoice history" }, e?.status ?? 400);
    }
  });
  app.post(
    "/api/voice/playground/remote-history/import",
    jsonValidator(PlaygroundImportRemote),
    async (c) => {
      try {
        const { taskId, kind, ...recovery } = c.req.valid("json");
        return fresh(
          c,
          await c.get("playground").importRemoteTask(taskId, kind, recovery, {
            signal: c.req.raw.signal,
          }),
        );
      } catch (e) {
        return c.json(
          {
            error: e?.message ?? "Import failed",
            ...(Number.isFinite(e?.creditsDeducted)
              ? { creditsDeducted: e.creditsDeducted, creditsSource: e.creditsSource }
              : {}),
          },
          e?.status ?? 400,
        );
      }
    },
  );
  app.post("/api/voice/playground/promote", jsonValidator(PlaygroundPromote), async (c) => {
    try {
      const r = await c.get("playground").promoteToFilmTake(c.req.valid("json"));
      return r.error ? c.json({ error: r.error }, r.status ?? 400) : fresh(c, r);
    } catch (e) {
      return c.json({ error: e?.message ?? "Failed to promote voice item" }, e?.status ?? 500);
    }
  });
  app.get("/api/voice/playground/audio/:file", (c) => {
    const f = c.get("playground").audioFile(c.req.param("file"));
    return f ? sendFile(c, f) : c.body(null, 404);
  });
  app.get("/api/voice/playground/srt/:file", (c) => {
    const f = c.get("playground").srtFile(c.req.param("file"));
    if (!f) return c.body(null, 404);
    c.header("cache-control", "no-store");
    const srt = readFileSync(f, "utf8");
    if (c.req.query("format") === "vtt") {
      c.header("content-type", "text/vtt; charset=utf-8");
      return c.body(srtAsWebVtt(srt));
    }
    c.header("content-type", "text/plain; charset=utf-8");
    return c.body(srt);
  });
  const props = film?.PROJECT ? openPropLibrary(film.PROJECT, propVault) : null;
  app.get("/api/props", async (c) =>
    fresh(c, (await props?.catalog()) ?? { global: [], film: [] }),
  );
  app.get("/api/props/preview", async (c) => {
    const preview = await props?.preview(c.req.query("scope"), c.req.query("path"));
    if (!preview) return c.notFound();
    return new Response(Bun.file(preview.file, { type: preview.type }), {
      headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" },
    });
  });

  app.get("/api/shots.json", (c) => freshJson(c, "shotsJson", film.shotComments()));
  app.get("/api/trials.json", (c) => {
    const t = film.trials();
    return t ? freshJson(c, "trialsJson", t) : c.body(null, 404);
  });
  app.get("/api/choices.json", (c) => freshJson(c, "choicesJson", film.readChoices()));
  app.post("/api/choose", zValidator("json", Choose), (c) =>
    film.choose(c.req.valid("json")) ? c.text("ok") : c.body(null, 400),
  );
  app.get("/api/contract.json", (c) => freshJson(c, "contract", film.contract()));
  app.get("/api/film.json", (c) => freshJson(c, "filmMeta", filmMeta(), { noStore: true }));
  app.get("/api/ports", async (c) => {
    const refresh = c.req.query("refresh");
    const forceRefresh = refresh === "1" || refresh === "true";
    try {
      return fresh(c, await portsService.getSnapshot({ currentPort: port, forceRefresh }));
    } catch (e) {
      c.header("cache-control", "no-store");
      return c.json({ error: safeErr(e, "Failed to scan studio ports") }, 500);
    }
  });
  app.post("/api/film", zValidator("json", FilmChange), (c) => {
    film.setRatio(c.req.valid("json").ratio);
    return c.text("ok");
  });
  app.post("/api/contract", zValidator("json", PageProblems), (c) => {
    film.pageSays(c.req.valid("json").problems);
    return c.text("ok");
  });

  app.get("/api/favorites", (c) => freshJson(c, "favorites", favorites.shown()));
  app.post("/api/favorites", zValidator("json", FavoriteChange), async (c) => {
    const change = c.req.valid("json");
    const all = favorites.set(change);
    if (change.kind === "effects" && !change.on && change.id.startsWith("voice:")) {
      const raw = change.id.slice(6);
      const match = raw.match(/^(minimax|capcut):(.*)$/);
      await voicePlayground.setVoiceFavorite(
        { id: match ? match[2] : raw, provider: match ? match[1] : "elevenlabs" },
        false,
      );
    }
    send("favorites");
    return c.json(all);
  });

  mountSoundKit(app, { film, soundKit, soundKitSemanticDb, favorites, send, fresh, text, safeErr });
  mountSoundJev(app, { film, soundKit, favorites, send, fresh, safeErr });

  const grades = openGrades(film.PUBLIC);
  const gradeResult = (c, fn) => {
    try {
      return c.json(fn());
    } catch (e) {
      return c.json({ error: e.message }, 400);
    }
  };
  app.get("/api/adjust", (c) => gradeResult(c, grades.list));
  app.post("/api/adjust/lut", zValidator("json", LutUpload), (c) =>
    gradeResult(c, () => grades.addLut(c.req.valid("json"))),
  );
  app.post("/api/adjust/preset", zValidator("json", PresetUpload), (c) =>
    gradeResult(c, () => {
      const { name, grade } = c.req.valid("json");
      return grades.savePreset(name, grade);
    }),
  );
  app.post("/api/adjust/preset/:id/apply", (c) =>
    gradeResult(c, () => grades.applyPreset(c.req.param("id"))),
  );

  const easeTemplates = openEaseTemplates();
  app.get("/api/ease-templates", (c) => fresh(c, easeTemplates.list()));
  app.post("/api/ease-templates", zValidator("json", EaseTemplateUpload), (c) => {
    const body = c.req.valid("json");
    const saved = easeTemplates.save(body.name, body.curve, {
      id: body.id,
      basedOn: body.basedOn,
    });
    send("ease-templates");
    return c.json(saved);
  });
  app.delete("/api/ease-templates/:id", (c) => {
    const res = easeTemplates.remove(c.req.param("id"));
    send("ease-templates");
    return c.json(res);
  });

  let weighed = null;
  app.post("/api/weight", zValidator("json", PageWeight), (c) => {
    const heavy = weighFirstVisit(c.req.valid("json").files);
    if ((heavy?.names ?? null) !== weighed) {
      console.log(
        heavy ? heavy.text : "a first visit from a phone or over Tailscale is back under budget",
      );
      weighed = heavy?.names ?? null;
    }
    return c.text("ok");
  });

  const noSound = (c) => c.body(null, 404);
  const soundCache = createBrotliJsonSlot();
  const soundUsedSlot = createBrotliJsonSlot();
  const soundLibCache = createBrotliJsonSlot();
  const usedSoundLibrary = (data, lib) => {
    const names = new Set();
    if (data?.narration) names.add(data.narration);
    for (const list of [data?.beds, data?.sfx]) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (item?.name) names.add(item.name);
        if (item?.beatSource) names.add(item.beatSource);
        if (Array.isArray(item?.try)) for (const alt of item.try) names.add(alt);
      }
    }
    const families = new Set();
    for (const item of lib) {
      if (names.has(item.name) && item.family) families.add(item.family);
    }
    return lib.filter(
      (item) =>
        names.has(item.name) ||
        (item.family && families.has(item.family)) ||
        !item.source ||
        item.source === "film" ||
        Boolean(item.role),
    );
  };
  app.get("/api/sound", async (c) => {
    const s = film.sound?.read();
    if (!s) return noSound(c);
    const live = film.liveLanes();
    if (c.req.query("lanes") === "1") {
      return text(c, Buffer.from(JSON.stringify({ ...s, live })));
    }
    if (c.req.query("used") === "1") {
      if (typeof film.sound.usedLibrary === "function") {
        const used = film.sound.usedLibrary(s.data);
        return soundUsedSlot(
          c,
          (entry) => entry.version === s.version && entry.live === live && entry.library === used,
          () => Buffer.from(JSON.stringify({ ...s, library: used, live })),
          { version: s.version, live, library: used },
        );
      }
      const library = film.sound.library();
      return soundUsedSlot(
        c,
        (entry) => entry.version === s.version && entry.live === live && entry.library === library,
        () => Buffer.from(JSON.stringify({ ...s, library: usedSoundLibrary(s.data, library), live })),
        { version: s.version, live, library },
      );
    }
    const library = film.sound.library();
    if (c.req.query("library") === "1") {
      const q = c.req.query("q")?.trim().toLowerCase() ?? "";
      const category = c.req.query("category")?.trim() ?? "";
      const source = c.req.query("source")?.trim() ?? "";
      const rawLimit = c.req.query("limit");
      const rawOffset = c.req.query("offset");
      if (q || category || source || rawLimit !== undefined || rawOffset !== undefined) {
        const offset =
          rawOffset !== undefined ? Math.max(0, Number.parseInt(rawOffset, 10) || 0) : 0;
        const parsedLimit = rawLimit !== undefined ? Number.parseInt(rawLimit, 10) : NaN;
        const limit =
          Number.isFinite(parsedLimit) && parsedLimit >= 0 ? parsedLimit : library.length;
        let matched = library;
        if (q || category || source) {
          matched = library.filter((item) => {
            if (category && item.category !== category) return false;
            if (source && item.source !== source) return false;
            if (q) {
              const hay =
                `${item.name} ${item.label ?? ""} ${item.tags?.join(" ") ?? ""}`.toLowerCase();
              if (!hay.includes(q)) return false;
            }
            return true;
          });
        }
        const slice = matched.slice(offset, offset + limit);
        c.header("content-type", "application/json");
        c.header("cache-control", "no-store");
        return c.body(
          await squeeze(
            c,
            Buffer.from(JSON.stringify({ library: slice, total: matched.length })),
            "",
            false,
          ),
        );
      }
      return soundLibCache(
        c,
        (entry) => entry.library === library,
        () => Buffer.from(JSON.stringify({ library })),
        { library },
      );
    }
    return soundCache(
      c,
      (entry) => entry.version === s.version && entry.live === live && entry.library === library,
      () => Buffer.from(JSON.stringify({ ...s, library, live })),
      { version: s.version, live, library },
    );
  });
  app.post("/api/sound", zValidator("json", SoundSave), (c) => {
    if (!film.sound) return noSound(c);
    const { base, data } = c.req.valid("json"),
      r = film.sound.write(base, data);
    return r.conflict ? c.body(null, 409) : r.problems ? c.json(r, 400) : c.json(r);
  });
  app.post("/api/sound/measure", zValidator("json", SoundMeasure), async (c) => {
    if (!film.sound) return noSound(c);
    const { list, i, data } = c.req.valid("json"),
      clip = data[list][i],
      names = clip ? [clip.name, ...(clip.try ?? [])] : [];
    if (!clip || !names.every((n) => film.sound.fileOf(n)))
      return c.json({ error: "This sound file is unavailable" }, 404);
    try {
      return c.json(await film.measureSound(list, i, data));
    } catch (e) {
      return c.json({ error: safeErr(e) }, 422);
    }
  });
  app.post("/api/sound/process", zValidator("json", SoundProcess), async (c) => {
    const settings = c.req.valid("json");
    if (!film.sound?.fileOf(settings.name))
      return c.json({ error: "This sound file is unavailable" }, 404);
    try {
      const small = c.req.query("small") === "1";
      const bits = !small && c.req.query("bits") === "16" ? 16 : 32;
      const body = await film.processSound(settings.name, settings, small, bits);
      c.header("Content-Type", small ? "audio/webm" : "audio/wav");
      return c.body(body);
    } catch (e) {
      return c.json({ error: safeErr(e) }, 422);
    }
  });
  app.post("/api/sound/beats", zValidator("json", SoundProcess), async (c) => {
    const settings = c.req.valid("json");
    if (!film.sound?.fileOf(settings.name))
      return c.json({ error: "This sound file is unavailable" }, 404);
    try {
      return c.json(await film.analyzeBeats(settings.name, settings));
    } catch (e) {
      return c.json({ error: safeErr(e) }, 422);
    }
  });
  app.get("/api/cam", (c) => {
    const s = film.cam?.read();
    return s ? refJson(c, "cam", s) : noSound(c);
  });
  app.post("/api/cam", zValidator("json", CamSave), (c) => {
    if (!film.cam) return noSound(c);
    const { base, data } = c.req.valid("json"),
      r = film.cam.write(base, data);
    return r.conflict ? c.body(null, 409) : r.problems ? c.json(r, 400) : c.json(r);
  });
  app.get("/api/shots", (c) => {
    const s = film.shots?.read();
    return s ? refJson(c, "shots", s) : noSound(c);
  });
  app.post("/api/shots", zValidator("json", ShotsSave), (c) => {
    if (!film.shots) return noSound(c);
    const { base, data } = c.req.valid("json"),
      r = film.shots.write(base, data);
    return r.conflict ? c.body(null, 409) : r.problems ? c.json(r, 400) : c.json(r);
  });
  app.get("/api/text", (c) => {
    const s = film.text?.read();
    return s ? refJson(c, "text", s) : noSound(c);
  });
  app.post("/api/text", zValidator("json", TextSave), (c) => {
    if (!film.text) return noSound(c);
    const { base, data } = c.req.valid("json"),
      r = film.text.write(base, data);
    return r.conflict ? c.body(null, 409) : r.problems ? c.json(r, 400) : c.json(r);
  });
  app.get("/api/adjustment", (c) => {
    const data = film.adjustment?.read();
    return data ? refJson(c, "adjustment", data) : noSound(c);
  });
  app.post("/api/adjustment", zValidator("json", SoundSave), (c) => {
    if (!film.adjustment) return noSound(c);
    const { base, data } = c.req.valid("json"),
      r = film.adjustment.write(base, data);
    return r.conflict ? c.body(null, 409) : r.problems ? c.json(r, 400) : c.json(r);
  });
  app.get("/api/lights", (c) => {
    const data = film.lights?.read();
    return data ? refJson(c, "lights", data) : noSound(c);
  });
  app.post("/api/lights", zValidator("json", KeySave), (c) => {
    if (!film.lights) return noSound(c);
    const { base, data } = c.req.valid("json"),
      r = film.lights.write(base, data);
    return r.conflict ? c.body(null, 409) : r.problems ? c.json(r, 400) : c.json(r);
  });
  app.get("/api/timing", (c) => {
    const data = film.timing?.read();
    return data ? refJson(c, "timing", data) : noSound(c);
  });
  app.post("/api/timing", zValidator("json", SoundSave), (c) => {
    if (!film.timing) return noSound(c);
    const { base, data } = c.req.valid("json"),
      r = film.timing.write(base, data);
    return r.conflict ? c.body(null, 409) : r.problems ? c.json(r, 400) : c.json(r);
  });
  app.get("/api/keys", (c) =>
    freshJson(
      c,
      "keys",
      film.keyFiles.map((k) => ({ file: k.rel, edit: k.edit, requiredRows: k.requiredRows ?? [] })),
    ),
  );
  app.get("/api/keys/:i{[0-9]+}", (c) => {
    const i = c.req.param("i");
    const s = film.keyFiles[+i]?.read();
    return s ? refJson(c, `key:${i}`, s) : noSound(c);
  });
  app.post("/api/keys/:i{[0-9]+}", zValidator("json", KeySave), (c) => {
    const k = film.keyFiles[+c.req.param("i")];
    if (!k) return noSound(c);
    const { base, data } = c.req.valid("json"),
      r = k.write(base, data);
    return r.conflict ? c.body(null, 409) : r.problems ? c.json(r, 400) : c.json(r);
  });
  const named = (name) => {
    if (typeof name !== "string" || !name) return undefined;
    const keyFiles = film.keyFiles ?? [];
    const byName = new Map([
      ["sound", film.sound],
      ["cam", film.cam],
      ["lights", film.lights],
      ["shots", film.shots],
      ["text", film.text],
      ["adjustment", film.adjustment],
      ["openfilm", openfilm],
      ["timing", film.timing],
      ["markers", film.markers],
      ...keyFiles.map((k, i) => [`keys/${i}`, k]),
    ]);
    if (byName.has(name)) return byName.get(name);
    const matches = keyFiles.filter((k) => k?.edit && k.edit === name);
    return matches.length === 1 ? matches[0] : undefined;
  };
  const bridgeDocList = () => {
    const keyFiles = film.keyFiles ?? [];
    return [
      "sound",
      "cam",
      "lights",
      "shots",
      "text",
      "adjustment",
      "openfilm",
      "timing",
      "markers",
      ...keyFiles.map((k, i) => ({ name: `keys/${i}`, edit: k?.edit })),
    ];
  };
  mountCollaboration(app, named, {
    project: film?.PROJECT ?? null,
    port,
    listDocs: bridgeDocList,
    drafts,
    journal,
  });
  mountHistory(app, film);
  const withSortedLocksSync = (paths, fn) => {
    const unique = [...new Set(paths.map((p) => resolve(p)))].sort((a, b) =>
      (process.platform === "win32" ? a.toLowerCase() : a).localeCompare(
        process.platform === "win32" ? b.toLowerCase() : b,
      ),
    );
    const step = (idx) =>
      idx >= unique.length ? fn() : withFileLockSync(unique[idx], () => step(idx + 1));
    return step(0);
  };
  app.post("/api/together", zValidator("json", TogetherSave), (c) => {
    const { files: rawFiles, actor } = c.req.valid("json");
    const files = rawFiles.map((f) => ({ ...f, file: named(f.name) }));
    if (files.some((f) => !f.file)) return noSound(c);
    const seenFiles = new Set();
    for (const f of files) {
      const fileId =
        typeof f.file.FILE === "string"
          ? process.platform === "win32"
            ? f.file.FILE.toLowerCase()
            : f.file.FILE
          : f.file;
      if (seenFiles.has(fileId)) return c.json({ problems: ["each file once"] }, 400);
      seenFiles.add(fileId);
    }
    const isAgent = actor === "agent";
    const writeOpts = { actor: isAgent ? "agent" : "person" };
    const transactional = files.every(
      (f) =>
        typeof f.file.FILE === "string" &&
        typeof f.file.prepareWrite === "function" &&
        typeof f.file.commitPrepared === "function",
    );
    if (transactional) {
      return withSortedLocksSync(
        files.map((f) => f.file.FILE),
        () => {
          let prepared;
          try {
            prepared = files.map((f) => {
              if (isAgent) {
                const current = f.file.read();
                const missing = !current || current.version === "missing";
                if (!missing && current.version !== f.base) return { conflict: true };
              }
              return f.file.prepareWrite(f.base, f.data, writeOpts);
            });
          } catch (error) {
            if (error instanceof SchemaVersionTooNewError) {
              return c.json(
                {
                  error: error.message,
                  code: error.code,
                  found: error.found,
                  supported: error.supported,
                },
                422,
              );
            }
            throw error;
          }
          if (prepared.some((p) => p?.conflict))
            return isAgent ? c.json({ conflict: true }, 409) : c.body(null, 409);
          if (prepared.some((p) => p?.problems))
            return c.json({ problems: prepared.flatMap((p) => p?.problems ?? []) }, 400);
          for (let i = 0; i < files.length; i++) {
            if (prepared[i].upgradeFrom !== null && prepared[i].upgradeFrom !== undefined) {
              backupBeforeSchemaUpgrade(files[i].file.FILE, prepared[i].upgradeFrom);
            }
          }
          try {
            writeManyFiles(
              files.map((f, i) => ({ path: f.file.FILE, content: prepared[i].text })),
            );
          } catch (error) {
            return c.json(
              {
                error: error.message,
                rolledBack: Boolean(error.rolledBack),
              },
              500,
            );
          }
          const saved = files.map((f, i) => ({
            name: f.name,
            ...f.file.commitPrepared(prepared[i]),
          }));
          if (journal) {
            journal.append({
              type: "write-many",
              doc: files.map((f) => f.name).join(","),
              actor: isAgent ? "agent" : "person",
              summary: `Updated ${files.length} timelines`,
            });
          }
          return c.json({
            versions: Object.fromEntries(saved.map((f) => [f.name, f.version])),
            files: Object.fromEntries(saved.map((f) => [f.name, f.data])),
            retained: saved.flatMap((f) => f.retained ?? []),
          });
        },
      );
    }
    let nos;
    try {
      nos = files.map((f) => {
        if (isAgent) {
          const current = f.file.read();
          const missing = !current || current.version === "missing";
          if (!missing && current.version !== f.base) return { conflict: true };
        }
        return f.file.check(f.base, f.data, writeOpts);
      });
    } catch (error) {
      if (error instanceof SchemaVersionTooNewError) {
        return c.json(
          {
            error: error.message,
            code: error.code,
            found: error.found,
            supported: error.supported,
          },
          422,
        );
      }
      throw error;
    }
    if (nos.some((no) => no?.conflict))
      return isAgent ? c.json({ conflict: true }, 409) : c.body(null, 409);
    if (nos.some(Boolean))
      return c.json({ problems: nos.flatMap((no) => no?.problems ?? []) }, 400);
    const saved = files.map((f) => ({ name: f.name, ...f.file.write(f.base, f.data, writeOpts) }));
    return c.json({
      versions: Object.fromEntries(saved.map((f) => [f.name, f.version])),
      files: Object.fromEntries(saved.map((f) => [f.name, f.data])),
      retained: saved.flatMap((f) => f.retained ?? []),
    });
  });
  app.post("/api/sfx/peaks", jsonValidator(SfxPeaksBatch), async (c) => {
    const { names } = c.req.valid("json");
    const unique = [...new Set(names)];
    let peaks;
    if (film.sound?.peaksBatchAsync) {
      peaks = await film.sound.peaksBatchAsync(unique);
    } else {
      peaks = Object.create(null);
      for (const name of unique) {
        const p = film.sound?.peaksAsync
          ? await film.sound.peaksAsync(name)
          : (film.sound?.peaks?.(name) ?? null);
        peaks[name] = p ?? null;
      }
    }
    c.header("content-type", "application/json");
    c.header("cache-control", "no-store");
    return c.body(await squeeze(c, Buffer.from(JSON.stringify({ peaks })), "", false));
  });
  app.get("/api/sfx/:name{[A-Za-z0-9_.-]+}/peaks", async (c) => {
    const name = c.req.param("name");
    const p = film.sound?.peaksAsync
      ? await film.sound.peaksAsync(name)
      : film.sound?.peaks?.(name);
    return p
      ? text(c, Buffer.from(JSON.stringify(p)), "application/json", undefined, {
          path: c.req.path,
          file: film.sound?.fileOf?.(name),
          onSound: true,
          sfxName: name,
        })
      : noSound(c);
  });
  app.get("/api/sfx/:name{[A-Za-z0-9_.-]+[.]wav}", async (c) => {
    const name = c.req.param("name").slice(0, -4);
    const f = film.sound?.fileOf(name);
    if (!f) return noSound(c);
    const startRaw = c.req.query("start");
    const durRaw = c.req.query("dur");
    if (startRaw !== undefined && durRaw !== undefined) {
      const startSec = Number(startRaw);
      const durSec = Number(durRaw);
      const plan = planWavSlice(f, startSec, durSec);
      if (plan) {
        const rawTag = `${plan.size}-${Math.round(plan.mtimeMs)}-${plan.startFrame}-${plan.endFrame}`;
        const tag = `"${rawTag}"`;
        const setSliceHeaders = () => {
          c.header("content-type", "audio/wav");
          c.header("x-audio-slice-start", String(plan.startSec));
          c.header("x-audio-full-duration", String(plan.totalSec));
          c.header("etag", tag);
          c.header("cache-control", "no-cache");
        };
        if (c.req.header("if-none-match") === tag) {
          setSliceHeaders();
          return c.body(null, 304);
        }
        if (c.req.method === "HEAD") {
          setSliceHeaders();
          c.header("content-length", String(44 + plan.sliceBytes));
          return c.body(null);
        }
        const readSlice = film.sound?.readWavSlice ?? readWavSlice;
        const sliced = await readSlice(f, plan);
        if (sliced) {
          setSliceHeaders();
          c.header("content-length", String(sliced.body.length));
          return c.body(sliced.body);
        }
      }
    }
    return sendFile(c, f, { onSound: true, sfxName: name });
  });
  app.get("/api/sfx/:name{[A-Za-z0-9_.-]+[.]ogg}", (c) => {
    const name = c.req.param("name").slice(0, -4);
    const f = film.sound?.fileOf(name);
    return f ? sendFile(c, f, { onSound: true, sfxName: name }) : noSound(c);
  });
  app.get("/api/sfx/:name{[A-Za-z0-9_.-]+[.]webm}", async (c) => {
    const name = c.req.param("name").slice(0, -5);
    const f = await film.smallSfx(name);
    return f ? sendFile(c, f, { onSound: true, sfxName: name }) : noSound(c);
  });
  app.get("/api/sound/ir", (c) => {
    const raw = (c.req.query("path") || "").trim();
    if (
      !raw ||
      raw.includes("\0") ||
      raw.split(/[\\/]/).includes("..") ||
      raw.startsWith("/") ||
      raw.startsWith("\\") ||
      /^[A-Za-z]:/.test(raw)
    ) {
      return c.json({ error: "Invalid IR path" }, 400);
    }
    const allowedExt = new Set([".wav", ".ogg", ".flac", ".mp3", ".webm"]);
    if (
      film.PROJECT &&
      (raw.includes("/") || raw.includes("\\") || allowedExt.has(extname(raw).toLowerCase()))
    ) {
      let target;
      try {
        target = assertInsideDir(film.PROJECT, raw, "Reverb IR");
      } catch {
        return c.json({ error: "IR path escapes film directory" }, 403);
      }
      if (
        !allowedExt.has(extname(target).toLowerCase()) ||
        !existsSync(target) ||
        !statSync(target).isFile()
      ) {
        return c.body(null, 404);
      }
      return sendFile(c, target, { onSound: true });
    }
    if (/^\w[\w.-]*$/.test(raw)) {
      const f = film.sound?.fileOf(raw);
      return f ? sendFile(c, f, { onSound: true, sfxName: raw }) : noSound(c);
    }
    return c.body(null, 404);
  });

  app.get("/api/mix.wav", (c) =>
    existsSync(film.MIX)
      ? sendFile(c, film.MIX, { store: true, onSound: true })
      : c.body(null, 404),
  );
  app.get("/api/mix_small.webm", async (c) => {
    if (!existsSync(film.MIX)) return c.body(null, 404);
    await film.smallMix();
    return existsSync(film.MIX_SMALL)
      ? sendFile(c, film.MIX_SMALL, { onSound: true, sourceFile: film.MIX })
      : c.body(null, 404);
  });
  app.get("/api/video.mp4", async (c) => {
    let target;
    try {
      target = await film.smallVideo?.();
    } catch (err) {
      send("video-failed");
      throw err;
    }
    if (!target || !existsSync(target)) {
      send("video-failed");
      return c.body(null, 404);
    }
    if (c.req.method === "GET" && !c.req.header("range")) send("video-ready");
    const safeName = (film.NAME || "film").replace(/[^\w.-]+/g, "_") || "film";
    const suffix = !film.VIDEO_SMALL || target === film.VIDEO_SMALL ? "-540p" : "";
    c.header("content-disposition", `attachment; filename="${safeName}${suffix}.mp4"`);
    return sendFile(c, target);
  });
  app.get("/api/compare-videos", (c) =>
    freshJson(
      c,
      "compare-videos",
      film?.PROJECT
        ? listCompareVideos(film.PROJECT)
        : { videos: [], defaultPath: null, canBuild: { ref: null, ours: null } },
      { noStore: true },
    ),
  );
  app.get("/api/compare-videos/probe", async (c) => {
    if (!film?.PROJECT) return c.body(null, 404);
    const probed = await probeCompareVideo(film.PROJECT, c.req.query("path"));
    if (!probed.ok) return c.json({ error: probed.error }, probed.status);
    const { ok: _ok, ...meta } = probed;
    return fresh(c, meta);
  });
  app.get("/api/compare-videos/file", async (c) => {
    if (!film?.PROJECT) return c.body(null, 404);
    const resolved = resolveCompareVideoFile(film.PROJECT, c.req.query("path"));
    if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);
    c.header("content-disposition", "inline");
    c.header("x-content-type-options", "nosniff");
    try {
      return await sendFile(c, resolved.file, {
        contentType: extname(resolved.file).toLowerCase() === ".webm" ? "video/webm" : null,
        trackTag: false,
      });
    } catch (err) {
      if (err?.code === "ENOENT") return c.json({ error: "Video file not found" }, 404);
      throw err;
    }
  });

  const cliSummaryCommands = CLI_COMMANDS.map((cmd) => ({
    id: cmd.id,
    label: cmd.label,
    category: cmd.category,
    summary: cmd.summary,
    runner: cmd.runner,
    ...(cmd.cwdModes ? { cwdModes: cmd.cwdModes } : {}),
    ...(cmd.subcommandRequired ? { subcommandRequired: cmd.subcommandRequired } : {}),
    ...(cmd.subcommands?.length ? { hasSubcommands: true, subcommandCount: cmd.subcommands.length } : {}),
    ...(cmd.flags?.length ? { hasFlags: true } : {}),
    ...(cmd.args?.length ? { hasArgs: true } : {}),
  }));
  const cliCommandById = new Map(CLI_COMMANDS.map((cmd) => [cmd.id, cmd]));
  const cliSummaryPrefix = `{"categories":${JSON.stringify(CLI_CATEGORIES)},"commands":${JSON.stringify(cliSummaryCommands)},"context":`;
  const cliCatalogPrefix = `{"categories":${JSON.stringify(CLI_CATEGORIES)},"commands":${JSON.stringify(CLI_COMMANDS)},"context":`;
  const cliCatalogSlot = createBrotliJsonSlot();
  const cliSummarySlot = createBrotliJsonSlot();
  const cliContextSlot = createBrotliJsonSlot();
  app.get("/api/cli/catalog", async (c) => {
    const cmdId = c.req.query("id");
    if (cmdId) {
      const command = cliCommandById.get(cmdId);
      return command
        ? freshJson(c, `cliCmd:${cmdId}`, { command })
        : c.json({ error: "Command not found", code: "UNKNOWN_COMMAND" }, 404);
    }
    const requestedFilm = c.req.query("film") || undefined;
    try {
      const context = await scanCliContext(film, { ...cliContextOpts, requestedFilm });
      if (c.req.query("contextOnly") === "1") {
        return cliContextSlot(
          c,
          (entry) => entry.context === context,
          () => Buffer.from(JSON.stringify(context)),
          { context },
        );
      }
      if (c.req.query("summary") === "1") {
        return cliSummarySlot(
          c,
          (entry) => entry.context === context,
          () => Buffer.from(`${cliSummaryPrefix}${JSON.stringify(context)}}`),
          { context },
        );
      }
      return cliCatalogSlot(
        c,
        (entry) => entry.context === context,
        () => Buffer.from(`${cliCatalogPrefix}${JSON.stringify(context)}}`),
        { context },
      );
    } catch (error) {
      if (error instanceof CliRunHttpError)
        return c.json({ error: error.message, code: error.code }, error.status);
      throw error;
    }
  });
  app.get("/api/cli/runs", (c) => fresh(c, runner.getRuns()));
  app.post("/api/cli/run", async (c) => {
    let body;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body", code: "INVALID_ARGS" }, 400);
    }
    try {
      const { run } = await runner.start(body);
      const key = `cli:${run.runId}`;
      activity.add({ say: `Running CLI: ${run.commandId}`, surface: "cli", job: { key } });
      let unsubscribe;
      unsubscribe = runner.subscribe(run.runId, Infinity, ({ event, data }) => {
        if (event !== "done") return;
        unsubscribe?.();
        const stopped = data.status === "stopped";
        const failed = !stopped && (data.status === "error" || data.exitCode !== 0);
        activity.add({
          say: `CLI ${stopped ? "stopped" : failed ? "failed" : "finished"}: ${run.commandId}`,
          surface: "cli",
          level: failed ? "fail" : undefined,
          job: { key, end: true },
        });
      });
      return c.json(
        {
          runId: run.runId,
          displayCommand: run.displayCommand,
          cwd: run.cwd,
          targetFilm: run.targetFilm,
          startedAt: run.startedAt,
          run,
        },
        202,
      );
    } catch (e) {
      if (e instanceof CliRunHttpError) {
        return c.json({ error: safeErr(e), code: e.code, ...e.extra }, e.status);
      }
      throw e;
    }
  });
  app.get("/api/cli/runs/:id/stream", (c) => {
    const id = c.req.param("id");
    const rawSeq = Number(c.req.query("afterSeq") ?? "-1");
    const afterSeq = Number.isInteger(rawSeq) ? rawSeq : -1;
    const queued = [];
    let push = (ev) => queued.push(ev);
    const unsub = runner.subscribe(id, afterSeq, (ev) => push(ev));
    if (!unsub) return c.json({ error: "Run not found", code: "UNKNOWN_RUN" }, 404);

    const res = streamSSEFn(c, async (stream) => {
      let resolveDone;
      const done = new Promise((r) => {
        resolveDone = r;
      });
      stream.onAbort(() => resolveDone());
      if (stream.aborted) resolveDone();

      let writing = Promise.resolve();
      const emit = (ev) => {
        writing = writing
          .then(async () => {
            if (stream.aborted) return;
            await stream.writeSSE({
              ...(ev.event === "chunk" ? { id: String(ev.data.seq) } : {}),
              event: ev.event,
              data: JSON.stringify(ev.data),
            });
            if (ev.event === "done") resolveDone();
          })
          .catch(() => resolveDone());
      };

      push = emit;
      for (const ev of queued.splice(0)) emit(ev);

      const alive = setIntervalFn(() => {
        writing = writing
          .then(() => (stream.aborted ? undefined : stream.write(": alive\n\n")))
          .catch(() => resolveDone());
      }, 20e3);

      try {
        await done;
        await writing;
      } finally {
        clearIntervalFn(alive);
        unsub();
      }
    });
    // Override streamSSE's default Cache-Control: no-cache so live command chunks are never stored
    res.headers.set("cache-control", "no-store");
    return res;
  });
  app.post("/api/cli/runs/:id/stop", (c) => {
    const run = runner.stopRun(c.req.param("id"));
    if (!run) return c.json({ error: "Run not found", code: "UNKNOWN_RUN" }, 404);
    return c.json({ ok: true, run });
  });
  app.get("/api/cli/templates", (c) => fresh(c, templates.listWithWarning()));
  app.post(
    "/api/cli/templates",
    zValidator("json", CliTemplateUpsertSchema, (result, c) => {
      if (!result.success) {
        return c.json(
          { error: result.error.issues[0]?.message ?? "Invalid template payload" },
          400,
        );
      }
    }),
    (c) => {
      try {
        return c.json(templates.upsert(c.req.valid("json")));
      } catch (e) {
        const msg = safeErr(e);
        return c.json({ error: msg }, msg.includes("Malformed") ? 409 : 400);
      }
    },
  );
  app.delete("/api/cli/templates/:id", (c) => {
    try {
      const res = templates.remove(c.req.param("id"));
      if (!res.removed) return c.json({ error: "Template not found" }, 404);
      return c.json({ ok: true, templates: res.templates });
    } catch (e) {
      const msg = safeErr(e);
      return c.json({ error: msg }, msg.includes("Malformed") ? 409 : 400);
    }
  });

  app.get(`${BASIS_URL_PREFIX}*`, (c) => {
    const file = basisAssetFile(film.PROJECT, c.req.path);
    if (!file) return c.body(null, 404);
    return sendFile(c, file, { pack: !PACKED.test(file) });
  });

  app.get("*", (c) => {
    const url = decodeURIComponent(c.req.path);
    const lite = url.startsWith("/lite/");
    const root = lite ? film.LITE : film.PUBLIC;
    const file = join(root, lite ? url.slice(5) : url);
    if (!inside(root, file) || !existsSync(file) || statSync(file).isDirectory())
      return c.body(null, 404);
    return sendFile(c, file, { pack: !PACKED.test(file) });
  });
  app.onError((e, c) => {
    console.log(`${c.req.method} ${c.req.path}: ${e.message}`);
    return e instanceof HTTPException ? e.getResponse() : c.body(null, 500);
  });
  return app;
};
