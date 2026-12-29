import { addMaterialHook } from "film-stage/material-hooks";
import { axisSteps, tensorGrid } from "film-stage/nature";
import { fbm, noise2 } from "film-stage/random";
import * as THREE from "three";

import type { Daylight, SkyLight, Stage } from "./area";
import { worldUrl } from "./url";

export type Range = readonly [number, number];
export type Height = (x: number, z: number) => number;

const SOILS = {
  forest: ["forest_ground_04", 3.15, [0.7, 0.86, 0.62]],
  leaves: ["dry_decay_leaves", 2, [0.95, 0.88, 0.8]],
  leafy: ["leafy_grass", 2, [0.52, 0.62, 0.42]],
  withered: ["withered_grass", 2, [0.44, 0.4, 0.3]],
  mud: ["brown_mud_03", 1.3, [0.62, 0.88, 1.06]],
  dirt: ["dirt_aerial_02", 9, [0.68, 0.9, 1.05]],
  rock: ["rock_face_03", 2.7, [0.85, 0.83, 0.8]],
  gravel: ["gravel_road", 2, [0.95, 0.92, 0.88]],
  pebbles: ["ganges_river_pebbles", 2.16, [1.25, 1.16, 1.0]],
} as const satisfies Record<string, readonly [string, number, readonly [number, number, number]]>;
export type Soil = keyof typeof SOILS;
export const SOIL_NAMES = Object.keys(SOILS) as Soil[];

const SIZE = 1024;
async function pixels(file: string) {
  const image = new Image();
  image.src = worldUrl(`textures/${file}`);
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const pen = canvas.getContext("2d", { willReadFrequently: true })!;
  pen.drawImage(image, 0, 0, SIZE, SIZE);
  return pen.getImageData(0, 0, SIZE, SIZE).data;
}

let scans: Promise<{ colour: THREE.DataArrayTexture; relief: THREE.DataArrayTexture }> | undefined;
function loadScans() {
  return (scans ??= (async () => {
    const layer = SIZE * SIZE * 4;
    const colour = new Uint8Array(layer * SOIL_NAMES.length);
    const relief = new Uint8Array(layer * SOIL_NAMES.length);
    await Promise.all(
      SOIL_NAMES.map(async (name, i) => {
        const [folder] = SOILS[name];
        const [d, n, arm] = await Promise.all(["diff", "nor_gl", "arm"].map((map) => pixels(`${folder}/${folder}_${map}_1k.jpg`)));
        colour.set(d!, i * layer);
        for (let p = 0; p < layer; p += 4) {
          relief[i * layer + p] = n![p]!;
          relief[i * layer + p + 1] = n![p + 1]!;
          relief[i * layer + p + 2] = arm![p + 1]!;
          relief[i * layer + p + 3] = arm![p]!;
        }
      }),
    );
    const array = (data: Uint8Array, srgb: boolean) => {
      const t = new THREE.DataArrayTexture(data as Uint8Array<ArrayBuffer>, SIZE, SIZE, SOIL_NAMES.length);
      Object.assign(t, { format: THREE.RGBAFormat, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, anisotropy: 8 });
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      t.needsUpdate = true;
      return t;
    };
    return { colour: array(colour, true), relief: array(relief, false) };
  })());
}

export function ridges(x: number, z: number, wave: number, seed: number, octaves = 6) {
  const wx = x + (noise2(x / wave, z / wave, seed + 71) - 0.5) * wave * 0.7;
  const wz = z + (noise2(x / wave + 5, z / wave + 9, seed + 72) - 0.5) * wave * 0.7;
  let [sum, amp, freq, hold] = [0, 0.5, 1 / wave, 1];
  for (let i = 0; i < octaves; i++) {
    const n = 1.13 - Math.hypot(noise2(wx * freq + i * 17.3, wz * freq - i * 9.1, seed + i * 131) * 2 - 1, i ? 0.13 : 0.22);
    const v = n * n * hold;
    sum += v * amp;
    hold = Math.min(1, v * 1.7);
    freq *= 2.07;
    amp *= 0.5;
  }
  return sum;
}

export const clods = (x: number, z: number, seed: number) =>
  (fbm(x * 0.13, z * 0.13, 3, seed) - 0.5) * 1.5 + (fbm(x * 0.55, z * 0.55, 3, seed + 3) - 0.5) * 0.42 + (noise2(x * 2.1, z * 2.1, seed + 5) - 0.5) * 0.07;

