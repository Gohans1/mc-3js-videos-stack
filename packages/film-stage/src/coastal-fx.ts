import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import { createCanvas } from "./canvas";
import { addMaterialHook, removeMaterialHook } from "./material-hooks";
import { jittered, markUnderwater, signedFbm } from "./nature";
import { mulberry32 } from "./random";

export type TerrainHeightFn = (x: number, z: number) => number;

export interface MudLitterArea {
  x: readonly [number, number];
  z: readonly [number, number];
}

export interface MudLitterOptions {
  areas: readonly MudLitterArea[];
  heightAt: TerrainHeightFn;
  forestDepthAt: TerrainHeightFn;
  seed?: number;
  underwater?: boolean;
  name?: string;
}

export interface MudLitterHandle {
  group: THREE.Group;
  dispose: () => void;
}

const STAKES = ["#5f4c38", "#6b6152", "#4b4136", "#7a6a55", "#57503f"] as const;
const FALLEN = ["#5c4326", "#6f5a34", "#8a7444", "#4a3320", "#4c4a2a", "#5a4430"] as const;
const DRIFT_TINTS = ["#a98a3c", "#8f6430", "#8d8c3c", "#6f4c28", "#b59a52"] as const;

const COASTAL_NOISE_GLSL = `uint coastPcg(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}
float coastHash(vec2 p) {
  ivec2 q = ivec2(floor(p));
  uint h = coastPcg(uint(q.x) + coastPcg(uint(q.y) + 1013904223u));
  return float(h >> 8u) * (1.0 / 16777216.0);
}
float coastValue(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(coastHash(i), coastHash(i + vec2(1.0, 0.0)), f.x),
    mix(coastHash(i + vec2(0.0, 1.0)), coastHash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float coastFbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * coastValue(p);
    p = mat2(1.6, -1.2, 1.2, 1.6) * p + 7.7;
    a *= 0.5;
  }
  return s;
}`;

function createRootClusterGeometry(seed: number): THREE.BufferGeometry {
  const next = mulberry32(seed);
  const parts: THREE.BufferGeometry[] = [];
  const count = 7 + Math.floor(next() * 6);
  for (let i = 0; i < count; i++) {
    const tall = THREE.MathUtils.lerp(0.07, 0.24, next() ** 1.4);
    const g = new THREE.CylinderGeometry(
      0.0022,
      THREE.MathUtils.lerp(0.005, 0.0085, next()),
      tall,
      6,
      4,
      false,
    );
    g.translate(0, tall / 2 - 0.02, 0);
    const p = g.getAttribute("position") as THREE.BufferAttribute;
    const lean = (next() - 0.5) * 0.5;
    const turn = next() * 6.28;
    for (let k = 0; k < p.count; k++) {
      const u = Math.max(0, p.getY(k)) / tall;
      const off = lean * u * tall + Math.sin(u * 5 + i) * 0.006;
      p.setX(k, p.getX(k) + Math.cos(turn) * off);
      p.setZ(k, p.getZ(k) + Math.sin(turn) * off);
    }
    const r = Math.sqrt(next()) * 0.34;
    const a = next() * 6.28;
    g.translate(Math.cos(a) * r, 0, Math.sin(a) * r);
    parts.push(g.toNonIndexed());
    g.dispose();
  }
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  if (!merged) return new THREE.BufferGeometry();
  merged.computeVertexNormals();
  return merged;
}

function createLeafBladeGeometry(): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(1, 0.46, 10, 4);
  g.rotateX(-Math.PI / 2);
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) + 0.5;
    const w = Math.sin(Math.PI * Math.min(1, u * 0.94 + 0.03)) ** 0.7;
    p.setZ(i, p.getZ(i) * w);
    p.setY(
      i,
      0.07 * Math.sin(u * 2.6) + Math.abs(p.getZ(i)) * 0.2 + 0.05 * Math.sin(u * 7 + p.getZ(i) * 9),
    );
  }
  g.computeVertexNormals();
  return g;
}

