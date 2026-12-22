// @ts-nocheck
import { EDIT } from "film/edit";

import { differs, measure, SAFE_AREA, summary, verdict } from "../checks/text.mjs";
import { canvas, log, post, still } from "./lab";

export const textCheck = (render, cfg, checkHealth = () => {}) => async () => {
  const lines = cfg.text ?? [];
  if (!lines.length)
    return [
      `text: no line to read here${cfg.checks.some(([n, a]) => n === "text" && a[2] < 1e8) ? " between those seconds" : ""} (src/timeline/text.json items of kind "text" with words, and no "read": false)`,
    ];
  const { W, H, ratio } = cfg;
  const safe = SAFE_AREA[ratio] ?? SAFE_AREA["16:9"];
  const two = document.createElement("canvas");
  two.width = W;
  two.height = H;
  const g = two.getContext("2d", { willReadFrequently: true });
  const pic = document.createElement("canvas");
  pic.width = W;
  pic.height = H;
  const p = pic.getContext("2d");
  const grab = async (t) => {
    checkHealth();
    if (render.renderFrame) await render.renderFrame(t);
    else render(t);
    checkHealth();
    g.drawImage(canvas(), 0, 0, W, H);
    return g.getImageData(0, 0, W, H).data;
  };
  const same = (A, B) => {
    for (let j = 0; j < A.length; j += 4) if (differs(A, B, j)) return false;
    return true;
  };
  const drawUntilTwoAgree = async (t) => {
    let before = await grab(t),
      settled = await grab(t);
    for (let more = 0; more < 2 && !same(before, settled); more++)
      [before, settled] = [settled, await grab(t)];
    return [before, settled];
  };
  const all = EDIT.text?.items,
    out = [];
  if (!all)
    return ['text: film has no EDIT.text.items to toggle (omit textTimeline or set "read": false)'];
  let faulty = 0,
    unjudged = 0;
  let lastHeartbeat = performance.now();
  try {
    for (const line of lines) {
      if (performance.now() - lastHeartbeat >= 2000) {
        lastHeartbeat = performance.now();
        await post("/alive", "").catch(() => {});
      }
      EDIT.text.items = [];
      const [before, B] = await drawUntilTwoAgree(line.at);
      EDIT.text.items = [all[line.i]];
      const A = await grab(line.at);
      const scale = Math.min(W, H) / 1080;
      const m = measure(
        A,
        B,
        W,
        H,
        line.ink,
        line.px * scale,
        (line.strokeWidth ?? 0) * scale,
        before,
      );
      const v = verdict(line, m, ratio);
      out.push(...v.lines);
      if (!v.faults.length) continue;
      if (v.faults.includes("UNSTABLE")) unjudged++;
      else faulty++;
      p.putImageData(new ImageData(new Uint8ClampedArray(A), W, H), 0, 0);
      const itemSafe =
        line.safeArea === false
          ? null
          : line.safeArea && typeof line.safeArea === "object"
            ? { ...safe, ...line.safeArea }
            : safe;
      if (itemSafe) {
        p.lineWidth = 2;
        p.setLineDash([8, 6]);
        p.strokeStyle = "rgba(255,255,255,0.8)";
        p.strokeRect(
          W * itemSafe.left,
          H * itemSafe.top,
          W * (1 - itemSafe.left - itemSafe.right),
          H * (1 - itemSafe.top - itemSafe.bottom),
        );
      }
      if (m?.box) {
        p.setLineDash([]);
        p.strokeStyle = "#ffd60a";
        const [x0, y0, x1, y1] = m.box;
        p.strokeRect(x0 * W - 2, y0 * H - 2, (x1 - x0) * W + 4, (y1 - y0) * H + 4);
      }
      checkHealth();
      const name = `text_${line.i}.jpg`;
      await still(name, pic, cfg.quality);
      checkHealth();
      log(`wrote renders/${name}`);
    }
  } finally {
    EDIT.text.items = all;
  }
  out.push(...summary(lines.length, faulty, unjudged));
  return out;
};
