import { loadSurface } from "film-stage/assets";
import { addMaterialHook } from "film-stage/material-hooks";
import { roofShade, type Tube } from "./roof";
import * as THREE from "three";

import { asset } from "./assets";
import { AGOURA, BRIDGE, CULVERT, EDGE, FENCE_GAPS, FIELD_Z, INNER, LANE, LANES, RAIL_X, ROAD_Z, SHOULDER, TUNNEL_Z, WIDE, WING, CULVERT_MOUTH, CULVERT_WINGS, HEADWALL_TOP, WALL_LENGTHS, WING_END, EAST_FUNNEL, agouraX, DECK_SOIL, fenceX, groundY, lerp, smooth } from "./layout";

export const MONEY = { x: 96, z: BRIDGE.z + 31, yaw: 0.35 };
export const SIGN = { x: 24.1, z: FIELD_Z + 0.9, yaw: 0.35 };
const FENCE_H = 3.0;

function worldPatch(material: THREE.MeshStandardMaterial, key: string, body: string, head = "", vertex = { head: "", body: "" }) {
  addMaterialHook(material, {
    id: `world-${key}`,
    key: `world-${key}`,
    priority: 10,
    onBeforeCompile(shader) {
      const after = ["/*fs-after:roughnessmap_fragment*/", "#include <roughnessmap_fragment>"].find((m) => shader.fragmentShader.includes(m));
      if (!after) throw new Error(`worldPatch ${key}: no roughnessmap_fragment to follow`);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>\nvarying vec3 vW;\n${vertex.head}`)
        .replace("#include <worldpos_vertex>", `#include <worldpos_vertex>\nvW = (modelMatrix * vec4(transformed, 1.0)).xyz;\n${vertex.body}`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\nvarying vec3 vW;\n${NOISE}\n${head}`)
        .replace(after, `${after}\n${body}`);
    },
  });
  return material;
}

const NOISE =  `
float wHash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float wValue(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wHash(i), wHash(i + vec2(1, 0)), f.x), mix(wHash(i + vec2(0, 1)), wHash(i + vec2(1, 1)), f.x), f.y); }
float wFbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * wValue(p); p = mat2(1.6, -1.2, 1.2, 1.6) * p + 7.7; a *= 0.5; } return s; }
`;

const FREEWAY_GLSL =  `
{
  float ax = abs(vW.x);
  float z = vW.z;
  float tone = wFbm(vW.xz * vec2(0.05, 0.012));
  diffuseColor.rgb *= 0.86 + 0.28 * tone;
  float patchy = step(0.67, wFbm(floor(vW.xz / vec2(3.6, 14.0)) * 0.37 + 3.0)) * step(${INNER.toFixed(2)}, ax) * step(ax, ${EDGE.toFixed(2)});
  diffuseColor.rgb *= 1.0 - 0.22 * patchy;
  float laneU = (ax - ${INNER.toFixed(2)}) / ${LANE.toFixed(2)};
  float inLane = fract(laneU) - 0.5;
  float wheel = smoothstep(0.17, 0.1, abs(abs(inLane) * ${LANE.toFixed(2)} - 0.88)) * step(${INNER.toFixed(2)}, ax) * step(ax, ${EDGE.toFixed(2)});
  float oil = smoothstep(0.32, 0.05, abs(inLane) * ${LANE.toFixed(2)}) * (0.6 + 0.4 * wValue(vec2(z * 0.4, ax)));
  diffuseColor.rgb *= 1.0 - 0.13 * wheel - 0.12 * oil;
  roughnessFactor = clamp(roughnessFactor - 0.12 * wheel, 0.2, 1.0);
  float shoulder = smoothstep(${(EDGE + 0.2).toFixed(2)}, ${(EDGE + 0.5).toFixed(2)}, ax);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.06, 1.04, 1.0), shoulder);
  float worn = 0.55 + 0.45 * smoothstep(0.25, 0.7, wFbm(vW.xz * vec2(1.7, 0.35)));
  float dashes = 0.0;
  for (int k = 1; k < ${LANES}; k++) {
    float bx = ${INNER.toFixed(2)} + ${LANE.toFixed(2)} * float(k);
    float line = smoothstep(0.075, 0.06, abs(ax - bx));
    float dash = step(mod(z + 1.3 * float(k), 12.2), 3.05);
    dashes = max(dashes, line * dash);
  }
  float edgeLine = smoothstep(0.08, 0.065, abs(ax - ${(EDGE + 0.12).toFixed(2)}));
  float yellow = smoothstep(0.07, 0.055, abs(ax - ${(INNER - 0.18).toFixed(2)}));
  float white = max(dashes, edgeLine) * worn;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.78, 0.74), white);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.6, 0.12), yellow * worn);
  roughnessFactor = mix(roughnessFactor, 0.55, max(white, yellow));
}`;

const AGOURA_GLSL =  `
{
  float a = vAcross;
  float tone = wFbm(vW.xz * vec2(0.06, 0.02));
  diffuseColor.rgb *= 0.84 + 0.3 * tone;
  float worn = 0.5 + 0.5 * smoothstep(0.2, 0.7, wFbm(vW.xz * 1.3));
  float centre = max(smoothstep(0.07, 0.055, abs(a - 0.12)), smoothstep(0.07, 0.055, abs(a + 0.12)));
  float edge = smoothstep(0.08, 0.065, abs(abs(a) - 3.75));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.6, 0.12), centre * worn);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.78, 0.74), edge * worn);
  diffuseColor.rgb *= 1.0 - 0.25 * smoothstep(4.0, 4.6, abs(a));
}`;

const CONCRETE_GLSL = (joint: number, along: "vW.x" | "vW.z" | "vW.x + vW.z", cast = false) =>  `
{
  diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722))), diffuseColor.rgb, 0.3);
  float along = ${along};
  float j = abs(mod(along + ${(joint / 2).toFixed(2)}, ${joint.toFixed(2)}) - ${(joint / 2).toFixed(2)});
  diffuseColor.rgb *= 1.0 - 0.5 * smoothstep(0.035, 0.0, j);
  float streak = wValue(vec2(along * 3.1, vW.y * 0.25)) * wFbm(vec2(along * 0.7, vW.y * 0.6));
  diffuseColor.rgb *= ${cast ? "0.8 + 0.32" : "0.9 + 0.18"} * streak;
  diffuseColor.rgb *= 0.92 + 0.12 * wFbm(vW.xz * 0.3 + vW.y * 0.5);${
    cast
      ? `
  float lift = floor(vW.y / 1.5);
  diffuseColor.rgb *= 0.88 + 0.2 * wHash(vec2(floor(along / ${joint.toFixed(2)}), lift));
  diffuseColor.rgb *= 1.0 - 0.3 * smoothstep(0.04, 0.0, abs(vW.y - lift * 1.5 - 0.75) - 0.71);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.78, 0.72, 0.64), 0.6 * smoothstep(0.5, 0.8, wFbm(vec2(along * 0.25, vW.y * 0.4))));`
      : ""
  }
}`;

