import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, rmSync, statSync } from "node:fs";
import { copyFile, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { extname, join } from "node:path";

import { probeCompareVideo } from "./compare-videos.mjs";
import { attachChildToKillOnExit, killProcessTree } from "./kill-process.mjs";

export const LITE_PREVIEW_VERSION = "2";
export const LITE_PREVIEW_TIMEOUT_MS = 90_000;
export const LITE_PREVIEW_STALE_TEMP_MS = LITE_PREVIEW_TIMEOUT_MS * 2;
const MAX_EDGE = 960;
const MAX_VIDEO_RATE = 900_000;
const AUDIO_RATE = 96_000;

const isTempPreviewName = (name) => name.endsWith(".tmp.mp4") || name.includes(".src.");

export const liteVideoVersion = ({ size, mtimeMs }) => `${size}-${Math.round(mtimeMs)}`;

export const litePreviewFfmpegArgs = (input, output) => [
  "-nostdin",
  "-hide_banner",
  "-loglevel",
  "error",
  "-threads",
  "4",
  "-i",
  input,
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
  "-color_range",
  "tv",
  "-color_primaries",
  "bt709",
  "-color_trc",
  "bt709",
  "-colorspace",
  "bt709",
  "-x264-params",
  "colorprim=bt709:transfer=bt709:colormatrix=bt709:fullrange=off",
  "-c:a",
  "aac",
  "-aac_pns",
  "disable",
  "-b:a",
  String(AUDIO_RATE),
  "-movflags",
  "+faststart",
  output,
];

export const createLitePreviews = (
  root,
  {
    timeoutMs = LITE_PREVIEW_TIMEOUT_MS,
    staleTempAgeMs = timeoutMs * 2,
    now = Date.now,
    probeVideo = probeCompareVideo,
    spawnFfmpeg = (args, runTimeoutMs, onDone) =>
      execFile("ffmpeg", args, { timeout: runTimeoutMs, windowsHide: true }, onDone),
    killProcessTreeFn = killProcessTree,
  } = {},
) => {
  const dir = join(root, "renders/live/lite-preview");
  const jobs = new Map();
  const activePids = new Set();
  const activeChildren = new Map();
  const activeTemps = new Set();
  let closed = false;

  const runFfmpeg = (args, runTimeoutMs) =>
    new Promise((resolveExec, rejectExec) => {
      if (closed) {
        rejectExec(new Error("Lite previews closed"));
        return;
      }
      let settled = false;
      let child;
      const finish = (err) => {
        if (settled) return;
        settled = true;
        if (child?.pid) {
          activePids.delete(child.pid);
          activeChildren.delete(child.pid);
        }
        if (err) rejectExec(err);
        else resolveExec();
      };
      child = spawnFfmpeg(args, runTimeoutMs, finish);
      if (!settled && child?.pid) {
        activePids.add(child.pid);
        activeChildren.set(child.pid, child);
        attachChildToKillOnExit(child.pid);
        if (closed) {
          activePids.delete(child.pid);
          activeChildren.delete(child.pid);
          try {
            killProcessTreeFn(child.pid, () => {
              try {
                child.kill?.("SIGKILL");
              } catch {}
            });
          } catch {}
        }
      }
    });

  const isActiveTempPath = (fullPath) => {
    for (const entry of activeTemps) {
      if (entry.tmp === fullPath || entry.srcSnap === fullPath) return true;
    }
    return false;
  };

  const cleanup = async () => {
    if (closed) return 0;
    const entries = await readdir(dir).catch(() => []);
    if (closed || !entries.length) return 0;
    const cutoff = now() - staleTempAgeMs;
    let removed = 0;
    await Promise.all(
      entries
        .filter((name) => isTempPreviewName(name))
        .map(async (name) => {
          if (closed) return;
          const full = join(dir, name);
          if (isActiveTempPath(full)) return;
          const st = await stat(full).catch(() => null);
          if (!st?.isFile() || st.mtimeMs >= cutoff || isActiveTempPath(full)) return;
          await rm(full, { force: true }).catch(() => {});
          removed += 1;
        }),
    );
    return removed;
  };

  const close = () => {
    closed = true;
    for (const pid of activePids) {
      const child = activeChildren.get(pid);
      activePids.delete(pid);
      activeChildren.delete(pid);
      try {
        killProcessTreeFn(pid, () => {
          try {
            child?.kill?.("SIGKILL");
          } catch {}
        });
      } catch {}
    }
    for (const entry of activeTemps) {
      activeTemps.delete(entry);
      for (const filePath of [entry.tmp, entry.srcSnap]) {
        try {
          rmSync(filePath, { force: true, maxRetries: 5, retryDelay: 25 });
        } catch {}
      }
    }
  };

  void cleanup().catch(() => {});

  const location = (video, version) => {
    const prefix = createHash("sha256").update(video.rel).digest("hex") + "-";
    return { prefix, path: join(dir, `${prefix}v${LITE_PREVIEW_VERSION}-${version}.mp4`) };
  };

  const prepare = async (video, statInfo) => {
    if (closed) return false;
    const version = liteVideoVersion(statInfo);
    const { prefix, path } = location(video, version);
    if (existsSync(path)) return true;
    const pending = jobs.get(path);
    if (pending) return pending;
    if (jobs.size >= 2) return false;

    const job = (async () => {
      const meta = await probeVideo(root, video.rel);
      if (closed || !meta.ok || meta.duration <= 0 || meta.duration > 120) return false;
      if (
        Math.max(meta.width, meta.height) <= MAX_EDGE &&
        (statInfo.size * 8) / meta.duration <= MAX_VIDEO_RATE + AUDIO_RATE
      )
        return false;

      const tmp = `${path}.${randomUUID()}.tmp.mp4`;
      const srcSnap = `${path}.${randomUUID()}.src${extname(video.file) || ".mp4"}`;
      const activeEntry = { tmp, srcSnap };
      activeTemps.add(activeEntry);
      try {
        if (closed) return false;
        await mkdir(dir, { recursive: true });
        if (closed) return false;
        await copyFile(video.file, srcSnap);
        if (closed) return false;
        await runFfmpeg(litePreviewFfmpegArgs(srcSnap, tmp), timeoutMs);
        if (closed) return false;
        if (liteVideoVersion(statSync(video.file)) !== version) return false;
        await rename(tmp, path);
      } catch {
        return false;
      } finally {
        await Promise.all([
          rm(tmp, { force: true }).catch(() => {}),
          rm(srcSnap, { force: true }).catch(() => {}),
        ]);
        activeTemps.delete(activeEntry);
      }

      if (closed) return false;
      const entries = await readdir(dir).catch(() => []);
      await Promise.all(
        entries
          .filter(
            (name) =>
              name.startsWith(prefix) && !isTempPreviewName(name) && join(dir, name) !== path,
          )
          .map((name) => rm(join(dir, name), { force: true }).catch(() => {})),
      );
      await cleanup();
      return true;
    })().finally(() => jobs.delete(path));
    jobs.set(path, job);
    return job;
  };

  return { prepare, cleanup, close, file: (video, version) => location(video, version).path };
};
