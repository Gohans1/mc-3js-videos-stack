import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { parseFileJson } from "./file-json.ts";
import { heardLength } from "./film.mjs";
import { seenSound } from "./narration.ts";
import { computeRenderBuildInputs } from "./render-cache.mjs";
import { staleVideo } from "./stale.mjs";
import { filmPicture, filmVideo, probeVideo, readRenderEvidence } from "./video.mjs";
import { workspacePackageSources } from "./workspace.mjs";

const DRAFT = "renders/draft_video.mp4";
const SOUND_FILE = /\.(?:wav|mp3|ogg|m4a|aac|flac|opus)$/i;
const NOT_INPUTS = new Set(["node_modules", "renders", "notes", "references"]);
const SPAN = /^span_\d+(?:\.\d+)?-\d+(?:\.\d+)?(?:_\d+)?\.mp4$/;
const STUDIO = fileURLToPath(new URL("..", import.meta.url));
const PATCHES = resolve(STUDIO, "../../patches");
const LOCKFILE = resolve(STUDIO, "../../bun.lock");

const filesIn = (dir) =>
  existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true, recursive: true })
        .filter((e) => e.isFile() && !/\.md$|\.(test|spec)\.[^.]+$/i.test(e.name))
        .map((e) => join(e.parentPath, e.name))
    : [];

const sharedCode = () => [
  ...[...workspacePackageSources(), PATCHES].flatMap(filesIn),
  ...computeRenderBuildInputs(STUDIO),
  ...[LOCKFILE].filter(existsSync),
];

const takeFrame = (project, rel, second, shared, out) => {
  const file = resolve(project, rel);
  const where = existsSync(file) && filmVideo(project, file);
  if (!where) return `no ${rel}`;
  const since = readRenderEvidence(file)?.codeReadAt;
  if (!since) return `${rel} does not record when its code was read (an older render, or joined spans)`;
  const stale = staleVideo(project, rel, { since, shared });
  if (stale) return stale.message.split("; ")[0];
  const video = probeVideo(file);
  if (!video) return `${rel} does not open`;
  const picture = filmPicture(project, file);
  const crop = picture ? ["-vf", `crop=${picture.width}:${picture.height}:0:0`] : [];
  const at = Math.floor((second - where.start) * video.fps + 1e-6);
  for (const frame of at < 0 ? [] : [at, at - 1]) {
    const from = String(Math.max(0, (frame - 0.5) / video.fps));
    const args = ["-v", "error", "-y", "-ss", from, "-i", file, "-frames:v", "1", "-q:v", "3"];
    spawnSync("ffmpeg", args.concat(crop, out), { timeout: 60_000, windowsHide: true });
    if (existsSync(out)) return null;
  }
  return `${rel} ends before ${+second.toFixed(2)} s`;
};

const spansNewestFirst = (project) => {
  const dir = resolve(project, "renders");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => SPAN.test(name))
    .map((name) => `renders/${name}`)
    .flatMap((rel) => {
      const evidence = readRenderEvidence(resolve(project, rel));
      return evidence?.codeReadAt && !evidence.otherPicture ? [{ rel, evidence }] : [];
    })
    .sort((a, b) => b.evidence.codeReadAt - a.evidence.codeReadAt)
    .map(({ rel }) => rel);
};

const readJson = (file) => {
  try {
    return parseFileJson(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

const filmConfig = (project) => readJson(resolve(project, "package.json"))?.["live-studio"] ?? {};

const inputsOf = (dir, skip) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name.startsWith(".") || skip?.has(entry.name)) return [];
    const path = join(dir, entry.name);
    return entry.isDirectory() ? inputsOf(path) : [path];
  });

export const soundOnlyChange = (project, since) => {
  const from = Date.parse(since);
  if (!from) return null;
  const changed = [...inputsOf(project, NOT_INPUTS), ...sharedCode()].filter(
    (file) => statSync(file).mtimeMs > from,
  );
  const timeline = resolve(project, filmConfig(project).soundTimeline ?? "src/timeline/audio.json");
  const mouthsFollowIt = Boolean(seenSound(readJson(timeline)).narration);
  const isSound = (file) =>
    SOUND_FILE.test(file) || (!mouthsFollowIt && resolve(file) === timeline);
  if (!changed.length || !changed.every(isSound)) return null;
  return changed.map((file) => relative(project, file).replaceAll("\\", "/")).join(", ");
};

export const spanAround = (project, second) => {
  const length = heardLength(project, filmConfig(project))?.layers ?? Infinity;
  if (second > length + 1e-3) return null;
  const to = Math.min(Math.ceil(second + 2), Math.floor(length * 100) / 100);
  return `${Math.max(0, Math.floor(Math.min(second, to) - 2))},${to}`;
};

export const draftFrame = (project, second, out) => {
  const shared = sharedCode();
  const why = takeFrame(project, DRAFT, second, shared, out);
  if (!why) return DRAFT;
  const span = spansNewestFirst(project).find(
    (rel) => !takeFrame(project, rel, second, shared, out),
  );
  if (span) return span;
  const around = spanAround(project, second);
  const at = +second.toFixed(2);
  if (!around) throw new Error(`${why}, and the film now ends before the note's ${at} s`);
  throw new Error(
    `${why}, and no current renders/span_*.mp4 shows ${at} s: run bun run render clip --span ${around}, then this command again`,
  );
};

if (import.meta.main) {
  const [question, id, claimedAt, out] = process.argv.slice(2);
  const project = process.cwd();
  const heardSecond = async () => {
    const { noteMoment } = await import("../../../scripts/at.ts");
    const second = noteMoment(project, id)?.heard;
    return second >= 0 ? second : undefined;
  };
  const span = async () => {
    try {
      const second = await heardSecond();
      return { second, span: second === undefined ? null : spanAround(project, second) };
    } catch (e) {
      return { broken: e.message };
    }
  };
  const frame = async () => {
    const sounds = claimedAt && soundOnlyChange(project, claimedAt);
    if (sounds) return { sounds };
    const second = await heardSecond();
    if (second === undefined) return { noSecond: true };
    try {
      return { source: draftFrame(project, second, out) };
    } catch (e) {
      return { missing: e.message };
    }
  };
  console.log(JSON.stringify(question === "span" ? await span() : await frame()));
}
