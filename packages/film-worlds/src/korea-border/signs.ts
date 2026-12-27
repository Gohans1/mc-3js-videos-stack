import { createCanvasTexture } from "film-stage/canvas";
import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

type Pen = CanvasRenderingContext2D;
export type Draw = (c: Pen, w: number, h: number) => void;
type At = { x: number; y: number; z: number; ry?: number; rx?: number };

export const FONT_KR = '"Malgun Gothic", "Microsoft YaHei", "Noto Sans CJK KR", "Noto Sans CJK SC", Arial, sans-serif';
export const FONT_ZH = '"Microsoft YaHei", "SimHei", "Noto Sans CJK SC", "Malgun Gothic", Arial, sans-serif';
export const FONT_ZH_SERIF = '"SimSun", "STSong", "Noto Serif CJK SC", "Microsoft YaHei", serif';
export const FONT_KR_SERIF = '"Batang", "Malgun Gothic", "Noto Serif CJK KR", serif';
export const FONT_LATIN = '"Arial", "Helvetica Neue", "Malgun Gothic", sans-serif';
const FONT = FONT_KR;

export function panel(w: number, h: number, draw: Draw, at: At, opts: { lit?: number; pxPerM?: number; roughness?: number; clear?: boolean } = {}) {
  const map = createCanvasTexture(w, h, (c, pw, ph) => draw(c as unknown as Pen, pw, ph), { pxPerM: opts.pxPerM ?? 900, maxPx: 2048 });
  const material = opts.lit
    ? new THREE.MeshBasicMaterial({ map, transparent: opts.clear ?? false })
    : new THREE.MeshStandardMaterial({ map, roughness: opts.roughness ?? 0.5, transparent: opts.clear ?? false });
  material.userData.lit = opts.lit;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
  mesh.position.set(at.x, at.y, at.z);
  mesh.rotation.set(at.rx ?? 0, at.ry ?? 0, 0, "YXZ");
  mesh.receiveShadow = !opts.lit;
  mesh.userData.noBake = !opts.lit;
  mesh.name = "sign";
  return mesh;
}

let rewording: Readonly<Record<string, string>> = {};
export function reword(words: Readonly<Record<string, string>>) {
  rewording = words;
}

export interface TextOptions {
  colour?: string;
  weight?: number;
  align?: CanvasTextAlign;
  max?: number;
  font?: string;
  letterSpacing?: number;
  outline?: string;
  outlineWidth?: number;
}

export function text(c: Pen, line: string, x: number, y: number, size: number, opts: TextOptions = {}) {
  const words = rewording[line] ?? line;
  c.font = `${opts.weight ?? 600} ${size}px ${opts.font ?? FONT}`;
  c.fillStyle = opts.colour ?? "#ffffff";
  c.textAlign = opts.align ?? "left";
  c.textBaseline = "middle";
  if ("letterSpacing" in c) c.letterSpacing = `${opts.letterSpacing ?? 0}px`;
  if (opts.outline) {
    c.strokeStyle = opts.outline;
    c.lineWidth = opts.outlineWidth ?? size * 0.1;
    c.lineJoin = "round";
    if (opts.max) c.strokeText(words, x, y, opts.max);
    else c.strokeText(words, x, y);
  }
  if (opts.max) c.fillText(words, x, y, opts.max);
  else c.fillText(words, x, y);
  if ("letterSpacing" in c) c.letterSpacing = "0px";
}

export function verticalText(c: Pen, line: string, x: number, y: number, size: number, opts: TextOptions & { gap?: number } = {}) {
  const words = rewording[line] ?? line;
  const chars = [...words];
  const gap = opts.gap ?? 1.08;
  const top = y - ((chars.length - 1) * size * gap) / 2;
  for (const [i, ch] of chars.entries()) text(c, ch, x, top + i * size * gap, size, { ...opts, max: undefined });
}

export function frame(c: Pen, w: number, h: number, colour: string, inset = 0.03, lineWidth = 0.012) {
  c.strokeStyle = colour;
  c.lineWidth = Math.min(w, h) * lineWidth;
  c.strokeRect(w * inset, h * inset, w * (1 - inset * 2), h * (1 - inset * 2));
}

