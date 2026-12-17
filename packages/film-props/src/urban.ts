import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { metreBox } from "film-stage/assets";
import { createCanvasTexture, type CanvasDraw } from "film-stage/canvas";
import { addMaterialHook } from "film-stage/material-hooks";
import { box } from "film-stage/set-kit";
import { GLSL_CHUNKS } from "film-stage/shaders";
import { clearGlass } from "film-stage/surfaces";

import { createPleatedTableclothMeshes } from "./cloth";
import { pbrConcrete, pbrFabric, pbrMetal, pbrPaintedMetal, pbrPlaster, pbrPlastic, pbrWood, getBundledTexture, whenBundledTextureReady, type BundledTextureName } from "./materials";
import {
  type AssetRecommendation,
  cachedCanvasTexture,
  createRng,
  disposeObject3D,
  markOwnedTexture,
  shadowed,
} from "./shared";

export type BalconyKind = "bars" | "solid" | "glazed" | "french";
export type RoofKind = "parapet" | "rail" | "hip" | "palace" | "steps";
export type ShopKind = "awning" | "shutter" | "glass" | "arch" | "gate" | "plain" | "bricked";

export interface WindowStyle {
  w?: number;
  h?: number;
  sill?: number;
  leaves?: 1 | 2 | 3 | 4;
  fanlight?: boolean;
  trim?: "none" | "sill" | "hood" | "frame" | "arch";
  bars?: number;
}

export interface ModularBuildingOptions {
  name?: string;
  width?: number;
  depth?: number;
  floors?: number;
  floorHeight?: number;
  groundHeight?: number;
  bays?: number;
  wallColor?: THREE.ColorRepresentation;
  trimColor?: THREE.ColorRepresentation;
  frameColor?: THREE.ColorRepresentation;
  roofKind?: RoofKind;
  roofTint?: THREE.ColorRepresentation;
  railColor?: THREE.ColorRepresentation;
  shops?: readonly ShopKind[];
  window?: WindowStyle;
  balcony?: BalconyKind | ((bay: number, storey: number) => BalconyKind | undefined);
  piers?: boolean;
  bands?: boolean;
  stairs?: number;
  flankWindows?: readonly [number, number];
  tankColor?: string;
  signs?: readonly (readonly [number, string, string, string])[];
  banner?: readonly [number, string];
  laundryChance?: number;
  distant?: boolean;
  seed?: number;
}

export interface ModularBuildingHandle {
  group: THREE.Group;
  dispose: () => void;
}

class MeshBatch {
  private readonly buckets = new Map<string, THREE.BufferGeometry[]>();

  add(key: string, geo: THREE.BufferGeometry, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): void {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (!g.getAttribute("normal")) g.computeVertexNormals();
    if (!g.getAttribute("uv")) {
      const count = g.getAttribute("position").count;
      g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    if (rx || ry || rz) {
      g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
    }
    if (x || y || z) g.translate(x, y, z);
    let list = this.buckets.get(key);
    if (!list) {
      list = [];
      this.buckets.set(key, list);
    }
    list.push(g);
  }

  take(key: string, geo: THREE.BufferGeometry, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): void {
    this.add(key, geo, x, y, z, rx, ry, rz);
    geo.dispose();
  }

  box(key: string, w: number, h: number, d: number, x: number, y: number, z: number, ry = 0): void {
    if (w <= 1e-4 || h <= 1e-4 || d <= 1e-4) return;
    this.take(key, metreBox(w, h, d), x, y + h * 0.5, z, 0, ry, 0);
  }

  wall(key: string, x0: number, x1: number, y0: number, y1: number, z: number): void {
    const w = x1 - x0;
    const h = y1 - y0;
    if (w <= 1e-4 || h <= 1e-4) return;
    const g = new THREE.PlaneGeometry(w, h);
    const uv = g.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w, uv.getY(i) * h);
    this.take(key, g, (x0 + x1) * 0.5, (y0 + y1) * 0.5, z);
  }

  flank(key: string, x: number, side: number, z0: number, z1: number, y0: number, y1: number): void {
    const d = z1 - z0;
    const h = y1 - y0;
    if (d <= 1e-4 || h <= 1e-4) return;
    const g = new THREE.PlaneGeometry(d, h).rotateY((side * Math.PI) / 2);
    const uv = g.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * d, uv.getY(i) * h);
    this.take(key, g, x, (y0 + y1) * 0.5, (z0 + z1) * 0.5);
  }

  rod(key: string, radius: number, a: THREE.Vector3, b: THREE.Vector3, sides = 8): void {
    const dir = b.clone().sub(a);
    const len = dir.length();
    if (len < 1e-4) return;
    const g = new THREE.CylinderGeometry(radius, radius, len, sides);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.divideScalar(len)));
    const mid = a.clone().add(b).multiplyScalar(0.5);
    this.take(key, g, mid.x, mid.y, mid.z);
  }

  absorb(other: MeshBatch, dx: number, dy: number, dz: number, ry: number): void {
    const m = new THREE.Matrix4().makeRotationY(ry).setPosition(dx, dy, dz);
    for (const [key, geos] of other.buckets) {
      let list = this.buckets.get(key);
      if (!list) {
        list = [];
        this.buckets.set(key, list);
      }
      for (const g of geos) {
        const copy = g.clone();
        copy.applyMatrix4(m);
        list.push(copy);
      }
    }
  }

  dispose(): void {
    for (const geos of this.buckets.values()) {
      for (const g of geos) g.dispose();
    }
    this.buckets.clear();
  }

  meshes(
    materials: Readonly<Record<string, THREE.Material | (() => THREE.Material)>>,
    prefix: string,
  ): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    for (const [key, geos] of this.buckets) {
      if (geos.length === 0) continue;
      const entry = materials[key];
      if (!entry) {
        for (const g of geos) g.dispose();
        continue;
      }
      const mat = typeof entry === "function" ? entry() : entry;
      const merged = mergeGeometries(geos);
      for (const g of geos) g.dispose();
      const mesh = new THREE.Mesh(merged, mat);
      mesh.name = `${prefix}-${key}`;
      mesh.castShadow = mesh.receiveShadow = true;
      out.push(mesh);
    }
    this.buckets.clear();
    return out;
  }
}

class PaneCollector {
  private readonly geos: THREE.BufferGeometry[] = [];

  add(x: number, y: number, z: number, w: number, h: number, seed: number, ry = 0, curtains = 1): void {
    if (w <= 0.02 || h <= 0.02) return;
    const raw = new THREE.PlaneGeometry(w, h);
    const g = raw.toNonIndexed();
    raw.dispose();
    if (ry) g.rotateY(ry);
    g.translate(x, y, z);
    const count = g.getAttribute("position").count;
    const cArr = new Float32Array(count * 3);
    const shade = 0.72 + 0.25 * Math.abs(Math.sin(seed * 12.9898) % 1) * (1 - curtains * 0.2);
    for (let i = 0; i < count; i++) {
      cArr[i * 3] = shade;
      cArr[i * 3 + 1] = shade;
      cArr[i * 3 + 2] = shade;
    }
    g.setAttribute("color", new THREE.BufferAttribute(cArr, 3));
    this.geos.push(g);
  }

  absorb(other: PaneCollector, dx: number, dy: number, dz: number, ry: number): void {
    const m = new THREE.Matrix4().makeRotationY(ry).setPosition(dx, dy, dz);
    for (const g of other.geos) {
      const copy = g.clone();
      copy.applyMatrix4(m);
      this.geos.push(copy);
    }
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
    this.geos.length = 0;
  }

  mesh(material: THREE.Material | (() => THREE.Material), name: string): THREE.Mesh | null {
    if (this.geos.length === 0) return null;
    const mat = typeof material === "function" ? material() : material;
    const merged = mergeGeometries(this.geos);
    for (const g of this.geos) g.dispose();
    this.geos.length = 0;
    const m = new THREE.Mesh(merged, mat);
    m.name = name;
    m.castShadow = false;
    m.receiveShadow = true;
    return m;
  }
}

export interface StreetSignOptions {
  text?: string;
  backColor?: string;
  inkColor?: string;
  width?: number;
  height?: number;
  thickness?: number;
  vertical?: boolean;
  emissiveIntensity?: number;
  seed?: number;
}

export interface StreetSignHandle {
  mesh: THREE.Mesh;
  dispose: () => void;
}

function drawSignCanvas(
  text: string,
  back: string,
  ink: string,
  upright: boolean,
  seed: number,
): CanvasDraw {
  return (g, cw, ch) => {
    g.fillStyle = back;
    g.fillRect(0, 0, cw, ch);
    const r = createRng(seed * 77 + text.length);
    g.fillStyle = ink;
    g.textAlign = "center";
    g.textBaseline = "middle";
    const glyphs = Array.from(
      new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text),
      (s) => s.segment,
    );
    const n = Math.max(1, glyphs.length);
    const size = upright
      ? Math.min(cw * 0.72, (ch / (n + 0.6)) * 0.92)
      : Math.min(ch * 0.65, (cw / (n + 0.8)) * 0.95);
    g.font = `bold ${Math.max(10, Math.round(size))}px serif`;
    glyphs.forEach((chGlyph, i) => {
      if (upright) g.fillText(chGlyph, cw / 2, (ch * (i + 0.8)) / (n + 0.6));
      else g.fillText(chGlyph, (cw * (i + 0.9)) / (n + 0.8), ch / 2);
    });
    for (let i = 0; i < 180; i++) {
      g.globalAlpha = 0.05 + 0.1 * r();
      g.fillStyle = r() < 0.5 ? "#2a241c" : "#d0c8b8";
      const s = r() * 0.06 * ch;
      g.fillRect(r() * cw, r() * ch, s * (upright ? 0.3 : 3 * r()), s);
    }
    g.globalAlpha = 1;
  };
}

export function createStreetSign(opts: StreetSignOptions = {}): StreetSignHandle {
  const text = opts.text ?? "BOOKSHOP";
  const back = opts.backColor ?? "#8f1d1a";
  const ink = opts.inkColor ?? "#d8c694";
  const w = Math.max(0.2, opts.width ?? 2.4);
  const h = Math.max(0.2, opts.height ?? 0.72);
  const thick = Math.max(0.02, opts.thickness ?? 0.1);
  const vertical = opts.vertical ?? false;
  const seed = opts.seed ?? 1;

  const tex = cachedCanvasTexture(`urban:sign:${w}:${h}:${text}:${back}:${ink}:${vertical}:${seed}`, () =>
    createCanvasTexture(w, h, drawSignCanvas(text, back, ink, vertical, seed), {
      pxPerM: 220,
      maxPx: 512,
    }),
  );
  const emissive = opts.emissiveIntensity ?? 0;
  const mat = new THREE.MeshStandardMaterial({
    name: `StreetSign-${text}`,
    map: tex,
    roughness: 0.72,
    ...(emissive > 0 ? { emissive: "#ffffff", emissiveMap: tex, emissiveIntensity: emissive } : {}),
  });
  const geo = new THREE.BoxGeometry(w, h, thick);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = `StreetSign-${text}`;
  mesh.position.y = h * 0.5;
  mesh.castShadow = mesh.receiveShadow = true;

  return {
    mesh,
    dispose: () => {
      geo.dispose();
      mat.dispose();
    },
  };
}

export interface RoofKitOptions {
  width?: number;
  depth?: number;
  kind?: RoofKind;
  roofTint?: THREE.ColorRepresentation;
  trimColor?: THREE.ColorRepresentation;
  wallColor?: THREE.ColorRepresentation;
  railColor?: THREE.ColorRepresentation;
  tankColor?: THREE.ColorRepresentation;
  hvacCount?: number;
  seed?: number;
}

export interface RoofKitHandle {
  group: THREE.Group;
  dispose: () => void;
}

function populateRoofBatch(
  b: MeshBatch,
  r: () => number,
  w: number,
  d: number,
  top: number,
  kind: RoofKind,
  hasTank: boolean,
  hvacCount: number,
): void {
  const deck = new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2);
  const uv = deck.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w, uv.getY(i) * d);
  b.take("roof", deck, 0, top, -d / 2);

  if (kind === "hip" || kind === "palace") {
    const palace = kind === "palace";
    const out = palace ? 1.5 : 0.75;
    const rise = palace ? 4.2 : 3.1;
    const eave = top + (palace ? 0.75 : 0.3);
    const run = d / 2 + out;
    const len = Math.hypot(run, rise);
    const half = w / 2 + out;
    const slope = (side: number, long: boolean) => {
      const reach = long ? half : run;
      const g = new THREE.PlaneGeometry(1, 1, Math.max(6, Math.round(reach)), 8);
      const p = g.getAttribute("position") as THREE.BufferAttribute;
      const guv = g.getAttribute("uv") as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const v = p.getY(i) + 0.5;
        const u = p.getX(i) * 2;
        const inX = v * run * 0.75;
        const y =
          eave +
          v * rise -
          (palace ? 0.55 * Math.sin(v * Math.PI) : 0) +
          (palace ? Math.abs(u) ** 10 * (1 - v) * 0.8 : 0);
        const across = u * (long ? half - inX : run - v * run);
        const away = long ? run - v * run : half - inX;
        guv.setXY(i, across, v * len);
        if (long) p.setXYZ(i, side * across, y, -d / 2 + side * away);
        else p.setXYZ(i, side * away, y, -d / 2 - side * across);
      }
      g.computeVertexNormals();
      b.take("tiles", g);
    };
    for (const s of [1, -1] as const) {
      slope(s, true);
      slope(s, false);
    }
    b.box("ridge", Math.max(0.5, w + out * 2 - run * 1.5 + 0.4), 0.36, 0.34, 0, eave + rise - 0.1, -d / 2);
    b.box("trim", w + out * 1.6, 0.3, d + out * 1.6, 0, eave - 0.34, -d / 2);
    if (!palace) {
      for (let i = 0; i < Math.round(w / 9); i++) {
        b.box("wall", 0.75, 1.5, 0.75, -w / 2 + 4 + i * 9, eave + rise - 1.2, -d / 2 + 1.5);
      }
      return;
    }
    for (let i = 0; i < Math.round(w / 0.55); i++) {
      const x = -w / 2 + 0.3 + i * 0.55;
      b.box("eaveGreen", 0.13, 0.17, 1.3, x, eave - 0.42, 0.65);
      if (i % 3 === 0) b.box("eaveBlue", 0.4, 0.4, 0.5, x, eave - 0.85, 0.22);
    }
    for (const s of [-1, 1] as const) {
      b.box("ridge", 0.35, 0.95, 0.35, s * (half - run * 0.75), eave + rise, -d / 2);
    }
    return;
  }

  const ph = kind === "rail" ? 0.35 : 0.95;
  for (const z of [-0.12, -d + 0.12]) {
    b.box("wall", w, ph, 0.24, 0, top - 0.02, z);
    b.box("coping", w + 0.16, 0.1, 0.4, 0, top + ph - 0.02, z);
  }
  for (const s of [-1, 1] as const) {
    b.box("wall", 0.24, ph, Math.max(0.2, d - 0.48), s * (w / 2 - 0.12), top - 0.02, -d / 2);
    b.box("coping", 0.4, 0.1, Math.max(0.2, d - 0.8), s * (w / 2 - 0.12), top + ph - 0.02, -d / 2);
  }
  if (kind === "rail") {
    const n = Math.max(2, Math.round(w / 1.6));
    for (let i = 0; i <= n; i++) {
      b.box("rail", 0.04, 0.8, 0.04, -w / 2 + 0.12 + (i * (w - 0.24)) / n, top + ph, -0.12);
    }
    for (const k of [0.4, 0.78]) b.box("rail", w, 0.035, 0.035, 0, top + ph + k, -0.12);
  }
  if (kind === "steps") {
    for (const [share, high, deep] of [
      [0.42, 2.1, 1.1],
      [0.2, 3.4, 1.16],
    ] as const) {
      b.box("wall", w * share, high, deep, 0, top, -0.6);
      b.box("coping", w * share + 0.3, 0.14, deep + 0.3, 0, top + high, -0.6);
    }
  }

  const huts = Math.max(1, Math.round(w / 24));
  for (let i = 0; i < huts; i++) {
    const x = -w / 2 + (w * (i + 0.5)) / huts + (r() - 0.5) * Math.min(4, w * 0.25);
    const hw = Math.min(w * 0.35, 3 + r() * 2.4);
    const hh = 2.3 + r() * 0.7;
    const z = -d * (0.45 + 0.25 * r());
    b.box("wall", hw, hh, Math.min(3.4, d * 0.4), x, top, z);
    b.box("coping", hw + 0.4, 0.14, Math.min(3.8, d * 0.44), x, top + hh, z);
    b.box("gate", 0.85, Math.min(1.95, hh - 0.2), 0.06, x + hw * 0.2, top, z + Math.min(3.4, d * 0.4) * 0.5);
  }

  if (hasTank) {
    const tx = (r() - 0.5) * w * 0.6;
    const tz = -Math.min(d * 0.5, 2.6 + r() * 2);
    for (const [dx, dz] of [
      [-0.6, -0.6],
      [0.6, -0.6],
      [0.6, 0.6],
      [-0.6, 0.6],
    ] as const) {
      b.box("iron", 0.07, 0.9, 0.07, tx + dx, top, tz + dz);
    }
    b.take("tank", new THREE.CylinderGeometry(0.85, 0.85, 1.75, 18), tx, top + 1.78, tz);
    b.take("tank", new THREE.ConeGeometry(0.9, 0.3, 18), tx, top + 2.8, tz);
    for (const k of [1.1, 1.75, 2.4]) {
      b.take("iron", new THREE.TorusGeometry(0.86, 0.022, 5, 18).rotateX(Math.PI / 2), tx, top + k, tz);
    }
  }

  for (let i = 0; i < hvacCount; i++) {
    const x = (r() - 0.5) * w * 0.8;
    const z = -1 - r() * Math.max(1, d - 3);
    if (r() < 0.45) {
      const h = 2.2 + r() * 1.4;
      b.rod("iron", 0.02, new THREE.Vector3(x, top, z), new THREE.Vector3(x, top + h, z), 5);
      for (let k = 0; k < 5; k++) b.box("iron", 0.012, 0.012, 0.8 - k * 0.1, x + (k - 2) * 0.16, top + h - 0.1, z);
      b.box("iron", 1.0, 0.02, 0.02, x, top + h - 0.1, z);
    } else {
      b.box("pipe", 0.9, 0.65, 0.5, x, top, z);
    }
  }
}

