import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import { openPage } from "./gpu";

let page: Awaited<ReturnType<typeof openPage>>;
beforeAll(async () => {
  page = await openPage(join(import.meta.dir, "gpu/post-page.ts"));
}, 60_000);
afterAll(() => page?.close());

function decodeRgb(b64: string, w: number) {
  const px = Buffer.from(b64, "base64");
  const at = (x: number, y: number) => [...px.subarray((y * w + x) * 3, (y * w + x) * 3 + 3)];
  const meanRgb = (x0: number, y0: number, x1: number, y1: number) => {
    let sr = 0,
      sg = 0,
      sb = 0,
      n = 0;
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        const [r, g, b] = at(x, y);
        sr += r!;
        sg += g!;
        sb += b!;
        n++;
      }
    return [sr / n, sg / n, sb / n] as const;
  };
  const meanLuma = (x0: number, y0: number, x1: number, y1: number) => {
    const [r, g, b] = meanRgb(x0, y0, x1, y1);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  return { px, at, meanRgb, meanLuma };
}

test("createFilmRenderer enforces PCFShadowMap, NoToneMapping, localClipping, and zero WebGL errors", async () => {
  const r = await page.run<Record<string, unknown>>("verifyRendererDefaults()");
  expect(r).toMatchObject({
    shadowEnabled: true,
    isPcfShadow: true,
    isNotPcfSoft: true,
    localClipping: true,
    isNoToneMapping: true,
    w: 320,
    h: 180,
    glErrors: [],
  });
});

test("createPostPipeline renders core lookdev profiles cleanly in HalfFloat WebGL2 and respects explicit dimensions", async () => {
  for (const opts of [
    { profile: "explainer-clean" },
    { profile: "cinematic" },
    { profile: "neon-night", width: 200, height: 120 },
  ] as const) {
    const r = await page.run<{
      w: number;
      h: number;
      bufferW: number;
      bufferH: number;
      rgb: string;
      glErrors: number[];
      aoHalfFloat: boolean;
      hasVignette: boolean;
    }>(`renderProfile(${JSON.stringify(opts)})`);

    expect(r.glErrors).toEqual([]);
    expect(r.aoHalfFloat).toBe(true);
    expect(r.hasVignette).toBe(opts.profile === "neon-night");
    if ("width" in opts) expect([r.bufferW, r.bufferH]).toEqual([200, 120]);
    expect(decodeRgb(r.rgb, r.w).meanLuma(100, 50, 220, 140)).toBeGreaterThan(20);
  }
}, 30_000);

test("aoEnabled toggle, single-instance ortho N8AO reconfigure, and godrays ortho suppression/restoration work cleanly", async () => {
  const r = await page.run<{
    w: number;
    passesBefore: number;
    passesAfterGodrays: number;
    passesAfterOrtho: number;
    perspAoOn: boolean;
    perspAoOff: boolean;
    perspAoDuringOrtho: boolean;
    activeAoDuringOrthoIsSame: boolean;
    orthoShaderActive: boolean;
    perspAoRestored: boolean;
    orthoShaderCleared: boolean;
    godraysBeforeOrtho: boolean;
    godraysDuringOrtho: boolean;
    godraysAfterOrthoUpdate: boolean;
    godraysRestored: boolean;
    rgbAoOn: string;
    rgbAoOff: string;
    rgbOrtho: string;
    glErrors: number[];
    disposeGlErrors: number[];
  }>("testOrthoAndAoToggle()");

  expect(r.glErrors).toEqual([]);
  expect(r.disposeGlErrors).toEqual([]);
  expect(r.passesAfterGodrays).toBe(r.passesBefore + 1);
  expect(r.passesAfterOrtho).toBe(r.passesAfterGodrays);
  expect([
    r.perspAoOn,
    r.perspAoOff,
    r.perspAoDuringOrtho,
    r.activeAoDuringOrthoIsSame,
    r.orthoShaderActive,
    r.perspAoRestored,
    r.orthoShaderCleared,
  ]).toEqual([true, false, true, true, true, true, true]);
  expect([
    r.godraysBeforeOrtho,
    r.godraysDuringOrtho,
    r.godraysAfterOrthoUpdate,
    r.godraysRestored,
  ]).toEqual([true, false, false, true]);

  const on = decodeRgb(r.rgbAoOn, r.w),
    off = decodeRgb(r.rgbAoOff, r.w);
  expect(on.meanLuma(40, 40, 280, 160)).toBeLessThan(off.meanLuma(40, 40, 280, 160));
  expect(decodeRgb(r.rgbOrtho, r.w).meanLuma(80, 40, 240, 140)).toBeGreaterThan(20);
}, 30_000);

