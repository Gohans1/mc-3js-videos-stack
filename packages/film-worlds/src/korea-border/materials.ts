import { applyHexTiling, loadTexture } from "film-stage/assets";
import { createCanvasTexture } from "film-stage/canvas";
import { addMaterialHook } from "film-stage/material-hooks";
import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import { findPrint } from "./prints";
import { worldUrl } from "./url";

interface Surface {
  colour?: string;
  normal?: string;
  rough?: string;
  mean?: number;
  meanRough?: number;
  tile: number;
  roughness: number;
  metalness?: number;
  normalScale?: number;
  wear?: number;
  smudge?: number;
  hex?: boolean;
  turned?: boolean;
  mown?: number;
  tiled?: number;
  grey?: number;
  contrast?: number;
  side?: THREE.Side;
  sheen?: number;
}

const srgb = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const PLASTIC = "Plastic013A/Plastic013A_NormalGL.jpg";
const SMUDGE = { rough: "Fingerprints008/Fingerprints008_Roughness.jpg", meanRough: 71 / 255, smudge: 0.3 };

const SURFACES: Record<string, Surface> = {
  paint: { normal: PLASTIC, ...SMUDGE, tile: 0.55, roughness: 0.42, normalScale: 0.25, wear: 0.45 },
  gloss: { ...SMUDGE, tile: 0.9, roughness: 0.2, wear: 0.3 },
  airframe: { ...SMUDGE, tile: 0.9, roughness: 0.24, wear: 0.3 },
  plastic: { normal: PLASTIC, ...SMUDGE, tile: 0.3, roughness: 0.5, normalScale: 0.5, wear: 0.35 },
  laminate: { normal: PLASTIC, ...SMUDGE, tile: 0.7, roughness: 0.38, normalScale: 0.15, wear: 0.3 },
  wall: { normal: PLASTIC, tile: 0.6, roughness: 0.82, normalScale: 0.6, wear: 0.5 },
  steel: { normal: "Metal009/Metal009_NormalGL.jpg", rough: "Metal009/Metal009_Roughness.jpg", meanRough: 120 / 255, tile: 0.6, roughness: 0.34, metalness: 1, normalScale: 0.7, wear: 0.6 },
  alu: { rough: "Metal012/Metal012_Roughness.jpg", meanRough: 22 / 255, tile: 0.8, roughness: 0.36, metalness: 1, wear: 0.3, smudge: 0.25 },
  chrome: { ...SMUDGE, tile: 0.6, roughness: 0.1, metalness: 1, wear: 0.2 },
  rubber: { normal: PLASTIC, ...SMUDGE, tile: 0.4, roughness: 0.72, normalScale: 0.6, wear: 0.7 },
  mat: { normal: "Rubber004/Rubber004_NormalGL.jpg", rough: "Rubber004/Rubber004_Roughness.jpg", meanRough: 151 / 255, tile: 0.75, roughness: 0.75, wear: 0.8 },
  tread: { normal: "DiamondPlate008C/DiamondPlate008C_NormalGL.jpg", rough: "DiamondPlate008C/DiamondPlate008C_Roughness.jpg", meanRough: 119 / 255, tile: 0.6, roughness: 0.45, metalness: 0.9, normalScale: 1.4, wear: 0.8 },
  wood: { colour: "oak_veneer_01/oak_veneer_01_diff_2k.jpg", normal: "oak_veneer_01/oak_veneer_01_nor_gl_2k.jpg", mean: srgb(126 / 255), tile: 1.83, roughness: 0.42, normalScale: 0.5, wear: 0.25, grey: 0.45, contrast: 0.75 },
  timber: { colour: "plywood/plywood_diff_1k.jpg", normal: "plywood/plywood_nor_gl_1k.jpg", mean: 0.137, tile: 0.5, turned: true, roughness: 0.85, normalScale: 1.2, wear: 0.9, grey: 0.75, contrast: 0.85 },
  concrete: { colour: "concrete_floor_worn_001/concrete_floor_worn_001_diff_2k.jpg", normal: "concrete_floor_worn_001/concrete_floor_worn_001_nor_gl_2k.jpg", rough: "concrete_floor_worn_001/concrete_floor_worn_001_arm_2k.jpg", mean: srgb(86 / 255), meanRough: 138 / 255, tile: 3, roughness: 0.55, wear: 1, hex: true, grey: 0.6 },
  slab: { colour: "hangar_concrete_floor/hangar_concrete_floor_diff_2k.jpg", normal: "hangar_concrete_floor/hangar_concrete_floor_nor_gl_2k.jpg", rough: "hangar_concrete_floor/hangar_concrete_floor_arm_2k.jpg", mean: srgb(48 / 255), meanRough: 197 / 255, tile: 2.6, roughness: 0.8, wear: 1, hex: true, grey: 0.7 },
  block: { colour: "concrete_wall_008/concrete_wall_008_diff_2k.jpg", normal: "concrete_wall_008/concrete_wall_008_nor_gl_2k.jpg", rough: "concrete_wall_008/concrete_wall_008_arm_2k.jpg", mean: srgb(131 / 255), meanRough: 188 / 255, tile: 2.71, roughness: 0.85, wear: 0.8, grey: 0.7 },
  asphalt: { colour: "asphalt_pit_lane/asphalt_pit_lane_diff_1k.jpg", normal: "asphalt_pit_lane/asphalt_pit_lane_nor_gl_1k.jpg", mean: 0.0483, tile: 2, roughness: 0.86, wear: 0.9, hex: true, grey: 1 },
  grass: { colour: "Grass004/Grass004_Color.jpg", normal: "Grass004/Grass004_NormalGL.jpg", mean: 0.1, tile: 1.4, roughness: 0.95, wear: 1, hex: true, grey: 0.4, contrast: 0.7 },
  mown: { colour: "Grass004/Grass004_Color.jpg", normal: "Grass004/Grass004_NormalGL.jpg", mean: 0.1, tile: 1.4, roughness: 0.95, wear: 1, hex: true, grey: 0.4, contrast: 0.7, mown: 8.5 },
  turf: { colour: "aerial_grass_rock/aerial_grass_rock_diff_2k.jpg", normal: "aerial_grass_rock/aerial_grass_rock_nor_gl_2k.jpg", rough: "aerial_grass_rock/aerial_grass_rock_arm_2k.jpg", mean: 0.127, meanRough: 206 / 255, tile: 15, roughness: 0.92, wear: 1, hex: true, normalScale: 1.4 },
  gravel: { colour: "gravel_ground_01/gravel_ground_01_diff_2k.jpg", normal: "gravel_ground_01/gravel_ground_01_nor_gl_2k.jpg", rough: "gravel_ground_01/gravel_ground_01_arm_2k.jpg", mean: 0.2475, meanRough: 222 / 255, tile: 3, roughness: 0.92, wear: 0.8, hex: true },
  roof: { colour: "grey_roof_01/grey_roof_01_diff_2k.jpg", normal: "grey_roof_01/grey_roof_01_nor_gl_2k.jpg", rough: "grey_roof_01/grey_roof_01_arm_2k.jpg", mean: 0.107, meanRough: 218 / 255, tile: 5.5, roughness: 0.88, wear: 0.8, normalScale: 1.3 },
  brick: { colour: "red_brick_03/red_brick_03_diff_2k.jpg", normal: "red_brick_03/red_brick_03_nor_gl_2k.jpg", rough: "red_brick_03/red_brick_03_arm_2k.jpg", mean: 0.112, meanRough: 136 / 255, tile: 1, roughness: 0.85, wear: 0.7, grey: 0.55 },
  terrazzo: { colour: "Terrazzo013/Terrazzo013_Color.jpg", rough: "Terrazzo013/Terrazzo013_Roughness.jpg", mean: srgb(204 / 255), meanRough: 57 / 255, tile: 0.45, roughness: 0.2, wear: 0.5, hex: true, grey: 0.7, contrast: 0.4 },
  carpet: { colour: "Carpet016/Carpet016_Color.jpg", normal: "Carpet016/Carpet016_NormalGL.jpg", mean: srgb(174 / 255), tile: 1.1, roughness: 0.95, normalScale: 1.2, wear: 0.7, hex: true, grey: 1, contrast: 1.6 },
  carpetTile: { colour: "Carpet016/Carpet016_Color.jpg", normal: "Carpet016/Carpet016_NormalGL.jpg", mean: srgb(174 / 255), tile: 1.1, roughness: 0.95, normalScale: 1.2, wear: 0.7, hex: true, grey: 1, contrast: 1.6, tiled: 0.16 },
  carpetStreak: { colour: "Carpet016/Carpet016_Color.jpg", normal: "Carpet016/Carpet016_NormalGL.jpg", mean: srgb(174 / 255), tile: 1.1, roughness: 0.95, normalScale: 1.2, wear: 0.7, hex: true, grey: 1, contrast: 1.6, tiled: 0.55 },
  fabric: { colour: "Fabric026/Fabric026_Color.jpg", normal: "Fabric026/Fabric026_NormalGL.jpg", mean: srgb(74 / 255), tile: 0.16, roughness: 0.9, wear: 0.3, grey: 1, contrast: 0.7 },
  leather: { normal: "leather_white/leather_white_nor_gl_2k.jpg", rough: "leather_white/leather_white_arm_2k.jpg", meanRough: 157 / 255, tile: 0.3, roughness: 0.52, normalScale: 1.3, wear: 0.35 },
  corrugated: { colour: "corrugated_iron_02/corrugated_iron_02_diff_2k.jpg", normal: "corrugated_iron_02/corrugated_iron_02_nor_gl_2k.jpg", mean: srgb(88 / 255), tile: 2.7, roughness: 0.55, wear: 0.5, grey: 0.8 },
  dirt: { colour: "aerial_grass_rock/aerial_grass_rock_diff_2k.jpg", normal: "aerial_grass_rock/aerial_grass_rock_nor_gl_2k.jpg", rough: "aerial_grass_rock/aerial_grass_rock_arm_2k.jpg", mean: 0.127, meanRough: 206 / 255, tile: 5, roughness: 0.94, wear: 1, hex: true, normalScale: 1.5, grey: 0.55, contrast: 1.1 },
  mud: { colour: "aerial_grass_rock/aerial_grass_rock_diff_2k.jpg", normal: "aerial_grass_rock/aerial_grass_rock_nor_gl_2k.jpg", rough: "aerial_grass_rock/aerial_grass_rock_arm_2k.jpg", mean: 0.127, meanRough: 206 / 255, tile: 3.5, roughness: 0.82, wear: 1, hex: true, normalScale: 1.8, grey: 0.35, contrast: 1.2 },
  field: { colour: "Grass004/Grass004_Color.jpg", normal: "Grass004/Grass004_NormalGL.jpg", mean: 0.1, tile: 2.2, roughness: 0.95, wear: 1, hex: true, grey: 0.35, contrast: 0.9 },
  reed: { colour: "Grass004/Grass004_Color.jpg", normal: "Grass004/Grass004_NormalGL.jpg", mean: 0.1, tile: 1.1, roughness: 0.92, wear: 1, hex: true, grey: 0.25, contrast: 1.1 },
  sand: { colour: "gravel_ground_01/gravel_ground_01_diff_2k.jpg", normal: "gravel_ground_01/gravel_ground_01_nor_gl_2k.jpg", rough: "gravel_ground_01/gravel_ground_01_arm_2k.jpg", mean: 0.2475, meanRough: 222 / 255, tile: 2.2, roughness: 0.9, wear: 0.8, hex: true, grey: 0.45, contrast: 0.9 },
  rust: { colour: "corrugated_iron_02/corrugated_iron_02_diff_2k.jpg", normal: "corrugated_iron_02/corrugated_iron_02_nor_gl_2k.jpg", mean: srgb(88 / 255), tile: 1.4, roughness: 0.78, wear: 0.9, grey: 0.35, contrast: 1.2 },
  plaster: { colour: "concrete_wall_008/concrete_wall_008_diff_2k.jpg", normal: "concrete_wall_008/concrete_wall_008_nor_gl_2k.jpg", rough: "concrete_wall_008/concrete_wall_008_arm_2k.jpg", mean: srgb(131 / 255), meanRough: 188 / 255, tile: 2.2, roughness: 0.9, wear: 0.8, grey: 0.55, contrast: 0.9 },
  whitewash: { colour: "concrete_wall_008/concrete_wall_008_diff_2k.jpg", normal: "concrete_wall_008/concrete_wall_008_nor_gl_2k.jpg", rough: "concrete_wall_008/concrete_wall_008_arm_2k.jpg", mean: srgb(131 / 255), meanRough: 188 / 255, tile: 2.5, roughness: 0.88, wear: 0.7, grey: 0.25, contrast: 0.5 },
  roofTile: { colour: "grey_roof_01/grey_roof_01_diff_2k.jpg", normal: "grey_roof_01/grey_roof_01_nor_gl_2k.jpg", rough: "grey_roof_01/grey_roof_01_arm_2k.jpg", mean: 0.107, meanRough: 218 / 255, tile: 1.4, roughness: 0.86, wear: 0.8, normalScale: 1.5, grey: 0.55, contrast: 1.1 },
  sandbag: { colour: "Fabric026/Fabric026_Color.jpg", normal: "Fabric026/Fabric026_NormalGL.jpg", mean: srgb(74 / 255), tile: 0.32, roughness: 0.96, wear: 0.7, grey: 0.55, contrast: 0.8 },
  camo: { colour: "Fabric026/Fabric026_Color.jpg", normal: "Fabric026/Fabric026_NormalGL.jpg", mean: srgb(74 / 255), tile: 0.22, roughness: 0.92, wear: 0.5, grey: 0.65, contrast: 0.7 },
  bark: { colour: "plywood/plywood_diff_1k.jpg", normal: "plywood/plywood_nor_gl_1k.jpg", mean: 0.137, tile: 0.7, roughness: 0.92, wear: 0.9, grey: 0.55, contrast: 1.1 },
};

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
        .replace("#include <color_fragment>", `#include <color_fragment>
float wornHere = wearAt(vWearPos) - 0.5;
float broadWear = wearNoise(vWearPos * 0.17) * 0.6 + wearNoise(vWearPos * 0.47 + 9.0) * 0.4 - 0.5;
float upright = 1.0 - abs(normalize(cross(dFdx(vWearPos), dFdy(vWearPos))).y);
float runs = smoothstep(0.55, 0.95, wearNoise(vec3(vWearPos.x * 5.0, vWearPos.y * 0.35, vWearPos.z * 5.0)));
float foot = smoothstep(0.42, 0.0, vWearPos.y + wornHere * 0.35) * step(-0.05, vWearPos.y);
diffuseColor.rgb *= 1.0 + uWear * (wornHere * 0.3 + broadWear * 0.24);
diffuseColor.rgb *= mix(vec3(1.0), vec3(0.74, 0.71, 0.66), uWear * upright * clamp(foot * 0.75 + runs * 0.16, 0.0, 1.0));`)
        .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
