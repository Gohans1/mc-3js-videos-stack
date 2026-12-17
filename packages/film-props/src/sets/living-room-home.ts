import { loadModel, loadTexture, metreBox, metreUv } from "film-stage/assets";
import { bakeTwoBounceRoomEnv } from "film-stage/bounce";
import {
  axisSteps,
  createBiasedGround,
  createGrassFieldLOD,
  growGardenTreeSpecies,
  jittered,
  plantSpecies,
  sowGrassField,
  type SownGrassField,
  type SpeciesHandle,
  type Spot,
} from "film-stage/nature";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

import {
  applyTealVelvet,
  createCoffeeTable,
  createDiamondRug,
  createFloatingHearts,
  createFloorCushion,
  createFloorLamp,
  createFramedPainting,
  createFramedPhoto,
  createHouseExterior,
  createPottedPlant,
  createRollerBlinds,
  createRoundTable,
  createTableLamp,
  createTerracottaJar,
  createWindowBookcase,
  exteriorLawnHeight,
  type FloatingHeartsHandle,
  type FloorLampHandle,
  type HouseExteriorHandle,
  type RollerBlindsHandle,
  type TableLampHandle,
} from "../home";
import { pbrCeramic, pbrFabric, pbrMetal, pbrPlaster, pbrWood } from "../materials";
import {
  type AssetRecommendation,
  cloneBorrowedMaterial,
  cloneBorrowedModel,
  createRng,
  disposeLight,
  disposeObject3D,
  mountOrFallback,
  shadowed,
  tryLoadOptionalSurface,
  yieldSetStage,
} from "../shared";
import type { SetAnchor, SetGiSpec, SetHandle, SetLightHint, SetProgressiveOptions } from "./types";

export const LIVING_ROOM_HOME_ASSETS: readonly AssetRecommendation[] = [
  { slot: "woodFloor", id: "polyhaven:wood_floor", license: "CC0 1.0", note: "2k living room timber floor" },
  { slot: "plaster", id: "polyhaven:painted_plaster_wall", license: "CC0 1.0", note: "2k plaster wall & ceiling normal/roughness" },
  { slot: "oakVeneer", id: "polyhaven:oak_veneer_05", license: "CC0 1.0", note: "2k oak & walnut veneer furniture" },
  { slot: "roofTiles", id: "polyhaven:grey_roof_01", license: "CC0 1.0", note: "2k exterior & neighbour roof tiles" },
  { slot: "siding", id: "polyhaven:weathered_planks", license: "CC0 1.0", note: "2k exterior clapboard siding" },
  { slot: "lawnSoil", id: "polyhaven:withered_grass", license: "CC0 1.0", note: "2k exterior lawn base" },
  { slot: "lawnCover", id: "polyhaven:sparse_grass", license: "CC0 1.0", note: "2k exterior lawn cover" },
  { slot: "bark", id: "polyhaven:bark_willow", license: "CC0 1.0", note: "2k exterior garden tree bark" },
  { slot: "fabricWeave", id: "ambientcg:Fabric032", license: "CC0 1.0", note: "2k rug/shade weave normal & roller blind cloth" },
  { slot: "sofa", id: "local:modern-gray-sofa.glb", license: "CC0 1.0", note: "Mint.gg CC0 sofa re-covered in teal velvet" },
  { slot: "palm", id: "local:potted-kentia-palm.glb", license: "CC0 1.0", note: "Mint.gg CC0 potted kentia palm" },
  { slot: "sideboard", id: "local:modern-wooden-sideboard.glb", license: "CC0 1.0", note: "Mint.gg CC0 wooden sideboard" },
  { slot: "chair", id: "local:windsor-chair.glb", license: "CC0 1.0", note: "Mint.gg CC0 Windsor dining chair" },
  { slot: "phone", id: "sketchfab:2a1c8666306e4116980daeb9406e7780", license: "CC BY 4.0", note: "Android smartphone" },
  { slot: "mug", id: "sketchfab:5f5ccee1514c440887c072fae8e0d699", license: "CC BY 4.0", note: "Office coffee mug" },
  { slot: "loungeChair", id: "polyhaven:mid_century_lounge_chair", license: "CC0 1.0", note: "1k --slim window-side lounge chair" },
  { slot: "books", id: "polyhaven:book_encyclopedia_set_01", license: "CC0 1.0", note: "1k --slim encyclopedia volumes" },
  { slot: "windowPlant", id: "polyhaven:potted_plant_02", license: "CC0 1.0", note: "1k --slim potted plant on bookcase" },
  { slot: "pillows", id: "polyhaven:throw_pillows_01", license: "CC0 1.0", note: "1k --slim throw pillows" },
  { slot: "boombox", id: "polyhaven:boombox", license: "CC0 1.0", note: "1k --slim retro radio on bookcase" },
  { slot: "wardrobe", id: "fab:5e55e9c5-f523-4ce2-a2e1-e2f6af0f68cc", license: "Fab Standard License (Personal tier)", note: "Optional restricted Fab wardrobe; procedural fallback if absent" },
  { slot: "sky", id: "polyhaven:qwantani_night_puresky", license: "CC0 1.0", note: "4k starry night exterior sky" },
];

export type LivingRoomHomeAnchor =
  | "sofaSeat"
  | "dogSpot"
  | "windowLounge"
  | "windowView"
  | "coffeeTable"
  | "diningTable"
  | "roomCenter";

export type LivingRoomHomePart =
  | "exterior"
  | "window"
  | "blinds"
  | "lamps"
  | "furniture"
  | "walls"
  | "ceiling"
  | "floor"
  | "hearts";

export interface LivingRoomHomeModels {
  sofa?: THREE.Object3D | null;
  palm?: THREE.Object3D | null;
  sideboard?: THREE.Object3D | null;
  chair?: THREE.Object3D | null;
  phone?: THREE.Object3D | null;
  mug?: THREE.Object3D | null;
  wardrobe?: THREE.Object3D | null;
  loungeChair?: THREE.Object3D | null;
  books?: THREE.Object3D | null;
  windowPlant?: THREE.Object3D | null;
  pillows?: THREE.Object3D | null;
  boombox?: THREE.Object3D | null;
}

export interface LivingRoomHomeSurfaces {
  woodFloor?: THREE.MeshStandardMaterial;
  plaster?: THREE.MeshStandardMaterial;
  oak?: THREE.MeshStandardMaterial;
  walnut?: THREE.MeshStandardMaterial;
  blindCloth?: THREE.MeshStandardMaterial;
  roofTiles?: THREE.Material;
  siding?: THREE.Material;
  bark?: THREE.MeshStandardMaterial | { map?: THREE.Texture | null; normalMap?: THREE.Texture | null };
}

export interface LivingRoomHomeTextures {
  weaveNormal?: THREE.Texture | null;
  savannaPhoto?: THREE.Texture | null;
}

export interface LivingRoomHomeLampLevels {
  table?: number;
  floor?: number;
  ceiling?: number;
  fill?: number;
}

export interface LivingRoomHomeSetOptions {
  assetsBase?: string;
  exterior?: boolean;
  hearts?: boolean;
  openBlinds?: boolean;
  models?: LivingRoomHomeModels;
  surfaces?: LivingRoomHomeSurfaces;
  textures?: LivingRoomHomeTextures;
  seed?: number;
  progressive?: SetProgressiveOptions;
}

