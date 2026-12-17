import { metreUv } from "film-stage/assets";
import { createParticleEmitter, type ParticleEmitterHandle } from "film-stage/particles";
import { createCanvas } from "film-stage/canvas";
import { addMaterialHook } from "film-stage/material-hooks";
import { GLSL_CHUNKS } from "film-stage/shaders";
import { clearGlass } from "film-stage/surfaces";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { clone as cloneSkeleton } from "three/addons/utils/SkeletonUtils.js";

import { createPleatedTableclothMeshes } from "./cloth";
import {
  pbrConcrete,
  pbrFabric,
  pbrLeather,
  pbrMetal,
  pbrPaintedMetal,
  pbrRubber,
  pbrWood,
  registerFallbackTextureUser,
} from "./materials";
import {
  cachedCanvasTexture,
  cloneBorrowedMaterial,
  createRng,
  disposeObject3D,
  markOwnedTexture,
  registerPropCacheClearer,
  shadowed,
} from "./shared";

function mergeDisposing(geos: THREE.BufferGeometry[], stripUv = false): THREE.BufferGeometry {
  const prepped = geos.map((g) => {
    const ni = g.index ? g.toNonIndexed() : g;
    if (ni !== g) g.dispose();
    if (stripUv) ni.deleteAttribute("uv");
    return ni;
  });
  const merged = mergeGeometries(prepped) ?? new THREE.BufferGeometry();
  for (const g of prepped) g.dispose();
  return merged;
}

export interface ChainFenceGateOptions {
  z: number;
  width: number;
  height: number;
}

export interface ChainFenceOptions {
  from?: number;
  to?: number;
  height?: number;
  postSpacing?: number;
  gate?: ChainFenceGateOptions;
  barbedWire?: boolean;
  barbedDistanceThickening?: boolean;
  curb?: boolean;
  curbBottomY?: number;
  closeUpPanel?: boolean;
  embed?: number;
  steelColor?: THREE.ColorRepresentation;
  concreteMaterial?: THREE.Material;
}

export interface ChainFenceHandle {
  group: THREE.Group;
  door: THREE.Group | null;
  swing: (openRad: number) => void;
  panels: THREE.Mesh[];
  closeUp: (on: boolean) => void;
  dispose: () => void;
}

export interface CampfireOptions {
  seed?: number;
  style?: "layered" | "classic";
  logCount?: number;
  stoneCount?: number;
  stoneRadius?: number;
  lightPower?: number;
  castShadow?: boolean;
  barkMaterial?: THREE.MeshStandardMaterial;
  stoneMaterial?: THREE.Material;
  stoneObject?: THREE.Object3D;
}

export interface CampfireHandle {
  group: THREE.Group;
  light: THREE.PointLight;
  sparks: ParticleEmitterHandle;
  update: (t: number, power?: number) => void;
  dispose: () => void;
}

export interface ClothTableOptions {
  width?: number;
  length?: number;
  height?: number;
  seed?: number;
  color?: THREE.ColorRepresentation;
  material?: THREE.Material;
}

export type CandleSpot = THREE.Vector3 | readonly [number, number, number];

export interface FlickeringCandlesOptions {
  spots?: readonly CandleSpot[];
  waxColor?: THREE.ColorRepresentation;
  glassColor?: string;
}

export interface FlickeringCandlesHandle {
  group: THREE.Group;
  update: (t: number) => void;
}

export interface DoorFallOptions {
  t: number;
  doorHeight?: number;
  initialSpin?: number;
  restitution?: number;
  flatAngle?: number;
  gravity?: number;
}

export interface DoorFallResult {
  angle: number;
  progress: number;
  slamTime: number;
  slammed: boolean;
}

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const LINK_SIZE = 0.062;
const WIRE_RADIUS = 0.0022;

const LINK_GLSL = `
varying vec2 vLink;
vec4 linkWire(vec2 p) {
  vec2 q = vec2(p.x + p.y, p.x - p.y) / ${LINK_SIZE.toFixed(4)};
  vec2 cell = abs(fract(q) - 0.5) * ${(LINK_SIZE / Math.SQRT2).toFixed(5)};
  vec2 signs = sign(fract(q) - 0.5);
  vec2 dist = ${(LINK_SIZE / Math.SQRT2 / 2).toFixed(5)} - cell;
  vec2 fw = fwidth(p.xy);
  float px = max(length(fw) * 0.7071, 1e-5);
  float r = ${WIRE_RADIUS.toFixed(5)};
  float wide = max(r, px * 0.6);
  vec2 hit = clamp((wide - dist) / px + 0.5, 0.0, 1.0) * (r / wide);
  float a = 1.0 - (1.0 - hit.x) * (1.0 - hit.y);
  bool first = hit.x >= hit.y;
  float d = (first ? dist.x * signs.x : dist.y * signs.y) / max(r, px);
  vec2 across = first ? vec2(0.7071, 0.7071) : vec2(0.7071, -0.7071);
  float s = clamp(-d, -1.0, 1.0) * (1.0 - smoothstep(0.5, 1.5, px / r));
  return vec4(across * s, sqrt(max(0.0, 1.0 - s * s)), a);
}`;

function swapGlsl(source: string, from: string, to: string): string {
  if (!source.includes(from)) throw new Error(`shader has no "${from}"`);
  return source.replace(from, to);
}

function createLinkMaterials(steelMat: THREE.MeshStandardMaterial) {
  const m = steelMat.clone();
  const ud: Record<string, unknown> = { ...m.userData };
  delete ud.shared;
  delete ud.cached;
  delete ud.isPersistent;
  m.userData = ud;
  registerFallbackTextureUser(m);
  m.name = "Chain link";
  m.transparent = true;
  m.depthWrite = false;
  m.side = THREE.DoubleSide;
  addMaterialHook(m, {
    id: "chain-link",
    key: "chain-link",
    onBeforeCompile: (shader) => {
      shader.vertexShader = swapGlsl(
        swapGlsl(shader.vertexShader, "#include <common>", "#include <common>\nvarying vec2 vLink;"),
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvLink = uv;",
      );
      let f = swapGlsl(shader.fragmentShader, "#include <common>", `#include <common>\n${LINK_GLSL}`);
      f = swapGlsl(
        f,
        "#include <map_fragment>",
        "vec4 wire = linkWire(vLink);\nif (wire.a < 0.01) discard;\ndiffuseColor.a *= wire.a;",
      );
      f = swapGlsl(
        f,
        "#include <normal_fragment_maps>",
        "{\n  vec3 rawGx = dFdx(vViewPosition) * dFdy(vLink).y - dFdy(vViewPosition) * dFdx(vLink).y;\n  vec3 gx = length(rawGx) > 1e-6 ? normalize(rawGx) : vec3(1.0, 0.0, 0.0);\n  vec3 rawGy = cross(normal, gx);\n  vec3 gy = length(rawGy) > 1e-6 ? normalize(rawGy) : vec3(0.0, 1.0, 0.0);\n  normal = normalize(gx * wire.x + gy * wire.y + normal * wire.z);\n}",
      );
      shader.fragmentShader = f;
    },
  });

  const depth = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  addMaterialHook(depth, {
    id: "chain-link-depth",
    key: "chain-link-depth",
    onBeforeCompile: (shader) => {
      shader.vertexShader = swapGlsl(
        swapGlsl(shader.vertexShader, "#include <common>", "#include <common>\nvarying vec2 vLink;"),
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvLink = uv;",
      );
      let f = swapGlsl(shader.fragmentShader, "#include <common>", `#include <common>\n${LINK_GLSL}`);
      f = swapGlsl(f, "#include <map_fragment>", "if (linkWire(vLink).a < 0.5) discard;");
      shader.fragmentShader = f;
    },
  });
  return { m, depth };
}

function makeTube(points: THREE.Vector3[], r: number, sides = 6, steps = points.length * 2) {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, false, "centripetal"), steps, r, sides);
}

function makePole(a: THREE.Vector3, b: THREE.Vector3, r: number, sides = 12) {
  const g = new THREE.CylinderGeometry(r, r, a.distanceTo(b), sides);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), b.clone().sub(a).normalize()));
  const mid = a.clone().add(b).multiplyScalar(0.5);
  return g.translate(mid.x, mid.y, mid.z);
}

function buildWovenPanel(width: number, height: number, material: THREE.Material) {
  const step = LINK_SIZE / 2;
  const rows = Math.max(1, Math.floor(height / step));
  const points: THREE.Vector3[] = [];
  for (let i = 0; i <= rows; i++) {
    const x = i % 2 ? step : 0;
    const bulge = i % 2 ? 1 : -1;
    for (const k of [-0.16, 0.16]) {
      points.push(V(x + (bulge > 0 ? -1 : 1) * Math.abs(k) * step, (i + k) * step, bulge * k * 0.016));
    }
  }
  const g = makeTube(points, WIRE_RADIUS, 6, rows * 6);
  const count = Math.max(1, Math.floor(width / step));
  const mesh = new THREE.InstancedMesh(g, material, count);
  const m = new THREE.Matrix4();
  for (let i = 0; i < count; i++) {
    mesh.setMatrixAt(i, m.makeTranslation(-width / 2 + i * step, (i % 2) * step, 0));
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.name = "Woven wire";
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

export function createChainFence(opts: ChainFenceOptions = {}): ChainFenceHandle {
  const from = opts.from ?? -6;
  const to = opts.to ?? 6;
  if (to <= from) throw new Error(`createChainFence requires to > from, got ${from}..${to}`);
  const height = Math.max(0.5, opts.height ?? 3.1);
  const spacing = Math.max(0.5, opts.postSpacing ?? 3);
  const barbed = opts.barbedWire ?? true;
  const hasCurb = opts.curb ?? true;
  const embed = Math.max(0, opts.embed ?? 0);
  let concrete: THREE.Material | null = opts.concreteMaterial ?? null;

  const group = new THREE.Group();
  group.name = "ChainFence";
  const metal = new THREE.MeshStandardMaterial({
    name: "Galvanised steel",
    color: opts.steelColor ?? "#a9aeb2",
    metalness: 0.85,
    roughness: 0.42,
  });
  const { m: link, depth } = createLinkMaterials(metal);

  const solids: THREE.BufferGeometry[] = [];
  const posts: number[] = [];
  const gate = opts.gate;
  const g0 = gate ? Math.max(from, gate.z - gate.width / 2) : to;
  const g1 = gate ? Math.min(to, gate.z + gate.width / 2) : to;

  if (gate && g1 > g0 + 0.05) {
    for (let z = g0; z >= from + 1e-4; z -= spacing) posts.push(z);
    if (posts.length === 0 || Math.abs(posts[posts.length - 1]! - from) > 0.05) posts.push(from);
    for (let z = g1; z <= to - 1e-4; z += spacing) posts.push(z);
    if (Math.abs(posts[posts.length - 1]! - to) > 0.05) posts.push(to);
  } else {
    for (let z = from; z < to - 1e-4; z += spacing) posts.push(z);
    posts.push(to);
  }
  const sortedPosts = [...new Set(posts.map((p) => Number(p.toFixed(4))))].sort((a, b) => a - b);

  for (const z of sortedPosts) {
    solids.push(makePole(V(0, -embed, z), V(0, height, z), 0.038));
    solids.push(new THREE.SphereGeometry(0.041, 10, 6).translate(0, height, z));
    if (barbed) solids.push(makePole(V(0, height - 0.03, z), V(-0.42, height + 0.5, z), 0.014, 8));
  }
  solids.push(makePole(V(0, height - 0.03, from), V(0, height - 0.03, to), 0.021));
  if (gate && g1 > g0 + 0.05) {
    for (const [a, b] of [
      [from, g0],
      [g1, to],
    ] as const) {
      if (b > a + 1e-4) solids.push(makePole(V(0, 0.2, a), V(0, 0.2, b), 0.006, 6));
    }
    if (g1 > g0 + 1e-4) solids.push(makePole(V(0, gate.height, g0), V(0, gate.height, g1), 0.026));
  } else {
    solids.push(makePole(V(0, 0.2, from), V(0, 0.2, to), 0.006, 6));
  }
  const solid = new THREE.Mesh(mergeDisposing(solids, true), metal);
  solid.castShadow = solid.receiveShadow = true;
  group.add(solid);

  if (barbed) {
    const wires: THREE.BufferGeometry[] = [];
    const barbs: THREE.Matrix4[] = [];
    const turn = new THREE.Matrix4();
    const spanStep = Math.max(0.25, (to - from) / Math.max(2, Math.ceil((to - from) / 0.75)));
    for (let k = 0; k < 4; k++) {
      const u = 0.1 + k * 0.29;
      const x = -0.42 * u;
      const y = height + 0.53 * u;
      const sag = (z: number) => -0.02 * Math.sin((((z - g0) % spacing) / spacing) * Math.PI) ** 2;
      const pts: THREE.Vector3[] = [];
      for (let z = from; z <= to + 1e-4; z += spanStep) pts.push(V(x, y + sag(z), Math.min(to, z)));
      const strand = makeTube(pts, 0.0028, 5, pts.length * 2);
      if (opts.barbedDistanceThickening) {
        const at = strand.getAttribute("position");
        for (let i = 0; i < at.count; i++) {
          const z = at.getZ(i);
          const thick = 1 + Math.max(0, Math.abs(z) - 8) * 0.16;
          if (thick > 1) {
            at.setXY(i, x + (at.getX(i) - x) * thick, y + sag(z) + (at.getY(i) - y - sag(z)) * thick);
          }
        }
      }
      wires.push(strand);
      for (let z = Math.max(from, -30); z < Math.min(to, 30); z += 0.13) {
        barbs.push(
          new THREE.Matrix4()
            .makeTranslation(x, y + sag(z), z + k * 0.04)
            .multiply(turn.makeRotationFromEuler(new THREE.Euler(0.4 * Math.sin(z * 91), z * 37, 1.2 + z * 13))),
        );
      }
    }
    const wire = new THREE.Mesh(mergeDisposing(wires, false), metal);
    wire.castShadow = true;
    const barb = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.0016, 0.0004, 0.036, 4),
      metal,
      Math.max(1, barbs.length),
    );
    barbs.forEach((b, i) => barb.setMatrixAt(i, b));
    barb.count = barbs.length;
    barb.instanceMatrix.needsUpdate = true;
    group.add(wire, barb);
  }

  const makePanel = (a: number, b: number, low: number, high: number) => {
    const w = b - a;
    const g = new THREE.PlaneGeometry(w, high - low);
    const uv = g.getAttribute("uv");
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w + a, uv.getY(i) * (high - low) + low);
    const panel = new THREE.Mesh(g, link);
    panel.rotation.y = -Math.PI / 2;
    panel.position.set(0, (low + high) / 2, (a + b) / 2);
    panel.castShadow = panel.receiveShadow = true;
    panel.customDepthMaterial = depth;
    panel.renderOrder = 2;
    return panel;
  };

  const panels: THREE.Mesh[] = [];
  const lowRail = hasCurb ? 0.16 : 0.02;
  const addSpan = (a: number, b: number) => {
    if (b - a > 0.02) panels.push(makePanel(a, b, lowRail, height));
  };
  const addEdges = (list: number[]) => {
    for (let i = 1; i < list.length; i++) addSpan(list[i - 1]!, list[i]!);
  };
  if (gate && g1 > g0 + 0.05) {
    addEdges(sortedPosts.filter((z) => z <= g0 + 1e-4));
    addEdges(sortedPosts.filter((z) => z >= g1 - 1e-4));
    if (height > gate.height + 0.05 && g1 > g0 + 0.05) panels.push(makePanel(g0, g1, gate.height, height));
  } else {
    addEdges(sortedPosts);
  }
  group.add(...panels);

  if (hasCurb) {
    const curbRuns: readonly [number, number][] =
      gate && g1 > g0 + 0.05
        ? [
            [from, Math.min(to, g0 + 0.02)],
            [Math.max(from, g1 - 0.02), to],
          ]
        : [[from, to]];
    for (const [a, b] of curbRuns) {
      const len = b - a;
      if (len <= 0.02) continue;
      concrete ??= pbrConcrete({ color: "#8c8a84", roughness: 0.86, resolution: 256 });
      const curbH = opts.curbBottomY !== undefined ? Math.max(0.05, 0.17 - opts.curbBottomY) : 0.2;
      const curbY = opts.curbBottomY !== undefined ? opts.curbBottomY + curbH * 0.5 : 0.1 - embed * 0.5;
      const g = new THREE.BoxGeometry(0.2, curbH, len);
      const uv = g.getAttribute("uv");
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (len / 2), uv.getY(i) * 0.15);
      const curbMesh = new THREE.Mesh(g, concrete);
      curbMesh.position.set(0, curbY, (a + b) / 2);
      curbMesh.castShadow = curbMesh.receiveShadow = true;
      group.add(curbMesh);
    }
  }

  let door: THREE.Group | null = null;
  const swing = (openRad: number) => {
    if (door) door.rotation.y = -Math.PI / 2 - openRad;
  };
  if (gate && g1 > g0 + 0.05) {
    door = new THREE.Group();
    door.name = "Gate";
    const w = Math.max(0.2, g1 - g0 - 0.1);
    const h = Math.max(0.4, gate.height - 0.12);
    const frame = [
      makePole(V(0, 0, 0), V(w, 0, 0), 0.02),
      makePole(V(0, h, 0), V(w, h, 0), 0.02),
      makePole(V(0, 0, 0), V(0, h, 0), 0.022),
      makePole(V(w, 0, 0), V(w, h, 0), 0.022),
      makePole(V(0, h * 0.48, 0), V(w, h * 0.48, 0), 0.014),
      makePole(V(w - 0.01, h * 0.47, -0.05), V(w - 0.01, h * 0.47, 0.05), 0.012),
      new THREE.BoxGeometry(0.16, 0.03, 0.02).translate(w - 0.02, h * 0.47, 0.05),
      new THREE.BoxGeometry(0.09, 0.14, 0.04).translate(w - 0.05, h * 0.47, 0.02),
    ];
    const doorFrame = new THREE.Mesh(mergeDisposing(frame, true), metal);
    doorFrame.castShadow = doorFrame.receiveShadow = true;
    const net = new THREE.PlaneGeometry(w, h);
    const uv = net.getAttribute("uv");
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w, uv.getY(i) * h);
    const doorNet = new THREE.Mesh(net, link);
    doorNet.position.set(w / 2, h / 2, 0);
    doorNet.castShadow = true;
    doorNet.customDepthMaterial = depth;
    doorNet.renderOrder = 2;
    door.add(doorFrame, doorNet);
    door.position.set(0, 0.08, g0 + 0.05);
    group.add(door);
    swing(0);
  }

  let woven: THREE.InstancedMesh | null = null;
  let nearPanels: THREE.Mesh[] = [];
  if (opts.closeUpPanel) {
    const panelZ = gate ? Math.min(to - 1.6, g1 + 3) : (from + to) * 0.5;
    woven = buildWovenPanel(Math.min(3.2, to - from), height - 0.2, metal);
    woven.rotation.y = -Math.PI / 2;
    woven.position.set(0, lowRail + 0.02, panelZ);
    woven.visible = false;
    group.add(woven);
    nearPanels = panels.filter((p) => Math.abs(p.position.z - panelZ) < 1.6);
  }

  const closeUp = (on: boolean) => {
    if (!woven) return;
    woven.visible = on;
    for (const p of nearPanels) p.visible = !on;
  };

  return {
    group,
    door,
    swing,
    panels,
    closeUp,
    dispose: () =>
      disposeObject3D(group, opts.concreteMaterial ? { skipMaterials: [opts.concreteMaterial] } : undefined),
  };
}

