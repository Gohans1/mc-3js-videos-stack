import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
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
  page = await openPage(join(import.meta.dir, "gpu/shaders-page.ts"));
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

test("applyHexTiling and applyStochasticTiling compile cleanly on DataTexture map + normalMap and differ from raw UV", async () => {
  const r = await page.run<
    Diag & { checkShaderErrors: boolean; rawRgb: string; hexRgb: string; stochRgb: string }
  >("verifyTiling()");
  expectClean(r);
  expect(r.checkShaderErrors).toBe(true);
  const raw = decodeRgb(r.rawRgb, r.w);
  const hex = decodeRgb(r.hexRgb, r.w);
  const stoch = decodeRgb(r.stochRgb, r.w);
  expect(hex.meanLuma(40, 40, 216, 145)).toBeGreaterThan(25);
  expect(stoch.meanLuma(40, 40, 216, 145)).toBeGreaterThan(25);
  expect(meanAbsDiff(stoch.px, raw.px)).toBeGreaterThan(5);
  expect(meanAbsDiff(hex.px, raw.px)).toBeGreaterThan(4);
}, 30_000);

test("applySurfaceWeathering darkens wetBand and alters topCoat, and all 5 applyProceduralRelief modes compile and perturb shading", async () => {
  const r = await page.run<
    Diag & {
      baseBoxRgb: string;
      weatheredBoxRgb: string;
      flatReliefRgb: string;
      reliefRgbs: Record<string, string>;
    }
  >("verifyWeatheringAndRelief()");
  expectClean(r);

  const base = decodeRgb(r.baseBoxRgb, r.w);
  const weathered = decodeRgb(r.weatheredBoxRgb, r.w);
  const baseLower = base.meanLuma(95, 108, 160, 142);
  const wetLower = weathered.meanLuma(95, 108, 160, 142);
  expect(wetLower).toBeLessThan(baseLower - 15);

  const [bTr, bTg, bTb] = base.meanRgb(95, 22, 160, 46);
  const [wTr, wTg, wTb] = weathered.meanRgb(95, 22, 160, 46);
  expect(wTg - Math.max(wTr, wTb)).toBeGreaterThan(bTg - Math.max(bTr, bTb) + 12);

  const flat = decodeRgb(r.flatReliefRgb, r.w);
  for (const mode of ["grain", "plaster", "brushed", "stone", "cracks"] as const) {
    const img = decodeRgb(r.reliefRgbs[mode]!, r.w);
    expect(img.meanLuma(80, 35, 176, 125)).toBeGreaterThan(20);
    expect(meanAbsDiff(img.px, flat.px)).toBeGreaterThan(0.5);
  }
}, 30_000);

test("applyHeightFog shifts distant low mesh toward fog color more than high mesh and bounds sun-facing scatter", async () => {
  const r = await page.run<
    Diag & { baseRgb: string; foggedRgb: string; sunFacingRgb: string }
  >("verifyHeightFog()");
  expectClean(r);
  const base = decodeRgb(r.baseRgb, r.w);
  const fogged = decodeRgb(r.foggedRgb, r.w);
  const lowBase = base.meanLuma(65, 86, 110, 128);
  const lowFog = fogged.meanLuma(65, 86, 110, 128);
  const highBase = base.meanLuma(148, 22, 192, 62);
  const highFog = fogged.meanLuma(148, 22, 192, 62);
  expect(lowFog - lowBase).toBeGreaterThan(35);
  expect(lowFog - lowBase).toBeGreaterThan(highFog - highBase + 15);

  const sunFog = decodeRgb(r.sunFacingRgb, r.w);
  const [sr, sg, sb] = sunFog.meanRgb(108, 72, 148, 116);
  expect(sunFog.meanLuma(108, 72, 148, 116)).toBeGreaterThan(30);
  expect(Math.max(sr, sg, sb)).toBeLessThan(245);
}, 30_000);

