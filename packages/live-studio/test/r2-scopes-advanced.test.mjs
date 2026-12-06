import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CommandRegistry, createEngineContext } from "../src/film-engine/registry.mjs";
import { registerScopesCommands } from "../src/film-engine/scopes.mjs";
import {
  computeScopesConsistency,
  computeScopesFromRgba,
  RED_ANGLE_BT709_DEG,
} from "../src/scopes-math.ts";

const tmpDir = mkdtempSync(join(tmpdir(), "r2-scopes-adv-"));
afterAll(() => rmSync(tmpDir, { recursive: true, force: true }));

const makeSolidRgba = (w, h, r, g, b, a = 255) => {
  const buf = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    buf[o] = r;
    buf[o + 1] = g;
    buf[o + 2] = b;
    buf[o + 3] = a;
  }
  return buf;
};

const makeGridRgba = (w, h, cellColorFn) => {
  const buf = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const gr = Math.min(2, Math.floor((y * 3) / h));
    for (let x = 0; x < w; x++) {
      const gc = Math.min(2, Math.floor((x * 3) / w));
      const [r, g, b] = cellColorFn(gr, gc);
      const o = (y * w + x) * 4;
      buf[o] = r;
      buf[o + 1] = g;
      buf[o + 2] = b;
      buf[o + 3] = 255;
    }
  }
  return buf;
};

test("scopes-math supports yc/ycNoChroma waveform modes and yuv/rgbWhite parade modes", () => {
  const red = makeSolidRgba(18, 18, 255, 0, 0);
  const yc = computeScopesFromRgba(red, 18, 18, { cols: 3, waveformMode: "yc", paradeMode: "yuv" });
  expect(yc.waveform.mode).toBe("yc");
  expect(yc.waveform.paradeMode).toBe("yuv");
  expect(yc.waveform.chroma).toBeDefined();
  expect(yc.waveform.chroma.length).toBe(3);
  expect(yc.waveform.chroma[0].max).toBeGreaterThan(yc.waveform.luma[0].mean + 20);
  expect(yc.waveform.parade.y).toBeDefined();
  expect(yc.waveform.parade.cb).toBeDefined();
  expect(yc.waveform.parade.cr).toBeDefined();
  expect(yc.waveform.parade.cr[0].mean).toBeGreaterThan(95);
  expect(yc.waveform.parade.cb[0].mean).toBeLessThan(45);

  const gray = makeSolidRgba(18, 18, 128, 128, 128);
  const grayYuv = computeScopesFromRgba(gray, 18, 18, {
    cols: 3,
    waveformMode: "ycNoChroma",
    paradeMode: "rgbWhite",
  });
  expect(grayYuv.waveform.mode).toBe("ycNoChroma");
  expect(grayYuv.waveform.chroma).toBeUndefined();
  expect(grayYuv.waveform.parade.luma).toBeDefined();
  expect(grayYuv.waveform.parade.luma[0].mean).toBeCloseTo(50.2, 0);

  expect(() => computeScopesFromRgba(red, 18, 18, { waveformMode: "bogus" })).toThrow(/waveformMode/);
  expect(() => computeScopesFromRgba(red, 18, 18, { paradeMode: "bogus" })).toThrow(/paradeMode/);
});

test("scopes-math computes HLS vectorscope, tonal zone distribution, and 3x3 spatial clipping grid", () => {
  const pureRed = computeScopesFromRgba(makeSolidRgba(18, 18, 255, 0, 0), 18, 18, { includeHls: true });
  expect(pureRed.vectorscopeHls).toBeDefined();
  expect(Math.abs(pureRed.vectorscopeHls.meanAngleDeg - RED_ANGLE_BT709_DEG)).toBeLessThan(2);
  expect(pureRed.vectorscopeHls.meanHueDeg).toBeLessThan(2);
  expect(pureRed.vectorscopeHls.meanSaturationPct).toBeCloseTo(100, 1);
  expect(pureRed.vectorscopeHls.hueHistogram.length).toBe(12);
  expect(pureRed.vectorscopeHls.hueHistogram[0]).toBe(100);

  const pureGreen = computeScopesFromRgba(makeSolidRgba(18, 18, 0, 255, 0), 18, 18, { includeHls: true });
  expect(Math.abs(pureGreen.vectorscopeHls.meanHueDeg - 120)).toBeLessThan(2);

  const gridRgba = makeGridRgba(27, 27, (r, c) => {
    if (r === 0 && c === 0) return [0, 0, 0];
    if (r === 2 && c === 2) return [255, 255, 255];
    return [128, 128, 128];
  });
  const gridRep = computeScopesFromRgba(gridRgba, 27, 27);
  expect(gridRep.clippingGrid.length).toBe(3);
  expect(gridRep.clippingGrid[0][0].belowBlackPct).toBe(100);
  expect(gridRep.clippingGrid[0][0].aboveWhitePct).toBe(0);
  expect(gridRep.clippingGrid[1][1].belowBlackPct).toBe(0);
  expect(gridRep.clippingGrid[1][1].aboveWhitePct).toBe(0);
  expect(gridRep.clippingGrid[2][2].aboveWhitePct).toBe(100);
  expect(gridRep.clippingGrid[2][2].belowBlackPct).toBe(0);

  expect(gridRep.tonalZones.shadowsPct).toBeCloseTo(11.11, 1);
  expect(gridRep.tonalZones.highlightsPct).toBeCloseTo(11.11, 1);
  expect(gridRep.tonalZones.midtonesPct).toBeCloseTo(77.78, 1);

  const bwBuf = new Uint8Array(20 * 10 * 4);
  for (let i = 0; i < 200; i++) {
    const v = i < 100 ? 0 : 255;
    bwBuf[i * 4] = v;
    bwBuf[i * 4 + 1] = v;
    bwBuf[i * 4 + 2] = v;
    bwBuf[i * 4 + 3] = 255;
  }
  const bwRep = computeScopesFromRgba(bwBuf, 20, 10);
  expect(bwRep.tonalZones.contrastRatio).toBeCloseTo(21, 0);
  expect(bwRep.tonalZones.shadowsPct).toBe(50);
  expect(bwRep.tonalZones.highlightsPct).toBe(50);
});