const FLAME_BOX = new THREE.Vector3(1.0, 1.5, 1.0);

const CAMPFIRE_NOISE_GLSL = `
${GLSL_CHUNKS.pcgHash}
float cfN3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(fsHash13(i), fsHash13(i + vec3(1,0,0)), f.x), mix(fsHash13(i + vec3(0,1,0)), fsHash13(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(fsHash13(i + vec3(0,0,1)), fsHash13(i + vec3(1,0,1)), f.x), mix(fsHash13(i + vec3(0,1,1)), fsHash13(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}
float cfF3(vec3 p) { return 0.53 * cfN3(p) + 0.28 * cfN3(p * 2.07 + 3.1) + 0.14 * cfN3(p * 4.2 + 7.7) + 0.05 * cfN3(p * 8.3); }
`;

function createLcgRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const fractJs = (v: number): number => v - Math.floor(v);
const hash2dJs = (ix: number, iy: number): number => fractJs(Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453);

function noise2dJs(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = hash2dJs(ix, iy) * (1 - u) + hash2dJs(ix + 1, iy) * u;
  const b = hash2dJs(ix, iy + 1) * (1 - u) + hash2dJs(ix + 1, iy + 1) * u;
  return (a * (1 - v) + b * v) * 2 - 1;
}

function fbmJs(x: number, y: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise2dJs(x, y);
    const nx = x * 1.62 + y * 1.18 + 17.3;
    const ny = -x * 1.18 + y * 1.62 - 9.1;
    x = nx;
    y = ny;
    amp *= 0.5;
  }
  return sum;
}

function createBentLogGeometry(
  path: THREE.Vector3[],
  r: number,
  end: number,
  seed: number,
  sides = 14,
  rough = 0.14,
  flatCaps = false,
) {
  const curve = new THREE.CatmullRomCurve3(path);
  const long = curve.getLength();
  const rows = flatCaps ? Math.max(10, Math.round(long / 0.06) + 4) : Math.max(8, Math.round(long / 0.06));
  const g = new THREE.TubeGeometry(curve, rows, 1, sides);
  const p = g.getAttribute("position");
  const uv = g.getAttribute("uv");
  for (let i = 0; i <= rows; i++) {
    const u = flatCaps
      ? THREE.MathUtils.clamp((i - 2) / (rows - 4), 0, 1)
      : i === 0
        ? 0
        : i === rows
          ? 1
          : (i - 1) / (rows - 2);
    const cap = flatCaps && (i < 2 || i > rows - 2);
    const from = curve.getPointAt(i / rows);
    const c = curve.getPointAt(u);
    const open = i === 0 || i === rows ? 0 : 1;
    for (let s = 0; s <= sides; s++) {
      const k = i * (sides + 1) + s;
      const a = (s / sides) * Math.PI * 2;
      const size =
        open *
        THREE.MathUtils.lerp(r, end, u) *
        (1 +
          rough * fbmJs(u * long * 4 + seed * 7, Math.cos(a) * 1.3 + seed, 2) +
          rough * 0.6 * Math.sin(a * 2 + seed + u * 3));
      p.setXYZ(
        k,
        c.x + (p.getX(k) - from.x) * size,
        c.y + (p.getY(k) - from.y) * size,
        c.z + (p.getZ(k) - from.z) * size,
      );
      if (cap) {
        uv.setXY(k, 0.5 + (0.5 * Math.cos(a) * size) / (r * 1.1), 0.5 + (0.5 * Math.sin(a) * size) / (r * 1.1));
      } else {
        uv.setXY(k, (s / sides) * Math.max(1, Math.round(r * 6.28 * 2)), u * long);
      }
    }
  }
  g.computeVertexNormals();
  if (flatCaps) {
    const face = 2 * sides * 6;
    const all = rows * sides * 6;
    g.addGroup(0, face, 1);
    g.addGroup(face, all - 2 * face, 0);
    g.addGroup(all - face, face, 1);
  }
  return g;
}

const LAYERED_FLAME_BOX = new THREE.Vector3(0.72, 1.5, 0.72);

function createCampfireFlamesClassic() {
  const uniforms = { uTime: { value: 0 }, uGain: { value: 1 } };
  const material = new THREE.ShaderMaterial({
    name: "Campfire flames",
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: `
varying vec3 vAt;
varying vec3 vEye;
void main() {
  vAt = position;
  vEye = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
    fragmentShader: `
varying vec3 vAt;
varying vec3 vEye;
uniform float uTime, uGain;
${CAMPFIRE_NOISE_GLSL}
vec2 flame(vec3 p) {
  float y = p.y / ${FLAME_BOX.y.toFixed(2)};
  vec3 q = p;
  q.x += (cfN3(vec3(p.y * 2.1 - uTime * 1.9, 1.3, uTime * 0.7)) - 0.5) * 0.42 * y;
  q.z += (cfN3(vec3(p.y * 2.3 - uTime * 2.1, 8.1, uTime * 0.6)) - 0.5) * 0.42 * y;
  float a = atan(q.z, q.x);
  float tongues = 0.75 + 0.5 * cfN3(vec3(cos(a) * 1.6, sin(a) * 1.6 + 5.0, uTime * 0.9));
  float tall = clamp(y / (0.64 * tongues), 0.0, 1.0);
  float wide = 0.29 * pow(1.0 - tall, 0.75) * (0.62 + 0.38 * smoothstep(0.0, 0.12, y));
  float n = cfF3(vec3(q.x * 5.2, q.y * 3.1 - uTime * 3.4, q.z * 5.2 + uTime * 0.3));
  float licks = cfN3(vec3(q.x * 13.0, q.y * 4.2 - uTime * 5.6, q.z * 13.0)) - 0.5;
  float body = wide - length(q.xz) + ((n - 0.52) * (0.2 + 0.5 * y) + licks * (0.05 + 0.3 * y)) * (1.0 - tall * tall);
  body -= 0.4 * smoothstep(0.78, 0.98, y);
  return vec2(smoothstep(0.0, 0.075, body), smoothstep(0.02, 0.2, body) * (1.0 - 0.75 * y));
}
void main() {
  vec3 ray = normalize(vAt - vEye);
  vec3 safeRay = mix(ray, vec3(1e-6), lessThan(abs(ray), vec3(1e-6)));
  vec3 low = vec3(-0.5, 0.0, -0.5) * vec3(${FLAME_BOX.x.toFixed(2)}, 1.0, ${FLAME_BOX.z.toFixed(2)}), high = vec3(0.5 * ${FLAME_BOX.x.toFixed(2)}, ${FLAME_BOX.y.toFixed(2)}, 0.5 * ${FLAME_BOX.z.toFixed(2)});
  vec3 a = (low - vEye) / safeRay, b = (high - vEye) / safeRay;
  vec3 near = min(a, b), far = max(a, b);
  float from = max(max(near.x, near.y), max(near.z, 0.0)), to = min(far.x, min(far.y, far.z));
  if (to <= from) discard;
  float stride = (to - from) / 44.0;
  float jitter = fsHash12(gl_FragCoord.xy);
  vec3 light = vec3(0.0);
  float veil = 1.0;
  for (int i = 0; i < 44; i++) {
    vec3 p = vEye + ray * (from + (float(i) + jitter) * stride);
    vec2 f = flame(p);
    if (f.x <= 0.001) continue;
    vec3 c = mix(vec3(1.0, 0.26, 0.015), vec3(1.0, 0.52, 0.06), smoothstep(0.0, 0.5, f.y));
    c = mix(c, vec3(1.0, 0.78, 0.3), smoothstep(0.35, 0.95, f.y));
    float thick = f.x * stride * 9.0;
    light += veil * c * thick * (1.1 + 3.6 * f.y);
    veil *= exp(-thick * 0.45);
  }
  gl_FragColor = vec4(light * uGain, (1.0 - veil) * 0.75);
}`,
  });
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(FLAME_BOX.x, FLAME_BOX.y, FLAME_BOX.z).translate(0, FLAME_BOX.y / 2, 0),
    material,
  );
  mesh.name = "Flames";
  mesh.position.y = 0.04;
  mesh.renderOrder = 5;
  return { meshes: [mesh], uniforms };
}

function createCampfireFlameHalf(near: boolean, uniforms: { uTime: { value: number }; uGain: { value: number } }) {
  const material = new THREE.ShaderMaterial({
    name: near ? "Near flames" : "Far flames",
    uniforms,
    defines: { NEAR_HALF: near ? 1 : 0 },
    transparent: true,
    depthWrite: false,
    side: near ? THREE.FrontSide : THREE.BackSide,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: `
varying vec3 vAt;
varying vec3 vEye;
void main() {
  vAt = position;
  vEye = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
    fragmentShader: `
varying vec3 vAt;
varying vec3 vEye;
uniform float uTime, uGain;
${CAMPFIRE_NOISE_GLSL}
const int TONGUES = 7;
vec4 tongue[TONGUES];
void kindle() {
  for (int k = 0; k < TONGUES; k++) {
    float i = float(k);
    float a = i * 2.4;
    float reach = k == 0 ? 0.0 : 0.1 + 0.07 * fract(i * 0.618);
    float leap = cfN3(vec3(i * 3.7, uTime * (1.5 + 0.17 * i), 2.0));
    float tall = (k == 0 ? 0.95 : 0.66) * (0.5 + leap);
    tongue[k] = vec4(cos(a) * reach, sin(a) * reach, tall, (k == 0 ? 0.135 : 0.1) * (0.85 + 0.4 * leap));
  }
}
vec2 flame(vec3 p) {
  float body = -1.0, top = 0.0;
  for (int k = 0; k < TONGUES; k++) {
    float i = float(k);
    vec4 g = tongue[k];
    float y = p.y / g.z;
    vec2 c = g.xy * (1.0 - 0.55 * y);
    c.x += y * (0.07 * sin(p.y * 6.0 - uTime * 6.1 + i * 2.1) + 0.03 * sin(p.y * 15.0 - uTime * 11.0 + i * 4.3));
    c.y += y * (0.07 * sin(p.y * 5.3 - uTime * 5.3 + i * 3.7) + 0.03 * sin(p.y * 13.0 - uTime * 9.7 + i * 1.3));
    float d = g.w * pow(max(1.0 - y, 0.0), 0.8) * (0.6 + 0.4 * smoothstep(0.0, 0.2, y)) - length(p.xz - c) - 0.5 * max(y - 0.9, 0.0);
    float h = clamp(0.5 + 0.5 * (d - body) / 0.035, 0.0, 1.0);
    top = mix(top, y, h);
    body = mix(body, d, h) + 0.035 * h * (1.0 - h);
  }
  if (body < -0.16) return vec2(0.0);
  float y = p.y / ${LAYERED_FLAME_BOX.y.toFixed(2)};
  float n = cfF3(vec3(p.x * 8.0, p.y * 3.6 - uTime * 3.4, p.z * 8.0 + uTime * 0.3));
  float licks = cfN3(vec3(p.x * 21.0, p.y * 6.5 - uTime * 5.6, p.z * 21.0)) - 0.5;
  body += (n - 0.54) * (0.1 + 0.26 * y) + licks * (0.05 + 0.1 * y) - 0.07 * smoothstep(0.55, 1.0, top);
#if NEAR_HALF
  body -= 0.3 * (1.0 - smoothstep(0.14, 0.36, p.y));
#endif
  return vec2(smoothstep(0.0, 0.03, body), smoothstep(0.0, 0.13, body) * (1.0 - 0.8 * y) * (0.62 + 0.9 * cfN3(vec3(p.x * 15.0 + 3.0, p.y * 3.4 - uTime * 4.4, p.z * 15.0))));
}
void main() {
  vec3 ray = normalize(vAt - vEye);
  vec3 safeRay = mix(ray, vec3(1e-6), lessThan(abs(ray), vec3(1e-6)));
  vec3 low = vec3(-0.5, 0.0, -0.5) * vec3(${LAYERED_FLAME_BOX.x.toFixed(2)}, 1.0, ${LAYERED_FLAME_BOX.z.toFixed(2)}), high = vec3(0.5 * ${LAYERED_FLAME_BOX.x.toFixed(2)}, ${LAYERED_FLAME_BOX.y.toFixed(2)}, 0.5 * ${LAYERED_FLAME_BOX.z.toFixed(2)});
  vec3 a = (low - vEye) / safeRay, b = (high - vEye) / safeRay;
  vec3 near = min(a, b), far = max(a, b);
  float from = max(max(near.x, near.y), max(near.z, 0.0)), to = min(far.x, min(far.y, far.z));
  float axis = -dot(vEye.xz, ray.xz) / max(dot(ray.xz, ray.xz), 1e-4);
#if NEAR_HALF
  to = min(to, axis);
#else
  from = max(from, axis);
#endif
  if (to <= from) discard;
  kindle();
  float stride = (to - from) / 40.0;
  float jitter = fsHash12(gl_FragCoord.xy);
  vec3 glow = vec3(0.0);
  float veil = 1.0;
  for (int i = 0; i < 40; i++) {
    vec3 p = vEye + ray * (from + (float(i) + jitter) * stride);
    vec2 f = flame(p);
    if (f.x <= 0.001) continue;
    vec3 c = mix(vec3(1.0, 0.17, 0.006), vec3(1.0, 0.4, 0.03), smoothstep(0.0, 0.5, f.y));
    c = mix(c, vec3(1.0, 0.68, 0.2), smoothstep(0.35, 0.95, f.y));
    float thick = f.x * stride * 13.0;
    glow += veil * c * thick * (0.8 + 2.3 * f.y);
    veil *= exp(-thick * 0.45);
  }
  gl_FragColor = vec4(glow * uGain, (1.0 - veil) * 0.75);
}`,
  });
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(LAYERED_FLAME_BOX.x, LAYERED_FLAME_BOX.y, LAYERED_FLAME_BOX.z).translate(
      0,
      LAYERED_FLAME_BOX.y / 2,
      0,
    ),
    material,
  );
  mesh.name = near ? "NearFlames" : "Flames";
  mesh.position.y = 0.04;
  mesh.renderOrder = near ? 5.5 : 5;
  return mesh;
}

function createCampfireFlamesLayered() {
  const uniforms = { uTime: { value: 0 }, uGain: { value: 1 } };
  const farHalf = createCampfireFlameHalf(false, uniforms);
  const nearHalf = createCampfireFlameHalf(true, uniforms);
  return { meshes: [farHalf, nearHalf], uniforms };
}

function createCampfireHalo(): THREE.Sprite {
  const size = 256;
  const canvas = createCanvas(size, size);
  const pen = canvas.getContext("2d");
  if (pen) {
    const fade = pen.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    for (let i = 0; i <= 12; i++) {
      const v = Math.round(255 * Math.pow(1 - i / 12, 2.6));
      fade.addColorStop(i / 12, `rgb(${v},${v},${v})`);
    }
    pen.fillStyle = fade;
    pen.fillRect(0, 0, size, size);
  }
  const map = markOwnedTexture(new THREE.CanvasTexture(canvas as unknown as HTMLCanvasElement));
  map.needsUpdate = true;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      name: "Fire halo",
      map,
      color: new THREE.Color("#ff7a2a").multiplyScalar(0.17),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
    }),
  );
  sprite.name = "FireHalo";
  sprite.userData.borrowedGeometry = true;
  sprite.scale.setScalar(2.6);
  sprite.position.y = 0.5;
  sprite.renderOrder = 4;
  return sprite;
}

function createBurningLogMaterial(
  material: THREE.MeshStandardMaterial,
  time: { value: number },
  layered: boolean,
  borrowed = false,
) {
  const m = borrowed ? cloneBorrowedMaterial(material) : material.clone();
  if (!borrowed) {
    const ud: Record<string, unknown> = { ...m.userData };
    delete ud.shared;
    delete ud.cached;
    delete ud.isPersistent;
    m.userData = ud;
  }
  registerFallbackTextureUser(m);
  m.name = "Burning log";
  m.metalness = 0;
  addMaterialHook(m, {
    id: layered ? "burning-log-layered" : "burning-log",
    key: layered ? "burning-log-layered" : "burning-log",
    uniforms: { uFire: time },
    onBeforeCompile: (shader) => {
      shader.vertexShader = swapGlsl(
        swapGlsl(shader.vertexShader, "#include <common>", "#include <common>\nvarying vec3 vLog;"),
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvLog = position;",
      );
      let f = swapGlsl(
        shader.fragmentShader,
        "#include <common>",
        `#include <common>\nvarying vec3 vLog;\nuniform float uFire;\n${CAMPFIRE_NOISE_GLSL}`,
      );
      if (layered) {
        f = swapGlsl(
          f,
          "#include <emissivemap_fragment>",
          `float burnt = smoothstep(0.1, 0.36, vLog.y + (cfF3(vLog * 9.0) - 0.5) * 0.34);
float plates = abs(cfN3(vLog * vec3(118.0, 64.0, 118.0)) - 0.5) * 2.0;
float cracks = 1.0 - smoothstep(0.0, 0.3, plates);
float deep = smoothstep(0.3, 0.5, vLog.y + (cfF3(vLog * 7.0 + 4.0) - 0.5) * 0.3);
float ash = smoothstep(0.55, 0.75, cfF3(vLog * 21.0)) * burnt;
diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.0016, 0.0014, 0.0012), vec3(0.006, 0.0054, 0.005), ash), burnt);
float live = 0.65 + 0.35 * sin(uFire * 2.2 + vLog.y * 14.0 + cfN3(vLog * 8.0) * 9.0);
totalEmissiveRadiance += vec3(1.0, 0.2, 0.03) * deep * (cracks * 1.1 * smoothstep(0.42, 0.7, cfN3(vLog * 13.0 + uFire * 0.2)) + 0.25 * smoothstep(0.4, 0.85, cfN3(vLog * 11.0 + uFire * 0.2))) * live;`,
        );
        f = swapGlsl(
          f,
          "#include <lights_physical_fragment>",
          "#include <lights_physical_fragment>\nmaterial.specularColor *= 1.0 - 0.85 * burnt;\nmaterial.roughness = mix(material.roughness, 1.0, burnt);",
        );
      } else {
        f = swapGlsl(
          f,
          "#include <emissivemap_fragment>",
          `float burnt = smoothstep(0.1, 0.36, vLog.y + (cfF3(vLog * 9.0) - 0.5) * 0.34);
float plates = abs(cfN3(vLog * vec3(62.0, 34.0, 62.0)) - 0.5) * 2.0;
float cracks = 1.0 - smoothstep(0.0, 0.2, plates);
float ash = smoothstep(0.55, 0.75, cfF3(vLog * 21.0)) * burnt;
diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.008, 0.007, 0.006), vec3(0.05, 0.045, 0.04), ash), burnt);
float live = 0.65 + 0.35 * sin(uFire * 2.2 + vLog.y * 14.0 + cfN3(vLog * 8.0) * 9.0);
totalEmissiveRadiance += vec3(1.0, 0.2, 0.03) * burnt * (cracks * 1.5 * smoothstep(0.35, 0.7, cfN3(vLog * 13.0 + uFire * 0.2)) + 0.3 * smoothstep(0.4, 0.85, cfN3(vLog * 11.0 + uFire * 0.2))) * live;`,
        );
      }
      shader.fragmentShader = f;
    },
  });
  return m;
}

