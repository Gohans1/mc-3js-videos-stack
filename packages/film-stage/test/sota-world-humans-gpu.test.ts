import { afterAll, beforeAll, expect, test } from "bun:test";
import { join, resolve } from "node:path";

interface Diag {
  w: number;
  h: number;
  nonFinite: number;
  glErrors: number[];
  consoleErrors: string[];
  consoleWarns: string[];
}

async function openBundledPage(entry: string) {
  const pkgRoot = resolve(import.meta.dir, "..");
  const built = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    plugins: [
      {
        name: "resolve-template-workspace",
        setup(build) {
          build.onResolve({ filter: /^film-stage\/(.+)$/ }, (args) => ({
            path: resolve(pkgRoot, "src", `${args.path.slice("film-stage/".length)}.ts`),
          }));
          build.onResolve({ filter: /^three$/ }, () => ({
            path: Bun.resolveSync("three", pkgRoot),
          }));
        },
      },
    ],
  });
  if (!built.success) throw new AggregateError(built.logs, `could not bundle ${entry}`);
  const files = new Map(built.outputs.map((o) => [o.path.replace(/^\.\//, "/"), o]));
  const entryJs = built.outputs.find((o) => o.kind === "entry-point")!.path.replace(/^\.\//, "/");
  const server = Bun.serve({
    port: 0,
    fetch: (req) => {
      const file = files.get(new URL(req.url).pathname);
      if (file) return new Response(file);
      return new Response(`<!doctype html><script type="module" src="${entryJs}"></script>`, {
        headers: { "content-type": "text/html" },
      });
    },
  });
  const view = new Bun.WebView({
    backend: { type: "chrome", argv: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] },
  });
  await view.navigate(server.url.href);
  return {
    run: <T>(expr: string) => view.evaluate(expr) as Promise<T>,
    close: () => {
      view.close();
      server.stop(true);
    },
  };
}

let page: Awaited<ReturnType<typeof openBundledPage>>;
beforeAll(async () => {
  page = await openBundledPage(join(import.meta.dir, "gpu/sota-world-humans-page.ts"));
}, 60_000);
afterAll(() => page?.close());

function decodeRgb(b64: string, w: number) {
  const px = Buffer.from(b64, "base64");
  const meanLuma = (x0: number, y0: number, x1: number, y1: number) => {
    let sum = 0;
    let n = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * w + x) * 3;
        sum += 0.2126 * px[i]! + 0.7152 * px[i + 1]! + 0.0722 * px[i + 2]!;
        n++;
      }
    }
    return sum / Math.max(n, 1);
  };
  return { px, meanLuma };
}

function meanAbsDiff(a: Buffer, b: Buffer): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i]! - b[i]!);
  return sum / a.length;
}

function maxNormDiff(a: Buffer, b: Buffer): number {
  let peak = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i]! - b[i]!) / 255;
    if (d > peak) peak = d;
  }
  return peak;
}

function expectClean(r: Diag) {
  expect(r.glErrors).toEqual([]);
  expect(r.consoleErrors).toEqual([]);
  expect(r.consoleWarns).toEqual([]);
  expect(r.nonFinite).toBe(0);
}

function expectAnimatedSeek(aB64: string, midB64: string, bB64: string, w: number, minDiff: number) {
  const a = decodeRgb(aB64, w);
  const mid = decodeRgb(midB64, w);
  const b = decodeRgb(bB64, w);
  expect(meanAbsDiff(a.px, mid.px)).toBeGreaterThan(minDiff);
  expect(a.px.equals(b.px)).toBe(true);
  return a;
}

