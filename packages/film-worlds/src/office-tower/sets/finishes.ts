import { metreBox } from "film-stage/assets";
import { createCanvas } from "film-stage/canvas";
import { box } from "film-stage/set-kit";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import { loadRealSurface, type SurfaceOptions } from "../load";

export function repaint(source: THREE.MeshStandardMaterial, color: string, contrast = 1, name?: string, size?: number) {
  const material = source.clone();
  const map = source.map!;
  const image = map.image as HTMLImageElement;
  const [width, height] = size ? [size, size] : [image.width, image.height];
  const canvas = createCanvas(width, height) as unknown as HTMLCanvasElement;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, width, height);
  const pixels = ctx.getImageData(0, 0, width, height);
  const d = pixels.data;
  const lum = (i: number) => 0.3 * d[i]! + 0.59 * d[i + 1]! + 0.11 * d[i + 2]!;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += lum(i);
  const mean = sum / (d.length / 4);
  const hex = new THREE.Color(color).getHex(THREE.SRGBColorSpace);
  const paint = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
  for (let i = 0; i < d.length; i += 4) {
    const k = 1 + (lum(i) / mean - 1) * contrast;
    for (let c = 0; c < 3; c++) d[i + c] = paint[c]! * k;
  }
  ctx.putImageData(pixels, 0, 0);
  const painted = new THREE.CanvasTexture(canvas);
  painted.colorSpace = THREE.SRGBColorSpace;
  painted.wrapS = painted.wrapT = THREE.RepeatWrapping;
  painted.repeat.copy(map.repeat);
  painted.anisotropy = map.anisotropy;
  material.map = painted;
  material.color.set("#ffffff");
  material.onBeforeCompile = source.onBeforeCompile;
  material.customProgramCacheKey = source.customProgramCacheKey;
  if (name) material.name = name;
  return material;
}

const cache = new Map<string, Promise<THREE.MeshStandardMaterial>>();
const scan = (folder: string, opts: SurfaceOptions) => {
  const key = folder + JSON.stringify(opts);
  if (!cache.has(key)) cache.set(key, loadRealSurface(folder, opts));
  return cache.get(key)!;
};

const finishes = new Map<string, Promise<THREE.MeshStandardMaterial>>();
const finish = (folder: string, opts: SurfaceOptions, color: string, contrast: number, name: string, size?: number) => {
  const key = [folder, JSON.stringify(opts), color, contrast, name].join("|");
  if (!finishes.has(key)) finishes.set(key, scan(folder, opts).then((source) => repaint(source, color, contrast, name, size)));
  return finishes.get(key)!;
};

export const limewash = (color: string, contrast = 1.7) =>
  finish("textures/Plaster001/", { repeat: [1 / 2.6, 1 / 2.6], normalScale: 0.15 }, color, contrast, "Limewash plaster", 1024);

export const linenPaper = (color: string) =>
  finish("textures/Wallpaper002A/", { repeat: [1 / 1.1, 1 / 1.1], normalScale: 1.3 }, color, 2.6, "Linen wallpaper");

export const oak = (color = "#b1987b", contrast = 1.7) =>
  finish("textures/oak_veneer_05/", { breakTiling: false, normalScale: 0.8 }, color, contrast, "Oak veneer");

export const paintedOak = (color = "#566779") =>
  finish("textures/oak_veneer_05/", { breakTiling: false, normalScale: 0.8 }, color, 0.94, "Painted oak door");

export const walnut = (color = "#6d4f3d", contrast = 1.2) =>
  finish("textures/walnut_veneer_02/", { breakTiling: false }, color, contrast, "Walnut veneer");

export const carpetTiles = (color = "#6b6c6b") =>
  finish("textures/carpet-tiles-b/", { breakTiling: false, normalScale: 0.9 }, color, 0.78, "Carpet tiles");

export const drapery = (color: string) =>
  finish("textures/fabric-generic-jute-plain-weave/", { repeat: [1 / 0.18, 1 / 0.18], normalScale: 0.6 }, color, 0.7, "Drapery linen", 1024);

export const stone = (color: string) =>
  finish("textures/concrete_wall_003/", { repeat: [1 / 1.2, 1 / 1.2], normalScale: 0.22 }, color, 0.2, "Precast stone");

const CEILING_TILE = 0.6;