function createCoalBedMesh(time: { value: number }, layered: boolean) {
  const rings = new THREE.PlaneGeometry(0.9, 0.9, 90, 90).rotateX(-Math.PI / 2);
  const p = rings.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const [x, z] = [p.getX(i), p.getZ(i)];
    const r = Math.hypot(x, z);
    p.setY(
      i,
      0.055 * Math.max(0, 1 - (r / 0.43) ** 2) +
        0.026 * fbmJs(x * 24, z * 24, 3) * Math.max(0, 1 - r / 0.45) -
        0.012 * (r > 0.42 ? 1 : 0),
    );
  }
  rings.computeVertexNormals();
  const m = new THREE.MeshStandardMaterial({
    name: "Coals",
    color: layered ? "#020202" : "#282624",
    roughness: 1,
    transparent: true,
  });
  addMaterialHook(m, {
    id: "coals",
    key: "coals",
    uniforms: { uFire: time },
    onBeforeCompile: (shader) => {
      shader.vertexShader = swapGlsl(
        swapGlsl(shader.vertexShader, "#include <common>", "#include <common>\nvarying vec3 vLog;"),
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvLog = position;",
      );
      let f = swapGlsl(
        shader.fragmentShader,
        "#include <common>",
        `#include <common>\nvarying vec3 vLog;\nuniform float uFire;\n${CAMPFIRE_NOISE_GLSL}`,
      );
      f = swapGlsl(
        f,
        "#include <emissivemap_fragment>",
        `float r = length(vLog.xz);
vec2 cell = vLog.xz * 58.0;
float lump = cfF3(vec3(cell, 1.0));
float gap = 1.0 - smoothstep(0.36, 0.6, lump);
float heat = 1.0 - smoothstep(0.06, 0.4, r + (cfN3(vec3(vLog.xz * 11.0, 4.0)) - 0.5) * 0.22);
float ash = smoothstep(0.5, 0.75, cfF3(vec3(vLog.xz * 34.0, 9.0)));
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.022, 0.02, 0.018), ash);
totalEmissiveRadiance += mix(vec3(1.0, 0.13, 0.015), vec3(1.0, 0.36, 0.07), gap) * heat * (0.06 + 1.1 * gap) * (0.75 + 0.25 * sin(uFire * 1.7 + lump * 20.0));
diffuseColor.a *= 1.0 - smoothstep(0.36, 0.45, r + (cfN3(vec3(vLog.xz * 19.0, 2.0)) - 0.5) * 0.08);`,
      );
      shader.fragmentShader = f;
    },
  });
  const mesh = new THREE.Mesh(rings, m);
  mesh.name = "Coals";
  mesh.position.y = 0.012;
  mesh.receiveShadow = true;
  return mesh;
}

function createProceduralStone(seed: number, stoneMaterial?: THREE.Material): THREE.Mesh {
  const g = new THREE.IcosahedronGeometry(0.085, 1);
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const k = 1 + 0.22 * fbmJs(x * 16 + seed * 3.1, z * 16 + y * 9, 2);
    p.setXYZ(i, x * k * 1.15, y * k * 0.68, z * k);
  }
  g.computeVertexNormals();
  const mat = stoneMaterial ?? pbrConcrete({ color: "#686662", roughness: 0.86, resolution: 128, seed });
  const stone = new THREE.Mesh(g, mat);
  stone.castShadow = stone.receiveShadow = true;
  return stone;
}

export function createCampfire(opts: CampfireOptions = {}): CampfireHandle {
  const seed = opts.seed ?? 14;
  const layered = (opts.style ?? "layered") === "layered";
  const logCount = Math.max(3, opts.logCount ?? 9);
  const stoneCount = Math.max(0, opts.stoneCount ?? 12);
  const stoneRadius = opts.stoneRadius ?? (layered ? 0.66 : 0.6);
  const stoneY = layered ? -0.05 : 0.04;
  const defaultPower = opts.lightPower ?? 10;

  const group = new THREE.Group();
  group.name = "Campfire";
  const bark =
    opts.barkMaterial ?? pbrWood({ color: "#4e392a", roughness: 0.88, resolution: 256, seed });
  const time = { value: 0 };
  const next = layered ? createLcgRng(seed) : createRng(seed);
  const wood = createBurningLogMaterial(bark, time, layered, Boolean(opts.barkMaterial));

  for (let i = 0; i < logCount; i++) {
    const long = 0.5 + 0.16 * next();
    const r = 0.034 + 0.016 * next();
    const bow = () => (next() - 0.5) * 0.05;
    const path = [V(0, 0, 0), V(bow(), long * 0.35, bow()), V(bow(), long * 0.7, bow()), V(0, long, 0)];
    const log = new THREE.Mesh(
      createBentLogGeometry(path, r, r * (layered ? 0.3 : 0.78), i * 3.1, 16, 0.22, layered),
      wood,
    );
    const a = (i / logCount) * Math.PI * 2 + (next() - 0.5) * 0.35;
    const lean = 0.95 + 0.16 * (next() - 0.5);
    log.position.set(Math.cos(a) * 0.4, 0.035, Math.sin(a) * 0.4);
    log.quaternion.setFromUnitVectors(
      V(0, 1, 0),
      V(-Math.cos(a) * Math.sin(lean), Math.cos(lean), -Math.sin(a) * Math.sin(lean)),
    );
    log.castShadow = false;
    log.receiveShadow = true;
    group.add(log);
  }

  const baseStone = opts.stoneObject ?? createProceduralStone(seed, opts.stoneMaterial);
  const stones: THREE.Object3D[] = [];
  for (let i = 0; i < stoneCount; i++) {
    const a = (i / stoneCount) * Math.PI * 2 + (next() - 0.5) * 0.12;
    const s = baseStone.clone();
    const size = 0.82 + 0.5 * next();
    s.scale.multiplyScalar(size);
    s.position.set(Math.cos(a) * stoneRadius, stoneY, Math.sin(a) * stoneRadius);
    s.rotation.set((next() - 0.5) * (layered ? 0.5 : 0.35), next() * Math.PI * 2, (next() - 0.5) * (layered ? 0.5 : 0.35));
    stones.push(s);
    group.add(s);
  }

  const { meshes: flameMeshes, uniforms } = layered
    ? createCampfireFlamesLayered()
    : createCampfireFlamesClassic();
  const sparks = createParticleEmitter({
    preset: "sparks",
    mode: "stream",
    count: 170,
    origin: [0, 0.5, 0],
    direction: [0, 1, 0],
    spread: 0.5,
    speed: [0.7, 2],
    gravity: 0.4,
    drag: 0.35,
    lifetime: 2.6,
    size: layered ? [0.008, 0.01, 0.006] : [0.016, 0.022, 0.016],
    color: layered ? "#ff5a16" : "#ffb45e",
    emissiveGain: layered ? 6 : 9,
    seed: 8,
    prewarm: true,
  });

  const glow = new THREE.PointLight("#ffbc78", defaultPower, 22, 1.45);
  glow.castShadow = opts.castShadow ?? true;
  glow.shadow.mapSize.set(2048, 2048);
  glow.shadow.radius = layered ? 3 : 4;
  glow.shadow.bias = -0.002;
  glow.shadow.normalBias = layered ? 0.09 : 0.03;
  glow.shadow.camera.near = 0.3;

  const lowFactor = layered ? 0.15 : 0.05;
  const low = new THREE.PointLight("#ff9440", defaultPower * lowFactor, 4, 2);
  low.position.y = 0.16;

  group.add(createCoalBedMesh(time, layered));
  if (layered) group.add(createCampfireHalo());
  group.add(...flameMeshes, sparks.mesh, glow, low);

  const update = (t: number, power = defaultPower) => {
    time.value = uniforms.uTime.value = t;
    const flicker =
      1 + 0.1 * Math.sin(t * 11.3) * Math.sin(t * 7.1) + 0.07 * Math.sin(t * 17.9 + 1) + 0.05 * Math.sin(t * 29);
    glow.intensity = power * flicker;
    low.intensity = power * lowFactor * flicker;
    glow.position.set(0.035 * Math.sin(t * 9.7), 0.78 + 0.04 * Math.sin(t * 13.1), 0.035 * Math.sin(t * 8.3 + 2));
    sparks.update(t);
  };
  update(0, defaultPower);

  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    sparks.dispose();
    if (opts.stoneObject) {
      for (const s of stones) s.removeFromParent();
    } else if (stones.length === 0) {
      disposeObject3D(baseStone, opts.stoneMaterial ? { skipMaterials: [opts.stoneMaterial] } : undefined);
    }
    disposeObject3D(group, opts.stoneMaterial ? { skipMaterials: [opts.stoneMaterial] } : undefined);
    if (!opts.barkMaterial) bark.dispose();
    group.removeFromParent();
  };

  return {
    group,
    light: glow,
    sparks,
    update,
    dispose,
  };
}

export function createClothTable(opts: ClothTableOptions = {}): THREE.Group {
  return createPleatedTableclothMeshes(opts);
}

export function createFlickeringCandles(opts: FlickeringCandlesOptions = {}): FlickeringCandlesHandle {
  const spots = (opts.spots && opts.spots.length > 0 ? opts.spots : [[0, 0, 0]]).map((s) =>
    s instanceof THREE.Vector3 ? s.clone() : new THREE.Vector3(s[0], s[1], s[2]),
  );
  const group = new THREE.Group();
  group.name = "FlickeringCandles";

  const wax = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.026, 0.028, 0.07, 20).translate(0, 0.035, 0),
    new THREE.MeshPhysicalMaterial({
      name: "Wax",
      color: opts.waxColor ?? "#d4c2a0",
      roughness: 0.5,
      emissive: "#ff9a3c",
      emissiveIntensity: 0.9,
    }),
    spots.length,
  );
  const cupMat = clearGlass({
    name: "CandleGlass",
    color: opts.glassColor ?? "#8fa098",
    faceOpacity: 0.03,
    edgeOpacity: 0.5,
  });
  const cup = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.044, 0.036, 0.1, 24, 1, true).translate(0, 0.05, 0),
    cupMat,
    spots.length,
  );
  const outline = [
    [0, 0],
    [0.006, 0.006],
    [0.0085, 0.015],
    [0.006, 0.03],
    [0.002, 0.045],
    [0, 0.05],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const flame = new THREE.InstancedMesh(
    new THREE.LatheGeometry(outline, 12),
    new THREE.MeshBasicMaterial({ name: "Flame", color: new THREE.Color(16, 8.4, 2.6) }),
    spots.length,
  );

  const m = new THREE.Matrix4();
  spots.forEach((s, i) => {
    m.makeTranslation(s);
    wax.setMatrixAt(i, m);
    cup.setMatrixAt(i, m);
  });
  wax.instanceMatrix.needsUpdate = true;
  cup.instanceMatrix.needsUpdate = true;
  flame.frustumCulled = false;
  group.add(wax, cup, flame);

  const q = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const update = (t: number) => {
    for (let i = 0; i < spots.length; i++) {
      const s = spots[i]!;
      const k = 1 + 0.16 * Math.sin(t * 13 + i * 2.1) + 0.1 * Math.sin(t * 23 + i * 5);
      euler.set(0.16 * Math.sin(t * 5 + i), 0, 0.16 * Math.sin(t * 6.3 + i * 1.7));
      q.setFromEuler(euler);
      pos.set(s.x, s.y + 0.07, s.z);
      scale.set(1, k, 1);
      flame.setMatrixAt(i, m.compose(pos, q, scale));
    }
    flame.instanceMatrix.needsUpdate = true;
  };
  update(0);

  return { group, update };
}

interface BakedDoorFallEntry {
  samples: Float64Array;
  hz: number;
  duration: number;
  slamTime: number;
}

const DOOR_FALL_CACHE_MAX = 64;
const doorFallCache = new Map<string, BakedDoorFallEntry>();
registerPropCacheClearer(() => doorFallCache.clear());

export function clearDoorFallCache(): void {
  doorFallCache.clear();
}

export function getDoorFallCacheSize(): number {
  return doorFallCache.size;
}

function getOrBakeDoorFall(
  height: number,
  initialSpin: number,
  restitution: number,
  flatAngle: number,
  gravity: number,
  minSeconds: number,
): BakedDoorFallEntry {
  const key = `${height.toFixed(6)}|${initialSpin.toFixed(6)}|${restitution.toFixed(6)}|${flatAngle.toFixed(6)}|${gravity.toFixed(6)}`;
  const existing = doorFallCache.get(key);
  if (existing && (existing.duration >= minSeconds || existing.samples[existing.samples.length - 1] === flatAngle)) {
    const settled = existing.samples[existing.samples.length - 1]! >= flatAngle - 1e-6 &&
      existing.samples[Math.max(0, existing.samples.length - 2)]! >= flatAngle - 1e-6;
    if (existing.duration >= minSeconds || settled) {
      doorFallCache.delete(key);
      doorFallCache.set(key, existing);
      return existing;
    }
  }

  const hz = 1000;
  const dt = 1 / hz;
  const maxSeconds = Math.max(4, Math.ceil(minSeconds + 1));
  const steps = Math.max(2, Math.ceil(maxSeconds * hz) + 1);
  const samples = new Float64Array(steps);
  const k = (3 * gravity) / (2 * height);
  let a = 0;
  let w = initialSpin;
  let slamTime = 0;

  for (let i = 0; i < steps; i++) {
    samples[i] = a;
    w += k * Math.sin(a) * dt;
    a += w * dt;
    if (a >= flatAngle) {
      a = flatAngle;
      if (w > 0) {
        if (!slamTime) slamTime = (i + 1) * dt;
        w = w * restitution < 0.5 ? 0 : -restitution * w;
      } else {
        w = 0;
      }
    }
  }

  const duration = (steps - 1) * dt;
  const entry: BakedDoorFallEntry = {
    samples,
    hz,
    duration,
    slamTime: slamTime || duration,
  };
  if (doorFallCache.has(key)) doorFallCache.delete(key);
  while (doorFallCache.size >= DOOR_FALL_CACHE_MAX) {
    const oldest = doorFallCache.keys().next().value;
    if (oldest === undefined) break;
    doorFallCache.delete(oldest);
  }
  doorFallCache.set(key, entry);
  return entry;
}

export function computeDoorFall(opts: DoorFallOptions): DoorFallResult {
  const height = Math.max(0.2, opts.doorHeight ?? 2.0);
  const initialSpin = opts.initialSpin ?? 2.5;
  const restitution = THREE.MathUtils.clamp(opts.restitution ?? 0.2, 0, 0.95);
  const flatAngle = opts.flatAngle ?? Math.PI / 2 - 0.035;
  const gravity = opts.gravity ?? 9.8;
  const t = Number.isFinite(opts.t) ? opts.t : 0;
  if (initialSpin <= 0 || flatAngle <= 0) {
    return { angle: 0, progress: 0, slamTime: 0, slammed: false };
  }
  const baked = getOrBakeDoorFall(height, initialSpin, restitution, flatAngle, gravity, Math.max(0, t));
  if (t <= 0) {
    return { angle: 0, progress: 0, slamTime: baked.slamTime, slammed: false };
  }
  let angle: number;
  if (t >= baked.duration) {
    angle = baked.samples[baked.samples.length - 1]!;
  } else {
    const f = t * baked.hz;
    const i = Math.min(baked.samples.length - 2, Math.max(0, Math.floor(f)));
    const u = f - i;
    angle = baked.samples[i]! * (1 - u) + baked.samples[i + 1]! * u;
  }
  return {
    angle,
    progress: flatAngle > 0 ? angle / flatAngle : 0,
    slamTime: baked.slamTime,
    slammed: t >= baked.slamTime && baked.slamTime > 0,
  };
}


export interface CampTentOptions {
  width?: number;
  eaveHeight?: number;
  ridgeHeight?: number;
  depth?: number;
  bays?: number;
  doorHalfWidth?: number;
  doorHeight?: number;
  pegEmbed?: number;
  canvasColor?: THREE.ColorRepresentation;
  seed?: number;
}

export interface CampTentHandle {
  group: THREE.Group;
  dispose: () => void;
}

function buildParametricSheet(
  point: (u: number, v: number) => [number, number, number],
  nu: number,
  nv: number,
  size: readonly [number, number],
): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(1, 1, nu, nv);
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  const uv = g.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    p.setXYZ(i, ...point(u, v));
    uv.setXY(i, u * size[0], v * size[1]);
  }
  g.computeVertexNormals();
  return g;
}

function createCampTentMaterial(color: THREE.ColorRepresentation): THREE.MeshStandardMaterial {
  const mat = pbrFabric({
    color,
    roughness: 0.94,
    side: THREE.DoubleSide,
    repeat: [1.6, 1.6],
    resolution: 256,
  });
  mat.name = "TentCanvas";
  mat.metalness = 0;
  addMaterialHook(mat, {
    id: "tent-canvas",
    key: "tent-canvas",
    onBeforeCompile: (shader) => {
      shader.vertexShader = swapGlsl(
        swapGlsl(
          shader.vertexShader,
          "#include <common>",
          "#include <common>\nvarying vec3 vTent;\nvarying vec2 vSheet;",
        ),
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvTent = position;\nvSheet = uv;",
      );
      let f = swapGlsl(
        shader.fragmentShader,
        "#include <common>",
        `#include <common>\nvarying vec3 vTent;\nvarying vec2 vSheet;\n${CAMPFIRE_NOISE_GLSL}`,
      );
      f = swapGlsl(
        f,
        "#include <color_fragment>",
        `#include <color_fragment>
{
  float lu = dot(diffuseColor.rgb, vec3(0.33));
  float foot = 1.0 - smoothstep(0.02, 0.55, vTent.y + 0.35 * (cfF3(vec3(vTent.xz * 3.0, vTent.y)) - 0.5));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.16, 0.095) * (0.6 + lu), foot * 0.7);
  float blot = smoothstep(0.5, 0.75, cfF3(vec3(vTent.xz * 0.9, vTent.y * 1.1 + 4.0)));
  diffuseColor.rgb *= mix(1.0, 0.8, blot);
  float streak = smoothstep(0.5, 0.85, cfF3(vec3((vTent.x + vTent.z) * 7.0, vTent.y * 0.7, 1.0)));
  diffuseColor.rgb *= 1.0 - 0.22 * streak;
  float seam = abs(fract(vSheet.x / 0.86) - 0.5) * 0.86;
  diffuseColor.rgb *= 1.0 - 0.3 * (1.0 - smoothstep(0.004, 0.012, abs(seam - 0.41))) - 0.1 * smoothstep(0.0, 0.03, seam - 0.4);
}`,
      );
      shader.fragmentShader = f;
    },
  });
  return mat;
}