test("4-way stacked material hooks, POM, triplanar splat, patched iridescence, and foliage wind syncShadows compile and render cleanly", async () => {
  type Res = Diag & {
    checkShaderErrors: boolean;
    hookIds: string[];
    hasShadowSync: boolean;
    baseRgb: string;
    stackedT0A: string;
    stackedT18: string;
    stackedT0B: string;
    pomFlatRgb: string;
    pomRgb: string;
    triPlainRgb: string;
    triRgb: string;
    triNegXBrightRgb: string;
    triNegXDimRgb: string;
    iridPlainRgb: string;
    iridRgb: string;
    windT0A: string;
    windT12: string;
    windT0B: string;
  };
  const r = await page.run<Res>("verifyStackedMaterialsAndHooks()");
  expectClean(r);
  expect(r.checkShaderErrors).toBe(true);
  expect(r.hookIds.length).toBeGreaterThanOrEqual(4);
  expect(r.hasShadowSync).toBe(true);

  const base = decodeRgb(r.baseRgb, r.w);
  const stackA = expectAnimatedSeek(r.stackedT0A, r.stackedT18, r.stackedT0B, r.w, 0.05);
  expect(stackA.meanLuma(40, 20, 150, 110)).toBeGreaterThan(20);
  expect(meanAbsDiff(stackA.px, base.px)).toBeGreaterThan(5);

  expect(meanAbsDiff(decodeRgb(r.pomRgb, r.w).px, decodeRgb(r.pomFlatRgb, r.w).px)).toBeGreaterThan(1.0);

  const tri = decodeRgb(r.triRgb, r.w);
  expect(tri.meanLuma(50, 20, 140, 105)).toBeGreaterThan(20);
  expect(meanAbsDiff(tri.px, decodeRgb(r.triPlainRgb, r.w).px)).toBeGreaterThan(8);
  const negXBright = decodeRgb(r.triNegXBrightRgb, r.w).meanLuma(45, 25, 145, 105);
  const negXDim = decodeRgb(r.triNegXDimRgb, r.w).meanLuma(45, 25, 145, 105);
  expect(negXBright).toBeGreaterThan(negXDim + 25);

  expect(meanAbsDiff(decodeRgb(r.iridRgb, r.w).px, decodeRgb(r.iridPlainRgb, r.w).px)).toBeGreaterThan(0.5);
  expectAnimatedSeek(r.windT0A, r.windT12, r.windT0B, r.w, 0.25);
}, 45_000);

test("calibrated CC0 PBR, car paint, macro materials, and all 5 extended GLSL chunks compile and render cleanly", async () => {
  type Res = Diag & {
    extendedChunkCount: number;
    calibratedRgbs: Record<string, string>;
    carPaintRgb: string;
    macroRgbs: Record<string, string>;
    chunksT0A: string;
    chunksT15: string;
    chunksT0B: string;
  };
  const r = await page.run<Res>("verifyCalibratedPbrAndExtendedChunks()");
  expectClean(r);
  expect(r.extendedChunkCount).toBe(5);

  const gold = decodeRgb(r.calibratedRgbs.Gold!, r.w);
  const diamond = decodeRgb(r.calibratedRgbs.Diamond!, r.w);
  const brick = decodeRgb(r.calibratedRgbs.Brick!, r.w);
  expect(gold.meanLuma(55, 25, 135, 105)).toBeGreaterThan(20);
  expect(meanAbsDiff(gold.px, brick.px)).toBeGreaterThan(8);
  expect(meanAbsDiff(gold.px, diamond.px)).toBeGreaterThan(8);

  expect(decodeRgb(r.carPaintRgb, r.w).meanLuma(55, 25, 135, 105)).toBeGreaterThan(15);

  const cloth = decodeRgb(r.macroRgbs.cloth!, r.w);
  const wood = decodeRgb(r.macroRgbs.wood!, r.w);
  const metal = decodeRgb(r.macroRgbs.metal!, r.w);
  const paper = decodeRgb(r.macroRgbs.paper!, r.w);
  expect(cloth.meanLuma(55, 25, 135, 105)).toBeGreaterThan(15);
  expect(wood.meanLuma(55, 25, 135, 105)).toBeGreaterThan(15);
  expect(metal.meanLuma(55, 25, 135, 105)).toBeGreaterThan(20);
  expect(paper.meanLuma(55, 25, 135, 105)).toBeGreaterThan(25);
  expect(meanAbsDiff(cloth.px, metal.px)).toBeGreaterThan(6);
  expect(meanAbsDiff(wood.px, paper.px)).toBeGreaterThan(6);

  const cA = expectAnimatedSeek(r.chunksT0A, r.chunksT15, r.chunksT0B, r.w, 2.0);
  expect(cA.meanLuma(10, 10, 180, 118)).toBeGreaterThan(30);
}, 45_000);