roughnessFactor = clamp(mix(PLAIN_ROUGHNESS, roughnessFactor, uSmudge) * (1.0 - uWear * (wornHere * 0.6 + broadWear * 0.7)) + uWear * upright * foot * 0.2, 0.04, 1.0);`);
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

export async function loadMaterials(keys: Iterable<string>, mood: readonly [number, number, number] = WHITE, lampsOff = false): Promise<MaterialSet> {
  const made = new Map<string, THREE.Material>();
  await Promise.all(
    [...new Set(keys)].map(async (key) => {
      made.set(key, await makeMaterial(key, lampsOff ? OFF : mood, lampsOff));
    }),
  );
  return {
    get(key) {
      const m = made.get(key);
      if (!m) throw new Error(`korea-border: material "${key}" was not loaded`);
      return m;
    },
    dispose() {
      for (const m of made.values()) m.dispose();
    },
  };
}

const texture = (file: string, tile: number, colour = false) =>
  loadTexture(worldUrl(`textures/${file}`), { srgb: colour, repeat: [1 / tile, 1 / tile], wrap: THREE.RepeatWrapping, anisotropy: 8 });

async function makePrint(key: string): Promise<THREE.Material> {
  const p = findPrint(key);
  const pictures = await Promise.all((p.pictures ?? []).map(picture));
  const map = createCanvasTexture(p.w, p.h, (c, w, h) => p.draw(c as unknown as CanvasRenderingContext2D, w, h, pictures), { pxPerM: p.pxPerM ?? 900, maxPx: 2048, repeat: [1, 1] });
  if (p.lit) {
    const m = new THREE.MeshBasicMaterial({ name: key, map });
    m.userData.lit = p.lit;
    return m;
  }
  return new THREE.MeshStandardMaterial({ name: key, map, vertexColors: true, roughness: p.roughness ?? 0.5, transparent: Boolean(p.alpha), alphaTest: p.alpha ? 0.5 : 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
}

async function picture(file: string) {
  const image = new Image();
  image.src = worldUrl(file);
  await image.decode();
  return image;
}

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
    opacity: 0.6,
    draw(c, s, random) {
      for (let i = 0; i < 46; i++) {
        const [x, w] = [s * (0.1 + random() * 0.74), s * (0.02 + random() * 0.1)];
        const [y, h] = [s * random() * 0.35, s * (0.35 + random() * 0.3)];
        const a = 0.05 + random() ** 2 * 0.22;
        const g = c.createLinearGradient(0, y, 0, y + h);
        for (const [at, v] of [[0, 0], [0.3, a], [0.75, a * 0.8], [1, 0]] as const) g.addColorStop(at, `rgba(255,255,255,${v})`);
        c.fillStyle = g;
        c.fillRect(x, y, w, h);
      }
    },
  },
  stain_scuff: {
    opacity: 0.42,
    draw(c, s, random) {
      for (let i = 0; i < 46; i++) {
        const [x, y, a] = [s * (0.15 + random() * 0.7), s * (0.15 + random() * 0.7), random() * 1.1 - 0.2];
        const l = s * (0.03 + random() ** 2 * 0.26);
        c.strokeStyle = `rgba(255,255,255,${0.12 + random() * 0.45})`;
        c.lineWidth = 0.5 + random() * 2.2;
        c.beginPath();
        c.moveTo(x, y);
        c.quadraticCurveTo(x + (Math.cos(a) * l) / 2, y + (Math.sin(a) * l) / 2 + l * 0.12, x + Math.cos(a) * l, y + Math.sin(a) * l);
        c.stroke();
      }
    },
  },
  stain_crate: {
    opacity: 0.82,
    draw(c, s) {
      c.fillStyle = c.strokeStyle = "#fff";
      c.lineWidth = s * 0.012;
      c.textAlign = "center";
      c.font = `700 ${s * 0.13}px "Courier New", monospace`;
      c.fillText("FRAGILE", s * 0.5, s * 0.16, s * 0.9);
      c.font = `700 ${s * 0.08}px "Courier New", monospace`;
      c.fillText("HXV - KSV    N.W. 64 KG", s * 0.5, s * 0.92, s * 0.92);
      for (const x of [0.08, 0.2]) {
        c.beginPath();
        c.moveTo(s * (x + 0.045), s * 0.72);
        for (const [px, py] of [[0.045, 0.4], [0, 0.4], [0.055, 0.28], [0.11, 0.4], [0.065, 0.4], [0.065, 0.72]] as const) c.lineTo(s * (x + px), s * py);
        c.fill();
      }
      c.fillRect(s * 0.07, s * 0.75, s * 0.25, s * 0.02);
      c.beginPath();
      c.moveTo(s * 0.43, s * 0.28);
      c.lineTo(s * 0.57, s * 0.28);
      c.quadraticCurveTo(s * 0.57, s * 0.52, s * 0.5, s * 0.52);
      c.quadraticCurveTo(s * 0.43, s * 0.52, s * 0.43, s * 0.28);
      c.fill();
      c.fillRect(s * 0.494, s * 0.5, s * 0.012, s * 0.2);
      c.fillRect(s * 0.45, s * 0.7, s * 0.1, s * 0.02);
      c.beginPath();
      c.arc(s * 0.8, s * 0.48, s * 0.14, Math.PI, 0);
      c.fill();
      c.beginPath();
      c.moveTo(s * 0.8, s * 0.46);
      c.lineTo(s * 0.8, s * 0.7);
      c.arc(s * 0.775, s * 0.7, s * 0.025, 0, Math.PI);
      c.stroke();
    },
  },
  stain_slab: {
    opacity: 0.34,
    draw(c, s, random) {
      c.fillStyle = "rgba(255,255,255,0.3)";
      c.fillRect(0, 0, s, s);
      for (let i = 0; i < 90; i++) {
        const [x, y, r] = [s * random(), s * random(), s * (0.04 + random() * 0.2)];
        const g = c.createRadialGradient(x, y, 0, x, y, r);
        const tone = random() < 0.5 ? 255 : 0;
        g.addColorStop(0, `rgba(${tone},${tone},${tone},${0.05 + random() * 0.14})`);
        g.addColorStop(1, `rgba(${tone},${tone},${tone},0)`);
        c.fillStyle = g;
        c.fillRect(0, 0, s, s);
      }
      for (let i = 0; i < 40; i++) {
        c.strokeStyle = `rgba(255,255,255,${0.1 + random() * 0.35})`;
        c.lineWidth = 0.6 + random() * 1.6;
        const [x, y] = [s * random(), s * random()];
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(x + (random() - 0.5) * s * 0.3, y + (random() - 0.5) * s * 0.06);
        c.stroke();
      }
    },
  },
  stain_grime: {
    opacity: 0.3,
    draw(c, s, random) {
      for (let i = 0; i < 70; i++) {
        const [x, y, r] = [s * (0.5 + (random() - 0.5) * 0.6), s * (0.5 + (random() - 0.5) * 0.6), s * (0.02 + random() * 0.17)];
        const g = c.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, `rgba(255,255,255,${0.05 + random() * 0.12})`);
        g.addColorStop(1, "rgba(255,255,255,0)");
        c.fillStyle = g;
        c.fillRect(0, 0, s, s);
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
    draw(pen, w, mulberry32(key.length * 13 + key.charCodeAt(8)));
  }, { pxPerM: 512, maxPx: 512 });
  return new THREE.MeshBasicMaterial({ name: key, color: 0x0b0a09, alphaMap, opacity, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
}

function makeWrap() {
  const random = mulberry32(12);
  const map = createCanvasTexture(1, 1, (c, w, h) => {
    const pen = c as unknown as CanvasRenderingContext2D;
    pen.fillStyle = "#4c4c4c";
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
    for (let y = 0; y < 4; y++) {
      pen.strokeStyle = "rgba(255,255,255,0.55)";
      pen.lineWidth = 5;
      pen.beginPath();
      pen.moveTo(0, (h * (y + 0.1)) / 4);
      pen.lineTo(w, (h * (y + 0.1)) / 4);
      pen.stroke();
      pen.fillStyle = "rgba(255,255,255,0.12)";
      pen.fillRect(0, (h * (y + 0.1)) / 4, w, h * 0.08);
    }
  }, { pxPerM: 1024, maxPx: 1024, repeat: [1, 1] });
  return new THREE.MeshStandardMaterial({ name: "wrap", vertexColors: true, alphaMap: map, transparent: true, depthWrite: false, roughness: 0.18, bumpMap: map, bumpScale: 3 });
}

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

export const SKIN_ROUND = 1.9;
const AIRFRAME = { s: 1.016, v: 0.95 } as const;

function airframeNormals() {
  const n = 1024;
  const [du, dv] = [AIRFRAME.s / n, AIRFRAME.v / n];
  const height = new Float32Array(n * n);
  const near = (x: number, pitch: number) => Math.abs(x - Math.round(x / pitch) * pitch);
  const [frame, stringer, inch] = [AIRFRAME.s / 2, AIRFRAME.v / 4, 0.0254];
  const rivet = (d: number) => (d < 0.004 ? -0.00009 * Math.exp(-(((d - 0.0022) / 0.0008) ** 2)) : 0);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const [s, v] = [i * du, j * dv];
      const bay = Math.floor(s / frame) + 2 * Math.floor(v / stringer);
      let h = 0.00028 * Math.sin((s / frame) * Math.PI) ** 2 * Math.sin((v / stringer) * Math.PI) ** 2 * (0.5 + ((bay * 37) % 11) / 11) * (bay % 3 ? 1 : -1);
      h += rivet(Math.hypot(near(s, inch), near(v, stringer)));
      h += rivet(Math.hypot(near(s, frame), near(v, inch * (AIRFRAME.v / 0.9652))));
      height[j * n + i] = h;
    }
  const data = new Uint16Array(n * n * 4);
  const half = THREE.DataUtils.toHalfFloat;
  const one = half(1);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const at = (x: number, y: number) => height[((y + n) % n) * n + ((x + n) % n)]!;
      const [x, y] = [-(at(i + 1, j) - at(i - 1, j)) / (2 * du), -(at(i, j + 1) - at(i, j - 1)) / (2 * dv)];
      const l = Math.hypot(x, y, 1);
      data.set([half(x / l / 2 + 0.5), half(y / l / 2 + 0.5), half(1 / l / 2 + 0.5), one], (j * n + i) * 4);
    }
  const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.HalfFloatType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / AIRFRAME.s, 1 / AIRFRAME.v);
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

function applySkinDirt(material: THREE.MeshStandardMaterial) {
  addMaterialHook(material, {
    id: "airport-skin",
    key: "airport-skin",
    uniforms: {},
    onBeforeCompile(shader) {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
{ vec2 sk = vNormalMapUv * vec2(${AIRFRAME.s}, ${(AIRFRAME.v / SKIN_ROUND).toFixed(4)});
  float sheet = wearHash(vec3(floor(sk.x / 2.032), floor(sk.y / 0.5), 7.0)) - 0.5;
  float under = smoothstep(1.7, 2.8, abs(sk.y));
  float streak = wearNoise(vec3(sk.x * 0.5, sk.y * 30.0, 2.0)) * 0.6 + wearNoise(vec3(sk.x * 1.7, sk.y * 80.0, 5.0)) * 0.4;
  float aft = smoothstep(5.0, 20.0, sk.x);
  streak = mix(0.5, streak, 1.0 - smoothstep(0.35, 1.0, fwidth(sk.y) * 30.0));
  diffuseColor.rgb *= 1.0 + sheet * 0.035;
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.80, 0.77, 0.72), under * (0.12 + 0.5 * aft) * smoothstep(0.25, 0.8, streak));
  diffuseColor.rgb *= 1.0 - 0.03 * smoothstep(0.55, 0.9, streak);
  roughnessFactor = clamp(roughnessFactor + sheet * 0.05 + under * streak * 0.25, 0.05, 1.0); }`,
      );
    },
  });
}