test("applySubsurfaceTranslucency foliage, skin, and practical PointLight/SpotLight brighten backlit faces", async () => {
  const r = await page.run<
    Diag & {
      noneRgb: string;
      foliageRgb: string;
      skinRgb: string;
      practicalBaseRgb: string;
      practicalSssRgb: string;
    }
  >("verifySss()");
  expectClean(r);
  const baseLuma = decodeRgb(r.noneRgb, r.w).meanLuma(85, 35, 170, 125);
  const foliageLuma = decodeRgb(r.foliageRgb, r.w).meanLuma(85, 35, 170, 125);
  const skinLuma = decodeRgb(r.skinRgb, r.w).meanLuma(85, 35, 170, 125);
  expect(foliageLuma).toBeGreaterThan(baseLuma + 12);
  expect(skinLuma).toBeGreaterThan(baseLuma + 10);

  const practBase = decodeRgb(r.practicalBaseRgb, r.w).meanLuma(85, 35, 170, 125);
  const practSss = decodeRgb(r.practicalSssRgb, r.w).meanLuma(85, 35, 170, 125);
  expect(practSss).toBeGreaterThan(practBase + 12);
}, 30_000);

test("applyFoliageWind wind and underwater modes deform InstancedMesh over time and are strictly seek-invariant", async () => {
  type ModeFrames = {
    rgbT0A: string;
    rgbT12: string;
    rgbT15A: string;
    rgbT90: string;
    rgbT15B: string;
    rgbT0B: string;
  };
  const r = await page.run<Diag & { wind: ModeFrames; underwater: ModeFrames }>(
    "verifyFoliageWind()",
  );
  expectClean(r);
  for (const mode of [r.wind, r.underwater]) {
    const t0A = decodeRgb(mode.rgbT0A, r.w).px;
    const t12 = decodeRgb(mode.rgbT12, r.w).px;
    const t15A = decodeRgb(mode.rgbT15A, r.w).px;
    const t90 = decodeRgb(mode.rgbT90, r.w).px;
    const t15B = decodeRgb(mode.rgbT15B, r.w).px;
    const t0B = decodeRgb(mode.rgbT0B, r.w).px;
    expect(meanAbsDiff(t0A, t12)).toBeGreaterThan(1.5);
    expect(meanAbsDiff(t15A, t90)).toBeGreaterThan(1.5);
    expect(t0A.equals(t0B)).toBe(true);
    expect(t15A.equals(t15B)).toBe(true);
  }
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

test("createShaderMaterial compiles and executes all 10 GLSL_CHUNKS in WebGL2 GLSL3 with seek-invariance", async () => {
  const r = await page.run<
    Diag & { chunkCount: number; rgbA: string; rgbMid: string; rgbB: string }
  >("verifyAllGlslChunks()");
  expectClean(r);
  expect(r.chunkCount).toBe(10);
  const a = decodeRgb(r.rgbA, r.w);
  const mid = decodeRgb(r.rgbMid, r.w);
  const b = decodeRgb(r.rgbB, r.w);
  expect(a.meanLuma(20, 20, 236, 140)).toBeGreaterThan(30);
  expect(meanAbsDiff(a.px, mid.px)).toBeGreaterThan(1.5);
  expect(a.px.equals(b.px)).toBe(true);

  if (process.env.WRITE_SHADER_SHOWCASE) {
    const raw = process.env.WRITE_SHADER_SHOWCASE;
    const outPath = raw === "1" || raw === "true" ? join(tmpdir(), "shader_showcase.png") : raw;
    const shot = await page.run<{
      pngDataUrl: string;
      glErrors: number[];
      consoleErrors: string[];
    }>("renderShaderShowcase()");
    expect(shot.glErrors).toEqual([]);
    expect(shot.consoleErrors).toEqual([]);
    const b64 = shot.pngDataUrl.replace(/^data:image\/png;base64,/, "");
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, Buffer.from(b64, "base64"));
  }
}, 60_000);
