import { standModel } from "film-stage/assets";
import { createCanvas } from "film-stage/canvas";
import {
  applySoakedBark,
  createDriftingLeaves,
  createMudLitter,
  type DriftingLeavesHandle,
  type MudLitterHandle,
  type SoakedBarkHandle,
} from "film-stage/coastal-fx";
import { signedFbm, markUnderwater } from "film-stage/nature";
import * as THREE from "three";

import { createFelledLog, type FelledLogHandle } from "./outdoor-kit";
import { cloneBorrowedModel, createRng, disposeObject3D, shadowed } from "./shared";

export interface SwampBankLitterPropOptions {
  radius?: number;
  seed?: number;
  mudColor?: THREE.ColorRepresentation;
  showMudPatch?: boolean;
  underwater?: boolean;
}

export interface SwampBankLitterPropHandle {
  group: THREE.Group;
  litter: MudLitterHandle;
  mudPatch: THREE.Mesh | null;
  dispose: () => void;
}

const FBM_PATCH_CENTER_X = -14;
const FBM_PATCH_CENTER_Z = -8;

function createMudPatchMaps(seed: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 256;
  const rng = createRng(seed);

  const diffCanvas = createCanvas(size, size);
  const diffCtx = diffCanvas.getContext("2d");
  const bumpCanvas = createCanvas(size, size);
  const bumpCtx = bumpCanvas.getContext("2d");
  const roughCanvas = createCanvas(size, size);
  const roughCtx = roughCanvas.getContext("2d");

  if (diffCtx && bumpCtx && roughCtx) {
    diffCtx.fillStyle = "#5b4c39";
    diffCtx.fillRect(0, 0, size, size);
    bumpCtx.fillStyle = "#808080";
    bumpCtx.fillRect(0, 0, size, size);
    roughCtx.fillStyle = "#989898";
    roughCtx.fillRect(0, 0, size, size);

    for (let i = 0; i < 1400; i++) {
      const x = rng() * size;
      const y = rng() * size;
      const rx = 1.5 + rng() * 11;
      const ry = 1.0 + rng() * 7;
      const rot = rng() * Math.PI;
      const v = rng();

      const shade = Math.round(46 + v * 58);
      diffCtx.fillStyle = `rgba(${shade + 14}, ${shade + 6}, ${Math.round(shade * 0.78)}, ${0.16 + rng() * 0.25})`;
      diffCtx.beginPath();
      diffCtx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
      diffCtx.fill();

      const b = Math.round(60 + v * 150);
      bumpCtx.fillStyle = `rgba(${b}, ${b}, ${b}, 0.28)`;
      bumpCtx.beginPath();
      bumpCtx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
      bumpCtx.fill();

      const r = Math.round(70 + (1 - v) * 145);
      roughCtx.fillStyle = `rgba(${r}, ${r}, ${r}, 0.25)`;
      roughCtx.beginPath();
      roughCtx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
      roughCtx.fill();
    }
  }

  const wrap = (canvas: ReturnType<typeof createCanvas>, srgb: boolean) => {
    const tex = new THREE.CanvasTexture(canvas as unknown as HTMLCanvasElement);
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 3);
    tex.anisotropy = 8;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: wrap(diffCanvas, true),
    bumpMap: wrap(bumpCanvas, false),
    roughnessMap: wrap(roughCanvas, false),
  };
}

