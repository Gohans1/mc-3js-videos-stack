import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";

import { compareScopes, computeScopesConsistency, computeScopesFromRgba } from "../scopes-math.ts";

const MAX_FRAME_BUFFER = 64 * 1024 * 1024;
const FFMPEG_TIMEOUT_MS = 30_000;
const MAX_CONSISTENCY_FRAMES = 120;

export const parseCropSpec = (rawCrop) => {
  if (rawCrop === undefined || rawCrop === null || rawCrop === "") return null;
  let x;
  let y;
  let w;
  let h;
  if (typeof rawCrop === "string") {
    const parts = rawCrop.split(",").map((s) => Number(s.trim()));
    if (parts.length !== 4) {
      throw new Error(`Invalid crop "${rawCrop}": expected "x,y,w,h"`);
    }
    [x, y, w, h] = parts;
  } else if (typeof rawCrop === "object" && !Array.isArray(rawCrop)) {
    ({ x, y, w, h } = rawCrop);
  } else {
    throw new Error(`Invalid crop specification: expected "x,y,w,h" or { x, y, w, h }`);
  }
  if (
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    !Number.isInteger(w) ||
    !Number.isInteger(h) ||
    x < 0 ||
    y < 0 ||
    w <= 0 ||
    h <= 0
  ) {
    throw new Error(`Invalid crop bounds (${x},${y},${w},${h}): x,y must be >= 0 and w,h > 0`);
  }
  return { x, y, w, h };
};