export interface LivingRoomHomeSetHandle extends SetHandle<LivingRoomHomeAnchor, LivingRoomHomePart> {
  giSpec: SetGiSpec;
  recommendedLights: readonly SetLightHint[];
  update: (t: number) => void;
  lightingPresetIds: readonly ["homeEvening"];
  exterior: HouseExteriorHandle | null;
  blinds: RollerBlindsHandle;
  tableLamp: TableLampHandle;
  floorLamp: FloorLampHandle;
  hearts: FloatingHeartsHandle | null;
  overheadLight: THREE.SpotLight;
  frontFillLight: THREE.SpotLight;
  bounceLight: THREE.HemisphereLight;
  lamps: (levels: LivingRoomHomeLampLevels) => void;
  setRollerBlinds: (open: number | boolean, paneIndex?: number) => void;
  bakeRoomEnv: (
    renderer: THREE.WebGLRenderer,
    scene?: THREE.Scene,
    opts?: { hide?: readonly THREE.Object3D[] },
  ) => THREE.Texture;
}

const WEST = -3.6;
const EAST = 3;
const NORTH = -1.75;
const SOUTH = 4.7;
const CEILING = 2.6;
const SILL = 0.7;
const HEAD = 2.1;
const TRANSOM = 1.8;
const PANES = [-1.2, -0.45, 0.3, 1.05, 1.8, 2.55] as const;
const OPEN_PANE = 2;
const SOFA = { wide: 2.3, seat: 0.4 } as const;
const TABLE_LAMP_POS = new THREE.Vector3(1.5, 0, -0.28);
const FLOOR_LAMP_POS = new THREE.Vector3(-1.72, 0, -0.75);
const BOOKS: readonly [number, number, number, number][] = [
  [1, 1, 1, 20],
  [2, 0, 5, 16],
  [0, 0, 1, 12],
];

function joinAssetUrl(base: string, rel: string): string {
  const cleanBase = base.replace(/\/+$/, "");
  const cleanRel = rel.replace(/^\/+/, "");
  return cleanBase ? `${cleanBase}/${cleanRel}` : cleanRel;
}

function applyBoxUv(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = g.getAttribute("position") as THREE.BufferAttribute;
  const nor = g.getAttribute("normal") as THREE.BufferAttribute;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(nor.getX(i));
    const ny = Math.abs(nor.getY(i));
    const nz = Math.abs(nor.getZ(i));
    if (nx >= ny && nx >= nz) {
      uv[i * 2] = pos.getZ(i);
      uv[i * 2 + 1] = pos.getY(i);
    } else if (ny >= nz) {
      uv[i * 2] = pos.getX(i);
      uv[i * 2 + 1] = pos.getZ(i);
    } else {
      uv[i * 2] = pos.getX(i);
      uv[i * 2 + 1] = pos.getY(i);
    }
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return g;
}

function makeSlab(
  w: number,
  h: number,
  d: number,
  at: readonly [number, number, number],
  material: THREE.Material,
  round = 0.006,
): THREE.Mesh {
  const g = round > 0 ? applyBoxUv(new RoundedBoxGeometry(w, h, d, 3, round)) : metreBox(w, h, d);
  const mesh = new THREE.Mesh(g, material);
  mesh.position.set(at[0], at[1], at[2]);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

function makeProceduralSofa(): THREE.Group {
  const g = new THREE.Group();
  g.name = "ProceduralSofa";
  const fabric = new THREE.MeshStandardMaterial({ name: "SofaBase", color: "#5e6468", roughness: 0.88 });
  const legMat = pbrWood({ color: "#4e3828", roughness: 0.55, resolution: 128 });
  for (const lx of [-1.02, 1.02]) {
    for (const lz of [-0.34, 0.34]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.015, 0.14, 10), legMat);
      leg.position.set(lx, 0.07, lz);
      g.add(leg);
    }
  }
  g.add(makeSlab(2.26, 0.14, 0.86, [0, 0.21, 0], fabric, 0.02));
  g.add(makeSlab(2.26, 0.54, 0.18, [0, 0.54, -0.34], fabric, 0.03));
  for (const side of [-1, 1] as const) {
    g.add(makeSlab(0.16, 0.44, 0.86, [side * 1.05, 0.46, 0], fabric, 0.03));
  }
  for (let i = -1; i <= 1; i++) {
    g.add(makeSlab(0.64, 0.14, 0.72, [i * 0.66, 0.34, 0.06], fabric, 0.035));
    const back = makeSlab(0.62, 0.38, 0.15, [i * 0.66, 0.58, -0.2], fabric, 0.035);
    back.rotation.x = -0.14;
    g.add(back);
  }
  return shadowed(g);
}

function makeProceduralSideboard(wood: THREE.Material, brass: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  g.name = "ProceduralSideboard";
  for (const lx of [-0.68, 0.68]) {
    for (const lz of [-0.18, 0.18]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.013, 0.16, 10), wood);
      leg.position.set(lx, 0.08, lz);
      g.add(leg);
    }
  }
  g.add(makeSlab(1.52, 0.62, 0.44, [0, 0.47, 0], wood, 0.008));
  for (let i = -1; i <= 1; i++) {
    g.add(makeSlab(0.47, 0.54, 0.02, [i * 0.49, 0.47, 0.22], wood, 0.005));
    const pull = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.03, 10).rotateX(Math.PI / 2), brass);
    pull.position.set(i * 0.49 + 0.16, 0.52, 0.24);
    g.add(pull);
  }
  return shadowed(g);
}

function makeProceduralWardrobe(brass: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  g.name = "ProceduralWardrobe";
  const darkWood = pbrWood({ color: "#432d20", roughness: 0.48, resolution: 128, seed: 44 });
  g.add(makeSlab(1.28, 0.1, 0.54, [0, 0.05, 0], darkWood, 0.006));
  g.add(makeSlab(1.24, 1.88, 0.5, [0, 1.04, 0], darkWood, 0.008));
  g.add(makeSlab(1.36, 0.12, 0.58, [0, 2.04, 0], darkWood, 0.01));
  for (const side of [-1, 1] as const) {
    g.add(makeSlab(0.56, 1.72, 0.025, [side * 0.3, 1.04, 0.255], darkWood, 0.006));
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.016, 12, 10), brass);
    knob.position.set(side * 0.05, 1.02, 0.278);
    g.add(knob);
  }
  return shadowed(g);
}

function makeProceduralWindsorChair(wood: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  g.name = "ProceduralWindsorChair";
  const seat = makeSlab(0.42, 0.035, 0.4, [0, 0.45, 0], wood, 0.015);
  g.add(seat);
  for (const [lx, lz] of [[-0.16, -0.15], [0.16, -0.15], [-0.16, 0.15], [0.16, 0.15]] as const) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.012, 0.46, 10), wood);
    leg.position.set(lx, 0.225, lz);
    leg.rotation.set(lz > 0 ? 0.08 : -0.08, 0, lx > 0 ? -0.08 : 0.08);
    g.add(leg);
  }
  for (let i = -2; i <= 2; i++) {
    const spindle = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.44, 8), wood);
    spindle.position.set(i * 0.065, 0.67, -0.17);
    spindle.rotation.x = -0.1;
    g.add(spindle);
  }
  const rail = makeSlab(0.38, 0.045, 0.03, [0, 0.89, -0.2], wood, 0.012);
  g.add(rail);
  return shadowed(g);
}

