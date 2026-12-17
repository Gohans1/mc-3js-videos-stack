import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { addMaterialHook } from "film-stage/material-hooks";
import * as THREE from "three";

import { auditWebGLSamplerBudget } from "../checks/lighting-budget.ts";
import {
  analyzeThresholdSeamPair,
  buildThresholdSeamCameraPairs,
  THRESHOLD_SEAM_EPSILON_M,
} from "../checks/threshold-seam.ts";
import {
  runThresholdSeamCheck,
  type ThresholdFreeCamera,
} from "../render/threshold-seam.ts";

const RENDER_SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "../render.mjs");
const VAULT_CHROME = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../vault/tools/chrome-headless-shell/chrome-headless-shell.exe",
);

function makeSolidRgba(width: number, height: number, r: number, g: number, b: number): Uint8Array {
  const buf = new Uint8Array(width * height * 4);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = r;
    buf[i + 1] = g;
    buf[i + 2] = b;
    buf[i + 3] = 255;
  }
  return buf;
}

function paintRectRgba(
  buf: Uint8Array,
  width: number,
  x0: number,
  y0: number,
  rw: number,
  rh: number,
  r: number,
  g: number,
  b: number,
): void {
  for (let y = y0; y < y0 + rh; y++) {
    for (let x = x0; x < x0 + rw; x++) {
      const i = (y * width + x) * 4;
      buf[i] = r;
      buf[i + 1] = g;
      buf[i + 2] = b;
      buf[i + 3] = 255;
    }
  }
}

