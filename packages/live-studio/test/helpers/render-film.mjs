import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { STUDIO } from "../../src/film.mjs";

const RENDER = join(STUDIO, "render.mjs");
const vaultShell = resolve(
  STUDIO,
  "../../vault/tools/chrome-headless-shell/chrome-headless-shell.exe",
);
export const chrome = [
  process.env.CHROME,
  vaultShell,
  String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`,
].find((p) => p && existsSync(p));

export const COLOR_SCENE = `import * as THREE from "three";
export const DURATION = 6, SHOTS_OUT = [];
export const buildScene = async (canvas: HTMLCanvasElement, W: number, H: number) => {
  const renderer = new THREE.WebGLRenderer({ canvas });
  renderer.setSize(W, H, false);
  renderer.setClearColor((await (await fetch("/color.txt")).text()).trim());
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  return Object.assign(() => renderer.render(scene, camera), { tools: { scene, camera } });
};`;

export const filmDir = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "render-patch-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 15, retryDelay: 150 }));
  return dir;
};

export const renderIn =
  (dir) =>
  (...args) =>
    spawnSync("bun", [RENDER, ...args], {
      cwd: dir,
      encoding: "utf8",
      timeout: 240_000,
      env: {
        ...process.env,
        LIVE_PROJECT: dir,
        LIVE_CHROME_SWIFTSHADER: "1",
        LIVE_GPU_LOCK: join(dir, "gpu.lock"),
      },
    });

export const colorAt = (file, second) => {
  const r = spawnSync(
    "ffmpeg",
    [
      "-v", "error", "-ss", String(second), "-i", file, "-frames:v", "1", "-vf", "scale=1:1",
      "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
    ],
    { timeout: 30_000 },
  );
  if (r.status !== 0) throw new Error(String(r.stderr));
  return r.stdout[0] > r.stdout[1] ? "red" : "green";
};