test("computeScopesConsistency distinguishes stable, flicker, and cut-boundary jumps", () => {
  const fMid = computeScopesFromRgba(makeSolidRgba(16, 16, 120, 120, 120), 16, 16);
  const stable = computeScopesConsistency([
    { t: 0, scopes: fMid },
    { t: 0.5, scopes: fMid },
    { t: 1.0, scopes: fMid },
  ]);
  expect(stable.verdict).toBe("stable");
  expect(stable.maxLumaDrift).toBe(0);
  expect(stable.flickerScore).toBe(0);

  const fDark = computeScopesFromRgba(makeSolidRgba(16, 16, 40, 40, 40), 16, 16);
  const fBright = computeScopesFromRgba(makeSolidRgba(16, 16, 200, 200, 200), 16, 16);
  const flicker = computeScopesConsistency([
    { t: 0, scopes: fDark },
    { t: 0.2, scopes: fBright },
    { t: 0.4, scopes: fDark },
    { t: 0.6, scopes: fBright },
  ]);
  expect(flicker.verdict).toBe("flicker");
  expect(flicker.flickerScore).toBeGreaterThan(20);

  const fWarm = computeScopesFromRgba(makeSolidRgba(16, 16, 220, 140, 60), 16, 16);
  const fCool = computeScopesFromRgba(makeSolidRgba(16, 16, 40, 80, 180), 16, 16);
  const jump = computeScopesConsistency(
    [
      { t: 0.2, scopes: fCool },
      { t: 0.8, scopes: fCool },
      { t: 1.2, scopes: fWarm },
      { t: 1.8, scopes: fWarm },
    ],
    [1.0],
  );
  expect(jump.verdict).toBe("drift");
  expect(jump.cutJumps.length).toBe(1);
  expect(jump.cutJumps[0].cutAt).toBe(1);
  expect(jump.cutJumps[0].verdict).toBe("mismatch");
  expect(jump.maxHueDriftDeg).toBeGreaterThan(60);
});

test(
  "scopes.read (HLS/YC/YUV) and scopes.consistency decode real ffmpeg video and flag artificial exposure+WB jump",
  async () => {
    const vid = join(tmpDir, "jump.mp4");
    const r = spawnSync(
      "ffmpeg",
      [
        "-v",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "color=c=0x204080:s=64x64:r=10:d=1",
        "-f",
        "lavfi",
        "-i",
        "color=c=0xe0a040:s=64x64:r=10:d=1",
        "-filter_complex",
        "[0:v][1:v]concat=n=2:v=1:a=0[v]",
        "-map",
        "[v]",
        "-pix_fmt",
        "yuv420p",
        vid,
      ],
      { encoding: "utf8", timeout: 20_000 },
    );
    expect(r.status).toBe(0);

    const reg = new CommandRegistry();
    registerScopesCommands(reg);
    const ctx = await createEngineContext({ projectDir: tmpDir, offline: true });

    const readRes = await reg.execute(
      "scopes.read",
      {
        path: vid,
        at: 0.3,
        cols: 4,
        waveformMode: "yc",
        paradeMode: "yuv",
        includeHls: true,
      },
      ctx,
    );
    expect(readRes.ok).toBe(true);
    expect(readRes.result.scopes.waveform.mode).toBe("yc");
    expect(readRes.result.scopes.waveform.chroma.length).toBe(4);
    expect(readRes.result.scopes.waveform.parade.cb.length).toBe(4);
    expect(readRes.result.scopes.vectorscopeHls).toBeDefined();
    expect(readRes.result.scopes.tonalZones).toBeDefined();
    expect(readRes.result.scopes.clippingGrid.length).toBe(3);

    const consRes = await reg.execute(
      "scopes.consistency",
      {
        path: vid,
        frames: [0.2, 0.7, 1.3, 1.7],
        cuts: [1.0],
        cols: 4,
      },
      ctx,
    );
    expect(consRes.ok).toBe(true);
    expect(consRes.result.frameCount).toBe(4);
    expect(consRes.result.maxLumaDrift).toBeGreaterThan(25);
    expect(consRes.result.maxHueDriftDeg).toBeGreaterThan(60);
    expect(consRes.result.cutJumps.length).toBe(1);
    expect(consRes.result.cutJumps[0].verdict).toBe("mismatch");
    expect(consRes.result.verdict).toBe("drift");
  },
  30_000,
);
