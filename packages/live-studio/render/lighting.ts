// @ts-nocheck
import { auditWebGLSamplerBudget, WEBGL2_DEFAULT_MAX_TEXTURE_UNITS } from "../checks/lighting-budget.ts";
import { auditPointLightClearance } from "../checks/lighting-clearance.ts";
import {
  evaluateLightingSequence,
  measureLightingFrame,
} from "../checks/lighting-qc.ts";
import { canvas, post } from "./lab";

const SAMPLE_FPS = 5;
const MAX_STILLS = 6;
const MIN_STILL_GAP_SEC = 0.8;

export const pushTopLightingCandidate = (
  list,
  cand,
  maxStills = MAX_STILLS,
  minGapSec = MIN_STILL_GAP_SEC,
) => {
  const nearIdx = list.findIndex((c) => Math.abs(c.t - cand.t) < minGapSec);
  if (nearIdx >= 0) {
    if (cand.score <= list[nearIdx].score) return false;
    list[nearIdx] = cand;
    list.sort((a, b) => b.score - a.score);
    return true;
  }
  if (list.length >= maxStills && cand.score <= list[list.length - 1].score) return false;
  list.push(cand);
  list.sort((a, b) => b.score - a.score);
  if (list.length > maxStills) list.length = maxStills;
  return true;
};