test("afterToneMap custom effect runs after tone mapping and dither suppresses cleanly when adjust is active", async () => {
  const base = await page.run<{ w: number; rgb: string }>(
    `renderProfile(${JSON.stringify({ profile: "cinematic" })})`,
  );
  const masked = await page.run<{
    w: number;
    rgb: string;
    glErrors: number[];
    hasGodrays: boolean;
  }>(
    `renderProfile(${JSON.stringify({ profile: "cinematic", withAfterToneMap: true, withGodrays: true })})`,
  );
  expect(masked.glErrors).toEqual([]);
  expect(masked.hasGodrays).toBe(true);
  expect(decodeRgb(base.rgb, base.w).meanLuma(20, 4, 300, 35)).toBeGreaterThan(20);
  const maskedImg = decodeRgb(masked.rgb, masked.w);
  expect(maskedImg.meanLuma(20, 4, 300, 35)).toBe(0);
  expect(maskedImg.meanLuma(100, 80, 220, 150)).toBeGreaterThan(20);

  const coord = await page.run<{
    glErrors: number[];
    ditherAfterMask: boolean;
    ditherBeforeAdjust: number;
    adjustActive: boolean;
    ditherWhenAdjustActive: number;
    adjustInactive: boolean;
    ditherWhenAdjustBypassed: number;
  }>("testAdjustAndDitherCoordination()");
  expect(coord).toMatchObject({
    glErrors: [],
    ditherAfterMask: true,
    ditherBeforeAdjust: 50,
    adjustActive: true,
    ditherWhenAdjustActive: 0,
    adjustInactive: false,
    ditherWhenAdjustBypassed: 50,
  });
}, 30_000);

test("createScreenEffect renders cctv, vhs-crt, night-vision, and thermal deterministically in afterToneMap", async () => {
  const r = await page.run<{
    w: number;
    presets: Record<string, { rgbA: string; rgbB: string; glErrors: number[] }>;
  }>("testScreenEffects()");
  for (const preset of ["cctv", "vhs-crt", "night-vision", "thermal"] as const) {
    const entry = r.presets[preset]!;
    expect(entry.glErrors).toEqual([]);
    const imgA = decodeRgb(entry.rgbA, r.w);
    expect(imgA.px.equals(decodeRgb(entry.rgbB, r.w).px)).toBe(true);
    expect(imgA.meanLuma(80, 40, 240, 140)).toBeGreaterThan(15);
  }
  const [nr, ng, nb] = decodeRgb(r.presets["night-vision"]!.rgbA, r.w).meanRgb(100, 60, 220, 130);
  expect(ng).toBeGreaterThan(Math.max(nr, nb) * 2.0);
  const [tr, , tb] = decodeRgb(r.presets.thermal!.rgbA, r.w).meanRgb(120, 70, 200, 120);
  expect(tr).toBeGreaterThan(tb);
}, 30_000);

