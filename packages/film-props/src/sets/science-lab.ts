import { loadModel, loadSurface, metreUv } from "film-stage/assets";
import { createCanvas } from "film-stage/canvas";
import { createAreaLight } from "film-stage/lights";
import { loadMangroves, plantSpecies, type Species, type Spot } from "film-stage/nature";
import { box, wall } from "film-stage/set-kit";
import { clearGlass } from "film-stage/surfaces";
import * as THREE from "three";

import { createWallTV, type WallTVHandle } from "../electronics";
import { createHingedDoor, createPottedPlant, createWallClock, type HingedDoorHandle, type WallClockHandle } from "../home";
import { createBenchGlassware } from "../lab-glassware";
import { pbrConcrete, pbrPlaster, pbrWood } from "../materials";
import {
  type AssetRecommendation,
  collectOwnedMaterialTextures,
  disposeLight,
  disposeObject3D,
  isMarkedShared,
  shadowed,
  yieldSetStage,
} from "../shared";
import type { SetAnchor, SetGiSpec, SetHandle, SetLightHint, SetProgressiveOptions } from "./types";

export const SCIENCE_LAB_ASSETS: readonly AssetRecommendation[] = [
  { slot: "chemLab", id: "sketchfab:afe17ff6e7a346f88cad508a42b5a8ee", license: "CC BY 4.0", note: "1-bay chemistry lab casework & instruments (repeated 3 bays)" },
  { slot: "plaster", id: "polyhaven:painted_plaster_wall", license: "CC0 1.0", note: "2k painted plaster walls & pillars" },
  { slot: "tiles", id: "ambientcg:Tiles141", license: "CC0 1.0", note: "2k lab & hallway tiled floor" },
  { slot: "walnutVeneer", id: "polyhaven:walnut_veneer_02", license: "CC0 1.0", note: "2k walnut veneer cabinets & fume hoods" },
  { slot: "outsideGround", id: "polyhaven:brown_mud_leaves_01", license: "CC0 1.0", note: "2k exterior forest ground outside windows" },
  { slot: "mangroveTrees", id: "local:mangrove-lods.glb", license: "CC BY 4.0", note: "26 exterior trees visible through back & right windows" },
  { slot: "daySky", id: "polyhaven:kloofendal_48d_partly_cloudy_puresky", license: "CC0 1.0", note: "4k daytime tropical sky" },
  { slot: "sunsetSky", id: "polyhaven:belfast_sunset_puresky", license: "CC0 1.0", note: "4k sunset timelapse sky" },
];

const MODEL_REL = "models/chem-lab.glb";
const MODEL_SCALE = 18;
const BAY = 6.51;
const DEFAULT_BAYS = 3;
const THICK = 0.14;
const WINDOW_WIDE = 1.44;
const BAR = 0.05;

export const SCIENCE_LAB_ROOM = {
  x: [-3.3, -3.3 + BAY * DEFAULT_BAYS] as const,
  z: [-4.74, 4.62] as const,
  height: 2.81,
} as const;

export const SCIENCE_LAB_DOOR = {
  x: -2.055,
  width: 0.97,
  height: 1.98,
} as const;

export const SCIENCE_LAB_SCREEN = {
  x: SCIENCE_LAB_ROOM.x[0] + 0.04,
  y: 1.95,
  z: -1.75,
  width: 1.9,
} as const;

export const SCIENCE_LAB_LIGHTING_SPEC = {
  sun: { mood: "day", az: 148, el: 22, color: "#fff1dc", power: 6.4, lift: 1.1, turn: 84, haze: 0, sky: 0.3 },
  shadowFocus: [6.5, 0, 0] as const,
  shadowExtent: 13,
  shadowRadius: 1.3,
  indoorFill: 0.45,
  indoorEnv: 0.2,
  hemisphereSky: "#eef1f4",
  hemisphereGround: "#d6d3cc",
  envPreset: "room" as const,
  exposure: 2.255,
  agxLook: "punchy" as const,
  grade: { temp: 4, contrast: 7, saturation: 4 } as const,
} as const;

const HALL = {
  x: [-3.1, -1.0] as const,
  z: [-7.6, SCIENCE_LAB_ROOM.z[0] - 0.14] as const,
} as const;

const WINDOWS = [
  [-2.84, -1.4],
  [1.68, 3.12],
] as const;

const BACK_WINDOWS = [4.55, 10.8] as const;
const SILL = [1.08, 2.58] as const;
const PANELS_Z = [-3.06, -0.06, 2.94] as const;

function buildPanelCoords(x1: number, bays: number): readonly (readonly [number, number])[] {
  const cols = bays === 3 ? 6 : Math.max(2, Math.floor((x1 - 0.4 - -1.545) / 3) + 1);
  return Array.from({ length: cols }, (_, i) => -1.545 + 3 * i)
    .filter((px) => px <= x1 - 0.4)
    .flatMap((x) => PANELS_Z.map((z) => [x, z] as const));
}

function buildBackWindowCenters(x1: number, bays: number): readonly number[] {
  if (bays <= 1) return [];
  if (bays === 3) return BACK_WINDOWS;
  return Array.from({ length: bays - 1 }, (_, i) => 4.55 + i * 6.25).filter(
    (wx) => wx + WINDOW_WIDE <= x1 + 0.1,
  );
}

const HIDDEN = new Set([
  "pPlane1",
  "pPlane23",
  "pPlane24",
  "pPlane26",
  "polySurface653",
  "pPlane27",
  "pPlane40",
  "pCube88",
  "pCube90",
  "pCube135",
  "pCube151",
  "pCube152",
  "pCube153",
  "pCube154",
]);

const WORKTOP = [0.95, 1.12] as const;
const SEATS = new Set(["polySurface521"]);
const PILLARS = new Set(["pCube42", "pCube43", "pCube44", "pCube45", "pCube91"]);
const LEFT_WALL = (x: number, z: number) => x < -2.9 || (x < -1.9 && Math.abs(z) < 3.6);
const RIGHT_WALL = (x: number) => x > 2.3;

export type ScienceLabAnchor =
  | "doorway"
  | "hallway"
  | "screenFront"
  | "writerSpot"
  | "pointerSpot"
  | "thirdSpot"
  | "wideCornerCam";