const PANEL_GLSL =  `
{
  diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722))), diffuseColor.rgb, 0.55);
  float along = vW.x + vW.z;
  diffuseColor.rgb *= 1.0 - 0.3 * smoothstep(0.45, 0.8, wFbm(vec2(along * 1.7, vW.y * 0.12)));
  diffuseColor.rgb *= 0.86 + 0.22 * wFbm(vec2(along * 0.12, vW.y * 0.3));
}`;

const CULVERT_GLSL =  `
{
  diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722))), diffuseColor.rgb, 0.7);
  float across = vL.x + vL.z;
  // Each pour sets a little differently: a tone per 2 m form panel and a dark seam at every 1.2 m lift.
  diffuseColor.rgb *= 0.86 + 0.22 * wHash(vec2(floor(across / 2.0), floor(vL.y / 1.2)));
  diffuseColor.rgb *= 1.0 - 0.35 * smoothstep(0.03, 0.0, abs(fract(vL.y / 1.2) - 0.5) - 0.47);
  float drip = smoothstep(0.3, 0.7, wFbm(vec2(across * 2.6, vL.y * 0.15))) * (0.55 + 0.45 * wValue(vec2(across * 9.0, 0.5)));
  diffuseColor.rgb *= 1.0 - 0.6 * drip * exp(-max(0.0, -0.05 - vL.y) * 0.35);
  float high = vL.y - ${CULVERT.floor.toFixed(2)};
  float flood = 1.0 - smoothstep(0.75, 1.0 + 0.3 * wFbm(vec2(across * 0.6, 3.0)), high);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.58, 0.5, 0.4), 0.85 * flood);
  roughnessFactor = mix(roughnessFactor, 1.0, flood * 0.4);
  float sand = smoothstep(0.4, 0.05, high) * smoothstep(0.2, 0.5, wFbm(vL.xz * 0.8));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.44, 0.33, 0.21), sand);
  roughnessFactor = mix(roughnessFactor, 1.0, sand);
  diffuseColor.rgb *= 0.78 + 0.26 * wFbm(vL.xz * 0.35 + vL.y * 0.5);
}`;

const WIDE_WALL_GLSL =  `
{
  diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722))), diffuseColor.rgb, 0.4);
  float along = vL.x;
  float drip = smoothstep(0.4, 0.8, wFbm(vec2(along * 1.9, vL.y * 0.16))) * smoothstep(0.0, 1.5, vL.y);
  diffuseColor.rgb *= 1.0 - 0.32 * drip;
  float damp = 1.0 - smoothstep(0.25, 0.8 + 0.35 * wFbm(vec2(along * 0.45, 5.0)), vL.y);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.66, 0.58, 0.48), 0.75 * damp);
  roughnessFactor = mix(roughnessFactor, 1.0, damp * 0.5);
  diffuseColor.rgb *= 0.86 + 0.2 * wFbm(vec2(along * 0.13, vL.y * 0.4 + 2.0));
}`;

const surface = (folder: string, options: Parameters<typeof loadSurface>[1]) => loadSurface(asset(`textures/${folder}`), options);

export const SURFACES = {
  asphalt: () => surface("asphalt_02", { breakTiling: true }),
  concrete: () => surface("concrete_wall_008", { breakTiling: true }),
  culvertFaces: () => surface("concrete_wall_007", { normalScale: 1.6 }),
  wideWalls: () => surface("concrete_wall_007", { color: "#a9a59e" }),
  bridgeConcrete: () => surface("concrete_wall_008", { breakTiling: true }),
  darkConcrete: () => surface("concrete_wall_008", { breakTiling: true, color: "#8e8a84" }),
  barrelConcrete: () => surface("concrete_wall_008", { breakTiling: true, color: "#77736d" }),
  deckSoil: () => surface("brown_mud_dry", { breakTiling: true, roughnessFloor: 0.94 }),
  panels: () => surface("concrete_panels", { normalScale: 1.4 }),
};

const localSpace = { head: "varying vec3 vL;", body: "vL = transformed;" };

export const dress = {
  asphalt(m: THREE.MeshStandardMaterial) {
    worldPatch(m, "freeway", FREEWAY_GLSL);
    m.color.set("#e4e3e0");
    return m;
  },
  agoura(m: THREE.MeshStandardMaterial) {
    worldPatch(m, "agoura", AGOURA_GLSL, "varying float vAcross;", { head: "attribute float aAcross;\nvarying float vAcross;", body: "vAcross = aAcross;" });
    m.color.set("#bdb9b2");
    return m;
  },
  jersey: (m: THREE.MeshStandardMaterial) => worldPatch(m, "jersey", CONCRETE_GLSL(6.1, "vW.z")),
  crossing: (m: THREE.MeshStandardMaterial) => worldPatch(m, "crossing", CONCRETE_GLSL(4.8, "vW.x + vW.z", true)),
  panels: (m: THREE.MeshStandardMaterial) => worldPatch(m, "panels", PANEL_GLSL),
  girders: (m: THREE.MeshStandardMaterial) => worldPatch(m, "girders", CONCRETE_GLSL(4.8, "vW.x")),
  barrel(m: THREE.MeshStandardMaterial, tube: Tube) {
    m.envMapIntensity = 0.12;
    worldPatch(m, "barrel", CONCRETE_GLSL(2.4, "vW.x"));
    return roofShade(m, "barrel", tube);
  },
  culvertFaces: (m: THREE.MeshStandardMaterial) => worldPatch(m, "culvert", CULVERT_GLSL, "varying vec3 vL;", localSpace),
  underpassWalls(m: THREE.MeshStandardMaterial, tube: Tube) {
    worldPatch(m, "underpass-walls", WIDE_WALL_GLSL, "varying vec3 vL;", localSpace);
    return roofShade(m, "underpass-walls", tube);
  },
};

export function galvanizedSteel() {
  const steel = new THREE.MeshStandardMaterial({ name: "Galvanized steel", color: "#a7adb0", metalness: 0.85, roughness: 0.42 });
  return worldPatch(steel, "galvanized", "diffuseColor.rgb *= 0.82 + 0.3 * wFbm(vW.xz * vec2(2.0, 0.15) + vW.y);\nroughnessFactor = clamp(roughnessFactor + 0.25 * (wFbm(vW.xz * 0.6) - 0.5), 0.2, 0.8);");
}