export function shellHoles(x: number, z: number, seed: number, cell = 17, chance = 0.45) {
  let h = 0;
  const [cx, cz] = [Math.floor(x / cell), Math.floor(z / cell)];
  for (let i = cx - 1; i <= cx + 1; i++)
    for (let j = cz - 1; j <= cz + 1; j++) {
      const own = (k: number) => noise2(i * 7.13 + k * 31, j * 5.77 - k * 13, seed);
      if (own(1) > chance) continue;
      const r = 1.3 + own(2) * 2.4;
      const d = Math.hypot(x - (i + 0.2 + own(3) * 0.6) * cell, z - (j + 0.2 + own(4) * 0.6) * cell) / r;
      if (d < 1.8) h += d < 1 ? -r * 0.32 * (1 - d * d) + r * 0.09 * d ** 4 : r * 0.09 * (1 - THREE.MathUtils.smoothstep(d, 1, 1.8));
    }
  return h;
}

export interface LandShade {
  sunAt: (x: number, z: number) => number;
}

export interface LandOptions {
  heightAt: Height;
  soilAt: (x: number, z: number, y: number, slope: number) => Partial<Record<Soil, number>>;
  canopyAt?: (x: number, z: number, y: number, slope: number) => number;
  cropAt?: (x: number, z: number) => readonly [amount: number, rows: number, tone: number];
  wetAt?: (x: number, z: number, y: number) => number;
  extent: readonly [x0: number, x1: number, z0: number, z1: number];
  focus: { x: readonly Range[]; z: readonly Range[] };
  fine?: number;
  growth?: number;
  live: { centre: readonly [number, number, number]; radius: number };
  outside: SkyLight | undefined;
  canopy?: readonly [dark: string, light: string];
  clouds?: number;
}

const HOOK = "korea-land";

export async function land(stage: Stage, o: LandOptions): Promise<LandShade> {
  const [x0, x1, z0, z1] = o.extent;
  const [fine, growth] = [o.fine ?? 0.45, o.growth ?? 0.028];
  const xs = axisSteps(x0, x1, o.focus.x, fine, growth);
  const zs = axisSteps(z0, z1, o.focus.z, fine, growth);
  const geometry = tensorGrid(xs, zs, o.heightAt);
  geometry.computeVertexNormals();
  const [p, n] = [geometry.getAttribute("position"), geometry.getAttribute("normal")];
  const sun = o.outside?.sun?.to;
  const shade = shadeField(xs, zs, p, sun, o.clouds ?? 0.5);
  const mixA = new Float32Array(p.count * 4);
  const mixB = new Float32Array(p.count * 4);
  const mixC = new Float32Array(p.count * 4);
  const crops = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    const slope = 1 - n.getY(i);
    const soils = { ...o.soilAt(x, z, y, slope) };
    const bare = THREE.MathUtils.smoothstep(slope, 0.24, 0.42) * (1 - Math.min(1, 1.8 * (soils.gravel ?? 0)));
    let total = 0;
    for (const name of SOIL_NAMES) total += soils[name] = (soils[name] ?? 0) * (1 - bare) + (name === "rock" ? bare : 0);
    const share = (k: number) => (soils[SOIL_NAMES[k]!] ?? 0) / Math.max(total, 1e-4);
    for (let k = 0; k < 4; k++) {
      mixA[i * 4 + k] = share(k);
      mixB[i * 4 + k] = share(k + 4);
    }
    if (o.cropAt) crops.set(o.cropAt(x, z), i * 3);
    mixC.set([share(8), o.canopyAt?.(x, z, y, slope) ?? 0, shade.values[i]!, o.wetAt?.(x, z, y) ?? 0], i * 4);
  }
  for (const [name, a] of [["aMixA", mixA], ["aMixB", mixB], ["aMixC", mixC]] as const) geometry.setAttribute(name, new THREE.BufferAttribute(a, 4));
  geometry.setAttribute("aCrop", new THREE.BufferAttribute(crops, 3));
  const { colour, relief } = await loadScans();
  const material = new THREE.MeshStandardMaterial({ name: "land", roughness: 1, metalness: 0 });
  const [dark, light] = (o.canopy ?? ["#1c2a14", "#4d5c2a"]).map((c) => new THREE.Color(c));
  addMaterialHook(material, {
    id: HOOK,
    key: HOOK,
    uniforms: {
      uColour: { value: colour },
      uRelief: { value: relief },
      uLive: { value: new THREE.Vector4(...o.live.centre, o.live.radius) },
      uLeafDark: { value: dark },
      uLeafLight: { value: light },
    },
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nattribute vec4 aMixA, aMixB, aMixC;\nattribute vec3 aCrop;\nvarying vec3 vCrop;\nvarying vec4 vMixA, vMixB, vMixC;\nvarying vec3 vLand, vLandN;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvMixA = aMixA; vMixB = aMixB; vMixC = aMixC; vCrop = aCrop;\nvLand = (modelMatrix * vec4(position, 1.0)).xyz;\nvLandN = normalize(mat3(modelMatrix) * objectNormal);");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\n${LAND_PARS}`)
        .replace("#include <map_fragment>", LAND_COLOUR)
        .replace("#include <roughnessmap_fragment>", "float roughnessFactor = landRough;")
        .replace("#include <normal_fragment_maps>", "normal = normalize((viewMatrix * vec4(landNormal, 0.0)).xyz);")
        .replace("#include <aomap_fragment>", LAND_LIGHT);
    },
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "Land";
  mesh.receiveShadow = true;
  stage.add(mesh);
  return shade;
}

