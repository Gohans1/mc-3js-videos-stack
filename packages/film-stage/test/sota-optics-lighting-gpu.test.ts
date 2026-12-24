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