export function fenceMaterials() {
  const wire = new THREE.MeshStandardMaterial({ name: "Fence wire", map: fenceTexture(), color: "#3b4042", metalness: 0.35, roughness: 0.5, transparent: true, alphaTest: 0.02, side: THREE.DoubleSide, depthWrite: false });
  wire.alphaMap = wire.map;
  const steel = new THREE.MeshStandardMaterial({ name: "Fence steel", color: "#2c3032", metalness: 0.55, roughness: 0.45 });
  return { wire, steel };
}

export const signPostSteel = () => new THREE.MeshStandardMaterial({ name: "Sign post", color: "#9da3a6", metalness: 0.8, roughness: 0.5 });

export function deerSignMaterial() {
  const map = signTexture((g, w) => deerSign(g, w), 512, 512);
  return new THREE.MeshStandardMaterial({ name: "Deer sign", map, roughness: 0.38, metalness: 0, alphaTest: 0.5, transparent: false });
}

export interface CrossingSignText {
  title?: string;
  amount?: string;
}

export function moneySignMaterial(text: CrossingSignText = {}) {
  const map = signTexture(moneySign(text), 1536, 760);
  return new THREE.MeshStandardMaterial({ name: "Crossing sign", map, roughness: 0.42 });
}

export async function loadMeadow() {
  const meadow = await new THREE.TextureLoader().loadAsync(asset("textures/withered_grass/withered_grass_diff_2k.jpg"));
  meadow.colorSpace = THREE.SRGBColorSpace;
  meadow.wrapS = meadow.wrapT = THREE.RepeatWrapping;
  meadow.anisotropy = 8;
  return meadow;
}

export function freewayDeck(material: THREE.Material, [z0, z1]: [number, number] = ROAD_Z) {
  const deck = new THREE.PlaneGeometry(2 * SHOULDER + 1.2, z1 - z0, 8, 460).rotateX(-Math.PI / 2).translate(0, 0, (z0 + z1) / 2);
  const p = deck.getAttribute("position") as THREE.BufferAttribute;
  const uv = deck.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i), p.getZ(i));
  return mesh(deck, material, "Freeway asphalt", false);
}

export const medianBarrier = (material: THREE.Material, [z0, z1]: [number, number] = ROAD_Z) => mesh(sweepZ(JERSEY, z0, z1), material, "Median barrier");

export function guardRails(steel: THREE.Material, [z0, z1]: [number, number] = ROAD_Z, sides: readonly (1 | -1)[] = [1, -1]) {
  const rails: THREE.BufferGeometry[] = [];
  for (const side of sides) {
    const beam = sweepZ(W_BEAM.map(([a, b]) => [-side * a, b + 0.42] as [number, number]), z0, z1, side * (RAIL_X - 0.2));
    rails.push(beam);
  }
  const beams = mesh(merge(rails), steel, "Guardrail beams");
  const postGeo = boxAt(0.1, 1.05, 0.15, 0, 0.42, 0);
  const blockGeo = boxAt(0.15, 0.3, 0.15, 0, 0.62, 0);
  const postCount = Math.ceil((z1 - z0) / 1.905) * sides.length;
  const posts = new THREE.InstancedMesh(mergeSimple([postGeo, blockGeo]), steel, postCount);
  postGeo.dispose();
  blockGeo.dispose();
  posts.name = "Guardrail posts";
  {
    const m = new THREE.Matrix4();
    let i = 0;
    for (const side of sides) for (let z = z0; z < z1 && i < postCount; z += 1.905) posts.setMatrixAt(i++, m.makeTranslation(side * (RAIL_X + 0.02), -0.12, z));
    posts.count = i;
  }
  posts.castShadow = posts.receiveShadow = true;
  return { beams, posts };
}

export function crossingSignBoard(face: THREE.Material, steel: THREE.Material) {
  const money = new THREE.Group();
  money.name = "Crossing sign";
  const board = new THREE.Mesh(new THREE.PlaneGeometry(6.2, 3.07), face);
  board.position.y = 2.95;
  board.castShadow = true;
  const back = new THREE.Mesh(new THREE.BoxGeometry(6.2, 3.07, 0.06), steel);
  back.position.set(0, 2.95, -0.04);
  back.castShadow = true;
  money.add(board, back);
  for (const x of [-1.9, 1.9]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 4.4, 0.16), steel);
    leg.position.set(x, 2.0, -0.12);
    leg.castShadow = true;
    money.add(leg);
  }
  return money;
}

export function roofGhost() {
  const roofTop = WIDE.floor + WIDE.tall;
  const ghost = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, -roofTop, 1)), new THREE.LineBasicMaterial({ color: "#bfe6ff", transparent: true, depthWrite: false, fog: false }));
  ghost.name = "Underpass roof, see-through";
  return ghost;
}

function boxAt(w: number, h: number, d: number, x: number, y: number, z: number) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  boxUv(g);
  return g;
}

function boxUv(g: THREE.BufferGeometry) {
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  const n = g.getAttribute("normal") as THREE.BufferAttribute;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    const [u, v] = ay > ax && ay > az ? [p.getX(i), p.getZ(i)] : ax > az ? [p.getZ(i), p.getY(i)] : [p.getX(i), p.getY(i)];
    uv[i * 2] = u;
    uv[i * 2 + 1] = v;
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return g;
}

function merge(list: THREE.BufferGeometry[]) {
  const out = mergeSimple(list);
  for (const g of list) g.dispose();
  return out;
}

function mergeSimple(list: THREE.BufferGeometry[]) {
  let verts = 0;
  let idx = 0;
  for (const g of list) {
    verts += g.getAttribute("position").count;
    idx += g.index ? g.index.count : g.getAttribute("position").count;
  }
  const pos = new Float32Array(verts * 3), nor = new Float32Array(verts * 3), uv = new Float32Array(verts * 2);
  const index = new Uint32Array(idx);
  let v = 0, k = 0;
  for (const g of list) {
    const p = g.getAttribute("position") as THREE.BufferAttribute;
    const n = g.getAttribute("normal") as THREE.BufferAttribute;
    const t = g.getAttribute("uv") as THREE.BufferAttribute | undefined;
    pos.set(p.array as Float32Array, v * 3);
    nor.set(n.array as Float32Array, v * 3);
    if (t) uv.set(t.array as Float32Array, v * 2);
    if (g.index) for (let i = 0; i < g.index.count; i++) index[k++] = g.index.getX(i) + v;
    else for (let i = 0; i < p.count; i++) index[k++] = i + v;
    v += p.count;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  return g;
}

function mesh(g: THREE.BufferGeometry, m: THREE.Material, name: string, cast = true) {
  const o = new THREE.Mesh(g, m);
  o.name = name;
  o.castShadow = cast;
  o.receiveShadow = true;
  return o;
}

function sweepZ(profile: [number, number][], z0: number, z1: number, x = 0, segments = 1) {
  const shape = new THREE.Shape(profile.map(([a, b]) => new THREE.Vector2(a, b)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: z1 - z0, steps: segments, bevelEnabled: false });
  g.translate(x, 0, z0);
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  const uv = g.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) + p.getY(i), p.getZ(i));
  g.computeVertexNormals();
  return g;
}

