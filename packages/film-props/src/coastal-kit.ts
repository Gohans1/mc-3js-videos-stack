import { loadModel, standModel } from "film-stage/assets";
import { createCanvas } from "film-stage/canvas";
import { listMaterialHookIds } from "film-stage/material-hooks";
import {
  axisSteps,
  createFoliageMaterial,
  createLayeredTerrain,
  signedFbm,
  loadMangroves,
  plantSpecies,
  type FoliageMaterialHandle,
  type LayeredTerrainHandle,
  type Species,
  type Spot,
  type TerrainLayerSpec,
} from "film-stage/nature";
import * as THREE from "three";

import { disposeObject3D, markOwnedTexture, shadowed } from "./shared";
import type { SetAnchor } from "./sets/types";

const smooth = THREE.MathUtils.smoothstep;
const lerp = THREE.MathUtils.lerp;

function createLcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function joinAssetUrl(base: string, rel: string): string {
  const cleanBase = base.replace(/\/+$/, "");
  const cleanRel = rel.replace(/^\/+/, "");
  return cleanBase ? `${cleanBase}/${cleanRel}` : cleanRel;
}

async function tryLoadOptionalModel(
  base: string | undefined,
  rel: string,
  name: string,
): Promise<THREE.Object3D | null> {
  if (base === undefined) return null;
  try {
    return await loadModel(joinAssetUrl(base, rel), name);
  } catch {
    return null;
  }
}

export function makeCoastalProceduralLayerTextures(
  baseRgb: readonly [number, number, number],
  grain: number,
  seed: number,
  owned: THREE.Texture[],
): NonNullable<TerrainLayerSpec["textures"]> {
  const size = 64;
  const next = createLcg(seed);
  const diff = new Uint8Array(size * size * 4);
  const norm = new Uint8Array(size * size * 4);
  const arm = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const n = (next() - 0.5) * grain;
    const p = i * 4;
    diff[p] = Math.max(0, Math.min(255, Math.round(baseRgb[0] + n)));
    diff[p + 1] = Math.max(0, Math.min(255, Math.round(baseRgb[1] + n * 0.9)));
    diff[p + 2] = Math.max(0, Math.min(255, Math.round(baseRgb[2] + n * 0.8)));
    diff[p + 3] = 255;
    norm[p] = Math.round(128 + (next() - 0.5) * 24);
    norm[p + 1] = Math.round(128 + (next() - 0.5) * 24);
    norm[p + 2] = 248;
    norm[p + 3] = 255;
    arm[p] = Math.round(235 + (next() - 0.5) * 28);
    arm[p + 1] = Math.round(210 + (next() - 0.5) * 32);
    arm[p + 2] = 0;
    arm[p + 3] = 255;
  }
  const wrap = (data: Uint8Array, srgb: boolean): THREE.DataTexture => {
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    owned.push(tex);
    return tex;
  };
  return { diffuse: wrap(diff, true), normal: wrap(norm, false), arm: wrap(arm, false) };
}

export function createProceduralPalmSpecies(
  ownedDisposables: Array<{ dispose: () => void }>,
): Species {
  const trunkMat = new THREE.MeshStandardMaterial({
    name: "ProceduralPalmTrunk",
    color: "#8f785c",
    roughness: 0.92,
  });
  const frondMat = new THREE.MeshStandardMaterial({
    name: "ProceduralPalmFrond",
    color: "#6b8e3a",
    roughness: 0.78,
    side: THREE.DoubleSide,
  });
  const trunkGeo = new THREE.CylinderGeometry(0.11, 0.19, 4.8, 7, 4);
  const pos = trunkGeo.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) + 2.4;
    const bend = (y / 4.8) ** 2 * 0.65;
    pos.setXYZ(i, pos.getX(i) + bend, y, pos.getZ(i));
  }
  trunkGeo.computeVertexNormals();

  const frondGeo = new THREE.ConeGeometry(1.45, 2.3, 7, 1, true);
  frondGeo.scale(1, 0.32, 1);
  frondGeo.translate(0.65, 4.95, 0);

  ownedDisposables.push(trunkGeo, frondGeo, trunkMat, frondMat);
  return [
    [
      { geometry: trunkGeo, material: trunkMat },
      { geometry: frondGeo, material: frondMat },
    ],
  ];
}

export function createProceduralMangroveSpecies(
  ownedDisposables: Array<{ dispose: () => void }>,
): Species {
  const barkMat = new THREE.MeshStandardMaterial({
    name: "ProceduralMangroveBark",
    color: "#6e5b48",
    roughness: 0.92,
  });
  const leafMat = new THREE.MeshStandardMaterial({
    name: "ProceduralMangroveLeaf",
    color: "#5b7c34",
    roughness: 0.76,
    side: THREE.DoubleSide,
  });
  const trunkGeo = new THREE.CylinderGeometry(0.24, 0.42, 3.6, 7);
  trunkGeo.translate(0, 1.8, 0);
  const crownGeo = new THREE.DodecahedronGeometry(2.1, 1);
  crownGeo.scale(1.15, 0.82, 1.15);
  crownGeo.translate(0, 4.2, 0);

  ownedDisposables.push(trunkGeo, crownGeo, barkMat, leafMat);
  const parts = [
    { geometry: trunkGeo, material: barkMat },
    { geometry: crownGeo, material: leafMat },
  ];
  return [parts, parts, parts, parts];
}

function createCoconutHuskTexture(ownedTextures: THREE.Texture[]): THREE.CanvasTexture {
  const canvas = createCanvas(256, 256);
  const g = canvas.getContext("2d");
  if (g) {
    g.fillStyle = "#b8b0a0";
    g.fillRect(0, 0, 256, 256);
    const next = createLcg(23);
    for (let i = 0; i < 1500; i++) {
      const v = next() < 0.5 ? 60 + next() * 60 : 190 + next() * 65;
      const x = next() * 256;
      const y = next() * 256;
      g.strokeStyle = `rgba(${v},${v * 0.92},${v * 0.8},${0.15 + next() * 0.3})`;
      g.lineWidth = 0.6 + next() * 1.6;
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(x + (next() - 0.5) * 10, y + 30, x + (next() - 0.5) * 12, y + 40 + next() * 70);
      g.stroke();
    }
    for (let i = 0; i < 26; i++) {
      g.fillStyle = `rgba(40,28,16,${0.12 + next() * 0.22})`;
      g.beginPath();
      g.ellipse(next() * 256, next() * 256, 6 + next() * 26, 10 + next() * 40, 0, 0, 7);
      g.fill();
    }
    g.fillStyle = "#3a2a1a";
    for (let x = 0; x < 256; x += 8) g.fillRect(x, 0, 8, 12 + next() * 16);
  }
  const tex = new THREE.CanvasTexture(canvas as unknown as HTMLCanvasElement);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  markOwnedTexture(tex);
  ownedTextures.push(tex);
  return tex;
}

