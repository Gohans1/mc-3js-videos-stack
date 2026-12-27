import { applyHexTiling, loadTexture } from "film-stage/assets";
import { createCanvasTexture } from "film-stage/canvas";
import { addMaterialHook } from "film-stage/material-hooks";
import { applyLeafLighting } from "film-stage/nature";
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
  rust?: number;
  dust?: number;
  blotches?: boolean;
  grey?: number;
  contrast?: number;
  side?: THREE.Side;
}

const srgb = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const PLASTIC = "Plastic013A/Plastic013A_NormalGL.jpg";
const SMUDGE = { rough: "Fingerprints008/Fingerprints008_Roughness.jpg", meanRough: 71 / 255, smudge: 0.3 };

const scan = (id: string) => ({ colour: `${id}/${id}_diff_1k.jpg`, normal: `${id}/${id}_nor_gl_1k.jpg`, rough: `${id}/${id}_arm_1k.jpg`, meanRough: 205 / 255 });

const SURFACES: Record<string, Surface> = {
  paint: { normal: PLASTIC, ...SMUDGE, tile: 0.55, roughness: 0.55, normalScale: 0.35, wear: 0.9, rust: 0.55, dust: 0.6 },
  army: { normal: PLASTIC, ...SMUDGE, tile: 0.55, roughness: 0.68, normalScale: 0.35, wear: 1, rust: 0.12, dust: 0.85 },
  enamel: { normal: PLASTIC, ...SMUDGE, tile: 0.55, roughness: 0.52, normalScale: 0.3, wear: 1, dust: 0.4 },
  gloss: { ...SMUDGE, tile: 0.9, roughness: 0.2, wear: 0.3 },
  plastic: { normal: PLASTIC, ...SMUDGE, tile: 0.3, roughness: 0.5, normalScale: 0.5, wear: 0.35 },
  steel: { normal: "Metal009/Metal009_NormalGL.jpg", rough: "Metal009/Metal009_Roughness.jpg", meanRough: 120 / 255, tile: 0.6, roughness: 0.5, metalness: 0.75, normalScale: 0.7, wear: 0.9, rust: 0.8, dust: 0.4 },
  alu: { rough: "Metal012/Metal012_Roughness.jpg", meanRough: 22 / 255, tile: 0.8, roughness: 0.36, metalness: 1, wear: 0.3, smudge: 0.25 },
  rubber: { normal: PLASTIC, ...SMUDGE, tile: 0.4, roughness: 0.72, normalScale: 0.6, wear: 0.7 },
  mat: { normal: "Rubber004/Rubber004_NormalGL.jpg", rough: "Rubber004/Rubber004_Roughness.jpg", meanRough: 151 / 255, tile: 0.75, roughness: 0.75, wear: 0.8 },
  wood: { colour: "oak_veneer_01/oak_veneer_01_diff_2k.jpg", normal: "oak_veneer_01/oak_veneer_01_nor_gl_2k.jpg", mean: srgb(126 / 255), tile: 1.83, roughness: 0.42, normalScale: 0.5, wear: 0.25, grey: 0.45, contrast: 0.75 },
  timber: { colour: "plywood/plywood_diff_1k.jpg", normal: "plywood/plywood_nor_gl_1k.jpg", mean: 0.137, tile: 0.5, turned: true, roughness: 0.85, normalScale: 1.2, wear: 0.9, grey: 0.75, contrast: 0.85 },
  concrete: { colour: "concrete_floor_worn_001/concrete_floor_worn_001_diff_2k.jpg", normal: "concrete_floor_worn_001/concrete_floor_worn_001_nor_gl_2k.jpg", rough: "concrete_floor_worn_001/concrete_floor_worn_001_arm_2k.jpg", mean: srgb(86 / 255), meanRough: 138 / 255, tile: 3, roughness: 0.55, wear: 1, hex: true, grey: 0.6 },
  slab: { ...scan("cracked_concrete"), mean: 0.1509, tile: 2, roughness: 0.88, wear: 1, hex: true, grey: 0.3, dust: 0.5, normalScale: 1.2 },
  block: { colour: "concrete_wall_008/concrete_wall_008_diff_2k.jpg", normal: "concrete_wall_008/concrete_wall_008_nor_gl_2k.jpg", rough: "concrete_wall_008/concrete_wall_008_arm_2k.jpg", mean: srgb(131 / 255), meanRough: 188 / 255, tile: 2.71, roughness: 0.85, wear: 0.8, grey: 0.7 },
  asphalt: { ...scan("road_damaged"), mean: 0.0452, tile: 2.2, roughness: 0.9, wear: 0.9, hex: true, grey: 0.6, dust: 0.75, normalScale: 1.2 },
  grass: { colour: "Grass004/Grass004_Color.jpg", normal: "Grass004/Grass004_NormalGL.jpg", mean: 0.1, tile: 1.4, roughness: 0.95, wear: 1, hex: true, grey: 0.4, contrast: 0.7 },
  mown: { colour: "Grass004/Grass004_Color.jpg", normal: "Grass004/Grass004_NormalGL.jpg", mean: 0.1, tile: 1.4, roughness: 0.95, wear: 1, hex: true, grey: 0.4, contrast: 0.7, mown: 8.5 },
  turf: { colour: "aerial_grass_rock/aerial_grass_rock_diff_2k.jpg", normal: "aerial_grass_rock/aerial_grass_rock_nor_gl_2k.jpg", rough: "aerial_grass_rock/aerial_grass_rock_arm_2k.jpg", mean: 0.127, meanRough: 206 / 255, tile: 15, roughness: 0.92, wear: 1, hex: true, normalScale: 1.4 },
  gravel: { colour: "gravel_ground_01/gravel_ground_01_diff_2k.jpg", normal: "gravel_ground_01/gravel_ground_01_nor_gl_2k.jpg", rough: "gravel_ground_01/gravel_ground_01_arm_2k.jpg", mean: 0.2475, meanRough: 222 / 255, tile: 3, roughness: 0.92, wear: 0.8, hex: true },
  roof: { colour: "grey_roof_01/grey_roof_01_diff_2k.jpg", normal: "grey_roof_01/grey_roof_01_nor_gl_2k.jpg", rough: "grey_roof_01/grey_roof_01_arm_2k.jpg", mean: 0.107, meanRough: 218 / 255, tile: 5.5, roughness: 0.88, wear: 0.8, normalScale: 1.3 },
  brick: { colour: "red_brick_03/red_brick_03_diff_2k.jpg", normal: "red_brick_03/red_brick_03_nor_gl_2k.jpg", rough: "red_brick_03/red_brick_03_arm_2k.jpg", mean: 0.112, meanRough: 136 / 255, tile: 1, roughness: 0.85, wear: 0.7, grey: 0.55 },
  fabric: { colour: "Fabric026/Fabric026_Color.jpg", normal: "Fabric026/Fabric026_NormalGL.jpg", mean: srgb(74 / 255), tile: 0.16, roughness: 0.9, wear: 0.3, grey: 1, contrast: 0.7 },
  corrugated: { colour: "corrugated_iron_02/corrugated_iron_02_diff_2k.jpg", normal: "corrugated_iron_02/corrugated_iron_02_nor_gl_2k.jpg", mean: srgb(88 / 255), tile: 2.7, roughness: 0.6, wear: 0.9, grey: 0.5, rust: 0.5, dust: 0.5 },
  sheeting: { colour: "corrugated_iron_02/corrugated_iron_02_diff_2k.jpg", normal: "corrugated_iron_02/corrugated_iron_02_nor_gl_2k.jpg", mean: srgb(88 / 255), tile: 2.7, roughness: 0.6, wear: 1, grey: 0.85, contrast: 0.6, rust: 0.08, dust: 0.4 },
  dirt: { ...scan("dirt_aerial_02"), mean: 0.1255, tile: 9, roughness: 0.95, wear: 0.6, hex: true, normalScale: 1.4 },
  field: { colour: "Grass004/Grass004_Color.jpg", normal: "Grass004/Grass004_NormalGL.jpg", mean: 0.1, tile: 2.2, roughness: 0.95, wear: 1, hex: true, grey: 0.35, contrast: 0.9 },
  leaf: { colour: "Grass004/Grass004_Color.jpg", mean: 0.1, tile: 1.2, roughness: 0.72, wear: 0.2, grey: 0.7, contrast: 0.5, side: THREE.DoubleSide },
  reed: { colour: "Grass004/Grass004_Color.jpg", normal: "Grass004/Grass004_NormalGL.jpg", mean: 0.1, tile: 1.1, roughness: 0.92, wear: 1, hex: true, grey: 0.25, contrast: 1.1 },
  sand: { colour: "gravel_ground_01/gravel_ground_01_diff_2k.jpg", normal: "gravel_ground_01/gravel_ground_01_nor_gl_2k.jpg", rough: "gravel_ground_01/gravel_ground_01_arm_2k.jpg", mean: 0.2475, meanRough: 222 / 255, tile: 2.2, roughness: 0.9, wear: 0.8, hex: true, grey: 0.45, contrast: 0.9 },
  rust: { ...scan("rusty_metal_02"), mean: 0.3043, tile: 1, roughness: 0.86, wear: 0.9, grey: 0.3, contrast: 0.8, dust: 0.3 },
  tin: { ...scan("rusty_corrugated_iron"), mean: 0.085, tile: 2, roughness: 0.86, wear: 0.8, grey: 0.45, contrast: 0.7, normalScale: 1.2, dust: 0.3 },
  aged: { ...scan("concrete_wall_003"), mean: 0.5174, tile: 3, roughness: 0.93, wear: 1, grey: 0.35, dust: 0.5, normalScale: 1.4 },
  render: { ...scan("concrete_wall_003"), mean: 0.5174, tile: 4, roughness: 0.93, wear: 1, grey: 0.4, contrast: 0.42, dust: 0.4, normalScale: 1.2 },
  tiles: { ...scan("rectangular_facade_tiles"), mean: 0.0929, tile: 2, roughness: 0.5, wear: 0.9, dust: 0.35 },
  plaster: { ...scan("painted_plaster_wall"), mean: 0.3732, tile: 2, roughness: 0.9, wear: 1, grey: 0.3, dust: 0.5, normalScale: 1.4 },
  whitewash: { ...scan("white_rough_plaster"), mean: 0.482, tile: 1.7, roughness: 0.92, wear: 1, contrast: 1.15, dust: 0.5, normalScale: 1.3 },
  roofTile: { ...scan("grey_roof_tiles_02"), mean: 0.1972, tile: 1.5, roughness: 0.88, wear: 1, normalScale: 1.6, grey: 0.5, dust: 0.35 },
  sandbag: { ...scan("hessian_230"), mean: 0.2089, tile: 0.27, roughness: 0.97, wear: 1, grey: 0.7, dust: 0.7, normalScale: 1.6 },
  camo: { colour: "Fabric026/Fabric026_Color.jpg", normal: "Fabric026/Fabric026_NormalGL.jpg", mean: srgb(74 / 255), tile: 0.22, roughness: 0.92, wear: 0.5, grey: 1, contrast: 0.7 },
  bark: { ...scan("bark_brown_02"), mean: 0.1032, tile: 1, roughness: 0.94, wear: 0.6, normalScale: 1.4 },
  forest: { ...scan("forest_ground_04"), mean: 0.102, tile: 3.15, roughness: 0.95, wear: 1, hex: true, normalScale: 1.4 },
  mud: { ...scan("brown_mud_03"), mean: 0.0684, tile: 1.3, roughness: 0.85, wear: 1, hex: true, normalScale: 1.6 },
  gravelRoad: { ...scan("gravel_road"), mean: 0.1137, tile: 2, roughness: 0.92, wear: 0.9, hex: true, normalScale: 1.4 },
  leaves: { ...scan("dry_decay_leaves"), mean: 0.0939, tile: 2, roughness: 0.95, wear: 1, hex: true, normalScale: 1.3 },
  camoWall: { ...scan("painted_plaster_wall"), mean: 0.3732, tile: 2, roughness: 0.94, wear: 1, grey: 0.5, contrast: 1.2, blotches: true, dust: 0.4, normalScale: 1.6 },
  peeling: { ...scan("red_plaster_weathered"), mean: 0.1678, tile: 2, roughness: 0.92, wear: 1, grey: 0.5, dust: 0.4, normalScale: 1.4 },
  pebbles: { ...scan("ganges_river_pebbles"), mean: 0.1984, tile: 2.16, roughness: 0.85, wear: 0.5, hex: true, normalScale: 1.4 },
};