const JERSEY: [number, number][] = [[-0.305, 0], [0.305, 0], [0.305, 0.075], [0.2, 0.33], [0.075, 0.81], [-0.075, 0.81], [-0.2, 0.33], [-0.305, 0.075]];
const W_BEAM: [number, number][] = [[0, 0], [0.02, 0], [0.085, 0.07], [0.085, 0.09], [0.035, 0.155], [0.085, 0.22], [0.085, 0.24], [0.02, 0.31], [0, 0.31], [0.065, 0.24], [0.065, 0.22], [0.015, 0.155], [0.065, 0.09], [0.065, 0.07]];

function fenceTexture() {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 1024;
  const g = c.getContext("2d")!;
  g.clearRect(0, 0, c.width, c.height);
  g.strokeStyle = "rgba(255,255,255,1)";
  g.lineWidth = 7;
  let y = 1018;
  let gap = 34;
  while (y > 6) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(256, y);
    g.stroke();
    y -= gap;
    gap = Math.min(110, gap * 1.13);
  }
  g.lineWidth = 6;
  for (let x = 4; x < 256; x += 64) {
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, 1024);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

function signTexture(draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d")!, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function deerSign(g: CanvasRenderingContext2D, w: number) {
  const s = w / 512;
  g.fillStyle = "#1d1b16";
  g.beginPath();
  g.moveTo(256 * s, 8 * s);
  g.lineTo(504 * s, 256 * s);
  g.lineTo(256 * s, 504 * s);
  g.lineTo(8 * s, 256 * s);
  g.closePath();
  g.fill();
  g.fillStyle = "#f2c613";
  g.beginPath();
  g.moveTo(256 * s, 22 * s);
  g.lineTo(490 * s, 256 * s);
  g.lineTo(256 * s, 490 * s);
  g.lineTo(22 * s, 256 * s);
  g.closePath();
  g.fill();
  g.fillStyle = "#16140f";
  g.save();
  g.translate(256 * s, 262 * s);
  g.scale(s * 1.05, s * 1.05);
  const deer = new Path2D(
    "M-118 26 C-104 4 -86 -10 -60 -16 C-30 -22 2 -22 32 -26 C48 -40 58 -58 66 -74 L60 -104 L70 -104 L78 -82 L84 -104 L94 -100 L88 -76 C96 -78 104 -74 112 -66 L102 -60 C94 -62 88 -58 84 -50 C80 -34 74 -20 62 -8 C80 6 98 22 112 44 L120 64 L110 68 L100 48 C86 34 70 24 52 14 C40 24 28 34 22 46 L34 76 L24 80 L10 50 C2 34 -10 22 -26 16 C-44 22 -62 30 -76 44 L-96 78 L-106 74 L-88 38 C-98 34 -108 34 -118 40 Z",
  );
  g.fill(deer);
  g.restore();
}

const moneySign = ({ title = "WORLD'S LARGEST WILDLIFE CROSSING", amount = "$114 MILLION" }: CrossingSignText) => (g: CanvasRenderingContext2D, w: number, h: number) => {
  const r = 26;
  g.fillStyle = "#f4f4ef";
  g.beginPath();
  g.roundRect(0, 0, w, h, r + 8);
  g.fill();
  g.fillStyle = "#0d6b3c";
  g.beginPath();
  g.roundRect(12, 12, w - 24, h - 24, r);
  g.fill();
  g.strokeStyle = "#f4f4ef";
  g.lineWidth = 7;
  g.beginPath();
  g.roundRect(26, 26, w - 52, h - 52, r - 8);
  g.stroke();
  g.fillStyle = "#f4f4ef";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = "600 58px 'Overpass', 'Arial Narrow', Arial, sans-serif";
  g.fillText(title, w / 2, h * 0.3);
  g.font = "700 170px 'Overpass', 'Arial Narrow', Arial, sans-serif";
  g.fillText(amount, w / 2, h * 0.63);
};

