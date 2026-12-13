import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { openPage } from "./gpu";

interface Diag {
  w: number;
  h: number;
  nonFinite: number;
  glErrors: number[];
  consoleErrors: string[];
  consoleWarns: string[];
}

interface EffectPair {
  offRgb: string;
  onRgb: string;
  midRgb?: string;
  backRgb?: string;
}

let page: Awaited<ReturnType<typeof openPage>>;
beforeAll(async () => {
  page = await openPage(join(import.meta.dir, "gpu/sota-optics-lighting-page.ts"));
}, 90_000);
afterAll(() => page?.close());

function decodeRgb(b64: string, w: number) {
  const px = Buffer.from(b64, "base64");
  const at = (x: number, y: number) =>
    [px[(y * w + x) * 3]!, px[(y * w + x) * 3 + 1]!, px[(y * w + x) * 3 + 2]!] as const;
  const meanRgb = (x0: number, y0: number, x1: number, y1: number) => {
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let n = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const [r, g, b] = at(x, y);
        sr += r;
        sg += g;
        sb += b;
        n++;
      }
    }
    return [sr / n, sg / n, sb / n] as const;
  };
  const meanLuma = (x0: number, y0: number, x1: number, y1: number) => {
    const [r, g, b] = meanRgb(x0, y0, x1, y1);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  return { px, at, meanRgb, meanLuma };
}

function meanAbsDiff(a: Buffer, b: Buffer): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i]! - b[i]!);
  return sum / a.length;
}

function expectClean(r: Diag) {
  expect(r.glErrors).toEqual([]);
  expect(r.consoleErrors).toEqual([]);
  expect(r.consoleWarns).toEqual([]);
  expect(r.nonFinite).toBe(0);
}

test("NanScrubEffect scrubs intentional GPU NaN/Inf quad before BloomEffect with zero black-poison pixels", async () => {
  const r = await page.run<
    Diag & {
      checkShaderErrors: boolean;
      rawNonFinite: number;
      postNonFinite: number;
      rgb: string;
    }
  >("verifyNanScrubAndBloom()");
  expectClean(r);
  expect(r.checkShaderErrors).toBe(true);
  expect(r.rawNonFinite).toBeGreaterThan(0);
  expect(r.postNonFinite).toBe(0);
  const img = decodeRgb(r.rgb, r.w);
  expect(img.meanLuma(105, 45, 155, 115)).toBeGreaterThan(35);
  expect(img.meanLuma(165, 50, 225, 110)).toBeGreaterThan(60);
}, 40_000);

test("AgxCdlToneMappingEffect renders all 4 looks with distinct non-black sRGB deltas and zero GL errors", async () => {
  const r = await page.run<Diag & { looks: Record<string, string> }>("verifyAgxLooks()");
  expectClean(r);
  const names = ["base", "punchy", "golden", "needle"] as const;
  const imgs = names.map((k) => decodeRgb(r.looks[k]!, r.w));
  for (const img of imgs) {
    expect(img.meanLuma(20, 20, r.w - 20, r.h - 20)).toBeGreaterThan(25);
  }
  for (let i = 0; i < imgs.length; i++) {
    for (let j = i + 1; j < imgs.length; j++) {
      expect(meanAbsDiff(imgs[i]!.px, imgs[j]!.px)).toBeGreaterThan(1.0);
    }
  }
  const [br, , bb] = imgs[0]!.meanRgb(40, 30, r.w - 40, r.h - 30);
  const [gr, , gb] = imgs[2]!.meanRgb(40, 30, r.w - 40, r.h - 30);
  expect(gr - gb).toBeGreaterThan(br - bb + 8);
}, 40_000);

test("All 9 cinema optics effects and passes compile and render real pixel deltas with seek-invariance on WebGL2", async () => {
  const r = await page.run<
    Diag & {
      halation: EffectPair;
      contactShadow: EffectPair;
      lensFlare: EffectPair;
      anamorphicStreak: EffectPair;
      sharpen: EffectPair;
      heatHaze: EffectPair;
      rainGlass: EffectPair;
      skinSSS: EffectPair;
      volumetricFog: EffectPair;
    }
  >("verifyCinemaOpticsEffects()");
  expectClean(r);

  const checks: readonly [string, EffectPair, number, boolean][] = [
    ["halation", r.halation, 1.0, false],
    ["contactShadow", r.contactShadow, 0.3, false],
    ["lensFlare", r.lensFlare, 0.8, false],
    ["anamorphicStreak", r.anamorphicStreak, 0.8, false],
    ["sharpen", r.sharpen, 0.5, false],
    ["heatHaze", r.heatHaze, 2.0, true],
    ["rainGlass", r.rainGlass, 2.0, true],
    ["skinSSS", r.skinSSS, 0.35, false],
    ["volumetricFog", r.volumetricFog, 3.0, true],
  ];

  for (const [label, pair, minDelta, animates] of checks) {
    const off = decodeRgb(pair.offRgb, r.w);
    const on = decodeRgb(pair.onRgb, r.w);
    expect(meanAbsDiff(off.px, on.px), label).toBeGreaterThan(minDelta);
    if (pair.backRgb) {
      const back = decodeRgb(pair.backRgb, r.w);
      expect(on.px.equals(back.px), `${label} seek-invariant`).toBe(true);
    }
    if (animates && pair.midRgb) {
      const mid = decodeRgb(pair.midRgb, r.w);
      expect(meanAbsDiff(on.px, mid.px), `${label} animates`).toBeGreaterThan(0.25);
    }
  }
}, 60_000);

