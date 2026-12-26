import { createCanvasTexture } from "film-stage/canvas";
import * as THREE from "three";

type Pen = CanvasRenderingContext2D;
export type Draw = (c: Pen, w: number, h: number) => void;
type At = { x: number; y: number; z: number; ry?: number; rx?: number };

const FONT = '"Helvetica Neue", Arial, sans-serif';

export function panel(w: number, h: number, draw: Draw, at: At, opts: { lit?: number; pxPerM?: number; roughness?: number; clear?: boolean } = {}) {
  const map = createCanvasTexture(w, h, (c, pw, ph) => draw(c as unknown as Pen, pw, ph), { pxPerM: opts.pxPerM ?? 700, maxPx: 2048 });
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

export function screen(w: number, h: number, draw: (c: Pen, w: number, h: number, t: number) => void, at: At, opts: { lit?: number; pxPerM?: number; key?: (t: number) => number } = {}) {
  const mesh = panel(w, h, (c, pw, ph) => draw(c, pw, ph, 0), at, { lit: opts.lit ?? 1.1, pxPerM: opts.pxPerM ?? 1600 });
  const map = (mesh.material as THREE.MeshBasicMaterial).map as THREE.CanvasTexture;
  const canvas = map.image as HTMLCanvasElement;
  let shown = opts.key ? opts.key(0) : 0;
  const update = (t: number) => {
    const now = opts.key ? opts.key(t) : 0;
    if (now === shown) return;
    shown = now;
    draw(canvas.getContext("2d")!, canvas.width, canvas.height, t);
    map.needsUpdate = true;
  };
  return { mesh, update };
}

let rewording: Readonly<Record<string, string>> = {};
export function reword(words: Readonly<Record<string, string>>) {
  rewording = words;
}

export function text(c: Pen, line: string, x: number, y: number, size: number, opts: { colour?: string; weight?: number; align?: CanvasTextAlign; max?: number; font?: string } = {}) {
  const words = rewording[line] ?? line;
  c.font = `${opts.weight ?? 600} ${size}px ${opts.font ?? FONT}`;
  c.fillStyle = opts.colour ?? "#ffffff";
  c.textAlign = opts.align ?? "left";
  c.textBaseline = "middle";
  if (opts.max) c.fillText(words, x, y, opts.max);
  else c.fillText(words, x, y);
}

export const pictogram: Record<string, (c: Pen, x: number, y: number, s: number, colour: string) => void> = {
  bottle(c, x, y, s, colour) {
    c.fillStyle = colour;
    c.beginPath();
    c.roundRect(x - s * 0.15, y - s * 0.16, s * 0.3, s * 0.6, s * 0.05);
    c.roundRect(x - s * 0.07, y - s * 0.36, s * 0.14, s * 0.22, s * 0.02);
    c.roundRect(x - s * 0.09, y - s * 0.46, s * 0.18, s * 0.08, s * 0.02);
    c.fill();
  },
  bag(c, x, y, s, colour) {
    c.fillStyle = colour;
    c.beginPath();
    c.roundRect(x - s * 0.36, y - s * 0.16, s * 0.72, s * 0.5, s * 0.07);
    c.fill();
    c.strokeStyle = colour;
    c.lineWidth = s * 0.07;
    c.strokeRect(x - s * 0.13, y - s * 0.33, s * 0.26, s * 0.18);
  },
  plane(c, x, y, s, colour) {
    c.save();
    c.translate(x, y);
    c.rotate(Math.PI / 4);
    c.fillStyle = colour;
    c.beginPath();
    c.moveTo(0, -s * 0.48);
    c.quadraticCurveTo(s * 0.07, -s * 0.4, s * 0.07, -s * 0.2);
    c.lineTo(s * 0.46, s * 0.1);
    c.lineTo(s * 0.46, s * 0.19);
    c.lineTo(s * 0.07, s * 0.07);
    c.lineTo(s * 0.05, s * 0.32);
    c.lineTo(s * 0.17, s * 0.42);
    c.lineTo(s * 0.17, s * 0.48);
    c.lineTo(0, s * 0.42);
    c.lineTo(-s * 0.17, s * 0.48);
    c.lineTo(-s * 0.17, s * 0.42);
    c.lineTo(-s * 0.05, s * 0.32);
    c.lineTo(-s * 0.07, s * 0.07);
    c.lineTo(-s * 0.46, s * 0.19);
    c.lineTo(-s * 0.46, s * 0.1);
    c.lineTo(-s * 0.07, -s * 0.2);
    c.quadraticCurveTo(-s * 0.07, -s * 0.4, 0, -s * 0.48);
    c.fill();
    c.restore();
  },
  person(c, x, y, s, colour) {
    c.fillStyle = colour;
    c.beginPath();
    c.arc(x, y - s * 0.36, s * 0.1, 0, 7);
    c.roundRect(x - s * 0.16, y - s * 0.23, s * 0.32, s * 0.36, s * 0.08);
    c.roundRect(x - s * 0.12, y, s * 0.1, s * 0.46, s * 0.04);
    c.roundRect(x + s * 0.02, y, s * 0.1, s * 0.46, s * 0.04);
    c.fill();
  },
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
  wheelchair(c, x, y, s, colour) {
    c.fillStyle = c.strokeStyle = colour;
    c.lineWidth = s * 0.075;
    c.lineCap = c.lineJoin = "round";
    c.beginPath();
    c.arc(x - s * 0.09, y - s * 0.38, s * 0.075, 0, 7);
    c.fill();
    c.beginPath();
    c.moveTo(x - s * 0.08, y - s * 0.24);
    c.lineTo(x - s * 0.05, y + s * 0.09);
    c.lineTo(x + s * 0.19, y + s * 0.09);
    c.lineTo(x + s * 0.3, y + s * 0.36);
    c.lineTo(x + s * 0.39, y + s * 0.33);
    c.moveTo(x - s * 0.06, y - s * 0.09);
    c.lineTo(x + s * 0.16, y - s * 0.09);
    c.stroke();
    c.beginPath();
    c.arc(x - s * 0.06, y + s * 0.17, s * 0.27, -Math.PI * 0.72, Math.PI * 0.16, true);
    c.stroke();
  },
  arrow(c, x, y, s, colour) {
    c.strokeStyle = colour;
    c.lineWidth = s * 0.13;
    c.beginPath();
    c.moveTo(x, y + s * 0.38);
    c.lineTo(x, y - s * 0.32);
    c.moveTo(x - s * 0.28, y - s * 0.04);
    c.lineTo(x, y - s * 0.34);
    c.lineTo(x + s * 0.28, y - s * 0.04);
    c.stroke();
  },
  no(c, x, y, s) {
    c.strokeStyle = "#c81e1e";
    c.lineWidth = s * 0.09;
    c.beginPath();
    c.arc(x, y, s * 0.46, 0, 7);
    c.moveTo(x - s * 0.33, y - s * 0.33);
    c.lineTo(x + s * 0.33, y + s * 0.33);
    c.stroke();
  },
};
