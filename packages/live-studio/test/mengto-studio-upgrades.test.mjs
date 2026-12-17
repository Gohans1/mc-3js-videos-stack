import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { loseCanvasWebGLContext, releaseSceneDraw } from "../app/picture/release-scene.ts";
import {
  classifyShimmerVsMotion,
  detectDarkDrops,
  detectRepeatLook,
  detectStrayBlockFlashes,
} from "../checks/frames.mjs";
import { measureFlatRunBanding, measureShimmerDelta } from "../checks/lighting.ts";
import { smallVideoFfmpegArgs } from "../src/film.mjs";
import { litePreviewFfmpegArgs } from "../src/lite-preview.mjs";

const RENDER_MJS = fileURLToPath(new URL("../render.mjs", import.meta.url));

function makeGray96x54(fill = 100) {
  return new Uint8Array(96 * 54).fill(fill);
}

function paintBlock(frame, bx, by, value) {
  for (let y = by * 18; y < (by + 1) * 18; y++) {
    for (let x = bx * 16; x < (bx + 1) * 16; x++) {
      frame[y * 96 + x] = value;
    }
  }
}

function makePatternFrame(variant) {
  const f = makeGray96x54(40);
  for (let y = 0; y < 54; y++) {
    for (let x = 0; x < 96; x++) {
      if (variant === "A") {
        f[y * 96 + x] = x < 48 ? 190 : 30;
      } else if (variant === "B") {
        f[y * 96 + x] = y < 27 ? 200 : 25;
      } else {
        f[y * 96 + x] = (x + y) % 24 < 12 ? 180 : 35;
      }
    }
  }
  return f;
}

