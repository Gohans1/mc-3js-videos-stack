import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import sharp from "sharp";
import * as THREE from "three";

import { auditMeshClearance } from "../checks/mesh-clearance.ts";
import { compareRenderToReference, resolveSafeRefPath } from "../checks/photometric-diff.ts";
import { runClearanceCheck } from "../render/clearance.ts";

const RENDER_SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "../render.mjs");
const VAULT_CHROME = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../vault/tools/chrome-headless-shell/chrome-headless-shell.exe",
);

const temps: string[] = [];
const makeTemp = () => {
  const dir = mkdtempSync(join(tmpdir(), "baku-studio-qa-"));
  temps.push(dir);
  return dir;
};

afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

function linearToSrgbByte(lin: number): number {
  const s = lin <= 0.0031308 ? lin * 12.92 : 1.055 * Math.pow(lin, 1 / 2.4) - 0.055;
  return Math.round(Math.max(0, Math.min(255, s * 255)));
}

async function writeRawPng(
  outPath: string,
  width: number,
  height: number,
  pixelFn: (x: number, y: number) => [number, number, number],
) {
  const buf = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixelFn(x, y);
      const i = (y * width + x) * 3;
      buf[i] = r;
      buf[i + 1] = g;
      buf[i + 2] = b;
    }
  }
  await sharp(buf, { raw: { width, height, channels: 3 } }).png().toFile(outPath);
  return outPath;
}

describe("compareRenderToReference", () => {
  test("measures +1.0 EV exposure delta on doubled linear luminance and RGB cast", async () => {
    const dir = makeTemp();
    const refByte = linearToSrgbByte(0.2);
    const brightByte = linearToSrgbByte(0.4);
    const refPath = await writeRawPng(join(dir, "ref.png"), 64, 64, () => [refByte, refByte, refByte]);
    const renderPath = await writeRawPng(join(dir, "render.png"), 64, 64, () => [
      brightByte,
      brightByte,
      brightByte,
    ]);

    const evReport = await compareRenderToReference(renderPath, refPath);
    expect(evReport.evApprox).toBeGreaterThan(0.95);
    expect(evReport.evApprox).toBeLessThan(1.05);
    expect(evReport.mae8).toBe(brightByte - refByte);

    const redPath = await writeRawPng(join(dir, "red.png"), 64, 64, () => [200, 100, 100]);
    const grayPath = await writeRawPng(join(dir, "gray.png"), 64, 64, () => [120, 120, 120]);
    const castReport = await compareRenderToReference(redPath, grayPath);
    expect(castReport.castRgb8[0]).toBe(80);
    expect(castReport.castRgb8[1]).toBe(-20);
    expect(castReport.castRgb8[2]).toBe(-20);
    expect(castReport.castRgb8Normalized[0]).toBeGreaterThan(castReport.castRgb8Normalized[1]);
  });

  test("measures contrastRatio, detail8 sharpness vs blur, bboxOffset, and localized hotspots", async () => {
    const dir = makeTemp();
    const sharpChecker = await writeRawPng(join(dir, "sharp.png"), 128, 128, (x, y) => {
      const cell = (x + y) % 2 === 0 ? 220 : 30;
      return [cell, cell, cell];
    });
    const blurredPath = join(dir, "blurred.png");
    await sharp(sharpChecker).blur(3).png().toFile(blurredPath);

    const detailReport = await compareRenderToReference(sharpChecker, blurredPath);
    expect(detailReport.detail8[0]).toBeGreaterThan(detailReport.detail8[1]);
    expect(detailReport.detail8[0]).toBeGreaterThan(100);
    expect(detailReport.contrastRatio).toBeGreaterThan(1.2);

    const cleanRef = await writeRawPng(join(dir, "clean-ref.png"), 64, 64, () => [160, 80, 80]);
    const barRender = await writeRawPng(join(dir, "bar-render.png"), 64, 104, (_x, y) =>
      y < 64 ? [160, 80, 80] : [0, 0, 0],
    );
    const croppedReport = await compareRenderToReference(barRender, cleanRef, { pictureHeight: 64 });
    expect(croppedReport.height).toBe(64);
    expect(croppedReport.mae8).toBe(0);
    expect(croppedReport.evApprox).toBe(0);

    const refBox = await writeRawPng(join(dir, "ref-box.png"), 128, 128, (x, y) =>
      x >= 20 && x < 40 && y >= 20 && y < 40 ? [240, 240, 240] : [20, 20, 20],
    );
    const shiftedBox = await writeRawPng(join(dir, "shifted-box.png"), 128, 128, (x, y) =>
      x >= 60 && x < 100 && y >= 60 && y < 100 ? [240, 240, 240] : [20, 20, 20],
    );
    const hotspotDir = join(dir, "hotspots");
    const boxReport = await compareRenderToReference(shiftedBox, refBox, {
      tileSize: 64,
      saveHotspotDir: hotspotDir,
    });
    expect(boxReport.bboxOffset[0]).toBeGreaterThan(0.25);
    expect(boxReport.bboxOffset[1]).toBeGreaterThan(0.25);
    expect(boxReport.bboxOffset[2]).toBeGreaterThan(1.5);
    expect(boxReport.hotspots.length).toBe(2);
    expect(boxReport.hotspots[0]!.x).toBe(64);
    expect(boxReport.hotspots[0]!.y).toBe(64);
    expect(existsSync(join(hotspotDir, "hotspot_0.png"))).toBe(true);
  });

  test("resolveSafeRefPath confines ?ref= to project root and blocks traversal, null bytes, and symlink escapes", async () => {
    const project = makeTemp();
    const outside = makeTemp();
    const insideFile = await writeRawPng(join(project, "ok.png"), 8, 8, () => [50, 50, 50]);
    const outsideFile = await writeRawPng(join(outside, "secret.png"), 8, 8, () => [50, 50, 50]);
    symlinkSync(outside, join(project, "escape-dir"), "junction");

    expect(resolveSafeRefPath("ok.png", project)).toBeTruthy();
    expect(resolveSafeRefPath("../secret.png", project)).toBeNull();
    expect(resolveSafeRefPath(outsideFile, project)).toBeNull();
    expect(resolveSafeRefPath("ok.png\0extra", project)).toBeNull();
    expect(resolveSafeRefPath("escape-dir/secret.png", project)).toBeNull();
    expect(insideFile).toBeTruthy();
  });
});