export interface ShoreFindsOptions {
  seed?: number;
  standalone?: boolean;
  heightAt?: (x: number, z: number) => number;
  shoreZAt?: (x: number) => number;
  avoidNear?: (x: number, z: number) => number;
  clamCount?: number;
  whelkCount?: number;
  coralCount?: number;
  coconutCount?: number;
}

export interface ShoreFindsHandle {
  group: THREE.Group;
  bounds: THREE.Box3;
  meshes: THREE.InstancedMesh[];
  dispose: () => void;
}

export function createShoreFinds(opts: ShoreFindsOptions = {}): ShoreFindsHandle {
  const standalone = opts.standalone ?? (!opts.heightAt && !opts.shoreZAt);
  const next = createLcg(opts.seed ?? 91);
  const heightAt = opts.heightAt ?? (() => 0);
  const shoreZAt = opts.shoreZAt ?? (() => 0);
  const avoidNear = opts.avoidNear ?? (() => Infinity);

  const group = new THREE.Group();
  group.name = "ShoreFinds";

  const ownedGeometries: THREE.BufferGeometry[] = [];
  const ownedMaterials: THREE.Material[] = [];
  const ownedTextures: THREE.Texture[] = [];
  const meshes: THREE.InstancedMesh[] = [];

  const scatter = (
    name: string,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    count: number,
    d: readonly [number, number],
    size: readonly [number, number],
    colors: readonly string[],
    sunk: readonly [number, number],
    xSpan: readonly [number, number],
  ) => {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    const m = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const turn = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const scale = new THREE.Vector3();
    const color = new THREE.Color();

    for (let i = 0; i < count; i++) {
      let x = 0;
      let z = 0;
      let tries = 0;
      do {
        x = lerp(xSpan[0], xSpan[1], next());
        z = shoreZAt(x) - lerp(d[0], d[1], next());
        tries++;
      } while (size[1] > 0.1 && avoidNear(x, z) < 9 && tries < 64);

      const k = lerp(size[0], size[1], next() ** 2);
      turn.setFromEuler(euler.set((next() - 0.5) * 0.7, next() * 6.28, (next() - 0.5) * 0.7));
      mesh.setMatrixAt(
        i,
        m.compose(
          pos.set(x, heightAt(x, z) + k * lerp(sunk[0], sunk[1], next()), z),
          turn,
          scale.set(k, k, k),
        ),
      );
      color
        .set(colors[Math.floor(next() * colors.length)]!)
        .multiplyScalar(lerp(0.75, 1, next()));
      mesh.setColorAt(i, color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.name = name;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    meshes.push(mesh);
    group.add(mesh);
  };

  const clam = new THREE.SphereGeometry(1, 18, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  const p = clam.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const turn = Math.atan2(p.getZ(i), p.getX(i));
    const ridge = 1 + 0.05 * Math.cos(turn * 18);
    const taper = 1 - 0.32 * Math.max(0, -p.getX(i));
    p.setXYZ(i, p.getX(i) * ridge, p.getY(i) * 0.42, p.getZ(i) * ridge * taper);
  }
  clam.computeVertexNormals();

  const whelk = new THREE.LatheGeometry(
    [
      [0, -1],
      [0.16, -0.8],
      [0.3, -0.35],
      [0.46, 0.05],
      [0.4, 0.2],
      [0.34, 0.24],
      [0.33, 0.4],
      [0.24, 0.46],
      [0.22, 0.6],
      [0.12, 0.68],
      [0.1, 0.8],
      [0, 0.95],
    ].map(([x, y]) => new THREE.Vector2(x, y)),
    14,
  ).rotateZ(Math.PI / 2);

  const coral = new THREE.CapsuleGeometry(0.22, 1.5, 4, 8).rotateZ(Math.PI / 2);

  const coconut = new THREE.SphereGeometry(1, 28, 20).rotateZ(-Math.PI / 2);
  const c = coconut.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < c.count; i++) {
    const k = 1 - 0.07 * Math.cos(3 * Math.atan2(c.getZ(i), c.getY(i)));
    c.setXYZ(i, c.getX(i) * 1.22, c.getY(i) * k, c.getZ(i) * k);
  }
  coconut.computeVertexNormals();

  const fibres = createCoconutHuskTexture(ownedTextures);
  const shellMat = new THREE.MeshStandardMaterial({ name: "Shell", color: "#c9c4ba", roughness: 0.5 });
  const coralMat = new THREE.MeshStandardMaterial({ name: "Coral", roughness: 0.9 });
  const coconutMat = new THREE.MeshStandardMaterial({
    name: "Coconut husk",
    map: fibres,
    bumpMap: fibres,
    bumpScale: 1.8,
    roughness: 0.92,
  });

  ownedGeometries.push(clam, whelk, coral, coconut);
  ownedMaterials.push(shellMat, coralMat, coconutMat);

  if (standalone) {
    scatter(
      "Clam shells",
      clam,
      shellMat,
      opts.clamCount ?? 72,
      [-0.75, 0.75],
      [0.018, 0.048],
      ["#f2e6d4", "#e2c7a8", "#f7f1e6", "#cfa98c"],
      [0.05, 0.05],
      [-1.1, 1.1],
    );
    scatter(
      "Whelks",
      whelk,
      shellMat,
      opts.whelkCount ?? 32,
      [-0.75, 0.75],
      [0.022, 0.055],
      ["#e8d2b0", "#b98d64", "#f0e2cc"],
      [0.1, 0.3],
      [-1.1, 1.1],
    );
    scatter(
      "Coral bits",
      coral,
      coralMat,
      opts.coralCount ?? 64,
      [-0.8, 0.8],
      [0.01, 0.032],
      ["#efe8da", "#ddd2bf"],
      [0.05, 0.2],
      [-1.1, 1.1],
    );
    scatter(
      "Coconuts",
      coconut,
      coconutMat,
      opts.coconutCount ?? 6,
      [-0.6, 0.5],
      [0.082, 0.105],
      ["#7a5a38", "#97794a", "#8d8546", "#a58a5c"],
      [0.65, 0.85],
      [-0.95, 0.95],
    );
  } else {
    scatter(
      "Clam shells",
      clam,
      shellMat,
      opts.clamCount ?? 260,
      [1.6, 8],
      [0.012, 0.042],
      ["#f2e6d4", "#e2c7a8", "#f7f1e6", "#cfa98c"],
      [0.05, 0.05],
      [-13, 12],
    );
    scatter(
      "Whelks",
      whelk,
      shellMat,
      opts.whelkCount ?? 90,
      [1.8, 8],
      [0.018, 0.05],
      ["#e8d2b0", "#b98d64", "#f0e2cc"],
      [0.1, 0.3],
      [-13, 12],
    );
    scatter(
      "Coral bits",
      coral,
      coralMat,
      opts.coralCount ?? 240,
      [1.4, 9],
      [0.008, 0.03],
      ["#efe8da", "#ddd2bf"],
      [0, 0.2],
      [-13, 12],
    );
    scatter(
      "Coconuts",
      coconut,
      coconutMat,
      opts.coconutCount ?? 14,
      [10.5, 14.5],
      [0.078, 0.102],
      ["#7a5a38", "#97794a", "#8d8546", "#a58a5c"],
      [0.1, 0.45],
      [-13, 12],
    );
  }

  const bounds = standalone
    ? new THREE.Box3(new THREE.Vector3(-1.3, -0.05, -1.0), new THREE.Vector3(1.3, 0.25, 1.0))
    : new THREE.Box3(new THREE.Vector3(-14, -1, -20), new THREE.Vector3(14, 3, 2));

  let disposed = false;
  return {
    group,
    bounds,
    meshes,
    dispose() {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      for (const m of meshes) m.dispose();
      for (const g of ownedGeometries) g.dispose();
      for (const mat of ownedMaterials) mat.dispose();
      for (const tex of ownedTextures) tex.dispose();
    },
  };
}

const WEED_COLORS = ["#1d130a", "#33220f", "#4d3518", "#7a5a2c", "#a88a52"].map(
  (c) => new THREE.Color(c),
);

function buildWrackGeometry(next: () => number): THREE.BufferGeometry {
  const pos: number[] = [];
  const tint: number[] = [];
  const index: number[] = [];
  for (let s = 0; s < 20; s++) {
    let x = (next() - 0.5) * 0.5;
    let z = (next() - 0.5) * 0.34;
    let a = next() * 6.28;
    let curl = (next() - 0.5) * 0.5;
    const w = lerp(0.0018, 0.0062, next() ** 2);
    const n = 13;
    const step = lerp(0.014, 0.036, next());
    const rise = next() * 0.045;
    const color = WEED_COLORS[Math.min(4, Math.floor(next() ** 1.7 * 5))]!;
    const base = pos.length / 3;
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      const wide = w * Math.sin(Math.PI * Math.min(0.97, 0.1 + u * 0.88)) ** 0.6;
      const y = 0.006 + rise * Math.sin(u * 3.1 + s) ** 2;
      const c = Math.cos(a);
      const k = Math.sin(a);
      const twist = 0.6 * Math.sin(u * 5 + s);
      pos.push(
        x - k * wide,
        y - wide * twist,
        z + c * wide,
        x + k * wide,
        y + wide * twist,
        z - c * wide,
      );
      const shade = 0.8 + 0.4 * u;
      for (let v = 0; v < 2; v++) tint.push(color.r * shade, color.g * shade, color.b * shade);
      if (i < n - 1) {
        const b = base + i * 2;
        index.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
      }
      x += c * step;
      z += k * step;
      curl = THREE.MathUtils.clamp(curl + (next() - 0.5) * 0.22, -0.45, 0.45);
      a += curl;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(tint, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

export interface WrackLineOptions {
  seed?: number;
  count?: number;
  xRange?: readonly [number, number];
  standalone?: boolean;
  heightAt?: (x: number, z: number) => number;
  shoreZAt?: (x: number) => number;
  wrackAt?: (x: number) => number;
}

export interface WrackLineHandle {
  group: THREE.Group;
  mesh: THREE.InstancedMesh;
  dispose: () => void;
}

export function createWrackLine(opts: WrackLineOptions = {}): WrackLineHandle {
  const standalone = opts.standalone ?? (!opts.heightAt && !opts.shoreZAt);
  const next = createLcg(opts.seed ?? 91);
  const heightAt = opts.heightAt ?? (() => 0);
  const shoreZAt = opts.shoreZAt ?? (() => 0);
  const wrackAt = opts.wrackAt ?? ((x: number) => 5.6 + signedFbm(x * 0.22, 8.1, 3) * 1.5);
  const count = opts.count ?? (standalone ? 260 : 1700);
  const xRange = opts.xRange ?? (standalone ? ([-3, 3] as const) : ([-34, 60] as const));

  const geometry = buildWrackGeometry(next);
  const material = new THREE.MeshStandardMaterial({
    name: "Dry seaweed",
    vertexColors: true,
    roughness: 0.7,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const axis = new THREE.Vector3(0, 1, 0);
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3();

  for (let i = 0; i < count; i++) {
    let x = lerp(xRange[0], xRange[1], next());
    const stray = next() < 0.3;
    for (
      let tries = 0;
      !stray && tries < 4 && signedFbm(x * 0.32, 3.3, 2) + 0.6 * signedFbm(x * 1.3, 8.1, 2) < 0;
      tries++
    ) {
      x += (next() - 0.5) * (standalone ? 0.6 : 4);
    }
    const off = (next() + next() + next() - 1.5) * (stray ? 1.3 : 0.6 + 0.5 * next());
    const z = standalone
      ? -off - 0.4 * Math.sin(x * 0.9)
      : shoreZAt(x) - wrackAt(x) - off - 1.5 * Math.exp(-((x / 4) ** 2));
    q.setFromAxisAngle(axis, next() * 6.28);
    mesh.setMatrixAt(
      i,
      m.compose(
        pos.set(x, heightAt(x, z) - 0.004, z),
        q,
        scale
          .set(1, 1 + next(), 1)
          .multiplyScalar(lerp(0.6, 1.5, next()) * (stray ? 0.6 : 1) * (1 - Math.abs(off) * 0.4)),
      ),
    );
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.name = "Wrack line";
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;

  const group = new THREE.Group();
  group.name = "WrackLine";
  group.add(mesh);

  let disposed = false;
  return {
    group,
    mesh,
    dispose() {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      mesh.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}

export const VOYAGE_LANE = {
  from: new THREE.Vector2(-16, 11.6),
  heading: new THREE.Vector2(-0.85, 0.53).normalize(),
  fromSpeed: 2.3,
  cruise: 45,
  ramp: [0.8, 1.6] as const,
} as const;

const VOYAGE_LEFT = new THREE.Vector2(VOYAGE_LANE.heading.y, -VOYAGE_LANE.heading.x);

export function voyageAlongAt(t: number): number {
  let along = 0;
  for (let u = 0; u < t; u += 0.01) {
    along +=
      lerp(VOYAGE_LANE.fromSpeed, VOYAGE_LANE.cruise, smooth(u, ...VOYAGE_LANE.ramp)) *
      Math.min(0.01, t - u);
  }
  return along;
}

export function voyageLaneAt(along: number, side = 0): THREE.Vector2 {
  return VOYAGE_LANE.from
    .clone()
    .addScaledVector(VOYAGE_LANE.heading, along)
    .addScaledVector(VOYAGE_LEFT, side);
}

export const VOYAGE_PASS = { islet: 2.3, wreck: 3.5, raft: 4.65 } as const;
const VOYAGE_FADE = { in: [-0.85, -0.6] as const, out: [0.1, 0.35] as const } as const;

export function voyageIsletHeightAt(
  x: number,
  z: number,
  cx: number,
  cz: number,
  radius = 7.5,
  top = 2.2,
): number {
  const r = Math.hypot(x - cx, z - cz) / (radius * (1 + 0.18 * signedFbm(x * 0.05, z * 0.05, 3)));
  const dome = Math.max(0, 1 - r * r) ** 1.4;
  const skirt = 4 * smooth(r, 0.98, 1.35);
  return lerp(-6, top, dome) - skirt + signedFbm(x * 0.2, z * 0.2, 3) * 0.25 * dome;
}

export interface CoconutPalmSpeciesHandle {
  species: Species;
  materials: FoliageMaterialHandle[];
  dispose: () => void;
}

export async function loadCoconutPalmSpecies(
  assetsBase: string,
  sharedUniforms?: {
    uTime: { value: number };
    uWind: { value: number };
    uShadowCentre: { value: THREE.Vector3 };
    uShadowReach: { value: number };
    uNight?: { value: number };
    uDusk?: { value: number };
  },
): Promise<CoconutPalmSpeciesHandle> {
  const root = await loadModel(joinAssetUrl(assetsBase, "models/coconut-palm.glb"), "Palms");
  root.updateMatrixWorld(true);
  const parts: Species[number] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const materials: FoliageMaterialHandle[] = [];

  try {
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const from = o.material as THREE.MeshStandardMaterial;
      const frond = from.name === "Tree_2Mat";
      const geometry = o.geometry.clone().applyMatrix4(o.matrixWorld);
      geometries.push(geometry);
      const matHandle = createFoliageMaterial({
        source: from,
        height: 6.3,
        shaded: false,
        flutter: 0.02,
        leaf: frond
          ? {
              tint: "#e2efb4",
              gain: 0.95,
              through: "#c6dc5a",
              throughGain: 1.1,
              roughness: 0.85,
              varied: 0.35,
              evening: 1,
            }
          : undefined,
        tint: /Tree_[01]Mat/.test(from.name) ? "#b09c84" : "#8a7a4a",
        gain: frond ? 1.05 : 1.3,
        mute: frond ? undefined : 0.68,
        sharedUniforms,
      });
      materials.push(matHandle);
      parts.push({ geometry, material: matHandle.material, depth: matHandle.depth });
    });
  } catch (err) {
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    throw err;
  } finally {
    disposeObject3D(root);
  }

  let disposed = false;
  return {
    species: [parts],
    materials,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}

export interface VoyageIsletOptions {
  assetsBase?: string;
  texturePrefix?: string;
  center?: readonly [number, number] | THREE.Vector2;
  radius?: number;
  top?: number;
  seed?: number;
  palmSpecies?: Species;
  mangroveSpecies?: Species;
  waterLevel?: number;
  shadowCenter?: readonly [number, number, number] | THREE.Vector3;
  shadowReach?: number;
  shadedFog?: number;
}

export interface VoyageIsletHandle {
  group: THREE.Group;
  bounds: THREE.Box3;
  ground: LayeredTerrainHandle;
  heightAt: (x: number, z: number) => number;
  dispose: () => void;
}

export async function createVoyageIslet(opts: VoyageIsletOptions = {}): Promise<VoyageIsletHandle> {
  const cx = opts.center instanceof THREE.Vector2 ? opts.center.x : (opts.center?.[0] ?? 0);
  const cz = opts.center instanceof THREE.Vector2 ? opts.center.y : (opts.center?.[1] ?? 0);
  const radius = opts.radius ?? 7.5;
  const top = opts.top ?? 2.2;
  const span = radius * 1.4;
  const heightAt = (x: number, z: number) => voyageIsletHeightAt(x, z, cx, cz, radius, top);

  const ownedTextures: THREE.Texture[] = [];
  const ownedDisposables: Array<{ dispose: () => void }> = [];
  let ground: LayeredTerrainHandle | null = null;
  let palmGroup: THREE.Group | null = null;
  let bushGroup: THREE.Group | null = null;
  const group = new THREE.Group();
  group.name = "Islet";

  let disposed = false;
  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    group.removeFromParent();
    ground?.dispose();
    palmGroup?.traverse((o) => {
      if (o instanceof THREE.InstancedMesh) o.dispose();
    });
    bushGroup?.traverse((o) => {
      if (o instanceof THREE.InstancedMesh) o.dispose();
    });
    for (const tex of ownedTextures) tex.dispose();
    for (const d of ownedDisposables) d.dispose();
  };

  try {
    const texturePrefix =
      opts.texturePrefix ??
      (opts.assetsBase !== undefined ? joinAssetUrl(opts.assetsBase, "textures") : undefined);

    const layers: readonly [TerrainLayerSpec, TerrainLayerSpec, TerrainLayerSpec] = texturePrefix
      ? [
          { folder: "Ground080", tile: 1.9, tint: "#f6ead6", gain: 1.02, normal: 0.75 },
          { folder: "aerial_beach_01", tile: 4.5, tint: "#efe8c8", gain: 1.12, normal: 0.6 },
          { folder: "brown_mud_leaves_01", tile: 2.1, tint: "#76874a", gain: 0.72 },
        ]
      : [
          {
            tile: 1.9,
            tint: "#f6ead6",
            gain: 1.02,
            textures: makeCoastalProceduralLayerTextures([218, 194, 152], 24, 301, ownedTextures),
          },
          {
            tile: 4.5,
            tint: "#efe8c8",
            gain: 1.12,
            textures: makeCoastalProceduralLayerTextures([186, 162, 122], 22, 302, ownedTextures),
          },
          {
            tile: 2.1,
            tint: "#76874a",
            gain: 0.72,
            textures: makeCoastalProceduralLayerTextures([102, 124, 62], 26, 303, ownedTextures),
          },
        ];

    ground = await createLayeredTerrain({
      name: "Islet",
      xs: axisSteps(cx - span, cx + span, [[cx - radius, cx + radius]], 0.5, 0.1),
      zs: axisSteps(cz - span, cz + span, [[cz - radius, cz + radius]], 0.5, 0.1),
      heightAt,
      coverAt: (x, z) => smooth(heightAt(x, z), 1.2, 2.0) * 0.8,
      shadeAt: (x, z) => smooth(heightAt(x, z), 1.6, 2.4) * 0.6,
      layers,
      wetLine: 0.34,
      wetDark: 0.74,
      gloss: 1,
      minRoughness: 0.08,
      mossy: "#5f8a3c",
      waterLevel: opts.waterLevel ?? 0,
      shadowCenter: opts.shadowCenter,
      shadowReach: opts.shadowReach,
      shadedFog: opts.shadedFog ?? 0.35,
      texturePrefix,
    });

    let palmSpecies = opts.palmSpecies;
    let palmBorrowed = Boolean(palmSpecies);
    if (!palmSpecies) {
      if (opts.assetsBase !== undefined) {
        try {
          const loaded = await loadCoconutPalmSpecies(opts.assetsBase);
          ownedDisposables.push(loaded);
          palmSpecies = loaded.species;
        } catch {
          palmSpecies = createProceduralPalmSpecies(ownedDisposables);
        }
      } else {
        palmSpecies = createProceduralPalmSpecies(ownedDisposables);
      }
    }

    let mangroveSpecies = opts.mangroveSpecies;
    const mangroveBorrowed = Boolean(mangroveSpecies);
    if (!mangroveSpecies) {
      if (opts.assetsBase !== undefined) {
        try {
          const loaded = await loadMangroves(opts.assetsBase);
          ownedDisposables.push(loaded);
          mangroveSpecies = loaded.red;
        } catch {
          mangroveSpecies = createProceduralMangroveSpecies(ownedDisposables);
        }
      } else {
        mangroveSpecies = createProceduralMangroveSpecies(ownedDisposables);
      }
    }

    const next = createLcg(opts.seed ?? 17);
    const on = (r: number, a: number) => {
      const x = cx + Math.cos(a) * r * radius;
      const z = cz + Math.sin(a) * r * radius;
      return { x, z, y: heightAt(x, z) };
    };

    const palms: Spot[] = Array.from({ length: 9 }, (_, i) => ({
      ...on(lerp(0.05, 0.55, next()), i * 2.4 + next()),
      turn: next() * 6.28,
      size: lerp(1.1, 1.9, next()),
      lod: 0,
      lean: 0.1 + next() * 0.25,
    }));
    for (const p of palms) p.y -= 0.1;

    const bushes: Spot[] = Array.from({ length: 14 }, (_, i) => {
      const p = on(lerp(0.45, 0.72, next()), (i / 14) * 6.28 + next() * 0.4);
      const size = lerp(0.45, 0.8, next());
      return { ...p, y: p.y - size * 1.6, turn: next() * 6.28, size, lod: 2, lean: next() * 0.15 };
    });

    palmGroup = plantSpecies(palmSpecies, palms, "Islet palms", { cast: () => true });
    bushGroup = plantSpecies(mangroveSpecies, bushes, "Islet mangroves");
    if (palmBorrowed) {
      palmGroup.traverse((o) => {
        if (o instanceof THREE.InstancedMesh) {
          o.userData.borrowedGeometry = true;
          o.userData.borrowedMaterial = true;
        }
      });
    }
    if (mangroveBorrowed) {
      bushGroup.traverse((o) => {
        if (o instanceof THREE.InstancedMesh) {
          o.userData.borrowedGeometry = true;
          o.userData.borrowedMaterial = true;
        }
      });
    }

    group.add(ground.mesh, palmGroup, bushGroup);

    const bounds = new THREE.Box3(
      new THREE.Vector3(cx - span, -2, cz - span),
      new THREE.Vector3(cx + span, top + 10, cz + span),
    );

    return {
      group,
      bounds,
      ground,
      heightAt,
      dispose: cleanup,
    };
  } catch (err) {
    cleanup();
    throw err;
  }
}

const FLOTSAM_MODELS: readonly (readonly [file: string, name: string])[] = [
  ["plastic_bottle_gallon", "Plastic Bottle Gallon"],
  ["bleach_bottle", "Bleach Bottle"],
  ["plastic_crate_02", "Plastic Crate 02"],
  ["barrel_03", "Barrel 03"],
  ["plastic_monobloc_chair_01", "Plastic Monobloc Chair 01"],
];

const FLOTSAM_SINK = [0.08, 0.06, 0.12, 0.22, 0.25] as const;

function makeProceduralFlotsamKind(
  idx: number,
  ownedMaterials: THREE.Material[],
  ownedGeos: THREE.BufferGeometry[],
): THREE.Group {
  if (idx === 0) {
    const jugMat = new THREE.MeshStandardMaterial({
      color: "#e5ecf2",
      roughness: 0.32,
      transparent: true,
      opacity: 0.88,
    });
    const jugBody = new THREE.CylinderGeometry(0.085, 0.09, 0.26, 12);
    const jugNeck = new THREE.CylinderGeometry(0.025, 0.035, 0.05, 10);
    ownedMaterials.push(jugMat);
    ownedGeos.push(jugBody, jugNeck);
    const jug = new THREE.Group();
    const jm1 = new THREE.Mesh(jugBody, jugMat);
    jm1.position.y = 0.13;
    const jm2 = new THREE.Mesh(jugNeck, jugMat);
    jm2.position.y = 0.28;
    jug.add(jm1, jm2);
    return shadowed(jug);
  }
  if (idx === 1) {
    const bleachMat = new THREE.MeshStandardMaterial({ color: "#eef2f5", roughness: 0.42 });
    const blBody = new THREE.CylinderGeometry(0.06, 0.065, 0.22, 12);
    ownedMaterials.push(bleachMat);
    ownedGeos.push(blBody);
    const bleach = new THREE.Group();
    const bm = new THREE.Mesh(blBody, bleachMat);
    bm.position.y = 0.11;
    bleach.add(bm);
    return shadowed(bleach);
  }
  if (idx === 2) {
    const crateMat = new THREE.MeshStandardMaterial({ color: "#d4982a", roughness: 0.55 });
    const crBox = new THREE.BoxGeometry(0.52, 0.28, 0.36);
    ownedMaterials.push(crateMat);
    ownedGeos.push(crBox);
    const crate = new THREE.Group();
    const cm = new THREE.Mesh(crBox, crateMat);
    cm.position.y = 0.14;
    crate.add(cm);
    return shadowed(crate);
  }
  if (idx === 3) {
    const barrelMat = new THREE.MeshStandardMaterial({
      color: "#365f82",
      roughness: 0.48,
      metalness: 0.25,
    });
    const barCyl = new THREE.CylinderGeometry(0.28, 0.28, 0.86, 16);
    ownedMaterials.push(barrelMat);
    ownedGeos.push(barCyl);
    const barrel = new THREE.Group();
    const brm = new THREE.Mesh(barCyl, barrelMat);
    brm.position.y = 0.43;
    barrel.add(brm);
    return shadowed(barrel);
  }
  const chairMat = new THREE.MeshStandardMaterial({ color: "#e8e8e4", roughness: 0.5 });
  const seatGeo = new THREE.BoxGeometry(0.46, 0.04, 0.44);
  const backGeo = new THREE.BoxGeometry(0.46, 0.44, 0.04);
  const legGeo = new THREE.CylinderGeometry(0.022, 0.016, 0.44, 8);
  ownedMaterials.push(chairMat);
  ownedGeos.push(seatGeo, backGeo, legGeo);
  const chair = new THREE.Group();
  const seat = new THREE.Mesh(seatGeo, chairMat);
  seat.position.y = 0.44;
  const back = new THREE.Mesh(backGeo, chairMat);
  back.position.set(0, 0.68, -0.2);
  chair.add(seat, back);
  for (const [lx, lz] of [
    [-0.19, -0.18],
    [0.19, -0.18],
    [-0.19, 0.18],
    [0.19, 0.18],
  ] as const) {
    const leg = new THREE.Mesh(legGeo, chairMat);
    leg.position.set(lx, 0.22, lz);
    chair.add(leg);
  }
  return shadowed(chair);
}

function setupFlotsamSubtree(root: THREE.Object3D): void {
  root.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.castShadow = o.receiveShadow = true;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (m) (m as THREE.Material).side = THREE.DoubleSide;
      }
    }
  });
}

export interface FlotsamPatchOptions {
  assetsBase?: string;
  along?: number;
  seed?: number;
  count?: number;
}

export interface FlotsamPatchHandle {
  group: THREE.Group;
  bounds: THREE.Box3;
  dispose: () => void;
}

export async function createFlotsamPatch(opts: FlotsamPatchOptions = {}): Promise<FlotsamPatchHandle> {
  const next = createLcg(opts.seed ?? 3);
  const count = opts.count ?? 22;
  const standalone = opts.along === undefined;
  const along = opts.along ?? 0;

  const group = new THREE.Group();
  group.name = standalone ? "FlotsamPatch" : `Litter at ${along} m`;

  const ownedMaterials: THREE.Material[] = [];
  const ownedGeos: THREE.BufferGeometry[] = [];
  const loadedKinds: THREE.Object3D[] = [];

  const kinds = await Promise.all(
    FLOTSAM_MODELS.map(async ([f, n], idx) => {
      if (opts.assetsBase !== undefined) {
        const m1 = await tryLoadOptionalModel(
          opts.assetsBase,
          `models/flotsam/${f}/${f}_1k.gltf`,
          n,
        );
        const m2 =
          m1 ??
          (await tryLoadOptionalModel(opts.assetsBase, `models/flotsam/${f}/${f}_2k.gltf`, n));
        if (m2) {
          setupFlotsamSubtree(m2);
          loadedKinds.push(m2);
          return m2;
        }
      }
      return makeProceduralFlotsamKind(idx, ownedMaterials, ownedGeos);
    }),
  );

  for (let i = 0; i < count; i++) {
    const k = i < 12 ? (next() < 0.6 ? 0 : 1) : 2 + Math.floor(next() * 3);
    const piece = kinds[k]!.clone();
    if (standalone) {
      const px = lerp(-2.2, 2.2, next());
      const pz = lerp(-1.8, 1.8, next());
      piece.position.set(px, -FLOTSAM_SINK[k]! + 0.14, pz);
    } else {
      const at = voyageLaneAt(
        along + lerp(-7, 7, next()),
        (next() < 0.5 ? -1 : 1) * lerp(1.8, 6, next()),
      );
      piece.position.set(at.x, -FLOTSAM_SINK[k]!, at.y);
    }
    piece.rotation.set(
      k < 2 || k === 3 ? Math.PI / 2 + lerp(-0.3, 0.3, next()) : lerp(-0.4, 0.4, next()),
      next() * 6.28,
      k === 4 ? 1.3 : 0,
    );
    group.add(piece);
  }

  const bounds = new THREE.Box3().setFromObject(group);

  let disposed = false;
  return {
    group,
    bounds,
    dispose() {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      for (const m of loadedKinds) disposeObject3D(m);
      for (const g of ownedGeos) g.dispose();
      for (const m of ownedMaterials) m.dispose();
    },
  };
}

function makeProceduralTrawler(ownedMaterials: THREE.Material[], ownedGeos: THREE.BufferGeometry[]): THREE.Group {
  const hullMat = new THREE.MeshStandardMaterial({ color: "#9c2824", roughness: 0.72, metalness: 0.25, side: THREE.DoubleSide });
  const cabinMat = new THREE.MeshStandardMaterial({ color: "#dde0de", roughness: 0.78, side: THREE.DoubleSide });
  const deckMat = new THREE.MeshStandardMaterial({ color: "#4e4942", roughness: 0.85, side: THREE.DoubleSide });
  ownedMaterials.push(hullMat, cabinMat, deckMat);

  const hullGeo = new THREE.BoxGeometry(11.5, 2.6, 3.8);
  const bowGeo = new THREE.ConeGeometry(2.0, 3.2, 4).rotateZ(-Math.PI / 2).rotateX(Math.PI / 4);
  const cabinGeo = new THREE.BoxGeometry(3.4, 2.4, 2.6);
  const mastGeo = new THREE.CylinderGeometry(0.08, 0.12, 4.4, 8);
  ownedGeos.push(hullGeo, bowGeo, cabinGeo, mastGeo);

  const g = new THREE.Group();
  const hull = new THREE.Mesh(hullGeo, hullMat);
  hull.position.y = 1.3;
  const bow = new THREE.Mesh(bowGeo, hullMat);
  bow.position.set(7.2, 1.4, 0);
  const cabin = new THREE.Mesh(cabinGeo, cabinMat);
  cabin.position.set(-1.5, 3.6, 0);
  const mast = new THREE.Mesh(mastGeo, deckMat);
  mast.position.set(1.2, 4.8, 0);
  g.add(hull, bow, cabin, mast);
  return shadowed(g);
}

function makeProceduralRaft(ownedMaterials: THREE.Material[], ownedGeos: THREE.BufferGeometry[]): THREE.Group {
  const logMat = new THREE.MeshStandardMaterial({ color: "#765c3e", roughness: 0.9, side: THREE.DoubleSide });
  const sailMat = new THREE.MeshStandardMaterial({ color: "#dcd5c5", roughness: 0.88, side: THREE.DoubleSide });
  const crateMat = new THREE.MeshStandardMaterial({ color: "#b9925c", roughness: 0.82, side: THREE.DoubleSide });
  ownedMaterials.push(logMat, sailMat, crateMat);

  const logGeo = new THREE.CylinderGeometry(0.16, 0.16, 3.6, 8).rotateZ(Math.PI / 2);
  const mastGeo = new THREE.CylinderGeometry(0.06, 0.08, 2.6, 8);
  const sparGeo = new THREE.CylinderGeometry(0.04, 0.04, 1.8, 6).rotateX(Math.PI / 2);
  const sailGeo = new THREE.PlaneGeometry(1.6, 1.4);
  const crateGeo = new THREE.BoxGeometry(0.6, 0.5, 0.55);
  ownedGeos.push(logGeo, mastGeo, sparGeo, sailGeo, crateGeo);

  const g = new THREE.Group();
  for (let i = -3; i <= 3; i++) {
    const log = new THREE.Mesh(logGeo, logMat);
    log.position.set(0, 0.16, i * 0.34);
    g.add(log);
  }
  const mast = new THREE.Mesh(mastGeo, logMat);
  mast.position.set(0, 1.45, 0);
  const spar = new THREE.Mesh(sparGeo, logMat);
  spar.position.set(0, 2.35, 0);
  const sail = new THREE.Mesh(sailGeo, sailMat);
  sail.position.set(0.05, 1.65, 0);
  sail.rotation.y = Math.PI / 2;
  const crate = new THREE.Mesh(crateGeo, crateMat);
  crate.position.set(-0.55, 0.55, 0.25);
  g.add(mast, spar, sail, crate);
  return shadowed(g);
}

interface FaderEntry {
  root: THREE.Object3D;
  set: (amount: number) => void;
  materials: THREE.Material[];
}

function createMaterialFader(
  root: THREE.Object3D,
  displacedMaterials?: Set<THREE.Material>,
): FaderEntry {
  const own: { m: THREE.Material; opacity: number; transparent: boolean }[] = [];
  const cloned = new Map<THREE.Material, THREE.Material>();
  const cloneMat = (m: THREE.Material): THREE.Material => {
    displacedMaterials?.add(m);
    const hit = cloned.get(m);
    if (hit) return hit;
    const c = m.clone();
    if (listMaterialHookIds(m).length === 0) {
      c.onBeforeCompile = m.onBeforeCompile;
      c.customProgramCacheKey = m.customProgramCacheKey;
    }
    cloned.set(m, c);
    own.push({ m: c, opacity: m.opacity, transparent: m.transparent });
    return c;
  };
  root.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.material = Array.isArray(o.material)
        ? o.material.map(cloneMat)
        : cloneMat(o.material);
    }
  });
  return {
    root,
    materials: [...cloned.values()],
    set(amount: number) {
      const clamped = THREE.MathUtils.clamp(amount, 0, 1);
      root.visible = clamped > 0.004;
      for (const { m, opacity, transparent } of own) {
        m.opacity = opacity * clamped;
        m.transparent = transparent || clamped < 0.996;
      }
    },
  };
}

