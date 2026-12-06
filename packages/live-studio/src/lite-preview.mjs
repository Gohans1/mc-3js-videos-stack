import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { probeCompareVideo } from "./compare-videos.mjs";

const exec = promisify(execFile);
export const LITE_PREVIEW_VERSION = "2";
const MAX_EDGE = 960;
const MAX_VIDEO_RATE = 900_000;
const AUDIO_RATE = 96_000;

export const liteVideoVersion = ({ size, mtimeMs }) => `${size}-${Math.round(mtimeMs)}`;

export const createLitePreviews = (root) => {
  const dir = join(root, "renders/live/lite-preview");
  const jobs = new Map();
  const location = (video, version) => {
    const prefix = createHash("sha256").update(video.rel).digest("hex") + "-";
    return { prefix, path: join(dir, `${prefix}v${LITE_PREVIEW_VERSION}-${version}.mp4`) };
  };

  const prepare = async (video, stat) => {
    const version = liteVideoVersion(stat);
    const { prefix, path } = location(video, version);
    if (existsSync(path)) return true;
    const pending = jobs.get(path);
    if (pending) return pending;
    if (jobs.size >= 2) return false;

    const job = (async () => {
      const meta = await probeCompareVideo(root, video.rel);
      if (!meta.ok || meta.duration <= 0 || meta.duration > 120) return false;
      if (
        Math.max(meta.width, meta.height) <= MAX_EDGE &&
        (stat.size * 8) / meta.duration <= MAX_VIDEO_RATE + AUDIO_RATE
      )
        return false;

      const tmp = `${path}.${randomUUID()}.tmp.mp4`;
      try {
        await mkdir(dir, { recursive: true });
        await exec(
          "ffmpeg",
          [
            "-nostdin",
            "-hide_banner",
            "-loglevel",
            "error",
            "-threads",
            "4",
            "-i",
            video.file,
            "-map",
            "0:V:0",
            "-map",
            "0:a:0?",
            "-vf",
            `scale=w=min(iw\\,${MAX_EDGE}):h=min(ih\\,${MAX_EDGE}):force_original_aspect_ratio=decrease:force_divisible_by=2`,
            "-c:v",
            "libx264",
            "-threads",
            "4",
            "-preset",
            "superfast",
            "-crf",
            "21",
            "-maxrate",
            String(MAX_VIDEO_RATE),
            "-bufsize",
            String(MAX_VIDEO_RATE / 2),
            "-force_key_frames",
            "expr:gte(t,n_forced*1)",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            String(AUDIO_RATE),
            "-movflags",
            "+faststart",
            tmp,
          ],
          { timeout: 90_000, windowsHide: true },
        );
        if (liteVideoVersion(statSync(video.file)) !== version) return false;
        await rename(tmp, path);
      } catch {
        return false;
      } finally {
        await rm(tmp, { force: true }).catch(() => {});
      }

      const entries = await readdir(dir).catch(() => []);
      await Promise.all(
        entries
          .filter(
            (name) =>
              name.startsWith(prefix) && !name.endsWith(".tmp.mp4") && join(dir, name) !== path,
          )
          .map((name) => rm(join(dir, name), { force: true }).catch(() => {})),
      );
      return true;
    })().finally(() => jobs.delete(path));
    jobs.set(path, job);
    return job;
  };

  return { prepare, file: (video, version) => location(video, version).path };
};