function makeProceduralKentiaPalm(): THREE.Group {
  const g = new THREE.Group();
  g.name = "ProceduralKentiaPalm";
  const potMat = pbrCeramic({ color: "#7f5b46", roughness: 0.78, resolution: 128 });
  const soilMat = new THREE.MeshStandardMaterial({ color: "#362a20", roughness: 0.95 });
  const leafMat = new THREE.MeshStandardMaterial({ color: "#356634", roughness: 0.56, side: THREE.DoubleSide });
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.13, 0.34, 18), potMat);
  pot.position.y = 0.17;
  const soil = new THREE.Mesh(new THREE.CircleGeometry(0.16, 16).rotateX(-Math.PI / 2), soilMat);
  soil.position.y = 0.335;
  g.add(pot, soil);
  for (let i = 0; i < 7; i++) {
    const yaw = (i / 7) * Math.PI * 2 + 0.2;
    const frond = new THREE.Group();
    frond.rotation.y = yaw;
    frond.position.y = 0.33;
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.012, 0.85, 6), leafMat);
    stem.position.set(0, 0.42, 0.16);
    stem.rotation.x = 0.36;
    frond.add(stem);
    for (let k = 0; k < 4; k++) {
      const blade = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.48), leafMat);
      blade.position.set(0, 0.52 + k * 0.14, 0.26 + k * 0.08);
      blade.rotation.set(0.65 + k * 0.12, 0, (k % 2 ? 1 : -1) * 0.28);
      frond.add(blade);
    }
    g.add(frond);
  }
  return shadowed(g);
}

function makeProceduralPhone(): THREE.Group {
  const g = new THREE.Group();
  const body = makeSlab(0.075, 0.009, 0.15, [0, 0.0045, 0], pbrMetal({ color: "#1c1e22", roughness: 0.3, metalness: 0.8, resolution: 64 }), 0.003);
  const screen = new THREE.Mesh(
    new THREE.PlaneGeometry(0.068, 0.14).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: "#0b0e12", roughness: 0.1 }),
  );
  screen.position.y = 0.0095;
  g.add(body, screen);
  return g;
}

function makeProceduralMug(): THREE.Group {
  const g = new THREE.Group();
  const ceramic = pbrCeramic({ color: "#dcd6ca", roughness: 0.25, resolution: 64 });
  const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.038, 0.095, 16), ceramic);
  cup.position.y = 0.0475;
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.025, 0.006, 8, 16, Math.PI), ceramic);
  handle.rotation.z = -Math.PI / 2;
  handle.position.set(0.04, 0.05, 0);
  g.add(cup, handle);
  return shadowed(g);
}

function makeProceduralLoungeChair(wood: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const cloth = pbrFabric({ color: "#9c7b56", roughness: 0.88, resolution: 128 });
  for (const [lx, lz] of [[-0.28, -0.26], [0.28, -0.26], [-0.28, 0.26], [0.28, 0.26]] as const) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.012, 0.34, 10), wood);
    leg.position.set(lx, 0.17, lz);
    g.add(leg);
  }
  const seat = makeSlab(0.64, 0.11, 0.62, [0, 0.38, 0.02], cloth, 0.03);
  seat.rotation.x = -0.1;
  const back = makeSlab(0.64, 0.48, 0.12, [0, 0.62, -0.26], cloth, 0.03);
  back.rotation.x = -0.25;
  g.add(seat, back);
  for (const sx of [-0.34, 0.34] as const) {
    g.add(makeSlab(0.045, 0.04, 0.56, [sx, 0.54, 0], wood, 0.01));
  }
  return shadowed(g);
}

function makeProceduralBookRow(count: number, seed: number): THREE.Group {
  const g = new THREE.Group();
  const rng = createRng(seed);
  const colors = ["#6e3b2e", "#2d4c5a", "#80663d", "#44543d", "#5a3a4a", "#785c42"] as const;
  let z = -count * 0.014;
  for (let i = 0; i < count; i++) {
    const thick = 0.02 + 0.012 * rng();
    const tall = 0.2 + 0.05 * rng();
    const deep = 0.16 + 0.03 * rng();
    const mat = new THREE.MeshStandardMaterial({ color: colors[i % colors.length], roughness: 0.72 });
    const book = new THREE.Mesh(new THREE.BoxGeometry(deep, tall, thick), mat);
    book.position.set(0, tall * 0.5, z + thick * 0.5);
    z += thick + 0.002;
    g.add(book);
  }
  return shadowed(g);
}

function makeProceduralBoombox(): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = pbrMetal({ color: "#2c3036", roughness: 0.5, metalness: 0.6, resolution: 64 });
  const coneMat = new THREE.MeshStandardMaterial({ color: "#141618", roughness: 0.8 });
  g.add(makeSlab(0.46, 0.22, 0.14, [0, 0.11, 0], bodyMat, 0.01));
  for (const sx of [-0.15, 0.15] as const) {
    const spk = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.02, 16).rotateX(Math.PI / 2), coneMat);
    spk.position.set(sx, 0.11, 0.066);
    g.add(spk);
  }
  g.add(makeSlab(0.24, 0.02, 0.02, [0, 0.26, 0], bodyMat, 0.005));
  return shadowed(g);
}

async function tryLoadOptionalModel(
  base: string | undefined,
  relOrCandidates: string | readonly string[],
  name: string,
): Promise<THREE.Object3D | null> {
  if (base === undefined) return null;
  const candidates = typeof relOrCandidates === "string" ? [relOrCandidates] : relOrCandidates;
  for (const rel of candidates) {
    try {
      return await loadModel(joinAssetUrl(base, rel), name);
    } catch {
      continue;
    }
  }
  return null;
}

async function tryLoadOptionalTexture(
  base: string | undefined,
  rel: string,
  srgb = true,
): Promise<THREE.Texture | null> {
  if (base === undefined) return null;
  try {
    return await loadTexture(joinAssetUrl(base, rel), { srgb });
  } catch {
    return null;
  }
}