test("createFftOcean photoreal executes WebGL2 GPU IFFT, animates across t=0..2.5, and is strictly seek-invariant", async () => {
  type Res = Diag & {
    cascadeCount: number;
    fftSize: number;
    hSampleFinite: boolean;
    crestFoamMean: number;
    troughFoamMean: number;
    rgbT0A: string;
    rgbT25: string;
    rgbT50: string;
    rgbT0B: string;
  };
  const r = await page.run<Res>("verifyFftOcean()");
  expectClean(r);
  expect(r.cascadeCount).toBeGreaterThanOrEqual(3);
  expect(r.fftSize).toBe(256);
  expect(r.hSampleFinite).toBe(true);
  expect(r.crestFoamMean).toBeGreaterThan(r.troughFoamMean + 0.05);

  const t0A = decodeRgb(r.rgbT0A, r.w);
  const t25 = decodeRgb(r.rgbT25, r.w);
  const t50 = decodeRgb(r.rgbT50, r.w);
  const t0B = decodeRgb(r.rgbT0B, r.w);
  expect(t0A.meanLuma(16, 48, 176, 120)).toBeGreaterThan(15);
  expect(meanAbsDiff(t0A.px, t25.px)).toBeGreaterThan(1.5);
  expect(meanAbsDiff(t25.px, t50.px)).toBeGreaterThan(1.0);
  expect(maxNormDiff(t0A.px, t0B.px)).toBeLessThan(1e-3);
}, 60_000);

test("volumetric fire, explosion, electrical arc, underwater godrays, and procedural VFX textures render seek-invariantly", async () => {
  type Res = Diag & {
    fireA: string;
    fireMid: string;
    fireB: string;
    expA: string;
    expMid: string;
    expB: string;
    arcA: string;
    arcMid: string;
    arcB: string;
    raysA: string;
    raysMid: string;
    raysB: string;
    vfxTexRgb: string;
  };
  const r = await page.run<Res>("verifyVolumetricVfx()");
  expectClean(r);

  const fireA = expectAnimatedSeek(r.fireA, r.fireMid, r.fireB, r.w, 0.5);
  expect(fireA.meanLuma(60, 20, 132, 110)).toBeGreaterThan(10);

  const expA = expectAnimatedSeek(r.expA, r.expMid, r.expB, r.w, 1.0);
  expect(expA.meanLuma(50, 20, 142, 110)).toBeGreaterThan(12);

  expectAnimatedSeek(r.arcA, r.arcMid, r.arcB, r.w, 0.2);

  const raysA = expectAnimatedSeek(r.raysA, r.raysMid, r.raysB, r.w, 0.2);
  expect(raysA.meanLuma(30, 15, 160, 110)).toBeGreaterThan(10);

  expect(decodeRgb(r.vfxTexRgb, r.w).meanLuma(10, 10, 180, 118)).toBeGreaterThan(30);
}, 45_000);