describe("auditWebGLSamplerBudget custom hook and ShaderMaterial samplers", () => {
  test("counts hook-injected samplers, 3D/cube/depth textures, texture arrays, and never deduplicates shared textures", () => {
    const scene = new THREE.Scene();
    const sharedTex = new THREE.Texture();
    const mat = new THREE.MeshStandardMaterial({ color: "#9c9488" });
    mat.name = "PoolCopingMat";
    mat.map = sharedTex;
    mat.normalMap = new THREE.Texture();

    const hookA = addMaterialHook(mat, {
      id: "caustics-probe",
      key: "caustics-probe",
      uniforms: {
        uCausticA: { value: sharedTex },
        uCausticB: { value: sharedTex },
        uVolumeNoise: { value: new THREE.Data3DTexture(new Uint8Array(8), 2, 2, 2) },
        uDepthTex: { value: new THREE.DepthTexture(4, 4) },
        uCubeTex: { value: new THREE.CubeTexture() },
        uTileAtlases: { value: [sharedTex, new THREE.Texture(), new THREE.Texture()] },
        uWeights: { value: [new THREE.Vector4(1, 2, 3, 4)] },
        uEmptyArr: { value: [] },
      },
      onBeforeCompile() {},
    });

    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat);
    mesh.name = "PoolDeck";
    scene.add(mesh);

    const report = auditWebGLSamplerBudget(scene, 16);
    expect(report.envSamplers).toBe(1);
    expect(report.maxMaterialSamplers).toBe(10);
    expect(report.totalSamplers).toBe(11);
    expect(report.status).toBe("pass");
    expect(report.worstMaterial?.meshName).toBe("PoolDeck");
    expect(report.worstMaterial?.hookIds).toEqual(["caustics-probe"]);

    hookA.detach();
    const afterDetach = auditWebGLSamplerBudget(scene, 16);
    expect(afterDetach.maxMaterialSamplers).toBe(2);
    expect(afterDetach.totalSamplers).toBe(3);
    expect(afterDetach.worstMaterial?.hookIds).toEqual([]);
  });

  test("flags > 16 WebGL2 sampler overflow caused by material hooks and ShaderMaterial.uniforms", () => {
    const scene = new THREE.Scene();
    scene.environment = new THREE.Texture();

    const sun = new THREE.DirectionalLight("#fff2de", 2.8);
    sun.castShadow = true;
    scene.add(sun);

    for (let i = 0; i < 3; i++) {
      const spot = new THREE.SpotLight("#ffd7a0", 40, 12);
      spot.castShadow = true;
      spot.map = new THREE.Texture();
      scene.add(spot);
    }

    const mat = new THREE.MeshStandardMaterial({
      color: "#b4aa9c",
      map: new THREE.Texture(),
      normalMap: new THREE.Texture(),
      roughnessMap: new THREE.Texture(),
      aoMap: new THREE.Texture(),
    });
    const hook = addMaterialHook(mat, {
      id: "multi-room-atlas",
      key: "multi-room-atlas",
      uniforms: {
        uSpecAtlas: { value: new THREE.Texture() },
        uRsmPos: { value: new THREE.Texture() },
        uRsmFlux: { value: new THREE.Texture() },
        uNoise3d: { value: new THREE.Data3DTexture(new Uint8Array(8), 2, 2, 2) },
      },
      onBeforeCompile() {},
    });

    const hero = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), mat);
    hero.name = "AtriumFloor";
    scene.add(hero);

    const failReport = auditWebGLSamplerBudget(scene, 16);
    expect(failReport.engineSamplers).toBe(9);
    expect(failReport.maxMaterialSamplers).toBe(8);
    expect(failReport.totalSamplers).toBe(17);
    expect(failReport.status).toBe("fail");
    expect(failReport.worstMaterial?.meshName).toBe("AtriumFloor");
    expect(failReport.worstMaterial?.hookIds).toEqual(["multi-room-atlas"]);
    hook.detach();

    const riverTex = new THREE.Texture();
    const waterMat = new THREE.ShaderMaterial({
      name: "river-water",
      uniforms: {
        tBed: { value: riverTex },
        tWave0: { value: riverTex },
        tWave1: { value: new THREE.Texture() },
        tWave2: { value: new THREE.Texture() },
        tReflect: { value: new THREE.Texture() },
        tRefract: { value: new THREE.Texture() },
        tRefractDepth: { value: new THREE.DepthTexture(8, 8) },
        uEnvOverride: { value: new THREE.CubeTexture() },
        uWakes: { value: [new THREE.Vector4(), new THREE.Vector4()] },
        ltc_1: { value: new THREE.Texture() },
        spotLightMap: { value: [new THREE.Texture()] },
      },
    });
    const waterMesh = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), waterMat);
    waterMesh.name = "RiverSurface";
    scene.add(waterMesh);

    const waterReport = auditWebGLSamplerBudget(scene, 16);
    expect(waterReport.maxMaterialSamplers).toBe(8);
    expect(waterReport.totalSamplers).toBe(17);
    expect(waterReport.status).toBe("fail");
    expect(waterReport.worstMaterial?.meshName).toBe("RiverSurface");

    const probeScene = new THREE.Scene();
    const probeGrid = new THREE.Object3D();
    (probeGrid as unknown as { isLightProbeGrid: boolean }).isLightProbeGrid = true;
    probeScene.add(probeGrid);
    const litCustomMat = new THREE.ShaderMaterial({
      uniforms: {
        probesSH: { value: [new THREE.Data3DTexture(new Uint8Array(8), 2, 2, 2)] },
        envMap: { value: new THREE.CubeTexture() },
        uWater: { value: new THREE.Texture() },
      },
    });
    const litCustomMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), litCustomMat);
    litCustomMesh.name = "LitShader";
    probeScene.add(litCustomMesh);

    const noEnvReport = auditWebGLSamplerBudget(probeScene, 16);
    expect(noEnvReport.probeGridSamplers).toBe(1);
    expect(noEnvReport.envSamplers).toBe(0);
    expect(noEnvReport.maxMaterialSamplers).toBe(2);
    expect(noEnvReport.totalSamplers).toBe(3);

    probeScene.environment = new THREE.Texture();
    const withEnvReport = auditWebGLSamplerBudget(probeScene, 16);
    expect(withEnvReport.probeGridSamplers).toBe(1);
    expect(withEnvReport.envSamplers).toBe(2);
    expect(withEnvReport.maxMaterialSamplers).toBe(1);
    expect(withEnvReport.totalSamplers).toBe(4);
  });
});