function shadeField(xs: readonly number[], zs: readonly number[], p: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, sun: readonly [number, number, number] | undefined, clouds: number) {
  const nx = xs.length;
  const find = (list: readonly number[], v: number) => {
    let [a, b] = [0, list.length - 1];
    while (b - a > 1) {
      const m = (a + b) >> 1;
      if (list[m]! <= v) a = m;
      else b = m;
    }
    return a;
  };
  const sample = (get: (i: number) => number, x: number, z: number) => {
    const [i, j] = [find(xs, x), find(zs, z)];
    const u = THREE.MathUtils.clamp((x - xs[i]!) / (xs[i + 1]! - xs[i]!), 0, 1);
    const v = THREE.MathUtils.clamp((z - zs[j]!) / (zs[j + 1]! - zs[j]!), 0, 1);
    const a = j * nx + i;
    return (get(a) * (1 - u) + get(a + 1) * u) * (1 - v) + (get(a + nx) * (1 - u) + get(a + nx + 1) * u) * v;
  };
  const values = new Float32Array(p.count).fill(1);
  if (sun) {
    const flat = Math.hypot(sun[0], sun[2]);
    const [dx, dz, rise] = [sun[0] / flat, sun[2] / flat, sun[1] / flat];
    for (let i = 0; i < p.count; i++) {
      const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
      let open = 1;
      for (let d = 9; d < 1500 && open > 0; d *= 1.32) {
        const [qx, qz] = [x + dx * d, z + dz * d];
        if (qx < xs[0]! || qx > xs[nx - 1]! || qz < zs[0]! || qz > zs[zs.length - 1]!) break;
        const over = sample((k) => p.getY(k), qx, qz) - (y + rise * d);
        open = Math.min(open, 1 - THREE.MathUtils.smoothstep(over, -d * 0.02, d * 0.035));
      }
      const cloud = THREE.MathUtils.smoothstep(fbm(x / 420 + 3, z / 420 - 7, 3, 91), 0.42, 0.6);
      values[i] = open * (1 - clouds * cloud);
    }
  }
  return { values, sunAt: (x: number, z: number) => sample((k) => values[k]!, x, z) };
}

export const lightOf = (outside: Partial<Record<Daylight, SkyLight>>, hour: Daylight | undefined) => outside[hour ?? "day"] ?? outside.day;

const LAND_PARS = `
varying vec4 vMixA, vMixB, vMixC;
varying vec3 vLand, vLandN, vCrop;
uniform mediump sampler2DArray uColour, uRelief;
uniform vec4 uLive;
uniform vec3 uLeafDark, uLeafLight;
vec3 landNormal;
float landRough, landShut, landFar;
float landHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float landNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(landHash(i), landHash(i + vec2(1, 0)), f.x), mix(landHash(i + vec2(0, 1)), landHash(i + vec2(1, 1)), f.x), f.y);
}
float landFbm(vec2 p) { return landNoise(p) * 0.5 + landNoise(p * 2.13 + 7.1) * 0.27 + landNoise(p * 4.41 + 3.7) * 0.15 + landNoise(p * 9.2) * 0.08; }

vec4 landCrowns(vec2 p) {
  vec2 cell = floor(p); vec2 f = fract(p);
  vec4 best = vec4(0.0);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(i, j);
    float own = landHash(cell + g);
    vec2 d = g + 0.2 + 0.6 * vec2(own, landHash(cell + g + 41.7)) - f;
    float r = 0.55 + 0.35 * fract(own * 7.3);
    float h = (1.0 - dot(d, d) / (r * r)) * (0.6 + 0.4 * fract(own * 3.1));
    if (h > best.z) best = vec4(d / r, h, own);
  }
  return best;
}`;

