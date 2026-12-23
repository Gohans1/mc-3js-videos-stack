import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { STUDIO } from "../src/film.mjs";

const ROOM = `import { bakeBounceLight } from "film-stage/bounce";
import * as THREE from "three";
export const DURATION = 4, SHOTS_OUT = [];
export const buildScene = async (canvas, W, H) => {
  const renderer = new THREE.WebGLRenderer({ canvas });
  renderer.setSize(W, H, false);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(70, W / H, 0.1, 20);
  camera.position.set(0, 1.5, 1.9);
  const wall = (await (await fetch("/wall.txt")).text()).trim();
  const box = (w, h, d, x, y, z, color) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color }));
    mesh.position.set(x, y, z);
    scene.add(mesh);
  };
  box(4, 0.2, 4, 0, -0.1, 0, "#d8d8d8");
  box(4, 3, 0.2, 0, 1.5, -2, "#d8d8d8");
  box(0.2, 3, 4, -2, 1.5, 0, wall);
  const lamp = new THREE.PointLight(0xffffff, 12);
  lamp.position.set(0.5, 2.2, 0);
  scene.add(lamp);
  bakeBounceLight(renderer, scene, { center: [0, 1.5, 0], size: [4, 3, 4], spacing: 2, bounces: 1, cubemapSize: 8 });
  return () => renderer.render(scene, camera);
};`;

test("a bake is reused only by the same code and assets, and draws the same picture", { timeout: 600_000 }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "render-bake-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 15, retryDelay: 200 }));
  for (const sub of ["src", "node_modules", "assets/public"]) mkdirSync(join(dir, sub), { recursive: true });
  symlinkSync(resolve(STUDIO, "../film-stage"), join(dir, "node_modules/film-stage"), "junction");
  writeFileSync(join(dir, "package.json"), "{}");
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 4 }));
  writeFileSync(join(dir, "src/scene.ts"), ROOM);
  writeFileSync(join(dir, "src/edit.ts"), 'export { EDIT } from "live-studio/edit";\n');
  writeFileSync(join(dir, "assets/public/wall.txt"), "#c03020");
  const stills = (...args) => {
    const run = spawnSync("bun", [join(STUDIO, "render.mjs"), "stills", "--res", "1080", ...args], {
      cwd: dir,
      encoding: "utf8",
      timeout: 240_000,
      env: { ...process.env, LIVE_PROJECT: dir, LIVE_CHROME_SWIFTSHADER: "1", LIVE_GPU_LOCK: join(dir, "gpu.lock") },
    });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    return run.stdout;
  };
  const still = (t_) => readFileSync(join(dir, `renders/still_${t_}s.jpg`));

  assert.doesNotMatch(stills("--at", "1"), /reused/);
  assert.match(stills("--at", "2", "--keep"), /bounce light reused/);
  const reused = still(2);
  assert.doesNotMatch(stills("--at", "2", "--redraw", "--keep"), /reused/);
  assert.deepEqual(still(2), reused);

  writeFileSync(join(dir, "assets/public/wall.txt"), "#2040c0");
  assert.doesNotMatch(stills("--at", "2", "--keep"), /reused/);
  assert.notDeepEqual(still(2), reused);

  writeFileSync(join(dir, "src/scene.ts"), ROOM.replace("0xffffff, 12", "0xffffff, 6"));
  assert.doesNotMatch(stills("--at", "3", "--keep"), /reused/);
});
