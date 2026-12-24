import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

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
  page = await openPage(join(import.meta.dir, "gpu/sky-surfaces-page.ts"));
}, 60_000);
afterAll(() => page?.close());

function decodeRgb(b64: string, w: number) {
  const px = Buffer.from(b64, "base64");
  const at = (x: number, y: number) => [
    px[(y * w + x) * 3]!,
    px[(y * w + x) * 3 + 1]!,
    px[(y * w + x) * 3 + 2]!,
  ] as const;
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
  const lumaStdDev = (x0: number, y0: number, x1: number, y1: number) => {
    const m = meanLuma(x0, y0, x1, y1);
    let acc = 0;
    let n = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const [r, g, b] = at(x, y);
        const d = 0.2126 * r + 0.7152 * g + 0.0722 * b - m;
        acc += d * d;
        n++;
      }
    }
    return Math.sqrt(acc / Math.max(n, 1));
  };
  return { px, at, meanRgb, meanLuma, lumaStdDev };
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

test("applyHexTiling compiles cleanly on DataTexture map + normalMap and differs from raw UV", async () => {
  const r = await page.run<
    Diag & { checkShaderErrors: boolean; rawRgb: string; hexRgb: string }
  >("verifyTiling()");
  expectClean(r);
  expect(r.checkShaderErrors).toBe(true);
  const raw = decodeRgb(r.rawRgb, r.w);
  const hex = decodeRgb(r.hexRgb, r.w);
  expect(hex.meanLuma(40, 40, 216, 145)).toBeGreaterThan(25);
  expect(meanAbsDiff(hex.px, raw.px)).toBeGreaterThan(4);
}, 30_000);

test("applyWaterCaustics, createCausticsPlane, createFlame blackbody, and createWetGround render cleanly and seek-invariantly", async () => {
  const r = await page.run<
    Diag & {
      caustA: string;
      caustMid: string;
      caustB: string;
      flameA: string;
      flameMid: string;
      flameB: string;
      wetRgb: string;
    }
  >("verifyCausticsFlameWetGround()");
  expectClean(r);

  const cA = decodeRgb(r.caustA, r.w);
  const cMid = decodeRgb(r.caustMid, r.w);
  const cB = decodeRgb(r.caustB, r.w);
  expect(meanAbsDiff(cA.px, cMid.px)).toBeGreaterThan(1.0);
  expect(cA.px.equals(cB.px)).toBe(true);

  const fA = decodeRgb(r.flameA, r.w);
  const fMid = decodeRgb(r.flameMid, r.w);
  const fB = decodeRgb(r.flameB, r.w);
  expect(fA.meanLuma(95, 45, 160, 145)).toBeGreaterThan(25);
  expect(meanAbsDiff(fA.px, fMid.px)).toBeGreaterThan(1.5);
  expect(fA.px.equals(fB.px)).toBe(true);

  const wet = decodeRgb(r.wetRgb, r.w);
  expect(wet.meanLuma(90, 95, 166, 150)).toBeGreaterThan(25);
}, 30_000);

test("createAnalyticWater ocean and coastal presets render in photoreal pipeline with wave shading, Fresnel grazing lift, and seek-invariance", async () => {
  type WaterRes = { rgbA: string; rgbMid: string; rgbB: string; rgbNadir: string };
  const r = await page.run<Diag & { ocean: WaterRes; coastal: WaterRes }>("verifyAnalyticWater()");
  expectClean(r);

  for (const [name, wRes] of [
    ["ocean", r.ocean],
    ["coastal", r.coastal],
  ] as const) {
    const a = decodeRgb(wRes.rgbA, r.w);
    const mid = decodeRgb(wRes.rgbMid, r.w);
    const b = decodeRgb(wRes.rgbB, r.w);
    const nadir = decodeRgb(wRes.rgbNadir, r.w);
    expect(a.lumaStdDev(20, 90, 236, 155)).toBeGreaterThan(3);
    if (name === "ocean") {
      expect(a.meanLuma(40, 88, 216, 128)).toBeGreaterThan(nadir.meanLuma(40, 40, 216, 120) + 15);
    } else {
      expect(a.meanLuma(40, 86, 216, 108)).toBeGreaterThan(a.meanLuma(40, 130, 216, 155) + 3);
    }
    expect(meanAbsDiff(a.px, mid.px)).toBeGreaterThan(1.0);
    expect(a.px.equals(b.px)).toBe(true);
  }
}, 40_000);

