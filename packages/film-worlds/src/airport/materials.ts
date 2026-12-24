import { applyHexTiling, loadTexture } from "film-stage/assets";
import { createCanvasTexture } from "film-stage/canvas";
import { addMaterialHook } from "film-stage/material-hooks";
import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import { findPrint } from "./prints";
import { worldUrl } from "./url";

interface Surface {
  /** Folder under textures/ and the files used from it. */
  colour?: string;
  normal?: string;
  /** Green channel is roughness. */
  rough?: string;
  /** Mean linear colour and roughness of the maps, divided out so that a tint is the real average albedo. */
  mean?: number;
  meanRough?: number;
  /** One tile in metres. */
  tile: number;
  roughness: number;
  metalness?: number;
  normalScale?: number;
  /** How strongly slow, world-placed variation shows in colour and gloss: 0 new, 1 used hard. */
  wear?: number;
  /** How much of the roughness map's contrast is kept. */
  smudge?: number;
  hex?: boolean;
  /** 0 keeps the texture's own hues, 1 greys them so only the tint colours the surface. */
  grey?: number;
  contrast?: number;
  side?: THREE.Side;
  sheen?: number;
}

const srgb = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const PLASTIC = "Plastic013A/Plastic013A";
const SMUDGE = { rough: "Fingerprints008/Fingerprints008_Roughness.jpg", meanRough: 71 / 255, smudge: 0.3 };