export function createRoofKit(opts: RoofKitOptions = {}): RoofKitHandle {
  const w = Math.max(4, opts.width ?? 14);
  const d = Math.max(4, opts.depth ?? 10);
  const kind = opts.kind ?? "parapet";
  const seed = opts.seed ?? 1;
  const r = createRng(seed);
  const b = new MeshBatch();

  populateRoofBatch(b, r, w, d, 0, kind, opts.tankColor !== undefined, opts.hvacCount ?? 3);

  const pitched = kind === "hip" || kind === "palace";
  const roofTint = opts.roofTint ?? (pitched ? "#8f4a35" : "#969084");
  const materials: Record<string, () => THREE.Material> = {
    roof: () => pbrConcrete({ color: pitched ? "#908a80" : roofTint, roughness: 0.86, resolution: 128 }),
    tiles: () => pbrPlaster({ color: roofTint, roughness: 0.72, resolution: 128 }),
    wall: () => pbrPlaster({ color: opts.wallColor ?? "#c8c2b6", roughness: 0.84, resolution: 128 }),
    coping: () => pbrConcrete({ color: opts.trimColor ?? "#b8b2a6", roughness: 0.82, resolution: 128 }),
    trim: () => pbrConcrete({ color: opts.trimColor ?? "#b8b2a6", roughness: 0.82, resolution: 128 }),
    ridge: () => pbrConcrete({ color: roofTint, roughness: 0.82, resolution: 128 }),
    rail: () => pbrPaintedMetal({ color: opts.railColor ?? "#363c40", roughness: 0.45, metalness: 0.35, resolution: 128 }),
    gate: () => pbrPaintedMetal({ color: "#35543f", roughness: 0.5, metalness: 0.3, resolution: 128 }),
    iron: () => pbrMetal({ color: "#3b3936", roughness: 0.45, metalness: 0.75, resolution: 64 }),
    pipe: () => pbrPaintedMetal({ color: "#8d8778", roughness: 0.55, metalness: 0.25, resolution: 64 }),
    tank: () => pbrPaintedMetal({ color: opts.tankColor ?? "#2f5d9a", roughness: 0.42, metalness: 0.25, resolution: 128 }),
    eaveGreen: () => pbrPaintedMetal({ color: "#2f6a55", roughness: 0.55, resolution: 64 }),
    eaveBlue: () => pbrPaintedMetal({ color: "#2b4f7c", roughness: 0.55, resolution: 64 }),
  };

  const group = new THREE.Group();
  group.name = "RoofKit";
  group.add(...b.meshes(materials, "RoofKit"));

  return {
    group,
    dispose: () => disposeObject3D(group),
  };
}

