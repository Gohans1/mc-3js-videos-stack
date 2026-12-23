import { fbm, jittered, sowGrassField, type GrassFieldLODSpecies, type Spot } from "film-stage/nature";
import * as THREE from "three";

export function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function tuft(x: number, y: number, z: number, lod: number, next: () => number) {
  const clump = fbm(x * 0.45 + 12, z * 0.45, 3);
  const size = 0.7 + 0.55 * next() + clump * 0.55;
  const short = next() < 0.38 - clump * 0.7 && lod < 2;
  return { short, spot: { x, y, z, turn: next() * 6.283, size: short ? size + 0.2 : size, lod, lean: 0.12 } };
}

const TIERS = [
  { lod: 0, from: 0, to: 22, gap: 0.16, per: 24, tile: 12, widen: 1 },
  { lod: 1, from: 22, to: 70, gap: 0.3, per: 9, tile: 24, widen: 2.4 },
  { lod: 2, from: 70, to: 242, gap: 0.65, per: 2.4, tile: 64, widen: 4 },
];
const RAGGED = 1.55;
const LOOK_REACH = 120;
const BAND = `#ifdef USE_INSTANCING
{
  vec3 root = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  float ragged = sin(root.x * 0.11 + 1.7 * sin(root.z * 0.07)) * sin(root.z * 0.13 + 1.3 * sin(root.x * 0.05));
  float dice = fract(sin(dot(root.xz, vec2(12.9898, 78.233))) * 43758.5453);
  float away = min(distance(root, uEye), distance(root.xz, uAim.xz)) * (1.0 + 0.14 * ragged) * (0.75 + 0.5 * dice);
  if (away < uBand.x || away >= uBand.y) transformed *= 0.0;
}
#endif`;

type At = { value: THREE.Vector3 };

function cutToBand(material: THREE.Material, eye: At, aim: At, band: { value: THREE.Vector2 }) {
  const compile = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.uniforms.uEye = eye;
    shader.uniforms.uAim = aim;
    shader.uniforms.uBand = band;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform vec3 uEye;\nuniform vec3 uAim;\nuniform vec2 uBand;")
      .replace("#include <project_vertex>", `${BAND}\n#include <project_vertex>`);
  };
  material.customProgramCacheKey = () => `${key}:band`;
}

export function createFollowGrass(o: {
  species: (widen: number) => Record<"tall" | "low", GrassFieldLODSpecies>;
  grows: (x: number, z: number, lod: number, next: () => number) => boolean;
  heightAt: (x: number, z: number) => number;
}) {
  const group = new THREE.Group();
  group.name = "Grass around the camera";
  const eye = { value: new THREE.Vector3() };
  const aim = { value: new THREE.Vector3() };
  const ahead = new THREE.Vector3();
  const tiers = TIERS.map((tier) => {
    const species = o.species(tier.widen);
    const band = { value: new THREE.Vector2(tier.from, tier.to) };
    for (const field of Object.values(species)) for (const m of [field.material, field.depthMaterial]) cutToBand(m, eye, aim, band);
    return { ...tier, species };
  });
  type Tile = ReturnType<typeof sowGrassField>[];
  const tiles = new Map<string, Tile>();

  const sowTile = (n: number, i: number, k: number): Tile => {
    const { lod, gap, per, tile, species } = tiers[n]!;
    const seed = (Math.imul(i, 73856093) ^ Math.imul(k, 19349663) ^ Math.imul(n + 1, 83492791)) >>> 0;
    const next = mulberry(seed);
    const tall: Spot[] = [];
    const low: Spot[] = [];
    const area = { x: [i * tile, (i + 1) * tile] as const, z: [k * tile, (k + 1) * tile] as const };
    for (const p of jittered(area, () => gap, (x, z) => o.grows(x, z, lod, next), seed, per)) {
      const { short, spot } = tuft(p.x, o.heightAt(p.x, p.z), p.z, lod, next);
      (short ? low : tall).push(spot);
    }
    const fields = [sowGrassField(species.tall, tall, "Wild oats", { chunkSize: 1e6 }), sowGrassField(species.low, low, "Short dry grass", { chunkSize: 1e6 })];
    group.add(...fields);
    return fields;
  };

  return {
    group,
    around(camera: THREE.Camera) {
      camera.getWorldPosition(eye.value);
      camera.getWorldDirection(ahead);
      const { x, y, z } = eye.value;
      const height = Math.max(1, y - o.heightAt(x, z));
      aim.value.copy(eye.value).addScaledVector(ahead, height / Math.max(-ahead.y, height / LOOK_REACH));
      const wanted = new Set<string>();
      tiers.forEach(({ from, to, tile }, n) => {
        const far = to * RAGGED;
        for (const centre of [eye.value, aim.value])
          for (let i = Math.floor((centre.x - far) / tile); i <= Math.floor((centre.x + far) / tile); i++)
            for (let k = Math.floor((centre.z - far) / tile); k <= Math.floor((centre.z + far) / tile); k++) {
              const [cx, cz] = [(i + 0.5) * tile, (k + 0.5) * tile];
              const nearest = (at: THREE.Vector3) => Math.hypot(Math.max(0, Math.abs(at.x - cx) - tile / 2), Math.max(0, Math.abs(at.z - cz) - tile / 2));
              const farthest = (at: THREE.Vector3, up: number) => Math.hypot(Math.abs(at.x - cx) + tile / 2, Math.abs(at.z - cz) + tile / 2, up);
              if (nearest(centre) > far) continue;
              if (Math.min(farthest(eye.value, y - o.heightAt(cx, cz)) + tile, farthest(aim.value, 0)) < from / RAGGED) continue;
              const key = `${n}:${i}:${k}`;
              wanted.add(key);
              if (!tiles.has(key)) tiles.set(key, sowTile(n, i, k));
            }
      });
      const full = tiles.size > wanted.size + 400;
      for (const [key, fields] of tiles) {
        const seen = wanted.has(key);
        for (const f of fields) f.visible = seen;
        if (full && !seen) {
          for (const f of fields) f.dispose();
          tiles.delete(key);
        }
      }
    },
    dispose() {
      for (const fields of tiles.values()) for (const f of fields) f.dispose();
      tiles.clear();
      for (const { species } of tiers) for (const field of Object.values(species)) field.dispose();
    },
  };
}