describe("threshold-seam analyzer and runner", () => {
  test("passes near-identical ±10 µm renders and catches global haze or localized portal pops", () => {
    const w = 64;
    const h = 64;
    const frameA = makeSolidRgba(w, h, 100, 120, 140);
    const frameNear = makeSolidRgba(w, h, 101, 120, 139);
    const passRes = analyzeThresholdSeamPair(frameA, frameNear, w, h);
    expect(passRes.pass).toBe(true);
    expect(passRes.meanAbsLumaDelta).toBeLessThanOrEqual(0.012);
    expect(passRes.p99AbsPixelDelta).toBeLessThanOrEqual(0.05);
    expect(passRes.reasons).toEqual([]);

    const frameGlobalPop = makeSolidRgba(w, h, 114, 134, 154);
    const globalFail = analyzeThresholdSeamPair(frameA, frameGlobalPop, w, h);
    expect(globalFail.pass).toBe(false);
    expect(globalFail.meanAbsLumaDelta).toBeGreaterThan(0.012);

    const frameLocalPop = makeSolidRgba(w, h, 100, 120, 140);
    paintRectRgba(frameLocalPop, w, 16, 16, 10, 10, 230, 120, 140);
    const localFail = analyzeThresholdSeamPair(frameA, frameLocalPop, w, h);
    expect(localFail.meanAbsLumaDelta).toBeLessThanOrEqual(0.012);
    expect(localFail.p99AbsPixelDelta).toBeGreaterThan(0.05);
    expect(localFail.maxBlockDelta).toBeGreaterThan(0.15);
    expect(localFail.pass).toBe(false);

    const frameSingleBlock = makeSolidRgba(w, h, 100, 120, 140);
    paintRectRgba(frameSingleBlock, w, 0, 0, 8, 8, 220, 220, 220);
    expect(analyzeThresholdSeamPair(frameA, frameSingleBlock, w, h).pass).toBe(false);
    expect(
      analyzeThresholdSeamPair(frameA, frameSingleBlock, w, h, { maxP99Delta: 1, maxBlockDelta: 0.1 })
        .pass,
    ).toBe(false);

    expect(() => analyzeThresholdSeamPair(frameA, new Uint8Array(12), w, h)).toThrow(RangeError);

    const oddA = makeSolidRgba(13, 11, 80, 90, 100);
    const oddB = makeSolidRgba(13, 11, 80, 90, 100);
    paintRectRgba(oddB, 13, 8, 8, 5, 3, 240, 90, 100);
    const oddFail = analyzeThresholdSeamPair(oddA, oddB, 13, 11, {
      maxMeanLumaDelta: 1,
      maxP99Delta: 1,
      maxBlockDelta: 0.1,
    });
    expect(oddFail.pixelCount).toBe(143);
    expect(oddFail.maxBlockDelta).toBeCloseTo(160 / 765, 4);
    expect(oddFail.pass).toBe(false);
  });

  test("buildThresholdSeamCameraPairs and runThresholdSeamCheck drive ±10 µm poses with grain disabled and restore state", async () => {
    const pairs = buildThresholdSeamCameraPairs(
      {
        name: "hall-door",
        pos: [0, 1.6, 5],
        normal: [0, 0, 2],
        t: 3.5,
        fov: 50,
        lookDistance: 4.5,
      },
      { lookDistance: 1.2 },
    );
    expect(pairs).toHaveLength(2);
    expect(pairs[0].direction).toBe("forward");
    expect(pairs[0].camA.p[2]).toBeCloseTo(5 - THRESHOLD_SEAM_EPSILON_M, 10);
    expect(pairs[0].camB.p[2]).toBeCloseTo(5 + THRESHOLD_SEAM_EPSILON_M, 10);
    expect(pairs[0].camA.l[2]).toBeCloseTo(9.5, 6);
    expect(pairs[1].direction).toBe("reverse");
    expect(pairs[1].camA.p[2]).toBeCloseTo(5 + THRESHOLD_SEAM_EPSILON_M, 10);
    expect(pairs[1].camB.p[2]).toBeCloseTo(5 - THRESHOLD_SEAM_EPSILON_M, 10);
    expect(pairs[1].camA.l[2]).toBeCloseTo(0.5, 6);

    const free: ThresholdFreeCamera = {
      on: false,
      p: new THREE.Vector3(1, 2, 3),
      l: new THREE.Vector3(0, 1, 0),
      fov: 45,
      roll: undefined,
    };
    const opticalFinish = { grain: 0.04, gateWeave: 0.25 };
    const seenGrainDuringDraw: number[] = [];
    const visitedZ: number[] = [];
    const posted = new Map<string, string>();
    const w = 16;
    const h = 16;

    const renderFn = Object.assign(
      async () => {
        seenGrainDuringDraw.push(opticalFinish.grain);
        visitedZ.push(free.p.z);
      },
      {
        tools: {
          free,
          post: { opticalFinish },
          portals: [{ name: "pool-door", pos: [0, 1.5, 4] as [number, number, number], normal: [0, 0, 1] as [number, number, number] }],
        },
      },
    );

    const passLines = await runThresholdSeamCheck(renderFn, { W: w, H: h }, {
      emitDiffStill: false,
      captureRgba: () => makeSolidRgba(w, h, 90, 90, 90),
      post: async (url, body) => {
        posted.set(url, body);
      },
    });
    expect(passLines[0]).toContain("PASS");
    expect(seenGrainDuringDraw).toEqual([0, 0, 0, 0]);
    expect(visitedZ).toHaveLength(4);
    expect(opticalFinish.grain).toBe(0.04);
    expect(opticalFinish.gateWeave).toBe(0.25);
    expect(free.on).toBe(false);
    expect(free.p.z).toBe(3);
    expect(JSON.parse(posted.get("/still/threshold-seam.json")!).status).toBe("pass");

    const failLines = await runThresholdSeamCheck(renderFn, { W: w, H: h }, {
      emitDiffStill: false,
      captureRgba: () =>
        free.p.z > 4 ? makeSolidRgba(w, h, 200, 200, 200) : makeSolidRgba(w, h, 40, 40, 40),
      post: async (url, body) => {
        posted.set(url, body);
      },
    });
    expect(failLines.some((line) => typeof line === "string" && line.startsWith("ERROR threshold-seam:"))).toBe(true);
    expect(JSON.parse(posted.get("/still/threshold-seam.json")!).status).toBe("fail");
    expect(opticalFinish.grain).toBe(0.04);
    expect(free.on).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(free, "roll")).toBe(true);
    expect(free.roll).toBeUndefined();

    const customEpsLines = await runThresholdSeamCheck(renderFn, { W: w, H: h }, {
      emitDiffStill: false,
      pairs: [{ ...pairs[0], epsilonM: 2e-5 }],
      captureRgba: () => makeSolidRgba(w, h, 90, 90, 90),
      post: async (url, body) => {
        posted.set(url, body);
      },
    });
    expect(customEpsLines[0]).toContain("±20 µm");
    expect(JSON.parse(posted.get("/still/threshold-seam.json")!).epsilonM).toBe(2e-5);
  });

  test("render.mjs recognizes threshold-seam as a valid built-in --check", () => {
    const dir = mkdtempSync(join(tmpdir(), "threshold-seam-cli-"));
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        name: "threshold-seam-test",
        "live-studio": { chrome: process.execPath },
      }),
    );
    writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 8 }));
    writeFileSync(
      join(dir, "src/edit.ts"),
      "export const EDIT = { cam: [], lights: [], text: { items: [] } }; export const fromSource = (t: number) => t; export const toSource = (t: number) => t;",
    );
    writeFileSync(
      join(dir, "src/scene.ts"),
      "export const DURATION = 8, SHOTS_OUT = []; export const buildScene = () => () => {};",
    );

    const runRender = (args: string[]) =>
      spawnSync(process.execPath, [RENDER_SCRIPT, ...args], {
        cwd: dir,
        encoding: "utf8",
        env: { ...process.env, LIVE_PROJECT: dir, LIVE_CHROME_SWIFTSHADER: "1" },
        timeout: 25_000,
      });

    try {
      const badOrder = runRender(["stills", "--check", "threshold-seam:6,5"]);
      expect(badOrder.status).toBe(2);
      expect(badOrder.stderr).toContain("from 6 must come before to 5");

      const badArity = runRender(["stills", "--check", "threshold-seam:1"]);
      expect(badArity.status).toBe(2);
      expect(badArity.stderr).toContain("threshold-seam takes nothing (whole film) or <from s>,<to s>");

      const onClip = runRender(["clip", "--check", "threshold-seam"]);
      expect(onClip.status).toBe(2);
      expect(onClip.stderr).toContain("--check goes with render stills");

      const validWhole = runRender(["stills", "--retries", "0", "--check", "threshold-seam"]);
      expect(validWhole.status).toBe(1);
      expect(validWhole.stderr).toContain("ERROR Chrome exited");

      const validSpan = runRender(["stills", "--retries", "0", "--check", "threshold-seam:1,4"]);
      expect(validSpan.status).toBe(1);
      expect(validSpan.stderr).toContain("ERROR Chrome exited");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  test("render.mjs executes --check threshold-seam end-to-end through page.ts", () => {
    if (!existsSync(VAULT_CHROME)) return;
    const dir = mkdtempSync(join(tmpdir(), "threshold-seam-e2e-"));
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ name: "threshold-seam-e2e", "live-studio": { chrome: VAULT_CHROME } }),
    );
    writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 2 }));
    writeFileSync(
      join(dir, "src/edit.ts"),
      "export const EDIT = { cam: [], lights: [], text: { items: [] } }; export const fromSource = (t: number) => t; export const toSource = (t: number) => t;",
    );
    const makeScene = (popAcrossThreshold: boolean) => `import * as THREE from "three";
export const DURATION = 2, SHOTS_OUT = [{ t: 0 }];
export function buildScene(canvas: HTMLCanvasElement, W: number, H: number) {
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const free = { on: false, p: new THREE.Vector3(), l: new THREE.Vector3(0, 0, 1), fov: 50 };
  const opticalFinish = { grain: 0.05 };
  const draw = () => {
    const popped = ${popAcrossThreshold} && free.p.z > 4;
    ctx.fillStyle = opticalFinish.grain > 0 ? "#ffffff" : popped ? "#ff2222" : "#304050";
    ctx.fillRect(0, 0, W, H);
  };
  return Object.assign(draw, {
    tools: {
      free,
      post: { opticalFinish },
      portals: [{ name: "doorway", pos: [0, 1.6, 4], normal: [0, 0, 1], t: 1 }],
    },
  });
}`;
    writeFileSync(join(dir, "src/scene.ts"), makeScene(false));

    const runRender = (args: string[]) =>
      spawnSync(process.execPath, [RENDER_SCRIPT, ...args], {
        cwd: dir,
        encoding: "utf8",
        env: { ...process.env, LIVE_PROJECT: dir, LIVE_CHROME_SWIFTSHADER: "1" },
        timeout: 60_000,
      });

    try {
      const passRes = runRender(["stills", "--check", "threshold-seam"]);
      expect(passRes.status).toBe(0);
      expect(passRes.stdout).toContain("threshold-seam (2 pairs, ±10 µm): PASS");
      const passReport = JSON.parse(readFileSync(join(dir, "renders/threshold-seam.json"), "utf8"));
      expect(passReport.status).toBe("pass");
      expect(passReport.totalPairs).toBe(2);

      writeFileSync(join(dir, "src/scene.ts"), makeScene(true));
      const failRes = runRender(["stills", "--check", "threshold-seam"]);
      expect(failRes.status).toBe(1);
      expect(failRes.stderr).toContain("ERROR threshold-seam: 2/2 portal pairs exceeded seam tolerance");
      const failReport = JSON.parse(readFileSync(join(dir, "renders/threshold-seam.json"), "utf8"));
      expect(failReport.status).toBe("fail");
      expect(existsSync(join(dir, "renders/threshold_seam_0_forward.png"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