export async function buildRoad(tube: Tube, text: CrossingSignText = {}) {
  const group = new THREE.Group();
  group.name = "Freeway";
  const [asphalt, agouraTop, concrete, culvertFaces, wideWalls, bridgeConcrete, darkConcrete, barrelConcrete, deckSoil, panels] = await Promise.all([
    SURFACES.asphalt(),
    SURFACES.asphalt(),
    SURFACES.concrete(),
    SURFACES.culvertFaces(),
    SURFACES.wideWalls(),
    SURFACES.bridgeConcrete(),
    SURFACES.darkConcrete(),
    SURFACES.barrelConcrete(),
    SURFACES.deckSoil(),
    SURFACES.panels(),
  ]);
  dress.asphalt(asphalt);
  const disposables: { dispose(): void }[] = [asphalt, agouraTop, concrete, culvertFaces, wideWalls, bridgeConcrete, darkConcrete, barrelConcrete, deckSoil, panels];

  group.add(freewayDeck(asphalt));

  dress.jersey(concrete);
  group.add(medianBarrier(concrete));

  const steel = galvanizedSteel();
  disposables.push(steel);
  const { beams, posts } = guardRails(steel);
  group.add(beams, posts);

  const { wire, steel: fenceSteel } = fenceMaterials();
  disposables.push(wire, wire.map!, fenceSteel);
  const landing = (z: number, side: number) => side < 0 && Math.abs(z - BRIDGE.z) < WING_END;
  const outside = (z: number, side: number) => !landing(z, side) && !FENCE_GAPS.some(([a, b]) => z > a && z < b);
  const fence = fenceRun(wire, fenceSteel, (z, side) => (outside(z, side) ? Math.abs(z - FIELD_Z) : -1), "Wildlife fence", [], 0.35);
  const gapLength = FENCE_GAPS[0]![1] - FENCE_GAPS[0]![0];
  const links = fenceRun(
    wire,
    fenceSteel,
    (z) => {
      const gap = FENCE_GAPS.find(([a, b]) => z >= a && z <= b);
      return gap ? (gap[1] < BRIDGE.z ? z - gap[0] : gap[1] - z) : -1;
    },
    "Fence to the crossing",
    [-1, 1].flatMap((s) => [
      { a: [-fenceX(BRIDGE.z + s * WING_END), BRIDGE.z + s * WING_END], b: [BRIDGE.abutW - 1.2, BRIDGE.z + s * WING_END], d: gapLength },
      { a: [BRIDGE.abutW - 1.2, BRIDGE.z + s * WING_END], b: [BRIDGE.west, BRIDGE.z + s * (BRIDGE.half - 0.35)], d: gapLength + 3 },
    ] as { a: [number, number]; b: [number, number]; d: number }[]),
  );
  const { from: [fx0, fz0], to: [fx1, fz1] } = EAST_FUNNEL;
  const funnel = Math.hypot(fx1 - fx0, fz1 - fz0);
  const pieces = Math.round(funnel / 3.05);
  const eastFunnel = fenceRun(
    wire,
    fenceSteel,
    () => -1,
    "Fence from the sound walls' east ends",
    [-1, 1].flatMap((s) =>
      Array.from({ length: pieces }, (_, i) => ({
        a: [lerp(fx0, fx1, i / pieces), BRIDGE.z + s * lerp(fz0, fz1, i / pieces)] as [number, number],
        b: [lerp(fx0, fx1, (i + 1) / pieces), BRIDGE.z + s * lerp(fz0, fz1, (i + 1) / pieces)] as [number, number],
        d: (i * funnel) / pieces,
      })),
    ),
  );
  group.add(fence.group, links.group, eastFunnel.group);
  disposables.push(fence, links, eastFunnel);

  group.add(mesh(agouraRibbon(), dress.agoura(agouraTop), "Agoura Road", false));

  dress.crossing(bridgeConcrete);
  dress.panels(panels);
  dress.girders(darkConcrete);
  dress.barrel(barrelConcrete, tube);
  const meadow = await loadMeadow();
  disposables.push(meadow);
  const crossing = buildCrossing(bridgeConcrete, panels, darkConcrete, steel, deckSoil, meadow);
  disposables.push(crossing);
  dress.culvertFaces(culvertFaces);
  const culvert = buildCulvert(barrelConcrete, culvertFaces);
  dress.underpassWalls(wideWalls, tube);
  const wide = buildWide(barrelConcrete, wideWalls, concrete);
  group.add(crossing.group, crossing.base, culvert, wide.group);
  const tunnel = (k: number, cleared: number) => {
    const w = THREE.MathUtils.clamp(k - 1, 0, 1);
    const sunk = smooth(w, 0, cleared);
    const risen = smooth(w, cleared, 1);
    culvert.visible = k > 0 && sunk < 1;
    culvert.position.y = -7 * (k <= 1 ? (1 - smooth(k, 0, 1)) ** 2 : sunk ** 2);
    wide.group.visible = risen > 0;
    wide.group.position.y = -7 * (1 - risen) ** 2;
    if (risen > 0) tube.set(WIDE.wide / 2, WIDE.floor + WIDE.tall + wide.group.position.y, true);
    else tube.set(CULVERT.wide / 2, CULVERT.floor + CULVERT.tall + culvert.position.y, k > 0.6);
  };
  disposables.push(wide);
  const hole = { x: CULVERT_MOUTH - 0.6, z: WIDE.wide / 2 - 0.05 };
  const cut = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1)].map((n) => new THREE.Plane(n));
  for (const m of [asphalt, barrelConcrete, wide.lamps]) {
    m.clippingPlanes = cut;
    m.clipIntersection = true;
  }
  const roofTop = WIDE.floor + WIDE.tall;
  const ghost = roofGhost();
  group.add(ghost);
  disposables.push(ghost.geometry, ghost.material);
  const xray = (k: number, centre: [number, number] = [0, TUNNEL_Z]) => {
    const [cx, cz] = centre;
    const x0 = lerp(cx, -hole.x, k);
    const x1 = lerp(cx, hole.x, k);
    const z0 = lerp(cz, TUNNEL_Z - hole.z, k);
    const z1 = lerp(cz, TUNNEL_Z + hole.z, k);
    const shut = k <= 0;
    const inside = shut ? 1 : 0;
    cut[0]!.constant = inside - x1;
    cut[1]!.constant = x0 + inside;
    cut[2]!.constant = inside - z1;
    cut[3]!.constant = z0 + inside;
    ghost.visible = !shut;
    ghost.position.set((x0 + x1) / 2, roofTop / 2, (z0 + z1) / 2);
    ghost.scale.set(Math.max(1e-3, x1 - x0), 1, Math.max(1e-3, z1 - z0));
    ghost.material.opacity = k;
  };
  xray(0);

  const signPost = signPostSteel();
  disposables.push(signPost);
  const deerSignMat = deerSignMaterial();
  const moneyMat = moneySignMaterial(text);
  disposables.push(deerSignMat.map!, deerSignMat, moneyMat.map!, moneyMat);
  const roadSign = placeDeerSign(deerSignMat, signPost, SIGN.x, SIGN.z, SIGN.yaw);
  const money = crossingSignBoard(moneyMat, signPost);
  money.position.set(MONEY.x, groundY(MONEY.x, MONEY.z), MONEY.z);
  money.rotation.y = MONEY.yaw;
  group.add(roadSign, money);
  return {
    group,
    crossing,
    wide,
    tunnel,
    deerSign: roadSign,
    money,
    fence: fence.set,
    xray,
    links: links.set,
    eastFunnel: eastFunnel.set,
    dispose() {
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
      for (const d of disposables) d.dispose();
    },
  };
}
export type Road = Awaited<ReturnType<typeof buildRoad>>;

export function placeDeerSign(face: THREE.Material, steel: THREE.Material, x: number, z: number, yaw: number) {
  const g = new THREE.Group();
  g.name = "Deer crossing sign";
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 0.92), face);
  plate.rotation.z = 0;
  plate.position.y = 2.25;
  plate.castShadow = true;
  const back = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 0.92).rotateZ(Math.PI / 4).scale(0.707, 0.707, 1), steel);
  back.rotation.y = Math.PI;
  back.position.set(0, 2.25, -0.01);
  const post = new THREE.Mesh(new THREE.BoxGeometry(0.065, 2.4, 0.065), steel);
  post.position.set(0, 1.2, -0.04);
  post.castShadow = true;
  const tip = new THREE.Group();
  tip.name = "Sign tip";
  tip.add(plate, back, post);
  g.add(tip);
  g.position.set(x, groundY(x, z) - 0.1, z);
  g.rotation.y = yaw;
  return g;
}