const layerRows = SOIL_NAMES.map((name, i) => {
  const [, tile, tint] = SOILS[name];
  const share = i < 4 ? `vMixA[${i}]` : i < 8 ? `vMixB[${i - 4}]` : "vMixC.x";
  return `  LAND_LAYER(${i}, ${share}, ${(1 / tile).toFixed(4)}, vec3(${tint.map((v) => v.toFixed(3)).join(", ")}))`;
}).join("\n");

const LAND_COLOUR = `
#define LAND_LAYER(K, SHARE, SCALE, TINT) if (SHARE > 0.012) { \\
    vec2 a = xz * SCALE, b = mat2(0.783, 0.622, -0.622, 0.783) * xz * SCALE * 0.71 + 0.37; \\
    float s = SCALE; \\
    vec3 c1 = textureGrad(uColour, vec3(a, K), gx * s, gy * s).rgb; \\
    vec3 c2 = textureGrad(uColour, vec3(b, K), gx * s * 0.71, gy * s * 0.71).rgb; \\
    float w = smoothstep(0.35, 0.65, pick + (dot(c2, vec3(0.33)) - dot(c1, vec3(0.33))) * 0.8); \\
    vec3 c = mix(c1, c2, w) * TINT; \\
    vec4 r1 = textureGrad(uRelief, vec3(a, K), gx * s, gy * s), r2 = textureGrad(uRelief, vec3(b, K), gx * s * 0.71, gy * s * 0.71); \\
    vec2 n2 = transpose(mat2(0.783, 0.622, -0.622, 0.783)) * (r2.xy * 2.0 - 1.0); \\
    float high = pow(SHARE, 1.4) * (0.25 + 2.2 * dot(c, vec3(0.33)) + 0.6 * landNoise(xz * 1.9 + float(K) * 13.0)); \\
    high = high * high * high; \\
    sum += high; soil += c * high; bump += mix(r1.xy * 2.0 - 1.0, n2, w) * high; rough += mix(r1.z, r2.z, w) * high; shut += mix(r1.w, r2.w, w) * high; }
{
  vec2 xz = vLand.xz;
  vec2 gx = dFdx(xz), gy = dFdy(xz);
  float away = length(vLand - cameraPosition);
  float pick = landFbm(xz * 0.31 + 3.0);
  vec3 soil = vec3(0.0); vec2 bump = vec2(0.0); float sum = 1e-6, rough = 0.0, shut = 0.0;
${layerRows}
  soil /= sum; bump /= sum; rough /= sum; shut /= sum;
  float broad = landFbm(xz * 0.021), mid = landFbm(xz * 0.11 + 31.0);
  soil *= mix(0.62, 1.38, smoothstep(0.2, 0.8, broad)) * mix(0.78, 1.2, mid);
  soil = mix(soil, soil * vec3(1.05, 1.0, 0.88), smoothstep(0.45, 0.8, landFbm(xz * 0.047 + 90.0)));
  float sward = clamp(vMixA.z + vMixA.w, 0.0, 1.0) * smoothstep(18.0, 60.0, away);
  if (sward > 0.02) {
    float blade = 1.0 - smoothstep(0.25, 0.9, length(gx) + length(gy));
    float tufts = landNoise(xz * 0.55 + 5.0) * 0.5 + landNoise(xz * 1.5 + 71.0) * 0.32 + mix(0.5, landNoise(xz * 4.6), blade) * 0.18;
    float straw = smoothstep(0.38, 0.62, landFbm(xz * 0.035 + 40.0) + 0.25 * (vMixA.w - vMixA.z));
    vec3 grass = mix(vec3(0.075, 0.105, 0.034), vec3(0.215, 0.178, 0.082), straw) * mix(0.42, 1.55, smoothstep(0.22, 0.78, tufts));
    soil = mix(soil, grass, sward * 0.8);
    bump += sward * (vec2(landNoise(xz * 1.5 + 13.0), landNoise(xz * 1.5 + 97.0)) - 0.5) * 0.9;
  }
  float wet = clamp(vMixC.w + (mid - 0.5) * vMixC.w, 0.0, 1.0);
  soil *= mix(1.0, 0.6, wet);
  rough = mix(rough, 0.32, wet * 0.8);
  float grown = smoothstep(0.35, 0.6, vCrop.x);
  if (grown > 0.0) {
    float across = dot(xz, vec2(cos(vCrop.y), sin(vCrop.y))) / 0.8;
    float seenRow = fwidth(across);
    float row = mix(0.5 + 0.5 * sin(across * 6.2832), 0.5, smoothstep(0.25, 0.8, seenRow));
    float stand = smoothstep(0.15, 0.6, row + 0.5 * (landNoise(xz * 2.6) - 0.5)) * (0.75 + 0.5 * landFbm(xz * 0.13 + 50.0));
    vec3 leafRow = mix(uLeafDark * 1.5, mix(uLeafLight * vec3(1.25, 1.2, 0.8), vec3(0.3, 0.24, 0.1), vCrop.z), landNoise(xz * 1.1) * 0.6 + 0.3);
    soil = mix(soil, mix(soil * 0.85, leafRow, clamp(stand, 0.0, 1.0)), grown);
    rough = mix(rough, 0.95, grown);
  }
  vec3 up = normalize(vLandN);
  vec3 bent = normalize(vec3(up.x + bump.x * 1.15, up.y, up.z - bump.y * 1.15));
  float cover = clamp(vMixC.y, 0.0, 1.0);
  float leafy = smoothstep(0.25, 0.55, cover + (landFbm(xz * 0.06) - 0.5) * 0.7) * smoothstep(80.0, 190.0, away);
  if (leafy > 0.0) {
    vec4 big = landCrowns(xz * 0.15), small = landCrowns(xz * 0.31 + 19.0);
    float fine = 1.0 - smoothstep(500.0, 1700.0, away);
    vec3 dome = normalize(up + vec3(-big.x, 0.0, -big.y) * 0.75 * big.z + vec3(-small.x, 0.0, -small.y) * 0.4 * fine);
    float lit = mix(0.55, clamp(big.z * 0.75 + small.z * 0.4 * fine, 0.0, 1.0), mix(0.55, 1.0, fine));
    vec3 leaf = mix(uLeafDark, uLeafLight, lit * (0.55 + 0.75 * broad));
    leaf *= mix(vec3(0.78, 0.9, 0.85), vec3(1.3, 1.08, 0.72), big.w * 0.6 + 0.4 * mid);
    float near = 1.0 - smoothstep(260.0, 620.0, away);
    vec2 tuft = vec2(landNoise(xz * 1.7), landNoise(xz * 1.7 + 57.0)) - 0.5, sprig = vec2(landNoise(xz * 4.3 + 11.0), landNoise(xz * 4.3 + 83.0)) - 0.5;
    leaf *= 1.0 + near * (0.9 * tuft.x + 0.9 * sprig.x);
    dome = normalize(dome + near * vec3(tuft.x + sprig.x, 0.0, tuft.y + sprig.y) * 1.1);
    soil = mix(soil, leaf, leafy);
    bent = normalize(mix(bent, dome, leafy));
    rough = mix(rough, 0.95, leafy);
    shut = mix(shut, 0.35 + 0.65 * lit, leafy);
  }
  diffuseColor.rgb = soil;
  landNormal = bent;
  landRough = clamp(rough, mix(0.62, 0.25, wet), 1.0);
  landShut = shut * mix(1.0, 0.5, cover * (1.0 - leafy) * smoothstep(2.0, 20.0, away + 12.0));
  landFar = smoothstep(uLive.w * 0.82, uLive.w * 0.98, length(vLand.xz - uLive.xz));
}`;

const LAND_LIGHT = `
reflectedLight.indirectDiffuse *= landShut;
reflectedLight.indirectSpecular *= landShut * 0.35;
{ float open = mix(1.0, vMixC.z, landFar);
  reflectedLight.directDiffuse *= open;
  reflectedLight.directSpecular *= open * 0.5; }`;