export function createModularBuilding(opts: ModularBuildingOptions = {}): ModularBuildingHandle {
  const name = opts.name ?? "ModularBuilding";
  const W = Math.max(4, opts.width ?? 18);
  const D = Math.max(4, opts.depth ?? 12);
  const floors = Math.max(1, Math.round(opts.floors ?? 5));
  const floorH = Math.max(2.4, opts.floorHeight ?? 3.1);
  const groundH = Math.max(2.8, opts.groundHeight ?? 4.0);
  const bays = Math.max(1, Math.round(opts.bays ?? Math.max(3, Math.round(W / 3.4))));
  const bw = W / bays;
  const seed = opts.seed ?? 3;
  const r = createRng(seed * 7919 + 13);

  const winStyle = {
    w: opts.window?.w ?? 1.65,
    h: opts.window?.h ?? 1.55,
    sill: opts.window?.sill ?? 0.92,
    leaves: opts.window?.leaves ?? 2,
    fanlight: opts.window?.fanlight ?? true,
    trim: opts.window?.trim ?? "sill",
    bars: opts.window?.bars ?? 0,
  };
  const shops = opts.shops ?? ["awning", "glass", "shutter", "gate"];
  const roofKind = opts.roofKind ?? "parapet";
  const top = groundH + floorH * (floors - 1);

  const b = new MeshBatch();
  const panes = new PaneCollector();
  const washingPalette = ["#b7b2a4", "#9c3a30", "#3f6a94", "#c9a24a", "#d2cec2", "#5f7f5a", "#c98a8f", "#36465f"];

  const buildWindow = (
    target: MeshBatch,
    pTarget: PaneCollector,
    x: number,
    y: number,
    w: number,
    h: number,
    style: typeof winStyle,
    curtains = 1,
  ) => {
    const inset = 0.17;
    const zi = -inset;
    target.take("reveal", new THREE.PlaneGeometry(inset, h), x - w / 2, y + h / 2, zi / 2, 0, Math.PI / 2, 0);
    target.take("reveal", new THREE.PlaneGeometry(inset, h), x + w / 2, y + h / 2, zi / 2, 0, -Math.PI / 2, 0);
    target.take("reveal", new THREE.PlaneGeometry(w, inset), x, y + h, zi / 2, Math.PI / 2, 0, 0);
    target.take("reveal", new THREE.PlaneGeometry(w, inset), x, y, zi / 2, -Math.PI / 2, 0, 0);
    const t = 0.055;
    for (const at of [y, y + h - t]) target.box("frame", w, t, 0.06, x, at, zi + 0.03);
    for (const s of [-1, 1] as const) target.box("frame", t, h, 0.06, x + s * (w / 2 - t / 2), y, zi + 0.03);
    const light = style.fanlight ? h * 0.27 : 0;
    const wSeed = r() * 900;
    if (light) {
      target.box("frame", w, t, 0.06, x, y + h - light - t / 2, zi + 0.03);
      pTarget.add(x, y + h - light / 2, zi + 0.012, w - t, light - t, wSeed, 0, curtains);
    }
    const lw = (w - t) / style.leaves;
    const lh = h - light - t;
    const ajar = r() < 0.14 ? Math.floor(r() * style.leaves) : -1;
    for (let i = 0; i < style.leaves; i++) {
      const cx = x - w / 2 + t / 2 + lw * (i + 0.5);
      if (i) target.box("frame", t * 0.9, lh, 0.06, cx - lw / 2, y, zi + 0.03);
      if (i !== ajar) {
        pTarget.add(cx, y + t / 2 + lh / 2, zi + 0.01 + 0.012 * r(), lw - t * 0.4, lh - t * 0.5, wSeed, 0, curtains);
        continue;
      }
      const s = i % 2 ? -1 : 1;
      const turn = -s * (0.5 + r() * 0.8);
      const px = cx - (s * lw) / 2 + (s * Math.cos(turn) * lw) / 2;
      const pz = zi + 0.06 + (Math.abs(Math.sin(turn)) * lw) / 2;
      pTarget.add(px, y + lh / 2 + t / 2, pz, lw - 0.06, lh - 0.06, wSeed, turn, 0);
      for (const e of [-1, 1] as const) {
        target.box("frame", 0.035, lh, 0.035, px + (e * Math.cos(turn) * lw) / 2, y + t / 2, pz - (e * Math.sin(turn) * lw) / 2);
      }
      for (const at of [y + t / 2, y + lh - 0.03]) target.box("frame", lw, 0.035, 0.035, px, at, pz, turn);
      target.box("dark", lw, lh, 0.02, cx, y + t, zi - 0.35);
    }
    if (style.trim !== "none") target.box("trim", w + 0.22, 0.07, 0.15, x, y - 0.07, 0.05);
    if (style.trim === "hood") target.box("trim", w + 0.34, 0.1, 0.34, x, y + h + 0.06, 0.16);
    if (style.trim === "frame") {
      for (const s of [-1, 1] as const) target.box("trim", 0.13, h + 0.1, 0.06, x + s * (w / 2 + 0.065), y, 0.03);
      target.box("trim", w + 0.26, 0.15, 0.08, x, y + h, 0.04);
    }
    if (style.trim === "arch") {
      const n = Math.max(5, Math.round(w / 0.16) | 1);
      for (let i = 0; i < n; i++) {
        const u = i / (n - 1) - 0.5;
        target.take(
          "trim",
          new THREE.BoxGeometry(0.13, 0.28, 0.07),
          x + u * (w + 0.12),
          y + h + 0.16 - u * u * 0.28,
          0.03,
          0,
          0,
          -u * 0.7,
        );
      }
    }
    if (style.bars > 0 && r() < style.bars) {
      const n = Math.max(2, Math.round(w / 0.14));
      for (let i = 0; i <= n; i++) target.box("iron", 0.014, h, 0.014, x - w / 2 + (i * w) / n, y, 0.02);
      for (const k of [0.04, 0.5, 0.96]) target.box("iron", w, 0.022, 0.02, x, y + h * k, 0.02);
    }
  };

  const buildBalcony = (x: number, y: number, w: number, kind: BalconyKind) => {
    const d = kind === "french" ? 0.34 : 1.15;
    const high = 1.02;
    const front = d - 0.03;
    b.box("slab", w, 0.13, d, x, y - 0.13, d / 2);
    b.box("trim", w + 0.05, 0.05, d + 0.04, x, y - 0.02, d / 2);
    if (kind === "bars" || kind === "french") {
      const step = opts.distant ? 0.3 : 0.14;
      for (const s of [-1, 1] as const) b.box("rail", 0.035, high, 0.035, x + s * (w / 2 - 0.03), y, front);
      b.box("rail", w, 0.045, 0.05, x, y + high, front);
      b.box("rail", w, 0.025, 0.025, x, y + 0.1, front);
      b.box("rail", w, 0.025, 0.025, x, y + high * 0.82, front);
      const n = Math.max(2, Math.round(w / step));
      for (let i = 1; i < n; i++) b.box("rail", 0.016, high, 0.016, x - w / 2 + (i * w) / n, y, front);
      for (const s of [-1, 1] as const) {
        b.box("rail", 0.04, 0.04, d, x + s * (w / 2 - 0.03), y + high, d / 2);
        for (let z = step; z < d - 0.05; z += step) b.box("rail", 0.016, high, 0.016, x + s * (w / 2 - 0.03), y, z);
      }
    } else {
      b.box("panel", w, high, 0.08, x, y, d - 0.04);
      for (const s of [-1, 1] as const) b.box("panel", 0.08, high, d, x + s * (w / 2 - 0.04), y, d / 2);
      b.box("trim", w + 0.06, 0.06, 0.14, x, y + high, d - 0.04);
    }
    if (kind === "glazed") {
      const gTop = floorH - 0.18;
      const n = Math.max(3, Math.round(w / 0.75));
      const pw = (w - 0.06) / n;
      const gSeed = r() * 900;
      for (let i = 0; i <= n; i++) b.box("frame", 0.045, gTop - high, 0.05, x - w / 2 + 0.03 + i * pw, y + high, d - 0.05);
      b.box("frame", w, 0.05, 0.05, x, y + gTop - 0.05, d - 0.05);
      b.box("frame", w, 0.04, 0.05, x, y + high + (gTop - high) * 0.68, d - 0.05);
      for (let i = 0; i < n; i++) {
        if (r() > 0.1) panes.add(x - w / 2 + 0.03 + (i + 0.5) * pw, y + (high + gTop) / 2, d - 0.055 + 0.02 * r(), pw - 0.05, gTop - high - 0.08, gSeed);
      }
      for (const s of [-1, 1] as const) {
        panes.add(x + s * (w / 2 - 0.05), y + (high + gTop) / 2, d / 2, d - 0.1, gTop - high - 0.08, gSeed + s, (s * Math.PI) / 2, 0);
      }
      b.box("slab", w + 0.1, 0.07, d + 0.12, x, y + gTop, d / 2);
      return;
    }
    if (kind === "french" || opts.distant) return;
    if (r() < (opts.laundryChance ?? 0.45)) {
      const lineY = y + 2.12 + r() * 0.15;
      b.rod("iron", 0.012, new THREE.Vector3(x - w / 2 + 0.05, lineY, d - 0.1), new THREE.Vector3(x + w / 2 - 0.05, lineY, d - 0.1));
      let at = x - w / 2 + 0.15;
      while (at < x + w / 2 - 0.25) {
        const cw = 0.34 + r() * 0.45;
        const ch = 0.5 + r() * 0.45;
        if (at + cw > x + w / 2) break;
        const g = new THREE.PlaneGeometry(cw, ch, 6, 4);
        const p = g.getAttribute("position") as THREE.BufferAttribute;
        const ph = r() * 9;
        for (let i = 0; i < p.count; i++) {
          const v = 0.5 - p.getY(i) / ch;
          p.setZ(i, (0.02 + 0.05 * v) * Math.sin(p.getX(i) * 13 + ph + v * 1.7));
        }
        g.computeVertexNormals();
        b.take(`washing${Math.floor(r() * washingPalette.length)}`, g, at + cw / 2, lineY - ch / 2, d - 0.1);
        at += cw + 0.08 + r() * 0.25;
      }
    }
  };

  const hole = (x: number, w: number, y0: number, y1: number, lo: number, hi: number) => {
    b.wall("wall", x - bw / 2, x + bw / 2, y0, lo, 0);
    b.wall("wall", x - bw / 2, x + bw / 2, hi, y1, 0);
    b.wall("wall", x - bw / 2, x - w / 2, lo, hi, 0);
    b.wall("wall", x + w / 2, x + bw / 2, lo, hi, 0);
  };

  const gh = groundH - 0.75;
  for (let i = 0; i < bays; i++) {
    const x = -W / 2 + bw * (i + 0.5);
    const kind = shops[i % shops.length]!;
    if (kind === "bricked") {
      b.wall("wall", x - bw / 2, x + bw / 2, 0, groundH, 0);
    } else if (kind === "plain") {
      const ww = Math.min(winStyle.w, bw - 0.8);
      const wh = Math.min(winStyle.h, gh - 1.3);
      hole(x, ww, 0, groundH, 1.15, 1.15 + wh);
      buildWindow(b, panes, x, 1.15, ww, wh, { ...winStyle, bars: 0.75 });
    } else {
      const w = Math.max(1.2, bw - 0.5);
      hole(x, w, 0, groundH, 0.12, gh + 0.12);
      for (const s of [-1, 1] as const) b.take("reveal", new THREE.PlaneGeometry(0.6, gh), x + (s * w) / 2, 0.12 + gh / 2, -0.3, 0, (-s * Math.PI) / 2, 0);
      b.take("reveal", new THREE.PlaneGeometry(w, 0.6), x, gh + 0.12, -0.3, Math.PI / 2, 0, 0);
      b.box("dark", w, gh, 0.05, x, 0.12, -0.62);
      if (kind === "shutter") {
        const n = Math.max(4, Math.round(gh / 0.085));
        for (let k = 0; k < n; k++) b.take("shutter", new THREE.BoxGeometry(w, 0.075, 0.03), x, 0.12 + (k + 0.5) * (gh / n), -0.2, 0.5, 0, 0);
        b.box("shutter", w + 0.1, 0.28, 0.3, x, 0.12 + gh - 0.05, -0.1);
        b.box("iron", w, 0.09, 0.07, x, 0.12, -0.18);
      } else if (kind === "gate") {
        for (const s of [-1, 1] as const) {
          b.box("gate", w / 2 - 0.03, gh, 0.07, x + (s * w) / 4, 0.12, -0.35);
          b.box("brass", 0.04, 0.3, 0.05, x + s * 0.12, 1.12, -0.28);
        }
      } else {
        const base = kind === "arch" ? 0.75 : 0.42;
        const dw = Math.min(1.15, w * 0.45);
        const doorSide = r() < 0.5 ? -1 : 1;
        const dx = x + doorSide * (w / 2 - dw / 2 - 0.05);
        b.box("shopfront", Math.max(0.2, w - dw), base, 0.14, x - (doorSide * dw) / 2, 0.12, -0.22);
        panes.add(x - (doorSide * dw) / 2, 0.12 + base + (gh - base) / 2, -0.2, Math.max(0.3, w - dw - 0.1), gh - base - 0.06, r() * 900, 0, 0.4);
        b.box("shopfront", w, 0.09, 0.1, x, 0.12 + gh - 0.09, -0.2);
        panes.add(dx, 0.12 + 1.45, -0.24, dw - 0.1, Math.min(2.15, gh - 0.2), r() * 900, 0, 0);
        b.box("slab", dw + 0.4, 0.11, 0.5, dx, 0.02, 0.22);
        if (kind === "awning") {
          const d = 1.5;
          const strips = Math.max(6, Math.round(w / 0.3));
          const sw = w / strips;
          for (let si = 0; si < strips; si++) {
            const g = new THREE.PlaneGeometry(sw, 1.66, 1, 4);
            const p = g.getAttribute("position") as THREE.BufferAttribute;
            for (let k = 0; k < p.count; k++) p.setZ(k, -0.07 * Math.sin((p.getY(k) / 1.66 + 0.5) * Math.PI));
            g.computeVertexNormals();
            const key = si % 2 ? "awningA" : "awningB";
            const ax = x - w / 2 + sw * (si + 0.5);
            b.take(key, g, ax, 0.12 + gh - 0.05, d / 2, -1.13, 0, 0);
            b.take(key, new THREE.PlaneGeometry(sw, 0.22), ax, 0.12 + gh - 0.5, d - 0.01);
          }
          for (const s of [-1, 1] as const) {
            b.rod("iron", 0.016, new THREE.Vector3(x + s * (w / 2 - 0.05), 0.12 + gh - 0.4, d - 0.04), new THREE.Vector3(x + s * (w / 2 - 0.05), 0.12 + gh - 1.0, 0));
          }
        }
      }
    }
  }

  for (let s = 1; s < floors; s++) {
    const y = groundH + (s - 1) * floorH;
    for (let i = 0; i < bays; i++) {
      const x = -W / 2 + bw * (i + 0.5);
      const stair = opts.stairs ? i % opts.stairs === opts.stairs - 1 : false;
      const bKind = stair
        ? undefined
        : typeof opts.balcony === "function"
          ? opts.balcony(i, s)
          : opts.balcony;
      const ww = stair ? Math.min(0.9, bw - 0.6) : Math.min(winStyle.w, bw - 0.4);
      const sill = stair ? winStyle.sill + floorH * 0.32 : bKind ? 0.12 : winStyle.sill;
      const head = Math.min(stair ? sill + winStyle.h * 0.8 : winStyle.sill + winStyle.h, floorH - 0.05);
      hole(x, ww, y, y + floorH, y + sill, y + head);
      buildWindow(b, panes, x, y + sill, ww, head - sill, stair ? { ...winStyle, leaves: 1, fanlight: false } : winStyle);
      if (bKind) buildBalcony(x, y, Math.min(bw - 0.15, Math.max(ww + 1.1, 2.6)), bKind);
    }
  }

  for (const side of [-1, 1] as const) {
    const cols = opts.flankWindows?.[side < 0 ? 0 : 1] ?? 0;
    const x = (side * W) / 2;
    if (!cols) {
      b.flank("flank", x, side, -D, 0, 0, top);
    } else {
      const cw = D / cols;
      const ww = Math.min(1.1, cw - 0.6);
      const turned = new MeshBatch();
      const facePanes = new PaneCollector();
      for (let s = 0; s < floors; s++) {
        const y = s ? groundH + (s - 1) * floorH : 0;
        const fh = s ? floorH : groundH;
        for (let i = 0; i < cols; i++) {
          const cx = -D / 2 + cw * (i + 0.5);
          turned.wall("flank", cx - cw / 2, cx + cw / 2, y, y + winStyle.sill, 0);
          turned.wall("flank", cx - cw / 2, cx + cw / 2, y + winStyle.sill + winStyle.h, y + fh, 0);
          turned.wall("flank", cx - cw / 2, cx - ww / 2, y + winStyle.sill, y + winStyle.sill + winStyle.h, 0);
          turned.wall("flank", cx + ww / 2, cx + cw / 2, y + winStyle.sill, y + winStyle.sill + winStyle.h, 0);
          buildWindow(turned, facePanes, cx, y + winStyle.sill, ww, winStyle.h, { ...winStyle, leaves: 2 });
        }
      }
      b.absorb(turned, x, 0, -D / 2, (side * Math.PI) / 2);
      panes.absorb(facePanes, x, 0, -D / 2, (side * Math.PI) / 2);
      turned.dispose();
      facePanes.dispose();
    }
    for (const dz of [-0.35, -D * 0.62]) b.rod("pipe", 0.06, new THREE.Vector3(x + side * 0.09, 0.25, dz), new THREE.Vector3(x + side * 0.09, top - 0.2, dz), 8);
  }
  b.take("flank", new THREE.PlaneGeometry(W, top).rotateY(Math.PI), 0, top / 2, -D);

  if (opts.bands !== false) {
    for (let s = 0; s < floors; s++) {
      const cornice = s === floors - 1;
      b.box("trim", W + 0.12, cornice ? 0.26 : 0.14, cornice ? 0.42 : 0.16, 0, groundH + s * floorH - 0.07, 0.04);
    }
  }
  if (opts.piers) {
    for (let i = 0; i <= bays; i++) b.box("trim", 0.42, top - 0.3, 0.3, -W / 2 + i * bw, 0, 0.1);
  }

  populateRoofBatch(b, r, W, D, top, roofKind, opts.tankColor !== undefined, 2);

  const pitched = roofKind === "hip" || roofKind === "palace";
  const roofTint = opts.roofTint ?? (pitched ? "#8f4a35" : "#969084");
  let wallMat: THREE.MeshStandardMaterial | undefined;
  let concreteMat: THREE.MeshStandardMaterial | undefined;
  let frameMat: THREE.MeshStandardMaterial | undefined;
  const getWallMat = () =>
    (wallMat ??= pbrPlaster({ color: opts.wallColor ?? "#cfc2a8", roughness: 0.85, resolution: 256, seed }));
  const getConcreteMat = () =>
    (concreteMat ??= pbrConcrete({ color: opts.trimColor ?? "#c4bca8", roughness: 0.82, resolution: 128 }));
  const getFrameMat = () =>
    (frameMat ??= pbrPaintedMetal({ color: opts.frameColor ?? "#6d3a2a", roughness: 0.55, resolution: 128 }));

  const look: Record<string, () => THREE.Material> = {
    wall: getWallMat,
    flank: getWallMat,
    trim: getConcreteMat,
    slab: getConcreteMat,
    coping: getConcreteMat,
    ridge: () => pbrConcrete({ color: roofTint, roughness: 0.82, resolution: 64 }),
    reveal: getConcreteMat,
    panel: () => pbrPlaster({ color: opts.railColor ?? opts.wallColor ?? "#c8c0b0", roughness: 0.85, resolution: 64 }),
    roof: () => pbrConcrete({ color: pitched ? "#908a80" : roofTint, roughness: 0.88, resolution: 128 }),
    tiles: () => pbrPlaster({ color: roofTint, roughness: 0.72, resolution: 128 }),
    frame: getFrameMat,
    iron: () => pbrMetal({ color: "#3b3936", roughness: 0.48, metalness: 0.72, resolution: 64 }),
    rail: () => pbrPaintedMetal({ color: opts.railColor ?? "#363c40", roughness: 0.48, resolution: 64 }),
    pipe: () => pbrPaintedMetal({ color: "#8d8778", roughness: 0.56, resolution: 64 }),
    dark: () => new THREE.MeshStandardMaterial({ name: "InteriorDark", color: "#28282a", roughness: 0.94 }),
    shutter: getFrameMat,
    gate: () => pbrPaintedMetal({ color: seed % 2 ? "#7a2620" : "#35543f", roughness: 0.5, resolution: 64 }),
    brass: () => pbrMetal({ color: "#a8823e", roughness: 0.28, metalness: 0.9, resolution: 64 }),
    shopfront: () => pbrPaintedMetal({ color: seed % 3 ? "#5a3522" : "#6f7a72", roughness: 0.48, resolution: 64 }),
    eaveGreen: () => pbrPaintedMetal({ color: "#2f6a55", roughness: 0.55, resolution: 64 }),
    eaveBlue: () => pbrPaintedMetal({ color: "#2b4f7c", roughness: 0.55, resolution: 64 }),
    tank: () => pbrPaintedMetal({ color: opts.tankColor ?? "#2f5d9a", roughness: 0.44, resolution: 64 }),
    awningA: () => pbrFabric({ color: seed % 2 ? "#b5452e" : "#2e5f8a", roughness: 0.88, side: THREE.DoubleSide, resolution: 64 }),
    awningB: () => pbrFabric({ color: "#c9c2b0", roughness: 0.88, side: THREE.DoubleSide, resolution: 64 }),
  };
  washingPalette.forEach((c, idx) => {
    look[`washing${idx}`] = () => pbrFabric({ color: c, roughness: 0.9, side: THREE.DoubleSide, resolution: 64 });
  });

  const group = new THREE.Group();
  group.name = name;
  group.add(...b.meshes(look, name));
  const paneMesh = panes.mesh(
    () => clearGlass({ name: `${name}-Glass`, faceOpacity: 0.08, edgeOpacity: 0.42 }),
    `${name}-Glass`,
  );
  if (paneMesh) group.add(paneMesh);

  const disposers: (() => void)[] = [];
  for (const [bay, text, back, ink] of opts.signs ?? []) {
    const sw = Math.min(bw * (text.length > 4 ? 2 : 1) - 0.4, 0.95 * text.length + 0.6);
    const sign = createStreetSign({ text, backColor: back, inkColor: ink, width: sw, height: 0.72, seed: seed + bay });
    sign.mesh.position.set(-W / 2 + bw * (bay + 0.5), groundH - 0.28, 0.16);
    group.add(sign.mesh);
    disposers.push(sign.dispose);
  }
  if (opts.banner) {
    const bh = top * 0.72;
    const bannerSign = createStreetSign({
      text: opts.banner[1],
      backColor: "#a5181a",
      inkColor: "#d6be72",
      width: 1.7,
      height: bh,
      thickness: 0.02,
      vertical: true,
      seed,
    });
    bannerSign.mesh.position.set(-W / 2 + bw * opts.banner[0], top - 0.5 - bh / 2, 0.42);
    group.add(bannerSign.mesh);
    disposers.push(bannerSign.dispose);
  }

  return {
    group,
    dispose: () => {
      for (const fn of disposers) fn();
      disposeObject3D(group);
    },
  };
}

export interface TownBlockOptions {
  buildings?: readonly ModularBuildingOptions[];
  spacing?: number;
  seed?: number;
}

export interface TownBlockHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createTownBlock(opts: TownBlockOptions = {}): TownBlockHandle {
  const spacing = opts.spacing ?? 2.4;
  const seed = opts.seed ?? 10;
  const specs: readonly ModularBuildingOptions[] = opts.buildings ?? [
    {
      name: "CornerFlats",
      width: 16,
      depth: 11,
      floors: 5,
      wallColor: "#d2c3a4",
      frameColor: "#6d3a2a",
      roofKind: "hip",
      shops: ["awning", "glass", "shutter"],
      seed: seed + 1,
    },
    {
      name: "GreySlab",
      width: 14,
      depth: 10,
      floors: 6,
      wallColor: "#bdbab0",
      frameColor: "#464c52",
      roofKind: "rail",
      tankColor: "#3c6ea8",
      shops: ["plain", "gate", "glass"],
      seed: seed + 2,
    },
    {
      name: "RedBrickBlock",
      width: 15,
      depth: 11,
      floors: 4,
      wallColor: "#b88a74",
      frameColor: "#d2c8b6",
      roofKind: "parapet",
      shops: ["arch", "glass", "awning"],
      seed: seed + 3,
    },
  ];

  const group = new THREE.Group();
  group.name = "TownBlock";
  const disposers: (() => void)[] = [];
  let cursor = 0;

  for (const spec of specs) {
    const w = spec.width ?? 16;
    const b = createModularBuilding(spec);
    b.group.position.x = cursor + w * 0.5;
    group.add(b.group);
    disposers.push(b.dispose);
    cursor += w + spacing;
  }

  return {
    group,
    dispose: () => {
      for (const fn of disposers) fn();
      disposeObject3D(group);
    },
  };
}

export interface ShopfrontOptions {
  length?: number;
  locale?: "en" | "ja";
  seed?: number;
}

