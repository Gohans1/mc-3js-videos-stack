import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { computeRenderBuildInputs } from "./render-cache.mjs";
import { staleVideo } from "./stale.mjs";
import { filmPicture, filmVideo, probeVideo, readRenderEvidence } from "./video.mjs";
import { workspacePackageSources } from "./workspace.mjs";

const DRAFT = "renders/draft_video.mp4";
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

export const draftFrame = (project, second, out) => {
  const file = resolve(project, DRAFT);
  const draw = "run bun run render clip, then this command again";
  if (!existsSync(file) || !filmVideo(project, file))
    throw new Error(`no ${DRAFT} to take the After picture from: ${draw}`);
  const since = readRenderEvidence(file)?.codeReadAt;
  if (!since)
    throw new Error(
      `${DRAFT} does not record when its code was read (an older render, or joined spans): ${draw}`,
    );
  const stale = staleVideo(project, DRAFT, { since, shared: sharedCode() });
  if (stale) throw new Error(`${stale.message}; then run this command again`);
  const video = probeVideo(file);
  if (!video) throw new Error(`${DRAFT} does not open: ${draw}`);
  const picture = filmPicture(project, file);
  const crop = picture ? ["-vf", `crop=${picture.width}:${picture.height}:0:0`] : [];
  const at = Math.floor(second * video.fps + 1e-6);
  for (const frame of [at, at - 1]) {
    const from = String(Math.max(0, (frame - 0.5) / video.fps));
    const args = ["-v", "error", "-y", "-ss", from, "-i", file, "-frames:v", "1", "-q:v", "3"];
    spawnSync("ffmpeg", args.concat(crop, out), { timeout: 60_000, windowsHide: true });
    if (existsSync(out)) return;
  }
  throw new Error(`${DRAFT} ends before ${+second.toFixed(2)} s: ${draw}`);
};