export function rivets(c: Pen, w: number, h: number, inset = 0.04, colour = "rgba(20,22,24,0.55)") {
  const r = Math.min(w, h) * 0.012;
  c.fillStyle = colour;
  for (const [x, y] of [[inset, inset], [1 - inset, inset], [inset, 1 - inset], [1 - inset, 1 - inset]] as const) {
    c.beginPath();
    c.arc(w * x, h * y, r, 0, 7);
    c.fill();
  }
}

// Sun fade, rain streaks, rust runs and scratches so a print never reads as a flat vector decal.
export function grime(c: Pen, w: number, h: number, seed = 1, strength = 0.18) {
  const r = mulberry32(seed);
  c.save();
  const edge = c.createLinearGradient(0, 0, 0, h);
  edge.addColorStop(0, `rgba(38,30,20,${strength * 0.85})`);
  edge.addColorStop(0.16, "rgba(38,30,20,0)");
  edge.addColorStop(0.84, "rgba(38,30,20,0)");
  edge.addColorStop(1, `rgba(38,30,20,${strength})`);
  c.fillStyle = edge;
  c.fillRect(0, 0, w, h);
  const side = c.createLinearGradient(0, 0, w, 0);
  side.addColorStop(0, `rgba(38,30,20,${strength * 0.55})`);
  side.addColorStop(0.08, "rgba(38,30,20,0)");
  side.addColorStop(0.92, "rgba(38,30,20,0)");
  side.addColorStop(1, `rgba(38,30,20,${strength * 0.55})`);
  c.fillStyle = side;
  c.fillRect(0, 0, w, h);
  for (let i = 0; i < 14; i++) {
    const x = r() * w;
    const len = h * (0.1 + r() * 0.5);
    const wd = Math.max(1, w * (0.004 + r() * 0.012));
    const g = c.createLinearGradient(0, 0, 0, len);
    g.addColorStop(0, `rgba(58,40,24,${strength * (0.35 + r() * 0.5)})`);
    g.addColorStop(1, "rgba(58,40,24,0)");
    c.fillStyle = g;
    c.fillRect(x, 0, wd, len);
  }
  for (let i = 0; i < 10; i++) {
    const x = r() * w;
    const y = h * (0.55 + r() * 0.45);
    const rad = Math.min(w, h) * (0.03 + r() * 0.1);
    const g = c.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, `rgba(72,48,26,${strength * (0.3 + r() * 0.4)})`);
    g.addColorStop(1, "rgba(72,48,26,0)");
    c.fillStyle = g;
    c.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  c.strokeStyle = `rgba(235,230,215,${strength * 0.45})`;
  c.lineWidth = Math.max(1, w * 0.0012);
  for (let i = 0; i < 6; i++) {
    const x = r() * w;
    const y = r() * h;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + (r() - 0.5) * w * 0.12, y + (r() - 0.5) * h * 0.2);
    c.stroke();
  }
  c.restore();
}