export interface ShopfrontHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createShopfront(opts: ShopfrontOptions = {}): ShopfrontHandle {
  const totalLen = Math.max(4, opts.length ?? 18);
  const locale = opts.locale ?? "en";
  const seed = opts.seed ?? 1;
  const rand = createRng(seed);
  const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)]!;
  const ownedTextures = new Set<THREE.Texture>();

  const names =
    locale === "ja"
      ? [
          "居酒屋 とり吉",
          "ラーメン 一番",
          "質屋",
          "コインランドリー",
          "カラオケ",
          "喫茶 さくら",
          "薬局",
          "焼肉 ちょうちん",
        ]
      : [
          "CORNER BISTRO",
          "NOODLE HOUSE",
          "CITY PAWN",
          "LAUNDROMAT",
          "SOUND LOUNGE",
          "CAFE FLORA",
          "PHARMACY",
          "GRILL & BAR",
        ];
  const bodies = ["#5d5952", "#4a4d50", "#68645c", "#3c3f43", "#5a5146", "#6d6b66"];
  const signPalettes: readonly [string, string][] = [
    ["#c8261d", "#d4cfc2"],
    ["#d4d1c8", "#1d2a63"],
    ["#1f5e3b", "#d4d0c2"],
    ["#d2ad2c", "#2a2a2a"],
    ["#2b2d32", "#d8b468"],
  ];

  const row = new THREE.Group();
  row.name = "ShopfrontRow";

  const makeShopWindowMat = (light: string) => {
    const goods = ["#c8463a", "#d2aa3b", "#3b7fd0", "#59a65a", "#d2cec2", "#c46fb2", "#d67e3a"];
    const map = markOwnedTexture(
      createCanvasTexture(
        6,
        2.3,
        (g, w, h) => {
        const glow = g.createLinearGradient(0, 0, 0, h);
        glow.addColorStop(0, light);
        glow.addColorStop(1, "#6d5a44");
        g.fillStyle = glow;
        g.fillRect(0, 0, w, h);
        for (const shelf of [0.3, 0.52, 0.74]) {
          g.fillStyle = "rgba(60,50,40,0.55)";
          g.fillRect(0, h * shelf, w, h * 0.02);
          for (let x = 0; x < w; ) {
            const bw = w * (0.006 + rand() * 0.012);
            const bh = h * (0.06 + rand() * 0.1);
            g.fillStyle = goods[Math.floor(rand() * goods.length)]!;
            g.fillRect(x, h * shelf - bh, bw, bh);
            x += bw + w * rand() * 0.006;
          }
        }
        g.fillStyle = "rgba(40,32,26,0.85)";
        g.fillRect(w * 0.55, h * 0.8, w * 0.3, h * 0.2);
        g.fillStyle = "#2a2c30";
        for (let x = 0; x <= w; x += w / 4) g.fillRect(x - 3, 0, 6, h);
      },
      { pxPerM: 80, maxPx: 512 },
    ),
  );
    ownedTextures.add(map);
    return new THREE.MeshStandardMaterial({
      map,
      emissive: "#ffffff",
      emissiveMap: map,
      emissiveIntensity: 1.0,
      roughness: 0.15,
    });
  };

  const windows = [
    makeShopWindowMat("#d6b88a"),
    makeShopWindowMat("#c8d6e4"),
    makeShopWindowMat("#d4a86e"),
  ];
  const litMat = new THREE.MeshStandardMaterial({
    color: "#2a2219",
    emissive: "#ffd9a2",
    emissiveIntensity: 2,
    roughness: 0.2,
  });
  const darkMat = pbrPaintedMetal({ color: "#282b30", roughness: 0.15, metalness: 0.5, resolution: 64 });
  const shutterMat = pbrPaintedMetal({ color: "#55595e", roughness: 0.55, metalness: 0.6, resolution: 64 });
  const trimMat = pbrPaintedMetal({ color: "#2b2d30", roughness: 0.6, metalness: 0.3, resolution: 64 });
  const unitMat = pbrPaintedMetal({ color: "#8e8d88", roughness: 0.6, metalness: 0.2, resolution: 64 });
  const tankMat = pbrPaintedMetal({ color: "#9aa4ab", roughness: 0.45, metalness: 0.5, resolution: 64 });
  const ownedMaterials: THREE.Material[] = [
    ...windows,
    litMat,
    darkMat,
    shutterMat,
    trimMat,
    unitMat,
    tankMat,
  ];

  const disposers: (() => void)[] = [];
  let x = -totalLen * 0.5;
  const x1 = totalLen * 0.5;
  let n = 0;

  while (x < x1 - 3) {
    const w = Math.min(4.5 + rand() * 3.5, x1 - x);
    const floors = 2 + Math.floor(rand() * 4);
    const h = floors * 3;
    const depth = 8;
    const shop = new THREE.Group();
    shop.name = `Shop-${n + 1}`;
    box(w - 0.1, h, depth, pbrPlaster({ color: pick(bodies), roughness: 0.9, resolution: 128 }), [0.05, 0, -depth], shop);

    const open = rand() > 0.25;
    box(w - 0.7, 2.3, 0.05, open ? pick(windows) : shutterMat, [0.35, 0.05, -0.04], shop);
    box(w - 0.3, 0.12, 0.25, trimMat, [0.15, 2.4, -0.05], shop);

    const pal = pick(signPalettes);
    const bandSign = createStreetSign({
      text: names[(seed * 7 + n) % names.length]!,
      backColor: pal[0],
      inkColor: pal[1],
      width: w - 0.4,
      height: 0.6,
      thickness: 0.04,
      emissiveIntensity: 2.0,
      seed: seed + n,
    });
    bandSign.mesh.position.set(w / 2, 2.85, 0.02);
    shop.add(bandSign.mesh);
    disposers.push(bandSign.dispose);

    const across = Math.max(1, Math.floor((w - 0.6) / 1.6));
    const gap = (w - across * 1.15) / (across + 1);
    for (let f = 1; f < floors; f++) {
      for (let i = 0; i < across; i++) {
        box(1.15, 1.2, 0.05, rand() < 0.35 ? litMat : darkMat, [gap + i * (1.15 + gap), f * 3 + 0.8, -0.02], shop);
      }
    }

    if (floors >= 3 && rand() > 0.45) {
      const sh = Math.min(h - 3.6, 4.2);
      const bladePal = pick(signPalettes);
      const bladeSign = createStreetSign({
        text: names[(seed * 3 + n * 5) % names.length]!,
        backColor: bladePal[0],
        inkColor: bladePal[1],
        width: 0.7,
        height: sh,
        thickness: 0.12,
        vertical: true,
        emissiveIntensity: 2.0,
        seed: seed + n + 30,
      });
      bladeSign.mesh.rotation.y = Math.PI * 0.5;
      bladeSign.mesh.position.set(w - 0.25, 3.4 + sh / 2, 0.45);
      shop.add(bladeSign.mesh);
      disposers.push(bladeSign.dispose);
    }

    box(w - 0.1, 0.5, 0.15, trimMat, [0.05, h, -0.15], shop);
    for (let i = 0; i < 1 + Math.floor(rand() * 3); i++) {
      box(0.8, 0.6, 0.35, unitMat, [0.4 + rand() * Math.max(0.5, w - 1.4), h, -1 - rand() * 5], shop);
    }
    if (rand() > 0.5) {
      const t = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 1.4, 16), tankMat);
      t.position.set(w * (0.3 + 0.4 * rand()), h + 0.7, -depth + 1.2);
      shop.add(t);
    }
    shop.position.x = x;
    row.add(shop);
    x += w;
    n++;
  }

  shadowed(row);

  return {
    group: row,
    dispose: () => {
      for (const fn of disposers) fn();
      disposeObject3D(row, ownedTextures);
      for (const mat of ownedMaterials) mat.dispose();
    },
  };
}

export interface StreetFrontageOptions {
  width?: number;
  seed?: number;
  porch?: boolean;
  postBox?: boolean;
}

export interface StreetFrontageHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createStreetFrontage(opts: StreetFrontageOptions = {}): StreetFrontageHandle {
  const width = Math.max(12, opts.width ?? 28);
  const seed = opts.seed ?? 11;
  const rand = createRng(seed);
  const ownedTextures = new Set<THREE.Texture>();

  const group = new THREE.Group();
  group.name = "StreetFrontage";

  const x0 = -width * 0.5;
  const x1 = width * 0.5;
  const ceilY = 3.0;
  const topY = 4.25;
  const faceZ = 0.07;
  const frontZ = 1.1;
  const depth = frontZ - faceZ;

  const granite = pbrConcrete({ color: "#8f8c87", roughness: 0.5, resolution: 128 });
  const darkGranite = pbrConcrete({ color: "#3d3c3b", roughness: 0.35, resolution: 128 });
  const alu = pbrMetal({ color: "#5d6267", roughness: 0.35, metalness: 0.85, resolution: 128 });
  const fascia = pbrPaintedMetal({ color: "#4b4f54", roughness: 0.45, metalness: 0.6, resolution: 128 });
  const glass = clearGlass({ name: "FrontageGlass", color: "#9eb4c0", faceOpacity: 0.08, edgeOpacity: 0.32 });
  const lightsMat = new THREE.MeshStandardMaterial({
    name: "CanopyLights",
    color: "#d4d2cc",
    emissive: "#fff6e6",
    emissiveIntensity: 3,
  });

  box(width, topY - ceilY, 0.12, fascia, [x0, ceilY, frontZ - 0.06], group);
  box(width + 0.3, 0.14, depth + 0.5, pbrPaintedMetal({ color: "#2f3236", roughness: 0.5, resolution: 64 }), [x0 - 0.15, topY, faceZ], group);
  box(width, ceilY, 0.06, pbrConcrete({ color: "#2c2d30", roughness: 0.9, resolution: 64 }), [x0, 0, faceZ - 0.04], group);
  for (const x of [x0, x1 - 0.5]) box(0.5, topY, depth + 0.1, granite, [x, 0, faceZ], group);

  const glowMat = (w: number, h: number, draw: CanvasDraw, intensity: number) => {
    const tex = markOwnedTexture(createCanvasTexture(w, h, draw, { pxPerM: 120, maxPx: 512 }));
    ownedTextures.add(tex);
    return new THREE.MeshStandardMaterial({
      map: tex,
      emissive: "#ffffff",
      emissiveMap: tex,
      emissiveIntensity: intensity,
      roughness: 0.6,
    });
  };

  const bayW = (width - 2.4) / 3;
  const bays: readonly [number, number][] = [
    [x0 + 0.7, x0 + 0.7 + bayW],
    [x0 + 1.2 + bayW, x0 + 1.2 + bayW * 2],
    [x0 + 1.7 + bayW * 2, x1 - 0.7],
  ];

  const makeBay = (a: number, b: number, back: THREE.Material, floor: THREE.Material, ceil: THREE.Material, mullions: number) => {
    const w = b - a;
    const backPlane = new THREE.Mesh(new THREE.PlaneGeometry(w, ceilY), back);
    backPlane.position.set((a + b) * 0.5, ceilY * 0.5, faceZ + 0.03);
    group.add(backPlane);
    box(w, 0.02, depth, floor, [a, 0, faceZ], group);
    const c = new THREE.Mesh(new THREE.PlaneGeometry(w, depth), ceil);
    c.rotation.x = Math.PI / 2;
    c.position.set((a + b) * 0.5, ceilY - 0.01, faceZ + depth / 2);
    group.add(c);
    box(w, 0.22, 0.14, darkGranite, [a, 0, frontZ - 0.07], group);
    const gp = new THREE.Mesh(new THREE.PlaneGeometry(w, ceilY - 0.22), glass);
    gp.position.set((a + b) * 0.5, (ceilY + 0.22) * 0.5, frontZ);
    group.add(gp);
    for (let i = 0; i <= mullions; i++) box(0.06, ceilY, 0.1, alu, [a + (i * w) / mullions - 0.03, 0, frontZ - 0.05], group);
    box(w, 0.08, 0.12, alu, [a, ceilY - 0.08, frontZ - 0.06], group);
  };

  makeBay(
    bays[0]![0],
    bays[0]![1],
    glowMat(
      bayW,
      ceilY,
      (g, w, h) => {
        g.fillStyle = "#5a3d27";
        g.fillRect(0, 0, w, h);
        g.fillStyle = "#2e1f14";
        g.fillRect(0, h * 0.66, w, h * 0.34);
        g.fillStyle = "#c9a477";
        g.fillRect(0, h * 0.64, w, h * 0.025);
      },
      1.0,
    ),
    pbrWood({ color: "#6b4a30", roughness: 0.6, resolution: 128 }),
    pbrWood({ color: "#2e221a", roughness: 0.8, resolution: 64 }),
    4,
  );

  makeBay(
    bays[1]![0],
    bays[1]![1],
    glowMat(
      bayW,
      ceilY,
      (g, w, h) => {
        g.fillStyle = "#cfc4b0";
        g.fillRect(0, 0, w, h);
        g.fillStyle = "#5b3b25";
        g.fillRect(w * 0.36, h * 0.12, w * 0.28, h * 0.88);
      },
      1.2,
    ),
    pbrConcrete({ color: "#c9c2b6", roughness: 0.28, resolution: 128 }),
    pbrPlaster({ color: "#d4d0c8", roughness: 0.8, resolution: 64 }),
    3,
  );

  makeBay(
    bays[2]![0],
    bays[2]![1],
    glowMat(
      bayW,
      ceilY,
      (g, w, h) => {
        g.fillStyle = "#d4d6d2";
        g.fillRect(0, 0, w, h);
        const goods = ["#c8463a", "#d2aa3b", "#3b7fd0", "#59a65a"];
        for (const shelf of [0.38, 0.56, 0.74, 0.92]) {
          g.fillStyle = "#9aa3aa";
          g.fillRect(w * 0.05, h * shelf, w * 0.9, h * 0.015);
          for (let sx = w * 0.06; sx < w * 0.92; sx += w * 0.04) {
            g.fillStyle = goods[Math.floor(rand() * goods.length)]!;
            g.fillRect(sx, h * shelf - h * 0.08, w * 0.025, h * 0.08);
          }
        }
      },
      1.3,
    ),
    pbrConcrete({ color: "#d2d2ce", roughness: 0.4, resolution: 128 }),
    pbrPlaster({ color: "#d8d8d4", roughness: 0.8, resolution: 64 }),
    5,
  );

  const [lx0, lx1] = bays[1]!;
  const canopyZ = 3.2;
  const canopyY = 3.3;
  box(lx1 - lx0 + 0.8, 0.22, canopyZ - faceZ, pbrPaintedMetal({ color: "#c8c9c7", roughness: 0.4, metalness: 0.5, resolution: 128 }), [lx0 - 0.4, canopyY, faceZ], group);
  const downGeo = new THREE.CircleGeometry(0.07, 16).rotateX(Math.PI / 2);
  for (let x = lx0; x <= lx1; x += 1.2) {
    const d = new THREE.Mesh(downGeo, lightsMat);
    d.position.set(x, canopyY - 0.002, canopyZ - 0.6);
    group.add(d);
  }

  const tactile = pbrPlastic({ color: "#d4a628", roughness: 0.6, resolution: 64 });
  box(width, 0.006, 0.3, tactile, [x0, 0, 3.35], group);