export async function createLivingRoomHomeSet(
  opts: LivingRoomHomeSetOptions = {},
): Promise<LivingRoomHomeSetHandle> {
  const seed = opts.seed ?? 19;
  const group = new THREE.Group();
  group.name = "LivingRoomHomeSet";
  const bounds = new THREE.Box3(new THREE.Vector3(WEST, 0, NORTH), new THREE.Vector3(EAST, CEILING, SOUTH));
  group.userData.framingBounds = bounds;

  const ownedMaterials: THREE.Material[] = [];
  const ownedTextures: THREE.Texture[] = [];
  const ownedModels: THREE.Object3D[] = [];
  const skipMaterials: THREE.Material[] = [];
  const disposables: Array<{ dispose: () => void }> = [];
  let lastRoomEnvHandle: ReturnType<typeof bakeTwoBounceRoomEnv> | null = null;
  let overheadLight: THREE.SpotLight | null = null;
  let frontFillLight: THREE.SpotLight | null = null;
  let bounceLight: THREE.HemisphereLight | null = null;
  let disposed = false;

  for (const m of [
    opts.surfaces?.woodFloor,
    opts.surfaces?.plaster,
    opts.surfaces?.oak,
    opts.surfaces?.walnut,
    opts.surfaces?.blindCloth,
    opts.surfaces?.roofTiles,
    opts.surfaces?.siding,
    opts.surfaces?.bark instanceof THREE.Material ? opts.surfaces.bark : undefined,
  ]) {
    if (m) skipMaterials.push(m);
  }

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    lastRoomEnvHandle?.dispose();
    lastRoomEnvHandle = null;
    if (overheadLight) disposeLight(overheadLight);
    if (frontFillLight) disposeLight(frontFillLight);
    bounceLight?.dispose();
    for (const d of disposables) d.dispose();
    for (const tex of ownedTextures) tex.dispose();
    for (const mat of ownedMaterials) mat.dispose();
    for (const model of ownedModels) disposeObject3D(model);
    disposeObject3D(group, { skipMaterials: skipMaterials.length ? skipMaterials : undefined });
  };

  try {

  const [
    boardsLoaded,
    plasterLoaded,
    oakLoaded,
    walnutLoaded,
    blindClothLoaded,
    tilesLoaded,
    sidingLoaded,
    barkLoaded,
    weaveLoaded,
    savannaLoaded,
    sofaLoaded,
    palmLoaded,
    boardLoaded,
    chairLoaded,
    phoneLoaded,
    mugLoaded,
    wardrobeLoaded,
    loungeLoaded,
    booksLoaded,
    windowPlantLoaded,
    pillowsLoaded,
    boomboxLoaded,
  ] = await Promise.all([
    opts.surfaces?.woodFloor
      ? Promise.resolve(null)
      : tryLoadOptionalSurface(opts.assetsBase, "textures/wood_floor/", ownedTextures, { color: "#c9bfae", normalScale: 0.8 }),
    opts.surfaces?.plaster
      ? Promise.resolve(null)
      : tryLoadOptionalSurface(opts.assetsBase, "textures/painted_plaster_wall/", ownedTextures, { color: "#d3c7b8", normalScale: 0.35 }),
    opts.surfaces?.oak
      ? Promise.resolve(null)
      : tryLoadOptionalSurface(opts.assetsBase, "textures/oak_veneer_05/", ownedTextures, { color: "#ead2b4", normalScale: 0.7 }),
    opts.surfaces?.walnut
      ? Promise.resolve(null)
      : tryLoadOptionalSurface(opts.assetsBase, "textures/oak_veneer_05/", ownedTextures, { color: "#988a74", normalScale: 0.7 }),
    opts.surfaces?.blindCloth
      ? Promise.resolve(null)
      : tryLoadOptionalSurface(opts.assetsBase, "textures/Fabric032/", ownedTextures, { repeat: [3, 3], color: "#f1ece3", normalScale: 0.7, side: THREE.DoubleSide }),
    opts.surfaces?.roofTiles
      ? Promise.resolve(null)
      : tryLoadOptionalSurface(opts.assetsBase, "textures/grey_roof_01/", ownedTextures, { color: "#7d8797", normalScale: 1.6 }),
    opts.surfaces?.siding
      ? Promise.resolve(null)
      : tryLoadOptionalSurface(opts.assetsBase, "textures/weathered_planks/", ownedTextures, { color: "#7f9cc0", normalScale: 0.5 }),
    opts.surfaces?.bark
      ? Promise.resolve(null)
      : tryLoadOptionalSurface(opts.assetsBase, "textures/bark_willow/", ownedTextures),
    opts.textures?.weaveNormal !== undefined
      ? Promise.resolve(null)
      : tryLoadOptionalTexture(opts.assetsBase, "textures/Fabric032/Fabric032_NormalGL.jpg", false),
    opts.textures?.savannaPhoto !== undefined
      ? Promise.resolve(null)
      : tryLoadOptionalTexture(opts.assetsBase, "textures/keeper-photo/savanna.jpg"),
    opts.models?.sofa !== undefined
      ? Promise.resolve(null)
      : tryLoadOptionalModel(opts.assetsBase, "models/modern-gray-sofa.glb", "Sofa"),
    opts.models?.palm !== undefined
      ? Promise.resolve(null)
      : tryLoadOptionalModel(opts.assetsBase, "models/potted-kentia-palm.glb", "Palm"),
    opts.models?.sideboard !== undefined
      ? Promise.resolve(null)
      : tryLoadOptionalModel(opts.assetsBase, "models/modern-wooden-sideboard.glb", "Sideboard"),
    opts.models?.chair !== undefined
      ? Promise.resolve(null)
      : tryLoadOptionalModel(opts.assetsBase, "models/windsor-chair.glb", "Chair"),
    opts.models?.phone !== undefined
      ? Promise.resolve(null)
      : tryLoadOptionalModel(opts.assetsBase, "models/android-phone.glb", "Phone"),
    opts.models?.mug !== undefined
      ? Promise.resolve(null)
      : tryLoadOptionalModel(opts.assetsBase, "models/office-mug.glb", "Mug"),
    opts.models?.wardrobe !== undefined
      ? Promise.resolve(null)
      : tryLoadOptionalModel(
          opts.assetsBase,
          "models/historic-mansion-furniture-wardrobe-wood-large/SM_ybmjagg_tier_2.gltf",
          "Wardrobe",
        ),
    opts.models?.loungeChair !== undefined
      ? Promise.resolve(null)
      : tryLoadOptionalModel(
          opts.assetsBase,
          [
            "models/mid_century_lounge_chair/mid_century_lounge_chair_1k.gltf",
            "models/mid_century_lounge_chair/mid_century_lounge_chair_2k.gltf",
          ],
          "LoungeChair",
        ),
    opts.models?.books !== undefined
      ? Promise.resolve(null)
      : tryLoadOptionalModel(
          opts.assetsBase,
          [
            "models/book_encyclopedia_set_01/book_encyclopedia_set_01_1k.gltf",
            "models/book_encyclopedia_set_01/book_encyclopedia_set_01_2k.gltf",
          ],
          "Books",
        ),
    opts.models?.windowPlant !== undefined
      ? Promise.resolve(null)
      : tryLoadOptionalModel(
          opts.assetsBase,
          ["models/potted_plant_02/potted_plant_02_1k.gltf", "models/potted_plant_02/potted_plant_02_2k.gltf"],
          "WindowPlant",
        ),
    opts.models?.pillows !== undefined
      ? Promise.resolve(null)
      : tryLoadOptionalModel(
          opts.assetsBase,
          ["models/throw_pillows_01/throw_pillows_01_1k.gltf", "models/throw_pillows_01/throw_pillows_01_2k.gltf"],
          "Pillows",
        ),
    opts.models?.boombox !== undefined
      ? Promise.resolve(null)
      : tryLoadOptionalModel(
          opts.assetsBase,
          ["models/boombox/boombox_1k.gltf", "models/boombox/boombox_2k.gltf"],
          "Boombox",
        ),
  ]);

  if (plasterLoaded) plasterLoaded.map = null;
  if (boardsLoaded) boardsLoaded.roughness = 0.72;
  if (oakLoaded) oakLoaded.roughness = 0.8;
  if (walnutLoaded) walnutLoaded.roughness = 0.8;
  if (sidingLoaded) sidingLoaded.map = null;
  if (weaveLoaded) {
    weaveLoaded.colorSpace = THREE.NoColorSpace;
    weaveLoaded.wrapS = weaveLoaded.wrapT = THREE.RepeatWrapping;
    weaveLoaded.repeat.set(5, 2);
    ownedTextures.push(weaveLoaded);
  }
  if (savannaLoaded) ownedTextures.push(savannaLoaded);

  const boards =
    opts.surfaces?.woodFloor ??
    boardsLoaded ??
    pbrWood({ color: "#b89f82", roughness: 0.72, repeat: [3, 3], resolution: 256, seed });
  const plaster =
    opts.surfaces?.plaster ??
    plasterLoaded ??
    pbrPlaster({ color: "#d3c7b8", roughness: 0.9, repeat: [2, 2], resolution: 256, seed: seed + 1 });
  const oak =
    opts.surfaces?.oak ??
    oakLoaded ??
    pbrWood({ color: "#d8b992", roughness: 0.8, resolution: 256, seed: seed + 2 });
  const walnut =
    opts.surfaces?.walnut ??
    walnutLoaded ??
    pbrWood({ color: "#7f684e", roughness: 0.8, resolution: 256, seed: seed + 3 });

  if (!opts.surfaces?.woodFloor && !boardsLoaded) ownedMaterials.push(boards);
  if (!opts.surfaces?.plaster && !plasterLoaded) ownedMaterials.push(plaster);
  if (!opts.surfaces?.oak && !oakLoaded) ownedMaterials.push(oak);
  if (!opts.surfaces?.walnut && !walnutLoaded) ownedMaterials.push(walnut);

  for (const m of [boardsLoaded, plasterLoaded, oakLoaded, walnutLoaded, blindClothLoaded, tilesLoaded, sidingLoaded, barkLoaded]) {
    if (m) ownedMaterials.push(m);
  }
  for (const model of [
    sofaLoaded,
    palmLoaded,
    boardLoaded,
    chairLoaded,
    phoneLoaded,
    mugLoaded,
    wardrobeLoaded,
    loungeLoaded,
    booksLoaded,
    windowPlantLoaded,
    pillowsLoaded,
    boomboxLoaded,
  ]) {
    if (model) ownedModels.push(model);
  }

  const whiteTrim = new THREE.MeshStandardMaterial({ name: "WhiteTrim", color: "#d9d6cf", roughness: 0.45 });
  const outsideTrim = new THREE.MeshStandardMaterial({ name: "OutsideTrim", color: "#a9bbdc", roughness: 0.45 });
  const steel = pbrMetal({ color: "#1b1b1d", roughness: 0.45, metalness: 0.7, resolution: 64 });
  const brass = pbrMetal({ color: "#a9803f", roughness: 0.34, metalness: 0.96, resolution: 64 });
  ownedMaterials.push(steel, brass);
  const weaveNormal = opts.textures?.weaveNormal ?? weaveLoaded ?? null;

  const [w, d] = [EAST - WEST, SOUTH - NORTH];
  const [cx, cz] = [(EAST + WEST) / 2, (SOUTH + NORTH) / 2];

  const floor = new THREE.Group();
  floor.name = "Floor";
  const floorMesh = new THREE.Mesh(metreUv(new THREE.PlaneGeometry(d, w)), boards);
  floorMesh.position.set(cx, 0, cz);
  floorMesh.rotation.set(-Math.PI / 2, 0, Math.PI / 2);
  floorMesh.receiveShadow = true;
  floor.add(floorMesh);
  group.add(floor);

  const walls = new THREE.Group();
  walls.name = "Walls";
  const addWallPlane = (pw: number, ph: number, at: readonly [number, number, number], turn: readonly [number, number, number], mat: THREE.Material) => {
    const m = new THREE.Mesh(metreUv(new THREE.PlaneGeometry(pw, ph)), mat);
    m.position.set(at[0], at[1], at[2]);
    m.rotation.set(turn[0], turn[1], turn[2]);
    m.receiveShadow = m.castShadow = true;
    walls.add(m);
    return m;
  };
  addWallPlane(w, CEILING, [cx, CEILING / 2, NORTH], [0, 0, 0], plaster);
  addWallPlane(w, CEILING, [cx, CEILING / 2, SOUTH], [0, Math.PI, 0], plaster);
  addWallPlane(d, CEILING, [EAST, CEILING / 2, cz], [0, -Math.PI / 2, 0], plaster);
  const leftPane = PANES[0];
  const rightPane = PANES[PANES.length - 1]!;
  const addWestBit = (z0: number, z1: number, y0: number, y1: number) => {
    walls.add(makeSlab(0.16, y1 - y0, z1 - z0, [WEST, (y0 + y1) / 2, (z0 + z1) / 2], plaster, 0));
  };
  addWestBit(NORTH, leftPane, 0, CEILING);
  addWestBit(rightPane, SOUTH, 0, CEILING);
  addWestBit(leftPane, rightPane, 0, SILL);
  addWestBit(leftPane, rightPane, HEAD, CEILING);
  walls.add(
    makeSlab(w, 0.1, 0.016, [cx, 0.05, NORTH + 0.008], whiteTrim, 0.004),
    makeSlab(w, 0.1, 0.016, [cx, 0.05, SOUTH - 0.008], whiteTrim, 0.004),
    makeSlab(0.016, 0.1, d, [EAST - 0.008, 0.05, cz], whiteTrim, 0.004),
    makeSlab(0.016, 0.1, d, [WEST + 0.09, 0.05, cz], whiteTrim, 0.004),
  );
  group.add(walls);

  const ceiling = new THREE.Group();
  ceiling.name = "Ceiling";
  const ceilingMat = cloneBorrowedMaterial(plaster);
  ceilingMat.color.set("#cfc6ba");
  const ceilingMesh = new THREE.Mesh(metreUv(new THREE.PlaneGeometry(w, d)), ceilingMat);
  ceilingMesh.position.set(cx, CEILING, cz);
  ceilingMesh.rotation.set(Math.PI / 2, 0, 0);
  ceilingMesh.receiveShadow = ceilingMesh.castShadow = true;
  ceiling.add(
    ceilingMesh,
    makeSlab(w, 0.07, 0.016, [cx, CEILING - 0.035, NORTH + 0.008], whiteTrim, 0.004),
    makeSlab(w, 0.07, 0.016, [cx, CEILING - 0.035, SOUTH - 0.008], whiteTrim, 0.004),
    makeSlab(0.016, 0.07, d, [EAST - 0.008, CEILING - 0.035, cz], whiteTrim, 0.004),
    makeSlab(0.016, 0.07, d, [WEST + 0.09, CEILING - 0.035, cz], whiteTrim, 0.004),
  );
  const ceilingGlow = new THREE.MeshStandardMaterial({
    name: "CeilingLightPanel",
    color: "#f4ead8",
    emissive: "#ffe3bc",
    emissiveIntensity: 0,
  });
  const panel = makeSlab(0.62, 0.05, 1.3, [-1.9, CEILING - 0.03, 0.7], ceilingGlow, 0.02);
  panel.castShadow = false;
  ceiling.add(panel, makeSlab(0.68, 0.03, 1.36, [-1.9, CEILING - 0.014, 0.7], whiteTrim, 0.01));
  group.add(ceiling);

  const windowGroup = new THREE.Group();
  windowGroup.name = "Window";
  const wide = rightPane - leftPane;
  for (const z of PANES) {
    windowGroup.add(
      makeSlab(0.11, HEAD - SILL, z === leftPane || z === rightPane ? 0.07 : 0.05, [WEST - 0.03, (HEAD + SILL) / 2, z], outsideTrim, 0.006),
    );
  }
  for (const [y, h] of [
    [SILL, 0.06],
    [TRANSOM, 0.045],
    [HEAD, 0.07],
  ] as const) {
    windowGroup.add(makeSlab(0.11, h, wide, [WEST - 0.03, y, (leftPane + rightPane) / 2], outsideTrim, 0.006));
  }
  windowGroup.add(makeSlab(0.26, 0.032, wide + 0.2, [WEST + 0.17, SILL - 0.01, (leftPane + rightPane) / 2], whiteTrim, 0.008));
  windowGroup.add(makeSlab(0.12, 0.04, wide + 0.24, [WEST - 0.15, SILL - 0.03, (leftPane + rightPane) / 2], outsideTrim, 0.008));
  for (const [z, wideTrim, y, h] of [
    [leftPane - 0.07, 0.1, (SILL + HEAD) / 2, HEAD - SILL + 0.16],
    [rightPane + 0.07, 0.1, (SILL + HEAD) / 2, HEAD - SILL + 0.16],
  ] as const) {
    for (const x of [WEST - 0.125, WEST + 0.09] as const) {
      windowGroup.add(makeSlab(0.022, h, wideTrim, [x, y, z], x < WEST ? outsideTrim : whiteTrim, 0.004));
    }
  }
  for (const x of [WEST - 0.125, WEST + 0.09] as const) {
    windowGroup.add(makeSlab(0.024, 0.1, wide + 0.24, [x, HEAD + 0.06, (leftPane + rightPane) / 2], x < WEST ? outsideTrim : whiteTrim, 0.004));
  }
  const glassMat = new THREE.MeshPhysicalMaterial({
    name: "WindowGlass",
    color: "#aebfd0",
    transparent: true,
    opacity: 0.09,
    roughness: 0.02,
    depthWrite: false,
  });
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(wide, HEAD - SILL).rotateY(-Math.PI / 2), glassMat);
  glass.position.set(WEST - 0.03, (HEAD + SILL) / 2, (leftPane + rightPane) / 2);
  windowGroup.add(glass);
  group.add(windowGroup);

  const blindsHandle = createRollerBlinds({
    panes: PANES,
    dropHeight: HEAD - SILL - 0.06,
    openPane: OPEN_PANE,
    openDrop: 0.1,
    fabricMaterial: opts.surfaces?.blindCloth ?? blindClothLoaded ?? undefined,
    resolution: opts.surfaces?.blindCloth || blindClothLoaded ? 2048 : 512,
    seed: 404,
  });
  blindsHandle.group.position.set(WEST + 0.05, HEAD - 0.02, 0);
  if (opts.openBlinds === false) blindsHandle.setOpen(OPEN_PANE, 0);
  disposables.push(blindsHandle);
  group.add(blindsHandle.group);

  await yieldSetStage(opts.progressive, group, "shell");

  const furniture = new THREE.Group();
  furniture.name = "Furniture";

  const sofaModel = opts.models?.sofa ?? sofaLoaded ?? null;
  const sofa = mountOrFallback(
    sofaModel,
    { height: 0.8, position: [0, 0, 0], name: "Sofa" },
    makeProceduralSofa,
  );
  if (sofaModel) {
    sofa.scale.x *= SOFA.wide / 1.94;
    sofa.scale.y *= SOFA.seat / 0.44;
  }
  applyTealVelvet(sofa, { normalMap: weaveNormal });
  furniture.add(sofa);

  const rug = createDiamondRug({ width: 3.1, depth: 2.5, weaveNormalMap: weaveNormal, baseColor: "#cbbba2" });
  rug.group.position.set(0.25, 0, 1.0);
  disposables.push(rug);
  furniture.add(rug.group);

  const coffee = createCoffeeTable({ height: 0.437, woodMaterial: oak, steelMaterial: steel });
  coffee.group.position.set(0.28, 0.014, 1.42);
  disposables.push(coffee);
  const phone = mountOrFallback(
    opts.models?.phone ?? phoneLoaded ?? null,
    { height: 0.009, position: [-0.02, 0.438, -0.09], yaw: 0.2, name: "Phone" },
    makeProceduralPhone,
  );
  const mug = mountOrFallback(
    opts.models?.mug ?? mugLoaded ?? null,
    { height: 0.095, position: [0.42, 0.437, 0.1], yaw: 0.5, name: "Mug" },
    makeProceduralMug,
  );
  coffee.group.add(phone, mug);
  furniture.add(coffee.group);

  const sideTable = createRoundTable({ radius: 0.27, height: 0.52, woodMaterial: oak });
  sideTable.group.position.copy(TABLE_LAMP_POS);
  disposables.push(sideTable);
  furniture.add(sideTable.group);

  const diningTable = createRoundTable({ radius: 0.6, height: 0.74, woodMaterial: walnut });
  diningTable.group.position.set(-2.15, 0, 2.7);
  disposables.push(diningTable);
  furniture.add(diningTable.group);

  const chairSrc = opts.models?.chair ?? chairLoaded ?? null;
  for (const [idx, [cxPos, czPos, yaw]] of (
    [
      [-2.95, 2.35, 1.3],
      [-1.75, 3.4, -2.6],
      [-1.8, 1.9, -0.3],
    ] as const
  ).entries()) {
    const chair = mountOrFallback(
      chairSrc,
      { height: 0.92, position: [cxPos, 0, czPos], yaw, name: `DiningChair${idx}` },
      () => makeProceduralWindsorChair(walnut),
    );
    furniture.add(chair);
  }

  const sideboard = mountOrFallback(
    opts.models?.sideboard ?? boardLoaded ?? null,
    { height: 0.78, position: [-0.6, 0, SOUTH - 0.27], yaw: Math.PI, name: "Sideboard" },
    () => makeProceduralSideboard(walnut, brass),
  );
  const jar = createTerracottaJar({ height: 0.3 });
  jar.group.position.set(-1.1, 0.78, SOUTH - 0.27);
  disposables.push(jar);
  furniture.add(sideboard, jar.group);

  const wardrobe = mountOrFallback(
    opts.models?.wardrobe ?? wardrobeLoaded ?? null,
    { height: 2.1, position: [1.22, 0, NORTH + 0.3], name: "Wardrobe" },
    () => makeProceduralWardrobe(brass),
  );
  furniture.add(wardrobe);

  const palmSrc = opts.models?.palm ?? palmLoaded ?? null;
  const palmMain = mountOrFallback(
    palmSrc,
    { height: 1.5, position: [-3.1, 0, 3.75], name: "KentiaPalmWest" },
    makeProceduralKentiaPalm,
  );
  const palmCorner = mountOrFallback(
    palmSrc,
    { height: 1.5, position: [2.35, 0, -1.2], yaw: 2.1, name: "KentiaPalmCorner" },
    makeProceduralKentiaPalm,
  );
  furniture.add(palmMain, palmCorner);

  const painting = createFramedPainting({ width: 0.62, height: 0.46, woodMaterial: walnut, seed: 19 });
  painting.group.position.set(EAST - 0.012, 1.5, 1.35);
  painting.group.rotation.y = -Math.PI / 2;
  disposables.push(painting);
  const photo = createFramedPhoto({
    width: 0.96,
    height: 0.75,
    texture: opts.textures?.savannaPhoto ?? savannaLoaded ?? null,
    woodMaterial: walnut,
    seed: 29,
  });
  photo.group.position.set(-0.12, 1.66, NORTH + 0.004);
  disposables.push(photo);
  furniture.add(painting.group, photo.group);

  const bookcase = createWindowBookcase({
    width: 2.64,
    depth: 0.45,
    height: 0.66,
    bays: 4,
    thickness: 0.024,
    woodMaterial: oak,
  });
  bookcase.group.position.set(-3.51 + 0.45 * 0.5, 0, (-1.0 + 1.64) * 0.5);
  disposables.push(bookcase);
  furniture.add(bookcase.group);

  const booksSrc = opts.models?.books ?? booksLoaded ?? null;
  for (const [idx, [bay, shelf, first, last]] of BOOKS.entries()) {
    const bookY = bookcase.shelvesY[shelf]! + 0.012;
    const baseZ = -1.0 + (bay + 0.5) * bookcase.bayWidth;
    if (booksSrc) {
      const row = cloneBorrowedModel(booksSrc);
      row.name = `BookcaseBooks${idx}`;
      row.traverse((m) => {
        const n = Number(/book(\d+)$/.exec(m.name)?.[1] ?? first);
        m.visible = n >= first && n <= last;
      });
      row.position.set(-3.51 + 0.3, bookY, baseZ + 0.28);
      row.rotation.y = Math.PI / 2;
      furniture.add(shadowed(row));
    } else {
      const bookObj = mountOrFallback(
        null,
        {
          height: 0.24,
          position: [-3.51 + 0.3, bookY, baseZ],
          yaw: Math.PI / 2,
          name: `BookcaseBooks${idx}`,
        },
        () => makeProceduralBookRow(Math.min(12, last - first + 1), seed + idx * 7),
      );
      furniture.add(bookObj);
    }
  }

  const windowPlant = mountOrFallback(
    opts.models?.windowPlant ?? windowPlantLoaded ?? null,
    { height: 0.62, position: [-3.51 + 0.31, bookcase.topY, 1.4], yaw: 0.6, name: "WindowPlant" },
    () => createPottedPlant({ height: 0.62, seed: seed + 17 }),
  );
  const boombox = mountOrFallback(
    opts.models?.boombox ?? boomboxLoaded ?? null,
    { height: 0.27, position: [-3.51 + 0.33, bookcase.topY, -0.16], yaw: Math.PI / 2 - 0.12, name: "Boombox" },
    makeProceduralBoombox,
  );
  const loungeSrc = opts.models?.loungeChair ?? loungeLoaded ?? null;
  const loungeChair = loungeSrc
    ? (() => {
        const chair = cloneBorrowedModel(loungeSrc);
        chair.name = "LoungeChair";
        chair.position.set(-2.5, 0, 1.5);
        chair.rotation.y = 1.35;
        return shadowed(chair);
      })()
    : mountOrFallback(
        null,
        { height: 0.84, position: [-2.5, 0, 1.5], yaw: 1.35, name: "LoungeChair" },
        () => makeProceduralLoungeChair(oak),
      );
  const pillowSrc =
    (opts.models?.pillows ?? pillowsLoaded)?.getObjectByName("throw_pillows_01_pillow02") ??
    opts.models?.pillows ??
    pillowsLoaded ??
    null;
  const pillow = mountOrFallback(
    pillowSrc,
    { height: 0.36, position: [-2.48, 0.47, 1.48], yaw: 1.35, name: "ThrowPillow" },
    () => createFloorCushion({ width: 0.36, thickness: 0.14, depth: 0.36, color: "#9b5a3c" }).group,
  );
  furniture.add(windowPlant, boombox, loungeChair, pillow);
  group.add(furniture);

  await yieldSetStage(opts.progressive, group, "furniture");

  const lampsGroup = new THREE.Group();
  lampsGroup.name = "Lamps";

  const tableLamp = createTableLamp({
    weaveNormalMap: weaveNormal,
    withLight: true,
    castShadow: true,
    lightPower: 3.2,
    on: true,
  });
  tableLamp.group.position.set(TABLE_LAMP_POS.x, 0.52, TABLE_LAMP_POS.z);
  disposables.push(tableLamp);

  const floorLamp = createFloorLamp({
    weaveNormalMap: weaveNormal,
    withLight: true,
    castShadow: true,
    lightPower: 3.4,
    on: true,
  });
  floorLamp.group.position.copy(FLOOR_LAMP_POS);
  disposables.push(floorLamp);

  const overheadSpot = new THREE.SpotLight("#ffe6c6", 0, 9, 1.35, 1, 2);
  overheadSpot.position.set(-1.9, CEILING - 0.08, 0.7);
  overheadSpot.target.position.set(-1.4, 0, 0.5);
  overheadSpot.castShadow = true;
  overheadSpot.shadow.mapSize.set(1024, 1024);
  overheadSpot.shadow.bias = -0.0008;
  overheadSpot.shadow.normalBias = 0.01;
  overheadLight = overheadSpot;

  const frontFillSpot = new THREE.SpotLight("#ffe6cc", 5, 9, 0.85, 1, 2);
  frontFillSpot.position.set(1.7, 2.1, 2.9);
  frontFillSpot.target.position.set(-0.1, 0.7, 0);
  frontFillSpot.castShadow = true;
  frontFillSpot.shadow.mapSize.set(2048, 2048);
  frontFillSpot.shadow.radius = 3.5;
  frontFillSpot.shadow.bias = -0.0006;
  frontFillSpot.shadow.normalBias = 0.03;
  frontFillLight = frontFillSpot;

  const hemiBounceLight = new THREE.HemisphereLight("#ffe6cb", "#8a6a4c", 0.55);
  bounceLight = hemiBounceLight;

  lampsGroup.add(
    tableLamp.group,
    floorLamp.group,
    overheadSpot,
    overheadSpot.target,
    frontFillSpot,
    frontFillSpot.target,
    hemiBounceLight,
  );
  group.add(lampsGroup);

  const lampLevels = { table: 1, floor: 0.5, ceiling: 0, fill: 5 };
  const lamps = (levels: LivingRoomHomeLampLevels): void => {
    if (levels.table !== undefined) lampLevels.table = levels.table;
    if (levels.floor !== undefined) lampLevels.floor = levels.floor;
    if (levels.ceiling !== undefined) lampLevels.ceiling = levels.ceiling;
    if (levels.fill !== undefined) lampLevels.fill = levels.fill;
    tableLamp.shadeMaterial.emissiveIntensity = 1.7 * lampLevels.table;
    if (tableLamp.light) tableLamp.light.intensity = 3.2 * lampLevels.table;
    floorLamp.shadeMaterial.emissiveIntensity = 1.7 * lampLevels.floor;
    if (floorLamp.light) floorLamp.light.intensity = 3.4 * lampLevels.floor;
    overheadSpot.intensity = 9 * lampLevels.ceiling;
    ceilingGlow.emissiveIntensity = 2.4 * lampLevels.ceiling;
    frontFillSpot.intensity = lampLevels.fill;
  };
  lamps(lampLevels);

  await yieldSetStage(opts.progressive, group, "lamps");

  let exteriorHandle: HouseExteriorHandle | null = null;
  let lawnGrassField: SownGrassField | null = null;
  let gardenTreeSpecies: SpeciesHandle | null = null;
  const exteriorGroup = new THREE.Group();
  exteriorGroup.name = "Exterior";
  if (opts.exterior !== false) {
    const extTexturePrefix = opts.assetsBase !== undefined ? joinAssetUrl(opts.assetsBase, "textures") : undefined;
    let extGroundObj: THREE.Object3D | null = null;
    if (extTexturePrefix) {
      try {
        const lawnGround = await createBiasedGround({
          name: "Lawn",
          xs: axisSteps(-70, 60, [[-9, -3]], 0.4, 0.09),
          zs: axisSteps(-60, 60, [[-3, 8]], 0.4, 0.09),
          heightAt: exteriorLawnHeight,
          coverAt: () => 0.95,
          soil: { folder: "withered_grass", tile: 2.2, tint: "#6f7f4c", gain: 0.6 },
          cover: { folder: "sparse_grass", tile: 2, tint: "#7f9a5c", gain: 0.75 },
          texturePrefix: extTexturePrefix,
        });
        disposables.push(lawnGround);
        extGroundObj = lawnGround.mesh;
      } catch {
        extGroundObj = null;
      }
    }

    const turfSpecies = createGrassFieldLOD(
      { blades: 60, tall: [0.03, 0.1], wide: 0.0028, spread: 0.14, bend: 0.7, seeds: 0, seed: 11 },
      { base: "#22381a", tip: "#5d7d38", straw: "#9c9a62", dry: 0.05, through: "#a9c65a" },
      { name: "ExteriorLawnTurf" },
    );
    disposables.push(turfSpecies);
    const extNext = createRng(71);
    const turfSpots: Spot[] = [];
    for (const p of jittered({ x: [-24, WEST - 0.25], z: [-9, 12] }, () => 0.12, () => true, 4, 40)) {
      turfSpots.push({
        x: p.x,
        y: exteriorLawnHeight(p.x, p.z),
        z: p.z,
        turn: extNext() * 6.28,
        size: 0.8 + 0.5 * extNext(),
        lod: p.x < -11 ? 2 : 1,
      });
    }
    lawnGrassField = sowGrassField(turfSpecies, turfSpots, "Lawn grass");
    disposables.push(lawnGrassField);

    await yieldSetStage(opts.progressive, group, "exterior-grass");

    gardenTreeSpecies = growGardenTreeSpecies({
      height: 9,
      reach: 4.3,
      trunk: 2.3,
      seed: 5,
      bark: opts.surfaces?.bark ?? barkLoaded ?? undefined,
    });
    disposables.push(gardenTreeSpecies);
    const treeSpots: Spot[] = [
      { x: 8.7, y: -0.2, z: -2.8, turn: 1.2, size: 1.45, lod: 0 },
      { x: 11, y: -0.2, z: 5.5, turn: 3.1, size: 0.95, lod: 0 },
      { x: 10.5, y: -0.2, z: -8, turn: 4.4, size: 1.05, lod: 0 },
      { x: -5.4, y: -0.2, z: 8.2, turn: 2.2, size: 0.92, lod: 0 },
    ];
    for (const p of jittered({ x: [-46, -24], z: [-34, 36] }, () => 4.2, () => true, 21, 0.2)) {
      treeSpots.push({ x: p.x, y: -0.4, z: p.z, turn: extNext() * 6.28, size: 0.55 + 0.35 * extNext(), lod: 0 });
    }
    const gardenTreesObj = plantSpecies(gardenTreeSpecies, treeSpots, "Garden tree");

    exteriorHandle = createHouseExterior({
      roofMaterial: opts.surfaces?.roofTiles ?? tilesLoaded ?? undefined,
      sidingMaterial: opts.surfaces?.siding ?? sidingLoaded ?? undefined,
      ground: extGroundObj,
      grass: lawnGrassField,
      trees: gardenTreesObj,
      includeNeighbour: true,
      neighbourWindowOn: true,
      seed: 5,
    });
    disposables.push(exteriorHandle);
    exteriorGroup.add(exteriorHandle.group);
  }
  group.add(exteriorGroup);

  await yieldSetStage(opts.progressive, group, "exterior");

  let heartsHandle: FloatingHeartsHandle | null = null;
  const heartsGroup = new THREE.Group();
  heartsGroup.name = "HeartsSlot";
  if (opts.hearts !== false) {
    heartsHandle = createFloatingHearts({ born: [32.62, 32.84, 32.96, 33.18, 33.4] });
    disposables.push(heartsHandle);
    heartsGroup.add(heartsHandle.group);
  }
  group.add(heartsGroup);

  const giSpec: SetGiSpec = {
    bounds: bounds.clone(),
    floorY: 0,
    ceilingY: CEILING,
    ceilingColor: "#cfc6ba",
    floorColor: "#c9bfae",
    probePos: new THREE.Vector3(0.1, 1.25, 1.3),
    spacing: 1.3,
  };

  const anchors: Record<LivingRoomHomeAnchor, SetAnchor> = {
    sofaSeat: { pos: new THREE.Vector3(-0.74, 0, 0.24), yaw: 0.4, seatY: SOFA.seat },
    dogSpot: { pos: new THREE.Vector3(0.06, SOFA.seat - 0.018, 0.1), yaw: -Math.PI / 2 + 0.1, seatY: SOFA.seat - 0.018 },
    windowLounge: { pos: new THREE.Vector3(-2.5, 0, 1.5), yaw: 1.35, seatY: 0.42 },
    windowView: { pos: new THREE.Vector3(-3.2, 1.4, 0.3), yaw: -Math.PI / 2 },
    coffeeTable: { pos: new THREE.Vector3(0.28, 0.451, 1.42), yaw: 0 },
    diningTable: { pos: new THREE.Vector3(-2.15, 0.74, 2.7), yaw: 0 },
    roomCenter: { pos: new THREE.Vector3(0, 0, 1.2), yaw: 0 },
  };

  const parts: Record<LivingRoomHomePart, THREE.Object3D> = {
    exterior: exteriorGroup,
    window: windowGroup,
    blinds: blindsHandle.group,
    lamps: lampsGroup,
    furniture,
    walls,
    ceiling,
    floor,
    hearts: heartsGroup,
  };

  const recommendedLights: readonly SetLightHint[] = [
    {
      name: "NightMoonKey",
      kind: "spot",
      pos: new THREE.Vector3(-12, 6.2, -1.5),
      target: new THREE.Vector3(-0.6, 0.6, 0.6),
      color: "#86a8f5",
      intensity: 0.06,
      nightIntensity: 0.06,
      angle: 0.9,
      castShadow: true,
    },
    {
      name: "TableLampWarm",
      kind: "point",
      pos: new THREE.Vector3(TABLE_LAMP_POS.x, 0.89, TABLE_LAMP_POS.z),
      color: "#ffdcb2",
      intensity: 3.2,
      nightIntensity: 4.8,
      castShadow: true,
    },
    {
      name: "FloorLampWarm",
      kind: "point",
      pos: new THREE.Vector3(FLOOR_LAMP_POS.x, 1.45, FLOOR_LAMP_POS.z),
      color: "#ffddb6",
      intensity: 3.4,
      nightIntensity: 4.4,
      castShadow: true,
    },
    {
      name: "RoomFillSpot",
      kind: "spot",
      pos: new THREE.Vector3(1.7, 2.1, 2.9),
      target: new THREE.Vector3(-0.1, 0.7, 0),
      color: "#ffe6cc",
      intensity: 5,
      nightIntensity: 13,
      angle: 0.85,
      castShadow: true,
    },
  ];

  const bakeRoomEnv: LivingRoomHomeSetHandle["bakeRoomEnv"] = (renderer, targetScene, bakeOpts) => {
    const prevLevels = { ...lampLevels };
    const bakeScene = new THREE.Scene();
    const prevParent = group.parent;
    bakeScene.add(group);
    lamps({ table: 1, floor: 0.5, ceiling: 0, fill: 5 });
    try {
      const nextHandle = bakeTwoBounceRoomEnv(renderer, bakeScene, {
        position: [0.1, 1.25, 1.3],
        sigma: 0.01,
        far: 30,
        bounces: 2,
        hide: [exteriorGroup, heartsGroup, ...(bakeOpts?.hide ?? [])],
      });
      lastRoomEnvHandle?.dispose();
      lastRoomEnvHandle = nextHandle;
      if (targetScene) {
        targetScene.environment = nextHandle.texture;
        targetScene.environmentIntensity = 0.5;
        targetScene.environmentRotation.set(0, 0, 0);
      }
      return nextHandle.texture;
    } finally {
      lamps(prevLevels);
      if (prevParent) prevParent.add(group);
      else bakeScene.remove(group);
    }
  };

  return {
    group,
    bounds,
    anchors,
    giSpec,
    parts,
    recommendedLights,
    lightingPresetIds: ["homeEvening"],
    exterior: exteriorHandle,
    blinds: blindsHandle,
    tableLamp,
    floorLamp,
    hearts: heartsHandle,
    overheadLight: overheadSpot,
    frontFillLight: frontFillSpot,
    bounceLight: hemiBounceLight,
    lamps,
    setRollerBlinds: (open: number | boolean, paneIndex = OPEN_PANE) => {
      const open01 = typeof open === "boolean" ? (open ? 1 : 0) : open;
      blindsHandle.setOpen(paneIndex, open01);
    },
    bakeRoomEnv,
    update: (t: number) => {
      heartsHandle?.update(t, [0.06, 0.85, 0.1], 2.2);
      lawnGrassField?.update(t);
      gardenTreeSpecies?.update(t);
    },
    dispose: cleanup,
  };
  } catch (err) {
    group.removeFromParent();
    cleanup();
    throw err;
  }
}