test("OpticalFinish RGB grain + 24fps gate weave, LensEffect, CinemaBokehEffect, ShaperLutEffect, badJpeg and halftoneCmyk render cleanly", async () => {
  const r = await page.run<
    Diag & {
      baseRgb: string;
      optT0A: string;
      optSameFrame: string;
      optT12: string;
      optT0B: string;
      lensRgb: string;
      jpegA: string;
      jpegB: string;
      halfA: string;
      halfB: string;
      bokehOffRgb: string;
      bokehOnRgb: string;
      lutOffRgb: string;
      lutOnRgb: string;
    }
  >("verifyFinishLensBokehLutScreen()");
  expectClean(r);

  const base = decodeRgb(r.baseRgb, r.w).px;
  const optT0A = decodeRgb(r.optT0A, r.w).px;
  const optSame = decodeRgb(r.optSameFrame, r.w).px;
  const optT12 = decodeRgb(r.optT12, r.w).px;
  const optT0B = decodeRgb(r.optT0B, r.w).px;
  expect(meanAbsDiff(base, optT0A)).toBeGreaterThan(2.0);
  expect(optT0A.equals(optSame)).toBe(true);
  expect(meanAbsDiff(optT0A, optT12)).toBeGreaterThan(1.5);
  expect(optT0A.equals(optT0B)).toBe(true);

  const lens = decodeRgb(r.lensRgb, r.w).px;
  expect(meanAbsDiff(base, lens)).toBeGreaterThan(4.0);

  const jpegA = decodeRgb(r.jpegA, r.w).px;
  const jpegB = decodeRgb(r.jpegB, r.w).px;
  const halfA = decodeRgb(r.halfA, r.w).px;
  const halfB = decodeRgb(r.halfB, r.w).px;
  expect(meanAbsDiff(base, jpegA)).toBeGreaterThan(2.5);
  expect(jpegA.equals(jpegB)).toBe(true);
  expect(meanAbsDiff(base, halfA)).toBeGreaterThan(6.0);
  expect(halfA.equals(halfB)).toBe(true);
  expect(meanAbsDiff(jpegA, halfA)).toBeGreaterThan(6.0);

  const bokehOff = decodeRgb(r.bokehOffRgb, r.w).px;
  const bokehOn = decodeRgb(r.bokehOnRgb, r.w).px;
  expect(meanAbsDiff(bokehOff, bokehOn)).toBeGreaterThan(1.2);

  const lutOff = decodeRgb(r.lutOffRgb, r.w);
  const lutOn = decodeRgb(r.lutOnRgb, r.w);
  expect(meanAbsDiff(lutOff.px, lutOn.px)).toBeGreaterThan(4.0);
  expect(lutOn.meanLuma(20, 20, r.w - 20, r.h - 20)).toBeGreaterThan(20);
}, 50_000);

test("All 19 curated cinema transitions compile and render mid-transition progress = 0.5 cleanly on WebGL2", async () => {
  type TFrame = { r: number; g: number; b: number; luma: number; cornerR: number; cornerB: number };
  const r = await page.run<
    Diag & {
      ids: string[];
      results: Record<string, { compiled: boolean; early: TFrame; mid: TFrame; late: TFrame }>;
    }
  >("verifyCinemaTransitions()");
  expectClean(r);
  expect(r.ids.length).toBe(19);
  for (const id of r.ids) {
    const entry = r.results[id]!;
    expect(entry.compiled, id).toBe(true);
    expect(entry.early.r - entry.early.b, `${id} handover`).toBeGreaterThan(
      entry.late.r - entry.late.b,
    );
    if (id === "eyeBlink") {
      expect(entry.early.luma, id).toBeGreaterThan(20);
      expect(entry.late.luma, id).toBeGreaterThan(20);
    } else {
      expect(entry.mid.luma, `${id} mid non-black`).toBeGreaterThan(10);
    }
  }
  expect(r.results.lightStreaks!.mid.cornerR).toBeLessThan(85);
  expect(r.results.lightStreaks!.mid.cornerB).toBeGreaterThan(180);
  expect(r.results.reededGlass!.mid.cornerR).toBeLessThan(85);
}, 40_000);