export function createCampTent(opts: CampTentOptions = {}): CampTentHandle {
  const halfW = Math.max(0.8, (opts.width ?? 5.2) * 0.5);
  const eave = Math.max(1.0, opts.eaveHeight ?? 2.5);
  const ridge = Math.max(eave + 0.4, opts.ridgeHeight ?? 4.55);
  const deep = Math.max(2.0, opts.depth ?? 8.2);
  const bays = Math.max(2, Math.round(opts.bays ?? 4));
  const doorW = THREE.MathUtils.clamp(opts.doorHalfWidth ?? 0.62, 0.2, halfW * 0.6);
  const doorH = Math.min(eave + 0.2, opts.doorHeight ?? 2.15);
  const pegEmbed = Math.max(0, opts.pegEmbed ?? 0);
  const seed = opts.seed ?? 31;

  const group = new THREE.Group();
  group.name = "CampTent";

  const clothMat = createCampTentMaterial(opts.canvasColor ?? "#c8be9f");
  const woodMat = pbrWood({ color: "#8c7456", roughness: 0.84, resolution: 256, seed });
  const ropeMat = pbrFabric({ color: "#b9a682", roughness: 0.95, resolution: 128, seed: seed + 1 });
  const darkMat = new THREE.MeshStandardMaterial({ name: "TentInside", color: "#14110c", roughness: 0.96 });

  const smoothRange = (x: number, a: number, b: number) => THREE.MathUtils.smoothstep(x, a, b);
  const wrinkle = (a: number, c: number, s: number) =>
    fbmJs(a * 1.1 + s, c * 0.8, 4) * 0.07 + Math.abs(fbmJs(a * 3.2 + c * 1.3 + s, c * 0.5, 2)) * 0.035;

  const addGeo = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = m.receiveShadow = true;
    group.add(m);
    return m;
  };

  for (const s of [-1, 1] as const) {
    addGeo(
      buildParametricSheet(
        (u, v) => {
          const z = (0.5 - u) * (deep + 0.5);
          const run = v * 1.1;
          const x = s * run * halfW;
          const between = Math.abs(Math.sin(((u * (deep + 0.5)) / deep) * Math.PI * bays));
          const sag = 0.13 * Math.sin(Math.min(1, run) * Math.PI) + 0.07 * between * run;
          const y =
            ridge -
            (ridge - eave) * run -
            sag +
            wrinkle(z, run * 3, s * 5) * Math.sin(Math.min(1, v * 1.2) * Math.PI * 0.8);
          return [x, Math.max(0.02, y), s * z];
        },
        48,
        20,
        [deep + 0.5, 3.6],
      ),
      clothMat,
    );
    addGeo(
      buildParametricSheet(
        (u, v) => {
          const z = (0.5 - u) * deep;
          const y = eave * (1 - v);
          const belly =
            0.1 * Math.sin(v * Math.PI) * Math.abs(Math.sin(u * Math.PI * bays)) +
            wrinkle(z * 1.6, y * 0.4, s * 11 + 3) * 0.9;
          return [s * (halfW - belly), Math.max(0, y), s * z];
        },
        44,
        14,
        [deep, eave],
      ),
      clothMat,
    );
  }

  for (const end of [1, -1] as const) {
    const z0 = (end * deep) / 2;
    for (const s of [-1, 1] as const) {
      addGeo(
        buildParametricSheet(
          (u, v) => {
            const open = end > 0 ? doorW : 0;
            const inner = open * (1 - 0.15 * v);
            const x = THREE.MathUtils.lerp(inner, halfW, u);
            const roof = ridge - ((ridge - eave) * x) / halfW - 0.04;
            const y = v * roof;
            const low = end > 0 && y > doorH ? smoothRange(y, doorH, doorH + 0.3) : 0;
            const pulled = THREE.MathUtils.lerp(x, (x - inner) * (halfW / (halfW - inner)), low);
            const drape = end > 0 ? 0.1 * Math.exp(-u * 7) * Math.sin(y * 5) : 0;
            return [
              s * Math.min(pulled, halfW),
              Math.max(0, y),
              z0 + end * (wrinkle(x * 1.5, y, s * 7 + end) * 1.1 + 0.05 * Math.sin(x * 3.1) * (1 - v) + drape),
            ];
          },
          28,
          28,
          [halfW, ridge],
        ),
        clothMat,
      );
      if (end > 0) {
        const roll = new THREE.CylinderGeometry(0.075, 0.1, doorH, 16, 12, false);
        const p = roll.getAttribute("position") as THREE.BufferAttribute;
        for (let i = 0; i < p.count; i++) {
          const y = p.getY(i);
          const a = Math.atan2(p.getZ(i), p.getX(i));
          const tied = 1 - 0.45 * Math.exp(-(((y + 0.1) / 0.09) ** 2)) + 0.14 * Math.sin(a * 6 + y * 3);
          p.setX(i, p.getX(i) * tied);
          p.setZ(i, p.getZ(i) * tied);
        }
        roll.computeVertexNormals();
        const rollMesh = addGeo(roll, clothMat);
        rollMesh.position.set(s * (doorW + 0.02), doorH / 2, z0 + 0.1);
      }
    }
    if (end > 0) {
      const darkBack = addGeo(new THREE.PlaneGeometry(1.9, 2.9), darkMat);
      darkBack.position.set(0, 1.45, z0 - 0.55);
    }
    addGeo(makePole(V(0, 0, z0 + end * 0.12), V(0, ridge + 0.16, z0 + end * 0.12), 0.07, 10), woodMat);
  }

  const line = (from: THREE.Vector3, to: THREE.Vector3) => {
    const mid = from.clone().lerp(to, 0.5).add(V(0, -0.06, 0));
    addGeo(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(from, mid, to), 10, 0.009, 6), ropeMat);
  };
  for (const s of [-1, 1] as const) {
    for (let i = 0; i <= bays; i++) {
      const z = (i / bays - 0.5) * deep;
      const out = s * (halfW + 1.35);
      line(V(s * halfW * 1.08, eave - 0.18, z), V(out, 0.06, z * 1.06));
      addGeo(makePole(V(out + s * 0.05, -pegEmbed, z * 1.06), V(out - s * 0.02, 0.22, z * 1.06), 0.045, 8), woodMat);
      addGeo(makePole(V(s * (halfW + 0.02), 0, z), V(s * (halfW + 0.02), eave - 0.05, z), 0.05, 8), woodMat);
    }
  }
  for (const x of [-1.5, 1.5]) {
    line(V(0, ridge + 0.05, deep / 2 + 0.1), V(x, 0.05, deep / 2 + 2.6));
  }

  return {
    group,
    dispose: () => disposeObject3D(group),
  };
}

export interface WoodenPierOptions {
  width?: number;
  depth?: number;
  deckHeight?: number;
  pilingDepth?: number;
  roofHeight?: number;
  hasRoof?: boolean;
  seed?: number;
  timberColor?: THREE.ColorRepresentation;
}

export interface WoodenPierHandle {
  group: THREE.Group;
  glow: { value: number };
  dent: { value: THREE.Vector4 };
  dispose: () => void;
}

function createSeaTimberMaterial(color: THREE.ColorRepresentation, seed: number) {
  const material = pbrWood({ color, roughness: 0.82, repeat: [1.55, 1.1], resolution: 256, seed });
  material.name = "SeaTimber";
  material.metalness = 0;
  const glow = { value: 0 };
  const dent = { value: new THREE.Vector4(0, 0, 0.0046, 0) };
  addMaterialHook(material, {
    id: `sea-timber-${seed}`,
    key: "sea-timber",
    uniforms: { uGlow: glow, uDent: dent },
    onBeforeCompile: (shader) => {
      shader.vertexShader = swapGlsl(
        swapGlsl(shader.vertexShader, "#include <common>", "#include <common>\nvarying vec3 vAtTimber;"),
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvAtTimber = (modelMatrix * vec4(position, 1.0)).xyz;",
      );
      let f = swapGlsl(
        shader.fragmentShader,
        "#include <common>",
        `#include <common>\nvarying vec3 vAtTimber;\nuniform float uGlow;\nuniform vec4 uDent;\n${CAMPFIRE_NOISE_GLSL}\nfloat gTide;\nfloat gNamed;`,
      );
      f = swapGlsl(
        f,
        "#include <color_fragment>",
        `#include <color_fragment>
{
  float ragged = cfF3(vec3(vAtTimber.x * 3.0 + vAtTimber.z * 2.0, vAtTimber.y * 1.5, 1.0)) - 0.5;
  gTide = 1.0 - smoothstep(0.18, 0.5, vAtTimber.y + ragged * 0.35);
  float algae = 1.0 - smoothstep(0.0, 0.26, vAtTimber.y + ragged * 0.3);
  diffuseColor.rgb *= mix(1.0, 0.4, gTide);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.055, 0.075, 0.03) * (0.5 + cfF3(vec3(vAtTimber.xy * 22.0, vAtTimber.z * 13.0))), algae * 0.75);
  diffuseColor.rgb *= 0.86 + 0.3 * cfF3(vec3(vAtTimber.xz * 1.3, vAtTimber.y));
  gNamed = uGlow * smoothstep(0.0, 0.12, vAtTimber.y) * (1.0 - smoothstep(0.93, 0.97, vAtTimber.y));
  float pit = mix(9.0, length(vAtTimber.xz - uDent.xy) / max(uDent.z, 1e-4), uDent.w * step(0.9, vAtTimber.y));
  diffuseColor.rgb *= 1.0 - (0.5 * (1.0 - smoothstep(0.6, 1.04, pit)) + 0.2 * exp(-pow((pit - 1.0) * 5.0, 2.0)));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.95, 0.4, 0.07) * (0.3 + 0.85 * dot(diffuseColor.rgb, vec3(0.333))), gNamed * 0.85);
}`,
      );
      f = swapGlsl(
        f,
        "#include <roughnessmap_fragment>",
        "#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.28, gTide * 0.8);",
      );
      f = swapGlsl(
        f,
        "#include <emissivemap_fragment>",
        "#include <emissivemap_fragment>\ntotalEmissiveRadiance += gNamed * vec3(1.0, 0.32, 0.03);",
      );
      shader.fragmentShader = f;
    },
  });
  return { material, glow, dent };
}

function makeBeamGeometry(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  wide: number,
  deep: number,
): THREE.BufferGeometry {
  const from = V(a[0], a[1], a[2]);
  const to = V(b[0], b[1], b[2]);
  const dir = to.clone().sub(from);
  const len = Math.max(1e-4, dir.length());
  dir.divideScalar(len);
  const g = new THREE.BoxGeometry(wide, len, deep);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), dir));
  const mid = from.clone().add(to).multiplyScalar(0.5);
  return g.translate(mid.x, mid.y, mid.z);
}

export function createWoodenPier(opts: WoodenPierOptions = {}): WoodenPierHandle {
  const halfX = Math.max(0.6, (opts.width ?? 3.0) * 0.5);
  const halfZ = Math.max(0.8, (opts.depth ?? 3.22) * 0.5);
  const deckY = Math.max(0.3, opts.deckHeight ?? 0.92);
  const pilingDepth = Math.max(0, opts.pilingDepth ?? 0);
  const roofHeight = Math.max(1.4, opts.roofHeight ?? 2.08);
  const hasRoof = opts.hasRoof ?? true;
  const seed = opts.seed ?? 7;
  const rand = createRng(seed);

  const group = new THREE.Group();
  group.name = "WoodenPier";
  const sea = createSeaTimberMaterial(opts.timberColor ?? "#b8a890", seed);

  const timberGeos: THREE.BufferGeometry[] = [];
  const darkGeos: THREE.BufferGeometry[] = [];

  const boardW = 0.126;
  const nBoards = Math.max(4, Math.round((halfX * 2) / (boardW + 0.006)));
  const pitch = (halfX * 2) / nBoards;
  for (let i = 0; i < nBoards; i++) {
    const x = -halfX + pitch * (i + 0.5);
    const z0 = -halfZ - 0.03 * rand();
    const z1 = halfZ + 0.035 * rand();
    const y = deckY - 0.0225 + (rand() - 0.5) * 0.004;
    timberGeos.push(makeBeamGeometry([x, y, z0], [x, y, z1], pitch - 0.0055, 0.045));
  }

  const joists = [-halfZ + 0.06, -halfZ * 0.5, 0, halfZ * 0.5, halfZ - 0.045];
  for (const z of joists) {
    timberGeos.push(makeBeamGeometry([-halfX, deckY - 0.135, z], [halfX, deckY - 0.135, z], 0.06, 0.18));
  }
  for (const x of [-halfX + 0.035, 0, halfX - 0.035]) {
    timberGeos.push(makeBeamGeometry([x, deckY - 0.135, -halfZ], [x, deckY - 0.135, halfZ - 0.08], 0.055, 0.17));
  }

  const pileXs = [-halfX + 0.17, 0, halfX - 0.17];
  const pileZs = [-halfZ + 0.16, -0.1, halfZ - 0.17];
  const pileBottom = -pilingDepth;
  const pileTop = deckY - 0.22;
  const pileH = Math.max(0.2, pileTop - pileBottom);
  for (const x of pileXs) {
    for (const z of pileZs) {
      timberGeos.push(
        new THREE.CylinderGeometry(0.115, 0.125, pileH, 12).translate(x, pileBottom + pileH * 0.5, z),
      );
    }
  }

  for (const z of [halfZ - 0.03, -halfZ + 0.03]) {
    for (const [x0, x1] of [
      [-halfX + 0.17, 0],
      [0, halfX - 0.17],
    ] as const) {
      timberGeos.push(makeBeamGeometry([x0, deckY * 0.72, z], [x1, 0.08, z], 0.045, 0.11));
      timberGeos.push(makeBeamGeometry([x1, deckY * 0.72, z - 0.05], [x0, 0.08, z - 0.05], 0.045, 0.11));
    }
  }

  const roofTopY = deckY + roofHeight;
  const roofFrontZ = halfZ * 0.42;
  const roofBackZ = -halfZ;
  const eaveX = halfX - 0.14;
  if (hasRoof) {
    const postX = halfX - 0.22;
    const fz = roofFrontZ - 0.06;
    const bz = roofBackZ + 0.08;
    for (const x of [-postX, postX]) {
      for (const z of [fz, bz]) {
        timberGeos.push(makeBeamGeometry([x, deckY, z], [x, roofTopY - 0.1, z], 0.12, 0.12));
        const inX = x - Math.sign(x) * 0.48;
        const inZ = z + (z > -0.2 ? -0.48 : 0.48);
        timberGeos.push(makeBeamGeometry([x - Math.sign(x) * 0.02, roofTopY - 0.62, z], [inX, roofTopY - 0.14, z], 0.06, 0.09));
        timberGeos.push(makeBeamGeometry([x, roofTopY - 0.62, z], [x, roofTopY - 0.14, inZ], 0.06, 0.09));
      }
    }
    const rise = (z: number) => (z - roofBackZ) * 0.02;
    for (const z of [fz, bz]) {
      timberGeos.push(makeBeamGeometry([-eaveX, roofTopY - 0.08 + rise(z), z], [eaveX, roofTopY - 0.08 + rise(z), z], 0.1, 0.16));
    }
    for (const x of [-postX, postX]) {
      timberGeos.push(
        makeBeamGeometry([x, roofTopY - 0.09 + rise(roofBackZ), roofBackZ - 0.04], [x, roofTopY - 0.09 + rise(roofFrontZ), roofFrontZ], 0.085, 0.15),
      );
    }
    for (let i = 0; i < 5; i++) {
      const x = -eaveX * 0.7 + (i / 4) * eaveX * 1.4;
      timberGeos.push(
        makeBeamGeometry([x, roofTopY + 0.02 + rise(roofBackZ), roofBackZ - 0.04], [x, roofTopY + 0.02 + rise(roofFrontZ), roofFrontZ], 0.05, 0.08),
      );
    }
    for (let i = 0; i < 14; i++) {
      const z = roofBackZ + (i / 13) * (roofFrontZ - roofBackZ);
      darkGeos.push(makeBeamGeometry([-eaveX, roofTopY + 0.07 + rise(z), z], [eaveX, roofTopY + 0.07 + rise(z), z], 0.14, 0.02));
    }

    const roofWidth = eaveX * 2 + 0.1;
    const roofDepth = roofFrontZ - roofBackZ + 0.16;
    const ironGeo = new THREE.PlaneGeometry(roofWidth, roofDepth, 160, 8).rotateX(-Math.PI / 2);
    const ip = ironGeo.getAttribute("position") as THREE.BufferAttribute;
    const iuv = ironGeo.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < ip.count; i++) {
      const x = ip.getX(i);
      const z = ip.getZ(i);
      const sheet = Math.floor((x + roofWidth / 2) / 0.77);
      const lap = z > 0.2 ? 0 : 0.012;
      ip.setY(i, 0.011 * Math.sin((x * Math.PI * 2) / 0.076) + lap + 0.004 * Math.sin(sheet * 7.3 + z * 2) + z * 0.02);
      iuv.setXY(i, x + sheet * 0.31, z + sheet * 0.7);
    }
    ironGeo.computeVertexNormals();
    const ironMat = pbrPaintedMetal({ color: "#686e75", roughness: 0.52, metalness: 0.45, side: THREE.DoubleSide, resolution: 128 });
    const roofMesh = new THREE.Mesh(ironGeo, ironMat);
    roofMesh.position.set(0, roofTopY + 0.1 + (roofFrontZ - roofBackZ) * 0.01, (roofFrontZ + roofBackZ) * 0.5);
    roofMesh.castShadow = roofMesh.receiveShadow = true;
    group.add(roofMesh);
  }

  const mergedTimber = mergeDisposing(timberGeos);
  const timberMesh = new THREE.Mesh(mergedTimber, sea.material);
  timberMesh.castShadow = timberMesh.receiveShadow = true;
  group.add(timberMesh);

  if (darkGeos.length > 0) {
    const darkTimber = pbrWood({ color: "#7a6d5c", roughness: 0.86, resolution: 128, seed: seed + 1 });
    const mergedDark = mergeDisposing(darkGeos);
    const darkMesh = new THREE.Mesh(mergedDark, darkTimber);
    darkMesh.castShadow = darkMesh.receiveShadow = true;
    group.add(darkMesh);
  }

  const nailMat = pbrMetal({ color: "#342c28", roughness: 0.58, metalness: 0.7, resolution: 64 });
  const nailCount = nBoards * joists.length * 2;
  const nails = new THREE.InstancedMesh(new THREE.SphereGeometry(0.0055, 6, 4).scale(1, 0.35, 1), nailMat, nailCount);
  const nm = new THREE.Matrix4();
  let ni = 0;
  for (let k = 0; k < nBoards; k++) {
    const x = -halfX + pitch * (k + 0.5);
    for (const z of joists) {
      for (const side of [-0.036, 0.036]) {
        nails.setMatrixAt(ni++, nm.makeTranslation(x + side + (rand() - 0.5) * 0.01, deckY + 0.0005, z + (rand() - 0.5) * 0.015));
      }
    }
  }
  nails.instanceMatrix.needsUpdate = true;
  nails.receiveShadow = true;
  group.add(nails);

  return {
    group,
    glow: sea.glow,
    dent: sea.dent,
    dispose: () => disposeObject3D(group),
  };
}

export interface WaterJetOptions {
  from?: THREE.Vector3 | readonly [number, number, number];
  to?: THREE.Vector3 | readonly [number, number, number];
  streakCount?: number;
  dropCount?: number;
  mistCount?: number;
  seed?: number;
}

export interface WaterJetHandle {
  group: THREE.Group;
  update: (t: number, opts?: { from?: THREE.Vector3; to?: THREE.Vector3; frontDistance?: number; sunGain?: number }) => void;
  dispose: () => void;
}

const WATER_JET_COMMON_GLSL = `
attribute vec4 aSeed;
attribute vec4 aLook;
uniform vec3 uFrom, uTo;
uniform float uClock, uFront;
varying vec2 vP;
varying float vSeed;
varying float vLife;
vec3 jetAt(float s) {
  float far = max(distance(uFrom, uTo), 1e-4);
  return mix(uFrom, uTo, s) + vec3(0.0, 0.028 * far * 4.0 * s * (1.0 - s), 0.0);
}
void faceVel(vec3 c, vec3 move, vec2 size) {
  vec3 m = (viewMatrix * vec4(move, 0.0)).xyz;
  vec4 view = viewMatrix * vec4(c, 1.0);
  vec2 along = normalize(m.xy + vec2(1e-5, 0.0));
  view.xy += along * position.y * max(size.y * length(m.xy) / max(length(m), 1e-5), size.x) + vec2(along.y, -along.x) * position.x * size.x;
  gl_Position = projectionMatrix * view;
}
#define HIDE gl_Position = vec4(2.0, 2.0, 2.0, 1.0)
`;