test("createPhysicalSkyDome, createVolumetricCloudDome, createPhysicalSkyEnvironment, and phased moon compile and render accurately", async () => {
  const r = await page.run<
    Diag & {
      skyOnlyRgb: string;
      cloudsA: string;
      cloudsMid: string;
      cloudsB: string;
      iblOffRgb: string;
      iblOnRgb: string;
      dawnIblRgb: string;
    }
  >("verifySkyCloudsAndIbl()");
  expectClean(r);

  const sky = decodeRgb(r.skyOnlyRgb, r.w);
  const zenithLuma = sky.meanLuma(80, 6, 176, 28);
  const horizonLuma = sky.meanLuma(80, 115, 176, 145);
  expect(zenithLuma).toBeGreaterThan(15);
  expect(Math.abs(horizonLuma - zenithLuma)).toBeGreaterThan(8);

  const cA = decodeRgb(r.cloudsA, r.w);
  const cMid = decodeRgb(r.cloudsMid, r.w);
  const cB = decodeRgb(r.cloudsB, r.w);
  expect(meanAbsDiff(cA.px, sky.px)).toBeGreaterThan(2.0);
  expect(meanAbsDiff(cA.px, cMid.px)).toBeGreaterThan(0.5);
  expect(cA.px.equals(cB.px)).toBe(true);

  const iblOff = decodeRgb(r.iblOffRgb, r.w).meanLuma(92, 42, 164, 118);
  const iblOn = decodeRgb(r.iblOnRgb, r.w).meanLuma(92, 42, 164, 118);
  expect(iblOff).toBeLessThan(2);
  expect(iblOn).toBeGreaterThan(30);

  const dawnLowerHemisphere = decodeRgb(r.dawnIblRgb, r.w).meanLuma(106, 98, 150, 130);
  expect(dawnLowerHemisphere).toBeGreaterThan(10);
}, 40_000);

test("OpticalFinishEffect cos^4 vignette, grain seek-invariance, and clean lookdev debug modes with AO + ShadowMaterial work", async () => {
  const r = await page.run<
    Diag & {
      isOpticalInstance: boolean;
      vigOnRgb: string;
      vigOffRgb: string;
      grainA: string;
      grainMid: string;
      grainB: string;
      modeRgbs: Record<string, string>;
      refRawRgbs: Record<string, string>;
      aoEnabledByMode: Record<string, boolean>;
      shadowVisibleByMode: Record<string, boolean>;
      restoredOffRgb: string;
      restoredShadowVisible: boolean;
      restoredAoEnabled: boolean;
    }
  >("verifyOpticalFinishAndDebugModes()");
  expectClean(r);
  expect(r.isOpticalInstance).toBe(true);

  const vigOn = decodeRgb(r.vigOnRgb, r.w);
  const vigOff = decodeRgb(r.vigOffRgb, r.w);
  const centerOn = vigOn.meanLuma(104, 56, 152, 104);
  const cornerOn = vigOn.meanLuma(4, 4, 28, 28);
  const cornerOff = vigOff.meanLuma(4, 4, 28, 28);
  expect(cornerOn).toBeLessThan(centerOn - 25);
  expect(cornerOff).toBeGreaterThan(cornerOn + 20);

  const gA = decodeRgb(r.grainA, r.w).px;
  const gMid = decodeRgb(r.grainMid, r.w).px;
  const gB = decodeRgb(r.grainB, r.w).px;
  expect(meanAbsDiff(gA, gMid)).toBeGreaterThan(1.0);
  expect(gA.equals(gB)).toBe(true);

  const names = ["off", "normals", "albedo", "roughness", "clay", "false-color"] as const;
  const buffers = names.map((m) => decodeRgb(r.modeRgbs[m]!, r.w).px);
  for (let i = 0; i < buffers.length; i++) {
    for (let j = i + 1; j < buffers.length; j++) {
      expect(meanAbsDiff(buffers[i]!, buffers[j]!)).toBeGreaterThan(4.0);
    }
  }
  for (const rawMode of ["normals", "albedo", "roughness"] as const) {
    expect(r.aoEnabledByMode[rawMode]).toBe(false);
    expect(
      decodeRgb(r.modeRgbs[rawMode]!, r.w).px.equals(decodeRgb(r.refRawRgbs[rawMode]!, r.w).px),
    ).toBe(true);
  }
  expect(r.shadowVisibleByMode.normals).toBe(false);
  expect(r.shadowVisibleByMode.clay).toBe(false);
  expect(r.aoEnabledByMode.clay).toBe(true);
  expect(r.restoredShadowVisible).toBe(true);
  expect(r.restoredAoEnabled).toBe(true);
  expect(decodeRgb(r.restoredOffRgb, r.w).px.equals(buffers[0]!)).toBe(true);
}, 40_000);