export type ScienceLabPart =
  | "floor"
  | "ceiling"
  | "walls"
  | "hallway"
  | "casework"
  | "glassware"
  | "door"
  | "tv"
  | "clock"
  | "lights"
  | "exterior"
  | "plants";

export interface ScienceLabModels {
  chemLab?: THREE.Object3D | null;
}

export interface ScienceLabSurfaces {
  plaster?: THREE.MeshStandardMaterial;
  tiles?: THREE.MeshStandardMaterial;
  outside?: THREE.MeshStandardMaterial;
  wood?: THREE.MeshStandardMaterial;
}

export interface ScienceLabTextures {
  screenMap?: THREE.Texture | null;
}

export interface ScienceLabState {
  lit?: number;
  screen?: number;
  hour?: number;
}

export interface ScienceLabTrees {
  red: Species;
  tall: Species;
  update?: (t: number, wind?: number) => void;
  setShadowBounds?: (center: readonly [number, number, number] | THREE.Vector3, reach: number) => void;
  dispose?: () => void;
}

export interface ScienceLabSetOptions {
  assetsBase?: string;
  bays?: number;
  areaLights?: boolean;
  exterior?: boolean;
  pottedPlants?: boolean;
  lit?: number;
  screen?: number;
  hour?: number;
  doorOpen?: number;
  models?: ScienceLabModels;
  surfaces?: ScienceLabSurfaces;
  textures?: ScienceLabTextures;
  trees?: ScienceLabTrees | null;
  progressive?: SetProgressiveOptions;
}

export interface ScienceLabHandle extends SetHandle<ScienceLabAnchor, ScienceLabPart> {
  giSpec: SetGiSpec;
  recommendedLights: readonly SetLightHint[];
  lightingPresetIds: readonly ["scienceLab"];
  door: HingedDoorHandle;
  clock: WallClockHandle;
  tv: WallTVHandle;
  lamps: THREE.RectAreaLight[];
  screenGlow: THREE.PointLight;
  hallLight: THREE.PointLight;
  setState: (state: ScienceLabState) => void;
  showScreen: (texture: THREE.Texture) => void;
  setCutaway: (open: boolean) => void;
}

function createLabRng(seed: number): () => number {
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

async function tryLoadLabSurface(
  base: string | undefined,
  rel: string,
  ownedTextures: THREE.Texture[],
  opts: Parameters<typeof loadSurface>[1] = {},
): Promise<THREE.MeshStandardMaterial | null> {
  if (base === undefined) return null;
  try {
    const mat = await loadSurface(joinAssetUrl(base, rel), {
      breakTiling: true,
      ...opts,
    });
    collectOwnedMaterialTextures(mat, ownedTextures);
    return mat;
  } catch {
    return null;
  }
}

async function tryLoadLabModel(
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

const partName = (o: THREE.Object3D): string => o.name.replace(/_lambert\d+(_\d+)+$/, "");

function bay(model: THREE.Object3D, i: number, bays: number): THREE.Object3D {
  const copy = i ? model.clone() : model;
  copy.position.x = i * BAY;
  const b = new THREE.Box3();
  const centre = new THREE.Vector3();
  copy.updateMatrixWorld(true);
  copy.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !o.visible) return;
    b.setFromObject(o).getCenter(centre);
    const x = centre.x - i * BAY;
    if ((i > 0 && LEFT_WALL(x, centre.z)) || (i < bays - 1 && RIGHT_WALL(x))) o.visible = false;
  });
  return copy;
}

function dressCaseworkMesh(mesh: THREE.Mesh, wood: THREE.Material, resin: THREE.Material): void {
  const flat = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
  const pos = flat.getAttribute("position");
  const nor = flat.getAttribute("normal");
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const face = new THREE.Vector3();
  const corners = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const tris = pos.count / 3;
  const top: boolean[] = [];

  for (let t = 0; t < tris; t++) {
    corners.forEach((c, k) => c.fromBufferAttribute(pos, t * 3 + k).applyMatrix4(mesh.matrixWorld));
    face.subVectors(corners[2]!, corners[1]!).cross(p.subVectors(corners[0]!, corners[1]!)).normalize();
    const y = (corners[0]!.y + corners[1]!.y + corners[2]!.y) / 3;
    top.push(Math.abs(face.y) > 0.9 && y > WORKTOP[0] && y < WORKTOP[1]);
  }

  const order = [...Array(tris).keys()].sort((a, b) => Number(top[a]) - Number(top[b]));
  const outPos = new Float32Array(pos.count * 3);
  const outNor = new Float32Array(pos.count * 3);
  const outUv = new Float32Array(pos.count * 2);

  order.forEach((t, slot) => {
    for (let k = 0; k < 3; k++) {
      const i = t * 3 + k;
      const o = slot * 3 + k;
      outPos.set([pos.getX(i), pos.getY(i), pos.getZ(i)], o * 3);
      outNor.set([nor.getX(i), nor.getY(i), nor.getZ(i)], o * 3);
      p.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      n.fromBufferAttribute(nor, i).applyMatrix3(normalMatrix);
      const [ax, ay, az] = [Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)];
      outUv.set(ay >= ax && ay >= az ? [p.x, p.z] : ax >= az ? [p.z, p.y] : [p.x, p.y], o * 2);
    }
  });

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(outPos, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(outNor, 3));
  g.setAttribute("uv", new THREE.BufferAttribute(outUv, 2));
  const tops = top.filter(Boolean).length;
  g.addGroup(0, (tris - tops) * 3, 0);
  g.addGroup((tris - tops) * 3, tops * 3, 1);
  flat.dispose();
  mesh.geometry = g;
  mesh.material = [wood, resin];
  if (mesh.userData?.borrowedGeometry === true) {
    mesh.userData = { ...mesh.userData, borrowedGeometry: false };
  }
}

interface LabCaseworkPalette {
  steel: THREE.MeshStandardMaterial;
  resin: THREE.MeshPhysicalMaterial;
  enamel: THREE.MeshPhysicalMaterial;
  plastic: THREE.MeshStandardMaterial;
  vinyl: THREE.MeshStandardMaterial;
  glass: THREE.MeshPhysicalMaterial;
  amber: THREE.MeshPhysicalMaterial;
}