function createWaterJetLayer(
  name: string,
  count: number,
  seed: number,
  look: (next: () => number) => [number, number, number, number],
  vertex: string,
  fragment: string,
  uniforms: Record<string, THREE.IUniform>,
): THREE.Mesh {
  const base = new THREE.PlaneGeometry(1, 1);
  const quad = new THREE.InstancedBufferGeometry();
  quad.index = base.index;
  quad.attributes.position = base.attributes.position;
  quad.attributes.uv = base.attributes.uv;
  quad.instanceCount = count;
  const next = createRng(seed);
  const a = new Float32Array(count * 4);
  const b = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    a.set([next(), next(), next(), next()], i * 4);
    b.set(look(next), i * 4);
  }
  quad.setAttribute("aSeed", new THREE.InstancedBufferAttribute(a, 4));
  quad.setAttribute("aLook", new THREE.InstancedBufferAttribute(b, 4));
  const mat = new THREE.ShaderMaterial({
    name,
    transparent: true,
    depthWrite: false,
    uniforms,
    vertexShader: WATER_JET_COMMON_GLSL + vertex,
    fragmentShader: `varying vec2 vP;\nvarying float vSeed;\nvarying float vLife;\nuniform float uSun;\n${CAMPFIRE_NOISE_GLSL}\n${fragment}`,
  });
  const mesh = new THREE.Mesh(quad, mat);
  mesh.name = name;
  mesh.frustumCulled = false;
  return mesh;
}

export function createWaterJet(opts: WaterJetOptions = {}): WaterJetHandle {
  const fromInit = opts.from instanceof THREE.Vector3 ? opts.from.clone() : V(...(opts.from ?? [0, 1.1, 0]));
  const toInit = opts.to instanceof THREE.Vector3 ? opts.to.clone() : V(...(opts.to ?? [0, 0.2, 6]));
  const streakCount = Math.max(16, opts.streakCount ?? 1500);
  const dropCount = Math.max(32, opts.dropCount ?? 3600);
  const mistCount = Math.max(8, opts.mistCount ?? 90);
  const seed = opts.seed ?? 5;

  const group = new THREE.Group();
  group.name = "WaterJet";
  const uniforms = {
    uFrom: { value: fromInit },
    uTo: { value: toInit },
    uClock: { value: 0 },
    uFront: { value: fromInit.distanceTo(toInit) + 1 },
    uSun: { value: 1 },
  };

  const streaks = createWaterJetLayer(
    "WaterRopes",
    streakCount,
    seed,
    (next) => [THREE.MathUtils.lerp(0.016, 0.05, next() ** 2), THREE.MathUtils.lerp(0.18, 0.62, next()), next(), next()],
    `
void main() {
  float far = max(distance(uFrom, uTo), 1e-4);
  float s = fract(aSeed.x + uClock * 21.0 / far);
  vP = position.xy * 2.0;
  vSeed = aSeed.y * 60.0;
  vLife = s;
  if (s * far > uFront) { HIDE; return; }
  vec3 way = normalize(jetAt(min(s + 0.02, 1.0)) - jetAt(max(s - 0.02, 0.0)));
  vec3 side = normalize(cross(way, vec3(0.0, 1.0, 0.0)) + vec3(1e-4, 0.0, 0.0));
  vec3 rise = cross(side, way);
  float turn = aSeed.z * 6.2832;
  float off = sqrt(aSeed.w);
  float stray = step(0.8, fract(aSeed.w * 13.7)) * smoothstep(0.1, 0.5, s);
  float wide = (0.011 + 0.085 * s * s) * off * (1.0 + 1.5 * stray);
  vec3 c = jetAt(s) + (side * cos(turn) + rise * sin(turn)) * wide;
  faceVel(c, way, vec2(aLook.x * (0.75 + 0.7 * s) * mix(0.4, 1.0, smoothstep(0.0, 0.14, s)) * (1.0 - 0.72 * stray), min(aLook.y * (1.0 - 0.6 * stray), 2.0 * s * far)));
}`,
    `
void main() {
  float edge = 1.0 - abs(vP.x);
  float end = 1.0 - vP.y * vP.y;
  float rope = cfF3(vec3(vP.x * 2.6 + vSeed, vP.y * 1.4 + vSeed, 1.0));
  float a = smoothstep(0.0, 0.55, edge) * smoothstep(0.0, 0.6, end) * smoothstep(0.24 + 0.3 * vLife, 0.64 + 0.06 * vLife, rope);
  if (a < 0.01) discard;
  vec3 c = mix(vec3(0.42, 0.52, 0.58), vec3(1.5, 1.48, 1.42), smoothstep(0.35, 0.75, rope + 0.2 * vP.x));
  gl_FragColor = vec4(c * uSun, a * mix(0.78, 0.5, vLife));
}`,
    uniforms,
  );

  const burst = `
vec3 thrown(float spread, float back) {
  float turn = aSeed.x * 6.2832;
  float lift = aSeed.y;
  vec3 way = normalize(uTo - uFrom + vec3(0.0, 0.0, 1e-4));
  vec3 side = normalize(cross(way, vec3(0.0, 1.0, 0.0)) + vec3(1e-4, 0.0, 0.0));
  vec3 rise = cross(side, way);
  return (side * cos(turn) + rise * sin(turn)) * spread * (0.35 + lift) - way * back * aSeed.z + vec3(0.0, 1.1, 0.0);
}`;

  const drops = createWaterJetLayer(
    "WaterDrops",
    dropCount,
    seed + 6,
    (next) => [THREE.MathUtils.lerp(0.0028, 0.011, next() ** 4), THREE.MathUtils.lerp(0.35, 0.8, next()), next(), next()],
    `${burst}
void main() {
  float life = aLook.y;
  float run = uClock / life + aSeed.w;
  float age = fract(run) * life;
  vP = position.xy * 2.0;
  vSeed = aSeed.y * 40.0;
  vLife = age / life;
  if (uFront < distance(uFrom, uTo)) { HIDE; return; }
  vec3 v = thrown(3.1, 2.6) * (0.6 + 0.8 * fract(aLook.z * 7.0 + floor(run) * 0.37));
  vec3 c = uTo + v * age - vec3(0.0, 4.9 * age * age, 0.0);
  if (c.y < 0.01) { HIDE; return; }
  vec3 move = v - vec3(0.0, 9.8 * age, 0.0);
  faceVel(c, move, vec2(aLook.x, aLook.x * (1.4 + length(move) * 0.55)));
}`,
    `
void main() {
  float r = length(vP);
  if (r > 1.0) discard;
  float shine = 1.0 - smoothstep(0.0, 0.5, length(vP - vec2(-0.3, 0.35)));
  gl_FragColor = vec4((vec3(0.5, 0.58, 0.6) + shine * 2.2) * uSun, (1.0 - r * r) * 0.72 * (1.0 - smoothstep(0.7, 1.0, vLife)));
}`,
    uniforms,
  );

  const mist = createWaterJetLayer(
    "WaterMist",
    mistCount,
    seed + 18,
    (next) => [THREE.MathUtils.lerp(0.12, 0.3, next()), THREE.MathUtils.lerp(0.35, 0.95, next()), next(), next()],
    `${burst}
void main() {
  float life = aLook.y;
  float run = uClock / life + aSeed.w;
  float age = fract(run) * life;
  vP = position.xy * 2.0;
  vSeed = aSeed.y * 40.0 + floor(run) * 3.1;
  vLife = age / life;
  if (uFront < distance(uFrom, uTo)) { HIDE; return; }
  vec3 v = thrown(1.9, 1.6) - vec3(0.0, 0.9, 0.0);
  vec3 c = uTo + v * (1.0 - exp(-age * 2.6)) / 2.6 * 1.3 - vec3(0.0, 0.9 * age * age, 0.0);
  vec4 view = viewMatrix * vec4(c, 1.0);
  view.xy += position.xy * aLook.x * (0.7 + 2.6 * vLife);
  gl_Position = projectionMatrix * view;
}`,
    `
void main() {
  float r = length(vP);
  float body = cfF3(vec3(vP * 1.7 + vSeed, 1.0));
  float fine = cfF3(vec3(vP * 6.5 + vSeed * 2.0, 2.0));
  float a = (1.0 - smoothstep(0.1, 1.0, r + (body - 0.5) * 1.5)) * smoothstep(0.25, 0.85, body * 0.7 + fine * 0.45);
  a *= smoothstep(0.0, 0.1, vLife) * pow(1.0 - vLife, 1.6) * 0.42;
  if (a < 0.004) discard;
  gl_FragColor = vec4(mix(vec3(0.55, 0.62, 0.66), vec3(1.5, 1.44, 1.34), clamp(body + 0.35 * vP.y, 0.0, 1.0)) * uSun, a);
}`,
    uniforms,
  );

  streaks.renderOrder = 6;
  drops.renderOrder = 7;
  mist.renderOrder = 8;
  group.add(streaks, drops, mist);

  const update: WaterJetHandle["update"] = (t, nextOpts = {}) => {
    group.visible = t > 0;
    uniforms.uClock.value = t;
    if (nextOpts.from) uniforms.uFrom.value.copy(nextOpts.from);
    if (nextOpts.to) uniforms.uTo.value.copy(nextOpts.to);
    uniforms.uFront.value = nextOpts.frontDistance ?? Math.max(0, t) * 21;
    if (nextOpts.sunGain !== undefined) uniforms.uSun.value = nextOpts.sunGain;
  };

  return {
    group,
    update,
    dispose: () => disposeObject3D(group),
  };
}

export interface GardenHoseOptions {
  radius?: number;
  segments?: number;
  sides?: number;
  bumpScale?: number;
  color?: THREE.ColorRepresentation;
  nozzleColor?: THREE.ColorRepresentation;
  spots?: readonly (THREE.Vector3 | readonly [number, number, number])[];
  aim?: THREE.Vector3 | readonly [number, number, number];
}

export interface GardenHoseHandle {
  group: THREE.Group;
  tip: THREE.Vector3;
  set: (spots: readonly (THREE.Vector3 | readonly [number, number, number])[], aim: THREE.Vector3 | readonly [number, number, number]) => void;
  dispose: () => void;
}

export function createGardenHose(opts: GardenHoseOptions = {}): GardenHoseHandle {
  const radius = Math.max(0.008, opts.radius ?? 0.03);
  const segments = Math.max(16, Math.round(opts.segments ?? 96));
  const sides = Math.max(6, Math.round(opts.sides ?? 12));

  const group = new THREE.Group();
  group.name = "GardenHose";

  const g = new THREE.BufferGeometry();
  const count = (segments + 1) * (sides + 1);
  const position = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  const normal = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  const uv = new THREE.BufferAttribute(new Float32Array(count * 2), 2);
  const index: number[] = [];
  for (let i = 0; i <= segments; i++) {
    for (let k = 0; k <= sides; k++) {
      uv.setXY(i * (sides + 1) + k, k / sides, i / segments);
      if (i === segments || k === sides) continue;
      const a = i * (sides + 1) + k;
      index.push(a, a + sides + 1, a + 1, a + 1, a + sides + 1, a + sides + 2);
    }
  }
  g.setAttribute("position", position);
  g.setAttribute("normal", normal);
  g.setAttribute("uv", uv);
  g.setIndex(index);

  const weaveCanvas = createCanvas(64, 64);
  const pen = weaveCanvas.getContext("2d");
  if (pen) {
    for (let y = 0; y < 64; y += 4) {
      for (let x = 0; x < 64; x += 4) {
        const v = Math.round(150 + 70 * ((x / 4 + y / 4) % 2) + 20 * Math.sin(x * 3.1 + y * 1.7));
        pen.fillStyle = `rgb(${v},${v},${v})`;
        pen.fillRect(x, y, 4, 4);
      }
    }
  }
  const map = new THREE.CanvasTexture(weaveCanvas as unknown as HTMLCanvasElement);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(3, 220);
  map.anisotropy = 8;
  map.needsUpdate = true;
  const ownedTextures = new Set<THREE.Texture>([map]);

  const tube = new THREE.Mesh(
    g,
    new THREE.MeshStandardMaterial({
      name: "HoseCanvas",
      color: opts.color ?? "#b3241a",
      map,
      bumpMap: map,
      bumpScale: opts.bumpScale ?? 0.008,
      roughness: 0.78,
    }),
  );
  tube.castShadow = tube.receiveShadow = true;
  tube.frustumCulled = false;

  const nozzle = new THREE.Group();
  nozzle.name = "Nozzle";
  const brass = pbrMetal({ color: opts.nozzleColor ?? "#b98a3e", metalness: 0.92, roughness: 0.32, resolution: 128 });
  const rubber = pbrRubber({ color: "#282a2e", roughness: 0.72, resolution: 128 });
  const addLathe = (points: readonly (readonly [number, number])[], material: THREE.Material) => {
    const m = new THREE.Mesh(
      new THREE.LatheGeometry(
        points.map(([r, y]) => new THREE.Vector2(r, y)),
        20,
      ).rotateX(Math.PI / 2),
      material,
    );
    m.castShadow = m.receiveShadow = true;
    nozzle.add(m);
  };
  addLathe(
    [
      [radius, -0.02],
      [radius * 1.23, -0.015],
      [radius * 1.23, 0.035],
      [radius * 1.03, 0.04],
    ],
    brass,
  );
  addLathe(
    [
      [radius * 1.03, 0.04],
      [radius * 1.13, 0.05],
      [radius * 1.13, 0.17],
      [radius * 0.93, 0.18],
    ],
    rubber,
  );
  addLathe(
    [
      [radius * 0.93, 0.18],
      [radius, 0.19],
      [radius * 0.73, 0.27],
      [radius * 0.56, 0.33],
      [radius * 0.7, 0.335],
      [radius * 0.7, 0.35],
      [radius * 0.43, 0.35],
      [radius * 0.4, 0.3],
    ],
    brass,
  );
  group.add(tube, nozzle);

  const tip = new THREE.Vector3();
  const pVec = new THREE.Vector3();
  const nVec = new THREE.Vector3();

  const set: GardenHoseHandle["set"] = (spots, aim) => {
    const pts = spots.map((s) => (s instanceof THREE.Vector3 ? s.clone() : V(s[0], s[1], s[2])));
    if (pts.length < 2) throw new Error("createGardenHose.set requires at least 2 control points");
    const aimVec = aim instanceof THREE.Vector3 ? aim.clone() : V(aim[0], aim[1], aim[2]);
    const end = pts.at(-1)!;
    const way = aimVec.clone().sub(end);
    if (way.lengthSq() < 1e-8) way.set(0, 0, 1);
    else way.normalize();
    const line = new THREE.CatmullRomCurve3(
      [...pts.slice(0, -1), end.clone().addScaledVector(way, -0.14), end],
      false,
      "centripetal",
    );
    const frames = line.computeFrenetFrames(segments, false);
    for (let i = 0; i <= segments; i++) {
      line.getPointAt(i / segments, pVec);
      for (let k = 0; k <= sides; k++) {
        const a = (k / sides) * Math.PI * 2;
        nVec.copy(frames.normals[i]!).multiplyScalar(Math.cos(a)).addScaledVector(frames.binormals[i]!, Math.sin(a));
        const at = i * (sides + 1) + k;
        normal.setXYZ(at, nVec.x, nVec.y, nVec.z);
        position.setXYZ(at, pVec.x + nVec.x * radius, pVec.y + nVec.y * radius, pVec.z + nVec.z * radius);
      }
    }
    position.needsUpdate = true;
    normal.needsUpdate = true;
    g.computeBoundingBox();
    g.computeBoundingSphere();
    nozzle.position.copy(end);
    nozzle.lookAt(aimVec);
    tip.copy(end).addScaledVector(way, 0.35);
  };

  set(opts.spots ?? [V(0, 0.03, -2), V(0, 0.08, -1), V(0, 0.9, 0)], opts.aim ?? V(0, 0.9, 2));

  return {
    group,
    tip,
    set,
    dispose: () => disposeObject3D(group, ownedTextures),
  };
}

export interface HideHutOptions {
  radius?: number;
  height?: number;
  seed?: number;
  detail?: "high" | "standard";
  leatherColor?: THREE.ColorRepresentation;
  barkColor?: THREE.ColorRepresentation;
  leatherMaterial?: THREE.Material;
  barkMaterial?: THREE.Material;
}

export interface HideHutHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createHideHut(opts: HideHutOptions = {}): HideHutHandle {
  const hutWide = Math.max(1.0, opts.radius ?? 2.05);
  const hutTall = Math.max(1.0, opts.height ?? 2.2);
  const doorHalf = hutWide * (0.56 / 2.05);
  const doorTall = hutTall * (1.38 / 2.2);
  const seed = opts.seed ?? 41;
  const highDetail = opts.detail === "high";

  const doorWay = (x: number, y: number, z: number) => {
    if (z < 0) return 2;
    const u = Math.min(1, Math.max(0, y / doorTall));
    return Math.max(Math.abs(x) / (doorHalf * Math.sqrt(Math.max(0, 1 - u ** 2.4)) + 0.02), y / doorTall);
  };

  const group = new THREE.Group();
  group.name = "HideHut";

  const uDoorHalf = { value: doorHalf };
  const uDoorTall = { value: doorTall };
  const uHutTall = { value: hutTall };
  const leather = opts.leatherMaterial
    ? cloneBorrowedMaterial(opts.leatherMaterial)
    : pbrLeather({
        color: opts.leatherColor ?? "#6b482e",
        roughness: 0.72,
        side: THREE.DoubleSide,
        resolution: 256,
        seed,
      });
  leather.name = "StitchedHides";
  leather.side = THREE.DoubleSide;
  if ("metalness" in leather && typeof leather.metalness === "number") leather.metalness = 0;
  addMaterialHook(leather, {
    id: `stitched-hides-${seed}`,
    key: "stitched-hides",
    uniforms: { uDoorHalf, uDoorTall, uHutTall },
    onBeforeCompile: (shader) => {
      shader.vertexShader = swapGlsl(
        swapGlsl(shader.vertexShader, "#include <common>", "#include <common>\nvarying vec3 vHide;"),
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvHide = position;",
      );
      let f = swapGlsl(
        shader.fragmentShader,
        "#include <common>",
        `#include <common>
varying vec3 vHide;
uniform float uDoorHalf;
uniform float uDoorTall;
uniform float uHutTall;
${CAMPFIRE_NOISE_GLSL}
vec2 hHash(vec2 p) { return vec2(fsHash12(p), fsHash12(p + 17.3)); }
float doorMask(vec3 p) {
  if (p.z < 0.0) return 2.0;
  float u = clamp(p.y / uDoorTall, 0.0, 1.0);
  return max(abs(p.x) / (uDoorHalf * sqrt(max(0.0, 1.0 - pow(u, 2.4))) + 0.02), p.y / uDoorTall);
}
vec3 skins(vec2 p, out vec2 whose) {
  vec2 cell = floor(p);
  vec2 f = fract(p);
  float first = 9.0, second = 9.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(float(x), float(y));
    float d = length(o + 0.15 + 0.7 * hHash(cell + o) - f);
    if (d < first) { second = first; first = d; whose = cell + o; } else if (d < second) second = d;
  }
  return vec3(first, second - first, floor(fsHash12(whose + 3.0) * 12.0) / 11.0);
}`,
      );
      f = swapGlsl(
        f,
        "#include <map_fragment>",
        `#include <map_fragment>
if (doorMask(vHide) < 1.0) discard;
vec2 wrap = normalize(vHide.xz + 1e-4) * acos(clamp(vHide.y / uHutTall, 0.0, 1.0)) * 2.5;
vec2 whose;
vec3 skin = skins(wrap + 0.16 * vec2(cfF3(vec3(wrap * 3.0, 0.0)), cfF3(vec3(wrap * 3.0 + 9.0, 0.0))), whose);
float mottle = cfF3(vec3(wrap * 4.3 + 7.0 * whose, 1.0));
vec3 tone = mix(vec3(0.26, 0.145, 0.078), vec3(0.5, 0.34, 0.2), skin.z);
tone = mix(tone, vec3(0.13, 0.078, 0.048), smoothstep(0.5, 0.78, mottle) * 0.75);
tone *= 0.72 + 0.5 * cfF3(vec3(wrap * 17.0, 2.0));
float seam = 1.0 - smoothstep(0.0, 0.035, skin.y);
tone *= 1.0 - 0.62 * seam;
float grime = 1.0 - smoothstep(0.0, 0.75, vHide.y + cfF3(vec3(wrap * 5.0, 3.0)) * 0.4);
tone = mix(tone, vec3(0.07, 0.05, 0.036), grime * 0.6);
diffuseColor.rgb = tone * mix(vec3(1.0), diffuseColor.rgb * 5.0, 0.15);
if (!gl_FrontFacing) diffuseColor.rgb *= 0.28;`,
      );
      shader.fragmentShader = f;
    },
  });