test("CSM, StablePCF, PCSS BasicShadowMap, IES/animated gobos, BoxIBL, DayNight, and MaxEquation StormLightning verify on GPU", async () => {
  const r = await page.run<
    Diag & {
      patchedCount: number;
      csmCascades: number;
      csmShadowOnRgb: string;
      csmShadowOffRgb: string;
      pcfOnRgb: string;
      pcfOffRgb: string;
      pcssValid: boolean;
      pcssIsBasic: boolean;
      pcssOnRgb: string;
      pcssOffRgb: string;
      spotRawRgb: string;
      spotIesRgb: string;
      goboT0A: string;
      goboT18: string;
      goboT0B: string;
      iblRawRgb: string;
      iblBoxRgb: string;
      dnPhases: [string, string, string];
      dnNoonRgb: string;
      dnGoldenRgb: string;
      dnNightRgb: string;
      isMaxEquation: boolean;
      stormActiveA: boolean;
      stormActiveB: boolean;
      stormFlashA: number;
      stormFlashB: number;
      stormOffRgb: string;
      stormStrikeA: string;
      stormStrikeB: string;
    }
  >("verifyLightingShadowsAtmosphere()");
  expectClean(r);

  expect(r.csmCascades).toBe(2);
  expect(r.patchedCount).toBeGreaterThanOrEqual(2);
  expect(
    meanAbsDiff(decodeRgb(r.csmShadowOnRgb, r.w).px, decodeRgb(r.csmShadowOffRgb, r.w).px),
  ).toBeGreaterThan(2.0);

  expect(
    meanAbsDiff(decodeRgb(r.pcfOnRgb, r.w).px, decodeRgb(r.pcfOffRgb, r.w).px),
  ).toBeGreaterThan(2.0);
  expect(r.pcssValid).toBe(true);
  expect(r.pcssIsBasic).toBe(true);
  expect(
    meanAbsDiff(decodeRgb(r.pcssOnRgb, r.w).px, decodeRgb(r.pcssOffRgb, r.w).px),
  ).toBeGreaterThan(2.0);

  expect(
    meanAbsDiff(decodeRgb(r.spotRawRgb, r.w).px, decodeRgb(r.spotIesRgb, r.w).px),
  ).toBeGreaterThan(3.0);
  const g0A = decodeRgb(r.goboT0A, r.w).px;
  const g18 = decodeRgb(r.goboT18, r.w).px;
  const g0B = decodeRgb(r.goboT0B, r.w).px;
  expect(meanAbsDiff(g0A, g18)).toBeGreaterThan(2.0);
  expect(g0A.equals(g0B)).toBe(true);

  expect(
    meanAbsDiff(decodeRgb(r.iblRawRgb, r.w).px, decodeRgb(r.iblBoxRgb, r.w).px),
  ).toBeGreaterThan(2.0);

  expect(r.dnPhases[0]).toBe("day");
  expect(r.dnPhases[2]).toBe("night");
  const dnNoon = decodeRgb(r.dnNoonRgb, r.w).px;
  const dnGolden = decodeRgb(r.dnGoldenRgb, r.w).px;
  const dnNight = decodeRgb(r.dnNightRgb, r.w).px;
  expect(meanAbsDiff(dnNoon, dnGolden)).toBeGreaterThan(5.0);
  expect(meanAbsDiff(dnNoon, dnNight)).toBeGreaterThan(20.0);

  expect(r.isMaxEquation).toBe(true);
  expect(r.stormActiveA).toBe(true);
  expect(r.stormActiveB).toBe(true);
  expect(r.stormFlashA).toBeCloseTo(r.stormFlashB, 6);
  const sOff = decodeRgb(r.stormOffRgb, r.w);
  const sA = decodeRgb(r.stormStrikeA, r.w);
  const sB = decodeRgb(r.stormStrikeB, r.w);
  expect(sA.meanLuma(0, 0, r.w, r.h)).toBeGreaterThan(sOff.meanLuma(0, 0, r.w, r.h) + 2.0);
  expect(sA.px.equals(sB.px)).toBe(true);
}, 60_000);

test("Visual showcase renders crisp 1440x960 6-panel WebGL2 PNG with zero GL errors", async () => {
  const shot = await page.run<{
    pngDataUrl: string;
    width: number;
    height: number;
    panelLumas: number[];
    glErrors: number[];
    consoleErrors: string[];
    consoleWarns: string[];
  }>("renderSotaShowcase()");
  expect(shot.glErrors).toEqual([]);
  expect(shot.consoleErrors).toEqual([]);
  expect(shot.consoleWarns).toEqual([]);
  expect([shot.width, shot.height]).toEqual([1440, 960]);
  expect(shot.panelLumas.length).toBe(6);
  for (let i = 0; i < shot.panelLumas.length; i++) {
    expect(shot.panelLumas[i]!, `panel ${i + 1}`).toBeGreaterThan(8);
  }

  const outPath = process.env.SOTA_SHOWCASE_OUT || join(tmpdir(), "sota_showcase.png");
  const b64 = shot.pngDataUrl.replace(/^data:image\/png;base64,/, "");
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, Buffer.from(b64, "base64"));
  expect(statSync(outPath).size).toBeGreaterThan(40_000);
}, 90_000);
