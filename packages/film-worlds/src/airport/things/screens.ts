import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import { drawnKey, idPhoto, type Print } from "../prints";
import { text } from "../signs";

/** Stills on the seat screens: scenes of this world, so nobody else's film is shown. */
export const FILMS = ["dish", "house", "desk", "harbour"] as const;
export type Show = (typeof FILMS)[number] | "map" | "menu" | "welcome" | "off";

const film: Print["draw"] = (c, w, h, [still]) => {
  c.fillStyle = "#000";
  c.fillRect(0, 0, w, h);
  const tall = w / 2.2;
  idPhoto(c, still!, 0, (h - tall) / 2, w, tall);
};

function land(seed: number) {
  const random = mulberry32(seed);
  const lattice = Array.from({ length: 64 * 64 }, random);
  const at = (x: number, y: number) => {
    const [i, j] = [Math.floor(x), Math.floor(y)];
    const [u, v] = [THREE.MathUtils.smoothstep(x - i, 0, 1), THREE.MathUtils.smoothstep(y - j, 0, 1)];
    const p = (a: number, b: number) => lattice[(b & 63) * 64 + (a & 63)]!;
    return THREE.MathUtils.lerp(THREE.MathUtils.lerp(p(i, j), p(i + 1, j), u), THREE.MathUtils.lerp(p(i, j + 1), p(i + 1, j + 1), u), v);
  };
  return (x: number, y: number) => [1, 2, 4, 8, 16, 32].reduce((sum, f) => sum + at(x * f + f * 3.1, y * f + f * 7.7) / f, 0) / 1.97;
}

/** Moving map: relief of two coasts with an ocean between them, the route and the aircraft on it. */
const map: Print["draw"] = (c, w, h) => {
  const height = land(11);
  const picture = c.createImageData(w, h);
  const colour = new THREE.Color();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [u, v] = [x / w, y / h];
    const rise = height(u * 5, v * 3) + 0.42 * (Math.abs(u - 0.5) * 2) ** 1.6 - 0.66;
    const slope = (rise - height((x + 2) / w * 5, (y + 2) / h * 3) - 0.42 * (Math.abs((x + 2) / w - 0.5) * 2) ** 1.6 + 0.66) * 9;
    if (rise < 0) colour.setRGB(0.05 + rise * 0.06, 0.17 + rise * 0.2, 0.3 + rise * 0.22);
    else colour.setRGB(0.27 + rise * 1.1, 0.33 + rise * 0.7, 0.19 + rise * 0.7).multiplyScalar(THREE.MathUtils.clamp(1 + slope, 0.5, 1.5));
    picture.data.set([colour.r * 255, colour.g * 255, colour.b * 255, 255], (y * w + x) * 4);
  }
  c.putImageData(picture, 0, 0);
  const [a, b, d] = [[0.13, 0.52], [0.5, 0.16], [0.87, 0.38]] as const;
  const on = (t: number) => [0, 1].map((i) => (1 - t) ** 2 * a[i]! + 2 * t * (1 - t) * b[i]! + t * t * d[i]!) as [number, number];
  const line = (from: number, to: number, style: string) => {
    c.strokeStyle = style;
    c.lineWidth = h * 0.009;
    c.beginPath();
    for (let i = 0; i <= 40; i++) {
      const [x, y] = on(from + ((to - from) * i) / 40);
      c.lineTo(x * w, y * h);
    }
    c.stroke();
  };
  const now = 0.38;
  line(0, now, "#f6c453");
  line(now, 1, "rgba(255,255,255,0.7)");
  for (const [[x, y], name] of [[a, "Halven"], [d, "Port Selwyn"]] as const) {
    c.fillStyle = "#ffffff";
    c.beginPath();
    c.arc(x * w, y * h, h * 0.013, 0, 7);
    c.fill();
    text(c, name, x * w, y * h + h * 0.06, h * 0.05, { align: "center", weight: 600 });
  }
  const [p, q] = [on(now), on(now + 0.02)];
  c.save();
  c.translate(p[0] * w, p[1] * h);
  c.rotate(Math.atan2((q[1] - p[1]) * h, (q[0] - p[0]) * w));
  c.scale(h * 0.05, h * 0.05);
  c.fillStyle = "#ffffff";
  c.beginPath();
  for (const [x, y] of [[1.1, 0], [0.8, 0.13], [0.3, 0.14], [-0.35, 1], [-0.55, 1], [-0.2, 0.14], [-0.75, 0.1], [-1, 0.4], [-1.12, 0.4], [-1, 0]] as const) c.lineTo(x, y);
  for (const [x, y] of [[-1.12, -0.4], [-1, -0.4], [-0.75, -0.1], [-0.2, -0.14], [-0.55, -1], [-0.35, -1], [0.3, -0.14], [0.8, -0.13]] as const) c.lineTo(x, y);
  c.fill();
  c.restore();
  c.fillStyle = "rgba(8,18,30,0.86)";
  c.fillRect(0, h * 0.82, w, h * 0.18);
  for (const [i, [name, value]] of ([["To go", "9 h 12 min"], ["Altitude", "11 280 m"], ["Speed", "897 km/h"], ["Local time", "02:41"]] as const).entries()) {
    text(c, name, w * (0.03 + i * 0.25), h * 0.87, h * 0.035, { weight: 400, colour: "#b7c4cf" });
    text(c, value, w * (0.03 + i * 0.25), h * 0.94, h * 0.05);
  }
};

const welcome: Print["draw"] = (c, w, h) => {
  const g = c.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, "#0c1c33");
  g.addColorStop(1, "#27496b");
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  text(c, "NORTHWAY", w / 2, h * 0.4, h * 0.13, { align: "center", weight: 700 });
  text(c, "Welcome on board", w / 2, h * 0.56, h * 0.06, { align: "center", weight: 400, colour: "#e8c98f" });
};

const menu: Print["draw"] = (c, w, h) => {
  const g = c.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, "#0d2340");
  g.addColorStop(1, "#1c5273");
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  text(c, "Welcome on board", w * 0.06, h * 0.18, h * 0.1);
  for (const [i, [label, colour]] of ([["Films", "#8f4a40"], ["Music", "#4b7a63"], ["Map", "#a9822f"], ["Games", "#5d547f"]] as const).entries()) {
    c.fillStyle = colour;
    c.beginPath();
    c.roundRect(w * (0.06 + i * 0.225), h * 0.36, w * 0.2, h * 0.36, h * 0.04);
    c.fill();
    text(c, label, w * (0.16 + i * 0.225), h * 0.64, h * 0.075, { align: "center" });
  }
  text(c, "Touch a picture to begin", w * 0.06, h * 0.88, h * 0.08, { weight: 400 });
};

/** Picture of a seat screen, 16 to 9. */
export function screenKey(show: Exclude<Show, "off">) {
  const size = { w: 0.6, h: 0.3375, lit: 0.62, pxPerM: 1700 };
  if (show === "map") return drawnKey("screen_map", { ...size, draw: map });
  if (show === "menu") return drawnKey("screen_menu", { ...size, draw: menu });
  if (show === "welcome") return drawnKey("screen_welcome", { ...size, draw: welcome });
  return drawnKey(`screen_${show}`, { ...size, pictures: [`films/${show}.jpg`], draw: film });
}