  const steel = pbrMetal({ color: "#c2c5c8", roughness: 0.25, metalness: 0.94, resolution: 128 });
  for (let x = lx0 - 0.2; x <= lx1 + 0.2; x += 1.25) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.8, 12), steel);
    post.position.set(x, 0.4, 4.3);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), steel);
    cap.position.set(x, 0.8, 4.3);
    group.add(post, cap);
  }

  const hedgeMat = pbrFabric({ color: "#325228", roughness: 0.85, resolution: 128 });
  const moundGeo = new THREE.SphereGeometry(1, 14, 10);
  for (const [pa, pb] of [
    [x0 + 1, lx0 - 1.2],
    [lx1 + 1.2, x1 - 1],
  ] as const) {
    if (pb - pa < 1.2) continue;
    box(pb - pa, 0.45, 0.6, granite, [pa, 0, 4.0], group);
    for (let sx = pa + 0.2; sx <= pb - 0.2; sx += 0.34) {
      const m = new THREE.Mesh(moundGeo, hedgeMat);
      m.scale.set(0.42 + rand() * 0.06, 0.2 + rand() * 0.04, 0.32);
      m.position.set(sx, 0.5, 4.3);
      group.add(m);
    }
  }

  shadowed(group);

  if (opts.porch) {
    const porchH = 2.7;
    const porchZ = 2.45;
    const porchDepth = porchZ - frontZ;
    const porchW = Math.min(3.6, Math.max(2.2, (lx1 - lx0) * 0.72));
    const midX = (lx0 + lx1) * 0.5;
    const px0 = midX - porchW * 0.5;
    const px1 = midX + porchW * 0.5;
    const leafW = Math.min(0.95, porchW * 0.28);

    const porch = new THREE.Group();
    porch.name = "EntrancePorch";
    const frameMat = pbrMetal({ color: "#b0b5ba", roughness: 0.3, metalness: 0.88, resolution: 128 });
    const sensorMat = pbrPlastic({ color: "#2c2e32", roughness: 0.45, resolution: 64 });
    const matTexMat = pbrFabric({ color: "#34373c", roughness: 0.9, resolution: 64 });

    const addFrontPane = (xStart: number, paneW: number) => {
      if (paneW <= 0.02) return;
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(paneW, porchH), glass);
      pane.position.set(xStart + paneW * 0.5, porchH * 0.5, porchZ);
      porch.add(pane);
    };
    addFrontPane(px0, midX - leafW - px0);
    addFrontPane(midX + leafW, px1 - (midX + leafW));

    for (const [lx, side] of [
      [midX - leafW, -1],
      [midX + 0.05, 1],
    ] as const) {
      addFrontPane(lx, leafW - 0.05);
      for (const edgeX of [lx, lx + leafW - 0.09]) {
        box(0.04, porchH, 0.05, frameMat, [edgeX, 0, porchZ - 0.025], porch);
      }
      box(
        0.03,
        0.85,
        0.04,
        frameMat,
        [side < 0 ? lx + leafW - 0.14 : lx + 0.06, 0.65, porchZ + 0.015],
        porch,
      );
    }

    for (const sx of [px0, px1]) {
      const sideGlass = new THREE.Mesh(new THREE.PlaneGeometry(porchDepth, porchH), glass);
      sideGlass.rotation.y = Math.PI * 0.5;
      sideGlass.position.set(sx, porchH * 0.5, frontZ + porchDepth * 0.5);
      porch.add(sideGlass);
      box(0.06, porchH, 0.06, frameMat, [sx - 0.03, 0, porchZ - 0.03], porch);
    }

    box(porchW + 0.1, 0.14, porchDepth + 0.06, frameMat, [px0 - 0.05, porchH, frontZ], porch);
    box(porchW, 0.05, 0.05, frameMat, [px0, porchH - 0.05, porchZ - 0.03], porch);
    box(0.28, 0.065, 0.075, sensorMat, [midX - 0.14, porchH - 0.12, porchZ + 0.015], porch);
    box(porchW - 0.2, 0.015, porchDepth - 0.12, matTexMat, [px0 + 0.1, 0.002, frontZ + 0.06], porch);

    group.add(shadowed(porch));
  }

  if (opts.postBox) {
    const postBox = new THREE.Group();
    postBox.name = "PostBox";
    const postStandMat = pbrPaintedMetal({ color: "#32353a", roughness: 0.48, metalness: 0.4, resolution: 64 });
    const redBoxMat = pbrPaintedMetal({ color: "#b82c24", roughness: 0.38, metalness: 0.2, resolution: 128 });
    const slotMat = pbrPlastic({ color: "#28282c", roughness: 0.5, resolution: 64 });

    box(0.12, 0.6, 0.12, postStandMat, [-0.06, 0, -0.06], postBox);
    box(0.42, 0.62, 0.36, redBoxMat, [-0.21, 0.6, -0.18], postBox);
    box(0.46, 0.05, 0.4, redBoxMat, [-0.23, 1.22, -0.2], postBox);
    box(0.26, 0.03, 0.015, slotMat, [-0.13, 1.08, 0.18], postBox);

    const postX = Math.max(x0 + 0.75, lx0 - 0.85);
    postBox.position.set(postX, 0, 3.95);
    group.add(shadowed(postBox));
  }

  return {
    group,
    dispose: () => disposeObject3D(group, ownedTextures),
  };
}

export interface GarbagePointOptions {
  bagCount?: number;
  crowNetColor?: string;
  seed?: number;
}

export interface GarbagePointHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createGarbagePoint(opts: GarbagePointOptions = {}): GarbagePointHandle {
  const count = Math.max(2, Math.round(opts.bagCount ?? 7));
  const seed = opts.seed ?? 1;
  const rand = createRng(seed);
  const ownedTextures = new Set<THREE.Texture>();

  const g = new THREE.Group();
  g.name = "GarbagePoint";

  const bagMats = ["#cfd2cc", "#c4c9bc", "#d4cca4"].slice(0, Math.min(count, 3)).map(
    (color) =>
      new THREE.MeshStandardMaterial({
        color,
        roughness: 0.45,
        transparent: true,
        opacity: 0.92,
      }),
  );

  for (let i = 0; i < count; i++) {
    const geo = new THREE.SphereGeometry(0.22, 18, 12);
    const pos = geo.getAttribute("position") as THREE.BufferAttribute;
    const phase = rand() * 10;
    let minY = Infinity;
    for (let v = 0; v < pos.count; v++) {
      const x = pos.getX(v);
      const y = pos.getY(v);
      const z = pos.getZ(v);
      const k =
        1 +
        0.1 * Math.sin(x * 23 + phase) * Math.sin(z * 19 - phase) +
        0.07 * Math.sin(y * 31 + phase * 2) -
        (y < -0.12 ? (0.25 * (-0.12 - y)) / 0.1 : 0);
      const ny = y * k;
      if (ny < minY) minY = ny;
      pos.setXYZ(v, x * k, ny, z * k);
    }
    geo.translate(0, -minY, 0);
    geo.computeVertexNormals();

    const mat = bagMats[i % bagMats.length]!;
    const bag = new THREE.Mesh(geo, mat);
    const sx = 1 + rand() * 0.3;
    const sy = 0.8 + rand() * 0.25;
    const sz = 0.9 + rand() * 0.2;
    bag.scale.set(sx, sy, sz);
    const tier = i >= Math.ceil(count * 0.57) ? 1 : 0;
    bag.position.set(
      (i % 4) * 0.38 - 0.57 + rand() * 0.08,
      tier * 0.19,
      tier ? 0.02 : (i % 2) * 0.16 - 0.08,
    );
    bag.rotation.y = rand() * Math.PI * 2;
    g.add(bag);

    const knot = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.09, 6), mat);
    knot.position.set(bag.position.x, bag.position.y + 0.41 * sy, bag.position.z);
    g.add(knot);
  }

  const netTex = cachedCanvasTexture(`urban:garbage-net:${opts.crowNetColor ?? "#26689e"}`, () =>
    createCanvasTexture(
      1,
      1,
      (c, w, h) => {
        c.clearRect(0, 0, w, h);
        c.strokeStyle = opts.crowNetColor ?? "#26689e";
        c.lineWidth = Math.max(1.5, w / 95);
        for (let k = -20; k <= 20; k++) {
          c.beginPath();
          c.moveTo((k * w) / 10, 0);
          c.lineTo((k * w) / 10 + h, h);
          c.moveTo((k * w) / 10, 0);
          c.lineTo((k * w) / 10 - h, h);
          c.stroke();
        }
      },
      { pxPerM: 256, maxPx: 256, repeat: [7, 3] },
    ),
  );
  const net = new THREE.Mesh(
    new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2),
    new THREE.MeshStandardMaterial({
      map: netTex,
      alphaTest: 0.3,
      roughness: 0.8,
      side: THREE.DoubleSide,
    }),
  );
  net.scale.set(1.05, 0.62, 0.48);
  g.add(net);

  shadowed(g);

  return {
    group: g,
    dispose: () => disposeObject3D(g, ownedTextures),
  };
}

export interface NightSkylineOptions {
  spanX?: number;
  spanZ?: number;
  baseY?: number;
  blockSpacing?: number;
  seed?: number;
}

export interface NightSkylineHandle {
  group: THREE.Group;
  update: (t: number) => void;
  dispose: () => void;
}

function createGlowDotsMesh(
  dots: readonly { p: THREE.Vector3; size: number; color: THREE.Color }[],
  name: string,
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      name,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `
varying vec2 vQ;
varying vec3 vC;
void main() {
  vQ = position.xy;
  vC = instanceColor;
  vec4 c = modelViewMatrix * vec4(instanceMatrix[3].xyz, 1.0);
  c.xy += position.xy * length(instanceMatrix[0].xyz);
  gl_Position = projectionMatrix * c;
}`,
      fragmentShader: `
varying vec2 vQ;
varying vec3 vC;
void main() {
  float r = length(vQ);
  float core = 1.0 - smoothstep(0.1, 0.2, r);
  float halo = pow(max(0.0, 1.0 - r), 3.0) * 0.16;
  gl_FragColor = vec4(vC * (core + halo), 1.0);
}`,
    }),
    Math.max(1, dots.length),
  );
  mesh.count = dots.length;
  const m = new THREE.Matrix4();
  dots.forEach((d, i) => {
    mesh.setMatrixAt(i, m.makeScale(d.size, d.size, d.size).setPosition(d.p));
    mesh.setColorAt(i, d.color);
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  return mesh;
}

export function createNightSkyline(opts: NightSkylineOptions = {}): NightSkylineHandle {
  const spanX = Math.max(60, opts.spanX ?? 320);
  const spanZ = Math.max(60, opts.spanZ ?? 320);
  const baseY = opts.baseY ?? 0;
  const step = Math.max(14, opts.blockSpacing ?? 22);
  const seed = opts.seed ?? 77;
  const next = createRng(seed);
  const ownedTextures = new Set<THREE.Texture>();

  const group = new THREE.Group();
  group.name = "NightSkyline";

  const uBaseY = { value: baseY };
  const walls = new THREE.MeshStandardMaterial({ name: "TownWalls", color: "#b9b0a2", roughness: 0.9 });
  addMaterialHook(walls, {
    id: `night-skyline-walls-${seed}`,
    key: "night-skyline-walls",
    uniforms: { uBaseY },
    onBeforeCompile: (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          "#include <common>\nvarying vec3 vTown;\nvarying vec3 vFace;\nvarying float vHome;\nvarying float vTop;",
        )
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
  vec4 town = instanceMatrix * vec4(position, 1.0);
  vTown = town.xyz;
  vFace = normalize(mat3(instanceMatrix) * normal);
  vHome = fract(instanceMatrix[3].x * 0.173 + instanceMatrix[3].z * 0.317);
  vTop = instanceMatrix[3].y + length(instanceMatrix[1].xyz);`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>\nuniform float uBaseY;\nvarying vec3 vTown;\nvarying vec3 vFace;\nvarying float vHome;\nvarying float vTop;\n${GLSL_CHUNKS.pcgHash}`,
        )
        .replace(
          "#include <emissivemap_fragment>",
          `#include <emissivemap_fragment>
{
  float side = 1.0 - step(0.5, vFace.y);
  vec3 tangent = normalize(vec3(-vFace.z, 0.0, vFace.x) + vec3(1e-4, 0.0, 0.0));
  vec2 wall = vec2(dot(vTown, tangent), vTown.y - uBaseY);
  vec2 cell = vec2(2.4 + 0.9 * vHome, 3.1);
  vec2 id = floor(wall / cell);
  vec2 q = fract(wall / cell) - 0.5;
  float wSeed = fsHash12(id + floor(vHome * 91.0) + floor(vFace.xz * 7.0));
  vec2 edge = abs(q) - vec2(0.2 + 0.08 * vHome, 0.24);
  float pane = (1.0 - smoothstep(-0.02, 0.02, max(edge.x, edge.y))) * side * step(wall.y, vTop - uBaseY - 0.6);
  float on = step(0.6, wSeed);
  float bars = 1.0 - 0.75 * max(1.0 - smoothstep(0.0, 0.02, abs(q.x)), 1.0 - smoothstep(0.0, 0.015, abs(q.y + 0.05)));
  vec3 lamp = mix(vec3(1.0, 0.56, 0.2), vec3(0.72, 0.86, 1.0), step(0.91, wSeed));
  diffuseColor.rgb *= mix(vec3(0.75, 0.62, 0.5), vec3(1.15, 1.1, 1.05), vHome);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.015, 0.02, 0.03), pane);
  totalEmissiveRadiance += lamp * pane * on * bars * (0.5 + 2.0 * fract(wSeed * 17.0));
  float roof = step(0.5, vFace.y);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.22, 0.2, 0.19), roof);
}`,
        );
    },
  });

  const aveX = 0;
  const aveHalf = 10;
  const homes: { x: number; z: number; w: number; d: number; h: number }[] = [];
  for (let x = -spanX * 0.5; x < spanX * 0.5; x += step) {
    for (let z = -spanZ * 0.5; z < spanZ * 0.5; z += step) {
      if (Math.abs(x - aveX) < aveHalf + 6 || next() < 0.15) continue;
      const tall = next() < 0.16 ? 10 : 0;
      homes.push({
        x: x + (next() - 0.5) * 4,
        z: z + (next() - 0.5) * 4,
        w: 8 + next() * 7,
        d: 8 + next() * 6,
        h: 6 + next() * 8 + tall,
      });
    }
  }

  const unitBox = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const townMesh = new THREE.InstancedMesh(unitBox, walls, Math.max(1, homes.length));
  townMesh.count = homes.length;
  const m = new THREE.Matrix4();
  homes.forEach((h, i) => townMesh.setMatrixAt(i, m.makeScale(h.w, h.h, h.d).setPosition(h.x, baseY, h.z)));
  townMesh.instanceMatrix.needsUpdate = true;
  townMesh.name = "SkylineBuildings";

  const tops = homes.flatMap((h) =>
    Array.from({ length: 2 }, () => ({
      x: h.x + (next() - 0.5) * h.w * 0.65,
      z: h.z + (next() - 0.5) * h.d * 0.65,
      y: baseY + h.h,
      w: 0.8 + next() * 2.0,
      d: 0.8 + next() * 1.5,
      h: 0.5 + next() * 1.4,
    })),
  );
  const hutsMesh = new THREE.InstancedMesh(
    unitBox,
    new THREE.MeshStandardMaterial({ name: "RoofClutter", color: "#6c675f", roughness: 0.85 }),
    Math.max(1, tops.length),
  );
  hutsMesh.count = tops.length;
  tops.forEach((t, i) => hutsMesh.setMatrixAt(i, m.makeScale(t.w, t.h, t.d).setPosition(t.x, t.y, t.z)));
  hutsMesh.instanceMatrix.needsUpdate = true;
  hutsMesh.name = "RoofClutter";
  group.add(townMesh, hutsMesh);

  const lamps: THREE.Vector3[] = [];
  for (let z = spanZ * 0.45; z > -spanZ * 0.45; z -= 24) {
    for (const s of [-1, 1] as const) lamps.push(new THREE.Vector3(aveX + s * (aveHalf - 1.5), baseY + 6.2, z + s * 6));
  }

  const lampTex = markOwnedTexture(
    createCanvasTexture(
      1,
      1,
      (c, w, h) => {
      c.fillStyle = "#181818";
      c.fillRect(0, 0, w, h);
      c.globalCompositeOperation = "lighter";
      for (const lp of lamps) {
        const lx = ((lp.x + spanX * 0.5) / spanX) * w;
        const ly = ((lp.z + spanZ * 0.5) / spanZ) * h;
        const rad = (15 / spanX) * w;
        const grad = c.createRadialGradient(lx, ly, 0, lx, ly, rad);
        grad.addColorStop(0, "rgba(255,150,62,0.55)");
        grad.addColorStop(0.5, "rgba(200,104,38,0.2)");
        grad.addColorStop(1, "rgba(0,0,0,0)");
        c.fillStyle = grad;
        c.fillRect(lx - rad, ly - rad, 2 * rad, 2 * rad);
      }
      c.globalCompositeOperation = "source-over";
    },
    { pxPerM: 256, maxPx: 512 },
  ),
  );
  ownedTextures.add(lampTex);

  const floorMat = new THREE.MeshStandardMaterial({
    name: "NightStreets",
    color: "#3f3e3b",
    emissive: "#ffffff",
    emissiveMap: lampTex,
    emissiveIntensity: 0.75,
    roughness: 0.85,
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(spanX, spanZ).rotateX(-Math.PI / 2), floorMat);
  floor.position.y = baseY;
  floor.name = "NightStreets";
  group.add(floor);

  const carDots: { p: THREE.Vector3; size: number; color: THREE.Color }[] = [];
  const carSpecs: { x: number; y: number; z0: number; speed: number; size: number }[] = [];
  for (let i = 0; i < 24; i++) {
    const away = next() < 0.5;
    const cx = aveX + (away ? 1 : -1) * (2 + 4 * Math.floor(next() * 2) * 0.8);
    const cz = (next() - 0.5) * spanZ * 0.9;
    const speed = (away ? 1 : -1) * (10 + next() * 6);
    const size = away ? 0.28 : 0.42;
    const color = away ? new THREE.Color(4, 0.35, 0.12) : new THREE.Color(4, 3.6, 3.0);
    for (const s of [-0.65, 0.65]) {
      carDots.push({
        p: new THREE.Vector3(cx + s, baseY + 0.75, cz),
        size,
        color,
      });
      carSpecs.push({ x: cx + s, y: baseY + 0.75, z0: cz, speed, size });
    }
  }
  const lampCount = lamps.length;
  const glow = createGlowDotsMesh(
    [...lamps.map((p) => ({ p, size: 0.7, color: new THREE.Color(4, 2.4, 1.0) })), ...carDots],
    "SkylineLights",
  );
  group.add(glow);

  const zSpan = spanZ * 0.9;
  const zHalf = zSpan * 0.5;
  const mCar = new THREE.Matrix4();
  const update = (t: number) => {
    const elapsed = Number.isFinite(t) ? t : 0;
    for (let i = 0; i < carSpecs.length; i++) {
      const c = carSpecs[i]!;
      const raw = c.z0 + c.speed * elapsed;
      const z = (((raw + zHalf) % zSpan) + zSpan) % zSpan - zHalf;
      mCar.makeScale(c.size, c.size, c.size).setPosition(c.x, c.y, z);
      glow.setMatrixAt(lampCount + i, mCar);
    }
    glow.instanceMatrix.needsUpdate = true;
  };
  update(0);

  return {
    group,
    update,
    dispose: () => disposeObject3D(group, ownedTextures),
  };
}