function applyMowing(material: THREE.MeshStandardMaterial, width: number) {
  addMaterialHook(material, {
    id: "airport-mown",
    key: "airport-mown",
    uniforms: {},
    onBeforeCompile(shader) {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
{ float across = vWearPos.x + 1.2 * wearNoise(vec3(vWearPos.z * 0.02, 3.0, floor(vWearPos.x / ${(width * 2).toFixed(1)})));
  float lane = abs(fract(across / ${(width * 2).toFixed(1)}) - 0.5) * 2.0;
  float soft = fwidth(across) / ${width.toFixed(1)};
  float up = smoothstep(0.5 - 0.04 - soft, 0.5 + 0.04 + soft, lane) - 0.5;
  float field = wearNoise(vec3(vWearPos.x * 0.011, 1.0, vWearPos.z * 0.007)) - 0.5;
  float dry = smoothstep(0.52, 0.8, wearNoise(vec3(vWearPos.x * 0.045, 5.0, vWearPos.z * 0.03)) * 0.65 + wearNoise(vec3(vWearPos.x * 0.31, 7.0, vWearPos.z * 0.27)) * 0.35);
  diffuseColor.rgb *= 1.0 + up * 0.14 + field * 0.35;
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.55, 1.25, 1.05), dry * 0.7); }`,
      );
    },
  });
}

function applyCarpetTiles(material: THREE.MeshStandardMaterial, strength: number) {
  addMaterialHook(material, {
    id: "airport-tiled",
    key: "airport-tiled",
    uniforms: { uTiled: { value: strength } },
    onBeforeCompile(shader) {
      shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nuniform float uTiled;").replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
{ vec2 q = vWearPos.xz / 0.5; vec2 id = floor(q); vec2 f = fract(q);
  float own = wearHash(vec3(id, 2.0));
  if (mod(id.x + id.y, 2.0) > 0.5) f = f.yx;
  float fine = 1.0 - smoothstep(0.25, 0.8, fwidth(f.x * 34.0));
  float wide = wearNoise(vec3(f.x * 7.0, f.y * 1.1, own * 91.0));
  float yarn = wearNoise(vec3(f.x * 34.0, f.y * 2.4, own * 53.0));
  float streak = smoothstep(0.28, 0.72, mix(wide, wide * 0.55 + yarn * 0.45, fine));
  vec2 rim = min(f, 1.0 - f) * 0.5;
  float seam = (1.0 - smoothstep(0.0, 0.0022, min(rim.x, rim.y))) * (1.0 - smoothstep(0.002, 0.008, fwidth(vWearPos.x) + fwidth(vWearPos.z)));
  diffuseColor.rgb *= (1.0 + uTiled * ((streak - 0.5) * 1.5 + (own - 0.5) * 0.5)) * (1.0 - 0.35 * seam); }`,
      );
    },
  });
}

