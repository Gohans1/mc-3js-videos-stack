import { execFile, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createWriteStream, existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";

import { zValidator } from "@hono/zod-validator";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";

import { ROOT } from "../../../scripts/vault.mjs";
import { audioInfo, wavInfo } from "./sound.mjs";
import { assertInsideDir } from "./voice-map.mjs";

export const AUDIO_IMPORT_PATH = "/api/audio-assets/import";
const MAX_INPUT = 100 * 1024 * 1024;
const MAX_PCM = 512 * 1024 * 1024;
const MAX_BODY = MAX_INPUT + 64 * 1024;
const exec = promisify(execFile);
const formats =
  "wav,w64,mp3,ogg,flac,mov,aac,aiff,asf,matroska,webm,ac3,eac3,amr,au,caf,ape,tta,wv,mpc,mpc8";
const kinds = z.enum(["voice", "sfx", "bgm"]);
const openFolderInput = z.object({ id: z.string().min(1).max(40) });
const SOUND_ID = /^\w[\w.-]*$/;
const BANNED_IDS = new Set(["__proto__", "constructor", "prototype"]);
const promoteGlobalInput = z.object({
  id: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .refine((v) => SOUND_ID.test(v) && !BANNED_IDS.has(v), "Invalid sound ID"),
  title: z.string().trim().min(1).max(200).optional(),
});
const useInput = z.object({
  source: z.enum(["take", "try", "playground"]),
  file: z.string().min(1).max(200),
  scope: z.enum(["project", "global"]).default("project"),
  title: z.string().trim().min(1).max(200).optional(),
});

const error = (message, status) => Object.assign(new Error(message), { status });
const validate = (schema) =>
  zValidator("json", schema, (result, c) => {
    if (!result.success) return c.json({ error: "Invalid audio asset request" }, 400);
  });

const playable = async (input, output) => {
  try {
    await exec(
      "ffmpeg",
      [
        "-v",
        "error",
        "-nostdin",
        "-xerror",
        "-protocol_whitelist",
        "file",
        "-format_whitelist",
        formats,
        "-i",
        input,
        "-map",
        "0:a:0",
        "-map_metadata",
        "-1",
        "-map_chapters",
        "-1",
        "-c:a",
        "pcm_f32le",
        "-fs",
        String(MAX_PCM),
        output,
      ],
      { timeout: 60_000, maxBuffer: 128 * 1024, windowsHide: true },
    );
  } catch (cause) {
    if (cause.code === "ENOENT") throw error("FFmpeg is required to import audio", 503);
    if (cause.killed) throw error("Audio conversion timed out", 408);
    throw error("This file has no readable audio in a supported format", 422);
  }
  if ((await stat(output)).size >= MAX_PCM)
    throw error("Decoded audio exceeds the 512 MB limit", 413);
  if (!(wavInfo(output)?.seconds > 0)) throw error("The audio is empty or unreadable", 422);
};

const saveAsset = async (film, kind, blob, filename, title) => {
  if (!blob.size || blob.size > MAX_INPUT)
    throw error("Choose an audio file between 1 byte and 100 MB", 413);
  const base = assertInsideDir(
    film.PROJECT,
    join(film.sound.DIR, kind, "imported"),
    "Audio import folder",
  );
  await mkdir(base, { recursive: true });
  const staging = await mkdtemp(join(base, ".import-"));
  const extension = extname(filename).toLowerCase();
  const original = join(
    staging,
    `.original${/^\.[a-z0-9]{1,8}$/.test(extension) ? extension : ""}`,
  );
  const hash = createHash("sha256");
  try {
    await pipeline(
      blob.stream(),
      new Transform({
        transform(chunk, _encoding, done) {
          hash.update(chunk);
          done(null, chunk);
        },
      }),
      createWriteStream(original, { flags: "wx" }),
    );
    const label = title ?? (basename(filename, extname(filename)).slice(0, 200) || "Audio");
    const stem = label
      .normalize("NFKD")
      .replace(/[^\w-]+/g, "-")
      .replace(/^-+|-+$/g, "");
    const name = `import-${kind}-${stem.slice(0, 36) || "audio"}-${hash.digest("hex").slice(0, 24)}`;
    const dir = join(base, name);
    let published = false;
    if (!film.sound.fileOf(name)) {
      await playable(original, join(staging, `${name}.wav`));
      await writeFile(
        join(staging, ".asset.json"),
        JSON.stringify({ title: label, filename, importedAt: Date.now() }),
      );
      try {
        await rename(staging, dir);
        published = true;
        film.sound?.invalidateLocal?.();
      } catch (cause) {
        if (!["EEXIST", "ENOTEMPTY", "EPERM"].includes(cause.code) || !film.sound.fileOf(name))
          throw cause;
      }
    }
    const item = film.sound.library().find((candidate) => candidate.name === name);
    if (!item) throw error("The imported audio could not be indexed", 500);
    return { item, published };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
};

const foldersFor = (film, playground, vault) => {
  const project = film.PROJECT;
  if (!project) return [];
  const sound = film.sound;
  const globalSound =
    sound?.VAULTS?.findLast((folder) => basename(folder) !== "mc-sound") ?? join(vault, "sound");
  const globalSfx = join(globalSound, "sfx");
  const folders = [];
  const add = (id, label, root, ...parts) => {
    if (root) folders.push({ id, label, path: join(root, ...parts) });
  };
  add("voice-imports", "Project voice imports", sound?.DIR, "voice", "imported");
  add(
    "voice-project",
    "Project voice takes",
    film.voice?.TAKES_DIR ?? join(project, "voice/takes"),
  );
  add(
    "voice-tries",
    "Project voice alternatives",
    film.voice?.TRY_DIR ?? join(project, "voice/try"),
  );
  add("voice-playground-project", "Project Playground recordings", playground.storageDir, "audio");
  add(
    "voice-playground-global",
    "Global Playground recordings",
    playground.forScope?.("global")?.storageDir,
    "audio",
  );
  add("sfx-project", "Project sound effects", sound?.DIR);
  add("bgm-project", "Project music", sound?.DIR, "bgm");
  add(
    "sfx-global",
    "Global sound effects",
    statSync(globalSfx, { throwIfNoEntry: false })?.isDirectory() ? globalSfx : globalSound,
  );
  add("bgm-global", "Global music", globalSound, "bgm");
  add("assets-project", "Project assets", project, "assets");
  add("assets-global", "Global assets", vault);
  add("openfilm-global", "Global OpenFilm assets", vault, "openfilm", "library");
  add("props-project", "Project props", project, "src", "props");
  add("props-global", "Global props", vault, "props");
  return folders;
};

const reveal = (path) =>
  new Promise((resolve, reject) => {
    const command =
      process.platform === "win32"
        ? "explorer.exe"
        : process.platform === "darwin"
          ? "open"
          : "xdg-open";
    const child = spawn(command, [path], { detached: true, stdio: "ignore", windowsHide: true });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });

const isInsidePath = (root, candidate) => {
  const rel = relative(root, candidate);
  return Boolean(rel) && !rel.startsWith("..") && !isAbsolute(rel);
};

const safeRegularFile = (boundRoot, candidate) => {
  if (!candidate || !existsSync(candidate)) return null;
  try {
    if (lstatSync(candidate).isSymbolicLink()) return null;
    const realBound = realpathSync(boundRoot);
    const realFile = realpathSync(candidate);
    if (!isInsidePath(realBound, realFile) || !statSync(realFile).isFile()) return null;
    return realFile;
  } catch {
    return null;
  }
};

const readJsonQuiet = (file) => {
  if (!file || !existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

const findSoundInDirBounded = (boundRoot, startDir, id, maxDepth = 5) => {
  const wavName = `${id}.wav`;
  const oggName = `${id}.ogg`;
  let oggMatch = null;
  const visit = (dir, depth) => {
    if (depth > maxDepth || !existsSync(dir)) return null;
    let entries;
    try {
      if (lstatSync(dir).isSymbolicLink()) return null;
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return null;
    }
    const subdirs = [];
    for (const d of entries) {
      if (d.name.startsWith(".") || d.name === "node_modules") continue;
      const full = join(dir, d.name);
      if (d.isDirectory()) {
        subdirs.push(full);
      } else if (d.name === wavName) {
        const safe = safeRegularFile(boundRoot, full);
        if (safe) return safe;
      } else if (d.name === oggName && !oggMatch) {
        oggMatch = safeRegularFile(boundRoot, full);
      }
    }
    for (const sub of subdirs) {
      const hit = visit(sub, depth + 1);
      if (hit) return hit;
    }
    return null;
  };
  return visit(startDir, 0) ?? oggMatch;
};

const findLocalSoundAcrossFilms = (film, id) => {
  const currentFile = film.sound?.fileOf?.(id);
  if (currentFile) {
    return { file: currentFile, fromFilm: basename(film.PROJECT), filmDir: film.PROJECT };
  }
  const roots = new Set();
  if (film.PROJECT) {
    const parent = dirname(resolve(film.PROJECT));
    if (basename(parent) === "films") roots.add(parent);
  }
  const repoFilms = join(ROOT, "films");
  if (existsSync(repoFilms)) roots.add(resolve(repoFilms));

  const quickRelPaths = [
    join("sound", "sfx", "imported", id, `${id}.wav`),
    join("sound", "sfx", "sfx", "imported", id, `${id}.wav`),
    join("sound", "bgm", "imported", id, `${id}.wav`),
    join("sound", "sfx", "bgm", "imported", id, `${id}.wav`),
    join("sound", "voice", "imported", id, `${id}.wav`),
    join("sound", "sfx", "voice", "imported", id, `${id}.wav`),
    join("sound", "sfx", `${id}.wav`),
    join("sound", "bgm", `${id}.wav`),
    join("sound", "sfx", "imported", id, `${id}.ogg`),
    join("sound", "sfx", "sfx", "imported", id, `${id}.ogg`),
    join("sound", "bgm", "imported", id, `${id}.ogg`),
    join("sound", "sfx", "bgm", "imported", id, `${id}.ogg`),
  ];

  for (const filmsRoot of roots) {
    let dirs;
    try {
      dirs = readdirSync(filmsRoot, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const d of dirs) {
      if (!d.isDirectory() || d.name.startsWith(".")) continue;
      const filmDir = join(filmsRoot, d.name);
      if (resolve(filmDir) === resolve(film.PROJECT)) continue;
      for (const rel of quickRelPaths) {
        const hit = safeRegularFile(filmDir, join(filmDir, rel));
        if (hit) return { file: hit, fromFilm: d.name, filmDir };
      }
      const soundDir = join(filmDir, "sound");
      const deepHit = findSoundInDirBounded(filmDir, soundDir, id, 5);
      if (deepHit) return { file: deepHit, fromFilm: d.name, filmDir };
    }
  }
  return null;
};

let sourcesWriteQueue = Promise.resolve();
const updateVaultSourcesJson = (vaultDir, id, entry) => {
  const run = async () => {
    const sourcesPath = join(vaultDir, "SOURCES.json");
    const existing = readJsonQuiet(sourcesPath) ?? {};
    const next = { ...existing, [id]: { ...existing[id], ...entry } };
    const tmp = join(vaultDir, `.SOURCES.${randomUUID().slice(0, 8)}.tmp`);
    await writeFile(tmp, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    try {
      await rename(tmp, sourcesPath);
    } catch (cause) {
      await rm(tmp, { force: true }).catch(() => {});
      throw cause;
    }
  };
  const nextJob = sourcesWriteQueue.then(run, run);
  sourcesWriteQueue = nextJob.catch(() => {});
  return nextJob;
};

export const promoteAssetToGlobal = async ({ film, vault, id, title }) => {
  const globalSound =
    film.sound?.VAULTS?.findLast((folder) => basename(folder) !== "mc-sound") ??
    (vault ? join(vault, "sound") : null);
  if (!globalSound) throw error("No global sound vault is configured", 500);
  await mkdir(globalSound, { recursive: true });
  const realGlobal = realpathSync(globalSound);

  const existingDirect = film.sound?.fileOf?.(id);
  if (existingDirect) {
    try {
      const realExisting = realpathSync(existingDirect);
      if (isInsidePath(realGlobal, realExisting)) {
        const item = film.sound.library().find((candidate) => candidate.name === id);
        if (item) return { item, alreadyGlobal: true, fromFilm: null };
      }
    } catch {}
  }

  const located = findLocalSoundAcrossFilms(film, id);
  if (!located) {
    throw error(
      "Could not find this sound file in this film or any sibling film folder on disk",
      404,
    );
  }

  const assetMeta = readJsonQuiet(join(dirname(located.file), ".asset.json"));
  const filmSources =
    readJsonQuiet(join(located.filmDir, "sound", "SOURCES.json")) ??
    readJsonQuiet(join(located.filmDir, "sound", "sfx", "SOURCES.json")) ??
    {};
  const srcMeta =
    filmSources[id] && typeof filmSources[id] === "object" ? filmSources[id] : null;
  const resolvedKind =
    srcMeta?.kind === "bgm" ||
    id.startsWith("import-bgm-") ||
    /[\\/]bgm[\\/]/i.test(located.file)
      ? "bgm"
      : "sfx";
  const ext = extname(located.file).toLowerCase() === ".ogg" ? ".ogg" : ".wav";
  const destDir = join(globalSound, resolvedKind, "imported");
  await mkdir(destDir, { recursive: true });
  const destFile = join(destDir, `${id}${ext}`);
  const tmpFile = join(destDir, `.${id}.${randomUUID().slice(0, 8)}.tmp`);
  await copyFile(located.file, tmpFile);
  try {
    await rename(tmpFile, destFile);
  } catch (cause) {
    await rm(tmpFile, { force: true }).catch(() => {});
    throw cause;
  }

  const info = audioInfo(destFile);
  const resolvedTitle =
    (typeof assetMeta?.title === "string" && assetMeta.title.trim()) ||
    (typeof srcMeta?.title === "string" && srcMeta.title.trim()) ||
    title ||
    id;
  await updateVaultSourcesJson(globalSound, id, {
    title: resolvedTitle,
    source: "imported",
    kind: resolvedKind,
    category: "imported",
    origin: "real",
    ...(Number.isFinite(info?.seconds) && info.seconds > 0
      ? { seconds: Number(info.seconds.toFixed(3)) }
      : {}),
  });

  film.sound?.invalidateVault?.();
  const item = film.sound?.library?.().find((candidate) => candidate.name === id);
  if (!item) throw error("Copied to Global vault, but could not index the sound", 500);
  return { item, alreadyGlobal: false, fromFilm: located.fromFilm };
};

export const mountAudioAssets = (app, { film, playground, vault, send }) => {
  const save = async (c, kind, file, filename, title) => {
    try {
      const { item, published } = await saveAsset(film, kind, file, filename, title);
      if (published) send?.("audio-assets");
      return c.json({ item }, 201);
    } catch (cause) {
      return c.json(
        { error: cause.status ? cause.message : "Unable to store the audio asset" },
        cause.status ?? 500,
      );
    }
  };
  app.get("/api/audio-assets", (c) => {
    c.header("cache-control", "no-store");
    const library = film.sound?.library?.().filter((item) => item.audioAssetKind) ?? [];
    return c.json({ library });
  });
  app.get("/api/audio-assets/folders", (c) => {
    c.header("cache-control", "no-store");
    return c.json({ folders: foldersFor(film, playground, vault) });
  });
  app.post("/api/audio-assets/reveal", validate(openFolderInput), async (c) => {
    const host = new URL(c.req.url).hostname;
    if (!["localhost", "127.0.0.1", "[::1]"].includes(host))
      return c.json({ error: "Open folders from the Studio on this computer" }, 403);
    const { id } = c.req.valid("json");
    const folder = foldersFor(film, playground, vault).find((entry) => entry.id === id);
    if (!folder) return c.json({ error: "Unknown asset folder" }, 404);
    try {
      await mkdir(folder.path, { recursive: true });
      await reveal(folder.path);
      return c.json({ ok: true });
    } catch {
      return c.json({ error: "Unable to open this asset folder" }, 500);
    }
  });
  app.post(
    AUDIO_IMPORT_PATH,
    bodyLimit({
      maxSize: MAX_BODY,
      onError: (c) => c.json({ error: "Audio upload exceeds 100 MB" }, 413),
    }),
    async (c) => {
      if (!film.sound?.DIR) return c.json({ error: "This film has no audio timeline" }, 404);
      let body;
      try {
        body = await c.req.formData();
      } catch {
        return c.json({ error: "Upload an audio file using multipart form data" }, 400);
      }
      const file = body.get("file");
      const kind = kinds.safeParse(body.get("kind"));
      if (!(file instanceof File) || !kind.success)
        return c.json({ error: "Choose an audio file and its track type" }, 400);
      return save(c, kind.data, file, file.name);
    },
  );
  app.post("/api/audio-assets/use", validate(useInput), async (c) => {
    if (!film.sound?.DIR) return c.json({ error: "This film has no audio timeline" }, 404);
    const { source, file, scope, title } = c.req.valid("json");
    const path =
      source === "playground"
        ? playground.forScope?.(scope)?.audioFile?.(file)
        : film.voice?.audioFile(source === "take" ? "takes" : "try", file);
    const found = path && Bun.file(path);
    if (!found || !(await found.exists()))
      return c.json({ error: "The voice audio is unavailable" }, 404);
    return save(c, "voice", found, file, title);
  });
  app.post("/api/audio-assets/promote-global", validate(promoteGlobalInput), async (c) => {
    if (!film.sound?.DIR) return c.json({ error: "This film has no audio timeline" }, 404);
    const { id, title } = c.req.valid("json");
    try {
      const result = await promoteAssetToGlobal({ film, vault, id, title });
      if (!result.alreadyGlobal) send?.("audio-assets");
      return c.json({ ok: true, ...result });
    } catch (cause) {
      return c.json(
        { error: cause.status ? cause.message : "Unable to promote sound to Global library" },
        cause.status ?? 500,
      );
    }
  });
};