  const bone = new THREE.MeshStandardMaterial({ name: "OldBone", color: "#cbbba0", roughness: 0.58 });
  addMaterialHook(bone, {
    id: `old-bone-${seed}`,
    key: "old-bone",
    onBeforeCompile: (shader) => {
      shader.vertexShader = swapGlsl(
        swapGlsl(shader.vertexShader, "#include <common>", "#include <common>\nvarying vec2 vBone;"),
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvBone = uv;",
      );
      let f = swapGlsl(
        shader.fragmentShader,
        "#include <common>",
        `#include <common>\nvarying vec2 vBone;\n${CAMPFIRE_NOISE_GLSL}`,
      );
      f = swapGlsl(
        f,
        "#include <map_fragment>",
        `float streak = cfF3(vec3(vBone.x * 9.0, vBone.y * 2.2, 0.0));
float crack = 1.0 - smoothstep(0.0, 0.06, abs(cfF3(vec3(vBone.x * 14.0, vBone.y * 1.3 + 4.0, 0.0)) - 0.5));
diffuseColor.rgb *= mix(vec3(0.5, 0.4, 0.3), vec3(1.08, 1.04, 0.96), smoothstep(0.25, 0.7, streak));
diffuseColor.rgb *= 1.0 - 0.45 * crack;`,
      );
      shader.fragmentShader = f;
    },
  });

  const bark =
    opts.barkMaterial ?? pbrWood({ color: opts.barkColor ?? "#4e392a", roughness: 0.88, resolution: 256, seed });

  const cols = highDetail ? 200 : 100;
  const rows = highDetail ? 110 : 56;
  const domeGeo = new THREE.PlaneGeometry(1, 1, cols, rows);
  const dp = domeGeo.getAttribute("position") as THREE.BufferAttribute;
  const duv = domeGeo.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < dp.count; i++) {
    const a = duv.getX(i) * Math.PI * 2 + Math.PI;
    const h = duv.getY(i);
    const rib = Math.abs(Math.sin(a * 6 + 0.4));
    const side = Math.cos((h * Math.PI) / 2) ** 0.88;
    const sag = 0.06 * (1 - rib ** 3) * THREE.MathUtils.smoothstep(h, 0, 0.3) * (1 - THREE.MathUtils.smoothstep(h, 0.75, 1));
    const wrinkle =
      0.05 * fbmJs(Math.sin(a) * 3, h * 2.4 + Math.cos(a) * 3, 4) +
      0.018 * fbmJs(Math.sin(a) * 14, h * 5 + Math.cos(a) * 14, 3);
    const r = hutWide * side - sag + wrinkle * Math.min(1, side * 2);
    dp.setXYZ(
      i,
      Math.sin(a) * r,
      highDetail
        ? hutTall * Math.sin((h * Math.PI) / 2) ** 0.92 + wrinkle * 0.5
        : Math.max(0, hutTall * Math.sin((h * Math.PI) / 2) ** 0.92 + wrinkle * 0.5),
      Math.cos(a) * r,
    );
    const down = (1 - h) * 6.2;
    duv.setXY(i, Math.sin(a) * down, Math.cos(a) * down);
  }
  const domeIdx = domeGeo.getIndex()!;
  const kept: number[] = [];
  for (let i = 0; i < domeIdx.count; i += 3) {
    const tri = [0, 1, 2].map((k) => domeIdx.getX(i + k)!);
    if (tri.some((v) => doorWay(dp.getX(v), dp.getY(v), dp.getZ(v)) > 0.9)) kept.push(...tri);
  }
  domeGeo.setIndex(kept);
  domeGeo.computeVertexNormals();
  group.add(new THREE.Mesh(domeGeo, leather));

  const sScaleW = hutWide / 2.05;
  const sScaleH = hutTall / 2.2;
  const addGeo = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
    const m = new THREE.Mesh(geo, mat);
    group.add(m);
    return m;
  };
  const rimLeather = opts.leatherMaterial
    ? cloneBorrowedMaterial(opts.leatherMaterial)
    : pbrLeather({
        color: opts.leatherColor ?? "#6b482e",
        roughness: 0.72,
        side: THREE.DoubleSide,
        resolution: 256,
        seed,
      });
  rimLeather.name = "DoorRim";
  rimLeather.side = THREE.DoubleSide;

  for (const s of [-1, 1] as const) {
    addGeo(
      createBentLogGeometry(
        [
          V(s * 0.72 * sScaleW, highDetail ? -0.1 * sScaleH : 0, 2.02 * sScaleW),
          V(s * 0.68 * sScaleW, 0.45 * sScaleH, 2.08 * sScaleW),
          V(s * 0.52 * sScaleW, 1.0 * sScaleH, 1.92 * sScaleW),
          V(s * 0.27 * sScaleW, 1.5 * sScaleH, 1.6 * sScaleW),
          V(s * -0.05 * sScaleW, 1.86 * sScaleH, 1.26 * sScaleW),
        ],
        0.078,
        0.026,
        3 + s,
        highDetail ? 18 : 14,
        0.07,
        highDetail,
      ),
      bone,
    );
    const rim = Array.from({ length: 15 }, (_, i) => {
      const y = doorTall * Math.sin((i / 14) * (Math.PI / 2));
      const x = doorHalf * Math.sqrt(Math.max(0, 1 - (y / doorTall) ** 2.4)) + 0.02;
      const r = hutWide * Math.max(0.02, 1 - (y / hutTall) ** (2 / 0.92)) ** 0.44;
      const rimY = highDetail ? y - 0.04 : Math.max(0, y - 0.04);
      return V(s * (i === 14 ? (highDetail ? -0.05 * sScaleW : 0) : x), rimY, Math.sqrt(Math.max(0, r * r - x * x)) + 0.01);
    });
    addGeo(createBentLogGeometry(rim, 0.05, 0.045, 7 + s, highDetail ? 14 : 10, highDetail ? 0.1 : 0.2, highDetail), rimLeather);
  }

  const next = highDetail ? createLcgRng(seed) : createRng(seed);
  const stick = (from: THREE.Vector3, to: THREE.Vector3, r: number, m: THREE.Material) => {
    const mid = from.clone().lerp(to, 0.5).add(V((next() - 0.5) * 0.05, (next() - 0.5) * 0.04, (next() - 0.5) * 0.05));
    addGeo(createBentLogGeometry([from, mid, to], r, r * 0.8, next() * 30, highDetail ? 10 : 8, 0.2, highDetail), m);
  };
  const kMax = highDetail ? 11 : 8;
  const angleStep = highDetail ? 0.16 : 0.22;
  for (const s of [-1, 1] as const) {
    for (let k = 0; k < kMax; k++) {
      const rowsMax = highDetail ? 7 - Math.floor(k / 4) - (k % 2) : 5 - Math.floor(k / 3);
      for (let row = 0; row < rowsMax; row++) {
        const a = s * (0.58 + k * angleStep + (next() - 0.5) * 0.05);
        const y = 0.06 + row * (highDetail ? 0.105 : 0.11);
        const near = hutWide * Math.cos(Math.asin(Math.min(1, y / hutTall))) ** 0.88 - 0.1;
        const way = V(Math.sin(a), 0, Math.cos(a));
        const turn = V(way.z, 0, -way.x).multiplyScalar((next() - 0.5) * 0.14);
        const stickEndY = highDetail ? y + (next() - 0.35) * 0.05 : Math.max(0.03, y + (next() - 0.35) * 0.05);
        stick(
          way.clone().multiplyScalar(near).setY(y),
          way.clone().multiplyScalar(near + 0.46 + 0.3 * next()).add(turn).setY(stickEndY),
          (highDetail ? 0.04 : 0.038) + (highDetail ? 0.018 : 0.016) * next(),
          next() < 0.3 ? bone : bark,
        );
      }
    }
    const longPoles = highDetail ? 7 : 5;
    for (let k = 0; k < longPoles; k++) {
      const a = s * (0.55 + k * (highDetail ? 0.23 : 0.32));
      const way = V(Math.sin(a), 0, Math.cos(a));
      stick(
        way.clone().multiplyScalar((highDetail ? 3.2 * sScaleW : hutWide * 1.45) + (highDetail ? 0.3 : 0.2) * next()).setY(highDetail ? -0.06 * sScaleH : 0),
        way.clone().multiplyScalar((highDetail ? 1.2 * sScaleW : hutWide * 0.6) + (highDetail ? 0.2 : 0.15) * next()).setY((highDetail ? 1.86 * sScaleH : hutTall * 0.84) + (highDetail ? 0.12 : 0.1) * next()),
        (highDetail ? 0.04 : 0.038) + 0.012 * next(),
        k % 3 === 1 ? bark : bone,
      );
    }
  }
  for (let i = 0; i < 6; i++) {
    const a = next() * 6.28;
    stick(
      V(-Math.sin(a) * 0.3 * sScaleW, hutTall - 0.08, -Math.cos(a) * 0.3 * sScaleW),
      V(Math.sin(a) * 0.55 * sScaleW, hutTall + 0.2 + 0.12 * next(), Math.cos(a) * 0.55 * sScaleW),
      0.022,
      bark,
    );
  }

  return {
    group: shadowed(group),
    dispose: () =>
      disposeObject3D(group, opts.barkMaterial ? { skipMaterials: [opts.barkMaterial] } : undefined),
  };
}

function createPaintedCanvasTex(
  width: number,
  height: number,
  srgb: boolean,
  draw: (g: CanvasRenderingContext2D) => void,
): THREE.CanvasTexture {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (ctx) draw(ctx);
  const t = new THREE.CanvasTexture(canvas as unknown as HTMLCanvasElement);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

const WEAVE_THREAD = 8;
function paintWeave(g: CanvasRenderingContext2D, shade: (light: number) => string): void {
  for (let y = 0; y < 256; y += WEAVE_THREAD) {
    for (let x = 0; x < 128; x += WEAVE_THREAD) {
      const over = (x / WEAVE_THREAD + y / WEAVE_THREAD) % 4 < 2;
      for (let k = 0; k < WEAVE_THREAD; k++) {
        const round = Math.sin(((k + 0.5) / WEAVE_THREAD) * Math.PI);
        g.fillStyle = shade((over ? 0.55 : 0.28) + 0.45 * round);
        if (over) g.fillRect(x + k, y, 1, WEAVE_THREAD);
        else g.fillRect(x, y + k, WEAVE_THREAD, 1);
      }
    }
  }
}

export interface WebbingOptions {
  color?: THREE.ColorRepresentation;
  length?: number;
  width?: number;
  thickness?: number;
}

export interface WebbingHandle {
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  dispose: () => void;
}

export function createWebbingMaterial(
  color: THREE.ColorRepresentation = "#5d6138",
  ownedTextures?: Set<THREE.Texture>,
): THREE.MeshStandardMaterial {
  const base = new THREE.Color(color);
  const map = createPaintedCanvasTex(128, 256, true, (g) => {
    paintWeave(g, (l) => `#${base.clone().multiplyScalar(0.55 + 0.6 * l).getHexString()}`);
    g.fillStyle = `#${base.clone().multiplyScalar(0.3).getHexString()}`;
    g.globalAlpha = 0.75;
    for (const x of [0, 120]) g.fillRect(x, 0, 8, 256);
    g.globalAlpha = 1;
    g.fillStyle = "#e9dcc0";
    for (const x of [18, 106]) {
      for (let y = 0; y < 256; y += 16) g.fillRect(x, y, 4, 10);
    }
  });
  const bump = createPaintedCanvasTex(128, 256, false, (g) => {
    paintWeave(g, (l) => `rgb(${Math.round(l * 255)},${Math.round(l * 255)},${Math.round(l * 255)})`);
    g.fillStyle = "#ffffff";
    for (const x of [18, 106]) {
      for (let y = 0; y < 256; y += 16) g.fillRect(x, y, 4, 10);
    }
  });
  map.userData.owned = true;
  bump.userData.owned = true;
  ownedTextures?.add(map);
  ownedTextures?.add(bump);
  return new THREE.MeshStandardMaterial({
    name: "StrapWebbing",
    map,
    bumpMap: bump,
    bumpScale: 0.008,
    roughness: 0.82,
    side: THREE.DoubleSide,
  });
}

export function createWebbing(opts: WebbingOptions = {}): WebbingHandle {
  const length = Math.max(0.05, opts.length ?? 1.0);
  const width = Math.max(0.01, opts.width ?? 0.045);
  const thickness = Math.max(0.002, opts.thickness ?? 0.004);
  const owned = new Set<THREE.Texture>();
  const material = createWebbingMaterial(opts.color ?? "#5d6138", owned);
  const geo = new THREE.BoxGeometry(width, thickness, length);
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = "WebbingStrap";
  mesh.position.y = thickness * 0.5;
  mesh.castShadow = mesh.receiveShadow = true;
  return {
    mesh,
    material,
    dispose: () => {
      geo.dispose();
      material.dispose();
      for (const t of owned) t.dispose();
    },
  };
}

export interface RopeOptions {
  points?: readonly (THREE.Vector3 | readonly [number, number, number])[];
  radius?: number;
  turns?: number;
  color?: THREE.ColorRepresentation;
  name?: string;
}

export interface RopeHandle {
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  dispose: () => void;
}

export function createRopeMaterial(
  color: THREE.ColorRepresentation = "#7a7058",
  turns = 12,
  name = "TwistedRope",
  ownedTextures?: Set<THREE.Texture>,
): THREE.MeshStandardMaterial {
  const base = new THREE.Color(color);
  const twist = (shade: (light: number, grain: number) => string) => (g: CanvasRenderingContext2D) => {
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        const lay = (((x + y) / 64) * 3) % 1;
        const grain = Math.abs(Math.sin(x * 12.9 + y * 78.2) * 437.5) % 1;
        g.fillStyle = shade(Math.sin(lay * Math.PI) ** 0.7, grain);
        g.fillRect(x, y, 1, 1);
      }
    }
  };
  const map = createPaintedCanvasTex(64, 64, true, twist((l, n) => `#${base.clone().multiplyScalar(0.28 + 0.75 * l + 0.2 * (n - 0.5)).getHexString()}`));
  const bump = createPaintedCanvasTex(64, 64, false, twist((l, n) => {
    const v = Math.round((l * 0.9 + n * 0.1) * 255);
    return `rgb(${v},${v},${v})`;
  }));
  map.repeat.set(1, turns);
  bump.repeat.set(1, turns);
  map.userData.owned = true;
  bump.userData.owned = true;
  ownedTextures?.add(map);
  ownedTextures?.add(bump);
  return new THREE.MeshStandardMaterial({
    name,
    map,
    bumpMap: bump,
    bumpScale: 0.01,
    roughness: 0.92,
  });
}

export function createRope(opts: RopeOptions = {}): RopeHandle {
  const pts = (opts.points && opts.points.length >= 2
    ? opts.points
    : [
        [0, 0.02, -0.5],
        [0.12, 0.01, 0],
        [0, 0.02, 0.5],
      ]
  ).map((p) => (p instanceof THREE.Vector3 ? p.clone() : V(p[0], p[1], p[2])));
  const radius = Math.max(0.002, opts.radius ?? 0.012);
  const curve = new THREE.CatmullRomCurve3(pts, false, "centripetal");
  const len = curve.getLength();
  const turns = opts.turns ?? Math.max(4, Math.round(len * 18));
  const owned = new Set<THREE.Texture>();
  const material = createRopeMaterial(opts.color ?? "#8a785c", turns, opts.name ?? "Rope", owned);
  const geo = new THREE.TubeGeometry(curve, Math.max(16, Math.round(len * 32)), radius, 10);
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = opts.name ?? "Rope";
  mesh.castShadow = mesh.receiveShadow = true;
  return {
    mesh,
    material,
    dispose: () => {
      geo.dispose();
      material.dispose();
      for (const t of owned) t.dispose();
    },
  };
}

export interface CaptureNetPose {
  open: number;
  hang: number;
}

export interface CaptureNetOptions {
  length?: number;
  width?: number;
  spreadWidth?: number;
  alongCount?: number;
  aroundCount?: number;
  webbingColor?: THREE.ColorRepresentation;
  borderColor?: THREE.ColorRepresentation;
}

export interface CaptureNetHandle {
  group: THREE.Group;
  corners: readonly [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
  pose: (state: CaptureNetPose) => void;
  edge: (side: -1 | 1, along: number, out?: THREE.Vector3, inset?: number) => THREE.Vector3;
  dispose: () => void;
}

export function createCaptureNet(opts: CaptureNetOptions = {}): CaptureNetHandle {
  const alongN = Math.max(8, Math.round(opts.alongCount ?? 30));
  const aroundN = Math.max(6, Math.round(opts.aroundCount ?? 22));
  const length = Math.max(0.8, opts.length ?? 2.7);
  const widthBase = Math.max(0.8, opts.width ?? 2.95);
  const spreadWidth = Math.max(widthBase * 0.8, opts.spreadWidth ?? 2.7);

  const group = new THREE.Group();
  group.name = "CaptureNet";
  const ownedTextures = new Set<THREE.Texture>();

  const nodes: THREE.Vector3[] = [];
  for (let i = 0; i <= alongN; i++) {
    for (let j = 0; j <= aroundN; j++) nodes.push(new THREE.Vector3());
  }
  const id = (i: number, j: number) => i * (aroundN + 1) + j;
  const links: [number, number][] = [];
  const border: [number, number][] = [];
  const tied: number[] = [];
  const rim: number[] = [];

  for (let i = 0; i < alongN; i++) {
    for (let j = 0; j < aroundN; j++) {
      if ((i + j) % 2 === 0) links.push([id(i, j), id(i + 1, j + 1)]);
      else links.push([id(i, j + 1), id(i + 1, j)]);
    }
  }
  for (let i = 0; i < alongN; i++) border.push([id(i, 0), id(i + 1, 0)], [id(i, aroundN), id(i + 1, aroundN)]);
  for (let j = 0; j < aroundN; j++) border.push([id(0, j), id(0, j + 1)], [id(alongN, j), id(alongN, j + 1)]);
  for (let i = 0; i <= alongN; i++) {
    for (let j = i % 2; j <= aroundN; j += 2) tied.push(id(i, j));
  }
  for (let j = 0; j <= aroundN; j++) rim.push(id(0, j), id(alongN, j));
  for (let i = 1; i < alongN; i++) rim.push(id(i, 0), id(i, aroundN));

  const strandGeo = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);
  const knotGeo = new THREE.SphereGeometry(1, 8, 6);
  const webMat = createRopeMaterial(opts.webbingColor ?? "#5d6138", 3, "NetWebbing", ownedTextures);
  const cordMat = createRopeMaterial(opts.borderColor ?? "#4a4b2c", 1, "NetBorderRope", ownedTextures);

