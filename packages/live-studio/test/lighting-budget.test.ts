import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";

import { auditWebGLSamplerBudget } from "../checks/lighting-budget.ts";

const RENDER_SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "../render.mjs");

function makePbrMesh(name: string, maps: number): THREE.Mesh {
  const mat = new THREE.MeshStandardMaterial({ color: "#b0a89f" });
  mat.name = `${name}Mat`;
  const slots = [
    "map",
    "normalMap",
    "roughnessMap",
    "metalnessMap",
    "aoMap",
    "emissiveMap",
  ] as const;
  for (let i = 0; i < Math.min(maps, slots.length); i++) {
    mat[slots[i]!] = new THREE.Texture();
  }
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat);
  mesh.name = name;
  return mesh;
}

describe("auditWebGLSamplerBudget", () => {
  test("passes a clean photoreal scene well under the 16-unit WebGL2 limit", () => {
    const scene = new THREE.Scene();
    scene.environment = new THREE.Texture();

    const sun = new THREE.DirectionalLight("#fff1dc", 3.0);
    sun.castShadow = true;
    scene.add(sun);

    const panel = new THREE.RectAreaLight("#f0f4ff", 6, 1.2, 0.6);
    scene.add(panel);

    scene.add(makePbrMesh("Hero", 4));

    const res = auditWebGLSamplerBudget(scene, 16);
    expect(res.status).toBe("pass");
    expect(res.areaLutSamplers).toBe(2);
    expect(res.shadowSamplers).toBe(1);
    expect(res.maxMaterialSamplers).toBe(4);
    expect(res.totalSamplers).toBe(9);
  });

  test("warns at 14-16 samplers and fails above 16 samplers, naming the heaviest mesh", () => {
    const scene = new THREE.Scene();
    scene.environment = new THREE.Texture();

    const sun = new THREE.DirectionalLight("#fff1dc", 2.5);
    sun.castShadow = true;
    scene.add(sun);

    scene.add(new THREE.RectAreaLight("#fff5e6", 5, 1.0, 0.5));

    for (let i = 0; i < 3; i++) {
      const spot = new THREE.SpotLight("#ffcf8c", 80, 12, 0.7, 0.5, 2);
      spot.castShadow = true;
      scene.add(spot);
    }

    scene.add(makePbrMesh("Wall", 2));
    scene.add(makePbrMesh("HeroJacket", 6));

    const warnRes = auditWebGLSamplerBudget(scene, 16);
    expect(warnRes.status).toBe("warn");
    expect(warnRes.totalSamplers).toBe(14);
    expect(warnRes.worstMaterial?.meshName).toBe("HeroJacket");

    for (let i = 0; i < 2; i++) {
      const goboSpot = new THREE.SpotLight("#dce8ff", 60, 10, 0.8, 0.4, 2);
      goboSpot.castShadow = true;
      goboSpot.map = new THREE.Texture();
      scene.add(goboSpot);
    }

    const failRes = auditWebGLSamplerBudget(scene, 16);
    expect(failRes.status).toBe("fail");
    expect(failRes.goboSamplers).toBe(2);
    expect(failRes.totalSamplers).toBe(18);
    expect(failRes.totalSamplers).toBeGreaterThan(16);
  });

  test("counts dfgLUT without envMap, counts each visible LightProbeGrid, ignores vertex displacementMap, and catches visible zero-intensity #22 lights", () => {
    const scene = new THREE.Scene();
    for (let i = 0; i < 6; i++) {
      const hiddenSpot = new THREE.SpotLight("#ffffff", 50, 10);
      hiddenSpot.visible = false;
      hiddenSpot.castShadow = true;
      hiddenSpot.map = new THREE.Texture();
      scene.add(hiddenSpot);

      const hiddenArea = new THREE.RectAreaLight("#ffffff", 5, 1, 1);
      hiddenArea.visible = false;
      scene.add(hiddenArea);

      const fillPt = new THREE.PointLight("#ffffff", 10, 10);
      fillPt.castShadow = false;
      scene.add(fillPt);
    }
    const box = makePbrMesh("Box", 3);
    (box.material as THREE.MeshStandardMaterial).displacementMap = new THREE.Texture();
    scene.add(box);

    const cleanRes = auditWebGLSamplerBudget(scene, 16);
    expect(cleanRes.status).toBe("pass");
    expect(cleanRes.envSamplers).toBe(1);
    expect(cleanRes.shadowSamplers).toBe(0);
    expect(cleanRes.goboSamplers).toBe(0);
    expect(cleanRes.areaLutSamplers).toBe(0);
    expect(cleanRes.maxMaterialSamplers).toBe(3);
    expect(cleanRes.totalSamplers).toBe(4);

    const zeroIntSpot = new THREE.SpotLight("#ffffff", 0, 10);
    zeroIntSpot.castShadow = true;
    zeroIntSpot.map = new THREE.Texture();
    scene.add(zeroIntSpot);

    const zeroIntArea = new THREE.RectAreaLight("#ffffff", 0, 1, 1);
    scene.add(zeroIntArea);

    for (let i = 0; i < 3; i++) {
      const grid = new THREE.Object3D();
      (grid as unknown as { isLightProbeGrid: boolean }).isLightProbeGrid = true;
      scene.add(grid);
    }
    const hiddenGrid = new THREE.Object3D();
    (hiddenGrid as unknown as { isLightProbeGrid: boolean }).isLightProbeGrid = true;
    hiddenGrid.visible = false;
    scene.add(hiddenGrid);

    const leakedRes = auditWebGLSamplerBudget(scene, 16);
    expect(leakedRes.envSamplers).toBe(1);
    expect(leakedRes.shadowSamplers).toBe(1);
    expect(leakedRes.goboSamplers).toBe(1);
    expect(leakedRes.areaLutSamplers).toBe(2);
    expect(leakedRes.probeGridSamplers).toBe(3);
    expect(leakedRes.totalSamplers).toBe(11);
  });

  test("render.mjs rejects --false-color on clip and captions targets", () => {
    const dir = mkdtempSync(join(tmpdir(), "render-fc-"));
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "fc-test", "live-studio": {} }));
    writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 2 }));
    try {
      const clipRes = spawnSync(process.execPath, [RENDER_SCRIPT, "clip", "--false-color"], {
        cwd: dir,
        encoding: "utf8",
        env: { ...process.env, LIVE_PROJECT: dir, LIVE_CHROME_SWIFTSHADER: "1" },
        timeout: 15_000,
      });
      expect(clipRes.status).toBe(2);
      expect(clipRes.stderr).toContain("--false-color is for render stills or poster");

      const capRes = spawnSync(process.execPath, [RENDER_SCRIPT, "captions", "--false-color"], {
        cwd: dir,
        encoding: "utf8",
        env: { ...process.env, LIVE_PROJECT: dir, LIVE_CHROME_SWIFTSHADER: "1" },
        timeout: 15_000,
      });
      expect(capRes.status).toBe(2);
      expect(capRes.stderr).toContain("--false-color is for render stills or poster");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