export interface ColonialBarracksOptions {
  length?: number;
  depth?: number;
  storeys?: number;
  storeyHeight?: number;
  bays?: number;
  wallColor?: THREE.ColorRepresentation;
  roofColor?: THREE.ColorRepresentation;
}

export interface ColonialBarracksHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createColonialBarracks(opts: ColonialBarracksOptions = {}): ColonialBarracksHandle {
  const long = Math.max(12, opts.length ?? 48);
  const deep = Math.max(8, opts.depth ?? 13);
  const storeys = Math.max(1, Math.round(opts.storeys ?? 3));
  const storey = Math.max(2.6, opts.storeyHeight ?? 3.7);
  const bays = Math.max(6, Math.round(opts.bays ?? 16));
  const high = storey * storeys;

  const b = new MeshBatch();
  b.box("wall", long, high, deep, 0, 0.6, 0);
  b.box("wall", long + 0.6, 0.6, deep + 0.6, 0, 0, 0);

  for (const side of [1, -1] as const) {
    for (let s = 0; s < storeys; s++) {
      const y = 0.6 + s * storey;
      for (let i = 0; i < bays; i++) {
        const x = -long / 2 + (long / bays) * (i + 0.5);
        const z = (side * deep) / 2;
        b.box("trim", 1.55, 2.35, 0.16, x, y + 0.675, z);
        b.box("glass", 1.22, 2.02, 0.1, x, y + 0.84, z + side * 0.06);
        b.box("trim", 1.22, 0.07, 0.1, x, y + 1.815, z + side * 0.085);
        b.box("trim", 0.07, 2.02, 0.1, x, y + 0.84, z + side * 0.085);
      }
    }
  }

  const porch = deep / 2 + 3;
  for (let s = 0; s <= storeys; s++) b.box("trim", long, 0.22, 3.1, 0, 0.5 + s * storey, deep / 2 + 1.55);
  for (let s = 0; s < storeys; s++) {
    const y = 0.7 + s * storey;
    const cols = Math.max(3, Math.round(bays / 2));
    for (let i = 0; i <= cols; i++) {
      b.box("trim", 0.24, storey, 0.24, -long / 2 + 0.2 + ((long - 0.4) / cols) * i, y, porch);
    }
    for (const h of [0.35, 0.7, 1.05]) b.box("trim", long, 0.06, 0.06, 0, y + h, porch);
  }

  const eave = 0.6 + high + 0.1;
  const X = long / 2 + 0.9;
  const Z = deep / 2 + 1;
  const front = deep / 2 + 3.7;
  const R = Math.max(2, X - 7);
  const top = 4.4;
  const tri = [
    [-X, 0, front],
    [X, 0, front],
    [R, top, 0],
    [-X, 0, front],
    [R, top, 0],
    [-R, top, 0],
    [X, 0, -Z],
    [-X, 0, -Z],
    [-R, top, 0],
    [X, 0, -Z],
    [-R, top, 0],
    [R, top, 0],
    [X, 0, front],
    [X, 0, -Z],
    [R, top, 0],
    [-X, 0, -Z],
    [-X, 0, front],
    [-R, top, 0],
  ];
  const hip = new THREE.BufferGeometry();
  hip.setAttribute("position", new THREE.Float32BufferAttribute(tri.flat(), 3));
  hip.computeVertexNormals();
  b.take("roof", hip, 0, eave, 0);
  for (const x of [-long * 0.28, 0, long * 0.28]) b.box("wall", 1.5, 3.2, 1.1, x, eave + top - 2.2, -0.8);

  const materials: Record<string, THREE.Material> = {
    wall: pbrPlaster({ color: opts.wallColor ?? "#d2cfc5", roughness: 0.75, resolution: 128 }),
    trim: pbrPlaster({ color: "#d6d4ce", roughness: 0.62, resolution: 128 }),
    glass: pbrMetal({ color: "#283642", roughness: 0.16, metalness: 0.25, resolution: 64 }),
    roof: pbrPlaster({ color: opts.roofColor ?? "#7d4534", roughness: 0.82, resolution: 128 }),
  };

  const group = new THREE.Group();
  group.name = "ColonialBarracks";
  group.add(...b.meshes(materials, "Barracks"));

  return {
    group,
    dispose: () => disposeObject3D(group),
  };
}

export interface RooftopPergolaOptions {
  halfWidth?: number;
  backZ?: number;
  frontZ?: number;
  parapetHeight?: number;
  pergolaHeight?: number;
  seed?: number;
}

export interface RooftopPergolaHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createRooftopPergola(opts: RooftopPergolaOptions = {}): RooftopPergolaHandle {
  const half = Math.max(3.5, opts.halfWidth ?? 7.6);
  const back = opts.backZ ?? -8;
  const front = opts.frontZ ?? 8.5;
  const rise = Math.max(0.8, opts.parapetHeight ?? 1.25);
  const top = Math.max(2.2, opts.pergolaHeight ?? 3.05);
  const seed = opts.seed ?? 12;

  const group = new THREE.Group();
  group.name = "RooftopPergola";

  const floorMat = pbrConcrete({ color: "#9c6448", roughness: 0.72, repeat: [4, 4], resolution: 256, seed });
  const floorGeo = new THREE.PlaneGeometry(half * 2, front - back).rotateX(-Math.PI / 2).translate(0, 0, (front + back) * 0.5);
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.receiveShadow = true;
  group.add(floor);

  const wallMat = pbrPlaster({ color: "#d4c8b6", roughness: 0.85, resolution: 256, seed });
  const capMat = pbrConcrete({ color: "#cbc0ae", roughness: 0.78, resolution: 128 });
  const woodMat = pbrWood({ color: "#7d5b3e", roughness: 0.68, resolution: 256, seed });
  const thick = 0.26;

  const addSlab = (m: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 2, 0.015), m);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  };

  addSlab(wallMat, half * 2 + thick * 2, rise, thick, 0, rise / 2, back - thick / 2);
  addSlab(wallMat, half * 2 + thick * 2, rise, thick, 0, rise / 2, front + thick / 2);
  for (const s of [-1, 1] as const) {
    addSlab(wallMat, thick, rise, front - back, s * (half + thick / 2), rise / 2, (front + back) / 2);
    addSlab(capMat, thick + 0.12, 0.09, front - back - 0.12, s * (half + thick / 2), rise + 0.045, (front + back) / 2);
  }
  addSlab(capMat, half * 2 + thick * 2 + 0.12, 0.09, thick + 0.12, 0, rise + 0.045, back - thick / 2);
  addSlab(capMat, half * 2 + thick * 2 + 0.12, 0.09, thick + 0.12, 0, rise + 0.045, front + thick / 2);

  const postX = half * 0.36;
  const postZ = front * 0.32;
  const posts: [number, number][] = [
    [-postX, postZ],
    [postX, postZ],
    ...[back + 0.45, 0.4, front - 0.5].flatMap((z) => [
      [-half + 0.42, z] as [number, number],
      [half - 0.42, z] as [number, number],
    ]),
  ];
  for (const [px, pz] of posts) {
    addSlab(wallMat, 0.56, 0.5, 0.56, px, 0.25, pz);
    addSlab(capMat, 0.64, 0.07, 0.64, px, 0.5, pz);
    addSlab(woodMat, 0.14, top - 0.28, 0.14, px, 0.4 + (top - 0.28) * 0.5, pz);
  }

  const corner = (sx: number, z: number) => new THREE.Vector3(sx * (half - 0.42), top, z);
  const hang = (a: THREE.Vector3, b: THREE.Vector3, sag: number, u: number) =>
    a.clone().lerp(b, u).add(new THREE.Vector3(0, -4 * sag * u * (1 - u), 0));

  const spans: [THREE.Vector3, THREE.Vector3, number][] = [];
  for (const s of [-1, 1] as const) {
    const mid = new THREE.Vector3(s * postX, top, postZ);
    spans.push(
      [corner(s, back + 0.45), mid, 0.5],
      [mid, corner(s, front - 0.5), 0.45],
      [corner(s, back + 0.45), corner(s, 0.4), 0.5],
      [corner(s, 0.4), corner(s, front - 0.5), 0.5],
    );
  }
  spans.push([corner(-1, back + 0.45), corner(1, back + 0.45), 0.6]);

  const lamps: THREE.Vector3[] = [];
  const cableMat = pbrPaintedMetal({ color: "#282a2e", roughness: 0.7, resolution: 64 });
  for (const [a, c, sag] of spans) {
    const line = new THREE.CatmullRomCurve3(Array.from({ length: 13 }, (_, i) => hang(a, c, sag, i / 12)));
    const tube = new THREE.Mesh(new THREE.TubeGeometry(line, 28, 0.007, 5), cableMat);
    tube.name = "PergolaLightString";
    group.add(tube);
    const n = Math.max(2, Math.round(a.distanceTo(c) / 0.65));
    for (let i = 1; i < n; i++) lamps.push(hang(a, c, sag, i / n).add(new THREE.Vector3(0, -0.055, 0)));
  }

  const bulbGeo = new THREE.LatheGeometry(
    [
      [0, -0.085],
      [0.02, -0.082],
      [0.036, -0.066],
      [0.042, -0.045],
      [0.036, -0.02],
      [0.02, 0],
      [0.016, 0.008],
    ].map(([r, y]) => new THREE.Vector2(r, y)),
    12,
  );
  const socketGeo = new THREE.CylinderGeometry(0.017, 0.019, 0.05, 10).translate(0, 0.03, 0);
  const warm = new THREE.Color(1, 0.62, 0.27);
  const bulbs = new THREE.InstancedMesh(
    bulbGeo,
    new THREE.MeshBasicMaterial({ name: "EdisonBulbs", color: warm.clone().multiplyScalar(12) }),
    Math.max(1, lamps.length),
  );
  const sockets = new THREE.InstancedMesh(socketGeo, cableMat, Math.max(1, lamps.length));
  const m = new THREE.Matrix4();
  lamps.forEach((l, i) => {
    bulbs.setMatrixAt(i, m.makeTranslation(l));
    sockets.setMatrixAt(i, m);
  });
  bulbs.instanceMatrix.needsUpdate = true;
  sockets.instanceMatrix.needsUpdate = true;
  const halo = createGlowDotsMesh(
    lamps.map((l) => ({ p: l.clone().add(new THREE.Vector3(0, -0.045, 0)), size: 0.28, color: warm.clone().multiplyScalar(2.4) })),
    "PergolaBulbGlow",
  );
  group.add(bulbs, sockets, halo);

  const buffet = createPleatedTableclothMeshes({ width: 0.95, length: 4.4, height: 0.84, color: "#d2cec4", seed: 4 });
  buffet.position.set(-half * 0.55, 0, front * 0.45);
  group.add(buffet);

  return {
    group,
    dispose: () => disposeObject3D(group),
  };
}

export type PhotoFacadeStyle =
  | "concrete-condo"
  | "glass-tower"
  | "beige-office"
  | "east-asia-commercial";

interface PhotoFacadeSpec {
  texture: BundledTextureName;
  nativeFloors: number;
  cropVMin: number;
  cropVMax: number;
  sideColor: string;
  sideRoughness: number;
  sideMetalness: number;
  facadeRoughness: number;
  facadeMetalness: number;
  clearcoat: number;
  clearcoatRoughness: number;
  wallColor: string;
  spandrelColor: string;
  windowColor: string;
  accentColor: string;
}

const PHOTO_FACADE_SPECS: Readonly<Record<PhotoFacadeStyle, PhotoFacadeSpec>> = {
  "concrete-condo": {
    texture: "facade_b",
    nativeFloors: 7,
    cropVMin: 0.12,
    cropVMax: 0.96,
    sideColor: "#9a9d9e",
    sideRoughness: 0.86,
    sideMetalness: 0.04,
    facadeRoughness: 0.78,
    facadeMetalness: 0.06,
    clearcoat: 0.08,
    clearcoatRoughness: 0.42,
    wallColor: "#969896",
    spandrelColor: "#7e8284",
    windowColor: "#505c66",
    accentColor: "#b8bec2",
  },
  "glass-tower": {
    texture: "facade_d",
    nativeFloors: 7,
    cropVMin: 0.22,
    cropVMax: 0.965,
    sideColor: "#42464c",
    sideRoughness: 0.42,
    sideMetalness: 0.22,
    facadeRoughness: 0.28,
    facadeMetalness: 0.24,
    clearcoat: 0.55,
    clearcoatRoughness: 0.16,
    wallColor: "#42464c",
    spandrelColor: "#54585e",
    windowColor: "#6e889c",
    accentColor: "#aeb4ba",
  },
  "beige-office": {
    texture: "facade_a",
    nativeFloors: 6,
    cropVMin: 0.19,
    cropVMax: 0.97,
    sideColor: "#b5afa3",
    sideRoughness: 0.82,
    sideMetalness: 0.04,
    facadeRoughness: 0.64,
    facadeMetalness: 0.08,
    clearcoat: 0.16,
    clearcoatRoughness: 0.34,
    wallColor: "#b8ae9e",
    spandrelColor: "#a29888",
    windowColor: "#66747e",
    accentColor: "#c8c4bc",
  },
  "east-asia-commercial": {
    texture: "facade_c",
    nativeFloors: 6,
    cropVMin: 0,
    cropVMax: 1,
    sideColor: "#b4b6b2",
    sideRoughness: 0.8,
    sideMetalness: 0.05,
    facadeRoughness: 0.6,
    facadeMetalness: 0.1,
    clearcoat: 0.2,
    clearcoatRoughness: 0.3,
    wallColor: "#c2c4be",
    spandrelColor: "#8e9498",
    windowColor: "#526470",
    accentColor: "#c85840",
  },
};

const DEFAULT_SKYLINE_STYLES: readonly PhotoFacadeStyle[] = [
  "concrete-condo",
  "glass-tower",
  "beige-office",
];

