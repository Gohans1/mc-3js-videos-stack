import { createCanvas, createCanvasTexture } from "film-stage/canvas";
import { box } from "film-stage/set-kit";
import * as THREE from "three";

export type V3 = [number, number, number];

export const tag = <T extends THREE.Object3D>(object: T, part: string, areas?: readonly string[]) => {
  object.userData.part = part;
  if (areas) object.userData.areas = areas;
  return object;
};

export type Say = (text: string) => string;
export const asWritten: Say = (text) => text;

export const plain = (color: string, roughness = 0.6, metalness = 0, name?: string) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness, ...(name ? { name } : {}) });

export function textPlane(
  text: string,
  width: number,
  height: number,
  opts: { color?: string; font?: string; align?: CanvasTextAlign } = {},
) {
  const map = createCanvasTexture(
    width,
    height,
    (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = opts.color ?? "#f2f4f5";
      ctx.font = `${opts.font ?? "700"} ${Math.round(h * 0.78)}px "Arial Rounded MT Bold", Arial, sans-serif`;
      ctx.textAlign = opts.align ?? "center";
      ctx.textBaseline = "middle";
      ctx.fillText(text, opts.align === "left" ? 4 : w / 2, h * 0.54, w - 8);
    },
    { pxPerM: 2400, maxPx: 2048 },
  );
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(width, height),
    new THREE.MeshStandardMaterial({
      map,
      transparent: true,
      depthWrite: false,
      roughness: 0.7,
      side: THREE.DoubleSide,
    }),
  );
  mesh.name = text;
  return mesh;
}

export interface LiveScreen {
  texture: THREE.CanvasTexture;
  show: (key: string, paint: (ctx: CanvasRenderingContext2D) => void) => void;
}

export function liveScreen(width: number, height: number): LiveScreen {
  const canvas = createCanvas(width, height) as unknown as HTMLCanvasElement;
  const ctx = canvas.getContext("2d")!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  let shown = "";
  return {
    texture,
    show(key, paint) {
      if (key === shown) return;
      shown = key;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      paint(ctx);
      texture.needsUpdate = true;
    },
  };
}

export const ramp = (t: number, a: number, b: number) => THREE.MathUtils.smoothstep(t, a, b);

export function frameRect(
  w: number,
  h: number,
  bar: number,
  depth: number,
  material: THREE.Material,
) {
  const g = new THREE.Group();
  box(w, bar, depth, material, [-w / 2, 0, -depth / 2], g);
  box(w, bar, depth, material, [-w / 2, h - bar, -depth / 2], g);
  box(bar, h - 2 * bar, depth, material, [-w / 2, bar, -depth / 2], g);
  box(bar, h - 2 * bar, depth, material, [w / 2 - bar, bar, -depth / 2], g);
  return g;
}