const SURFACES: Record<string, Surface> = {
  paint: { normal: `${PLASTIC}_NormalGL.jpg`, ...SMUDGE, tile: 0.55, roughness: 0.42, normalScale: 0.25, wear: 0.45 },
  gloss: { ...SMUDGE, tile: 0.9, roughness: 0.2, wear: 0.3 },
  plastic: { normal: `${PLASTIC}_NormalGL.jpg`, ...SMUDGE, tile: 0.3, roughness: 0.5, normalScale: 0.5, wear: 0.35 },
  laminate: { normal: `${PLASTIC}_NormalGL.jpg`, ...SMUDGE, tile: 0.7, roughness: 0.38, normalScale: 0.15, wear: 0.3 },
  wall: { normal: `${PLASTIC}_NormalGL.jpg`, tile: 0.6, roughness: 0.82, normalScale: 0.6, wear: 0.5 },
  steel: { normal: "Metal009/Metal009_NormalGL.jpg", rough: "Metal009/Metal009_Roughness.jpg", meanRough: 120 / 255, tile: 0.6, roughness: 0.34, metalness: 1, normalScale: 0.7, wear: 0.6 },
  alu: { rough: "Metal012/Metal012_Roughness.jpg", meanRough: 22 / 255, tile: 0.8, roughness: 0.36, metalness: 1, wear: 0.3, smudge: 0.25 },
  chrome: { ...SMUDGE, tile: 0.6, roughness: 0.1, metalness: 1, wear: 0.2 },
  rubber: { normal: `${PLASTIC}_NormalGL.jpg`, ...SMUDGE, tile: 0.4, roughness: 0.72, normalScale: 0.6, wear: 0.7 },
  mat: { normal: "Rubber004/Rubber004_NormalGL.jpg", rough: "Rubber004/Rubber004_Roughness.jpg", meanRough: 151 / 255, tile: 0.75, roughness: 0.75, wear: 0.8 },
  tread: { normal: "DiamondPlate008C/DiamondPlate008C_NormalGL.jpg", rough: "DiamondPlate008C/DiamondPlate008C_Roughness.jpg", meanRough: 119 / 255, tile: 0.6, roughness: 0.45, metalness: 0.9, normalScale: 1.4, wear: 0.8 },
  wood: { colour: "oak_veneer_01/oak_veneer_01_diff_2k.jpg", normal: "oak_veneer_01/oak_veneer_01_nor_gl_2k.jpg", mean: srgb(126 / 255), tile: 1.83, roughness: 0.42, wear: 0.25, grey: 0.45, contrast: 0.9 },
  timber: { colour: "oak_veneer_01/oak_veneer_01_diff_2k.jpg", normal: "oak_veneer_01/oak_veneer_01_nor_gl_2k.jpg", mean: srgb(126 / 255), tile: 1.2, roughness: 0.85, wear: 0.9, grey: 1, contrast: 1.5 },
  concrete: { colour: "concrete_floor_worn_001/concrete_floor_worn_001_diff_2k.jpg", normal: "concrete_floor_worn_001/concrete_floor_worn_001_nor_gl_2k.jpg", rough: "concrete_floor_worn_001/concrete_floor_worn_001_arm_2k.jpg", mean: srgb(86 / 255), meanRough: 138 / 255, tile: 3, roughness: 0.55, wear: 1, hex: true, grey: 0.6 },
  slab: { colour: "hangar_concrete_floor/hangar_concrete_floor_diff_2k.jpg", normal: "hangar_concrete_floor/hangar_concrete_floor_nor_gl_2k.jpg", rough: "hangar_concrete_floor/hangar_concrete_floor_arm_2k.jpg", mean: srgb(48 / 255), meanRough: 197 / 255, tile: 2.6, roughness: 0.8, wear: 1, hex: true, grey: 0.7 },
  block: { colour: "concrete_wall_008/concrete_wall_008_diff_2k.jpg", normal: "concrete_wall_008/concrete_wall_008_nor_gl_2k.jpg", rough: "concrete_wall_008/concrete_wall_008_arm_2k.jpg", mean: srgb(131 / 255), meanRough: 188 / 255, tile: 2.71, roughness: 0.85, wear: 0.8, grey: 0.7 },
  asphalt: { colour: "asphalt_02/asphalt_02_diff_2k.jpg", normal: "asphalt_02/asphalt_02_nor_gl_2k.jpg", rough: "asphalt_02/asphalt_02_arm_2k.jpg", mean: srgb(90 / 255), meanRough: 196 / 255, tile: 3, roughness: 0.88, wear: 0.9, hex: true, grey: 0.5 },
  grass: { colour: "Grass004/Grass004_Color.jpg", normal: "Grass004/Grass004_NormalGL.jpg", mean: 0.1, tile: 1.4, roughness: 0.95, wear: 1, hex: true, grey: 0.4, contrast: 0.7 },
  turf: { colour: "aerial_grass_rock/aerial_grass_rock_diff_2k.jpg", normal: "aerial_grass_rock/aerial_grass_rock_nor_gl_2k.jpg", rough: "aerial_grass_rock/aerial_grass_rock_arm_2k.jpg", mean: 0.127, meanRough: 206 / 255, tile: 15, roughness: 0.92, wear: 1, hex: true, normalScale: 1.4 },
  gravel: { colour: "gravel_ground_01/gravel_ground_01_diff_2k.jpg", normal: "gravel_ground_01/gravel_ground_01_nor_gl_2k.jpg", rough: "gravel_ground_01/gravel_ground_01_arm_2k.jpg", mean: 0.2475, meanRough: 222 / 255, tile: 3, roughness: 0.92, wear: 0.8, hex: true },
  roof: { colour: "grey_roof_01/grey_roof_01_diff_2k.jpg", normal: "grey_roof_01/grey_roof_01_nor_gl_2k.jpg", rough: "grey_roof_01/grey_roof_01_arm_2k.jpg", mean: 0.107, meanRough: 218 / 255, tile: 5.5, roughness: 0.88, wear: 0.8, normalScale: 1.3 },
  brick: { colour: "red_brick_03/red_brick_03_diff_2k.jpg", normal: "red_brick_03/red_brick_03_nor_gl_2k.jpg", rough: "red_brick_03/red_brick_03_arm_2k.jpg", mean: 0.112, meanRough: 136 / 255, tile: 1, roughness: 0.85, wear: 0.7, grey: 0.55 },
  terrazzo: { colour: "Terrazzo013/Terrazzo013_Color.jpg", rough: "Terrazzo013/Terrazzo013_Roughness.jpg", mean: srgb(204 / 255), meanRough: 57 / 255, tile: 0.45, roughness: 0.13, wear: 0.5, hex: true, grey: 0.7, contrast: 0.4 },
  carpet: { colour: "Carpet016/Carpet016_Color.jpg", normal: "Carpet016/Carpet016_NormalGL.jpg", mean: srgb(174 / 255), tile: 1.1, roughness: 0.95, normalScale: 1.2, wear: 0.7, hex: true, grey: 1, contrast: 1.6 },
  fabric: { colour: "Fabric026/Fabric026_Color.jpg", normal: "Fabric026/Fabric026_NormalGL.jpg", mean: srgb(74 / 255), tile: 0.16, roughness: 0.9, wear: 0.3, grey: 1, contrast: 0.7 },
  leather: { normal: "leather_white/leather_white_nor_gl_2k.jpg", rough: "leather_white/leather_white_arm_2k.jpg", meanRough: 157 / 255, tile: 0.3, roughness: 0.52, normalScale: 1.3, wear: 0.35 },
  corrugated: { colour: "corrugated_iron_02/corrugated_iron_02_diff_2k.jpg", normal: "corrugated_iron_02/corrugated_iron_02_nor_gl_2k.jpg", mean: srgb(88 / 255), tile: 2.7, roughness: 0.55, wear: 0.5, grey: 0.8 },
};