function createLeafVeinsTexture(seed = 9): THREE.CanvasTexture {
  const canvas = createCanvas(256, 128);
  const g = canvas.getContext("2d");
  if (g) {
    g.fillStyle = "#e6e0d4";
    g.fillRect(0, 0, 256, 128);
    const next = mulberry32(seed);
    for (let i = 0; i < 420; i++) {
      const v = 120 + next() * 120;
      g.fillStyle = `rgba(${v},${v * 0.86},${v * 0.66},${0.12 + next() * 0.3})`;
      g.beginPath();
      g.ellipse(next() * 256, next() * 128, 2 + next() * 12, 1 + next() * 6, next() * 3, 0, 7);
      g.fill();
    }
    g.lineCap = "round";
    g.strokeStyle = "rgba(255,246,214,0.85)";
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(0, 64);
    g.lineTo(256, 64);
    g.stroke();
    g.lineWidth = 1.5;
    for (let x = 6; x < 250; x += 15) {
      for (const side of [-1, 1] as const) {
        g.beginPath();
        g.moveTo(x, 64);
        g.quadraticCurveTo(x + 14, 64 + side * 22, x + 32, 64 + side * 62);
        g.stroke();
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas as unknown as HTMLCanvasElement);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function makeInstancedGroupMesh(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  items: readonly { at: THREE.Matrix4; color: THREE.Color }[],
  name: string,
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, items.length));
  if (items.length === 0) {
    mesh.count = 0;
  } else {
    for (let i = 0; i < items.length; i++) {
      const item = items[i]!;
      mesh.setMatrixAt(i, item.at);
      mesh.setColorAt(i, item.color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.name = name;
  return mesh;
}

export function createMudLitter(opts: MudLitterOptions): MudLitterHandle {
  const group = new THREE.Group();
  group.name = opts.name ?? "Mud litter";
  const next = mulberry32(opts.seed ?? 404);
  const barkMat = new THREE.MeshStandardMaterial({ name: "Breathing roots", roughness: 0.86 });
  const leafGeo = createLeafBladeGeometry();
  const leafTex = createLeafVeinsTexture(9);
  const leafMat = new THREE.MeshStandardMaterial({
    name: "Fallen leaves",
    map: leafTex,
    roughness: 0.7,
    side: THREE.DoubleSide,
  });

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const scaleV = new THREE.Vector3();
  const posV = new THREE.Vector3();
  const here = new THREE.Vector3();
  const twistQ = new THREE.Quaternion();

  const roots = [1, 2, 3, 4].map((s) => ({
    geometry: createRootClusterGeometry(s),
    at: [] as { at: THREE.Matrix4; color: THREE.Color }[],
  }));
  const leaves: { at: THREE.Matrix4; color: THREE.Color }[] = [];

  for (const [i, a] of opts.areas.entries()) {
    for (const s of jittered(
      a,
      () => 0.42,
      (x, z) => {
        const d = opts.forestDepthAt(x, z);
        const patch = signedFbm(x * 0.35, z * 0.35, 3);
        return (
          opts.heightAt(x, z) > 0.04 &&
          d > -3.4 &&
          d < 7 &&
          patch + THREE.MathUtils.smoothstep(d, -3, 2) * 0.35 > 0.16
        );
      },
      300 + i,
      12,
    )) {
      q.setFromAxisAngle(up, next() * 6.28);
      const k = THREE.MathUtils.lerp(0.7, 1.35, next());
      roots[Math.floor(next() * 4)]!.at.push({
        at: m
          .compose(
            posV.set(s.x, opts.heightAt(s.x, s.z), s.z),
            q,
            scaleV.set(k, k * THREE.MathUtils.lerp(0.7, 1.2, next()), k),
          )
          .clone(),
        color: new THREE.Color(STAKES[Math.floor(next() * STAKES.length)]!).multiplyScalar(
          THREE.MathUtils.lerp(0.7, 1.1, next()),
        ),
      });
    }

    for (const s of jittered(
      a,
      () => 0.3,
      (x, z) =>
        opts.heightAt(x, z) > 0.02 &&
        next() < 0.12 + 0.5 * THREE.MathUtils.smoothstep(opts.forestDepthAt(x, z), -4, 2),
      500 + i,
      16,
    )) {
      const e = 0.05;
      here
        .set(
          opts.heightAt(s.x - e, s.z) - opts.heightAt(s.x + e, s.z),
          2 * e,
          opts.heightAt(s.x, s.z - e) - opts.heightAt(s.x, s.z + e),
        )
        .normalize();
      here.x += (next() - 0.5) * 0.12;
      here.z += (next() - 0.5) * 0.12;
      twistQ.setFromAxisAngle(up, next() * 6.28);
      q.setFromUnitVectors(up, here.normalize()).multiply(twistQ);
      const k = THREE.MathUtils.lerp(0.06, 0.11, next());
      leaves.push({
        at: m
          .compose(
            posV.set(s.x, opts.heightAt(s.x, s.z) + 0.013, s.z),
            q,
            scaleV.set(k, k, k),
          )
          .clone(),
        color: new THREE.Color(FALLEN[Math.floor(next() * FALLEN.length)]!).multiplyScalar(
          THREE.MathUtils.lerp(0.5, 0.85, next()),
        ),
      });
    }
  }

  const meshes: THREE.InstancedMesh[] = [];
  for (const r of roots) {
    const mesh = makeInstancedGroupMesh(r.geometry, barkMat, r.at, "Breathing roots");
    meshes.push(mesh);
    group.add(mesh);
  }
  const fallen = makeInstancedGroupMesh(leafGeo, leafMat, leaves, "Fallen leaves");
  meshes.push(fallen);
  group.add(fallen);

  if (opts.underwater !== false) markUnderwater(group);

  let disposed = false;
  return {
    group,
    dispose() {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      for (const mesh of meshes) mesh.dispose();
      for (const r of roots) r.geometry.dispose();
      leafGeo.dispose();
      barkMat.dispose();
      leafMat.dispose();
      leafTex.dispose();
    },
  };
}

export interface DriftingLeavesOptions {
  count?: number;
  area: { x: readonly [number, number]; z: readonly [number, number] };
  drift?: readonly [number, number];
  seed?: number;
  y?: number;
  name?: string;
}

export interface DriftingLeavesHandle {
  mesh: THREE.InstancedMesh;
  update: (t: number) => void;
  dispose: () => void;
}

export function createDriftingLeaves(opts: DriftingLeavesOptions): DriftingLeavesHandle {
  const count = Math.max(1, Math.round(opts.count ?? 70));
  const drift = opts.drift ?? [0.1, 0.42];
  const baseY = opts.y ?? 0.012;
  const next = mulberry32(opts.seed ?? 8);
  const spots = Array.from({ length: count }, () => ({
    x: next(),
    z: next(),
    turn: next() * 6.28,
    spin: (next() - 0.5) * 0.4,
    size: THREE.MathUtils.lerp(0.07, 0.14, next()),
  }));

  const geometry = createLeafBladeGeometry();
  const texture = createLeafVeinsTexture(9);
  const material = new THREE.MeshStandardMaterial({
    name: "Drifting leaves",
    map: texture,
    roughness: 0.45,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.name = opts.name ?? "Drifting leaves";
  mesh.frustumCulled = false;
  mesh.castShadow = true;

  const col = new THREE.Color();
  for (let i = 0; i < count; i++) {
    mesh.setColorAt(i, col.set(DRIFT_TINTS[i % DRIFT_TINTS.length]!));
  }
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const spanX = Math.max(1e-4, opts.area.x[1] - opts.area.x[0]);
  const spanZ = Math.max(1e-4, opts.area.z[1] - opts.area.z[0]);
  const wrap = (v: number, bounds: readonly [number, number]) =>
    bounds[0] + THREE.MathUtils.euclideanModulo(v, 1) * (bounds[1] - bounds[0]);

  let disposed = false;
  const update = (t: number) => {
    if (disposed) return;
    const safeT = Number.isFinite(t) ? t : 0;
    for (let i = 0; i < spots.length; i++) {
      const s = spots[i]!;
      const x = wrap(s.x + (drift[0] * safeT) / spanX, opts.area.x) + Math.sin(safeT * 0.5 + i) * 0.12;
      const z = wrap(s.z + (drift[1] * safeT) / spanZ, opts.area.z);
      q.setFromEuler(
        e.set(
          0.06 * Math.sin(safeT * 1.7 + i),
          s.turn + s.spin * safeT,
          0.06 * Math.cos(safeT * 1.4 + i),
        ),
      );
      mesh.setMatrixAt(
        i,
        m.compose(
          pos.set(x, baseY + 0.008 * Math.sin(safeT * 1.6 + i * 2), z),
          q,
          scale.setScalar(s.size),
        ),
      );
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
  update(0);

  return {
    mesh,
    update,
    dispose() {
      if (disposed) return;
      disposed = true;
      mesh.removeFromParent();
      mesh.dispose();
      geometry.dispose();
      material.dispose();
      texture.dispose();
    },
  };
}

export interface SoakedBarkOptions {
  waterLevel?: number | { value: number };
  soakedRoughness?: number;
  darkTint?: number;
  dryTint?: number;
  cloneMaterials?: boolean;
}

export interface SoakedBarkHandle {
  setWaterLevel: (y: number) => void;
  dispose: () => void;
}

export function applySoakedBark(
  root: THREE.Object3D,
  opts: SoakedBarkOptions = {},
): SoakedBarkHandle {
  const waterLevelUniform =
    typeof opts.waterLevel === "object" && opts.waterLevel !== null
      ? opts.waterLevel
      : { value: opts.waterLevel ?? 0 };
  const soakedRoughness = THREE.MathUtils.clamp(opts.soakedRoughness ?? 0.3, 0.04, 1);
  const darkTint = opts.darkTint ?? 0.45;
  const dryTint = opts.dryTint ?? 0.8;
  const cloneMaterials = opts.cloneMaterials ?? true;

  const ownedMaterials: THREE.Material[] = [];
  const hookedMaterials: THREE.Material[] = [];
  const hooked = new Set<THREE.Material>();
  const clonedBySource = new Map<THREE.Material, THREE.Material>();
  const backups: { mesh: THREE.Mesh; material: THREE.Material | THREE.Material[] }[] = [];

  const attachToMaterial = (mat: THREE.Material): THREE.Material => {
    let target = mat;
    if (cloneMaterials) {
      const existing = clonedBySource.get(mat);
      if (existing) {
        target = existing;
      } else {
        target = mat.clone();
        clonedBySource.set(mat, target);
        ownedMaterials.push(target);
      }
    }
    if (hooked.has(target)) return target;
    hooked.add(target);
    hookedMaterials.push(target);
    addMaterialHook(target, {
      id: "soaked-bark",
      key: `film-stage-soaked-bark:${soakedRoughness.toFixed(3)}:${darkTint.toFixed(3)}:${dryTint.toFixed(3)}`,
      uniforms: { uWaterLevel: waterLevelUniform },
      onBeforeCompile(shader) {
        if (!shader.vertexShader.includes("#include <project_vertex>")) return;
        if (!shader.fragmentShader.includes("#include <roughnessmap_fragment>")) return;
        shader.vertexShader = shader.vertexShader
          .replace("#include <common>", "#include <common>\nvarying vec3 vBark;")
          .replace(
            "#include <project_vertex>",
            "#include <project_vertex>\nvBark = (modelMatrix * vec4(transformed, 1.0)).xyz;",
          );
        shader.fragmentShader = shader.fragmentShader
          .replace(
            "#include <common>",
            `#include <common>\nvarying vec3 vBark;\nuniform float uWaterLevel;\n${COASTAL_NOISE_GLSL}`,
          )
          .replace(
            "#include <roughnessmap_fragment>",
            `#include <roughnessmap_fragment>
{
  float soak = 1.0 - smoothstep(0.02, 0.08, vBark.y - uWaterLevel + 0.05 * (coastFbm(vBark.xz * 9.0) - 0.5));
  roughnessFactor = mix(roughnessFactor, ${soakedRoughness.toFixed(4)}, soak);
  diffuseColor.rgb *= mix(${dryTint.toFixed(4)}, ${darkTint.toFixed(4)}, soak);
}`,
          );
      },
    });
    return target;
  };

  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !o.material) return;
    if (cloneMaterials) {
      backups.push({
        mesh: o,
        material: Array.isArray(o.material) ? [...o.material] : o.material,
      });
    }
    if (Array.isArray(o.material)) {
      o.material = o.material.map(attachToMaterial);
    } else {
      o.material = attachToMaterial(o.material);
    }
  });

  let disposed = false;
  return {
    setWaterLevel(y) {
      if (Number.isFinite(y)) waterLevelUniform.value = y;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const m of hookedMaterials) removeMaterialHook(m, "soaked-bark");
      for (const b of backups) b.mesh.material = b.material;
      for (const m of ownedMaterials) m.dispose();
    },
  };
}

export interface WaterRadarPulse {
  x: number;
  z: number;
  age: number;
}

export interface WaterRadarOptions {
  speed?: number;
  reach?: number;
  y?: number;
  color?: THREE.ColorRepresentation;
  name?: string;
}

export interface WaterRadarHandle {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  setPulses: (pulses: readonly WaterRadarPulse[]) => void;
  set: {
    (pulses: readonly WaterRadarPulse[]): void;
    (x: number, z: number, t: number, opacity?: number): void;
  };
  dispose: () => void;
}

const RADAR_PULSES = 8;

export function createWaterRadar(opts: WaterRadarOptions = {}): WaterRadarHandle {
  const speed = Math.max(0.1, opts.speed ?? 9);
  const reach = Math.max(0.2, opts.reach ?? 9);
  const y = opts.y ?? 0.1;
  const pulses = Array.from({ length: RADAR_PULSES }, () => new THREE.Vector3(0, 0, -1));
  const color =
    opts.color !== undefined ? new THREE.Color(opts.color) : new THREE.Color(0.45, 1.5, 1.8);
  const opacityUniform = { value: 1 };

  const material = new THREE.ShaderMaterial({
    name: opts.name ?? "Radar rings",
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uPulse: { value: pulses },
      uColor: { value: color },
      uOpacity: opacityUniform,
    },
    vertexShader: `varying vec2 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xz;
  gl_Position = projectionMatrix * viewMatrix * world;
}`,
    fragmentShader: `varying vec2 vWorld;
uniform vec3 uPulse[${RADAR_PULSES}];
uniform vec3 uColor;
uniform float uOpacity;
const float SPEED = ${speed.toFixed(2)}, REACH = ${reach.toFixed(2)};
void main() {
  float sum = 0.0;
  for (int k = 0; k < ${RADAR_PULSES}; k++) {
    vec3 p = uPulse[k];
    if (p.z <= 0.0) continue;
    float edge = p.z * SPEED;
    float r = length(vWorld - p.xy);
    float band = exp(-pow((r - edge) / (0.18 + edge * 0.025), 2.0)) + 0.3 * exp(-pow((r - edge * 0.95) / (0.7 + edge * 0.06), 2.0));
    sum += band * exp(-edge / REACH) * smoothstep(0.0, 0.1, p.z) * (1.0 - smoothstep(REACH * 1.6, REACH * 2.2, edge));
  }
  gl_FragColor = vec4(uColor * sum * uOpacity, 1.0);
}`,
  });

  const size = 2 * reach * 2.2 + 4;
  const geometry = new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = opts.name ?? "Radar rings";
  mesh.position.y = y;
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  mesh.visible = false;

  let disposed = false;

  const setPulses = (nextPulses: readonly WaterRadarPulse[]) => {
    if (disposed) return;
    opacityUniform.value = 1;
    const live = nextPulses.filter((p) => p.age > 0).slice(-RADAR_PULSES);
    for (let i = 0; i < RADAR_PULSES; i++) {
      const p = live[i];
      if (p) pulses[i]!.set(p.x, p.z, p.age);
      else pulses[i]!.set(0, 0, -1);
    }
    mesh.visible = live.length > 0;
    if (!live.length) return;
    mesh.position.x = live.reduce((s, p) => s + p.x, 0) / live.length;
    mesh.position.z = live.reduce((s, p) => s + p.z, 0) / live.length;
  };

  function set(pulsesOrX: readonly WaterRadarPulse[] | number, z?: number, t?: number, opacity = 1) {
    if (Array.isArray(pulsesOrX)) {
      setPulses(pulsesOrX);
      return;
    }
    if (disposed) return;
    const x = pulsesOrX as number;
    const age = t ?? 0;
    const safeOpacity = Number.isFinite(opacity) ? Math.max(0, opacity) : 1;
    opacityUniform.value = safeOpacity;
    for (let i = 0; i < RADAR_PULSES; i++) pulses[i]!.set(0, 0, -1);
    if (age > 0 && safeOpacity > 1e-4) {
      pulses[0]!.set(x, z ?? 0, age);
      mesh.position.x = x;
      mesh.position.z = z ?? 0;
      mesh.visible = true;
    } else {
      mesh.visible = false;
    }
  }

  return {
    mesh,
    setPulses,
    set: set as WaterRadarHandle["set"],
    dispose() {
      if (disposed) return;
      disposed = true;
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}

const dissolveBaseline = new WeakMap<THREE.Material, { opacity: number; transparent: boolean }>();
const dissolveShadow = new WeakMap<THREE.Mesh, boolean>();

export function setObjectDissolve(root: THREE.Object3D, k: number): void {
  const clamped = Number.isFinite(k) ? Math.min(1, Math.max(0, k)) : 0;
  root.visible = clamped > 0.002;
  const fading = clamped < 0.998;
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !o.material) return;
    if (clamped <= 0.5) {
      if (!dissolveShadow.has(o)) dissolveShadow.set(o, o.castShadow);
      o.castShadow = false;
    } else if (dissolveShadow.has(o)) {
      o.castShadow = dissolveShadow.get(o)!;
      dissolveShadow.delete(o);
    }
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      let base = dissolveBaseline.get(m);
      if (!base) {
        base = { opacity: m.opacity, transparent: m.transparent };
        dissolveBaseline.set(m, base);
      }
      const transparent = base.transparent || fading;
      if (m.transparent !== transparent) {
        m.transparent = transparent;
        m.needsUpdate = true;
      }
      m.opacity = base.opacity * (fading ? clamped : 1);
    }
  });
}