export async function acousticCeiling() {
  const tiles = (await scan("textures/OfficeCeiling001/", { breakTiling: false })).clone();
  Object.assign(tiles, { name: "Acoustic ceiling tiles", emissiveMap: null, metalnessMap: null, metalness: 0 });
  tiles.emissive.set("#f6f3ee");
  tiles.emissiveIntensity = 0.2;
  for (const key of ["map", "normalMap", "roughnessMap", "aoMap"] as const) {
    const t = tiles[key];
    if (!t) continue;
    tiles[key] = t.clone();
    tiles[key]!.repeat.setScalar(1 / (6 * CEILING_TILE));
  }
  const trim = new THREE.MeshStandardMaterial({ name: "Ceiling edge trim", color: "#dcdcd8", roughness: 0.6, emissive: "#f6f3ee", emissiveIntensity: 0.15 });
  return (x0: number, x1: number, z0: number, z1: number, y: number, node: readonly [number, number], parent: THREE.Object3D) => {
    const geo = new THREE.PlaneGeometry(x1 - x0, z1 - z0).rotateX(Math.PI / 2).translate((x0 + x1) / 2, 0, (z0 + z1) / 2);
    const p = geo.getAttribute("position");
    const uv = geo.getAttribute("uv");
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) - node[0], p.getZ(i) - node[1]);
    const mesh = new THREE.Mesh(geo, tiles);
    mesh.name = "Suspended ceiling";
    mesh.position.y = y;
    mesh.receiveShadow = true;
    parent.add(mesh);
    const [w, d] = [x1 - x0, z1 - z0];
    const bars: [number, number, number, number][] = [];
    const first = (from: number, at: number) => at + Math.ceil((from + 0.05 - at) / CEILING_TILE) * CEILING_TILE;
    for (let x = first(x0, node[0]); x < x1 - 0.05; x += CEILING_TILE) bars.push([0.024, d, x, (z0 + z1) / 2]);
    for (let z = first(z0, node[1]); z < z1 - 0.05; z += CEILING_TILE) bars.push([w, 0.024, (x0 + x1) / 2, z]);
    const grid = new THREE.Mesh(mergeGeometries(bars.map(([bw, bd, x, z]) => new THREE.BoxGeometry(bw, 0.007, bd).translate(x, y - 0.0035, z))), trim);
    grid.name = "Ceiling grid";
    grid.receiveShadow = true;
    parent.add(grid);
    for (const [bw, bd, x, z] of [[w, 0.024, x0, z0], [w, 0.024, x0, z1 - 0.024], [0.024, d, x0, z0], [0.024, d, x1 - 0.024, z0]] as const)
      box(bw, 0.05, bd, trim, [x, y - 0.05, z], parent).castShadow = false;
    return mesh;
  };
}

export function uprightGrain<T extends THREE.Mesh>(mesh: T) {
  const uv = mesh.geometry.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i), uv.getX(i));
  return mesh;
}

export function grainAlongZ<T extends THREE.Mesh>(mesh: T) {
  const uv = mesh.geometry.getAttribute("uv");
  const normal = mesh.geometry.getAttribute("normal");
  for (let i = 0; i < uv.count; i++) if (Math.abs(normal.getY(i)) > 0.5) uv.setXY(i, uv.getY(i), uv.getX(i));
  return mesh;
}

export function wallUv<T extends THREE.Mesh>(mesh: T) {
  const p = mesh.geometry.getAttribute("position");
  const normal = mesh.geometry.getAttribute("normal");
  const uv = mesh.geometry.getAttribute("uv");
  const { x, y, z } = mesh.position;
  for (let i = 0; i < uv.count; i++) {
    const [px, py, pz] = [p.getX(i) + x, p.getY(i) + y, p.getZ(i) + z];
    if (Math.abs(normal.getX(i)) > 0.5) uv.setXY(i, pz, py);
    else if (Math.abs(normal.getY(i)) > 0.5) uv.setXY(i, px, pz);
    else uv.setXY(i, px, py);
  }
  return mesh;
}

const BATTEN_BACK = 0.026;
export const battenFront = (depth = 0.022) => BATTEN_BACK + depth;

export function battens(width: number, height: number, material: THREE.Material, opts: { board?: number; gap?: number; depth?: number; plinth?: number } = {}) {
  const { board = 0.1, gap = 0.012, depth = 0.022, plinth = 0 } = opts;
  const n = Math.max(1, Math.round((width + gap) / (board + gap)));
  const w = (width - gap * (n - 1)) / n;
  const group = new THREE.Group();
  group.name = "Timber panelling";
  const random = (i: number) => (((Math.sin(i * 12.9898 + width) * 43758.5453) % 1) + 1) % 1;
  const boards = Array.from({ length: n }, (_, i) => {
    const thick = i === 0 || i === n - 1 ? battenFront(depth) : depth;
    const geo = metreBox(w, height, thick).translate(w / 2 + i * (w + gap), height / 2, battenFront(depth) - thick / 2);
    const uv = geo.getAttribute("uv");
    const colour = new Float32Array(uv.count * 3).fill(0.86 + 0.2 * random(i + 31));
    for (let v = 0; v < uv.count; v++) uv.setXY(v, uv.getY(v) + random(i) * 3, uv.getX(v) + random(i + 7) * 3);
    geo.setAttribute("color", new THREE.BufferAttribute(colour, 3));
    return geo;
  });
  const timber = material.clone();
  timber.vertexColors = true;
  const panel = new THREE.Mesh(mergeGeometries(boards), timber);
  panel.castShadow = panel.receiveShadow = true;
  const back = new THREE.Mesh(
    new THREE.PlaneGeometry(width, height).translate(width / 2, height / 2, BATTEN_BACK),
    new THREE.MeshStandardMaterial({ name: "Panelling backing", color: "#17120e", roughness: 0.95 }),
  );
  back.receiveShadow = true;
  group.add(panel, back);
  if (plinth) {
    const foot = new THREE.Mesh(new THREE.BoxGeometry(width, plinth, 0.012).translate(width / 2, plinth / 2, battenFront(depth)), back.material);
    foot.receiveShadow = true;
    group.add(foot);
  }
  return group;
}