export const LAMP_DRAWN = 5;

const WEAR_NOISE = `
varying vec4 vWear;
uniform vec2 uGrime;
uniform float uWear;
uniform float uSmudge;
float wearHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float wearNoise(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(wearHash(i), wearHash(i + vec3(1,0,0)), f.x), mix(wearHash(i + vec3(0,1,0)), wearHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(wearHash(i + vec3(0,0,1)), wearHash(i + vec3(1,0,1)), f.x), mix(wearHash(i + vec3(0,1,1)), wearHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float wearAt(vec3 p) { return wearNoise(p * 0.7) * 0.6 + wearNoise(p * 3.1) * 0.4; }`;

function applyWear(material: THREE.MeshStandardMaterial, { wear = 0, smudge = 1, rust = 0, dust = 0, blotches = false }: Surface) {
  addMaterialHook(material, {
    id: "korea-wear",
    key: `korea-wear-${material.userData.plainRoughness}-${blotches}`,
    uniforms: { uWear: { value: wear }, uSmudge: { value: smudge }, uGrime: { value: new THREE.Vector2(rust, dust) } },
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float aFoot;\nvarying vec4 vWear;")
        .replace("#include <begin_vertex>", `#include <begin_vertex>
vWear = vec4(position, aFoot);
#ifdef USE_INSTANCING
  vWear.xyz += vec3(instanceMatrix[3].x, 0.0, instanceMatrix[3].z);
#endif`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\n#define PLAIN_ROUGHNESS ${material.userData.plainRoughness.toFixed(3)}\n${WEAR_NOISE}`)
        .replace("#include <color_fragment>", `#include <color_fragment>
vec3 vWearPos = vWear.xyz;
vec3 wearFace = normalize(cross(dFdx(vWearPos), dFdy(vWearPos)));
float wearSize = length(fwidth(vWearPos));
float wornHere = wearAt(vWearPos) - 0.5;
float broadWear = wearNoise(vWearPos * 0.17) * 0.6 + wearNoise(vWearPos * 0.47 + 9.0) * 0.4 - 0.5;
float upright = 1.0 - abs(wearFace.y);
float runs = smoothstep(0.5, 0.9, wearNoise(vec3(vWearPos.x * 5.0, vWearPos.y * 0.35, vWearPos.z * 5.0)));
float foot = smoothstep(0.55, 0.0, vWear.w + wornHere * 0.5) * step(-0.1, vWear.w);
${blotches ? `{ float a = wearNoise(vWearPos * 1.25 + 3.0) * 0.7 + wearNoise(vWearPos * 2.7) * 0.3, b = wearNoise(vWearPos * 1.05 + 41.0) * 0.7 + wearNoise(vWearPos * 2.3 + 5.0) * 0.3;
  vec3 raw = diffuseColor.rgb / max(vColor.rgb, vec3(0.02));
  diffuseColor.rgb = mix(diffuseColor.rgb, raw * vec3(0.25, 0.195, 0.1), smoothstep(0.52, 0.56, a));
  diffuseColor.rgb = mix(diffuseColor.rgb, raw * vec3(0.088, 0.062, 0.04), smoothstep(0.58, 0.61, b));
  diffuseColor.rgb = mix(diffuseColor.rgb, raw * vec3(0.028, 0.034, 0.022), smoothstep(0.36, 0.33, b) * 0.9); }` : ""}
diffuseColor.rgb *= 1.0 + uWear * (wornHere * 0.36 + broadWear * 0.4);
diffuseColor.rgb *= mix(vec3(1.0), vec3(0.62, 0.55, 0.46), uWear * upright * clamp(foot * 0.85 + runs * 0.32, 0.0, 1.0));
float chipped = 0.0;
if (uGrime.x > 0.0) {
  float grainy = mix(wearNoise(vWearPos * 34.0), 0.5, smoothstep(0.01, 0.05, wearSize));
  float eaten = wearNoise(vWearPos * 15.0) * 0.45 + grainy * 0.3 + wearNoise(vWearPos * 1.3 + 17.0) * 0.45;
  chipped = smoothstep(0.86 - uGrime.x * 0.24, 0.92 - uGrime.x * 0.24, eaten + foot * 0.12);
  vec3 oxide = mix(vec3(0.058, 0.021, 0.009), vec3(0.19, 0.075, 0.026), grainy) * clamp(dot(vColor.rgb, vec3(0.33)) * 2.5 + 0.35, 0.2, 1.0);
  diffuseColor.rgb = mix(diffuseColor.rgb, oxide, chipped * 0.92);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.72, 0.5, 0.34), smoothstep(0.62, 0.8, eaten + runs * 0.14) * upright * uGrime.x * 0.7);
}
float dusty = uGrime.y * clamp(smoothstep(0.55, 0.95, abs(wearFace.y)) * (0.5 + wornHere) + smoothstep(1.3, 0.0, vWear.w + wornHere) * step(-0.1, vWear.w) * 0.55, 0.0, 0.85);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.155, 0.105) * clamp(dot(vColor.rgb, vec3(0.33)) * 2.0 + 0.45, 0.25, 1.0), dusty);`)
        .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
roughnessFactor = clamp(mix(PLAIN_ROUGHNESS, roughnessFactor, uSmudge) * (1.0 - uWear * (wornHere * 0.6 + broadWear * 0.7)) + uWear * upright * foot * 0.2, 0.04, 1.0);
roughnessFactor = mix(roughnessFactor, 0.95, max(chipped, dusty));`)
        .replace("#include <metalnessmap_fragment>", "#include <metalnessmap_fragment>\nmetalnessFactor *= 1.0 - max(chipped, dusty);");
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
  const m = new THREE.MeshStandardMaterial({ name: key, map, vertexColors: true, roughness: p.roughness ?? 0.5, transparent: Boolean(p.alpha), alphaTest: p.alpha ? 0.5 : 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  m.userData.plainRoughness = p.roughness ?? 0.5;
  if (!key.includes("flag")) applyWear(m, { tile: 1, roughness: 0.6, wear: 0.8, rust: 0.35, dust: 0.45 });
  return m;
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
  stain_crack: {
    opacity: 0.85,
    draw(c, s, random) {
      const crack = (x: number, y: number, a: number, long: number, wide: number) => {
        for (let went = 0; went < long; ) {
          const step = s * (0.006 + random() * 0.012);
          a += (random() - 0.5) * 0.9;
          const [nx, ny] = [x + Math.cos(a) * step, y + Math.sin(a) * step];
          c.strokeStyle = `rgba(255,255,255,${0.5 + random() * 0.5})`;
          c.lineWidth = wide * (0.5 + random());
          c.beginPath();
          c.moveTo(x, y);
          c.lineTo(nx, ny);
          c.stroke();
          [x, y] = [nx, ny];
          went += step;
          if (wide > s * 0.0018 && random() < 0.05) crack(x, y, a + (random() < 0.5 ? 1 : -1) * (0.7 + random() * 0.8), s * (0.08 + random() * 0.22), wide * 0.6);
          if (x < s * 0.04 || y < s * 0.04 || x > s * 0.96 || y > s * 0.96) return;
        }
      };
      for (let i = 0; i < 6; i++) crack(s * (0.1 + random() * 0.8), s * (0.1 + random() * 0.8), random() * 6.283, s * (0.4 + random() * 0.6), s * 0.0024);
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

const WHITE = [1, 1, 1] as const;

function lightLamp(m: THREE.MeshBasicMaterial, radiance: THREE.Color) {
  m.userData.radiance = radiance;
  const peak = Math.max(radiance.r, radiance.g, radiance.b);
  m.color.copy(radiance).multiplyScalar(Math.min(1, LAMP_DRAWN / Math.max(peak, 1e-6)));
}

async function makeMaterial(key: string, mood: readonly [number, number, number]): Promise<THREE.Material> {
  const layer = /^(.+)\^(\d)$/.exec(key);
  if (layer) {
    const m = await makeMaterial(layer[1]!, mood);
    m.polygonOffset = true;
    m.polygonOffsetFactor = 0;
    m.polygonOffsetUnits = -2 * Number(layer[2]);
    return m;
  }
  const lamp = /^(glow|mood|room)([\d.]+)$/.exec(key);
  if (lamp) {
    const power = (lamp[1] === "mood" ? mood : WHITE).map((v) => v * Number(lamp[2])) as [number, number, number];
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
      opacity: key === "glass" ? 0.13 : 0.4,
      roughness: 0.07,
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
  if (normalMap) m.normalScale.setScalar(s.normalScale ?? 1);
  if (s.turned) for (const t of [map, normalMap, roughnessMap]) if (t) t.rotation = Math.PI / 2;
  if (s.hex) applyHexTiling(m);
  if (s.grey !== undefined || s.contrast !== undefined) applyGrey(m, s.grey ?? 0, s.contrast ?? 1);
  if (key === "leaf") applyLeafLighting(m, { transmission: 1.3, undersideMix: 0.1 });
  m.userData.plainRoughness = s.roughness;
  applyWear(m, s);
  if (s.mown) applyMowing(m, s.mown);
  return m;
}