function createCaseworkPalette(ownedMaterials: THREE.Material[]): LabCaseworkPalette {
  const steel = new THREE.MeshStandardMaterial({ name: "Lab steel", color: "#b9bcc0", roughness: 0.3, metalness: 1 });
  const resin = new THREE.MeshPhysicalMaterial({
    name: "Epoxy resin worktop",
    color: "#1b1d1f",
    roughness: 0.32,
    clearcoat: 0.5,
    clearcoatRoughness: 0.25,
  });
  const enamel = new THREE.MeshPhysicalMaterial({
    name: "Instrument enamel",
    color: "#dedcd5",
    roughness: 0.4,
    clearcoat: 0.3,
    clearcoatRoughness: 0.3,
  });
  const plastic = new THREE.MeshStandardMaterial({ name: "Lab grey plastic", color: "#8d9196", roughness: 0.5 });
  const vinyl = new THREE.MeshStandardMaterial({ name: "Stool vinyl", color: "#222428", roughness: 0.55 });
  const glass = clearGlass({ name: "Lab glass" });
  const amber = new THREE.MeshPhysicalMaterial({
    name: "Amber glass",
    color: "#5a2a0a",
    roughness: 0.06,
    transparent: true,
    opacity: 0.82,
    clearcoat: 1,
    depthWrite: false,
  });
  ownedMaterials.push(steel, resin, enamel, plastic, vinyl, glass, amber);
  return { steel, resin, enamel, plastic, vinyl, glass, amber };
}

function collectMaterialTextures(mat: THREE.Material, out: Set<THREE.Texture>): void {
  const addTex = (val: unknown) => {
    if (val instanceof THREE.Texture && !val.isRenderTargetTexture && !isMarkedShared(val)) {
      out.add(val);
    }
  };
  for (const val of Object.values(mat)) {
    addTex(val);
  }
  if (mat instanceof THREE.ShaderMaterial && mat.uniforms) {
    for (const uniform of Object.values(mat.uniforms)) {
      const val = uniform?.value;
      if (Array.isArray(val)) {
        for (const item of val) addTex(item);
      } else {
        addTex(val);
      }
    }
  }
}

function collectNonSharedSubtreeResources(
  root: THREE.Object3D,
  includeSharedMaterialTextures = false,
): {
  geometries: Set<THREE.BufferGeometry>;
  materials: Set<THREE.Material>;
  textures: Set<THREE.Texture>;
} {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  root.traverse((obj) => {
    const withGeo = obj as THREE.Object3D & { geometry?: THREE.BufferGeometry };
    if (withGeo.geometry && !isMarkedShared(withGeo.geometry)) {
      geometries.add(withGeo.geometry);
    }
    const withMat = obj as THREE.Object3D & {
      material?: THREE.Material | THREE.Material[];
      customDepthMaterial?: THREE.Material | null;
      customDistanceMaterial?: THREE.Material | null;
    };
    const addMat = (mat: THREE.Material | null | undefined) => {
      if (!mat) return;
      const nonShared = !isMarkedShared(mat);
      if (nonShared) materials.add(mat);
      if (nonShared || includeSharedMaterialTextures) {
        collectMaterialTextures(mat, textures);
      }
    };
    if (Array.isArray(withMat.material)) {
      for (const m of withMat.material) addMat(m);
    } else {
      addMat(withMat.material);
    }
    addMat(withMat.customDepthMaterial);
    addMat(withMat.customDistanceMaterial);
  });
  return { geometries, materials, textures };
}

function restyleLabModel(
  model: THREE.Object3D,
  wood: THREE.Material,
  paint: THREE.Material,
  palette: LabCaseworkPalette,
): void {
  const size = new THREE.Vector3();
  const bounds = new THREE.Box3();
  model.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.castShadow = o.receiveShadow = true;
    let tempNonIndexed: THREE.BufferGeometry | null = null;
    if (!o.geometry.getAttribute("normal")) {
      const generated = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      const ud: Record<string, unknown> = { ...generated.userData };
      delete ud.shared;
      delete ud.cached;
      delete ud.isPersistent;
      generated.userData = ud;
      generated.computeVertexNormals();
      tempNonIndexed = generated;
      o.geometry = generated;
      if (o.userData?.borrowedGeometry === true) {
        o.userData = { ...o.userData, borrowedGeometry: false };
      }
    }
    const matName = (o.material as THREE.Material | undefined)?.name ?? "";
    if (/^blinn[123]$/.test(matName)) {
      o.material = palette.glass;
      o.castShadow = false;
      return;
    }
    if (matName === "blinn4") {
      o.material = palette.amber;
      return;
    }
    if (matName === "pasted__blinn2" || matName === "pasted__blinn6") {
      o.material = palette.plastic;
      return;
    }
    if (PILLARS.has(partName(o))) {
      o.material = paint;
      return;
    }
    bounds.setFromObject(o).getSize(size);
    const [a, b, c] = [size.x, size.y, size.z].sort((p, q) => p - q);
    let seat: THREE.Object3D | null = o;
    while (seat && !seat.name.startsWith("chair") && !SEATS.has(partName(seat))) seat = seat.parent;
    if (a! < 0.045 && b! < 0.045) o.material = palette.steel;
    else if (seat) o.material = palette.vinyl;
    else if (bounds.min.y > WORKTOP[0] && c! < 0.8) o.material = palette.enamel;
    else if (size.y < 0.08 && size.x * size.z > 0.4) o.material = palette.resin;
    else {
      dressCaseworkMesh(o, wood, palette.resin);
      tempNonIndexed?.dispose();
    }
  });
}