function createFallbackFacadeTexture(
  style: PhotoFacadeStyle,
  spec: PhotoFacadeSpec,
  seed: number,
): THREE.CanvasTexture {
  return cachedCanvasTexture(`urban:facade:${style}:${seed}`, () => {
    const rand = createRng(seed * 31 + style.length * 17);
    const tex = createCanvasTexture(
      8,
      14,
      (ctx, w, h) => {
        ctx.fillStyle = spec.wallColor;
        ctx.fillRect(0, 0, w, h);

        const upperFloors = spec.nativeFloors;
        const topPadY = (1 - spec.cropVMax) * h;
        const groundH = spec.cropVMin * h;
        const upperSpanH = Math.max(1, h - topPadY - groundH);
        const stepY = upperSpanH / upperFloors;
        const cols = style === "glass-tower" ? 8 : style === "concrete-condo" ? 4 : 6;
        const colW = (w * 0.9) / cols;
        const leftX = w * 0.05;

        for (let f = 0; f < upperFloors; f++) {
          const fy = topPadY + f * stepY;
          ctx.fillStyle = spec.spandrelColor;
          ctx.fillRect(0, fy, w, stepY * 0.28);

          for (let c = 0; c < cols; c++) {
            const wx = leftX + c * colW + colW * 0.06;
            const ww = colW * 0.88;
            const wy = fy + stepY * 0.28;
            const wh = stepY * 0.66;
            ctx.fillStyle = spec.windowColor;
            ctx.fillRect(wx, wy, ww, wh);

            if (rand() < 0.35) {
              ctx.fillStyle = "rgba(210, 222, 232, 0.22)";
              ctx.fillRect(wx + 2, wy + 2, ww * 0.45, wh - 4);
            }
            if (style === "concrete-condo") {
              ctx.fillStyle = spec.accentColor;
              ctx.fillRect(wx - 2, wy + wh * 0.46, ww + 4, wh * 0.54);
            } else {
              ctx.strokeStyle = spec.accentColor;
              ctx.lineWidth = 2;
              ctx.strokeRect(wx, wy, ww, wh);
            }
          }
        }

        if (groundH > 8) {
          const gy = h - groundH;
          ctx.fillStyle = style === "east-asia-commercial" ? "#3b3e42" : "#54585c";
          ctx.fillRect(0, gy, w, groundH);
          ctx.fillStyle = "#b89c68";
          ctx.fillRect(w * 0.08, gy + groundH * 0.14, w * 0.84, groundH * 0.18);
          ctx.fillStyle = "#788a96";
          ctx.fillRect(w * 0.1, gy + groundH * 0.4, w * 0.8, groundH * 0.58);
        }
      },
      { pxPerM: 64, maxPx: 1024 },
    );
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = 8;
    return tex;
  });
}

function buildTiledFacadeGeometry(
  width: number,
  floors: number,
  floorHeight: number,
  spec: PhotoFacadeSpec,
  cropGroundSignage: boolean,
): THREE.BufferGeometry {
  const quads: THREE.BufferGeometry[] = [];
  let remaining = floors;
  let yCursor = 0;
  let bandIdx = 0;

  while (remaining > 0) {
    const chunk = Math.min(remaining, spec.nativeFloors);
    const bandH = chunk * floorHeight;
    const useFullBottom = !cropGroundSignage && bandIdx === 0;
    const vBottom = useFullBottom ? 0 : spec.cropVMin;
    const vFullTop = useFullBottom ? 1 : spec.cropVMax;
    const vTop = vBottom + (chunk / spec.nativeFloors) * (vFullTop - vBottom);

    const raw = new THREE.PlaneGeometry(width, bandH);
    const g = raw.toNonIndexed();
    raw.dispose();
    const uv = g.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) {
      const rawV = uv.getY(i);
      uv.setY(i, vBottom + rawV * (vTop - vBottom));
    }
    g.translate(0, yCursor + bandH * 0.5, 0);
    quads.push(g);

    yCursor += bandH;
    remaining -= chunk;
    bandIdx++;
  }

  const merged = quads.length === 1 ? quads[0]! : mergeGeometries(quads);
  if (quads.length > 1) {
    for (const q of quads) q.dispose();
  }
  return merged;
}

export interface PhotoFacadeBuildingOptions {
  name?: string;
  style?: PhotoFacadeStyle;
  width?: number;
  depth?: number;
  floors?: number;
  floorHeight?: number;
  groundPlinthHeight?: number;
  cropGroundSignage?: boolean;
  roofKit?: boolean | Omit<RoofKitOptions, "width" | "depth">;
  parapetHeight?: number;
  sideColor?: THREE.ColorRepresentation;
  backFacade?: boolean;
  seed?: number;
}

export interface PhotoFacadeBuildingHandle {
  group: THREE.Group;
  style: PhotoFacadeStyle;
  width: number;
  depth: number;
  height: number;
  floors: number;
  dispose: () => void;
}

export function createPhotoFacadeBuilding(
  opts: PhotoFacadeBuildingOptions = {},
): PhotoFacadeBuildingHandle {
  const style: PhotoFacadeStyle = opts.style ?? "concrete-condo";
  const spec = PHOTO_FACADE_SPECS[style];
  const width = Math.max(4, opts.width ?? 16);
  const depth = Math.max(4, opts.depth ?? 12);
  const floors = Math.max(1, Math.round(opts.floors ?? 6));
  const floorHeight = Math.max(2.4, opts.floorHeight ?? 3.2);
  const cropGroundSignage = opts.cropGroundSignage ?? true;
  const plinthH = Math.max(0, Math.min(floors * floorHeight - 2.0, opts.groundPlinthHeight ?? 0));
  const parapetHeight = Math.max(0.2, opts.parapetHeight ?? 0.7);
  const seed = opts.seed ?? 1;

  const wallH = floors * floorHeight;
  const totalHeight = wallH + parapetHeight;
  const ownedTextures = new Set<THREE.Texture>();
  const disposers: Array<() => void> = [];
  let disposed = false;

  const group = new THREE.Group();
  group.name = opts.name ?? `PhotoFacade-${style}`;

  const sideMat = pbrConcrete({
    color: opts.sideColor ?? spec.sideColor,
    roughness: spec.sideRoughness,
    metalness: spec.sideMetalness,
    repeat: [Math.max(1, Math.round(depth / 4)), Math.max(2, Math.round(floors / 2))],
    resolution: 128,
    seed,
  });
  const copingMat = pbrConcrete({
    color: "#9e9c96",
    roughness: 0.8,
    resolution: 64,
    seed: 1,
  });
  const roofDeckMat = pbrConcrete({
    color: "#6b6964",
    roughness: 0.9,
    repeat: [Math.max(2, Math.round(width / 4)), Math.max(2, Math.round(depth / 4))],
    resolution: 64,
    seed: 1,
  });

  box(width, wallH, depth, sideMat, [-width * 0.5, 0, -depth * 0.5], group);

  const roofDeck = new THREE.Mesh(
    new THREE.PlaneGeometry(width - 0.2, depth - 0.2).rotateX(-Math.PI * 0.5),
    roofDeckMat,
  );
  roofDeck.position.set(0, wallH + 0.015, 0);
  roofDeck.name = "PhotoFacadeRoofDeck";
  group.add(roofDeck);

  const pt = 0.26;
  for (const sz of [-1, 1] as const) {
    box(width, parapetHeight, pt, sideMat, [-width * 0.5, wallH, sz > 0 ? depth * 0.5 - pt : -depth * 0.5], group);
    box(width + 0.12, 0.09, pt + 0.12, copingMat, [-width * 0.5 - 0.06, wallH + parapetHeight, sz > 0 ? depth * 0.5 - pt - 0.06 : -depth * 0.5 - 0.06], group);
  }
  for (const sx of [-1, 1] as const) {
    const sideLen = Math.max(0.2, depth - pt * 2);
    box(pt, parapetHeight, sideLen, sideMat, [sx > 0 ? width * 0.5 - pt : -width * 0.5, wallH, -sideLen * 0.5], group);
    box(pt + 0.12, 0.09, sideLen, copingMat, [sx > 0 ? width * 0.5 - pt - 0.06 : -width * 0.5 - 0.06, wallH + parapetHeight, -sideLen * 0.5], group);
  }

  let initialMap: THREE.Texture;
  const bundled = getBundledTexture(spec.texture);
  if (bundled) {
    initialMap = bundled.clone();
    initialMap.wrapS = THREE.ClampToEdgeWrapping;
    initialMap.wrapT = THREE.ClampToEdgeWrapping;
    initialMap.anisotropy = 8;
    if (bundled.source.version === 0) initialMap.needsUpdate = true;
    ownedTextures.add(initialMap);
  } else {
    initialMap = createFallbackFacadeTexture(style, spec, seed);
  }

  const facadeMat = new THREE.MeshPhysicalMaterial({
    name: `PhotoFacadeMat-${style}`,
    color: "#d4d4d2",
    map: initialMap,
    roughness: spec.facadeRoughness,
    metalness: spec.facadeMetalness,
    clearcoat: spec.clearcoat,
    clearcoatRoughness: spec.clearcoatRoughness,
  });

  if (!bundled) {
    whenBundledTextureReady(spec.texture, (loaded) => {
      if (disposed) return;
      const cloned = loaded.clone();
      cloned.wrapS = THREE.ClampToEdgeWrapping;
      cloned.wrapT = THREE.ClampToEdgeWrapping;
      cloned.anisotropy = 8;
      if (loaded.source.version === 0) cloned.needsUpdate = true;
      ownedTextures.add(cloned);
      facadeMat.map = cloned;
      facadeMat.needsUpdate = true;
    });
  }

  const upperWallH = Math.max(1.0, wallH - plinthH);
  const upperFloors = Math.max(1, Math.round(upperWallH / floorHeight));
  const upperFloorH = upperWallH / upperFloors;
  const frontGeo = buildTiledFacadeGeometry(width, upperFloors, upperFloorH, spec, cropGroundSignage);
  const frontMesh = new THREE.Mesh(frontGeo, facadeMat);
  frontMesh.name = "PhotoFacadeFront";
  frontMesh.position.set(0, plinthH, depth * 0.5 + 0.012);
  frontMesh.receiveShadow = true;
  group.add(frontMesh);

  if (plinthH > 0.05) {
    const plinthGroup = new THREE.Group();
    plinthGroup.name = "PhotoFacadePlinth";
    const plinthMat = pbrConcrete({
      color: style === "glass-tower" ? "#3a3d42" : "#6c6a66",
      roughness: 0.52,
      metalness: 0.1,
      resolution: 64,
    });
    const trimMat = pbrMetal({ color: "#686e74", roughness: 0.35, metalness: 0.8, resolution: 64 });
    const lobbyGlass = new THREE.MeshPhysicalMaterial({
      color: "#36444e",
      roughness: 0.16,
      metalness: 0.2,
      clearcoat: 0.7,
    });
    box(width + 0.08, plinthH, depth + 0.06, plinthMat, [-width * 0.5 - 0.04, 0, -depth * 0.5 - 0.03], plinthGroup);
    box(width + 0.16, 0.14, depth + 0.16, trimMat, [-width * 0.5 - 0.08, plinthH - 0.14, -depth * 0.5 - 0.08], plinthGroup);
    const baySpan = Math.max(2, width - 2.0);
    const bayH = Math.max(1.8, plinthH - 0.65);
    box(baySpan, bayH, 0.05, lobbyGlass, [-baySpan * 0.5, 0.2, depth * 0.5 + 0.015], plinthGroup);
    const piers = Math.max(2, Math.round(baySpan / 3.2));
    for (let i = 0; i <= piers; i++) {
      const px = -baySpan * 0.5 + (i / piers) * baySpan - 0.04;
      box(0.08, bayH, 0.09, trimMat, [px, 0.2, depth * 0.5 + 0.005], plinthGroup);
    }
    group.add(plinthGroup);
  }

  if (opts.backFacade) {
    const backMesh = new THREE.Mesh(frontGeo.clone(), facadeMat);
    backMesh.name = "PhotoFacadeBack";
    backMesh.rotation.y = Math.PI;
    backMesh.position.set(0, plinthH, -depth * 0.5 - 0.012);
    backMesh.receiveShadow = true;
    group.add(backMesh);
  }

  if (opts.roofKit) {
    const rkOpts = typeof opts.roofKit === "object" ? opts.roofKit : {};
    const kit = createRoofKit({
      width: Math.max(4, width - 0.6),
      depth: Math.max(4, depth - 0.6),
      kind: rkOpts.kind ?? "parapet",
      seed,
      ...rkOpts,
    });
    kit.group.position.set(0, wallH + 0.02, Math.max(4, depth - 0.6) * 0.5);
    group.add(kit.group);
    disposers.push(kit.dispose);
  }

  shadowed(group);

  return {
    group,
    style,
    width,
    depth,
    height: totalHeight,
    floors,
    dispose: () => {
      disposed = true;
      for (const fn of disposers) fn();
      disposeObject3D(group, ownedTextures);
    },
  };
}

export interface CitySkylineFootprint {
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  floors: number;
  style: PhotoFacadeStyle;
  side: 1 | -1;
  row?: 1 | 2;
}

export interface CitySkylineStripOptions {
  length?: number;
  sides?: "one" | "both";
  corridorWidth?: number;
  depthRows?: 1 | 2;
  gap?: readonly [number, number];
  floorsRange?: readonly [number, number];
  widthRange?: readonly [number, number];
  depthRange?: readonly [number, number];
  styles?: readonly PhotoFacadeStyle[];
  includeEastAsiaCommercial?: boolean;
  backdrop?: "none" | "day" | "night";
  backdropDistance?: number;
  backdropHeight?: number;
  roofKit?: boolean;
  cropGroundSignage?: boolean;
  seed?: number;
}

export interface CitySkylineStripHandle {
  group: THREE.Group;
  buildings: readonly PhotoFacadeBuildingHandle[];
  footprints: readonly CitySkylineFootprint[];
  dispose: () => void;
}

function createSkylineBackdropCard(
  kind: "day" | "night",
  width: number,
  height: number,
  ownedTextures: Set<THREE.Texture>,
  isDisposed: () => boolean,
  seed: number,
): THREE.Mesh {
  const texName: BundledTextureName = kind === "day" ? "skyline_day" : "skyline_night";
  const rand = createRng(seed * 97 + (kind === "night" ? 19 : 7));

  let map: THREE.Texture;
  const bundled = getBundledTexture(texName);
  if (bundled) {
    map = bundled.clone();
    map.wrapS = THREE.ClampToEdgeWrapping;
    map.wrapT = THREE.ClampToEdgeWrapping;
    map.anisotropy = 8;
    if (bundled.source.version === 0) map.needsUpdate = true;
  } else {
    map = cachedCanvasTexture(`urban:skyline:${kind}:${seed}`, () =>
      createCanvasTexture(
        16,
        9,
        (ctx, w, h) => {
        const sky = ctx.createLinearGradient(0, 0, 0, h);
        if (kind === "night") {
          sky.addColorStop(0, "#1c2434");
          sky.addColorStop(0.6, "#2c384a");
          sky.addColorStop(1, "#3d4248");
        } else {
          sky.addColorStop(0, "#8fa6bc");
          sky.addColorStop(0.65, "#b8c4ce");
          sky.addColorStop(1, "#9ca09e");
        }
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, w, h);

        let x = 0;
        while (x < w) {
          const bw = w * (0.025 + rand() * 0.045);
          const bh = h * (0.18 + rand() * 0.45);
          const y = h - bh;
          ctx.fillStyle =
            kind === "night"
              ? `rgb(${32 + Math.floor(rand() * 18)}, ${36 + Math.floor(rand() * 18)}, ${46 + Math.floor(rand() * 20)})`
              : `rgb(${102 + Math.floor(rand() * 34)}, ${106 + Math.floor(rand() * 34)}, ${112 + Math.floor(rand() * 32)})`;
          ctx.fillRect(x, y, bw - 2, bh);

          if (kind === "night") {
            ctx.fillStyle = "rgba(235, 198, 130, 0.72)";
            for (let wy = y + 8; wy < h - 8; wy += 9) {
              for (let wx = x + 3; wx < x + bw - 6; wx += 7) {
                if (rand() < 0.45) ctx.fillRect(wx, wy, 3, 4);
              }
            }
          }
          x += bw;
        }
      },
      { pxPerM: 48, maxPx: 1024 },
    ),
  );
    map.wrapS = THREE.ClampToEdgeWrapping;
    map.wrapT = THREE.ClampToEdgeWrapping;
  }
  ownedTextures.add(map);

  const mat = new THREE.MeshBasicMaterial({
    name: `SkylineBackdropMat-${kind}`,
    color: kind === "night" ? "#d4d4d8" : "#d8d8d6",
    map,
    fog: false,
  });

  if (!bundled) {
    whenBundledTextureReady(texName, (loaded) => {
      if (isDisposed()) return;
      const cloned = loaded.clone();
      cloned.wrapS = THREE.ClampToEdgeWrapping;
      cloned.wrapT = THREE.ClampToEdgeWrapping;
      cloned.anisotropy = 8;
      if (loaded.source.version === 0) cloned.needsUpdate = true;
      ownedTextures.add(cloned);
      mat.map = cloned;
      mat.needsUpdate = true;
    });
  }

  const card = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
  card.name = `SkylineBackdropCard-${kind}`;
  card.castShadow = false;
  card.receiveShadow = false;
  return card;
}

