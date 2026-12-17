import { lightsAt, stopsToExposure } from "film-stage/lights";
import { LOOK_IDS, type LookId } from "film-stage/looks";
import { canvas, config, done, log, still } from "live-studio/lab";

import { EDIT } from "../src/edit";
import { buildScene, DURATION, SHOTS_OUT } from "../src/scene";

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

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

const cfg = (await config()) as LabConfig;
const lab = cfg.lab ?? {};
const element = canvas();
if (!(element instanceof HTMLCanvasElement)) throw new Error("The lab has no render canvas");

const targetT = clamp(Number.isFinite(Number(lab.t)) ? Number(lab.t) : 0, 0, Math.max(0, DURATION));
const stops = parseNumberList(lab.stops, [-0.5, 0, 0.5]);
const useAbsoluteAngles = typeof lab.angles === "string" && lab.angles.trim().length > 0;
const azimuthValues = useAbsoluteAngles
  ? parseNumberList(lab.angles, [0, 90, 180])
  : parseNumberList(lab.azimuths, [-45, 0, 45]);

const validLooks = new Set<string>(LOOK_IDS);
const requestedLooks = lab.looks
  ? lab.looks
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s === "current" || validLooks.has(s))
  : ["current"];
const looks = requestedLooks.length > 0 ? requestedLooks : ["current"];

const tileW = Math.max(160, Math.round(Number(lab.tile) || Math.min(480, cfg.W)));
const tileH = Math.max(160, Math.round((tileW * cfg.H) / cfg.W));
const cols = Math.max(1, Math.round(Number(lab.cols) || Math.min(4, azimuthValues.length)));
const saveIndividual = lab.individual === "1" || lab.individual === "true";
const falseColor = lab.falsecolor === "1" || lab.falsecolor === "true";

element.width = tileW;
element.height = tileH;

const shotIdx = Math.max(0, SHOTS_OUT.filter((s) => targetT >= s.t).length - 1);
const shotEntry = SHOTS_OUT[shotIdx];
const savedLights = EDIT.lights;
const savedAdjust = shotEntry?.adjust;
let draw: Awaited<ReturnType<typeof buildScene>> | undefined;

try {
  draw = await buildScene(element, tileW, tileH, true, log);

  const prepareLooks = looks.filter((l): l is LookId => l !== "current");
  if (prepareLooks.length > 0) {
    await draw.adjustments.prepare(prepareLooks.map((look) => ({ enabled: true, look })));
  }

  const baseState = lightsAt(savedLights, targetT);
  const totalTiles = looks.length * stops.length * azimuthValues.length;
  const rows = Math.max(1, Math.ceil(totalTiles / cols));
  const headerH = 40;
  const sheet = document.createElement("canvas");
  sheet.width = tileW * cols;
  sheet.height = (tileH + headerH) * rows;
  const ctx = sheet.getContext("2d");
  if (!ctx) throw new Error("Failed to acquire 2D context for relight contact sheet");

  ctx.fillStyle = "#0b0d12";
  ctx.fillRect(0, 0, sheet.width, sheet.height);

  if (falseColor) draw.tools.setFalseColor(true);

  let tileIndex = 0;
  for (const lookName of looks) {
    if (shotEntry) {
      shotEntry.adjust =
        lookName === "current"
          ? savedAdjust
          : { ...savedAdjust, enabled: true, look: lookName as LookId };
    }
    for (const stopOffset of stops) {
      const nextExposure = stopsToExposure(stopOffset, baseState.exposure);
      for (const azVal of azimuthValues) {
        const nextAzimuth = useAbsoluteAngles
          ? ((azVal % 360) + 360) % 360
          : (((baseState.key.azimuth + azVal) % 360) + 360) % 360;

        EDIT.lights = {
          target: baseState.target,
          keys: [
            {
              ...baseState,
              id: "relight-probe",
              t: 0,
              exposure: nextExposure,
              key: {
                ...baseState.key,
                azimuth: nextAzimuth,
              },
            },
          ],
        };

        await draw.renderFrame(targetT);

        const col = tileIndex % cols;
        const row = Math.floor(tileIndex / cols);
        const x = col * tileW;
        const y = row * (tileH + headerH);

        ctx.fillStyle = "#141821";
        ctx.fillRect(x, y, tileW, headerH);
        ctx.drawImage(element, x, y + headerH, tileW, tileH);

        const stopSign = stopOffset > 0 ? `+${stopOffset.toFixed(1)}` : stopOffset.toFixed(1);
        const lookLabel = lookName === "current" ? (savedAdjust?.look ?? "default") : lookName;
        const line1 = `exp ${nextExposure.toFixed(2)} (${stopSign} EV) · az ${Math.round(nextAzimuth)}°`;
        const line2 = `t=${targetT.toFixed(2)}s · look ${lookLabel}`;
        ctx.fillStyle = "#f4f6fa";
        ctx.font = "600 13px sans-serif";
        ctx.fillText(line1, x + 8, y + 16, tileW - 16);
        ctx.fillStyle = "#9aa7b8";
        ctx.font = "12px sans-serif";
        ctx.fillText(line2, x + 8, y + 33, tileW - 16);

        await log(`[relight] #${tileIndex + 1} ${line1} · ${line2}`);
        if (saveIndividual) {
          await still(
            `relight_${tileIndex}_ev${stopSign}_az${Math.round(nextAzimuth)}.jpg`,
            element,
          );
        }
        tileIndex += 1;
      }
    }
  }

  await still("relight-sheet.jpg", sheet);
  await log(`relight sheet saved (${totalTiles} variants at t=${targetT.toFixed(2)}s)`);
  await done();
} finally {
  EDIT.lights = savedLights;
  if (shotEntry) shotEntry.adjust = savedAdjust;
  draw?.tools.setFalseColor(false);
  draw?.dispose?.();
}