describe("MengTo studio render, color, QC & teardown upgrades", () => {
  test("releaseSceneDraw and loseCanvasWebGLContext honor never/defer modes and skip already-lost contexts", async () => {
    const events = [];
    const makeFakeDraw = (lost) =>
      Object.assign(() => {}, {
        dispose: () => events.push("dispose"),
        tools: {
          renderer: {
            renderLists: { dispose: () => events.push("renderLists") },
            dispose: () => events.push("renderer"),
            getContext: () => ({ isContextLost: () => lost }),
            forceContextLoss: () => events.push("forceContextLoss"),
          },
        },
      });

    releaseSceneDraw(makeFakeDraw(false), undefined, { loseContext: "never" });
    expect(events).toEqual(["dispose", "renderLists", "renderer"]);

    events.length = 0;
    releaseSceneDraw(makeFakeDraw(true));
    expect(events).toEqual(["dispose", "renderLists", "renderer"]);

    events.length = 0;
    let onForceLoss;
    const forceLossFired = new Promise((resolve) => {
      onForceLoss = resolve;
    });
    releaseSceneDraw(
      Object.assign(() => {}, {
        dispose: () => events.push("dispose"),
        tools: {
          renderer: {
            renderLists: { dispose: () => events.push("renderLists") },
            dispose: () => events.push("renderer"),
            getContext: () => ({ isContextLost: () => false }),
            forceContextLoss: () => {
              events.push("forceContextLoss");
              onForceLoss();
            },
          },
        },
      }),
      undefined,
      { loseContext: "defer" },
    );
    expect(events).toEqual(["dispose", "renderLists", "renderer"]);
    await forceLossFired;
    expect(events).toEqual(["dispose", "renderLists", "renderer", "forceContextLoss"]);

    let lostCheckCalls = 0;
    const alreadyLostCanvas = {
      getContext: () => ({
        isContextLost: () => true,
        getExtension: () => ({
          loseContext: () => {
            lostCheckCalls++;
          },
        }),
      }),
    };
    loseCanvasWebGLContext(alreadyLostCanvas);
    expect(lostCheckCalls).toBe(0);

    let loseCalls = 0;
    let onLoseContext;
    const loseFired = new Promise((resolve) => {
      onLoseContext = resolve;
    });
    const fakeCanvas = {
      getContext: () => ({
        isContextLost: () => false,
        getExtension: () => ({
          loseContext: () => {
            loseCalls++;
            onLoseContext();
          },
        }),
      }),
    };
    loseCanvasWebGLContext(fakeCanvas, { defer: true });
    expect(loseCalls).toBe(0);
    await loseFired;
    expect(loseCalls).toBe(1);
  });

  test("render.mjs spawns headless Chromium with deterministic sRGB and font-hinting flags", () => {
    const dir = mkdtempSync(join(tmpdir(), "mengto-chrome-args-"));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(
        join(dir, "src/scene.ts"),
        "export const DURATION = 1, SHOTS_OUT = []; export const buildScene = () => () => {};\n",
      );
      writeFileSync(join(dir, "src/edit.ts"), 'export { EDIT } from "live-studio/edit";\n');
      writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 1 }));
      const argvOut = join(dir, "chrome-argv.json");
      const shimSrc = join(dir, "fake-chrome.mjs");
      const shimExe = join(dir, process.platform === "win32" ? "fake-chrome.exe" : "fake-chrome");
      writeFileSync(
        shimSrc,
        `import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(argvOut)}, JSON.stringify(process.argv.slice(1)));
process.exit(1);\n`,
      );
      const compiled = spawnSync(
        process.execPath,
        ["build", "--compile", shimSrc, "--outfile", shimExe],
        { encoding: "utf8", timeout: 30_000 },
      );
      expect(compiled.status).toBe(0);
      writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": { chrome: shimExe } }));
      const res = spawnSync(
        process.execPath,
        [RENDER_MJS, "stills", "--at", "0.5", "--no-gpu-lock", "--fresh-cache", "--retries", "0"],
        {
          cwd: dir,
          encoding: "utf8",
          timeout: 30_000,
          env: { ...process.env, LIVE_PROJECT: dir },
        },
      );
      expect(res.status, res.stdout + res.stderr).toBe(1);
      const args = JSON.parse(readFileSync(argvOut, "utf8"));
      expect(args).toContain("--font-render-hinting=none");
      expect(args).toContain("--force-color-profile=srgb");
      expect(args).toContain("--disable-lcd-text");
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  test("smallVideoFfmpegArgs and litePreviewFfmpegArgs tag BT.709 TV range cleanly in real ffmpeg + ffprobe", () => {
    for (const args of [
      smallVideoFfmpegArgs("in.mp4", "out.mp4"),
      litePreviewFfmpegArgs("in.mp4", "out.mp4"),
    ]) {
      const idx = args.indexOf("-color_range");
      expect(idx).toBeGreaterThan(0);
      expect(args.slice(idx, idx + 10)).toEqual([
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
      ]);
      const aacIdx = args.indexOf("aac");
      expect(args.slice(aacIdx - 1, aacIdx + 3)).toEqual(["-c:a", "aac", "-aac_pns", "disable"]);
    }

    const dir = mkdtempSync(join(tmpdir(), "mengto-bt709-"));
    try {
      const src = join(dir, "pc-input.mp4");
      const outSmall = join(dir, "small.mp4");
      const outLite = join(dir, "lite.mp4");
      const gen = spawnSync(
        "ffmpeg",
        [
          "-y",
          "-v",
          "error",
          "-f",
          "lavfi",
          "-i",
          "color=c=#4080c0:s=160x90:d=0.2:r=30,format=yuvj420p",
          "-c:v",
          "libx264",
          src,
        ],
        { encoding: "utf8", timeout: 20_000 },
      );
      expect(gen.status).toBe(0);

      for (const args of [smallVideoFfmpegArgs(src, outSmall), litePreviewFfmpegArgs(src, outLite)]) {
        const cleanArgs = args.map((a) => (a === "error" ? "warning" : a));
        const enc = spawnSync("ffmpeg", cleanArgs, { encoding: "utf8", timeout: 20_000 });
        expect(enc.status).toBe(0);
        expect(enc.stderr).not.toMatch(/Error parsing option/i);
      }

      for (const out of [outSmall, outLite]) {
        const probe = spawnSync(
          "ffprobe",
          [
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=color_range,color_space,color_primaries,color_transfer",
            "-of",
            "json",
            out,
          ],
          { encoding: "utf8", timeout: 10_000 },
        );
        expect(probe.status).toBe(0);
        const stream = JSON.parse(probe.stdout).streams[0];
        expect(stream).toEqual({
          color_range: "tv",
          color_space: "bt709",
          color_transfer: "bt709",
          color_primaries: "bt709",
        });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("detectStrayBlockFlashes catches 1-3f flashes, avoids cut/chain suppression, ignores steady motion, and downscales RGBA", () => {
    const frames = Array.from({ length: 14 }, () => makeGray96x54(80));
    paintBlock(frames[2], 0, 0, 210);
    paintBlock(frames[5], 4, 1, 210);
    for (let k = 8; k <= 10; k++) paintBlock(frames[k], 2, 2, 200);

    const hits = detectStrayBlockFlashes(frames, { fps: 30, cuts: [2 / 30] });
    expect(hits.map((h) => [h.frame, h.span, h.blocks])).toEqual([
      [5, 1, 1],
      [8, 3, 1],
    ]);

    const chain = Array.from({ length: 14 }, () => makeGray96x54(80));
    for (const f of [2, 4, 6, 8, 10]) paintBlock(chain[f], 1, 1, 210);
    expect(detectStrayBlockFlashes(chain, { fps: 30 }).map((h) => h.frame)).toEqual([2, 4, 6, 8, 10]);

    const fourFrame = Array.from({ length: 10 }, () => makeGray96x54(80));
    for (let k = 2; k <= 5; k++) paintBlock(fourFrame[k], 1, 1, 210);
    expect(detectStrayBlockFlashes(fourFrame, { fps: 30 })).toEqual([]);

    const steadyMotion = Array.from({ length: 12 }, (_, i) => makeGray96x54(50 + i * 12));
    expect(detectStrayBlockFlashes(steadyMotion, { fps: 30 })).toEqual([]);

    const rgbaW = 192;
    const rgbaH = 108;
    const rgbaSeq = Array.from({ length: 6 }, (_, idx) => {
      const buf = new Uint8ClampedArray(rgbaW * rgbaH * 4);
      for (let p = 0; p < rgbaW * rgbaH; p++) {
        buf[p * 4] = 70;
        buf[p * 4 + 1] = 70;
        buf[p * 4 + 2] = 70;
        buf[p * 4 + 3] = 255;
      }
      if (idx === 3) {
        for (let y = 0; y < 36; y++) {
          for (let x = 0; x < 32; x++) {
            const p = (y * rgbaW + x) * 4;
            buf[p] = 220;
            buf[p + 1] = 220;
            buf[p + 2] = 220;
          }
        }
      }
      return { data: buf, width: rgbaW, height: rgbaH };
    });
    expect(detectStrayBlockFlashes(rgbaSeq, { fps: 30 }).map((h) => [h.frame, h.span])).toEqual([
      [3, 1],
    ]);
  });

  test("detectRepeatLook flags looks appearing more than three times across separated scenes and skips flat frames", () => {
    const fps = 1;
    const flat = Array.from({ length: 40 }, () => makeGray96x54(50));
    expect(detectRepeatLook(flat, { fps, sampleSec: 1, minSpacingSec: 4 })).toEqual([]);

    const seq = Array.from({ length: 50 }, (_, i) => makePatternFrame(i % 2 === 0 ? "B" : "C"));
    for (const idx of [0, 12, 24, 36]) {
      seq[idx] = makePatternFrame("A");
    }
    const repeats = detectRepeatLook(seq, { fps, sampleSec: 1, minSpacingSec: 8 });
    expect(repeats.length).toBe(1);
    expect(repeats[0].count).toBe(4);
    expect(repeats[0].frames).toEqual([0, 12, 24, 36]);
  });

  test("classifyShimmerVsMotion separates shimmer (d2/d1 < 1.35) from smooth motion", () => {
    const shimmer = classifyShimmerVsMotion(12, 2);
    expect(shimmer.kind).toBe("shimmer");
    expect(shimmer.isShimmer).toBe(true);
    expect(shimmer.ratio).toBeLessThan(1.35);

    const motion = classifyShimmerVsMotion(10, 20);
    expect(motion.kind).toBe("motion");
    expect(motion.isShimmer).toBe(false);
    expect(motion.ratio).toBeCloseTo(2.0, 6);

    const idle = classifyShimmerVsMotion(0, 0);
    expect(idle.kind).toBe("static");
    expect(idle.isShimmer).toBe(false);
  });

  test("detectDarkDrops catches sudden < 0.55x luma drops relative to both adjacent frames", () => {
    const frames = [120, 118, 45, 116, 114, 90, 70, 50].map((v) => makeGray96x54(v));
    const drops = detectDarkDrops(frames, { fps: 30 });
    expect(drops.length).toBe(1);
    expect(drops[0].frame).toBe(2);
    expect(drops[0].ratioToPrev).toBeLessThan(0.55);
    expect(drops[0].ratioToNext).toBeLessThan(0.55);
  });

  test("measureFlatRunBanding counts 6+ identical non-black runs and ignores dithered or crushed pixels", () => {
    const w = 16;
    const h = 4;
    const banded = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      banded.set([24, 24, 24, 255], i * 4);
    }
    const bandRes = measureFlatRunBanding(banded, w, h);
    expect(bandRes.flatRun).toBe(1);
    expect(bandRes.runCount).toBe(h);

    const dithered = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const v = 24 + (i % 2);
      dithered.set([v, v, v, 255], i * 4);
    }
    expect(measureFlatRunBanding(dithered, w, h).flatRun).toBe(0);

    const crushed = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      crushed.set([2, 2, 2, 255], i * 4);
    }
    expect(measureFlatRunBanding(crushed, w, h).flatRun).toBe(0);
  });

  test("measureShimmerDelta flags aliasing, handles 2px rect strips, and derives height from width-only options", () => {
    const w = 32;
    const h = 8;
    const smoothA = new Uint8ClampedArray(w * h * 4);
    const smoothB = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const vA = x * 6;
        const vB = x * 6 + 3;
        smoothA.set([vA, vA, vA, 255], i);
        smoothB.set([vB, vB, vB, 255], i);
      }
    }
    const smoothMetric = measureShimmerDelta(smoothA, smoothB, w, h);
    expect(smoothMetric.isAliased).toBe(false);
    expect(smoothMetric.shimmer).toBeCloseTo(1.0, 2);

    const aliasA = new Uint8ClampedArray(w * h * 4);
    const aliasB = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const vA = x % 2 === 0 ? 40 : 200;
        const vB = x % 2 === 0 ? 200 : 40;
        aliasA.set([vA, vA, vA, 255], i);
        aliasB.set([vB, vB, vB, 255], i);
      }
    }
    const aliasMetric = measureShimmerDelta(aliasA, aliasB, { width: w });
    expect(aliasMetric.isAliased).toBe(true);
    expect(aliasMetric.shimmer).toBeGreaterThan(2.0);
    expect(aliasMetric.sampleCount).toBe((w - 2) * h);

    const stripRes = measureShimmerDelta(aliasA, aliasB, w, h, { rect: [0, 0, 1, 0.25] });
    expect(stripRes.sampleCount).toBe((w - 2) * 2);
    expect(stripRes.isAliased).toBe(true);
  });
});