export function agouraRibbon([from, to]: [number, number] = [ROAD_Z[0], 260]) {
  const across: number[] = [];
  const pos: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const w = AGOURA.half;
  let row = 0;
  let along = 0;
  let prev: THREE.Vector2 | null = null;
  for (let z = from; z < to; z += 2) {
    const cx = agouraX(z);
    const dx = agouraX(z + 0.5) - agouraX(z - 0.5);
    const side = new THREE.Vector2(1, -dx).normalize();
    const c = new THREE.Vector2(cx, z);
    if (prev) along += c.distanceTo(prev);
    prev = c;
    for (const a of [-w, w]) {
      const px = cx + side.x * a, pz = z + side.y * a;
      pos.push(px, groundY(cx, z) + 0.05, pz);
      uv.push(a, along);
      across.push(a);
    }
    if (row > 0) {
      const b = (row - 1) * 2;
      index.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
    }
    row++;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("aAcross", new THREE.Float32BufferAttribute(across, 1));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

export function buildCrossing(concrete: THREE.MeshStandardMaterial, panels: THREE.MeshStandardMaterial, dark: THREE.MeshStandardMaterial, steelBase: THREE.MeshStandardMaterial, soil: THREE.MeshStandardMaterial, meadow: THREE.Texture) {
  const group = new THREE.Group();
  group.name = "Wildlife crossing";
  const { z, half, top, under, west, east, abutW, abutE, pier } = BRIDGE;
  const steel = steelBase.clone();
  const fronts = [new THREE.Plane(new THREE.Vector3(-1, 0, 0), abutW + 1), new THREE.Plane(new THREE.Vector3(1, 0, 0), -(abutE - 1))];
  for (const m of [concrete, panels, dark, soil, steel]) {
    m.clippingPlanes = fronts;
    m.clipIntersection = true;
    m.clipShadows = true;
  }
  const width = east - west;
  const cx = (west + east) / 2;
  const girderTop = under + 1.0;
  const slab = boxAt(width, top - girderTop, 2 * half - 0.4, cx, (top + girderTop) / 2, z);
  const edges = [-1, 1].flatMap((s) => [
    boxAt(width, top - under + 0.15, 0.4, cx, (top + under + 0.15) / 2, z + s * (half - 0.05)),
    boxAt(width, 0.22, 0.6, cx, top + 0.04, z + s * (half + 0.02)),
  ]);
  const length = width / WALL_LENGTHS;
  const wallLengths = [-1, 1].flatMap((s) =>
    Array.from({ length: WALL_LENGTHS }, (_, i) => {
      const x0 = west + i * length;
      const parts = [
        boxAt(length, 2.6, 0.3, x0 + length / 2, top + 1.45, z + s * (half - 0.35)),
        boxAt(length, 0.14, 0.42, x0 + length / 2, top + 2.8, z + s * (half - 0.35)),
        ...Array.from({ length: Math.floor(width / 8) }, (_, k) => west + 4 + k * 8)
          .filter((x) => x >= x0 && x < x0 + length)
          .map((x) => boxAt(0.6, 2.6, 0.54, x, top + 1.45, z + s * (half - 0.35))),
      ];
      const part = mesh(merge(parts).translate(0, -top, 0), panels, `Crossing sound wall ${s < 0 ? "south" : "north"} ${i + 1}`);
      part.position.y = top;
      group.add(part);
      return part;
    }),
  );
  group.add(mesh(merge([slab, ...edges]), concrete, "Crossing deck"));
  const girders = Array.from({ length: Math.floor((2 * half - 1.6) / 2.4) + 1 }, (_, i) => boxAt(width - 0.4, 1.0, 0.55, cx, under + 0.5, z - half + 0.8 + i * 2.4));
  const drips = [-1, 1].map((s) => boxAt(width + 0.02, 0.05, 0.03, cx, under + 0.55, z + s * (half + 0.16)));
  const abutments = [abutW, abutE].map((x) => boxAt(1.4, under + 0.6, 2 * half + 2.4, x + (x < 0 ? -0.5 : 0.5), (under - 0.6) / 2, z));
  const wings = [abutW, abutE].flatMap((x) => [-1, 1].map((s) => boxAt(1.4, top + 0.6, WING, x + (x < 0 ? -0.5 : 0.5), (top - 0.6) / 2, z + s * (half + 1.2 + WING / 2))));
  const columns = [-12, -4, 4, 12].map((dz) => {
    const c = new THREE.CylinderGeometry(0.7, 0.75, under + 0.4, 24).translate(pier, (under - 0.4) / 2, z + dz);
    boxUv(c);
    return c;
  });
  const cap = boxAt(1.8, 1.1, 2 * half + 0.6, pier, under - 0.4, z);
  const median = boxAt(0.9, under, 2 * half - 3, 0, under / 2, z);
  group.add(mesh(merge([...columns, cap, median, ...girders, ...drips]), dark, "Crossing supports"));
  const backwalls = [abutW, abutE].map((x) => boxAt(1.4, top + 0.35 - (under + 0.6), 2 * half + 2.4, x + (x < 0 ? -0.5 : 0.5), (top + 0.35 + under + 0.6) / 2, z));
  const base = mesh(merge([...abutments, ...wings, ...backwalls]), panels, "Crossing abutments");
  group.add(mesh(boxAt(width - 0.8, 0.34, 2 * half - 0.8, cx, top + 0.17, z), soil, "Deck soil", false));
  const deckTop = new THREE.PlaneGeometry(width - 0.8, 2 * half - 0.8).rotateX(-Math.PI / 2).translate(cx, DECK_SOIL + 0.005, z);
  {
    const p = deckTop.getAttribute("position") as THREE.BufferAttribute;
    const uv = deckTop.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i), p.getZ(i));
  }
  const deckMeadow = mesh(deckTop, soil, "Deck meadow", false);
  deckMeadow.receiveShadow = true;
  group.add(deckMeadow);
  const grow = { value: 0 };
  addMaterialHook(soil, {
    id: "deck-cover",
    key: "deck-cover",
    priority: 15,
    onBeforeCompile(shader) {
      const after = ["/*fs-after:map_fragment*/", "#include <map_fragment>"].find((m) => shader.fragmentShader.includes(m));
      if (!after) throw new Error("deck-cover: no map_fragment to follow");
      shader.uniforms.uGrow = grow;
      shader.uniforms.tMeadow = { value: meadow };
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vDeckW;")
        .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvDeckW = (modelMatrix * vec4(transformed, 1.0)).xyz;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\nvarying vec3 vDeckW;\nuniform float uGrow;\nuniform sampler2D tMeadow;\n${NOISE}`)
        .replace(after, `${after}
{
  float patchy = wFbm(vDeckW.xz * 0.35) * 0.75 + wValue(vDeckW.xz * 3.1) * 0.25;
  float cover = smoothstep(1.02 - uGrow, 1.12 - uGrow * 0.9, patchy + 0.25 * uGrow) * (1.0 - 0.85 * smoothstep(0.78, 0.86, wFbm(vDeckW.xz * 0.21 + 7.0)));
  // The valley ground's cover: the same scan, tile (2.3 m) and tint (#d3bf86 x 0.95).
  vec3 straw = texture2D(tMeadow, vDeckW.xz / 2.3).rgb * vec3(0.651, 0.521, 0.238) * 0.95 * mix(0.82, 1.14, wFbm(vDeckW.xz * 0.09));
  diffuseColor.rgb = mix(diffuseColor.rgb, straw, cover);
}`);
    },
  });
  const lights = new THREE.InstancedMesh(new THREE.BoxGeometry(0.3, 0.06, 0.6), steel, 24);
  lights.name = "Underdeck lights";
  for (let i = 0; i < 24; i++) lights.setMatrixAt(i, new THREE.Matrix4().makeTranslation(-20 + (i % 6) * 8, under - 0.04, z - 10 + Math.floor(i / 6) * 6.6));
  group.add(lights);
  return {
    group,
    base,
    fill(k: number) {
      base.visible = k > 0;
      base.position.y = -(top + 1.2) * (1 - k);
    },
    grow(k: number) {
      grow.value = k;
    },
    extend(k: number) {
      const meet = (abutW + abutE) / 2;
      fronts[0]!.constant = lerp(abutW + 1, meet + 0.6, k);
      fronts[1]!.constant = -lerp(abutE - 1, meet - 0.6, k);
    },
    dispose() {
      steel.dispose();
    },
    walls(k: readonly number[]) {
      wallLengths.forEach((part, i) => {
        const up = k[i] ?? 0;
        part.visible = up > 0;
        part.scale.y = Math.max(1e-3, up);
      });
    },
  };
}

export function buildCulvert(inside: THREE.MeshStandardMaterial, faces: THREE.MeshStandardMaterial) {
  const group = new THREE.Group();
  group.name = "Culvert";
  const { z, floor, wide, tall, wall } = CULVERT;
  const reach = CULVERT_MOUTH;
  const len = 2 * reach;
  const barrel = [
    boxAt(len, wall, wide + 2 * wall, 0, floor - wall / 2, z),
    boxAt(len, wall, wide + 2 * wall, 0, floor + tall + wall / 2, z),
    boxAt(len, tall, wall, 0, floor + tall / 2, z - wide / 2 - wall / 2),
    boxAt(len, tall, wall, 0, floor + tall / 2, z + wide / 2 + wall / 2),
  ];
  group.add(mesh(merge(barrel), inside, "Culvert barrel"));
  const parts: THREE.BufferGeometry[] = [];
  const topY = -0.05;
  const { start, run, flare } = CULVERT_WINGS;
  const wingLength = run * Math.hypot(1, flare);
  for (const side of [1, -1]) {
    const x = side * reach;
    const h = topY - floor + 0.3;
    parts.push(boxAt(0.45, topY - floor - tall, wide + 2 * wall, x, floor + tall + (topY - floor - tall) / 2, z));
    parts.push(boxAt(1.2, 0.35, wide + 2 * wall + 1.2, x - side * 0.25, topY + 0.12, z));
    const apron = new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(-0.3, -start), new THREE.Vector2(run, -start - flare * run), new THREE.Vector2(run, start + flare * run), new THREE.Vector2(-0.3, start)]), { depth: 0.3, bevelEnabled: false });
    apron.rotateX(-Math.PI / 2);
    if (side < 0) apron.rotateY(Math.PI);
    apron.translate(x, floor - 0.27, z);
    boxUv(apron);
    parts.push(apron);
    for (const s of [-1, 1]) {
      const shape = new THREE.Shape([new THREE.Vector2(-0.2, -0.4), new THREE.Vector2(wingLength, -0.4), new THREE.Vector2(wingLength, 0.45), new THREE.Vector2(-0.2, h)]);
      const wing = new THREE.ExtrudeGeometry(shape, { depth: 0.4, bevelEnabled: false });
      wing.translate(0, 0, -0.2);
      const turn = Math.atan(flare);
      wing.rotateY(side > 0 ? -s * turn : Math.PI + s * turn);
      wing.translate(x, floor - 0.2, z + s * start);
      boxUv(wing);
      parts.push(wing);
    }
  }
  group.add(mesh(merge(parts), faces, "Culvert headwalls"));
  return group;
}

export function fenceRun(wireBase: THREE.MeshStandardMaterial, steel: THREE.Material, dist: (z: number, side: number) => number, name: string, extra: { a: [number, number]; b: [number, number]; d: number }[] = [], grow = 0, [z0, z1]: [number, number] = ROAD_Z) {
  const pos: number[] = [];
  const uv: number[] = [];
  const rise: number[] = [];
  const along: number[] = [];
  const posts: { m: THREE.Matrix4; d: number }[] = [];
  const rails: { a: THREE.Vector3; b: THREE.Vector3; d: number }[] = [];
  const foot = (x: number, z: number) => (Math.abs(z - WIDE.z) < WIDE.wide / 2 + WIDE.wall + 0.2 ? Math.max(groundY(x, z), HEADWALL_TOP) : groundY(x, z));
  const stretch = (xa: number, za: number, xb: number, zb: number, d: number, u0: number, u1: number) => {
    const ya = foot(xa, za), yb = foot(xb, zb);
    pos.push(xa, ya, za, xb, yb, zb, xb, yb + FENCE_H, zb, xa, ya, za, xb, yb + FENCE_H, zb, xa, ya + FENCE_H, za);
    uv.push(u0, 0, u1, 0, u1, 1, u0, 0, u1, 1, u0, 1);
    rise.push(0, 0, 1, 0, 1, 1);
    along.push(d, d, d, d, d, d);
    posts.push({ m: new THREE.Matrix4().makeTranslation(xa, ya - 0.3, za), d });
    rails.push({ a: new THREE.Vector3(xa, ya, za), b: new THREE.Vector3(xb, yb, zb), d });
  };
  for (const side of [1, -1]) {
    for (let z = z0; z < z1; z += 3.05) {
      const za = z, zb = Math.min(z1, z + 3.05);
      const d = dist((za + zb) / 2, side);
      if (d >= 0) stretch(side * fenceX(za), za, side * fenceX(zb), zb, d, za / 1.02, zb / 1.02);
    }
  }
  for (const { a, b, d } of extra) {
    const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 3.05));
    for (let i = 0; i < n; i++) {
      const [xa, za] = [lerp(a[0], b[0], i / n), lerp(a[1], b[1], i / n)];
      const [xb, zb] = [lerp(a[0], b[0], (i + 1) / n), lerp(a[1], b[1], (i + 1) / n)];
      stretch(xa, za, xb, zb, d, xa / 1.02, xb / 1.02);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute("aRise", new THREE.Float32BufferAttribute(rise, 1));
  geometry.setAttribute("aAlong", new THREE.Float32BufferAttribute(along, 1));
  geometry.computeVertexNormals();
  const wire = wireBase.clone();
  const front = { value: -1 };
  wire.onBeforeCompile = (shader) => {
    shader.uniforms.uFront = front;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float aRise;\nattribute float aAlong;\nuniform float uFront;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>\ntransformed.y -= aRise * ${FENCE_H.toFixed(2)} * (1.0 - smoothstep(0.0, ${RISE.toFixed(1)} + ${grow.toFixed(3)} * aAlong, uFront - aAlong));`);
  };
  wire.customProgramCacheKey = () => `fence-rise-${grow}`;
  const group = new THREE.Group();
  group.name = name;
  const net = mesh(geometry, wire, `${name} mesh`, false);
  net.renderOrder = 1;
  const tube = new THREE.CylinderGeometry(0.085, 0.085, FENCE_H + 0.35, 10).translate(0, (FENCE_H + 0.35) / 2, 0);
  const poles = new THREE.InstancedMesh(tube, steel, posts.length);
  poles.name = `${name} posts`;
  poles.castShadow = poles.receiveShadow = true;
  const bar = new THREE.CylinderGeometry(0.045, 0.045, 1, 8);
  const top = new THREE.InstancedMesh(bar, steel, rails.length);
  top.name = `${name} top rail`;
  top.castShadow = true;
  group.add(net, poles, top);
  const railAt = rails.map(({ a, b }) => ({
    mid: a.clone().add(b).multiplyScalar(0.5),
    turn: new THREE.Quaternion().setFromUnitVectors(THREE.Object3D.DEFAULT_UP, b.clone().sub(a).normalize()),
    length: a.distanceTo(b),
  }));
  const at3 = new THREE.Vector3();
  const one = new THREE.Vector3();
  const m = new THREE.Matrix4();
  const scale = new THREE.Matrix4();
  let laid = NaN;
  const set = (at: number) => {
    if (at === laid) return;
    laid = at;
    front.value = at;
    group.visible = at > 0;
    posts.forEach((p, i) => poles.setMatrixAt(i, m.multiplyMatrices(p.m, scale.makeScale(1, Math.max(1e-3, THREE.MathUtils.smoothstep(at - p.d, 0, RISE + grow * p.d)), 1))));
    poles.instanceMatrix.needsUpdate = true;
    rails.forEach((r, i) => {
      const k = THREE.MathUtils.smoothstep(at - r.d, 0, RISE + grow * r.d);
      const { mid, turn, length } = railAt[i]!;
      top.setMatrixAt(i, m.compose(at3.copy(mid).setY(mid.y + FENCE_H * k), turn, one.set(k > 0 ? 1 : 1e-3, length, k > 0 ? 1 : 1e-3)));
    });
    top.instanceMatrix.needsUpdate = true;
  };
  set(-1);
  return {
    group,
    set,
    dispose() {
      geometry.dispose();
      wire.dispose();
      tube.dispose();
      poles.dispose();
      bar.dispose();
      top.dispose();
    },
  };
}
const RISE = 9;

const BAY = 2.4;
const GIRDER = 0.85;

export function buildWide(inside: THREE.MeshStandardMaterial, walls: THREE.MeshStandardMaterial, faces: THREE.MeshStandardMaterial) {
  const group = new THREE.Group();
  group.name = "Wide underpass";
  const { z, floor, wide, tall, wall } = WIDE;
  const reach = CULVERT_MOUTH;
  const len = 2 * reach;
  group.position.z = z;
  const across = wide + 2 * wall;
  const roof = mesh(boxAt(len, wall, across, 0, wall / 2, 0), inside, "Underpass roof");
  const beams = mesh(merge([1, -1].map((side) => boxAt(0.5, 1, across + 0.4, side * (reach + 0.05), 0.5, 0))), faces, "Underpass headwalls");
  roof.position.y = floor + tall;
  beams.position.y = floor + tall - 0.025;
  beams.scale.y = HEADWALL_TOP - beams.position.y;
  const sides = [-1, 1].map((s) => {
    const side = new THREE.Group();
    side.name = `Underpass side ${s > 0 ? "north" : "south"}`;
    const wallMesh = mesh(boxAt(len, tall, wall, 0, tall / 2, s * (wall / 2)), walls, "Underpass wall");
    side.add(wallMesh);
    const parts: THREE.BufferGeometry[] = [];
    for (const end of [1, -1]) {
      const x = end * reach;
      const shape = new THREE.Shape([new THREE.Vector2(-0.3, -0.4), new THREE.Vector2(6, -0.4), new THREE.Vector2(6, 1.3), new THREE.Vector2(-0.3, tall + 1.1)]);
      const ret = new THREE.ExtrudeGeometry(shape, { depth: 0.5, bevelEnabled: false });
      ret.translate(0, 0, -0.25);
      if (end < 0) ret.rotateY(Math.PI);
      ret.translate(x, 0, s * (wall + 0.25));
      boxUv(ret);
      parts.push(ret);
    }
    side.add(mesh(merge(parts), walls, "Underpass returns"));
    side.position.set(0, floor, s * (wide / 2));
    return side;
  });
  const span = Math.floor((reach - 0.6) / BAY - 0.5);
  const girderX = Array.from({ length: 2 * span + 2 }, (_, i) => (i - span - 0.5) * BAY);
  const girders = girderX.flatMap((x) => [
    boxAt(0.3, GIRDER - 0.2, wide, x, floor + tall - (GIRDER - 0.2) / 2, 0),
    boxAt(0.62, 0.2, wide, x, floor + tall - GIRDER + 0.1, 0),
  ]);
  group.add(roof, beams, ...sides, mesh(merge(girders), inside, "Underpass girders"));
  const glow = new THREE.MeshStandardMaterial({ name: "Underpass lamps", color: "#202224", emissive: "#fff1d6", emissiveIntensity: 0, roughness: 0.4 });
  const strip = new THREE.BoxGeometry(0.3, 0.08, 1.5);
  const rows = [-9, 0, 9];
  const lampY = floor + tall - GIRDER - 0.04;
  const lamps = new THREE.InstancedMesh(strip, glow, rows.length * girderX.length);
  lamps.name = "Underpass lamps";
  {
    const m = new THREE.Matrix4();
    let i = 0;
    for (const r of rows) for (const x of girderX) lamps.setMatrixAt(i++, m.makeTranslation(x, lampY, r));
  }
  group.add(lamps);
  return {
    group,
    rows: rows.map((r) => ({ at: [0, lampY - 0.05, z + r] as [number, number, number], target: [0, floor, z + r + 0.01] as [number, number, number], width: len - 3, height: 0.32 })),
    floorBounce: { at: [0, floor + 0.05, z] as [number, number, number], target: [0, floor + tall, z + 0.01] as [number, number, number], width: len - 2, height: wide - 1 },
    lamps: glow,
    glow(k: number) {
      glow.emissiveIntensity = 1.2 * k;
    },
    dispose() {
      glow.dispose();
      strip.dispose();
      lamps.dispose();
    },
  };
}