test("Integrated lookdev stack renders cleanly with zero WebGL errors and disposes without leaks", async () => {
  const r = await page.run<{
    w: number;
    rgb: string;
    glErrors: number[];
    disposeGlErrors: number[];
    hasProbeTexture: boolean;
  }>("testIntegratedLookdevStack()");
  expect(r.glErrors).toEqual([]);
  expect(r.disposeGlErrors).toEqual([]);
  expect(r.hasProbeTexture).toBe(true);
  const img = decodeRgb(r.rgb, r.w);
  expect(img.meanLuma(40, 8, 280, 45)).toBeGreaterThan(35);
  expect(img.meanLuma(110, 60, 210, 130)).toBeGreaterThan(25);
}, 30_000);

test("N8AO crevice darkening is preserved behind additive flame/beam and across ortho/fog/HiDPI switches", async () => {
  const add = await page.run<{
    w: number;
    rgbAoOn: string;
    rgbAoOff: string;
    rgbWithAdditive: string;
    glErrors: number[];
  }>("testN8aoPreservedBehindAdditiveQuads()");
  expect(add.glErrors).toEqual([]);
  const offLuma = decodeRgb(add.rgbAoOff, add.w).meanLuma(140, 105, 210, 155);
  expect(offLuma - decodeRgb(add.rgbAoOn, add.w).meanLuma(140, 105, 210, 155)).toBeGreaterThan(4);
  expect(decodeRgb(add.rgbWithAdditive, add.w).meanLuma(140, 105, 210, 155)).toBeLessThan(
    offLuma - 2,
  );

  const fog = await page.run<{
    w: number;
    initialAoPresent: boolean;
    rgbOrthoOn: string;
    rgbOrthoOff: string;
    rgbPerspOn: string;
    rgbPerspOff: string;
    glErrors: number[];
  }>("testProductionOrthoWithFog()");
  expect(fog.glErrors).toEqual([]);
  expect(fog.initialAoPresent).toBe(true);
  expect(decodeRgb(fog.rgbOrthoOn, fog.w).meanLuma(60, 50, 260, 165)).toBeLessThan(
    decodeRgb(fog.rgbOrthoOff, fog.w).meanLuma(60, 50, 260, 165) - 2,
  );
  expect(decodeRgb(fog.rgbPerspOn, fog.w).meanLuma(60, 50, 260, 165)).toBeLessThan(
    decodeRgb(fog.rgbPerspOff, fog.w).meanLuma(60, 50, 260, 165) - 2,
  );

  const hidpi = await page.run<{
    w: number;
    perspAoW: number;
    perspAoH: number;
    orthoAoW: number;
    orthoAoH: number;
    rgbPerspOn: string;
    rgbPerspOff: string;
    rgbOrthoOn: string;
    rgbOrthoOff: string;
    glErrors: number[];
  }>("testHiDpiN8ao()");
  expect(hidpi.glErrors).toEqual([]);
  expect([hidpi.perspAoW, hidpi.perspAoH, hidpi.orthoAoW, hidpi.orthoAoH]).toEqual([
    320, 180, 320, 180,
  ]);
  expect(decodeRgb(hidpi.rgbPerspOn, hidpi.w).meanLuma(170, 50, 290, 150)).toBeLessThan(
    decodeRgb(hidpi.rgbPerspOff, hidpi.w).meanLuma(170, 50, 290, 150) - 2,
  );
  expect(decodeRgb(hidpi.rgbOrthoOn, hidpi.w).meanLuma(170, 50, 290, 150)).toBeLessThan(
    decodeRgb(hidpi.rgbOrthoOff, hidpi.w).meanLuma(170, 50, 290, 150) - 2,
  );
}, 30_000);