function createRadialDiscGeometry(
  radius: number,
  rings: number,
  segments: number,
  heightAt: (x: number, z: number) => number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  positions.push(0, heightAt(0, 0), 0);
  uvs.push(0.5, 0.5);

  for (let r = 1; r <= rings; r++) {
    const frac = r / rings;
    const rad = radius * frac;
    const edgeFade = Math.max(0, 1 - frac ** 5);
    for (let s = 0; s <= segments; s++) {
      const a = (s / segments) * Math.PI * 2;
      const x = Math.cos(a) * rad;
      const z = Math.sin(a) * rad;
      const y = r === rings ? 0 : Math.max(0, heightAt(x, z) * edgeFade);
      positions.push(x, y, z);
      uvs.push(0.5 + (x / (radius * 2)), 0.5 + (z / (radius * 2)));
    }
  }

  const ringStride = segments + 1;
  for (let s = 0; s < segments; s++) {
    indices.push(0, 1 + s + 1, 1 + s);
  }
  for (let r = 1; r < rings; r++) {
    const rowA = 1 + (r - 1) * ringStride;
    const rowB = 1 + r * ringStride;
    for (let s = 0; s < segments; s++) {
      const a = rowA + s;
      const b = rowA + s + 1;
      const c = rowB + s;
      const d = rowB + s + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createWaterDiscMaps(seed: number): {
  alphaMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 256;
  const alphaCanvas = createCanvas(size, size);
  const alphaCtx = alphaCanvas.getContext("2d");
  if (alphaCtx) {
    const grad = alphaCtx.createRadialGradient(size / 2, size / 2, size * 0.16, size / 2, size / 2, size * 0.49);
    grad.addColorStop(0, "#ffffff");
    grad.addColorStop(0.65, "#d8d8d8");
    grad.addColorStop(1, "#000000");
    alphaCtx.fillStyle = grad;
    alphaCtx.fillRect(0, 0, size, size);
  }
  const alphaTex = new THREE.CanvasTexture(alphaCanvas as unknown as HTMLCanvasElement);
  alphaTex.colorSpace = THREE.NoColorSpace;
  alphaTex.needsUpdate = true;

  const bumpCanvas = createCanvas(size, size);
  const bumpCtx = bumpCanvas.getContext("2d");
  if (bumpCtx) {
    const rng = createRng(seed);
    bumpCtx.fillStyle = "#808080";
    bumpCtx.fillRect(0, 0, size, size);
    for (let i = 0; i < 420; i++) {
      const v = Math.round(108 + rng() * 40);
      bumpCtx.strokeStyle = `rgba(${v}, ${v}, ${v}, 0.25)`;
      bumpCtx.lineWidth = 1 + rng() * 2;
      bumpCtx.beginPath();
      const x = rng() * size;
      const y = rng() * size;
      bumpCtx.moveTo(x - 10 - rng() * 14, y);
      bumpCtx.quadraticCurveTo(x, y + (rng() - 0.5) * 6, x + 10 + rng() * 14, y);
      bumpCtx.stroke();
    }
  }
  const bumpTex = new THREE.CanvasTexture(bumpCanvas as unknown as HTMLCanvasElement);
  bumpTex.colorSpace = THREE.NoColorSpace;
  bumpTex.wrapS = bumpTex.wrapT = THREE.RepeatWrapping;
  bumpTex.repeat.set(2, 2);
  bumpTex.needsUpdate = true;

  return { alphaMap: alphaTex, bumpMap: bumpTex };
}

export function createSwampBankLitterProp(
  opts: SwampBankLitterPropOptions = {},
): SwampBankLitterPropHandle {
  const radius = Math.max(0.6, opts.radius ?? 1.6);
  const seed = opts.seed ?? 404;
  const group = new THREE.Group();
  group.name = "SwampBankLitter";

  const localHeightAt = (lx: number, lz: number): number => {
    const r2 = (lx * lx + lz * lz) / (radius * radius);
    if (r2 >= 1) return -0.04;
    const dome = (1 - r2) ** 0.75 * 0.14;
    const bump = signedFbm(lx * 1.4 + seed * 0.07, lz * 1.4 - seed * 0.05, 3) * 0.025 * (1 - r2);
    return 0.045 + dome + bump;
  };

  let mudPatch: THREE.Mesh | null = null;
  let mudGeo: THREE.BufferGeometry | null = null;
  let mudMat: THREE.MeshStandardMaterial | null = null;
  let mudMaps: ReturnType<typeof createMudPatchMaps> | null = null;

  if (opts.showMudPatch !== false) {
    mudGeo = createRadialDiscGeometry(radius, 18, 44, localHeightAt);
    mudMaps = createMudPatchMaps(seed + 17);
    mudMat = new THREE.MeshStandardMaterial({
      name: "SwampMudPatch",
      color: opts.mudColor ?? "#b8aa93",
      map: mudMaps.map,
      bumpMap: mudMaps.bumpMap,
      bumpScale: 0.035,
      roughnessMap: mudMaps.roughnessMap,
      roughness: 0.65,
      metalness: 0,
    });
    mudPatch = new THREE.Mesh(mudGeo, mudMat);
    mudPatch.name = "SwampMudPatch";
    mudPatch.receiveShadow = true;
    mudPatch.castShadow = false;
    if (opts.underwater !== false) markUnderwater(mudPatch);
    group.add(mudPatch);
  }

  const rBound = radius * 0.88;
  const ox = FBM_PATCH_CENTER_X;
  const oz = FBM_PATCH_CENTER_Z;
  const litter = createMudLitter({
    areas: [{ x: [ox - rBound, ox + rBound], z: [oz - rBound, oz + rBound] }],
    heightAt: (x, z) => {
      const lx = x - ox;
      const lz = z - oz;
      return lx * lx + lz * lz <= rBound * rBound ? localHeightAt(lx, lz) : -1;
    },
    forestDepthAt: (x, z) => {
      const lx = x - ox;
      const lz = z - oz;
      return 2.4 - Math.hypot(lx, lz) * 0.35;
    },
    seed,
    underwater: opts.underwater,
    name: "SwampBreathingRootsAndLeaves",
  });
  litter.group.position.set(-ox, 0, -oz);
  group.add(litter.group);

  let disposed = false;
  return {
    group,
    litter,
    mudPatch,
    dispose() {
      if (disposed) return;
      disposed = true;
      litter.dispose();
      mudPatch?.removeFromParent();
      mudGeo?.dispose();
      mudMat?.dispose();
      mudMaps?.map.dispose();
      mudMaps?.bumpMap.dispose();
      mudMaps?.roughnessMap.dispose();
      disposeObject3D(group);
      group.removeFromParent();
    },
  };
}

export interface SwampDriftLogPropOptions {
  model?: THREE.Object3D | null;
  length?: number;
  radius?: number;
  waterLevel?: number;
  leafCount?: number;
  drift?: readonly [number, number];
  areaRadius?: number;
  seed?: number;
  soakedRoughness?: number;
  showWaterBase?: boolean;
}

export interface SwampDriftLogPropHandle {
  group: THREE.Group;
  log: THREE.Object3D;
  leaves: DriftingLeavesHandle;
  soaked: SoakedBarkHandle;
  setWaterLevel: (y: number) => void;
  update: (t: number) => void;
  dispose: () => void;
}

export function createSwampDriftLogProp(
  opts: SwampDriftLogPropOptions = {},
): SwampDriftLogPropHandle {
  const length = Math.max(0.6, opts.length ?? 2.4);
  const radius = Math.max(0.06, opts.radius ?? 0.21);
  const waterLevel = opts.waterLevel ?? 0;
  const areaRadius = Math.max(0.8, opts.areaRadius ?? 1.65);
  const seed = opts.seed ?? 8;

  const group = new THREE.Group();
  group.name = "SwampDriftLog";

  let felledHandle: FelledLogHandle | null = null;
  let log: THREE.Object3D;
  const borrowedModel = Boolean(opts.model);

  if (opts.model) {
    const cloned = cloneBorrowedModel(opts.model);
    log = standModel(cloned, radius * 2.2);
    log.name = "SwampDriftLogMesh";
    shadowed(log);
  } else {
    felledHandle = createFelledLog({
      length,
      radius,
      barkColor: "#584838",
      seed,
    });
    log = felledHandle.group;
    log.name = "SwampDriftLogMesh";
  }

  log.position.set(0, waterLevel - radius * 0.42, 0);
  log.rotation.set(0.02, 0.34, 0.04);
  markUnderwater(log);
  group.add(log);

  const soaked = applySoakedBark(log, {
    waterLevel,
    soakedRoughness: opts.soakedRoughness ?? 0.3,
    cloneMaterials: borrowedModel,
  });

  const leaves = createDriftingLeaves({
    count: opts.leafCount ?? 26,
    area: { x: [-areaRadius * 0.88, areaRadius * 0.88], z: [-areaRadius * 0.88, areaRadius * 0.88] },
    drift: opts.drift ?? [0.06, 0.24],
    seed,
    y: waterLevel + 0.014,
    name: "SwampDriftingLeaves",
  });
  group.add(leaves.mesh);

  let waterMesh: THREE.Mesh | null = null;
  let waterGeo: THREE.BufferGeometry | null = null;
  let waterMat: THREE.MeshStandardMaterial | null = null;
  let waterMaps: ReturnType<typeof createWaterDiscMaps> | null = null;
  if (opts.showWaterBase !== false) {
    waterGeo = new THREE.CircleGeometry(areaRadius * 1.08, 40);
    waterGeo.rotateX(-Math.PI / 2);
    waterMaps = createWaterDiscMaps(seed + 31);
    waterMat = new THREE.MeshStandardMaterial({
      name: "SwampWaterDisc",
      color: "#3f4629",
      roughness: 0.09,
      metalness: 0.08,
      alphaMap: waterMaps.alphaMap,
      bumpMap: waterMaps.bumpMap,
      bumpScale: 0.012,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    waterMesh = new THREE.Mesh(waterGeo, waterMat);
    waterMesh.name = "SwampWaterDisc";
    waterMesh.position.y = waterLevel;
    waterMesh.receiveShadow = true;
    group.add(waterMesh);
  }

  let disposed = false;
  return {
    group,
    log,
    leaves,
    soaked,
    setWaterLevel(y: number) {
      if (!Number.isFinite(y) || disposed) return;
      soaked.setWaterLevel(y);
      log.position.y = y - radius * 0.42;
      leaves.mesh.position.y = y - waterLevel;
      if (waterMesh) waterMesh.position.y = y;
    },
    update(t: number) {
      if (disposed) return;
      leaves.update(t);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      leaves.dispose();
      soaked.dispose();
      felledHandle?.dispose();
      waterMesh?.removeFromParent();
      waterGeo?.dispose();
      waterMat?.dispose();
      waterMaps?.alphaMap.dispose();
      waterMaps?.bumpMap.dispose();
      disposeObject3D(group);
      group.removeFromParent();
    },
  };
}
