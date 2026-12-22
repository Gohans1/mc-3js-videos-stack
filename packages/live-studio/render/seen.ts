// @ts-nocheck
import { blurPx } from "film-stage/dof";
import * as THREE from "three";

import { summarize } from "../checks/seen.mjs";
import { sizeOf } from "../src/frame.ts";
import { canvas, post } from "./lab";
import { idPass, OTHER, TARGET, WIDE } from "./id-pass";
import { chart, findTarget, inside, label, mark, targetHelp } from "./target";

const camPos = new THREE.Vector3(),
  targetPos = new THREE.Vector3(),
  targetBox = new THREE.Box3();

export const seenCheck = (render, cfg, checkHealth = () => {}) => {
  const [W2, H2] = sizeOf(cfg.ratio, 320),
    FW = W2 / WIDE,
    FH = H2 / WIDE,
    X0 = (W2 - FW) / 2,
    Y0 = (H2 - FH) / 2;
  const ids = idPass(W2, H2);
  let small;
  const disposeResources = () => {
    ids.dispose();
    small = null;
  };

  const measureAt = async (t, obj) => {
    checkHealth();
    if (render.renderFrame) await render.renderFrame(t);
    else render(t);
    checkHealth();
    const gl = canvas();
    if (!small) {
      small = document.createElement("canvas");
      small.width = FW;
      small.height = FH;
    }
    const sc = small.getContext("2d", { willReadFrequently: true });
    sc.drawImage(gl, 0, 0, small.width, small.height);
    const rgb = sc.getImageData(0, 0, small.width, small.height).data;
    const { all, alone, names } = ids.passes(render.tools, (o) => inside(obj, o));
    const id = (b, i) => b[i * 4] + (b[i * 4 + 1] << 8);
    let A = 0,
      Ac = 0,
      V = 0,
      lum = 0,
      flum = 0;
    const by = {};
    for (let y = 0; y < H2; y++)
      for (let x = 0; x < W2; x++) {
        const i = y * W2 + x,
          mid = x >= X0 && x < X0 + FW && y >= Y0 && y < Y0 + FH;
        if (id(alone, i) === TARGET) {
          A++;
          if (mid) Ac++;
        }
        if (!mid) continue;
        // render targets are read bottom row first, the 2D canvas top row first
        const j = (Y0 + FH - 1 - y) * FW + (x - X0),
          l = (0.2126 * rgb[j * 4] + 0.7152 * rgb[j * 4 + 1] + 0.0722 * rgb[j * 4 + 2]) / 255;
        flum += l;
        const here = id(all, i);
        if (here === TARGET) {
          V++;
          lum += l;
        } else if (id(alone, i) === TARGET) {
          const who = names.get(here) ?? (here === OTHER ? "other" : "?");
          by[who] = (by[who] ?? 0) + 1;
        }
      }
    for (const k in by) by[k] /= Ac || 1;
    const px = FW * FH;
    const optics = render.tools.optics;
    let dof;
    const [canonW] = sizeOf(cfg.ratio, 1920);
    if (optics?.fstop > 0 && optics?.focusM > 0) {
      render.tools.camera.updateMatrixWorld();
      camPos.setFromMatrixPosition(render.tools.camera.matrixWorld);
      targetBox.setFromObject(obj);
      if (targetBox.isEmpty()) obj.getWorldPosition(targetPos);
      else targetBox.getCenter(targetPos);
      const targetM = Math.max(0.05, camPos.distanceTo(targetPos));
      dof = {
        blurPx: blurPx({
          mm: optics.mm,
          fstop: optics.fstop,
          focus: optics.focusM,
          dist: targetM,
          width: canonW,
        }),
        focusM: optics.focusM,
        targetM,
      };
    }
    return {
      t,
      share: V / px,
      hidden: Ac ? 1 - V / Ac : 0,
      by,
      cut: A ? 1 - Ac / A : 0,
      luma: V ? lum / V : 0,
      frameLuma: flum / px,
      alone: A,
      masks: { all, alone },
      ...dof,
    };
  };

  return async (target, from, to, step = 0.25) => {
    if (typeof target !== "string" || !(to > from) || !(step > 0))
      return ["ERROR usage: --check seen:<target>,<from s>,<to s>"];
    const tools = render.tools ?? {};
    if (!tools.scene || !tools.camera)
      return ["ERROR --check seen requires draw.tools.scene and draw.tools.camera on the film"];
    const obj = findTarget(tools, target);
    if (!obj || target === "cam") return [targetHelp(tools, target, { camera: false })];
    if (!tools.camera.isPerspectiveCamera)
      return ["ERROR seen: the film camera is not a PerspectiveCamera"];
    const frames = [];
    let lastHeartbeat = performance.now();
    const beat = async () => {
      if (performance.now() - lastHeartbeat >= 2000) {
        lastHeartbeat = performance.now();
        await post("/alive", "").catch(() => {});
      }
    };
    const isTransition = (a, b) =>
      Math.abs(a.share - b.share) > 0.05 ||
      Math.abs(a.hidden - b.hidden) > 0.2 ||
      Math.abs(a.cut - b.cut) > 0.2 ||
      (a.alone === 0) !== (b.alone === 0) ||
      Math.abs((a.blurPx ?? 0) - (b.blurPx ?? 0)) > 2;
    try {
      const coarseCount = Math.max(1, Math.round((to - from) / step));
      for (let i = 0; i <= coarseCount; i++) {
        const t = i === coarseCount ? to : Math.min(to, from + i * step);
        if (frames.length && t <= frames.at(-1).t + 1e-6) continue;
        const fr = await measureAt(t, obj);
        delete fr.masks;
        frames.push(fr);
        await beat();
      }
      const fineStep = 1 / 30;
      if (step > fineStep + 1e-6 && frames.length >= 2) {
        const refined = [];
        for (let i = 1; i < frames.length; i++) {
          const prev = frames[i - 1];
          const cur = frames[i];
          if (!isTransition(prev, cur)) continue;
          for (let t = prev.t + fineStep; t < cur.t - 1e-6; t += fineStep) {
            const fr = await measureAt(t, obj);
            delete fr.masks;
            refined.push(fr);
            await beat();
          }
        }
        if (refined.length) {
          frames.push(...refined);
          frames.sort((a, b) => a.t - b.t);
        }
      }
      const { lines, worst } = summarize(target, frames);
      const tag = `seen_${target}_${from}-${to}`,
        gl = canvas();

      const hasBlur = frames.some((x) => x.blurPx != null);
      const c = chart(gl.width, 420, {
        from,
        to,
        top: 1,
        title: `${target}: frame share x2 (white), hidden (red), cut off (orange), brightness x2 (yellow)${hasBlur ? ", blur/8px (cyan)" : ""}`,
      });
      const line = (key, color, k = 1) => {
        c.g.strokeStyle = color;
        c.g.lineWidth = 2.5;
        c.g.beginPath();
        frames.forEach((x, i) =>
          (i ? c.g.lineTo : c.g.moveTo).call(c.g, c.X(x.t), c.Y(Math.min(1, (x[key] ?? 0) * k))),
        );
        c.g.stroke();
      };
      line("share", "#ffffff", 2);
      line("hidden", "#ff4d4d");
      line("cut", "#ff9f1a");
      line("luma", "#ffd84d", 2);
      if (hasBlur) line("blurPx", "#5ce1e6", 1 / 8);
      worst.forEach((w, i) => mark(c, w.t, "#9aa0a6", w.kind, i % 3, [3, 3]));
      lines.push({ still: `${tag}.jpg`, canvas: c.canvas });

      if (worst.length) {
        const shown = worst.slice(0, 6),
          TW = gl.width / 2,
          TH = gl.height / 2;
        const sheet = document.createElement("canvas");
        sheet.width = TW * Math.min(2, shown.length);
        sheet.height = TH * Math.ceil(shown.length / 2);
        const s = sheet.getContext("2d");
        const tint = document.createElement("canvas");
        tint.width = FW;
        tint.height = FH;
        const tc = tint.getContext("2d"),
          img = tc.createImageData(tint.width, tint.height);
        for (const [k, w] of shown.entries()) {
          const { masks } = await measureAt(w.t, obj),
            x0 = (k % 2) * TW,
            y0 = Math.floor(k / 2) * TH;
          s.drawImage(gl, x0, y0, TW, TH);
          const at = (b, x, y) => {
            const i = ((Y0 + FH - 1 - y) * W2 + (x + X0)) * 4;
            return b[i] === TARGET && b[i + 1] === 0;
          };
          for (let y = 0; y < FH; y++)
            for (let x = 0; x < FW; x++) {
              const seen = at(masks.all, x, y),
                edge =
                  seen &&
                  [
                    [1, 0],
                    [-1, 0],
                    [0, 1],
                    [0, -1],
                  ].some(
                    ([dx, dy]) =>
                      !at(
                        masks.all,
                        Math.min(FW - 1, Math.max(0, x + dx)),
                        Math.min(FH - 1, Math.max(0, y + dy)),
                      ),
                  );
              img.data.set(
                edge
                  ? [40, 255, 90, 255]
                  : !seen && at(masks.alone, x, y)
                    ? [255, 40, 40, 120]
                    : [0, 0, 0, 0],
                (y * FW + x) * 4,
              );
            }
          tc.putImageData(img, 0, 0);
          s.drawImage(tint, x0, y0, TW, TH);
          s.font = "bold 16px Consolas, monospace";
          label(s, `${w.kind} ${w.t.toFixed(2)}: ${w.say}`, x0 + 10, y0 + 24, "#fff");
          s.strokeStyle = "#000";
          s.lineWidth = 2;
          s.strokeRect(x0, y0, TW, TH);
        }
        lines.push({ still: `${tag}_worst.jpg`, canvas: sheet });
      }
      return lines;
    } finally {
      disposeResources();
    }
  };
};
