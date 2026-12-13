import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";

import {
  evaluateLightingSequence,
  evaluateLightingStill,
  measureLightingFrame,
  type LightingFrameMetrics,
  type LightingQcResult,
} from "../../packages/live-studio/checks/lighting-qc.ts";
import { parseFileJson } from "../../packages/live-studio/src/file-json.ts";
import { ratioOf } from "../../packages/live-studio/src/frame.ts";
import { cameraCutSeconds } from "../../packages/live-studio/src/timing-state.mjs";
import { renderCuts } from "../../packages/live-studio/src/video.mjs";

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff"]);

export interface LightingAuditOptions {
  filmDir?: string | null;
  pkg?: Record<string, unknown> | null;
  fps?: number;
  cuts?: number[];
  fadeWindows?: Array<[number, number]>;
  pictureHeight?: number | null;
  skipStartSec?: number;
}

export interface LightingAuditOutput {
  target: string;
  kind: "image" | "video";
  fps: number | null;
  cutsUsed: number[];
  fadeWindows: Array<[number, number]>;
  result: LightingQcResult;
}

function readJsonSafe<T = unknown>(file: string): T | null {
  try {
    return existsSync(file) ? (parseFileJson(readFileSync(file, "utf8")) as T) : null;
  } catch {
    return null;
  }
}

export function isImageFile(filePath: string): boolean {
  return IMAGE_EXTS.has(extname(filePath).toLowerCase());
}

function probeMediaDimensions(filePath: string): { width: number; height: number; fps: number | null } | string {
  const r = spawnSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=width,height,r_frame_rate",
      "-of",
      "json",
      filePath,
    ],
    { encoding: "utf8", windowsHide: true, timeout: 30_000 },
  );
  if (r.error) return `ffprobe not found: ${r.error.message}`;
  if (r.status !== 0) return `ffprobe failed on ${filePath}: ${(r.stderr || "").trim()}`;
  try {
    const stream = JSON.parse(r.stdout || "{}").streams?.[0] as
      | { width?: number; height?: number; r_frame_rate?: string }
      | undefined;
    const width = Number(stream?.width);
    const height = Number(stream?.height);
    if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
      return `could not read dimensions of ${filePath}`;
    }
    const [num, den] = (stream?.r_frame_rate ?? "").split("/").map(Number);
    const fps = Number.isFinite(num) && num > 0 && Number.isFinite(den) && den > 0 ? num / den : null;
    return { width, height, fps };
  } catch {
    return `invalid ffprobe JSON for ${filePath}`;
  }
}

function detectDraftPictureHeight(
  width: number,
  height: number,
  filePath: string,
  pkg?: Record<string, unknown> | null,
): number | null {
  const name = basename(filePath).toLowerCase();
  const ratio = pkg ? ratioOf(pkg) : height > width ? "9:16" : "16:9";
  const expectedH =
    ratio === "9:16"
      ? Math.floor((width * 16) / 9 / 2) * 2
      : Math.floor((width * 9) / 16 / 2) * 2;
  const bar = 2 * Math.round(expectedH * 0.028);
  const looksLikeDraftBar =
    expectedH > 0 && height > expectedH && Math.abs(height - (expectedH + bar)) <= 6;
  if (looksLikeDraftBar) return expectedH;
  if (
    pkg &&
    (/^(?:draft(?:_video)?|span_.*|c\d+)\.mp4$/i.test(name) || /^still_.*\.(?:jpg|jpeg|png)$/i.test(name)) &&
    expectedH > 0 &&
    height > expectedH + 16
  ) {
    return expectedH;
  }
  return null;
}

function collectFilmCutsAndFades(
  filmDir: string | null | undefined,
  pkg: Record<string, unknown> | null | undefined,
  videoPath: string,
): { cuts: number[]; fadeWindows: Array<[number, number]> } {
  if (!filmDir) return { cuts: [], fadeWindows: [] };
  const cutSet = new Set<number>();
  const fadeWindows: Array<[number, number]> = [];
  const conf = (pkg?.["live-studio"] as Record<string, unknown> | undefined) ?? {};

  try {
    const drawn = renderCuts(filmDir, videoPath);
    if ("times" in drawn) {
      for (const c of drawn.times) {
        if (typeof c === "number" && Number.isFinite(c)) cutSet.add(c);
      }
    }
  } catch {}

  const shotsRel =
    typeof conf.shotsTimeline === "string" ? conf.shotsTimeline : "src/timeline/shots.json";
  const shots = readJsonSafe<Array<{ t?: number; anim?: { in?: { fx?: string; len?: number }; out?: { fx?: string; len?: number } } }>>(
    join(filmDir, shotsRel),
  );
  if (Array.isArray(shots)) {
    for (let i = 0; i < shots.length; i++) {
      const s = shots[i];
      if (typeof s?.t === "number" && Number.isFinite(s.t)) {
        if (i > 0) cutSet.add(s.t);
        if (s.anim?.in?.fx === "fade") {
          const len = typeof s.anim.in.len === "number" && s.anim.in.len > 0 ? s.anim.in.len : 0.4;
          fadeWindows.push([s.t, s.t + len]);
        }
        if (s.anim?.out?.fx === "fade") {
          const nextT = shots[i + 1]?.t;
          if (typeof nextT === "number" && Number.isFinite(nextT)) {
            const len =
              typeof s.anim.out.len === "number" && s.anim.out.len > 0 ? s.anim.out.len : 0.4;
            fadeWindows.push([Math.max(s.t, nextT - len), nextT]);
          }
        }
      }
    }
  }

  const camRel = typeof conf.camTimeline === "string" ? conf.camTimeline : "src/timeline/cam.json";
  const camDoc = readJsonSafe<unknown>(join(filmDir, camRel));
  const camKeys = Array.isArray(camDoc)
    ? camDoc
    : camDoc && typeof camDoc === "object" && Array.isArray((camDoc as { keys?: unknown }).keys)
      ? (camDoc as { keys: unknown[] }).keys
      : null;
  if (camKeys) {
    for (const c of cameraCutSeconds(camKeys as Array<{ t: number; cut?: boolean }>)) {
      if (Number.isFinite(c)) cutSet.add(c);
    }
  }

  const fxRel = typeof conf.fxTimeline === "string" ? conf.fxTimeline : "src/timeline/fx.json";
  const fxDoc = readJsonSafe<Record<string, unknown>>(join(filmDir, fxRel));
  const blackKeys = Array.isArray(fxDoc?.black)
    ? (fxDoc.black as Array<{ t?: number; v?: number; value?: number }>)
    : null;
  if (blackKeys && blackKeys.length >= 2) {
    const sorted = blackKeys
      .filter((k) => typeof k?.t === "number" && Number.isFinite(k.t))
      .sort((a, b) => a.t! - b.t!);
    for (let i = 0; i < sorted.length; i++) {
      const val = sorted[i]!.v ?? sorted[i]!.value ?? 0;
      if (val > 0.15) {
        const start = i > 0 ? sorted[i - 1]!.t! : sorted[i]!.t!;
        const end = i + 1 < sorted.length ? sorted[i + 1]!.t! : sorted[i]!.t! + 0.5;
        fadeWindows.push([start, end]);
      }
    }
  }

  return { cuts: [...cutSet].sort((a, b) => a - b), fadeWindows };
}