export const pictogram: Record<string, (c: Pen, x: number, y: number, s: number, colour: string) => void> = {
  run(c, x, y, s, colour) {
    const stroke = (points: readonly (readonly [number, number])[], width: number) => {
      c.lineWidth = s * width;
      c.beginPath();
      for (const [px, py] of points) c.lineTo(x + s * px, y + s * py);
      c.stroke();
    };
    c.fillStyle = c.strokeStyle = colour;
    c.lineCap = c.lineJoin = "round";
    c.beginPath();
    c.arc(x + s * 0.13, y - s * 0.38, s * 0.085, 0, 7);
    c.fill();
    stroke([[0.07, -0.2], [-0.03, 0.08]], 0.15);
    stroke([[-0.24, -0.02], [-0.13, -0.2], [0.07, -0.21], [0.17, -0.05], [0.3, -0.07]], 0.075);
    stroke([[-0.01, 0.08], [0.15, 0.2], [0.11, 0.44], [0.2, 0.44]], 0.085);
    stroke([[-0.03, 0.08], [-0.13, 0.27], [-0.37, 0.29]], 0.085);
  },
  arrow(c, x, y, s, colour) {
    c.strokeStyle = colour;
    c.lineWidth = s * 0.13;
    c.lineCap = c.lineJoin = "round";
    c.beginPath();
    c.moveTo(x, y + s * 0.38);
    c.lineTo(x, y - s * 0.32);
    c.moveTo(x - s * 0.28, y - s * 0.04);
    c.lineTo(x, y - s * 0.34);
    c.lineTo(x + s * 0.28, y - s * 0.04);
    c.stroke();
  },
  no(c, x, y, s, colour) {
    c.strokeStyle = colour;
    c.lineWidth = s * 0.09;
    c.beginPath();
    c.arc(x, y, s * 0.46, 0, 7);
    c.moveTo(x - s * 0.33, y - s * 0.33);
    c.lineTo(x + s * 0.33, y + s * 0.33);
    c.stroke();
  },
  camera(c, x, y, s, colour) {
    c.fillStyle = colour;
    c.beginPath();
    c.roundRect(x - s * 0.36, y - s * 0.2, s * 0.72, s * 0.44, s * 0.06);
    c.fill();
    c.beginPath();
    c.roundRect(x - s * 0.14, y - s * 0.3, s * 0.28, s * 0.12, s * 0.03);
    c.fill();
    c.beginPath();
    c.arc(x, y + s * 0.02, s * 0.14, 0, 7);
    c.fillStyle = "#ffffff";
    c.fill();
    c.beginPath();
    c.arc(x, y + s * 0.02, s * 0.08, 0, 7);
    c.fillStyle = colour;
    c.fill();
  },
  star(c, x, y, s, colour) {
    c.fillStyle = colour;
    c.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? s * 0.19 : s * 0.46;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      c.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
    c.closePath();
    c.fill();
  },
  skull(c, x, y, s, colour) {
    c.fillStyle = colour;
    c.beginPath();
    c.arc(x, y - s * 0.08, s * 0.34, 0, 7);
    c.fill();
    c.beginPath();
    c.roundRect(x - s * 0.2, y + s * 0.12, s * 0.4, s * 0.3, s * 0.05);
    c.fill();
    c.fillStyle = "#ffffff";
    c.beginPath();
    c.arc(x - s * 0.14, y - s * 0.08, s * 0.09, 0, 7);
    c.arc(x + s * 0.14, y - s * 0.08, s * 0.09, 0, 7);
    c.fill();
    c.beginPath();
    c.moveTo(x, y + s * 0.02);
    c.lineTo(x - s * 0.06, y + s * 0.12);
    c.lineTo(x + s * 0.06, y + s * 0.12);
    c.closePath();
    c.fill();
    c.fillStyle = colour;
    for (const dx of [-0.1, 0, 0.1]) c.fillRect(x + s * dx - s * 0.012, y + s * 0.24, s * 0.024, s * 0.18);
  },
  warning(c, x, y, s, colour) {
    c.fillStyle = colour;
    c.beginPath();
    c.moveTo(x, y - s * 0.42);
    c.lineTo(x + s * 0.46, y + s * 0.38);
    c.lineTo(x - s * 0.46, y + s * 0.38);
    c.closePath();
    c.fill();
    c.fillStyle = "#ffffff";
    c.fillRect(x - s * 0.045, y - s * 0.16, s * 0.09, s * 0.3);
    c.beginPath();
    c.arc(x, y + s * 0.24, s * 0.055, 0, 7);
    c.fill();
  },
  mine(c, x, y, s, colour) {
    c.fillStyle = c.strokeStyle = colour;
    c.beginPath();
    c.arc(x, y, s * 0.2, 0, 7);
    c.fill();
    c.lineWidth = s * 0.055;
    c.lineCap = "round";
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.2;
      c.beginPath();
      c.moveTo(x + Math.cos(a) * s * 0.2, y + Math.sin(a) * s * 0.2);
      c.lineTo(x + Math.cos(a) * s * 0.42, y + Math.sin(a) * s * 0.42);
      c.stroke();
    }
  },
  person(c, x, y, s, colour) {
    c.fillStyle = colour;
    c.beginPath();
    c.arc(x, y - s * 0.34, s * 0.11, 0, 7);
    c.fill();
    c.beginPath();
    c.roundRect(x - s * 0.14, y - s * 0.2, s * 0.28, s * 0.38, s * 0.06);
    c.fill();
    c.fillRect(x - s * 0.11, y + s * 0.14, s * 0.09, s * 0.28);
    c.fillRect(x + s * 0.02, y + s * 0.14, s * 0.09, s * 0.28);
  },
  noEntry(c, x, y, s) {
    c.fillStyle = "#c81e1e";
    c.beginPath();
    c.arc(x, y, s * 0.46, 0, 7);
    c.fill();
    c.fillStyle = "#ffffff";
    c.fillRect(x - s * 0.3, y - s * 0.075, s * 0.6, s * 0.15);
  },
};