test("grass field tramplers+shadows, instanced forest+impostor, decals, shatterMesh, and VDBExporter->createVdbVolume roundtrip render cleanly", async () => {
  type Res = Diag & {
    grassT0A: string;
    grassT14: string;
    grassTrampled: string;
    grassT0B: string;
    forestCount: number;
    forestPreservedViewport: boolean;
    forestNearRgb: string;
    forestFarRgb: string;
    forestImpostorRgb: string;
    decalVerts: number;
    decalBareRgb: string;
    decalStampedRgb: string;
    shardCount: number;
    shatterT0A: string;
    shatterT35: string;
    shatterT0B: string;
    vdbGridCount: number;
    vdbT0A: string;
    vdbT12: string;
    vdbT0B: string;
    vdbEmisOnlyRgb: string;
    vdbEmisOnlyState: { hasDensity: number; hasEmission: number; premultipliedAlpha: boolean };
    vdbSeqT0A: string;
    vdbSeqT2: string;
    vdbSeqT0B: string;
    vdbSeqLowT2: string;
    vdbSeqLowT0: string;
  };
  const r = await page.run<Res>("verifyNatureDecalsVdb()");
  expectClean(r);

  const gA = expectAnimatedSeek(r.grassT0A, r.grassT14, r.grassT0B, r.w, 0.5);
  expect(meanAbsDiff(gA.px, decodeRgb(r.grassTrampled, r.w).px)).toBeGreaterThan(0.5);

  expect(r.forestCount).toBe(6);
  expect(r.forestPreservedViewport).toBe(true);
  const fNear = decodeRgb(r.forestNearRgb, r.w);
  expect(fNear.meanLuma(20, 20, 172, 110)).toBeGreaterThan(20);
  expect(meanAbsDiff(fNear.px, decodeRgb(r.forestFarRgb, r.w).px)).toBeGreaterThan(5);
  const fImp = decodeRgb(r.forestImpostorRgb, r.w);
  let impostorNonBlack = 0;
  for (let i = 0; i < fImp.px.length; i += 3) {
    if (fImp.px[i]! + fImp.px[i + 1]! + fImp.px[i + 2]! > 18) impostorNonBlack++;
  }
  expect(impostorNonBlack).toBeGreaterThan(40);

  expect(r.decalVerts).toBeGreaterThan(0);
  expect(meanAbsDiff(decodeRgb(r.decalBareRgb, r.w).px, decodeRgb(r.decalStampedRgb, r.w).px)).toBeGreaterThan(2.5);

  expect(r.shardCount).toBeGreaterThan(3);
  expectAnimatedSeek(r.shatterT0A, r.shatterT35, r.shatterT0B, r.w, 4.0);

  expect(r.vdbGridCount).toBeGreaterThanOrEqual(1);
  const vA = expectAnimatedSeek(r.vdbT0A, r.vdbT12, r.vdbT0B, r.w, 0.3);
  expect(vA.meanLuma(55, 25, 135, 100)).toBeGreaterThan(25);
  expect(r.vdbEmisOnlyState).toEqual({ hasDensity: 0, hasEmission: 1, premultipliedAlpha: true });
  expect(decodeRgb(r.vdbEmisOnlyRgb, r.w).meanLuma(55, 25, 135, 100)).toBeGreaterThan(25);
  const seqA = expectAnimatedSeek(r.vdbSeqT0A, r.vdbSeqT2, r.vdbSeqT0B, r.w, 0.5);
  expect(decodeRgb(r.vdbSeqLowT2, r.w).px.equals(decodeRgb(r.vdbSeqT2, r.w).px)).toBe(true);
  expect(decodeRgb(r.vdbSeqLowT0, r.w).px.equals(seqA.px)).toBe(true);
}, 60_000);

test("wet ground ripples, analytic river+waterfall+impact rings, rain glass, interior window, 3D curl noise, and rain sheet render cleanly", async () => {
  type Res = Diag & {
    wetT0A: string;
    wetT15: string;
    wetT0B: string;
    riverClean: string;
    riverRingA: string;
    riverRingMid: string;
    riverRingB: string;
    fallA: string;
    fallMid: string;
    fallB: string;
    rgA: string;
    rgMid: string;
    rgB: string;
    winLitRgb: string;
    winDarkRgb: string;
    curlRgb: string;
    rainA: string;
    rainMid: string;
    rainB: string;
  };
  const r = await page.run<Res>("verifySurfacesAndParticles()");
  expectClean(r);

  const wA = expectAnimatedSeek(r.wetT0A, r.wetT15, r.wetT0B, r.w, 0.2);
  expect(wA.meanLuma(40, 70, 152, 122)).toBeGreaterThan(15);

  const rRingA = expectAnimatedSeek(r.riverRingA, r.riverRingMid, r.riverRingB, r.w, 1.0);
  expect(meanAbsDiff(decodeRgb(r.riverClean, r.w).px, rRingA.px)).toBeGreaterThan(0.15);

  expectAnimatedSeek(r.fallA, r.fallMid, r.fallB, r.w, 1.0);
  expectAnimatedSeek(r.rgA, r.rgMid, r.rgB, r.w, 0.5);

  const winLit = decodeRgb(r.winLitRgb, r.w);
  const winDark = decodeRgb(r.winDarkRgb, r.w);
  expect(winLit.meanLuma(40, 20, 152, 108)).toBeGreaterThan(winDark.meanLuma(40, 20, 152, 108) + 3);
  expect(decodeRgb(r.curlRgb, r.w).meanLuma(10, 10, 180, 118)).toBeGreaterThan(40);
  expectAnimatedSeek(r.rainA, r.rainMid, r.rainB, r.w, 0.5);
}, 45_000);