  const strands = new THREE.InstancedMesh(strandGeo, webMat, links.length);
  const rope = new THREE.InstancedMesh(strandGeo, cordMat, border.length);
  const knots = new THREE.InstancedMesh(knotGeo, webMat, tied.length);
  const bends = new THREE.InstancedMesh(knotGeo, cordMat, rim.length);
  for (const m of [strands, rope, knots, bends]) {
    m.castShadow = m.receiveShadow = true;
    m.frustumCulled = false;
    group.add(m);
  }

  const corners: [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3] = [
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
  ];

  const up = new THREE.Vector3(0, 1, 0);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const d = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const scl = new THREE.Vector3();

  const pose = ({ open, hang }: CaptureNetPose) => {
    const floor = 0.028;
    const radius = THREE.MathUtils.lerp(THREE.MathUtils.lerp(0.45, 0.6, open), 0.45, hang);
    const width = THREE.MathUtils.lerp(widthBase, spreadWidth, THREE.MathUtils.smoothstep(open, 0, 0.45));
    for (let i = 0; i <= alongN; i++) {
      const v = i / alongN - 0.5;
      const end = Math.abs(v) * 2;
      for (let j = 0; j <= aroundN; j++) {
        const u = j / aroundN - 0.5;
        const s = u * width * (1 - 0.06 * end * end * (1 - open));
        const side = Math.sign(s);
        const flat = 0.3;
        const run = Math.max(0, Math.abs(s) - flat);
        const bend = 1 - THREE.MathUtils.smoothstep(open, 0.45, 1);
        const k = (bend * (1 + 0.05 * Math.sin(v * 5))) / radius;
        let x: number;
        let y: number;
        if (k < 0.02) {
          x = flat + run;
          y = 0;
        } else {
          const a = Math.min(run * k, 2.75);
          x = flat + Math.sin(a) / k;
          y = (1 - Math.cos(a)) / k + Math.max(0, run - a / k) * 0.2;
        }
        const ripple =
          open * 0.03 * Math.max(0, Math.sin(u * 23 + v * 9) * Math.cos(v * 17 - u * 7)) * Math.min(1, run * 3);
        const belly = hang * -0.16 * Math.cos(v * Math.PI) * Math.cos(Math.min(Math.abs(u) * 4, 1.57));
        nodes[id(i, j)]!.set(
          Math.min(Math.abs(s), flat) === Math.abs(s) ? s : side * x,
          Math.max(0.01, floor + y + ripple + belly),
          v * length,
        );
      }
    }

    const lay = (mesh: THREE.InstancedMesh, pairs: [number, number][], r: number) => {
      pairs.forEach(([a, b], idx) => {
        const pa = nodes[a]!;
        const pb = nodes[b]!;
        d.subVectors(pb, pa);
        const l = Math.max(1e-5, d.length());
        q.setFromUnitVectors(up, d.divideScalar(l));
        mid.lerpVectors(pa, pb, 0.5);
        scl.set(r, l * 1.02, r);
        mesh.setMatrixAt(idx, m.compose(mid, q, scl));
      });
      mesh.instanceMatrix.needsUpdate = true;
    };
    lay(strands, links, 0.0062);
    lay(rope, border, 0.0135);
    scl.set(0.0105, 0.0085, 0.0105);
    q.identity();
    tied.forEach((n, idx) => knots.setMatrixAt(idx, m.compose(nodes[n]!, q, scl)));
    scl.setScalar(0.0134);
    rim.forEach((n, idx) => bends.setMatrixAt(idx, m.compose(nodes[n]!, q, scl)));
    knots.instanceMatrix.needsUpdate = true;
    bends.instanceMatrix.needsUpdate = true;

    const at = (i: number, j: number) => nodes[id(i, j)]!;
    corners[0].copy(at(Math.min(3, alongN), 0));
    corners[1].copy(at(Math.min(3, alongN), aroundN));
    corners[2].copy(at(Math.max(0, alongN - 3), 0));
    corners[3].copy(at(Math.max(0, alongN - 3), aroundN));
  };

  pose({ open: 1, hang: 0 });

  const edge: CaptureNetHandle["edge"] = (side, along, out = new THREE.Vector3(), inset = 3) => {
    const place = THREE.MathUtils.clamp(along, 0, 1) * alongN;
    const i = Math.min(alongN - 1, Math.floor(place));
    const col = side < 0 ? Math.min(aroundN, inset) : Math.max(0, aroundN - inset);
    return out.lerpVectors(nodes[id(i, col)]!, nodes[id(i + 1, col)]!, place - i).applyMatrix4(group.matrixWorld);
  };

  return {
    group,
    corners,
    pose,
    edge,
    dispose: () => disposeObject3D(group, ownedTextures),
  };
}

export interface TrackerTagOptions {
  collarRadius?: number;
  bandWidth?: number;
  strapColor?: THREE.ColorRepresentation;
  caseColor?: THREE.ColorRepresentation;
  ledOn?: boolean;
}

export interface TrackerTagHandle {
  group: THREE.Group;
  setLed: (on: boolean) => void;
  dispose: () => void;
}

export function createTrackerTag(opts: TrackerTagOptions = {}): TrackerTagHandle {
  const ring = 48;
  const r = Math.max(0.06, opts.collarRadius ?? 0.16);
  const band = Math.max(0.025, opts.bandWidth ?? 0.052);
  const ownedTextures = new Set<THREE.Texture>();

  const pos: number[] = [];
  const index: number[] = [];
  const point = (i: number, out: number, z: number) => {
    const a = (i / ring) * Math.PI * 2;
    const rad = r + out;
    return [Math.cos(a) * rad, Math.sin(a) * rad + r + 0.011, z] as const;
  };
  for (let i = 0; i <= ring; i++) {
    pos.push(
      ...point(i, 0, -band / 2),
      ...point(i, 0.009, -band / 2),
      ...point(i, 0.009, band / 2),
      ...point(i, 0, band / 2),
    );
    if (i === ring) break;
    const a = i * 4;
    for (const [p, q] of [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 0],
    ] as const) {
      index.push(a + p, a + q, a + 4 + p, a + q, a + 4 + q, a + 4 + p);
    }
  }
  const strapRaw = new THREE.BufferGeometry();
  strapRaw.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  strapRaw.setIndex(index);
  strapRaw.computeVertexNormals();
  const strapGeo = strapRaw.toNonIndexed();
  strapRaw.dispose();

  const weaveCanvas = createCanvas(64, 64);
  const c = weaveCanvas.getContext("2d");
  if (c) {
    c.fillStyle = "#808080";
    c.fillRect(0, 0, 64, 64);
    for (let y = 0; y < 64; y += 4) {
      for (let x = 0; x < 64; x += 4) {
        c.fillStyle = (x + y) % 8 ? "#5c5c5c" : "#b4b4b4";
        c.fillRect(x, y, 3, 3);
      }
    }
  }
  const weave = new THREE.CanvasTexture(weaveCanvas as unknown as HTMLCanvasElement);
  weave.wrapS = weave.wrapT = THREE.RepeatWrapping;
  weave.needsUpdate = true;
  ownedTextures.add(weave);

  const sp = strapGeo.getAttribute("position") as THREE.BufferAttribute;
  const uv = new Float32Array(sp.count * 2);
  for (let i = 0; i < sp.count; i++) {
    uv[i * 2] = Math.atan2(sp.getY(i) - (r + 0.011), sp.getX(i)) * 9;
    uv[i * 2 + 1] = sp.getZ(i) * 34;
  }
  strapGeo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));

  const webbingMat = new THREE.MeshStandardMaterial({
    name: "TrackerStrap",
    color: opts.strapColor ?? "#2c2e26",
    roughness: 0.78,
    bumpMap: weave,
    bumpScale: 0.006,
    side: THREE.DoubleSide,
  });
  const rubberMat = pbrRubber({ color: opts.caseColor ?? "#282b2e", roughness: 0.45, resolution: 128 });
  const plateMat = pbrPaintedMetal({ color: "#32362e", roughness: 0.58, resolution: 128 });
  const steelMat = pbrMetal({ color: "#b9bbb8", roughness: 0.28, metalness: 0.92, resolution: 128 });

  const group = new THREE.Group();
  group.name = "TrackerTag";
  group.add(new THREE.Mesh(strapGeo, webbingMat));

  const unit = new THREE.Group();
  unit.position.set(0, r * 2 + 0.02, 0);
  const addPart = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, rx = 0) => {
    const o = new THREE.Mesh(geo, mat);
    o.position.set(x, y, z);
    o.rotation.x = rx;
    unit.add(o);
    return o;
  };
  addPart(new RoundedBoxGeometry(0.16, 0.014, 0.13, 2, 0.006), plateMat, 0, 0.007, 0);
  addPart(new RoundedBoxGeometry(0.1, 0.044, 0.115, 3, 0.015), rubberMat, 0, 0.036, 0);
  addPart(new RoundedBoxGeometry(0.078, 0.01, 0.092, 2, 0.005), rubberMat, 0, 0.06, 0);
  for (const x of [-0.066, 0.066]) {
    for (const z of [-0.046, 0.046]) {
      addPart(new THREE.CylinderGeometry(0.0055, 0.0055, 0.006, 6), steelMat, x, 0.016, z);
    }
  }
  addPart(new THREE.CylinderGeometry(0.006, 0.0085, 0.026, 10), rubberMat, 0, 0.07, -0.04, -0.5);
  const whip = addPart(new THREE.CylinderGeometry(0.0015, 0.0024, 0.21, 8), rubberMat, 0, 0.17, -0.095, -0.5);
  whip.name = "TrackerAntenna";
  addPart(new THREE.SphereGeometry(0.0038, 8, 6), rubberMat, 0, 0.265, -0.147);

  const lampMat = new THREE.MeshStandardMaterial({
    name: "TrackerLamp",
    color: "#381210",
    emissive: "#ff2a12",
    emissiveIntensity: opts.ledOn ?? true ? 2.2 : 0,
  });
  const lamp = addPart(new THREE.SphereGeometry(0.0036, 8, 6), lampMat, 0.026, 0.066, 0.026);
  lamp.name = "TrackerLamp";
  group.add(unit);

  for (const side of [0.06, 0.44]) {
    const i = Math.round(side * ring);
    const [bx, by, bz] = point(i, 0.011, 0);
    const buckle = new THREE.Group();
    const wide = band + 0.016;
    for (const [w, h, ox, oy] of [
      [0.005, 0.042, 0, wide / 2],
      [0.005, 0.042, 0, -wide / 2],
      [wide, 0.005, 0.019, 0],
      [wide, 0.005, -0.019, 0],
    ] as const) {
      const bar = new THREE.Mesh(
        new RoundedBoxGeometry(h > w ? h : w, 0.005, h > w ? w : h, 2, 0.0014),
        steelMat,
      );
      bar.position.set(h > w ? 0 : ox, 0, h > w ? oy : 0);
      buckle.add(bar);
    }
    const a = (i / ring) * Math.PI * 2;
    buckle.position.set(bx, by, bz);
    buckle.rotation.z = a - Math.PI / 2;
    group.add(buckle);
  }

  shadowed(group);

  return {
    group,
    setLed: (on: boolean) => {
      lampMat.emissiveIntensity = on ? 2.2 : 0;
    },
    dispose: () => disposeObject3D(group, ownedTextures),
  };
}

export interface DryingRackOptions {
  barkMaterial?: THREE.Material;
  leatherMaterial?: THREE.Material;
  barkColor?: THREE.ColorRepresentation;
  leatherColor?: THREE.ColorRepresentation;
  embed?: number;
  seed?: number;
}

export interface DryingRackHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createDryingRack(opts: DryingRackOptions = {}): DryingRackHandle {
  const seed = opts.seed ?? 1;
  const embed = Math.max(0, opts.embed ?? 0);
  const group = new THREE.Group();
  group.name = "DryingRack";

  const bark =
    opts.barkMaterial ?? pbrWood({ color: opts.barkColor ?? "#4e392a", roughness: 0.88, resolution: 256, seed });
  const leather =
    opts.leatherMaterial ??
    pbrLeather({ color: opts.leatherColor ?? "#6b482e", roughness: 0.72, side: THREE.DoubleSide, resolution: 256, seed: seed + 1 });

  const skipMaterials: THREE.Material[] = [];
  if (opts.barkMaterial) skipMaterials.push(opts.barkMaterial);
  if (opts.leatherMaterial) skipMaterials.push(opts.leatherMaterial);

  const pole = (path: THREE.Vector3[], r: number, poleSeed: number) => {
    const mesh = new THREE.Mesh(createBentLogGeometry(path, r, r * 0.8, poleSeed, 10, 0.18, true), bark);
    group.add(mesh);
  };
  pole([V(-0.8, -embed, 0), V(-0.76, 1, 0.03), V(-0.78, 2.05, 0)], 0.042, seed);
  pole([V(0.8, -embed, 0.05), V(0.77, 1, 0), V(0.8, 2.05, 0.02)], 0.044, seed + 1);
  pole([V(-1, 1.88, 0.05), V(0, 1.86, 0.04), V(1, 1.92, 0.03)], 0.03, seed + 2);

  const g = new THREE.PlaneGeometry(1.2, 1.25, 60, 60);
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const low = THREE.MathUtils.smoothstep(-y, -0.1, 0.62);
    const ragged = low * (0.22 * fbmJs(x * 5, 3, 2) + 0.16 * Math.cos(x * 5.2));
    p.setXYZ(
      i,
      x * (1 - 0.12 * low + 0.05 * Math.sin(y * 6)),
      y + ragged + 1.25,
      0.05 + 0.07 * Math.sin(x * 8 + y * 1.6) * (0.35 + low) + 0.02 * fbmJs(x * 9, y * 9, 2),
    );
  }
  g.computeVertexNormals();
  group.add(new THREE.Mesh(metreUv(g), leather));
  shadowed(group);

  return {
    group,
    dispose: () => disposeObject3D(group, skipMaterials.length ? { skipMaterials } : undefined),
  };
}

export interface FelledLogOptions {
  length?: number;
  radius?: number;
  seed?: number;
  barkColor?: THREE.ColorRepresentation;
  barkMaterial?: THREE.Material;
  endGrainMaterial?: THREE.Material;
  resolution?: number;
}

export interface FelledLogHandle {
  group: THREE.Group;
  mesh: THREE.Mesh;
  dispose: () => void;
}

function createEndGrainMaterial(resolution = 512, seed = 31): THREE.MeshStandardMaterial {
  const size = Math.max(64, Math.round(resolution));
  const map = cachedCanvasTexture(`end-grain:${size}:${seed}`, () => {
    const canvas = createCanvas(size, size);
    const pen = canvas.getContext("2d");
    if (pen) {
      const image = pen.createImageData(size, size);
      const data = image.data;
      const next = createLcgRng(seed);
      const splitCount = 9;
      const splitTurn = new Float64Array(splitCount);
      const splitLong = new Float64Array(splitCount);
      const splitWide = new Float64Array(splitCount);
      let maxSplitLong = 0;
      for (let s = 0; s < splitCount; s++) {
        splitTurn[s] = next() * Math.PI * 2;
        const len = 0.35 + 0.6 * next();
        splitLong[s] = len;
        if (len > maxSplitLong) maxSplitLong = len;
        splitWide[s] = 0.006 + 0.012 * next();
      }

      const TAU = Math.PI * 2;
      const INV_TAU = 1 / TAU;
      const ANG_N = 256;
      const angScaleLut = new Float32Array(ANG_N);
      for (let i = 0; i < ANG_N; i++) {
        const a = (i / ANG_N) * TAU - Math.PI;
        angScaleLut[i] = 1 + 0.05 * fbmJs(Math.cos(a) * 2 + 4, Math.sin(a) * 2, 3);
      }

      const RAD_MAX = 1.8;
      const RAD_N = 256;
      const radInvStep = (RAD_N - 1) / RAD_MAX;
      const ringWobbleLut = new Float32Array(RAD_N);
      for (let i = 0; i < RAD_N; i++) {
        const r = (i / (RAD_N - 1)) * RAD_MAX;
        ringWobbleLut[i] = 3 * fbmJs(r * 5, 2, 2);
      }

      const SPLIT_RAD_MAX = 1.1;
      const SPLIT_N = 128;
      const splitInvStep = (SPLIT_N - 1) / SPLIT_RAD_MAX;
      const splitWobbleLut = new Float32Array(splitCount * SPLIT_N);
      for (let s = 0; s < splitCount; s++) {
        const base = s * SPLIT_N;
        const ty = splitTurn[s]! * 5;
        for (let i = 0; i < SPLIT_N; i++) {
          const r = (i / (SPLIT_N - 1)) * SPLIT_RAD_MAX;
          splitWobbleLut[base + i] = 0.1 * fbmJs(r * 9, ty, 2);
        }
      }

      const invSize = 1 / size;
      const angMul = ANG_N * INV_TAU;
      for (let y = 0; y < size; y++) {
        const py = y * invSize * 2 - 1;
        const v = py + 0.05;
        const rowBase = y * size;
        for (let x = 0; x < size; x++) {
          const px = x * invSize * 2 - 1;
          const idx = (rowBase + x) * 4;
          const rRaw2 = px * px + py * py;
          if (rRaw2 >= 0.9025) {
            data[idx] = 52;
            data[idx + 1] = 38;
            data[idx + 2] = 28;
            data[idx + 3] = 255;
            continue;
          }

          const u = px - 0.06;
          const a = Math.atan2(v, u);
          const ai = (((a + Math.PI) * angMul) | 0) & (ANG_N - 1);
          const r = Math.hypot(u, v) * angScaleLut[ai]!;
          const rf = r * radInvStep;
          const ri = rf >= RAD_N - 1 ? RAD_N - 2 : rf < 0 ? 0 : rf | 0;
          const rt = rf - ri;
          const ringWobble = ringWobbleLut[ri]! + (ringWobbleLut[ri + 1]! - ringWobbleLut[ri]!) * rt;
          const ring = 0.5 + 0.5 * Math.sin(r * 88 + ringWobble);
          let k =
            0.62 +
            0.2 * ring * ring +
            0.3 * fbmJs(u * 5 + 9, v * 5, 4) +
            0.1 * fbmJs(u * 60, v * 60, 2);

          if (r < maxSplitLong) {
            const sf = r * splitInvStep;
            const si = sf >= SPLIT_N - 1 ? SPLIT_N - 2 : sf < 0 ? 0 : sf | 0;
            const st = sf - si;
            for (let s = 0; s < splitCount; s++) {
              const long = splitLong[s]!;
              if (r >= long) continue;
              const base = s * SPLIT_N + si;
              const wob = splitWobbleLut[base]! + (splitWobbleLut[base + 1]! - splitWobbleLut[base]!) * st;
              let da = a - splitTurn[s]! + wob;
              da -= Math.round(da * INV_TAU) * TAU;
              if (Math.abs(da) * r < splitWide[s]! * (1 - r / long) + 0.003) k *= 0.35;
            }
          }

          const barkBlend = rRaw2 <= 0.81 ? 0 : THREE.MathUtils.smoothstep(Math.sqrt(rRaw2), 0.9, 0.95);
          const rCol = 178 * k;
          const gCol = 140 * k;
          const bCol = 98 * k;
          const rr = barkBlend === 0 ? rCol : rCol + (52 - rCol) * barkBlend;
          const gg = barkBlend === 0 ? gCol : gCol + (38 - gCol) * barkBlend;
          const bb = barkBlend === 0 ? bCol : bCol + (28 - bCol) * barkBlend;
          data[idx] = rr < 0 ? 0 : rr > 255 ? 255 : Math.round(rr);
          data[idx + 1] = gg < 0 ? 0 : gg > 255 ? 255 : Math.round(gg);
          data[idx + 2] = bb < 0 ? 0 : bb > 255 ? 255 : Math.round(bb);
          data[idx + 3] = 255;
        }
      }
      pen.putImageData(image, 0, 0);
    }
    const tex = new THREE.CanvasTexture(canvas as unknown as HTMLCanvasElement);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.needsUpdate = true;
    return tex;
  });
  return new THREE.MeshStandardMaterial({ name: "EndGrain", map, roughness: 0.95 });
}