describe("auditMeshClearance", () => {
  test("passes flush resting box, flags 2mm nearGap, flags 5mm clipping, ignores open planes, and skips skinned/transparent", () => {
    const makeFloor = () => {
      const floor = new THREE.Mesh(
        new THREE.BoxGeometry(4, 0.2, 4),
        new THREE.MeshStandardMaterial({ color: "#808080" }),
      );
      floor.name = "Floor";
      floor.position.set(0, -0.1, 0);
      return floor;
    };

    const flushScene = new THREE.Scene();
    flushScene.add(makeFloor());
    const flushBox = new THREE.Mesh(
      new THREE.BoxGeometry(0.4, 0.4, 0.4),
      new THREE.MeshStandardMaterial({ color: "#aa5533" }),
    );
    flushBox.name = "FlushCrate";
    flushBox.position.set(0, 0.2, 0);
    flushScene.add(flushBox);
    const flushRes = auditMeshClearance(flushScene);
    expect(flushRes.ok).toBe(true);
    expect(flushRes.nearGaps).toEqual([]);
    expect(flushRes.clippings).toEqual([]);

    const floatScene = new THREE.Scene();
    floatScene.add(makeFloor());
    const floatBox = new THREE.Mesh(
      new THREE.BoxGeometry(0.4, 0.4, 0.4),
      new THREE.MeshStandardMaterial({ color: "#aa5533" }),
    );
    floatBox.name = "FloatingMug";
    floatBox.position.set(0, 0.202, 0);
    floatScene.add(floatBox);
    const floatRes = auditMeshClearance(floatScene);
    expect(floatRes.ok).toBe(false);
    expect(floatRes.clippings).toEqual([]);
    expect(floatRes.nearGaps.length).toBe(1);
    expect(floatRes.nearGaps[0]!.distanceMm).toBeCloseTo(2, 1);

    const clipScene = new THREE.Scene();
    clipScene.add(makeFloor());
    const clipBox = new THREE.Mesh(
      new THREE.BoxGeometry(0.4, 0.4, 0.4),
      new THREE.MeshStandardMaterial({ color: "#aa5533" }),
    );
    clipBox.name = "SunkChair";
    clipBox.position.set(0, 0.195, 0);
    clipScene.add(clipBox);
    const clipRes = auditMeshClearance(clipScene);
    expect(clipRes.ok).toBe(false);
    expect(clipRes.clippings.length).toBe(1);
    expect(clipRes.clippings[0]!.distanceMm).toBeCloseTo(5, 1);

    const openPlaneScene = new THREE.Scene();
    const groundPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(4, 4).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: "#777777" }),
    );
    groundPlane.name = "OpenGround";
    openPlaneScene.add(groundPlane);
    const underBox = new THREE.Mesh(
      new THREE.BoxGeometry(0.4, 0.4, 0.4),
      new THREE.MeshStandardMaterial({ color: "#555555" }),
    );
    underBox.position.set(0, -0.205, 0);
    openPlaneScene.add(underBox);
    const planeRes = auditMeshClearance(openPlaneScene);
    expect(planeRes.clippings).toEqual([]);

    const skipScene = new THREE.Scene();
    skipScene.add(makeFloor());
    const glass = new THREE.Mesh(
      new THREE.BoxGeometry(0.4, 0.4, 0.4),
      new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.2 }),
    );
    glass.position.set(0, 0.195, 0);
    const skinned = new THREE.SkinnedMesh(
      new THREE.BoxGeometry(0.4, 0.4, 0.4),
      new THREE.MeshStandardMaterial({ color: "#ffffff" }),
    );
    skinned.position.set(0, 0.195, 0);
    skipScene.add(glass, skinned);
    const skipRes = auditMeshClearance(skipScene);
    expect(skipRes.ok).toBe(true);
    expect(skipRes.pairsChecked).toBe(0);
  });

  test("catches interior crossed-face clipping, handles non-uniform scale accurately, and skips zero-scale meshes", () => {
    const crossScene = new THREE.Scene();
    const barX = new THREE.Mesh(
      new THREE.BoxGeometry(2, 0.2, 0.2, 5, 1, 1),
      new THREE.MeshStandardMaterial({ color: "#888888" }),
    );
    barX.name = "BarX";
    barX.position.set(0, 0.1, 0);
    const barZ = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 0.2, 2, 1, 1, 5),
      new THREE.MeshStandardMaterial({ color: "#aa6644" }),
    );
    barZ.name = "BarZ";
    barZ.position.set(0, 0.19, 0);
    crossScene.add(barX, barZ);
    const crossRes = auditMeshClearance(crossScene);
    expect(crossRes.ok).toBe(false);
    expect(crossRes.clippings.length).toBe(1);

    const nonUniOk = new THREE.Scene();
    const scaledFloor = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: "#777777" }),
    );
    scaledFloor.scale.set(20, 0.01, 20);
    scaledFloor.position.set(0, -0.005, 0);
    const subMmCrate = new THREE.Mesh(
      new THREE.BoxGeometry(0.4, 0.4, 0.4),
      new THREE.MeshStandardMaterial({ color: "#995533" }),
    );
    subMmCrate.position.set(0, 0.1998, 0);
    nonUniOk.add(scaledFloor, subMmCrate);
    expect(auditMeshClearance(nonUniOk).ok).toBe(true);

    const nonUniClip = new THREE.Scene();
    const scaledFloor2 = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: "#777777" }),
    );
    scaledFloor2.scale.set(10, 0.05, 10);
    scaledFloor2.position.set(0, -0.025, 0);
    const sunkCrate = new THREE.Mesh(
      new THREE.BoxGeometry(0.4, 0.4, 0.4),
      new THREE.MeshStandardMaterial({ color: "#995533" }),
    );
    sunkCrate.position.set(0, 0.195, 0);
    nonUniClip.add(scaledFloor2, sunkCrate);
    const clipScaledRes = auditMeshClearance(nonUniClip);
    expect(clipScaledRes.ok).toBe(false);
    expect(clipScaledRes.clippings.length).toBe(1);
    expect(clipScaledRes.clippings[0]!.distanceMm).toBeCloseTo(5, 1);

    const zeroScene = new THREE.Scene();
    const solidFloor = new THREE.Mesh(
      new THREE.BoxGeometry(4, 0.2, 4),
      new THREE.MeshStandardMaterial({ color: "#777777" }),
    );
    solidFloor.position.set(0, -0.1, 0);
    const zeroBox = new THREE.Mesh(
      new THREE.BoxGeometry(0.4, 0.4, 0.4),
      new THREE.MeshStandardMaterial({ color: "#995533" }),
    );
    zeroBox.scale.set(0, 0, 0);
    zeroBox.position.set(0, 0.002, 0);
    zeroScene.add(solidFloor, zeroBox);
    const zeroRes = auditMeshClearance(zeroScene);
    expect(zeroRes.ok).toBe(true);
    expect(zeroRes.pairsChecked).toBe(0);
  });
});

