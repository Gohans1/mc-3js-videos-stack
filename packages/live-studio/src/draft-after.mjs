import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { parseFileJson } from "./file-json.ts";
import { heardLength } from "./film.mjs";
import { computeRenderBuildInputs } from "./render-cache.mjs";
import { staleVideo } from "./stale.mjs";
import { filmPicture, filmVideo, probeVideo, readRenderEvidence } from "./video.mjs";
import { workspacePackageSources } from "./workspace.mjs";

const DRAFT = "renders/draft_video.mp4";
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

const spanAround = (project, second) => {
  let conf = {};
  try {
    const pkg = parseFileJson(readFileSync(resolve(project, "package.json"), "utf8"));
    conf = pkg["live-studio"] ?? {};
  } catch {}
  const length = heardLength(project, conf)?.layers ?? Infinity;
  const to = Math.min(Math.ceil(second + 2), Math.floor(length * 100) / 100);
  if (second >= to) return null;
  return `${Math.max(0, Math.floor(second - 2))},${to}`;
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