test("createOutlineHighlight outline and rim modes render visibly on static and SkinnedMesh targets", async () => {
  const out = await page.run<{
    w: number;
    rgbOff: string;
    rgb: string;
    glErrors: number[];
    count: number;
  }>("testOutlinePartialAndSkinnedMesh()");
  expect(out.glErrors).toEqual([]);
  expect(out.count).toBe(2);
  const offA = decodeRgb(out.rgbOff, out.w),
    onA = decodeRgb(out.rgb, out.w);
  let yellowPx = 0;
  for (let y = 30; y < 150; y++)
    for (let x = 40; x < 280; x++) {
      const [r0, g0, b0] = offA.at(x, y),
        [r1, g1, b1] = onA.at(x, y);
      if ((r1! + g1!) * 0.5 - b1! - ((r0! + g0!) * 0.5 - b0!) > 12) yellowPx++;
    }
  expect(yellowPx).toBeGreaterThan(20);

  const rim = await page.run<{ w: number; rgbOff: string; rgbOn: string; glErrors: number[] }>(
    "testOutlineRimModeAndSkinnedMesh()",
  );
  expect(rim.glErrors).toEqual([]);
  const offB = decodeRgb(rim.rgbOff, rim.w),
    onB = decodeRgb(rim.rgbOn, rim.w);
  let cyanPx = 0;
  for (let y = 25; y < 155; y++)
    for (let x = 40; x < 280; x++) {
      const [r0, g0, b0] = offB.at(x, y),
        [r1, g1, b1] = onB.at(x, y);
      if ((g1! + b1!) * 0.5 - r1! - ((g0! + b0!) * 0.5 - r0!) > 18) cyanPx++;
    }
  expect(cyanPx).toBeGreaterThan(25);
}, 30_000);

test("Ungraded adjust() keeps tail.dithering false and preserves pure black (0,0,0)", async () => {
  const r = await page.run<{
    w: number;
    rgb: string;
    glErrors: number[];
    tailDithering: boolean;
    adjustActive: boolean;
  }>("testNoDoubleDitherPureBlack()");
  expect(r).toMatchObject({ glErrors: [], adjustActive: false, tailDithering: false });
  const img = decodeRgb(r.rgb, r.w);
  expect(img.px.every((v) => v === 0)).toBe(true);
}, 30_000);

test("Godrays perspective camera sync, lazy ortho->persp init, AO carryover, and HDR > 1.0 headroom work", async () => {
  const sw = await page.run<Record<string, unknown>>("testGodraysPerspectiveSwitch()");
  expect(sw).toMatchObject({
    glErrors: [],
    enabled: true,
    propsMatchB: true,
    compMatchB: true,
    compNear: 0.5,
    compFar: 250,
    illumNear: 0.5,
    illumFar: 250,
  });

  const lazy = await page.run<{
    initialSupported: boolean;
    initialPassIsNull: boolean;
    passStillNullOnOrtho: boolean;
    passCreatedOnPersp: boolean;
    enabledOnPersp: boolean;
    passBeforeTail: boolean;
    carriedIntensity: number;
    carriedRadius: number;
    carriedFalloff: number;
    carriedColorHex: number;
    enabledBackOnOrtho: boolean;
    cocVersionStart: number;
    cocVersionEnd: number;
    enabledRestoredOnPersp: boolean;
    passNullAfterDispose: boolean;
    glErrors: number[];
    disposeGlErrors: number[];
  }>("testOrthoInitLazyGodraysAndAoCarryover()");
  expect(lazy.glErrors).toEqual([]);
  expect(lazy.disposeGlErrors).toEqual([]);
  expect([
    lazy.initialSupported,
    lazy.initialPassIsNull,
    lazy.passStillNullOnOrtho,
    lazy.passCreatedOnPersp,
    lazy.enabledOnPersp,
    lazy.passBeforeTail,
    lazy.enabledBackOnOrtho,
    lazy.enabledRestoredOnPersp,
    lazy.passNullAfterDispose,
  ]).toEqual([true, true, true, true, true, true, false, true, true]);
  expect(lazy.carriedIntensity).toBeCloseTo(3.1, 6);
  expect(lazy.carriedColorHex).toBe(0x112233);
  expect(lazy.cocVersionEnd).toBe(lazy.cocVersionStart);

  const hdr = await page.run<{
    w: number;
    rgb: string;
    glErrors: number[];
    toneAfterToneMapping: boolean;
  }>("testHdrHeadroomAndMainPassOrder()");
  expect(hdr.glErrors).toEqual([]);
  expect(hdr.toneAfterToneMapping).toBe(true);
  const img = decodeRgb(hdr.rgb, hdr.w);
  const sdr = img.meanLuma(35, 55, 85, 125);
  expect(sdr).toBeGreaterThan(185);
  expect(img.meanLuma(135, 55, 185, 125) - sdr).toBeGreaterThan(25);
}, 30_000);