/** Lamps are drawn no brighter than this, so they bloom a little and never flood; the bake uses the full value. */
export const LAMP_DRAWN = 5;

const WEAR_NOISE = `
varying vec3 vWearPos;
uniform float uWear;
uniform float uSmudge;
float wearHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float wearNoise(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(wearHash(i), wearHash(i + vec3(1,0,0)), f.x), mix(wearHash(i + vec3(0,1,0)), wearHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(wearHash(i + vec3(0,0,1)), wearHash(i + vec3(1,0,1)), f.x), mix(wearHash(i + vec3(0,1,1)), wearHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float wearAt(vec3 p) { return wearNoise(p * 0.7) * 0.6 + wearNoise(p * 3.1) * 0.4; }`;

function applyWear(material: THREE.MeshStandardMaterial, wear: number, smudge: number) {
  addMaterialHook(material, {
    id: "airport-wear",
    key: `airport-wear-${material.userData.plainRoughness}`,
    uniforms: { uWear: { value: wear }, uSmudge: { value: smudge } },
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vWearPos;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvWearPos = position;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\n#define PLAIN_ROUGHNESS ${material.userData.plainRoughness.toFixed(3)}\n${WEAR_NOISE}`)
        .replace("#include <color_fragment>", "#include <color_fragment>\nfloat wornHere = wearAt(vWearPos) - 0.5;\ndiffuseColor.rgb *= 1.0 + uWear * wornHere * 0.3;")
        .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = clamp(mix(PLAIN_ROUGHNESS, roughnessFactor, uSmudge) * (1.0 - uWear * wornHere * 0.6), 0.04, 1.0);");
    },
  });
}

function applyGrey(material: THREE.MeshStandardMaterial, grey: number, contrast: number) {
  addMaterialHook(material, {
    id: "airport-grey",
    key: "airport-grey",
    uniforms: { uGrey: { value: new THREE.Vector3(grey, contrast, 1) } },
    onBeforeCompile(shader) {
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform vec3 uGrey;")
        .replace(
          "#include <map_fragment>",
          `#include <map_fragment>
{ vec3 g = vec3(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)));
  diffuseColor.rgb = max(vec3(0.0), mix(vec3(uGrey.z), mix(diffuseColor.rgb, g, uGrey.x), uGrey.y)); }`,
        );
    },
  });
}

export type MaterialSet = {
  get: (key: string) => THREE.Material;
  dispose: () => void;
};