export function createCitySkylineStrip(
  opts: CitySkylineStripOptions = {},
): CitySkylineStripHandle {
  const length = Math.max(20, opts.length ?? 120);
  const sides = opts.sides ?? "one";
  const corridorWidth = Math.max(8, opts.corridorWidth ?? 22);
  const depthRows = opts.depthRows ?? 1;
  const minGap = Math.max(0.25, opts.gap?.[0] ?? 0.5);
  const maxGap = Math.max(minGap, opts.gap?.[1] ?? 2.4);
  const minFloors = Math.max(1, Math.round(opts.floorsRange?.[0] ?? 5));
  const maxFloors = Math.max(minFloors, Math.round(opts.floorsRange?.[1] ?? 14));
  const minW = Math.max(6, opts.widthRange?.[0] ?? 11);
  const maxW = Math.max(minW, opts.widthRange?.[1] ?? 20);
  const minD = Math.max(6, opts.depthRange?.[0] ?? 10);
  const maxD = Math.max(minD, opts.depthRange?.[1] ?? 16);
  const seed = opts.seed ?? 1;
  const rand = createRng(seed * 7919 + 17);

  const baseStyles =
    opts.styles && opts.styles.length > 0 ? [...opts.styles] : [...DEFAULT_SKYLINE_STYLES];
  if (opts.includeEastAsiaCommercial && !baseStyles.includes("east-asia-commercial")) {
    baseStyles.push("east-asia-commercial");
  }
  const activeStyles: readonly PhotoFacadeStyle[] = baseStyles;

  const group = new THREE.Group();
  group.name = "CitySkylineStrip";
  const buildings: PhotoFacadeBuildingHandle[] = [];
  const footprints: CitySkylineFootprint[] = [];
  const ownedTextures = new Set<THREE.Texture>();
  let disposed = false;

  const populateRow = (side: 1 | -1, frontZ: number, yaw: number, row: 1 | 2) => {
    const stagger = row === 2 ? minW * 0.5 : 0;
    let cursor = -length * 0.5 + stagger;
    const endX = length * 0.5;
    let prevStyle: PhotoFacadeStyle | null = null;
    let idx = 0;

    while (cursor + minW <= endX + 1e-4) {
      const remaining = endX - cursor;
      const w = Math.min(remaining, minW + rand() * (maxW - minW));
      if (w < minW * 0.85) break;

      const d = minD + rand() * (maxD - minD);
      const baseFloors = minFloors + Math.floor(rand() * (maxFloors - minFloors + 1));
      const floors = row === 2 ? baseFloors + 4 + Math.floor(rand() * 5) : baseFloors;

      let style = activeStyles[Math.floor(rand() * activeStyles.length)]!;
      if (activeStyles.length > 1 && style === prevStyle) {
        const alt = activeStyles.filter((s) => s !== prevStyle);
        style = alt[Math.floor(rand() * alt.length)]!;
      }
      prevStyle = style;

      const building = createPhotoFacadeBuilding({
        name: `SkylineBlock-${side > 0 ? "S" : "N"}-R${row}-${idx}`,
        style,
        width: w,
        depth: d,
        floors,
        cropGroundSignage: opts.cropGroundSignage ?? true,
        roofKit: opts.roofKit ?? false,
        seed: seed + ((idx + row * 7) % 4),
      });

      const cx = cursor + w * 0.5;
      const cz = frontZ + (side < 0 ? -d * 0.5 : d * 0.5);
      building.group.position.set(cx, 0, cz);
      building.group.rotation.y = yaw;
      group.add(building.group);

      buildings.push(building);
      footprints.push({
        x: cx,
        z: cz,
        width: w,
        depth: d,
        height: building.height,
        floors,
        style,
        side,
        row,
      });

      const rowGap = row === 2 ? minGap + 1.8 + rand() * (maxGap + 3.0) : minGap + rand() * (maxGap - minGap);
      cursor += w + rowGap;
      idx++;
    }
  };

  if (sides === "both") {
    populateRow(-1, -corridorWidth * 0.5, 0, 1);
    populateRow(1, corridorWidth * 0.5, Math.PI, 1);
    if (depthRows === 2) {
      populateRow(-1, -corridorWidth * 0.5 - maxD - 6, 0, 2);
      populateRow(1, corridorWidth * 0.5 + maxD + 6, Math.PI, 2);
    }
  } else {
    populateRow(-1, 0, 0, 1);
    if (depthRows === 2) {
      populateRow(-1, -(maxD + 6), 0, 2);
    }
  }

  const backdrop = opts.backdrop ?? "none";
  if (backdrop !== "none") {
    const rowOffset = depthRows === 2 ? maxD + 8 : 0;
    const dist = Math.max(maxD + rowOffset + 16, opts.backdropDistance ?? 85);
    const cardH = Math.max(24, opts.backdropHeight ?? 65);
    const cardW = Math.max(length * 1.8, (cardH * 16) / 9);

    const northCard = createSkylineBackdropCard(
      backdrop,
      cardW,
      cardH,
      ownedTextures,
      () => disposed,
      seed,
    );
    northCard.position.set(0, cardH * 0.5, -(sides === "both" ? corridorWidth * 0.5 : 0) - dist);
    group.add(northCard);

    if (sides === "both") {
      const southCard = createSkylineBackdropCard(
        backdrop,
        cardW,
        cardH,
        ownedTextures,
        () => disposed,
        seed + 11,
      );
      southCard.rotation.y = Math.PI;
      southCard.position.set(0, cardH * 0.5, corridorWidth * 0.5 + dist);
      group.add(southCard);
    }
  }

  return {
    group,
    buildings,
    footprints,
    dispose: () => {
      disposed = true;
      for (const b of buildings) b.dispose();
      disposeObject3D(group, ownedTextures);
    },
  };
}

export const SUBURBAN_STREET_ASSETS: readonly AssetRecommendation[] = [
  {
    slot: "houseA",
    id: "sketchfab:d690f83d8e8d48e6a532bebe84901595",
    license: "CC BY 4.0",
    note: "Japanese Residential Home 01",
  },
  {
    slot: "houseB",
    id: "sketchfab:1c53f4f37fc44c32a8874464025aea48",
    license: "CC BY 4.0",
    note: "Japanese Residential Home 03",
  },
  {
    slot: "streetLamp",
    id: "polyhaven:street_lamp_01",
    license: "CC0 1.0",
  },
];

export interface SuburbanHouseOptions {
  style?: "wood" | "brick" | "stucco";
  storeys?: 1 | 2;
  roofStyle?: "gable" | "hip";
  width?: number;
  depth?: number;
  porch?: boolean;
  litWindows?: boolean;
  wallColor?: THREE.ColorRepresentation;
  roofColor?: THREE.ColorRepresentation;
  seed?: number;
}

export interface SuburbanHouseHandle {
  group: THREE.Group;
  bounds: THREE.Box3;
  setLit: (on: boolean) => void;
  dispose: () => void;
}

export function createSuburbanHouse(opts: SuburbanHouseOptions = {}): SuburbanHouseHandle {
  const style = opts.style ?? "wood";
  const storeys = opts.storeys ?? 2;
  const roofStyle = opts.roofStyle ?? "gable";
  const width = Math.max(5.2, opts.width ?? 8.6);
  const depth = Math.max(4.8, opts.depth ?? 7.2);
  const porch = opts.porch ?? true;
  const seed = opts.seed ?? 1;

  const group = new THREE.Group();
  group.name = `SuburbanHouse-${style}`;

  const defaultWall =
    style === "wood" ? "#987c5c" : style === "brick" ? "#8c4e3e" : "#c6bfb2";
  const wallMat =
    style === "wood"
      ? pbrWood({
          color: opts.wallColor ?? defaultWall,
          roughness: 0.72,
          repeat: [4, storeys * 2],
          resolution: 128,
          seed,
        })
      : style === "brick"
        ? pbrConcrete({
            color: opts.wallColor ?? defaultWall,
            roughness: 0.84,
            repeat: [4, storeys * 2],
            resolution: 128,
            seed,
          })
        : pbrPlaster({
            color: opts.wallColor ?? defaultWall,
            roughness: 0.85,
            repeat: [3, storeys * 2],
            resolution: 128,
            seed,
          });

  const foundationMat = pbrConcrete({ color: "#76746e", roughness: 0.88, resolution: 64 });
  const trimMat = pbrWood({ color: "#cbc7be", roughness: 0.62, resolution: 64, seed });
  const roofMat = pbrPaintedMetal({
    color: opts.roofColor ?? "#42464c",
    roughness: 0.64,
    metalness: 0.2,
    repeat: [4, 4],
    resolution: 128,
  });
  const doorMat = pbrWood({ color: "#4e3424", roughness: 0.56, resolution: 64, seed });
  const paneMat = new THREE.MeshStandardMaterial({
    color: "#384652",
    emissive: "#ffc97c",
    emissiveIntensity: opts.litWindows ? 1.1 : 0,
    roughness: 0.25,
    metalness: 0.15,
  });

  const baseH = 0.28;
  const storeyH = 2.85;
  const wallH = storeys * storeyH;

  box(width + 0.16, baseH, depth + 0.16, foundationMat, [-width * 0.5 - 0.08, 0, -depth * 0.5 - 0.08], group);
  box(width, wallH, depth, wallMat, [-width * 0.5, baseH, -depth * 0.5], group);

  const eaveY = baseH + wallH;
  const overhang = 0.45;
  const ridgeH = Math.min(2.8, depth * 0.32);
  const rw = width * 0.5 + overhang;
  const rd = depth * 0.5 + overhang;

  if (roofStyle === "gable") {
    const shape = new THREE.Shape();
    shape.moveTo(-rd, 0);
    shape.lineTo(rd, 0);
    shape.lineTo(0, ridgeH);
    shape.closePath();
    const roofGeo = new THREE.ExtrudeGeometry(shape, { depth: rw * 2, bevelEnabled: false });
    roofGeo.rotateY(Math.PI * 0.5);
    roofGeo.translate(-rw, eaveY, 0);
    const roof = new THREE.Mesh(roofGeo, roofMat);
    roof.name = "HouseRoofGable";
    group.add(roof);
  } else {
    const insetX = Math.max(0.5, rw - rd * 0.75);
    const tri = [
      [-rw, 0, rd], [rw, 0, rd], [insetX, ridgeH, 0],
      [-rw, 0, rd], [insetX, ridgeH, 0], [-insetX, ridgeH, 0],
      [rw, 0, -rd], [-rw, 0, -rd], [-insetX, ridgeH, 0],
      [rw, 0, -rd], [-insetX, ridgeH, 0], [insetX, ridgeH, 0],
      [rw, 0, rd], [rw, 0, -rd], [insetX, ridgeH, 0],
      [-rw, 0, -rd], [-rw, 0, rd], [-insetX, ridgeH, 0],
    ];
    const hipGeo = new THREE.BufferGeometry();
    hipGeo.setAttribute("position", new THREE.Float32BufferAttribute(tri.flat(), 3));
    const hipUv: number[] = [];
    for (const [vx, vy, vz] of tri) {
      hipUv.push((vx + rw) * 0.25, (vz + rd + vy * 0.6) * 0.25);
    }
    hipGeo.setAttribute("uv", new THREE.Float32BufferAttribute(hipUv, 2));
    hipGeo.computeVertexNormals();
    const roof = new THREE.Mesh(hipGeo, roofMat);
    roof.position.y = eaveY;
    roof.name = "HouseRoofHip";
    group.add(roof);
  }
  box(width + overhang * 2, 0.12, depth + overhang * 2, trimMat, [-rw, eaveY - 0.12, -rd], group);

  const addWindow = (wx: number, wy: number, wz: number, ww: number, wh: number, ry = 0) => {
    const wGroup = new THREE.Group();
    wGroup.name = "HouseWindow";
    box(ww + 0.14, wh + 0.14, 0.06, trimMat, [-(ww + 0.14) * 0.5, -wh * 0.5 - 0.07, -0.02], wGroup);
    box(ww, wh, 0.04, paneMat, [-ww * 0.5, -wh * 0.5, 0.015], wGroup);
    box(ww + 0.24, 0.07, 0.12, trimMat, [-(ww + 0.24) * 0.5, -wh * 0.5 - 0.1, -0.01], wGroup);
    box(ww, 0.04, 0.05, trimMat, [-ww * 0.5, -0.02, 0.02], wGroup);
    box(0.04, wh, 0.05, trimMat, [-0.02, -wh * 0.5, 0.02], wGroup);
    wGroup.position.set(wx, wy, wz);
    wGroup.rotation.y = ry;
    group.add(wGroup);
  };

  for (let s = 0; s < storeys; s++) {
    const wy = baseH + s * storeyH + 1.45;
    for (const wx of [-width * 0.28, width * 0.28]) {
      if (s === 0 && porch && Math.abs(wx) < 1.2) continue;
      addWindow(wx, wy, depth * 0.5 + 0.01, 1.35, 1.35, 0);
      addWindow(wx, wy, -depth * 0.5 - 0.01, 1.35, 1.35, Math.PI);
    }
    if (s > 0) {
      addWindow(0, wy, depth * 0.5 + 0.01, 1.35, 1.35, 0);
    }
    for (const side of [-1, 1] as const) {
      addWindow(side * (width * 0.5 + 0.01), wy, 0, 1.2, 1.3, side * Math.PI * 0.5);
    }
  }

  const doorW = 0.96;
  const doorH = 2.15;
  const doorFrame = box(
    doorW + 0.16,
    doorH + 0.08,
    0.08,
    trimMat,
    [-(doorW + 0.16) * 0.5, baseH, depth * 0.5 - 0.02],
    group,
  );
  doorFrame.name = "HouseFrontDoorFrame";
  const doorLeaf = box(doorW, doorH, 0.05, doorMat, [-doorW * 0.5, baseH, depth * 0.5 + 0.01], group);
  doorLeaf.name = "HouseFrontDoor";

  if (porch) {
    const pw = Math.min(3.0, width * 0.44);
    const pd = 1.45;
    const pz0 = depth * 0.5;
    box(pw, baseH, pd, foundationMat, [-pw * 0.5, 0, pz0], group);
    box(1.4, baseH * 0.5, 0.35, foundationMat, [-0.7, 0, pz0 + pd], group);
    for (const px of [-pw * 0.5 + 0.12, pw * 0.5 - 0.12]) {
      box(0.11, storeyH - 0.2, 0.11, trimMat, [px - 0.055, baseH, pz0 + pd - 0.16], group);
    }
    box(pw + 0.24, 0.14, pd + 0.24, roofMat, [-pw * 0.5 - 0.12, baseH + storeyH - 0.2, pz0], group);
  }

  shadowed(group);
  group.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(group);

  const setLit = (on: boolean) => {
    paneMat.emissiveIntensity = on ? 1.1 : 0;
  };

  return {
    group,
    bounds,
    setLit,
    dispose: () => disposeObject3D(group),
  };
}