test("createSkyEnvironment and createEnvironment studio/room light metallic specular and dispose cleanly", async () => {
  const r = await page.run<{
    w: number;
    rgbSky: string;
    rgbStudio: string;
    rgbRoom: string;
    glErrors: number[];
    disposeGlErrors: number[];
  }>("testEnvironmentSpecular()");
  expect(r.glErrors).toEqual([]);
  expect(r.disposeGlErrors).toEqual([]);
  for (const rgb of [r.rgbSky, r.rgbStudio, r.rgbRoom]) {
    const img = decodeRgb(rgb, r.w);
    expect(img.meanLuma(125, 55, 195, 125)).toBeGreaterThan(25);
    expect(img.meanLuma(4, 4, 24, 24)).toBe(0);
  }
}, 30_000);

test("createXRayMaterial clips cleanly on spheres and bent SkinnedMeshes alongside batched CONVOLUTION effects and dither:0", async () => {
  const r = await page.run<{
    w: number;
    rgbSphere: string;
    rgbSkinned: string;
    glErrors: number[];
    ditherZeroTailFlag: boolean;
  }>("testXrayClippingMultiConvAndSkinned()");
  expect(r.glErrors).toEqual([]);
  expect(r.ditherZeroTailFlag).toBe(false);
  for (const rgb of [r.rgbSphere, r.rgbSkinned]) {
    const img = decodeRgb(rgb, r.w);
    expect(img.meanLuma(115, 20, 205, 60)).toBeLessThan(5);
    expect(img.meanLuma(115, 100, 205, 145)).toBeGreaterThan(18);
  }
}, 30_000);

test("Pre-tonemap setExposure changes pixels under AgX/Neutral/ACES, keeps bloom threshold post-exposure, and area practicals light PBR floors", async () => {
  const r = await page.run<{
    w: number;
    byToneMap: Record<
      string,
      { rgbLow: string; rgbMid: string; rgbHigh: string; glErrors: number[] }
    >;
    rgbBloomMid: string;
    rgbBloomStoppedDown: string;
    bloomGlErrors: number[];
    rgbAreaOff: string;
    rgbAreaOn: string;
    areaGlErrors: number[];
  }>("testExposureAndAreaPractical()");

  for (const mode of ["agx", "neutral", "aces"] as const) {
    const entry = r.byToneMap[mode]!;
    expect(entry.glErrors).toEqual([]);
    const low = decodeRgb(entry.rgbLow, r.w).meanLuma(100, 50, 220, 140);
    const mid = decodeRgb(entry.rgbMid, r.w).meanLuma(100, 50, 220, 140);
    const high = decodeRgb(entry.rgbHigh, r.w).meanLuma(100, 50, 220, 140);
    expect(low).toBeLessThan(mid - 15);
    expect(high).toBeGreaterThan(mid + 15);
  }

  expect(r.bloomGlErrors).toEqual([]);
  const haloAt1 = decodeRgb(r.rgbBloomMid, r.w).meanLuma(20, 40, 90, 140);
  const haloStoppedDown = decodeRgb(r.rgbBloomStoppedDown, r.w).meanLuma(20, 40, 90, 140);
  expect(haloAt1).toBeGreaterThan(8);
  expect(haloStoppedDown).toBeLessThan(1.5);

  expect(r.areaGlErrors).toEqual([]);
  const floorOff = decodeRgb(r.rgbAreaOff, r.w).meanLuma(80, 90, 240, 165);
  const floorOn = decodeRgb(r.rgbAreaOn, r.w).meanLuma(80, 90, 240, 165);
  expect(floorOff).toBeLessThan(2);
  expect(floorOn).toBeGreaterThan(40);
}, 30_000);