export const probeMediaDimensions = (filePath) => {
  const res = spawnSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=width,height",
      "-of",
      "json",
      filePath,
    ],
    { encoding: "utf8", timeout: 10_000, windowsHide: true },
  );
  if (res.status !== 0) {
    const detail = String(res.stderr || "").trim();
    throw new Error(`ffprobe failed on "${filePath}": ${detail || `exit ${res.status}`}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(res.stdout);
  } catch (err) {
    throw new Error(`ffprobe returned invalid JSON for "${filePath}": ${err.message}`, {
      cause: err,
    });
  }
  const stream = parsed?.streams?.[0];
  const width = Number(stream?.width);
  const height = Number(stream?.height);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`No valid video/image stream found in "${filePath}"`);
  }
  return { width, height };
};

export const probeMediaDuration = (filePath) => {
  const res = spawnSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "json", filePath],
    { encoding: "utf8", timeout: 10_000, windowsHide: true },
  );
  if (res.status !== 0) {
    const detail = String(res.stderr || "").trim();
    throw new Error(`ffprobe duration failed on "${filePath}": ${detail || `exit ${res.status}`}`);
  }
  const parsed = JSON.parse(res.stdout);
  const dur = Number(parsed?.format?.duration);
  if (!Number.isFinite(dur) || dur <= 0) {
    throw new Error(`No valid media duration found in "${filePath}"`);
  }
  return dur;
};

export const decodeFrameRgba = (filePath, { at, crop } = {}) => {
  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    throw new Error(`Media file not found: "${filePath}"`);
  }
  if (at !== undefined && at !== null) {
    if (typeof at !== "number" || !Number.isFinite(at) || at < 0) {
      throw new Error(`Invalid --at timestamp: expected non-negative finite seconds, got ${at}`);
    }
  }
  const parsedCrop = parseCropSpec(crop);
  const { width, height } = probeMediaDimensions(filePath);
  if (parsedCrop) {
    if (parsedCrop.x + parsedCrop.w > width || parsedCrop.y + parsedCrop.h > height) {
      throw new Error(
        `Crop (${parsedCrop.x},${parsedCrop.y},${parsedCrop.w},${parsedCrop.h}) exceeds frame size ${width}x${height}`,
      );
    }
  }
  const outWidth = parsedCrop ? parsedCrop.w : width;
  const outHeight = parsedCrop ? parsedCrop.h : height;

  const args = ["-v", "error"];
  if (at !== undefined && at !== null) {
    args.push("-ss", String(at));
  }
  args.push("-i", filePath);
  if (parsedCrop) {
    args.push("-vf", `crop=${parsedCrop.w}:${parsedCrop.h}:${parsedCrop.x}:${parsedCrop.y}`);
  }
  args.push("-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgba", "-");

  const res = spawnSync("ffmpeg", args, {
    maxBuffer: MAX_FRAME_BUFFER,
    timeout: FFMPEG_TIMEOUT_MS,
    windowsHide: true,
  });
  if (res.status !== 0) {
    const detail = String(res.stderr || "").trim();
    throw new Error(`ffmpeg decode failed on "${filePath}": ${detail || `exit ${res.status}`}`);
  }
  const expectedBytes = outWidth * outHeight * 4;
  if (!res.stdout || res.stdout.length < expectedBytes) {
    throw new Error(
      `Decoded frame truncated for "${filePath}"${at !== undefined ? ` at ${at}s` : ""}: got ${res.stdout?.length ?? 0} bytes, expected ${expectedBytes}`,
    );
  }
  return {
    rgba: new Uint8Array(res.stdout.buffer, res.stdout.byteOffset, expectedBytes),
    width: outWidth,
    height: outHeight,
    crop: parsedCrop,
  };
};

export const readScopesFromMedia = (filePath, opts = {}) => {
  const frame = decodeFrameRgba(filePath, { at: opts.at, crop: opts.crop });
  const scopes = computeScopesFromRgba(frame.rgba, frame.width, frame.height, {
    cols: opts.cols,
    decimate: opts.decimate,
    vectorSize: opts.vectorSize,
    peakCount: opts.peakCount,
    skinToleranceDeg: opts.skinToleranceDeg,
    waveformMode: opts.waveformMode,
    paradeMode: opts.paradeMode,
    includeHls: opts.includeHls,
  });
  return {
    width: frame.width,
    height: frame.height,
    crop: frame.crop,
    scopes,
  };
};

const toNumberOrUndefined = (val, label) => {
  if (val === undefined || val === null || val === "") return undefined;
  const n = Number(val);
  if (!Number.isFinite(n)) {
    throw new Error(`Invalid ${label}: expected finite number, got ${JSON.stringify(val)}`);
  }
  return n;
};

export const registerScopesCommands = (registry) => {
  registry.register({
    id: "scopes.read",
    namespace: "scopes",
    summary:
      "Measure numeric waveform, RGB parade, 256-bin histogram, and YUV vectorscope from an image or video frame",
    effect: "read",
    params: {
      path: { type: "string", required: false, description: "Image or video file path" },
      file: { type: "string", required: false, description: "Alias for path" },
      image: { type: "string", required: false, description: "Alias for path" },
      at: { type: "number", required: false, description: "Timestamp in seconds for video input" },
      crop: {
        type: ["string", "object"],
        required: false,
        description: "Optional crop box x,y,w,h or { x, y, w, h }",
      },
      cols: { type: "number", required: false, description: "Waveform/parade column buckets (default 32)" },
      compare: { type: "string", required: false, description: "Optional reference image or video path" },
      refAt: { type: "number", required: false, description: "Reference timestamp in seconds (defaults to at)" },
      refCrop: {
        type: ["string", "object"],
        required: false,
        description: "Optional reference crop box x,y,w,h or { x, y, w, h }",
      },
      decimate: { type: "boolean", required: false, description: "Decimate large frames to <=480x270 (default true)" },
      waveformMode: {
        type: "string",
        enum: ["luma", "yc", "ycNoChroma"],
        default: "luma",
        description: "Waveform mode: luma, yc, or ycNoChroma",
      },
      paradeMode: {
        type: "string",
        enum: ["rgb", "yuv", "rgbWhite"],
        default: "rgb",
        description: "Parade mode: rgb, yuv, or rgbWhite",
      },
      includeHls: {
        type: "boolean",
        default: false,
        description: "Include HLS vectorscope hue/saturation summary",
      },
    },
    enabled() {
      return { ok: true };
    },
    async run(params, ctx) {
      const baseDir = ctx?.projectDir ?? process.cwd();
      const rawPath = params?.path ?? params?.file ?? params?.image;
      if (typeof rawPath !== "string" || !rawPath.trim()) {
        throw new Error('scopes.read requires "path" (image or video file)');
      }
      const absPath = resolve(baseDir, rawPath);
      const at = toNumberOrUndefined(params?.at, "at");
      const cols = toNumberOrUndefined(params?.cols, "cols");
      const decimate = params?.decimate === undefined ? true : Boolean(params.decimate);
      const waveformMode = params?.waveformMode ?? "luma";
      const paradeMode = params?.paradeMode ?? "rgb";
      const includeHls = params?.includeHls === true;
      const ours = readScopesFromMedia(absPath, {
        at,
        crop: params?.crop,
        cols,
        decimate,
        waveformMode,
        paradeMode,
        includeHls,
      });

      const result = {
        path: absPath,
        ...(at !== undefined && { at }),
        ...(ours.crop && { crop: ours.crop }),
        scopes: ours.scopes,
      };

      const rawCompare = params?.compare;
      if (typeof rawCompare === "string" && rawCompare.trim()) {
        const absRef = resolve(baseDir, rawCompare);
        const refAt = toNumberOrUndefined(params?.refAt, "refAt") ?? at;
        const ref = readScopesFromMedia(absRef, {
          at: refAt,
          crop: params?.refCrop,
          cols,
          decimate,
          waveformMode,
          paradeMode,
          includeHls,
        });
        result.reference = {
          path: absRef,
          ...(refAt !== undefined && { at: refAt }),
          ...(ref.crop && { crop: ref.crop }),
          scopes: ref.scopes,
        };
        result.comparison = compareScopes(ours.scopes, ref.scopes);
      }

      return {
        changed: [],
        result,
      };
    },
  });

  registry.register({
    id: "scopes.consistency",
    namespace: "scopes",
    summary:
      "Measure multi-frame temporal exposure, white-balance, saturation drift, flicker, and cut-boundary jumps",
    effect: "read",
    params: {
      path: { type: "string", required: false, description: "Video file path" },
      file: { type: "string", required: false, description: "Alias for path" },
      video: { type: "string", required: false, description: "Alias for path" },
      frames: { type: "array", required: false, description: "Explicit frame timestamps in seconds" },
      from: { type: "number", required: false, description: "Start time in seconds" },
      to: { type: "number", required: false, description: "End time in seconds" },
      step: { type: "number", required: false, description: "Sampling interval in seconds" },
      cuts: { type: "array", required: false, description: "Optional cut timestamps in seconds to check for jumps" },
      crop: {
        type: ["string", "object"],
        required: false,
        description: "Optional crop box x,y,w,h or { x, y, w, h }",
      },
      cols: { type: "number", required: false, description: "Waveform/parade column buckets (default 16)" },
      decimate: { type: "boolean", required: false, description: "Decimate large frames to <=480x270 (default true)" },
      includeHls: { type: "boolean", default: false, description: "Include HLS vectorscope per frame" },
    },
    enabled() {
      return { ok: true };
    },
    async run(params, ctx) {
      const baseDir = ctx?.projectDir ?? process.cwd();
      const rawPath = params?.path ?? params?.file ?? params?.video;
      if (typeof rawPath !== "string" || !rawPath.trim()) {
        throw new Error('scopes.consistency requires "path" (video file)');
      }
      const absPath = resolve(baseDir, rawPath);
      if (!existsSync(absPath) || !statSync(absPath).isFile()) {
        throw new Error(`Media file not found: "${absPath}"`);
      }

      let times = [];
      if (Array.isArray(params?.frames) && params.frames.length > 0) {
        times = params.frames.map((v, i) => {
          const n = Number(v);
          if (!Number.isFinite(n) || n < 0) {
            throw new Error(`Invalid frames[${i}]: expected non-negative finite seconds, got ${JSON.stringify(v)}`);
          }
          return n;
        });
      } else {
        const dur = probeMediaDuration(absPath);
        const from = toNumberOrUndefined(params?.from, "from") ?? 0;
        const to = toNumberOrUndefined(params?.to, "to") ?? Math.max(0, dur - 0.05);
        if (from < 0 || to < from) {
          throw new Error(`Invalid sampling range [${from}, ${to}]`);
        }
        const rawStep = toNumberOrUndefined(params?.step, "step");
        const span = Math.max(0, to - from);
        const step = rawStep !== undefined ? rawStep : span > 0 ? Math.max(0.25, span / 8) : 1;
        if (!Number.isFinite(step) || step <= 0) {
          throw new Error(`Invalid step: expected positive finite seconds, got ${step}`);
        }
        for (let t = from; t <= to + 1e-6; t += step) {
          times.push(Math.round(t * 10_000) / 10_000);
          if (times.length > MAX_CONSISTENCY_FRAMES) {
            throw new Error(
              `scopes.consistency sampling exceeds max ${MAX_CONSISTENCY_FRAMES} frames; increase step or narrow [from, to]`,
            );
          }
        }
      }
      if (times.length > MAX_CONSISTENCY_FRAMES) {
        throw new Error(`scopes.consistency supports at most ${MAX_CONSISTENCY_FRAMES} frames per call`);
      }

      const cuts = Array.isArray(params?.cuts)
        ? params.cuts.map((v, i) => {
            const n = Number(v);
            if (!Number.isFinite(n) || n < 0) {
              throw new Error(`Invalid cuts[${i}]: expected non-negative finite seconds, got ${JSON.stringify(v)}`);
            }
            return n;
          })
        : [];

      const cols = toNumberOrUndefined(params?.cols, "cols") ?? 16;
      const decimate = params?.decimate === undefined ? true : Boolean(params.decimate);
      const includeHls = params?.includeHls === true;

      const entries = times.map((t) => {
        const decoded = readScopesFromMedia(absPath, {
          at: t,
          crop: params?.crop,
          cols,
          decimate,
          includeHls,
        });
        return { t, scopes: decoded.scopes };
      });

      const report = computeScopesConsistency(entries, cuts);
      return {
        changed: [],
        result: {
          path: absPath,
          ...report,
        },
      };
    },
  });
};