/** Loads the surfaces named in `keys`; "glow<n>" and "mood<n>" keys are lamps of radiance n, the second kind turned by `mood` (red, green, blue). */
export async function loadMaterials(keys: Iterable<string>, mood: readonly [number, number, number] = WHITE): Promise<MaterialSet> {
  const made = new Map<string, THREE.Material>();
  await Promise.all(
    [...new Set(keys)].map(async (key) => {
      made.set(key, await makeMaterial(key, mood));
    }),
  );
  return {
    get(key) {
      const m = made.get(key);
      if (!m) throw new Error(`airport: material "${key}" was not loaded`);
      return m;
    },
    dispose() {
      for (const m of made.values()) m.dispose();
    },
  };
}

const texture = (file: string, tile: number, colour = false) =>
  loadTexture(worldUrl(`textures/${file}`), { srgb: colour, repeat: [1 / tile, 1 / tile], wrap: THREE.RepeatWrapping, anisotropy: 8 });

function makePrint(key: string): THREE.Material {
  const p = findPrint(key);
  const map = createCanvasTexture(p.w, p.h, (c, w, h) => p.draw(c as unknown as CanvasRenderingContext2D, w, h), { pxPerM: p.pxPerM ?? 900, maxPx: 2048, repeat: [1, 1] });
  if (p.lit) {
    const m = new THREE.MeshBasicMaterial({ name: key, map });
    m.color.setScalar(p.lit);
    m.userData.gives = p.lit * 0.4;
    return m;
  }
  return new THREE.MeshStandardMaterial({ name: key, map, vertexColors: true, roughness: p.roughness ?? 0.5, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
}

/** Dirt that only darkens what it lies on, so it needs no light of its own. UVs run 0..1. */
const STAINS: Record<string, { opacity: number; draw: (c: CanvasRenderingContext2D, s: number, random: () => number) => void }> = {
  stain_oil: {
    opacity: 0.75,
    draw(c, s, random) {
      for (let i = 0; i < 26; i++) {
        const [x, y, r] = [s * (0.5 + (random() - 0.5) * 0.45), s * (0.5 + (random() - 0.5) * 0.45), s * (0.03 + random() * 0.16)];
        const g = c.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, `rgba(255,255,255,${0.12 + random() * 0.2})`);
        g.addColorStop(0.7, "rgba(255,255,255,0.08)");
        g.addColorStop(1, "rgba(255,255,255,0)");
        c.fillStyle = g;
        c.fillRect(0, 0, s, s);
      }
    },
  },
  stain_tyre: {
    opacity: 0.5,
    draw(c, s, random) {
      for (let i = 0; i < 60; i++) {
        c.fillStyle = `rgba(255,255,255,${0.03 + random() * 0.06})`;
        const a = random() * 0.5;
        c.fillRect(s * a, s * (0.15 + random() * 0.6), s * (0.3 + random() * 0.4), s * (0.02 + random() * 0.12));
      }
    },
  },
};

function makeStain(key: string): THREE.Material {
  const { opacity, draw } = STAINS[key]!;
  const alphaMap = createCanvasTexture(1, 1, (c, w) => {
    const pen = c as unknown as CanvasRenderingContext2D;
    pen.fillStyle = "#000";
    pen.fillRect(0, 0, w, w);
    draw(pen, w, mulberry32(key.length * 13));
  }, { pxPerM: 512, maxPx: 512 });
  return new THREE.MeshBasicMaterial({ name: key, color: 0x0b0a09, alphaMap, opacity, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
}

/** Stretch film round a pallet: many clear layers, creased and shiny. */
function makeWrap() {
  const random = mulberry32(12);
  const map = createCanvasTexture(1, 1, (c, w, h) => {
    const pen = c as unknown as CanvasRenderingContext2D;
    pen.fillStyle = "#303030";
    pen.fillRect(0, 0, w, h);
    for (let i = 0; i < 420; i++) {
      const [x, y, l] = [random() * w, random() * h, w * (0.05 + random() * 0.3)];
      pen.strokeStyle = `rgba(255,255,255,${0.05 + random() * 0.3})`;
      pen.lineWidth = 0.6 + random() * 2.4;
      pen.beginPath();
      pen.moveTo(x, y);
      pen.quadraticCurveTo(x + l * 0.5, y + (random() - 0.5) * 30, x + l, y + (random() - 0.5) * 60);
      pen.stroke();
    }
  }, { pxPerM: 1024, maxPx: 1024, repeat: [1, 1] });
  return new THREE.MeshStandardMaterial({ name: "wrap", vertexColors: true, alphaMap: map, transparent: true, depthWrite: false, roughness: 0.18, bumpMap: map, bumpScale: 3 });
}

/** Welded wire mesh, 50 mm squares of 4 mm wire; UVs in metres. */
function makeMesh() {
  const alphaMap = createCanvasTexture(0.05, 0.05, (c, w, h) => {
    c.fillStyle = "#000";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#fff";
    c.fillRect(0, h * 0.46, w, h * 0.08);
    c.fillRect(w * 0.46, 0, w * 0.08, h);
  }, { pxPerM: 2560, maxPx: 128, repeat: [20, 20] });
  return new THREE.MeshStandardMaterial({ name: "mesh", vertexColors: true, alphaMap, transparent: true, depthWrite: false, side: THREE.DoubleSide, roughness: 0.5, metalness: 0.6 });
}

const WHITE = [1, 1, 1] as const;

/** Sets what a lamp gives off; it is drawn capped at LAMP_DRAWN. */
function lightLamp(m: THREE.MeshBasicMaterial, radiance: THREE.Color) {
  m.userData.radiance = radiance;
  const peak = Math.max(radiance.r, radiance.g, radiance.b);
  m.color.copy(radiance).multiplyScalar(Math.min(1, LAMP_DRAWN / Math.max(peak, 1e-6)));
}

async function makeMaterial(key: string, mood: readonly [number, number, number]): Promise<THREE.Material> {
  const lamp = /^(glow|mood)([\d.]+)$/.exec(key);
  if (lamp) {
    const m = new THREE.MeshBasicMaterial({ vertexColors: true, name: key });
    lightLamp(m, new THREE.Color(...(lamp[1] === "mood" ? mood : WHITE)).multiplyScalar(Number(lamp[2])));
    return m;
  }
  if (key === "glass" || key === "glassDark")
    return new THREE.MeshPhysicalMaterial({
      name: key,
      vertexColors: true,
      transparent: true,
      opacity: key === "glass" ? 0.1 : 0.45,
      roughness: 0.04,
      metalness: 0,
      ior: 1.5,
      specularIntensity: 1,
      depthWrite: false,
    });
  if (key === "wrap" || key === "mesh") return key === "wrap" ? makeWrap() : makeMesh();
  if (key in STAINS) return makeStain(key);
  if (key.startsWith("print_")) return makePrint(key);
  const s = SURFACES[key];
  if (!s) throw new Error(`airport: no material "${key}" (${Object.keys(SURFACES).join(", ")}, glass, glassDark, wrap, mesh, glow<n>, mood<n>)`);
  const [map, normalMap, roughnessMap] = await Promise.all([
    s.colour ? texture(s.colour, s.tile, true) : null,
    s.normal ? texture(s.normal, s.tile) : null,
    s.rough ? texture(s.rough, s.tile) : null,
  ]);
  const m = new THREE.MeshStandardMaterial({
    name: key,
    vertexColors: true,
    map,
    normalMap,
    roughnessMap,
    roughness: s.roughness / (s.meanRough ?? 1),
    metalness: s.metalness ?? 0,
    side: s.side ?? THREE.FrontSide,
  });
  if (s.colour) m.color.setScalar(1 / s.mean!);
  if (normalMap) m.normalScale.setScalar(s.normalScale ?? 1);
  if (s.hex) applyHexTiling(m);
  if (s.grey !== undefined || s.contrast !== undefined) applyGrey(m, s.grey ?? 0, s.contrast ?? 1);
  m.userData.plainRoughness = s.roughness;
  applyWear(m, s.wear ?? 0, s.smudge ?? 1);
  return m;
}