export type VoyageStage = "none" | "all" | "islet" | "wreck" | "raft";

export interface VoyageSetpiecesOptions {
  assetsBase?: string;
  texturePrefix?: string;
  palmSpecies?: Species;
  mangroveSpecies?: Species;
  initialStage?: VoyageStage;
  waterLevel?: number;
  shadowCenter?: readonly [number, number, number] | THREE.Vector3;
  shadowReach?: number;
  shadedFog?: number;
}

export interface VoyageSetpiecesHandle {
  group: THREE.Group;
  anchors: {
    islet: SetAnchor;
    shipwreck: SetAnchor;
    raft: SetAnchor;
  };
  parts: {
    islet: THREE.Object3D;
    wreck: THREE.Object3D;
    flotsam: THREE.Object3D;
    raft: THREE.Object3D;
  };
  islet: VoyageIsletHandle;
  flotsam: FlotsamPatchHandle;
  setVoyageTime: (t: number) => void;
  reveal: (t: number) => void;
  showVoyageStage: (stage: VoyageStage) => void;
  setShadowBounds: (
    center: readonly [number, number, number] | THREE.Vector3,
    reach: number,
  ) => void;
  setWaterLevel: (y: number) => void;
  dispose: () => void;
}

export async function createVoyageSetpieces(
  opts: VoyageSetpiecesOptions = {},
): Promise<VoyageSetpiecesHandle> {
  const group = new THREE.Group();
  group.name = "Voyage";

  const heading = Math.atan2(VOYAGE_LANE.heading.x, VOYAGE_LANE.heading.y);
  const turn = (x: number, y: number, z: number) => new THREE.Euler(x, y, z, "YXZ");

  const isletPos = voyageLaneAt(voyageAlongAt(VOYAGE_PASS.islet) + 12, 11);
  const wreckPos = voyageLaneAt(voyageAlongAt(VOYAGE_PASS.wreck), -8);
  const flotsamAlong = voyageAlongAt(VOYAGE_PASS.wreck) - 12;
  const raftPos = voyageLaneAt(voyageAlongAt(VOYAGE_PASS.raft), 3.5);

  const ownedMaterials: THREE.Material[] = [];
  const ownedGeos: THREE.BufferGeometry[] = [];
  const loadedModels: THREE.Object3D[] = [];
  const displacedLoadedMaterials = new Set<THREE.Material>();

  const placeProp = async (
    rel: string,
    name: string,
    height: number,
    at: THREE.Vector2,
    y: number,
    rot: THREE.Euler,
    fallback: () => THREE.Group,
  ): Promise<{ holder: THREE.Group; fromLoadModel: boolean }> => {
    const loaded = await tryLoadOptionalModel(opts.assetsBase, rel, name);
    let root: THREE.Object3D;
    let fromLoadModel = false;
    if (loaded) {
      loadedModels.push(loaded);
      fromLoadModel = true;
      root = standModel(loaded, height);
      setupFlotsamSubtree(root);
    } else {
      root = standModel(fallback(), height);
    }
    const holder = new THREE.Group();
    holder.name = name;
    holder.add(root);
    holder.position.set(at.x, y, at.y);
    holder.rotation.copy(rot);
    return { holder, fromLoadModel };
  };

  let isletHandle: VoyageIsletHandle | null = null;
  let flotsamHandle: FlotsamPatchHandle | null = null;
  const faders: Array<{ pass: number; fader: FaderEntry }> = [];
  let disposed = false;

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    group.removeFromParent();
    isletHandle?.dispose();
    flotsamHandle?.dispose();
    const faderMaterials: THREE.Material[] = [];
    for (const { fader } of faders) {
      for (const m of fader.materials) {
        m.dispose();
        faderMaterials.push(m);
      }
    }
    for (const m of displacedLoadedMaterials) m.dispose();
    for (const m of loadedModels) disposeObject3D(m, { skipMaterials: faderMaterials });
    for (const g of ownedGeos) g.dispose();
    for (const m of ownedMaterials) m.dispose();
  };

  try {
    const [isletResult, wreckResult, flotsamResult, raftResult] = await Promise.allSettled([
      createVoyageIslet({
        assetsBase: opts.assetsBase,
        texturePrefix: opts.texturePrefix,
        center: isletPos,
        palmSpecies: opts.palmSpecies,
        mangroveSpecies: opts.mangroveSpecies,
        waterLevel: opts.waterLevel,
        shadowCenter: opts.shadowCenter,
        shadowReach: opts.shadowReach,
        shadedFog: opts.shadedFog,
      }),
      placeProp(
        "models/rusty-trawler.glb",
        "Wrecked trawler",
        7.2,
        wreckPos,
        -2.6,
        turn(0.1, heading + 2.2, 0.42),
        () => makeProceduralTrawler(ownedMaterials, ownedGeos),
      ),
      createFlotsamPatch({
        assetsBase: opts.assetsBase,
        along: flotsamAlong,
        seed: 3,
      }),
      placeProp(
        "models/drift-raft.glb",
        "Raft",
        2.9,
        raftPos,
        -0.32,
        turn(0.03, heading + 0.7, -0.04),
        () => makeProceduralRaft(ownedMaterials, ownedGeos),
      ),
    ]);

    if (isletResult.status === "fulfilled") isletHandle = isletResult.value;
    if (flotsamResult.status === "fulfilled") flotsamHandle = flotsamResult.value;

    for (const res of [isletResult, wreckResult, flotsamResult, raftResult]) {
      if (res.status === "rejected") throw res.reason;
    }

    const wreckPlaced = (wreckResult as PromiseFulfilledResult<{ holder: THREE.Group; fromLoadModel: boolean }>).value;
    const raftPlaced = (raftResult as PromiseFulfilledResult<{ holder: THREE.Group; fromLoadModel: boolean }>).value;
    const settledIslet = isletHandle!;
    const settledFlotsam = flotsamHandle!;

    const wreckGroup = wreckPlaced.holder;
    const raftGroup = raftPlaced.holder;

    group.add(settledIslet.group, wreckGroup, settledFlotsam.group, raftGroup);

    const isletFader = createMaterialFader(settledIslet.group);
    faders.push({ pass: VOYAGE_PASS.islet, fader: isletFader });
    const wreckFader = createMaterialFader(
      wreckGroup,
      wreckPlaced.fromLoadModel ? displacedLoadedMaterials : undefined,
    );
    faders.push({ pass: VOYAGE_PASS.wreck, fader: wreckFader });
    const flotsamFader = createMaterialFader(settledFlotsam.group);
    faders.push({ pass: VOYAGE_PASS.wreck, fader: flotsamFader });
    const raftFader = createMaterialFader(
      raftGroup,
      raftPlaced.fromLoadModel ? displacedLoadedMaterials : undefined,
    );
    faders.push({ pass: VOYAGE_PASS.raft, fader: raftFader });

    const setVoyageTime = (t: number) => {
      if (disposed) return;
      for (const { pass, fader } of faders) {
        const amt = smooth(t - pass, ...VOYAGE_FADE.in) * (1 - smooth(t - pass, ...VOYAGE_FADE.out));
        fader.set(amt);
      }
    };

    const showVoyageStage = (stage: VoyageStage) => {
      if (disposed) return;
      isletFader.set(stage === "all" || stage === "islet" ? 1 : 0);
      wreckFader.set(stage === "all" || stage === "wreck" ? 1 : 0);
      flotsamFader.set(stage === "all" || stage === "wreck" ? 1 : 0);
      raftFader.set(stage === "all" || stage === "raft" ? 1 : 0);
    };

    if (opts.initialStage) showVoyageStage(opts.initialStage);
    else setVoyageTime(-Infinity);

    const anchors = {
      islet: { pos: new THREE.Vector3(isletPos.x, 0, isletPos.y), yaw: heading },
      shipwreck: { pos: new THREE.Vector3(wreckPos.x, -2.6, wreckPos.y), yaw: heading + 2.2 },
      raft: { pos: new THREE.Vector3(raftPos.x, -0.32, raftPos.y), yaw: heading + 0.7 },
    };

    return {
      group,
      anchors,
      parts: {
        islet: settledIslet.group,
        wreck: wreckGroup,
        flotsam: settledFlotsam.group,
        raft: raftGroup,
      },
      islet: settledIslet,
      flotsam: settledFlotsam,
      setVoyageTime,
      reveal: setVoyageTime,
      showVoyageStage,
      setShadowBounds: (center, reach) => {
        if (disposed) return;
        settledIslet.ground.setShadowBounds(center, reach);
      },
      setWaterLevel: (y) => {
        if (disposed) return;
        settledIslet.ground.setWaterLevel(y);
      },
      dispose: cleanup,
    };
  } catch (err) {
    cleanup();
    throw err;
  }
}