test("digital human skin, eyes blink/pupil/saccade, hair alphaToCoverage+backlit rim, fabric weave, wet rain, and cold breath render cleanly", async () => {
  type Res = Diag & {
    skinPlainRgb: string;
    skinRgb: string;
    wetSkinA: string;
    wetSkinMid: string;
    wetSkinB: string;
    eyeOpenRgb: string;
    eyeDilatedRgb: string;
    eyeBlinkRgb: string;
    eyeSeekBackRgb: string;
    hairAlphaToCoverage: boolean;
    hairLowBacklit: string;
    hairHighBacklit: string;
    fabricRgbs: Record<string, string>;
    breathA: string;
    breathMid: string;
    breathB: string;
  };
  const r = await page.run<Res>("verifyDigitalHumans()");
  expectClean(r);

  const skin = decodeRgb(r.skinRgb, r.w);
  expect(skin.meanLuma(55, 25, 135, 105)).toBeGreaterThan(20);
  expect(meanAbsDiff(skin.px, decodeRgb(r.skinPlainRgb, r.w).px)).toBeGreaterThan(1.0);

  const wetA = expectAnimatedSeek(r.wetSkinA, r.wetSkinMid, r.wetSkinB, r.w, 0.1);
  expect(meanAbsDiff(wetA.px, skin.px)).toBeGreaterThan(1.0);

  const eyeOpen = decodeRgb(r.eyeOpenRgb, r.w);
  const eyeBlink = decodeRgb(r.eyeBlinkRgb, r.w);
  expect(eyeBlink.meanLuma(50, 18, 142, 70)).toBeLessThan(eyeOpen.meanLuma(50, 18, 142, 70) - 5);
  expect(meanAbsDiff(eyeOpen.px, decodeRgb(r.eyeDilatedRgb, r.w).px)).toBeGreaterThan(0.3);
  expect(eyeOpen.px.equals(decodeRgb(r.eyeSeekBackRgb, r.w).px)).toBe(true);

  expect(r.hairAlphaToCoverage).toBe(true);
  const hairLow = decodeRgb(r.hairLowBacklit, r.w);
  const hairHigh = decodeRgb(r.hairHighBacklit, r.w);
  expect(hairHigh.meanLuma(45, 15, 147, 113)).toBeGreaterThan(hairLow.meanLuma(45, 15, 147, 113) + 2);

  for (const kind of ["twill", "plain", "knit", "denim"] as const) {
    expect(decodeRgb(r.fabricRgbs[kind]!, r.w).meanLuma(55, 25, 135, 105)).toBeGreaterThan(15);
  }
  expectAnimatedSeek(r.breathA, r.breathMid, r.breathB, r.w, 0.2);
}, 45_000);

test("shutter sub-pixel SSAA jitter, cinemaApertureSamples, and Frame-1 templates/real-film setupLookdev render cleanly", async () => {
  type Res = Diag & {
    jitters: { x: number; y: number }[];
    aperture: ({ x: number; y: number } | undefined)[];
    unjittered: string;
    jitter0: string;
    jitter3: string;
    restored: string;
    lookdevRgb: string;
    indoorHookActive: boolean;
    indoorHookAfterDeactivate: boolean;
    indoorHookReActive: boolean;
    indoorHookAfterDispose: boolean;
    indoorMatDisposedDuringGi: number;
  };
  const r = await page.run<Res>("verifyShutterAndFrame1Lookdev()");
  expectClean(r);

  for (const j of r.jitters) {
    expect(Number.isFinite(j.x) && Number.isFinite(j.y)).toBe(true);
    expect(Math.abs(j.x) <= 0.5 && Math.abs(j.y) <= 0.5).toBe(true);
  }
  expect(r.aperture.length).toBe(8);
  for (const p of r.aperture) {
    expect(p && Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
  }

  const unj = decodeRgb(r.unjittered, r.w).px;
  const j0 = decodeRgb(r.jitter0, r.w).px;
  const j3 = decodeRgb(r.jitter3, r.w).px;
  expect(meanAbsDiff(unj, j0)).toBeGreaterThan(0.1);
  expect(meanAbsDiff(j0, j3)).toBeGreaterThan(0.1);
  expect(unj.equals(decodeRgb(r.restored, r.w).px)).toBe(true);
  expect(decodeRgb(r.lookdevRgb, r.w).meanLuma(40, 20, 152, 110)).toBeGreaterThan(25);
  expect(r.indoorHookActive).toBe(true);
  expect(r.indoorHookAfterDeactivate).toBe(false);
  expect(r.indoorHookReActive).toBe(true);
  expect(r.indoorHookAfterDispose).toBe(false);
  expect(r.indoorMatDisposedDuringGi).toBe(0);
}, 45_000);