function scaledDimensions(width: number, height: number, maxShort = 240): [number, number] {
  const shortSide = Math.min(width, height);
  if (shortSide <= maxShort) return [width, height];
  const scale = maxShort / shortSide;
  const w = Math.max(2, Math.round((width * scale) / 2) * 2);
  const h = Math.max(2, Math.round((height * scale) / 2) * 2);
  return [w, h];
}

export function auditLightingTarget(
  targetPath: string,
  opts: LightingAuditOptions = {},
): LightingAuditOutput | string {
  const absPath = resolve(targetPath);
  if (!existsSync(absPath)) return `Target not found: ${targetPath}`;

  const probed = probeMediaDimensions(absPath);
  if (typeof probed === "string") return probed;

  const cropH =
    opts.pictureHeight && opts.pictureHeight > 0 && opts.pictureHeight < probed.height
      ? opts.pictureHeight
      : detectDraftPictureHeight(probed.width, probed.height, absPath, opts.pkg);
  const srcW = probed.width;
  const srcH = cropH ?? probed.height;
  const isImage = isImageFile(absPath);
  const [outW, outH] = isImage ? [srcW, srcH] : scaledDimensions(srcW, srcH, 160);

  const sampleFps = isImage ? null : Math.max(1, Math.min(30, opts.fps ?? 10));
  const filters: string[] = [];
  if (cropH) filters.push(`crop=${srcW}:${cropH}:0:0`);
  if (sampleFps !== null) filters.push(`fps=${sampleFps}`);
  if (!isImage && (outW !== srcW || outH !== srcH)) {
    filters.push(`scale=${outW}:${outH}:flags=neighbor`);
  }

  const ffArgs = [
    "-v",
    "error",
    "-nostdin",
    "-i",
    absPath,
    ...(filters.length ? ["-vf", filters.join(",")] : []),
    ...(isImage ? ["-frames:v", "1"] : []),
    "-f",
    "rawvideo",
    "-pix_fmt",
    "rgba",
    "-",
  ];
  const r = spawnSync("ffmpeg", ffArgs, {
    windowsHide: true,
    timeout: 120_000,
    maxBuffer: 512 * 1024 * 1024,
  });
  if (r.error) return `ffmpeg not found: ${r.error.message}`;
  if (r.status !== 0) {
    const errText = Buffer.isBuffer(r.stderr) ? r.stderr.toString("utf8") : String(r.stderr ?? "");
    return `ffmpeg failed on ${targetPath}: ${errText.trim()}`;
  }

  const raw = r.stdout as Buffer;
  const frameBytes = outW * outH * 4;
  if (!raw || raw.length < frameBytes) {
    return `ffmpeg produced no RGBA frames for ${targetPath}`;
  }

  if (isImage) {
    const metrics = measureLightingFrame(
      new Uint8Array(raw.buffer, raw.byteOffset, frameBytes),
      outW,
      outH,
    );
    return {
      target: absPath,
      kind: "image",
      fps: null,
      cutsUsed: [],
      fadeWindows: [],
      result: evaluateLightingStill(metrics, basename(absPath)),
    };
  }

  const auto = collectFilmCutsAndFades(opts.filmDir, opts.pkg, absPath);
  const cutsUsed = opts.cuts !== undefined ? opts.cuts : auto.cuts;
  const fadeWindows = opts.fadeWindows !== undefined ? opts.fadeWindows : auto.fadeWindows;
  const frameCount = Math.floor(raw.length / frameBytes);
  const frames: Array<{ t: number; metrics: LightingFrameMetrics }> = [];
  for (let i = 0; i < frameCount; i++) {
    const slice = new Uint8Array(raw.buffer, raw.byteOffset + i * frameBytes, frameBytes);
    frames.push({
      t: i / sampleFps!,
      metrics: measureLightingFrame(slice, outW, outH, { decimate: false }),
    });
  }

  return {
    target: absPath,
    kind: "video",
    fps: sampleFps,
    cutsUsed,
    fadeWindows,
    result: evaluateLightingSequence(frames, {
      fps: sampleFps!,
      cuts: cutsUsed,
      fadeWindows,
      skipStartSec: opts.skipStartSec,
    }),
  };
}