describe("render.mjs clearance & ref-diff wiring", () => {
  test("runClearanceCheck posts JSON report and render.mjs validates --check clearance", async () => {
    const scene = new THREE.Scene();
    const floor = new THREE.Mesh(new THREE.BoxGeometry(4, 0.2, 4), new THREE.MeshStandardMaterial());
    floor.position.set(0, -0.1, 0);
    const mug = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), new THREE.MeshStandardMaterial());
    mug.name = "Mug";
    mug.position.set(0, 0.102, 0);
    scene.add(floor, mug);
    const posted = new Map<string, string>();
    const lines = await runClearanceCheck(
      Object.assign(() => {}, { tools: { scene } }),
      {
        post: async (u, b) => {
          posted.set(u, b);
        },
      },
    );
    expect(lines.some((l) => l.startsWith("ERROR clearance:"))).toBe(true);
    expect(JSON.parse(posted.get("/still/clearance.json")!).status).toBe("fail");

    const dir = makeTemp();
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ name: "clearance-cli-test", "live-studio": { chrome: process.execPath } }),
    );
    writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 4 }));
    writeFileSync(
      join(dir, "src/edit.ts"),
      "export const EDIT = { cam: [], lights: [], text: { items: [] } }; export const fromSource = (t: number) => t; export const toSource = (t: number) => t;",
    );
    writeFileSync(
      join(dir, "src/scene.ts"),
      "export const DURATION = 4, SHOTS_OUT = []; export const buildScene = () => () => {};",
    );
    const bad = spawnSync(process.execPath, [RENDER_SCRIPT, "stills", "--check", "clearance:3,1"], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, LIVE_PROJECT: dir, LIVE_CHROME_SWIFTSHADER: "1" },
      timeout: 20_000,
    });
    expect(bad.status).toBe(2);
    expect(bad.stderr).toContain("from 3 must come before to 1");
  });

  test("render.mjs executes --check clearance and --lab ref=... end-to-end", async () => {
    if (!existsSync(VAULT_CHROME)) return;
    const dir = makeTemp();
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ name: "clearance-e2e", "live-studio": { chrome: VAULT_CHROME } }),
    );
    writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 2 }));
    writeFileSync(
      join(dir, "src/edit.ts"),
      "export const EDIT = { cam: [], lights: [], text: { items: [] } }; export const fromSource = (t: number) => t; export const toSource = (t: number) => t;",
    );
    const refPath = await writeRawPng(join(dir, "ref.png"), 64, 64, () => [80, 80, 80]);
    writeFileSync(
      join(dir, "src/scene.ts"),
      `import * as THREE from "three";
export const DURATION = 2, SHOTS_OUT = [{ t: 0 }];
export function buildScene(canvas: HTMLCanvasElement, W: number, H: number) {
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const scene = new THREE.Scene();
  const floor = new THREE.Mesh(new THREE.BoxGeometry(4, 0.2, 4), new THREE.MeshStandardMaterial());
  floor.name = "Floor";
  floor.position.set(0, -0.1, 0);
  const crate = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), new THREE.MeshStandardMaterial());
  crate.name = "Crate";
  crate.position.set(0, 0.2, 0);
  scene.add(floor, crate);
  const draw = () => {
    ctx.fillStyle = "#a05050";
    ctx.fillRect(0, 0, W, H);
  };
  return Object.assign(draw, { tools: { scene } });
}`,
    );

    const res = spawnSync(
      process.execPath,
      [RENDER_SCRIPT, "stills", "--at", "0", "--check", "clearance", "--lab", `ref=${refPath}`],
      {
        cwd: dir,
        encoding: "utf8",
        env: { ...process.env, LIVE_PROJECT: dir, LIVE_CHROME_SWIFTSHADER: "1" },
        timeout: 60_000,
      },
    );
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("clearance (1 pairs");
    expect(res.stdout).toContain("PASS");
    expect(res.stdout).toContain("ref-diff still_0s.jpg:");
    expect(existsSync(join(dir, "renders/clearance.json"))).toBe(true);
    expect(existsSync(join(dir, "renders/still_0s.jpg.ref-diff.json"))).toBe(true);
    const diffJson = JSON.parse(readFileSync(join(dir, "renders/still_0s.jpg.ref-diff.json"), "utf8"));
    expect(diffJson.height).toBe(720);
    expect(diffJson.castRgb8[0]).toBeGreaterThan(74);
    expect(diffJson.castRgb8[0]).toBeLessThan(86);
    expect(Math.abs(diffJson.castRgb8[1])).toBeLessThan(5);
    expect(Math.abs(diffJson.castRgb8[2])).toBeLessThan(5);
  }, 60_000);
});