export const lightingCheck =
  (render, cfg, cuts = [], checkHealth = () => {}) =>
  async (_target, from = 0, to = Infinity) => {
    const { W, H } = cfg;
    const draw = render.renderFrame?.bind(render) ?? render;
    const scene = render.tools?.scene ?? null;
    const setFalseColor =
      typeof render.tools?.post?.setFalseColor === "function"
        ? render.tools.post.setFalseColor.bind(render.tools.post)
        : typeof render.tools?.setFalseColor === "function"
          ? render.tools.setFalseColor.bind(render.tools)
          : null;
    const gl = render.tools?.renderer?.getContext?.() ?? canvas()?.getContext?.("webgl2") ?? null;
    const rawMaxUnits = gl && typeof gl.getParameter === "function"
      ? gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS)
      : WEBGL2_DEFAULT_MAX_TEXTURE_UNITS;
    const maxTextureUnits =
      typeof rawMaxUnits === "number" && Number.isFinite(rawMaxUnits) && rawMaxUnits > 0
        ? rawMaxUnits
        : WEBGL2_DEFAULT_MAX_TEXTURE_UNITS;
    const end = Number.isFinite(to) ? to : from + 1;
    const start = Math.max(0, from);
    const span = Math.max(0, end - start);
    const step = span > 0 ? Math.max(1 / SAMPLE_FPS, span / 150) : 1 / SAMPLE_FPS;

    const sampleTimes: number[] = [];
    for (let t = start; t <= end + 1e-6; t += step) {
      sampleTimes.push(Math.round(Math.min(t, end) * 1000) / 1000);
    }
    if (!sampleTimes.length) sampleTimes.push(start);

    const scratch = document.createElement("canvas");
    scratch.width = W;
    scratch.height = H;
    const ctx = scratch.getContext("2d", { willReadFrequently: true });

    const frames = [];
    const clearanceByLight = new Map();
    const stillCandidates = [];
    let worstBudget = null;
    let lastHeartbeat = performance.now();

    for (const t of sampleTimes) {
      checkHealth();
      await draw(t);
      checkHealth();
      if (performance.now() - lastHeartbeat >= 2000) {
        lastHeartbeat = performance.now();
        await post("/alive", "").catch(() => {});
      }
      ctx.drawImage(canvas(), 0, 0, W, H);
      const imgData = ctx.getImageData(0, 0, W, H);
      const metrics = measureLightingFrame(imgData.data, W, H);
      frames.push({ t, metrics });

      if (scene) {
        scene.updateMatrixWorld(true);
        for (const hit of auditPointLightClearance(scene)) {
          const key =
            hit.lightName === "PointLight" ? `${hit.lightName}@${hit.at.join(",")}` : hit.lightName;
          const prev = clearanceByLight.get(key);
          if (!prev || hit.irradiance > prev.irradiance) {
            clearanceByLight.set(key, { t, ...hit });
          }
        }
        const budget = auditWebGLSamplerBudget(scene, maxTextureUnits);
        if (!worstBudget || budget.totalSamplers > worstBudget.totalSamplers) {
          worstBudget = { t, ...budget };
        }
      }

      if (metrics.hotspot.above235Pct > 15 || metrics.above235Pct > 2.5 || metrics.above245Pct > 1.5) {
        const score = Math.max(metrics.hotspot.above235Pct, metrics.above235Pct * 4);
        const nearIdx = stillCandidates.findIndex((c) => Math.abs(c.t - t) < MIN_STILL_GAP_SEC);
        const qualifies =
          nearIdx >= 0
            ? score > stillCandidates[nearIdx].score
            : stillCandidates.length < MAX_STILLS ||
              score > stillCandidates[stillCandidates.length - 1].score;
        if (qualifies) {
          pushTopLightingCandidate(
            stillCandidates,
            {
              t,
              score,
              region: metrics.hotspot,
              rgba: new Uint8ClampedArray(imgData.data),
            },
            MAX_STILLS,
            MIN_STILL_GAP_SEC,
          );
        }
      }
    }

    const seq = evaluateLightingSequence(frames, {
      fps: 1 / step,
      cuts,
    });
    const clearanceHits = [...clearanceByLight.values()].sort((a, b) => b.irradiance - a.irradiance);
    const budgetFailed = worstBudget?.status === "fail";
    const overallStatus = budgetFailed ? "fail" : seq.status;

    await post(
      "/still/lighting.json",
      JSON.stringify(
        {
          clock: "heard seconds",
          from: start,
          to: end,
          samples: frames.length,
          status: overallStatus,
          summary: seq.summary,
          metrics: seq.metrics,
          findings: seq.findings,
          pointLightClearance: clearanceHits,
          samplerBudget: worstBudget,
        },
        null,
        2,
      ),
    );

    const out = [
      `lighting ${start.toFixed(2)}-${end.toFixed(2)} s (${frames.length} samples): ${overallStatus.toUpperCase()} — ${seq.summary}`,
    ];
    for (const f of seq.findings) {
      out.push(`  [${f.severity.toUpperCase()}] ${f.kind}: ${f.message}`);
    }
    for (const hit of clearanceHits) {
      out.push(
        `  [WARN] pointlight-clearance @ ${hit.t.toFixed(2)}s: "${hit.lightName}" is ${(hit.clearanceM * 100).toFixed(0)}cm from "${hit.surfaceName}" (intensity=${hit.intensity}, I/d²=${hit.irradiance}) — switch to kind:"area" or add >= 45cm clearance`,
      );
    }
    if (worstBudget && worstBudget.status !== "pass") {
      const matNote = worstBudget.worstMaterial
        ? ` heaviest="${worstBudget.worstMaterial.meshName}" (${worstBudget.worstMaterial.samplers} maps)`
        : "";
      out.push(
        `  [${worstBudget.status.toUpperCase()}] webgl-sampler-budget @ ${worstBudget.t.toFixed(2)}s: ${worstBudget.totalSamplers}/${worstBudget.maxTextureUnits} fragment samplers (engine=${worstBudget.engineSamplers} [env=${worstBudget.envSamplers}, shadow=${worstBudget.shadowSamplers}, gobo=${worstBudget.goboSamplers}, areaLUT=${worstBudget.areaLutSamplers}, probe=${worstBudget.probeGridSamplers}],${matNote})`,
      );
    }

    const chosen = stillCandidates;
    for (const cand of chosen) {
      const pic = document.createElement("canvas");
      pic.width = W;
      pic.height = H;
      const p = pic.getContext("2d");
      p.putImageData(new ImageData(cand.rgba, W, H), 0, 0);
      const [rx, ry, rw, rh] = cand.region.rect;
      p.lineWidth = 3;
      p.strokeStyle = "#ff453a";
      p.strokeRect(rx * W + 2, ry * H + 2, rw * W - 4, rh * H - 4);
      out.push({ still: `lighting_${cand.t.toFixed(2)}s.jpg`, canvas: pic });
    }

    if (cfg.falseColor) {
      if (!setFalseColor) {
        out.push("  [WARN] false-color requested (--false-color) but draw.tools.post.setFalseColor is unavailable");
      } else {
        const fcTimes = chosen.length
          ? chosen.map((c) => c.t)
          : [sampleTimes[Math.floor(sampleTimes.length / 2)]!];
        try {
          setFalseColor(true);
          for (const t of fcTimes) {
            checkHealth();
            await draw(t);
            checkHealth();
            const pic = document.createElement("canvas");
            pic.width = W;
            pic.height = H;
            pic.getContext("2d").drawImage(canvas(), 0, 0, W, H);
            out.push({ still: `lighting_fc_${t.toFixed(2)}s.jpg`, canvas: pic });
          }
        } finally {
          setFalseColor(false);
        }
      }
    }

    if (seq.status === "fail") {
      out.push(`ERROR lighting: ${seq.summary} (renders/lighting.json)`);
    }
    if (budgetFailed) {
      out.push(
        `ERROR lighting: WebGL2 sampler budget exceeded (${worstBudget.totalSamplers}/${worstBudget.maxTextureUnits} units) — trim shadow-casting spots/points or gobos (renders/lighting.json)`,
      );
    }
    return out;
  };