test("Photoreal profile uses additive bloom, keeps diffuse walls glare-free, disables N8AO autoDetectTransparency, and supports agxLook punchy", async () => {
  const r = await page.run<{
    w: number;
    autoDetectTransparency: boolean;
    transparencyAware: boolean;
    bloomBlendIsAdd: boolean;
    rgbBase: string;
    rgbPunchy: string;
    baseGlErrors: number[];
    punchyGlErrors: number[];
    rgbDiffuseWall: string;
    rgbHdrEmitter: string;
    rgbFalseColor: string;
    rgbAfterFalseColorOff: string;
    rgbFalseColorSecond: string;
    rgbAfterSecondOff: string;
    screenPassCountOn: number;
    screenPassCountOff: number;
    wallGlErrors: number[];
  }>("testPhotorealProfileAndAgxPunchy()");

  expect(r.baseGlErrors).toEqual([]);
  expect(r.punchyGlErrors).toEqual([]);
  expect(r.wallGlErrors).toEqual([]);
  expect(r.bloomBlendIsAdd).toBe(true);
  expect(r.autoDetectTransparency).toBe(false);
  expect(r.transparencyAware).toBe(false);
  expect([r.screenPassCountOn, r.screenPassCountOff]).toEqual([1, 1]);

  const wallHalo = decodeRgb(r.rgbDiffuseWall, r.w).meanLuma(20, 40, 90, 140);
  const emitterHalo = decodeRgb(r.rgbHdrEmitter, r.w).meanLuma(20, 40, 90, 140);
  expect(wallHalo).toBeLessThan(0.5);
  expect(emitterHalo).toBeGreaterThan(6);

  const fc = decodeRgb(r.rgbFalseColor, r.w);
  const [br, bg, bb] = fc.meanRgb(4, 4, 24, 24);
  expect(bb).toBeGreaterThan(br);
  expect(br).toBeGreaterThan(bg * 2);
  const [cr, cg, cb] = fc.meanRgb(145, 75, 175, 105);
  expect(cr).toBeGreaterThan(Math.max(cg, cb) * 2.5);
  const [sr, sg, sb] = decodeRgb(r.rgbFalseColorSecond, r.w).meanRgb(145, 75, 175, 105);
  expect(sg).toBeGreaterThan(Math.max(sr, sb) * 1.8);
  const emitterPx = decodeRgb(r.rgbHdrEmitter, r.w).px;
  expect(decodeRgb(r.rgbAfterFalseColorOff, r.w).px.equals(emitterPx)).toBe(true);
  expect(decodeRgb(r.rgbAfterSecondOff, r.w).px.equals(emitterPx)).toBe(true);

  const baseMid = decodeRgb(r.rgbBase, r.w).meanLuma(100, 60, 220, 150);
  const punchyMid = decodeRgb(r.rgbPunchy, r.w).meanLuma(100, 60, 220, 150);
  expect(punchyMid).toBeLessThan(baseMid - 5);
}, 30_000);

test("multi-instance setupLookdev preserves surviving KTX2Loader across disposal", async () => {
  const r = await page.run<{ bothCreated: boolean; activeIsB: boolean; restoredToA: boolean; clearedAfterA: boolean }>(
    "testMultiSetupLookdevKtx2()",
  );
  expect([r.bothCreated, r.activeIsB, r.restoredToA, r.clearedAfterA]).toEqual([true, true, true, true]);
}, 30_000);