function buildProceduralBay(
  i: number,
  bays: number,
  wood: THREE.Material,
  paint: THREE.Material,
  palette: LabCaseworkPalette,
): THREE.Group {
  const g = new THREE.Group();
  g.name = `ProceduralLabBay${i}`;
  const ox = i * BAY;
  const addCase = (w: number, h: number, d: number, at: readonly [number, number, number], mat: THREE.Material) =>
    box(w, h, d, mat, [at[0] + ox, at[1], at[2]], g);

  if (i === 0) {
    addCase(0.68, 0.96, 7.1, [-3.28, 0, -3.55], wood);
    addCase(0.7, 0.04, 7.12, [-3.29, 0.96, -3.55], palette.resin);
    addCase(0.32, 0.24, 0.42, [-3.12, 1.0, -0.55], palette.enamel);
  }

  for (const [bx, bw] of [
    [-0.66, 0.56],
    [0.18, 0.56],
  ] as const) {
    addCase(bw, 0.96, 4.4, [bx, 0, -2.1], wood);
    addCase(bw + 0.02, 0.04, 4.44, [bx - 0.01, 0.96, -2.12], palette.resin);
  }
  addCase(0.24, 0.04, 4.1, [-0.09, 1.55, -1.95], wood);
  for (const rz of [-1.7, 0.05, 1.8] as const) {
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.65, 10), palette.steel);
    rod.position.set(ox + 0.03, 1.32, rz);
    g.add(rod);
  }

  addCase(1.65, 0.96, 0.88, [-2.9, 0, 3.68], wood);
  addCase(1.68, 0.04, 0.9, [-2.92, 0.96, 3.67], palette.resin);

  for (const [sx, sz] of [
    [-1.15, -0.9],
    [-1.15, 1.1],
    [1.15, -0.9],
    [1.15, 1.1],
  ] as const) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.55, 10), palette.steel);
    leg.position.set(ox + sx, 0.275, sz);
    const cushion = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.06, 16), palette.vinyl);
    cushion.position.set(ox + sx, 0.58, sz);
    g.add(leg, cushion);
  }

  if (i === bays - 1) {
    addCase(1.1, 2.35, 1.8, [2.1, 0, -0.9], wood);
    addCase(1.06, 0.04, 1.76, [2.12, 0.96, -0.88], palette.resin);
    const sash = box(0.015, 0.72, 1.65, palette.glass, [2.12, 1.08, -0.82], g);
    sash.castShadow = false;
    addCase(0.45, SCIENCE_LAB_ROOM.height, 0.45, [2.65, 0, -4.65], paint);
    addCase(0.45, SCIENCE_LAB_ROOM.height, 0.45, [2.65, 0, 4.1], paint);
  }

  return shadowed(g);
}

function createAcousticTilesMaterial(ownedTextures: THREE.Texture[]): THREE.MeshStandardMaterial {
  const size = 512;
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#e3e2dc";
    ctx.fillRect(0, 0, size, size);
    const next = createLabRng(77);
    for (let i = 0; i < 9000; i++) {
      ctx.fillStyle = `rgba(120,118,110,${0.05 + next() * 0.12})`;
      ctx.fillRect(next() * size, next() * size, 1 + next() * 1.5, 1 + next() * 1.5);
    }
    const bar = size / 48;
    for (const at of [0, size / 2]) {
      ctx.fillStyle = "#d9d9d5";
      ctx.fillRect(at, 0, bar, size);
      ctx.fillRect(0, at, size, bar);
      ctx.fillStyle = "rgba(0,0,0,0.08)";
      ctx.fillRect(at + bar, 0, 2, size);
      ctx.fillRect(0, at + bar, size, 2);
    }
  }
  const map = new THREE.CanvasTexture(canvas as unknown as HTMLCanvasElement);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.setScalar(1 / 1.2);
  map.anisotropy = 8;
  ownedTextures.push(map);
  return new THREE.MeshStandardMaterial({ name: "Lab ceiling tiles", map, roughness: 0.92 });
}

function createBackWindow(
  x: number,
  wallAt: number,
  metal: THREE.Material,
  glass: THREE.Material,
): THREE.Group {
  const holder = new THREE.Group();
  holder.name = "Back window";
  const [x0, x1] = [x - WINDOW_WIDE, x + WINDOW_WIDE];
  const [y0, y1] = SILL;
  const z = wallAt - THICK / 2 - 0.03;
  box(x1 - x0, BAR, 0.06, metal, [x0, y0, z], holder);
  box(x1 - x0, BAR, 0.06, metal, [x0, y1 - BAR, z], holder);
  for (let k = 0; k <= 4; k++) {
    box(
      k % 2 ? BAR * 0.7 : BAR,
      y1 - y0,
      0.06,
      metal,
      [THREE.MathUtils.lerp(x0, x1 - BAR, k / 4), y0, z],
      holder,
    );
  }
  const pane = box(x1 - x0, y1 - y0, 0.006, glass, [x0, y0, z + 0.027], holder);
  pane.castShadow = false;
  return holder;
}

function buildProceduralExteriorTrees(spots: readonly Spot[], ownedMaterials: THREE.Material[]): THREE.Group {
  const group = new THREE.Group();
  group.name = "Lab view procedural trees";
  const trunkMat = pbrWood({ color: "#5e4a38", roughness: 0.9, resolution: 64 });
  const leafMat = new THREE.MeshStandardMaterial({ color: "#4e6d36", roughness: 0.82 });
  ownedMaterials.push(trunkMat, leafMat);

  const trunkGeo = new THREE.CylinderGeometry(0.18, 0.28, 4.2, 7);
  trunkGeo.translate(0, 2.1, 0);
  const canopyGeo = new THREE.DodecahedronGeometry(2.4, 1);
  canopyGeo.translate(0, 5.2, 0);

  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, spots.length);
  const canopies = new THREE.InstancedMesh(canopyGeo, leafMat, spots.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3();

  spots.forEach((s, idx) => {
    const factor = idx % 3 ? s.size : s.size * 1.3;
    q.setFromEuler(e.set((s.lean ?? 0) * Math.cos(s.turn * 3), s.turn, (s.lean ?? 0) * Math.sin(s.turn * 3)));
    m.compose(pos.set(s.x, s.y, s.z), q, scale.setScalar(factor));
    trunks.setMatrixAt(idx, m);
    canopies.setMatrixAt(idx, m);
  });
  trunks.instanceMatrix.needsUpdate = true;
  canopies.instanceMatrix.needsUpdate = true;
  trunks.castShadow = canopies.castShadow = true;
  trunks.receiveShadow = canopies.receiveShadow = true;
  group.add(trunks, canopies);
  return group;
}