export function createFelledLog(opts: FelledLogOptions = {}): FelledLogHandle {
  const length = Math.max(0.4, opts.length ?? 2.2);
  const radius = Math.max(0.05, opts.radius ?? 0.2);
  const seed = opts.seed ?? 1;
  const bark =
    opts.barkMaterial ?? pbrWood({ color: opts.barkColor ?? "#4e392a", roughness: 0.88, resolution: 256, seed });
  const cut = opts.endGrainMaterial ?? createEndGrainMaterial(opts.resolution ?? 512, 31 + seed);

  const path = [-0.5, -0.17, 0.2, 0.5].map(
    (k, i) => new THREE.Vector3(k * length, radius * 0.94, (i % 3 ? 0.03 : 0) * (i - 1.5)),
  );
  const g = createBentLogGeometry(path, radius, radius * 0.9, seed, 40, 0.07, true);
  const uv = g.getAttribute("uv") as THREE.BufferAttribute;
  const index = g.getIndex();
  for (const grp of g.groups) {
    if (grp.materialIndex) continue;
    const seen = new Set<number>();
    for (let i = grp.start; i < grp.start + grp.count; i++) {
      seen.add(index ? index.getX(i) : i);
    }
    for (const i of seen) uv.setY(i, uv.getY(i) * 2);
  }
  const mesh = new THREE.Mesh(g, [bark, cut]);
  mesh.name = "FelledLogMesh";
  const group = new THREE.Group();
  group.name = "FelledLog";
  group.add(mesh);
  shadowed(group);

  const skipMaterials: THREE.Material[] = [];
  if (opts.barkMaterial) skipMaterials.push(opts.barkMaterial);
  if (opts.endGrainMaterial) skipMaterials.push(opts.endGrainMaterial);

  return {
    group,
    mesh,
    dispose: () => disposeObject3D(group, skipMaterials.length ? { skipMaterials } : undefined),
  };
}

export interface DustKick {
  at: THREE.Vector3 | readonly [number, number, number];
  born: number;
  way: THREE.Vector3 | readonly [number, number, number];
}

export interface KickedDustOptions {
  kicks: readonly DustKick[];
  color?: THREE.ColorRepresentation;
  puffsPerKick?: number;
  life?: number;
  seed?: number;
}

export interface KickedDustHandle {
  group: THREE.Group;
  mesh: THREE.Mesh;
  update: (t: number) => void;
  dispose: () => void;
}

export function createKickedDust(opts: KickedDustOptions): KickedDustHandle {
  const puffsPerKick = Math.max(1, Math.round(opts.puffsPerKick ?? 9));
  const life = Math.max(0.1, opts.life ?? 1.15);
  const next = createRng(opts.seed ?? 41);
  const kicks = opts.kicks;
  const count = Math.max(1, kicks.length * puffsPerKick);
  const from = new Float32Array(count * 4);
  const push = new Float32Array(count * 4);

  if (kicks.length === 0) {
    from.set([0, -100, 0, -999], 0);
  } else {
    kicks.forEach((k, i) => {
      const at = k.at instanceof THREE.Vector3 ? k.at : V(k.at[0], k.at[1], k.at[2]);
      const way = k.way instanceof THREE.Vector3 ? k.way : V(k.way[0], k.way[1], k.way[2]);
      for (let j = 0; j < puffsPerKick; j++) {
        const n = (i * puffsPerKick + j) * 4;
        from.set(
          [
            at.x + 0.5 * (next() - 0.5),
            at.y + 0.04 + 0.12 * next(),
            at.z + 0.5 * (next() - 0.5),
            k.born + 0.05 * next(),
          ],
          n,
        );
        const back = THREE.MathUtils.lerp(0.2, 1.3, next());
        push.set(
          [
            -way.x * back + 0.9 * (next() - 0.5),
            THREE.MathUtils.lerp(0.15, 1.25, next() ** 1.5),
            -way.z * back + 0.9 * (next() - 0.5),
            next(),
          ],
          n,
        );
      }
    });
  }

  const base = new THREE.PlaneGeometry(2, 2);
  const quad = new THREE.InstancedBufferGeometry();
  quad.index = base.index;
  quad.attributes.position = base.attributes.position;
  quad.attributes.uv = base.attributes.uv;
  quad.instanceCount = kicks.length === 0 ? 0 : count;
  quad.setAttribute("aFrom", new THREE.InstancedBufferAttribute(from, 4));
  quad.setAttribute("aPush", new THREE.InstancedBufferAttribute(push, 4));

  const uniforms = {
    uClock: { value: 0 },
    uTint: { value: new THREE.Color(opts.color ?? "#b89b74") },
  };
  const material = new THREE.ShaderMaterial({
    name: "KickedDust",
    transparent: true,
    depthWrite: false,
    uniforms,
    vertexShader: `
attribute vec4 aFrom;
attribute vec4 aPush;
uniform float uClock;
varying vec2 vP;
varying float vLife;
varying float vSeed;
void main() {
  float age = uClock - aFrom.w;
  vP = position.xy;
  vLife = age / ${life.toFixed(2)};
  vSeed = aPush.w * 50.0;
  if (vLife <= 0.0 || vLife >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec3 c = aFrom.xyz + aPush.xyz * (1.0 - exp(-age * 3.0)) / 3.0;
  vec4 view = viewMatrix * vec4(c, 1.0);
  view.xy += position.xy * (0.14 + 0.5 * sqrt(vLife)) * (0.6 + 0.8 * aPush.w);
  gl_Position = projectionMatrix * view;
}`,
    fragmentShader: `
varying vec2 vP;
varying float vLife;
varying float vSeed;
uniform vec3 uTint;
${CAMPFIRE_NOISE_GLSL}
void main() {
  float body = cfF3(vec3(vP * 1.4 + vSeed, 1.0));
  float far = length(vP);
  float a = exp(-4.5 * far * far) * (1.0 - smoothstep(0.7, 1.0, far)) * smoothstep(0.15, 0.75, body) * smoothstep(0.0, 0.08, vLife) * pow(1.0 - vLife, 1.6);
  if (a < 0.005) discard;
  gl_FragColor = vec4(uTint * (0.75 + 0.5 * body + 0.12 * vP.y), a * 0.3);
}`,
  });

  const mesh = new THREE.Mesh(quad, material);
  mesh.name = "KickedDustMesh";
  mesh.frustumCulled = false;

  const group = new THREE.Group();
  group.name = "KickedDust";
  group.add(mesh);

  return {
    group,
    mesh,
    update: (t: number) => {
      uniforms.uClock.value = t;
    },
    dispose: () => disposeObject3D(group),
  };
}

export interface RawSteakOptions {
  count?: number;
  length?: number;
  model?: THREE.Object3D | null;
  seed?: number;
}

export interface RawSteakHandle {
  group: THREE.Group;
  each: THREE.Group[];
  droop: (index: number, amount01: number) => void;
  dispose: () => void;
}

function createProceduralSteakResources(length: number, seed: number): {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
} {
  const shape = new THREE.Shape();
  shape.moveTo(-0.48, -0.06);
  shape.bezierCurveTo(-0.46, 0.2, -0.2, 0.3, 0.08, 0.26);
  shape.bezierCurveTo(0.32, 0.22, 0.48, 0.1, 0.46, -0.08);
  shape.bezierCurveTo(0.42, -0.24, 0.14, -0.28, -0.1, -0.22);
  shape.bezierCurveTo(-0.34, -0.18, -0.49, -0.16, -0.48, -0.06);
  const raw = new THREE.ExtrudeGeometry(shape, {
    depth: 0.085,
    bevelEnabled: true,
    bevelThickness: 0.016,
    bevelSize: 0.014,
    bevelSegments: 3,
    curveSegments: 24,
  });
  raw.translate(0, 0, -0.0425);
  const geometry = raw.index ? raw.toNonIndexed() : raw;
  if (geometry !== raw) raw.dispose();
  geometry.scale(length / 0.94, length / 0.94, length / 0.94);

  const sizePx = 256;
  const canvas = createCanvas(sizePx, sizePx);
  const pen = canvas.getContext("2d");
  if (pen) {
    pen.fillStyle = "#8a2b2a";
    pen.fillRect(0, 0, sizePx, sizePx);
    const next = createLcgRng(seed);
    for (let i = 0; i < 420; i++) {
      const x = next() * sizePx;
      const y = next() * sizePx;
      pen.fillStyle = next() < 0.24 ? "rgba(220,198,182,0.55)" : "rgba(110,28,28,0.4)";
      pen.save();
      pen.translate(x, y);
      pen.rotate(next() * Math.PI);
      pen.fillRect(-10 - next() * 14, -1.5, 20 + next() * 28, 2.5 + next() * 2);
      pen.restore();
    }
  }
  const map = markOwnedTexture(new THREE.CanvasTexture(canvas as unknown as HTMLCanvasElement));
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.needsUpdate = true;

  const material = new THREE.MeshStandardMaterial({
    name: "RawSteakProcedural",
    map,
    roughness: 0.36,
  });
  return { geometry, material };
}

export function createRawSteak(opts: RawSteakOptions = {}): RawSteakHandle {
  const count = Math.max(1, Math.trunc(opts.count ?? 1));
  const length = Math.max(0.1, opts.length ?? 0.36);

  let geometry: THREE.BufferGeometry;
  let material: THREE.MeshStandardMaterial;

  if (opts.model) {
    const clonedModel = cloneSkeleton(opts.model);
    let meat: THREE.Mesh | undefined;
    clonedModel.traverse((o) => {
      if (o instanceof THREE.Mesh) meat ??= o;
    });
    if (!meat) throw new Error("createRawSteak: provided model contains no mesh");
    geometry = meat.geometry.clone();
    const geoUserData: Record<string, unknown> = { ...geometry.userData };
    delete geoUserData.shared;
    delete geoUserData.cached;
    delete geoUserData.isPersistent;
    geometry.userData = geoUserData;
    material = cloneBorrowedMaterial(
      Array.isArray(meat.material)
        ? (meat.material[0] as THREE.MeshStandardMaterial)
        : (meat.material as THREE.MeshStandardMaterial),
    );
  } else {
    const proc = createProceduralSteakResources(length, opts.seed ?? 17);
    geometry = proc.geometry;
    material = proc.material;
  }

  material.roughness = 0.36;
  material.color.setRGB(0.68, 0.46, 0.43);
  material.envMapIntensity = 0.8;
  addMaterialHook(material, {
    id: "raw-meat",
    key: "raw-meat",
    onBeforeCompile: (shader) => {
      shader.fragmentShader = swapGlsl(
        shader.fragmentShader,
        "#include <map_fragment>",
        `#include <map_fragment>
      float lean = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1));
      diffuseColor.rgb = mix(diffuseColor.rgb, lean * vec3(1.02, 0.86, 0.66), 0.3);`,
      );
    },
  });

  geometry.computeBoundingBox();
  const size = geometry.boundingBox!.getSize(new THREE.Vector3());
  const middle = geometry.boundingBox!.getCenter(new THREE.Vector3());
  const flat = geometry.getAttribute("position") as THREE.BufferAttribute;
  const sag = new Float32Array(flat.count * 3);
  const safeSizeX = Math.max(1e-4, size.x);
  for (let i = 0; i < flat.count; i++) {
    const free = Math.max(0, 0.35 - (flat.getX(i) - middle.x) / safeSizeX - 0.1);
    sag[i * 3 + 2] = -0.3 * safeSizeX * free * free;
  }
  geometry.morphAttributes.position = [new THREE.BufferAttribute(sag, 3)];
  geometry.morphTargetsRelative = true;

  const scale = length / safeSizeX;
  const meats: THREE.Mesh[] = [];
  const group = new THREE.Group();
  group.name = count === 1 ? "RawSteak" : "RawSteaks";

  const each = Array.from({ length: count }, (_, i) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.scale.setScalar(scale);
    mesh.position.copy(middle).multiplyScalar(-scale).applyEuler(mesh.rotation);
    mesh.castShadow = mesh.receiveShadow = true;
    meats.push(mesh);
    const steak = new THREE.Group();
    steak.rotation.order = "ZYX";
    steak.name = `Steak ${i + 1}`;
    steak.add(mesh);
    group.add(steak);
    return steak;
  });

  return {
    group,
    each,
    droop: (index: number, amount01: number) => {
      const m = meats[index];
      if (m?.morphTargetInfluences) m.morphTargetInfluences[0] = amount01;
    },
    dispose: () => disposeObject3D(group),
  };
}

export interface EnclosureBinOptions {
  color?: THREE.ColorRepresentation;
  embed?: number;
}

export interface EnclosureBinHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createEnclosureBin(opts: EnclosureBinOptions = {}): EnclosureBinHandle {
  const embed = Math.max(0, opts.embed ?? 0);
  const group = new THREE.Group();
  group.name = "EnclosureBin";

  const paint = new THREE.MeshPhysicalMaterial({
    name: "GreenPaint",
    color: opts.color ?? "#1f5a3a",
    roughness: 0.38,
    metalness: 0.1,
    clearcoat: 0.3,
    clearcoatRoughness: 0.4,
  });

  const addPart = (w: number, h: number, d: number, x: number, y: number, z: number, tilt = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), paint);
    m.position.set(x, y, z);
    m.rotation.z = tilt;
    m.castShadow = m.receiveShadow = true;
    group.add(m);
  };

  addPart(0.58, 0.5, 0.86, 0, 0.45, 0);
  addPart(0.66, 0.035, 0.94, 0, 0.72, 0, 0.1);
  for (const y of [0.3, 0.45, 0.6]) addPart(0.6, 0.02, 0.88, 0, y, 0);
  const legTop = 0.22;
  const legH = legTop + embed;
  const legY = legTop - legH * 0.5;
  for (const x of [-0.24, 0.24]) {
    for (const z of [-0.36, 0.36]) {
      addPart(0.05, legH, 0.05, x, legY, z);
    }
  }

  return {
    group,
    dispose: () => disposeObject3D(group),
  };
}

export interface FlyingSaucerOptions {
  lightCount?: number;
  visible?: boolean;
}

export interface FlyingSaucerHandle {
  group: THREE.Group;
  fly: (
    u: number,
    from: THREE.Vector3 | readonly [number, number, number],
    to: THREE.Vector3 | readonly [number, number, number],
    t: number,
  ) => void;
  dispose: () => void;
}

export function createFlyingSaucer(opts: FlyingSaucerOptions = {}): FlyingSaucerHandle {
  const lights = Math.max(4, Math.round(opts.lightCount ?? 12));
  const hull = new THREE.LatheGeometry(
    [
      [0, -0.1],
      [0.16, -0.095],
      [0.34, -0.06],
      [0.48, -0.012],
      [0.5, 0],
      [0.48, 0.016],
      [0.34, 0.05],
      [0.2, 0.075],
      [0, 0.08],
    ].map(([x, y]) => new THREE.Vector2(x, y)),
    48,
  );
  const metal = new THREE.MeshPhysicalMaterial({
    name: "SaucerHull",
    color: "#9aa1aa",
    metalness: 1,
    roughness: 0.3,
    clearcoat: 0.6,
    clearcoatRoughness: 0.2,
  });
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(0.17, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.07, 0),
    new THREE.MeshPhysicalMaterial({
      name: "SaucerDome",
      color: "#bfefff",
      emissive: "#6fdcff",
      emissiveIntensity: 1.6,
      roughness: 0.08,
      clearcoat: 1,
    }),
  );
  const rim = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.024, 10, 8),
    new THREE.MeshBasicMaterial({ name: "SaucerLights" }),
    lights,
  );
  const spot = new THREE.Matrix4();
  for (let i = 0; i < lights; i++) {
    const a = (i / lights) * Math.PI * 2;
    rim.setMatrixAt(i, spot.makeTranslation(0.495 * Math.cos(a), 0, 0.495 * Math.sin(a)));
    rim.setColorAt(i, new THREE.Color("#5ad8ff"));
  }
  rim.instanceMatrix.needsUpdate = true;
  if (rim.instanceColor) rim.instanceColor.needsUpdate = true;

  const glowMat = new THREE.MeshBasicMaterial({
    name: "SaucerUnderglow",
    color: new THREE.Color(0.6, 2.4, 1.6),
    transparent: true,
    opacity: 0.8,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const glow = new THREE.Mesh(
    new THREE.CircleGeometry(0.2, 32).rotateX(Math.PI / 2).translate(0, -0.102, 0),
    glowMat,
  );

  const group = new THREE.Group();
  group.name = "FlyingSaucer";
  group.visible = opts.visible ?? false;
  group.add(new THREE.Mesh(hull, metal), dome, rim, glow);

  const lit = new THREE.Color();
  const fromVec = new THREE.Vector3();
  const toVec = new THREE.Vector3();
  const tiltAxis = new THREE.Vector3();

  const fly: FlyingSaucerHandle["fly"] = (u, from, to, t) => {
    group.visible = u > 0 && u < 1;
    if (!group.visible) return;
    if (from instanceof THREE.Vector3) fromVec.copy(from);
    else fromVec.set(from[0], from[1], from[2]);
    if (to instanceof THREE.Vector3) toVec.copy(to);
    else toVec.set(to[0], to[1], to[2]);

    group.position.lerpVectors(fromVec, toVec, u);
    group.position.y += 0.06 * Math.sin(t * 7.5);
    const heading = Math.atan2(toVec.z - fromVec.z, toVec.x - fromVec.x);
    group.rotation.set(0, 0, 0);
    tiltAxis.set(-Math.sin(heading), 0, Math.cos(heading));
    group.rotateOnWorldAxis(tiltAxis, -0.2 + 0.05 * Math.sin(t * 5));
    group.rotateY(t * 5);
    for (let i = 0; i < lights; i++) {
      const on = Math.max(0, Math.cos(i * ((Math.PI * 2) / lights) * 2 - t * 14)) ** 4;
      rim.setColorAt(
        i,
        i % 2
          ? lit.setRGB(THREE.MathUtils.lerp(0.9, 4, on), THREE.MathUtils.lerp(0.5, 2.2, on), 0.25)
          : lit.setRGB(0.3, THREE.MathUtils.lerp(0.9, 3.6, on), THREE.MathUtils.lerp(0.8, 4, on)),
      );
    }
    if (rim.instanceColor) rim.instanceColor.needsUpdate = true;
    glowMat.opacity = 0.6 + 0.25 * THREE.MathUtils.smoothstep(Math.sin(t * 11), -1, 1);
  };

  return {
    group,
    fly,
    dispose: () => disposeObject3D(group),
  };
}