const WHITE = [1, 1, 1] as const;
const OFF = [0, 0, 0] as const;

function lightLamp(m: THREE.MeshBasicMaterial, radiance: THREE.Color) {
  m.userData.radiance = radiance;
  const peak = Math.max(radiance.r, radiance.g, radiance.b);
  m.color.copy(radiance).multiplyScalar(Math.min(1, LAMP_DRAWN / Math.max(peak, 1e-6)));
}

async function makeMaterial(key: string, mood: readonly [number, number, number], lampsOff: boolean): Promise<THREE.Material> {
  const layer = /^(.+)\^(\d)$/.exec(key);
  if (layer) {
    const m = await makeMaterial(layer[1]!, mood, lampsOff);
    m.polygonOffset = true;
    m.polygonOffsetFactor = 0;
    m.polygonOffsetUnits = -2 * Number(layer[2]);
    return m;
  }
  const lamp = /^(glow|mood|room)([\d.]+)$/.exec(key);
  if (lamp) {
    const power = (lamp[1] === "mood" ? mood : lamp[1] === "room" && lampsOff ? OFF : WHITE).map((v) => v * Number(lamp[2])) as [number, number, number];
    if (!Math.max(...power)) return new THREE.MeshStandardMaterial({ vertexColors: true, name: key, color: "#d9d9d6", roughness: 0.45 });
    const m = new THREE.MeshBasicMaterial({ vertexColors: true, name: key });
    lightLamp(m, new THREE.Color(...power));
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
  if (!s) throw new Error(`korea-border: no material "${key}" (${Object.keys(SURFACES).join(", ")}, glass, glassDark, wrap, mesh, glow<n>, mood<n>, room<n>)`);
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
  if (key === "airframe") m.normalMap = airframeNormals();
  if (normalMap) m.normalScale.setScalar(s.normalScale ?? 1);
  if (s.turned) for (const t of [map, normalMap, roughnessMap]) if (t) t.rotation = Math.PI / 2;
  if (s.hex) applyHexTiling(m);
  if (s.grey !== undefined || s.contrast !== undefined) applyGrey(m, s.grey ?? 0, s.contrast ?? 1);
  m.userData.plainRoughness = s.roughness;
  applyWear(m, s.wear ?? 0, s.smudge ?? 1);
  if (key === "airframe") applySkinDirt(m);
  if (s.mown) applyMowing(m, s.mown);
  if (s.tiled) applyCarpetTiles(m, s.tiled);
  return m;
}