export async function createScienceLabSet(opts: ScienceLabSetOptions = {}): Promise<ScienceLabHandle> {
  const bays = Math.max(1, Math.round(opts.bays ?? DEFAULT_BAYS));
  const useAreaLights = opts.areaLights ?? true;
  const hasExterior = opts.exterior ?? true;
  const hasPottedPlants = opts.pottedPlants ?? false;

  const group = new THREE.Group();
  group.name = "ScienceLabSet";
  const roomX1 = SCIENCE_LAB_ROOM.x[0] + BAY * bays;
  const bounds = new THREE.Box3(
    new THREE.Vector3(SCIENCE_LAB_ROOM.x[0], 0, SCIENCE_LAB_ROOM.z[0]),
    new THREE.Vector3(roomX1, SCIENCE_LAB_ROOM.height, SCIENCE_LAB_ROOM.z[1]),
  );
  group.userData.framingBounds = bounds;

  const ownedMaterials: THREE.Material[] = [];
  const ownedTextures: THREE.Texture[] = [];
  const ownedModels: THREE.Object3D[] = [];
  const skipMaterials: THREE.Material[] = [];
  const disposables: Array<{ dispose: () => void }> = [];
  let hallLight: THREE.PointLight | null = null;
  let screenGlow: THREE.PointLight | null = null;
  const lamps: THREE.RectAreaLight[] = [];
  let ceilingGroup: THREE.Group | null = null;
  let disposed = false;

  for (const m of [opts.surfaces?.plaster, opts.surfaces?.tiles, opts.surfaces?.outside, opts.surfaces?.wood]) {
    if (m) skipMaterials.push(m);
  }

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    if (hallLight) disposeLight(hallLight);
    if (screenGlow) disposeLight(screenGlow);
    for (const lamp of lamps) disposeLight(lamp);
    for (const d of disposables) d.dispose();
    for (const tex of ownedTextures) tex.dispose();
    for (const mat of ownedMaterials) mat.dispose();
    const skipOpts = skipMaterials.length ? { skipMaterials } : undefined;
    for (const model of ownedModels) disposeObject3D(model, skipOpts);
    if (ceilingGroup && !ceilingGroup.parent) disposeObject3D(ceilingGroup, skipOpts);
    disposeObject3D(group, skipOpts);
  };

  try {
    const [modelLoaded, plasterLoaded, tilesLoaded, outsideLoaded, woodLoaded, treesLoaded] = await Promise.all([
      opts.models?.chemLab !== undefined
        ? Promise.resolve(null)
        : tryLoadLabModel(opts.assetsBase, MODEL_REL, "Chemistry lab"),
      opts.surfaces?.plaster
        ? Promise.resolve(null)
        : tryLoadLabSurface(opts.assetsBase, "textures/painted_plaster_wall", ownedTextures),
      opts.surfaces?.tiles
        ? Promise.resolve(null)
        : tryLoadLabSurface(opts.assetsBase, "textures/Tiles141", ownedTextures, { color: "#d9d6cd" }),
      opts.surfaces?.outside
        ? Promise.resolve(null)
        : tryLoadLabSurface(opts.assetsBase, "textures/brown_mud_leaves_01", ownedTextures),
      opts.surfaces?.wood
        ? Promise.resolve(null)
        : tryLoadLabSurface(opts.assetsBase, "textures/walnut_veneer_02", ownedTextures, { breakTiling: false }),
      hasExterior && opts.trees === undefined && opts.assetsBase !== undefined
        ? loadMangroves(opts.assetsBase).catch(() => null)
        : Promise.resolve(null),
    ]);

    if (plasterLoaded) {
      plasterLoaded.name = "Lab wall paint";
      plasterLoaded.color.setRGB(1.7, 1.72, 1.6);
    }
    if (tilesLoaded) tilesLoaded.name = "Lab floor";
    if (woodLoaded) woodLoaded.name = "Lab casework veneer";
    const probeX = bays === 3 ? 6.5 : (SCIENCE_LAB_ROOM.x[0] + roomX1) / 2;
    if (treesLoaded) {
      treesLoaded.setShadowBounds([probeX, 0, 0], bays === 3 ? 13 : Math.max(13, (roomX1 - SCIENCE_LAB_ROOM.x[0]) * 0.67));
      disposables.push(treesLoaded);
    }

    for (const m of [plasterLoaded, tilesLoaded, outsideLoaded, woodLoaded]) {
      if (m) ownedMaterials.push(m);
    }
    if (modelLoaded) ownedModels.push(modelLoaded);

    const plaster =
      opts.surfaces?.plaster ??
      plasterLoaded ??
      pbrPlaster({ color: "#cfcfc8", roughness: 0.9, repeat: [2, 2], resolution: 128 });
    const tiles =
      opts.surfaces?.tiles ??
      tilesLoaded ??
      pbrConcrete({ color: "#d9d6cd", roughness: 0.45, repeat: [6, 4], resolution: 128 });
    const outside =
      opts.surfaces?.outside ??
      outsideLoaded ??
      pbrConcrete({ color: "#4e5234", roughness: 0.92, repeat: [20, 20], resolution: 64 });
    const wood =
      opts.surfaces?.wood ??
      woodLoaded ??
      pbrWood({ color: "#8a664b", roughness: 0.55, resolution: 128 });

    if (!opts.surfaces?.plaster && !plasterLoaded) ownedMaterials.push(plaster);
    if (!opts.surfaces?.tiles && !tilesLoaded) ownedMaterials.push(tiles);
    if (!opts.surfaces?.outside && !outsideLoaded) ownedMaterials.push(outside);
    if (!opts.surfaces?.wood && !woodLoaded) ownedMaterials.push(wood);

    const ceilingTiles = createAcousticTilesMaterial(ownedTextures);
    ownedMaterials.push(ceilingTiles);

    const [x0, x1] = [SCIENCE_LAB_ROOM.x[0], roomX1];
    const [z0, z1] = SCIENCE_LAB_ROOM.z;
    const width = x1 - x0;
    const depth = z1 - z0;

    const floorGroup = new THREE.Group();
    floorGroup.name = "Floor";
    const floor = new THREE.Mesh(
      metreUv(new THREE.PlaneGeometry(width, depth).rotateX(-Math.PI / 2), "xz"),
      tiles,
    );
    floor.position.set((x0 + x1) / 2, 0, (z0 + z1) / 2);
    floor.receiveShadow = true;
    floor.name = "Lab floor";
    floorGroup.add(floor);
    group.add(floorGroup);

    const ceilingNode = new THREE.Group();
    ceilingNode.name = "Ceiling";
    ceilingGroup = ceilingNode;
    const ceiling = new THREE.Mesh(
      metreUv(new THREE.PlaneGeometry(width, depth).rotateX(Math.PI / 2), "xz"),
      ceilingTiles,
    );
    ceiling.position.set((x0 + x1) / 2, SCIENCE_LAB_ROOM.height, (z0 + z1) / 2);
    ceiling.castShadow = ceiling.receiveShadow = true;
    ceiling.name = "Lab ceiling";
    ceilingNode.add(ceiling);

    const door = createHingedDoor({
      width: SCIENCE_LAB_DOOR.width,
      height: SCIENCE_LAB_DOOR.height,
      leafColor: "#9a7656",
      frameColor: "#8e9398",
      handleColor: "#b9bcc0",
      hingeSide: 1,
      openRad: opts.doorOpen ?? 0,
    });
    disposables.push(door);
    door.group.position.set(SCIENCE_LAB_DOOR.x, 0, z0 - THICK / 2);
    const frame = new THREE.Box3().setFromObject(door.group.getObjectByName("HingedDoorFrame")!);

    const wallsGroup = new THREE.Group();
    wallsGroup.name = "Walls";
    const backWindows = buildBackWindowCenters(x1, bays);
    const backHoles = [
      {
        u0: SCIENCE_LAB_DOOR.x + frame.min.x - x0 + THICK,
        u1: SCIENCE_LAB_DOOR.x + frame.max.x - x0 + THICK,
        v0: 0,
        v1: frame.max.y,
      },
      ...backWindows.map((x) => ({
        u0: x - WINDOW_WIDE - x0 + THICK,
        u1: x + WINDOW_WIDE - x0 + THICK,
        v0: SILL[0],
        v1: SILL[1],
      })),
    ];

    const back = wall(width + THICK * 2, SCIENCE_LAB_ROOM.height, THICK, plaster, backHoles);
    back.position.set(x0 - THICK, 0, z0 - THICK);
    const front = wall(width + THICK * 2, SCIENCE_LAB_ROOM.height, THICK, plaster);
    front.position.set(x0 - THICK, 0, z1);
    const left = wall(depth, SCIENCE_LAB_ROOM.height, THICK, plaster);
    left.rotation.y = Math.PI / 2;
    left.position.set(x0 - THICK, 0, z1);
    const right = wall(
      depth,
      SCIENCE_LAB_ROOM.height,
      THICK,
      plaster,
      WINDOWS.map(([a, b]) => ({ u0: a - z0, u1: b - z0, v0: SILL[0], v1: SILL[1] })),
    );
    right.rotation.y = -Math.PI / 2;
    right.position.set(x1 + THICK, 0, z0);
    wallsGroup.add(back, front, left, right);

    const rubber = new THREE.MeshStandardMaterial({ name: "Cove base rubber", color: "#2b2d30", roughness: 0.7 });
    const windowMetal = new THREE.MeshStandardMaterial({
      name: "Window aluminium",
      color: "#e9e9e5",
      roughness: 0.35,
      metalness: 0.6,
    });
    const windowGlass = clearGlass({ name: "Window glass" });
    ownedMaterials.push(rubber, windowMetal, windowGlass);

    const doorEdges = [
      SCIENCE_LAB_DOOR.x - SCIENCE_LAB_DOOR.width / 2 - 0.06,
      SCIENCE_LAB_DOOR.x + SCIENCE_LAB_DOOR.width / 2 + 0.06,
    ];
    for (const [ax, bx] of [
      [x0, doorEdges[0]!],
      [doorEdges[1]!, x1],
    ] as const) {
      box(bx - ax, 0.1, 0.012, rubber, [ax, 0, z0], wallsGroup);
    }
    box(width, 0.1, 0.012, rubber, [x0, 0, z1 - 0.012], wallsGroup);
    box(0.012, 0.1, depth, rubber, [x0, 0, z0], wallsGroup);
    box(0.012, 0.1, depth, rubber, [x1 - 0.012, 0, z0], wallsGroup);
    for (const wx of backWindows) {
      wallsGroup.add(createBackWindow(wx, z0, windowMetal, windowGlass));
    }
    group.add(wallsGroup, door.group);

    const hallwayGroup = new THREE.Group();
    hallwayGroup.name = "Hallway";
    const [h0, h1] = HALL.x;
    const [hz0, hz1] = HALL.z;
    const hallFloor = new THREE.Mesh(
      metreUv(new THREE.PlaneGeometry(h1 - h0, hz1 - hz0).rotateX(-Math.PI / 2), "xz"),
      tiles,
    );
    hallFloor.position.set((h0 + h1) / 2, 0, (hz0 + hz1) / 2);
    hallFloor.receiveShadow = true;
    const hallCeiling = new THREE.Mesh(
      metreUv(new THREE.PlaneGeometry(h1 - h0, hz1 - hz0).rotateX(Math.PI / 2), "xz"),
      ceilingTiles,
    );
    hallCeiling.position.set((h0 + h1) / 2, SCIENCE_LAB_ROOM.height, (hz0 + hz1) / 2);
    hallCeiling.castShadow = true;
    hallCeiling.name = "Hallway ceiling";
    const far = wall(h1 - h0, SCIENCE_LAB_ROOM.height, THICK, plaster);
    far.position.set(h0, 0, hz0 - THICK);
    const hallLeft = wall(hz1 - hz0, SCIENCE_LAB_ROOM.height, THICK, plaster);
    hallLeft.rotation.y = Math.PI / 2;
    hallLeft.position.set(h0 - THICK, 0, hz1);
    const hallRight = wall(hz1 - hz0, SCIENCE_LAB_ROOM.height, THICK, plaster);
    hallRight.rotation.y = -Math.PI / 2;
    hallRight.position.set(h1 + THICK, 0, hz0);
    hallLight = new THREE.PointLight("#f4f6ff", 6, 7, 1.6);
    hallLight.position.set(SCIENCE_LAB_DOOR.x, SCIENCE_LAB_ROOM.height - 0.3, (hz0 + hz1) / 2);
    hallwayGroup.add(hallFloor, hallCeiling, far, hallLeft, hallRight, hallLight);
    group.add(hallwayGroup);

    await yieldSetStage(opts.progressive, group, "shell");

    const caseworkGroup = new THREE.Group();
    caseworkGroup.name = "Lab casework";
    const palette = createCaseworkPalette(ownedMaterials);
    const callerModel = opts.models?.chemLab;
    const rawModel = callerModel !== undefined ? callerModel : modelLoaded;
    if (rawModel) {
      const modelRoot = callerModel !== undefined ? rawModel.clone() : rawModel;
      if (callerModel !== undefined) {
        modelRoot.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            o.userData = { ...o.userData, borrowedGeometry: true };
          }
        });
      }
      modelRoot.scale.setScalar(MODEL_SCALE);
      modelRoot.traverse((o) => {
        if (HIDDEN.has(o.name)) o.visible = false;
      });
      modelRoot.updateMatrixWorld(true);
      const preResources = callerModel === undefined ? collectNonSharedSubtreeResources(modelRoot) : null;
      try {
        restyleLabModel(modelRoot, wood, plaster, palette);
      } finally {
        if (preResources) {
          const postResources = collectNonSharedSubtreeResources(modelRoot, true);
          for (const geo of preResources.geometries) {
            if (!postResources.geometries.has(geo)) geo.dispose();
          }
          for (const mat of preResources.materials) {
            if (!postResources.materials.has(mat)) mat.dispose();
          }
          for (const tex of preResources.textures) {
            if (!postResources.textures.has(tex)) tex.dispose();
          }
        }
      }
      caseworkGroup.add(...Array.from({ length: bays }, (_, i) => bay(modelRoot, i, bays)));
    } else {
      for (let i = 0; i < bays; i++) {
        caseworkGroup.add(buildProceduralBay(i, bays, wood, plaster, palette));
      }
    }
    group.add(caseworkGroup);

    await yieldSetStage(opts.progressive, group, "casework");

    const glasswareHandle = createBenchGlassware(caseworkGroup, { bays, stride: BAY });
    disposables.push(glasswareHandle);
    group.add(glasswareHandle.group);

    let screenMap = opts.textures?.screenMap ?? null;
    if (!screenMap) {
      const blankScreen = new THREE.DataTexture(new Uint8Array([8, 10, 14, 255]), 1, 1);
      blankScreen.colorSpace = THREE.SRGBColorSpace;
      blankScreen.needsUpdate = true;
      ownedTextures.push(blankScreen);
      screenMap = blankScreen;
    }

    const tv = createWallTV({ width: SCIENCE_LAB_SCREEN.width, screenMap, emissiveIntensity: 1 });
    disposables.push(tv);
    tv.group.rotation.y = Math.PI / 2;
    tv.group.position.set(SCIENCE_LAB_SCREEN.x, SCIENCE_LAB_SCREEN.y, SCIENCE_LAB_SCREEN.z);
    const screenMaterial = tv.screen.material as THREE.MeshPhysicalMaterial;
    if (opts.textures?.screenMap) {
      screenMaterial.clearcoat = 0.15;
      screenMaterial.clearcoatRoughness = 0.35;
    }
    group.add(tv.group);

    const clock = createWallClock({ radius: 0.16, hour: 10, minute: 10 });
    clock.group.position.set(SCIENCE_LAB_DOOR.x, 2.38, z0 + 0.01);
    group.add(clock.group);

    const panelMat = new THREE.MeshStandardMaterial({
      name: "Ceiling light panel",
      color: "#f4f6f8",
      emissive: "#f3f7ff",
      emissiveIntensity: 0,
    });
    ownedMaterials.push(panelMat);

    const panelsGroup = new THREE.Group();
    panelsGroup.name = "Lab ceiling panels";
    const lightsGroup = new THREE.Group();
    lightsGroup.name = "Lab lights";
    const panelCoords = buildPanelCoords(x1, bays);
    const panelGeo = new THREE.BoxGeometry(0.6, 0.02, 1.2);
    for (const [px, pz] of panelCoords) {
      const mesh = new THREE.Mesh(panelGeo, panelMat);
      mesh.position.set(px, SCIENCE_LAB_ROOM.height - 0.01, pz);
      panelsGroup.add(mesh);
      if (useAreaLights) {
        const light = createAreaLight({
          color: "#f3f6ff",
          intensity: 0,
          width: 0.6,
          height: 1.2,
          at: [px, SCIENCE_LAB_ROOM.height - 0.025, pz],
          lookAt: [px, 0, pz],
        });
        lamps.push(light);
        lightsGroup.add(light);
      }
    }
    ceilingNode.add(panelsGroup);
    group.add(ceilingNode);

    screenGlow = new THREE.PointLight("#9fd0ff", 0, 4, 1.8);
    screenGlow.position.set(SCIENCE_LAB_SCREEN.x + 0.25, SCIENCE_LAB_SCREEN.y - 0.75, SCIENCE_LAB_SCREEN.z);
    lightsGroup.add(screenGlow);
    group.add(lightsGroup);

    const plantsGroup = new THREE.Group();
    plantsGroup.name = "LabPottedPlants";
    if (hasPottedPlants) {
      const p1 = createPottedPlant({ height: 0.95, style: "ficus", seed: 12 });
      p1.position.set(-1.05, 0, z0 + 0.45);
      const p2 = createPottedPlant({ height: 0.65, style: "monstera", seed: 24 });
      p2.position.set(x1 - 1.05, 0, z0 + 0.45);
      plantsGroup.add(p1, p2);
    }
    group.add(plantsGroup);

    const exteriorGroup = new THREE.Group();
    exteriorGroup.name = "Exterior";
    if (hasExterior) {
      const ground = new THREE.Mesh(
        metreUv(new THREE.PlaneGeometry(140, 140).rotateX(-Math.PI / 2), "xz"),
        outside,
      );
      ground.position.set(x1, -0.35, z0 - 10);
      ground.receiveShadow = true;
      ground.name = "Lab exterior ground";
      exteriorGroup.add(ground);

      const next = createLabRng(41);
      const tree = (x: number, z: number): Spot => ({
        x,
        y: -0.45,
        z,
        turn: next() * 6.28,
        size: 0.45 + next() * 0.35,
        lod: 1,
        lean: next() * 0.1,
      });
      const spots: Spot[] = [
        ...Array.from({ length: 14 }, (_, i) => tree(x1 + 6 + next() * 22, -16 + i * 2.6 + next() * 2)),
        ...Array.from({ length: 12 }, (_, i) => tree(-0.5 + i * 2.1 + next() * 1.5, z0 - 26 - next() * 12)),
      ];

      const trees = opts.trees !== undefined ? opts.trees : treesLoaded;
      if (trees) {
        const tallGroup = plantSpecies(
          trees.tall,
          spots.filter((_, i) => i % 3),
          "Lab view trees",
        );
        const redGroup = plantSpecies(
          trees.red,
          spots.filter((_, i) => !(i % 3)).map((s) => ({ ...s, size: s.size * 1.3 })),
          "Lab view mangroves",
        );
        if (opts.trees !== undefined) {
          for (const treeGroup of [tallGroup, redGroup]) {
            treeGroup.traverse((obj) => {
              if (obj instanceof THREE.Mesh) {
                obj.userData = { ...obj.userData, borrowedGeometry: true, borrowedMaterial: true };
              }
            });
          }
        }
        exteriorGroup.add(tallGroup, redGroup);
      } else {
        exteriorGroup.add(buildProceduralExteriorTrees(spots, ownedMaterials));
      }
    }
    group.add(exteriorGroup);

    await yieldSetStage(opts.progressive, group, "exterior");

    const currentState = {
      lit: opts.lit ?? 1,
      screen: opts.screen ?? 1,
      hour: opts.hour ?? 10.2,
    };

    const setState = (state: ScienceLabState): void => {
      if (state.lit !== undefined) currentState.lit = state.lit;
      if (state.screen !== undefined) currentState.screen = state.screen;
      if (state.hour !== undefined) currentState.hour = state.hour;
      panelMat.emissiveIntensity = currentState.lit * 2.2;
      for (const l of lamps) l.intensity = currentState.lit * 10;
      screenMaterial.emissiveIntensity = currentState.screen;
      if (screenGlow) screenGlow.intensity = currentState.screen * 0.45;
      clock.setTime(Math.floor(currentState.hour) % 12, (currentState.hour % 1) * 60);
    };
    setState(currentState);

    const showScreen = (texture: THREE.Texture): void => {
      screenMaterial.emissiveMap = texture;
      screenMaterial.clearcoat = 0.15;
      screenMaterial.clearcoatRoughness = 0.35;
      screenMaterial.needsUpdate = true;
    };

    const setCutaway = (open: boolean): void => {
      ceilingNode.visible = !open;
      hallCeiling.visible = !open;
    };

    const toScreenYaw = (x: number, z: number) =>
      Math.atan2(SCIENCE_LAB_SCREEN.x - x, SCIENCE_LAB_SCREEN.z - z);

    const anchors: Record<ScienceLabAnchor, SetAnchor> = {
      doorway: { pos: new THREE.Vector3(SCIENCE_LAB_DOOR.x, 0, -4.3), yaw: 0 },
      hallway: { pos: new THREE.Vector3(SCIENCE_LAB_DOOR.x, 0, -6.4), yaw: 0 },
      screenFront: { pos: new THREE.Vector3(-1.7, 0, -1.75), yaw: -Math.PI / 2 },
      writerSpot: { pos: new THREE.Vector3(-1.8, 0, -1.45), yaw: toScreenYaw(-1.8, -1.45) - 1 },
      pointerSpot: { pos: new THREE.Vector3(-1.65, 0, -2.1), yaw: toScreenYaw(-1.65, -2.1) },
      thirdSpot: { pos: new THREE.Vector3(-2.4, 0, -3.65), yaw: toScreenYaw(-2.4, -3.65) + 0.6 },
      wideCornerCam: {
        pos: new THREE.Vector3(bays === 3 ? 15.9 : x1 - 0.33, 1.9, -3.0),
        yaw: Math.atan2(-3.26 - (bays === 3 ? 15.9 : x1 - 0.33), -1.75 - -3.0),
      },
    };

    const parts: Record<ScienceLabPart, THREE.Object3D> = {
      floor: floorGroup,
      ceiling: ceilingNode,
      walls: wallsGroup,
      hallway: hallwayGroup,
      casework: caseworkGroup,
      glassware: glasswareHandle.group,
      door: door.group,
      tv: tv.group,
      clock: clock.group,
      lights: lightsGroup,
      exterior: exteriorGroup,
      plants: plantsGroup,
    };

    const giSpec: SetGiSpec = {
      bounds: bounds.clone(),
      floorY: 0,
      ceilingY: SCIENCE_LAB_ROOM.height,
      ceilingColor: "#e3e2dc",
      floorColor: "#d9d6cd",
      probePos: new THREE.Vector3(probeX, 1.4, 0),
      spacing: 2.0,
    };

    const recommendedLights: readonly SetLightHint[] = [
      {
        name: "HallwayLight",
        kind: "point",
        pos: new THREE.Vector3(SCIENCE_LAB_DOOR.x, SCIENCE_LAB_ROOM.height - 0.3, (hz0 + hz1) / 2),
        color: "#f4f6ff",
        intensity: 6,
        castShadow: false,
      },
      {
        name: "ScreenGlow",
        kind: "point",
        pos: new THREE.Vector3(SCIENCE_LAB_SCREEN.x + 0.25, SCIENCE_LAB_SCREEN.y - 0.75, SCIENCE_LAB_SCREEN.z),
        color: "#9fd0ff",
        intensity: currentState.screen * 0.45,
        castShadow: false,
      },
      ...panelCoords.map(([px, pz], idx) => ({
        name: `CeilingPanel${idx}`,
        kind: "area" as const,
        pos: new THREE.Vector3(px, SCIENCE_LAB_ROOM.height - 0.025, pz),
        target: new THREE.Vector3(px, 0, pz),
        color: "#f3f6ff",
        intensity: currentState.lit * 10,
        size: [0.6, 1.2] as [number, number],
        castShadow: false,
      })),
    ];

    return {
      group,
      bounds,
      anchors,
      giSpec,
      recommendedLights,
      lightingPresetIds: ["scienceLab"],
      parts,
      door,
      clock,
      tv,
      lamps,
      screenGlow,
      hallLight,
      setState,
      showScreen,
      setCutaway,
      update: (t: number) => {
        const trees = opts.trees !== undefined ? opts.trees : treesLoaded;
        trees?.update?.(t);
      },
      dispose: cleanup,
    };
  } catch (err) {
    group.removeFromParent();
    cleanup();
    throw err;
  }
}
