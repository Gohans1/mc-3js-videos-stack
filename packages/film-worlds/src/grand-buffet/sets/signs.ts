import { createCanvas } from "film-stage/canvas";
import * as THREE from "three";

import { say } from "../words";

export interface BoardText {
  title?: string;
  lines?: string[];
  big?: string;
  accent?: string;
  bg?: string;
}
export function liveBoard(w: number, h: number, opts: { glow?: number; px?: number; frame?: THREE.Material } = {}) {
  const px = opts.px ?? 900;
  const canvas = createCanvas(Math.round(w * px), Math.round(h * px)) as unknown as HTMLCanvasElement;
  const ctx = canvas.getContext("2d")!;
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const glow = opts.glow ?? 0.75;
  const material = new THREE.MeshStandardMaterial({ map, roughness: 0.85, emissive: new THREE.Color("#ffffff"), emissiveMap: map, emissiveIntensity: glow });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
  let shown = "";
  const show = (text: BoardText) => {
    const key = JSON.stringify(text);
    if (key === shown) return;
    shown = key;
    const [W, H] = [canvas.width, canvas.height];
    ctx.fillStyle = text.bg ?? "#15171a";
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = "#b98d52";
    ctx.lineWidth = H * 0.008;
    ctx.strokeRect(H * 0.03, H * 0.03, W - H * 0.06, H - H * 0.06);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const lines = text.lines ?? [];
    const rows = (text.title ? 1 : 0) + (text.big ? 2.2 : 0) + lines.length * 0.72;
    const unit = (H * 0.84) / rows;
    let y = H * 0.08;
    const write = (s: string, size: number, font: string, color: string) => {
      ctx.fillStyle = color;
      ctx.font = `${font.replace("SIZE", `${Math.round(size)}px`)}`;
      ctx.fillText(say(s), W / 2, y, W * 0.9);
    };
    if (text.title) {
      y += unit / 2;
      write(text.title, Math.min(unit * 0.62, H * 0.16), '600 SIZE Georgia, "Times New Roman", serif', "#f3e7d2");
      y += unit / 2;
    }
    if (text.big) {
      y += unit * 1.1;
      write(text.big, Math.min(unit * 1.95, H * 0.62), '700 SIZE Georgia, "Times New Roman", serif', text.accent ?? "#e9b45f");
      y += unit * 1.1;
    }
    for (const line of lines) {
      y += unit * 0.36;
      write(line, Math.min(unit * 0.46, H * 0.1), "500 SIZE Arial, sans-serif", "#e4dccd");
      y += unit * 0.36;
    }
    map.needsUpdate = true;
  };
  return { mesh, show };
}
export type LiveBoard = ReturnType<typeof liveBoard>;
