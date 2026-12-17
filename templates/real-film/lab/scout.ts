import { canvas, config, done, log, still } from "live-studio/lab";
import * as THREE from "three";

import { buildScene, DURATION, SHOTS_OUT } from "../src/scene";
import { SET_TARGET } from "../src/world";

interface LabConfig {
  W: number;
  H: number;
  lab?: Record<string, string>;
}

function parseNumberList(raw: string | undefined, fallback: number[]): number[] {
  if (!raw) return fallback;
  const parsed = raw
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n));
  return parsed.length > 0 ? parsed : fallback;
}

function parseVec3(raw: string | undefined): THREE.Vector3 | null {
  if (!raw) return null;
  const parts = raw.split(",").map((s) => Number(s.trim()));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  return new THREE.Vector3(parts[0], parts[1], parts[2]);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function formatVec(v: THREE.Vector3): string {
  return `[${v.x.toFixed(2)}, ${v.y.toFixed(2)}, ${v.z.toFixed(2)}]`;
}

const cfg = (await config()) as LabConfig;
const lab = cfg.lab ?? {};
const element = canvas();
if (!(element instanceof HTMLCanvasElement)) throw new Error("The lab has no render canvas");

const targetT = clamp(Number.isFinite(Number(lab.t)) ? Number(lab.t) : 0, 0, Math.max(0, DURATION));
const yaws = parseNumberList(lab.yaws, [0, 90, 180, 270]);
const pitchDeg = clamp(Number.isFinite(Number(lab.pitch)) ? Number(lab.pitch) : 22, -85, 85);
const fov = clamp(Number.isFinite(Number(lab.fov)) ? Number(lab.fov) : 45, 10, 110);
const previewEffects = lab.effects === "1" || lab.effects === "true";
const includeShots = lab.shots !== "0" && lab.shots !== "false";

const tileW = Math.max(160, Math.round(Number(lab.tile) || Math.min(480, cfg.W)));
const tileH = Math.max(160, Math.round((tileW * cfg.H) / cfg.W));

element.width = tileW;
element.height = tileH;

const draw = await buildScene(element, tileW, tileH, true, log);
const { scene, free, objects } = draw.tools;

const savedFree = {
  on: free.on,
  previewEffects: free.previewEffects,
  p: free.p.clone(),
  l: free.l.clone(),
  fov: free.fov,
};

try {
  const objectBounds = new Map<string, THREE.Box3>();
const box = new THREE.Box3();
const size = new THREE.Vector3();
const center = new THREE.Vector3();

scene.updateMatrixWorld(true);
for (const [obj, label] of objects) {
  box.setFromObject(obj);
  if (box.isEmpty()) continue;
  objectBounds.set(label.toLowerCase(), box.clone());
  box.getSize(size);
  box.getCenter(center);
  await log(
    `[scout] ${label}: min=${formatVec(box.min)} max=${formatVec(box.max)} size=${formatVec(size)} center=${formatVec(center)}`,
  );
}

let orbitTarget = parseVec3(lab.target) ?? new THREE.Vector3(...SET_TARGET);
let autoDist = 4.5;

if (lab.object) {
  const key = lab.object.trim().toLowerCase();
  const matchedBox = objectBounds.get(key);
  if (matchedBox) {
    matchedBox.getCenter(orbitTarget);
    matchedBox.getSize(size);
    const radius = Math.max(0.25, size.length() * 0.5);
    autoDist = (radius / Math.tan(THREE.MathUtils.degToRad(fov * 0.5))) * 1.4;
  } else {
    const named = scene.getObjectByName(lab.object.trim());
    if (named) {
      box.setFromObject(named);
      if (!box.isEmpty()) {
        box.getCenter(orbitTarget);
        box.getSize(size);
        const radius = Math.max(0.25, size.length() * 0.5);
        autoDist = (radius / Math.tan(THREE.MathUtils.degToRad(fov * 0.5))) * 1.4;
      }
    }
  }
}

const dist = clamp(
  Number.isFinite(Number(lab.dist)) && Number(lab.dist) > 0 ? Number(lab.dist) : autoDist,
  0.2,
  200,
);

const headerH = 40;

async function renderContactSheet(
  filename: string,
  items: { label: string; detail: string; render: () => Promise<void> }[],
  colsCount: number,
) {
  if (items.length === 0) return;
  const cols = Math.max(1, Math.min(colsCount, items.length));
  const rows = Math.ceil(items.length / cols);
  const sheet = document.createElement("canvas");
  sheet.width = tileW * cols;
  sheet.height = (tileH + headerH) * rows;
  const ctx = sheet.getContext("2d");
  if (!ctx) throw new Error(`Failed to acquire 2D context for ${filename}`);

  ctx.fillStyle = "#0b0d12";
  ctx.fillRect(0, 0, sheet.width, sheet.height);

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    await item.render();
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = col * tileW;
    const y = row * (tileH + headerH);

    ctx.fillStyle = "#141821";
    ctx.fillRect(x, y, tileW, headerH);
    ctx.drawImage(element, x, y + headerH, tileW, tileH);

    ctx.fillStyle = "#f4f6fa";
    ctx.font = "600 13px sans-serif";
    ctx.fillText(item.label, x + 8, y + 16, tileW - 16);
    ctx.fillStyle = "#9aa7b8";
    ctx.font = "12px sans-serif";
    ctx.fillText(item.detail, x + 8, y + 33, tileW - 16);
  }

  await still(filename, sheet);
}

  if (includeShots) {
    const customTimes = lab.times ? parseNumberList(lab.times, []) : [];
    const shotSamples =
      customTimes.length > 0
        ? customTimes.map((t, i) => ({
            t: clamp(t, 0, Math.max(0, DURATION)),
            label: `Sample ${i + 1}`,
            detail: `t=${clamp(t, 0, Math.max(0, DURATION)).toFixed(2)}s`,
          }))
        : SHOTS_OUT.map((shot, i) => {
            const nextT = SHOTS_OUT[i + 1]?.t ?? DURATION;
            const midT = clamp((shot.t + nextT) * 0.5, 0, Math.max(0, DURATION));
            const title = [shot.size, shot.name ?? shot.what].filter(Boolean).join(" · ");
            return {
              t: midT,
              label: `S${i + 1} ${title || "Shot"}`,
              detail: `t=${midT.toFixed(2)}s (${shot.t.toFixed(1)}–${nextT.toFixed(1)}s)`,
            };
          });

    const cols = Math.max(1, Math.round(Number(lab.cols) || Math.min(4, shotSamples.length)));
    await renderContactSheet(
      "scout-shots.jpg",
      shotSamples.map((s) => ({
        label: s.label,
        detail: s.detail,
        render: async () => {
          free.on = false;
          await draw.renderFrame(s.t);
        },
      })),
      cols,
    );
    await log(`scout-shots.jpg saved (${shotSamples.length} frames)`);
  }

  const pitchRad = THREE.MathUtils.degToRad(pitchDeg);
  const cols = Math.max(1, Math.round(Number(lab.cols) || Math.min(4, yaws.length)));
  await renderContactSheet(
    "scout-orbit.jpg",
    yaws.map((yawDeg) => {
      const yawRad = THREE.MathUtils.degToRad(yawDeg);
      const camPos = new THREE.Vector3(
        orbitTarget.x + Math.cos(pitchRad) * Math.sin(yawRad) * dist,
        orbitTarget.y + Math.sin(pitchRad) * dist,
        orbitTarget.z + Math.cos(pitchRad) * Math.cos(yawRad) * dist,
      );
      return {
        label: `yaw ${Math.round(yawDeg)}° · pitch ${Math.round(pitchDeg)}°`,
        detail: `dist ${dist.toFixed(2)}m · fov ${Math.round(fov)}° · target ${formatVec(orbitTarget)}`,
        render: async () => {
          free.on = true;
          free.previewEffects = previewEffects;
          free.p.copy(camPos);
          free.l.copy(orbitTarget);
          free.fov = fov;
          await draw.renderFrame(targetT);
        },
      };
    }),
    cols,
  );
  await log(`scout-orbit.jpg saved (${yaws.length} angles around ${formatVec(orbitTarget)})`);
  await done();
} finally {
  free.on = savedFree.on;
  free.previewEffects = savedFree.previewEffects;
  free.p.copy(savedFree.p);
  free.l.copy(savedFree.l);
  free.fov = savedFree.fov;
  draw.dispose?.();
}
