import { normalizeAlbedo } from "film-stage/assets";
import { addMaterialHook } from "film-stage/material-hooks";
import * as THREE from "three";

import { pbrConcrete, pbrMetal, pbrWood } from "../materials";
import { cloneBorrowedMaterial } from "../shared";

export type FarmSurfaceSlot = "siding" | "trim" | "roof" | "foundation" | "hay" | "fence" | "rack";
export type FarmSurfaces = Partial<Record<FarmSurfaceSlot, THREE.MeshStandardMaterial>>;

export interface FarmPaint {
  albedo: THREE.ColorRepresentation;
  roughness?: number;
}

export const BARN_RED: FarmPaint = { albedo: "#8e3426", roughness: 0.78 };
export const TRIM_WHITE: FarmPaint = { albedo: "#d2d0c8", roughness: 0.72 };

function tinted(src: THREE.MeshStandardMaterial, paint: FarmPaint): THREE.MeshStandardMaterial {
  const m = cloneBorrowedMaterial(src);
  m.metalness = 0;
  m.metalnessMap = null;
  if (paint.roughness !== undefined) m.roughness = paint.roughness / 0.8;
  try {
    normalizeAlbedo(m, paint.albedo);
  } catch {
    m.color.set(paint.albedo);
  }
  return m;
}

export function paintedWood(
  surfaces: FarmSurfaces | undefined,
  slot: "siding" | "trim" | "fence",
  paint: FarmPaint,
  seed: number,
): THREE.MeshStandardMaterial {
  const scanned = surfaces?.[slot];
  if (scanned) return tinted(scanned, paint);
  return pbrWood({ color: paint.albedo, roughness: paint.roughness ?? 0.75, repeat: [1, 1], seed });
}

export function roofMetal(surfaces: FarmSurfaces | undefined, seed: number): THREE.MeshStandardMaterial {
  const scanned = surfaces?.roof;
  if (scanned) {
    const m = cloneBorrowedMaterial(scanned);
    m.side = THREE.DoubleSide;
    m.normalScale.set(0.35, 0.35);
    return m;
  }
  return pbrMetal({ color: "#a9adb0", roughness: 0.42, metalness: 0.85, repeat: [1, 1], seed, side: THREE.DoubleSide });
}

export function concrete(surfaces: FarmSurfaces | undefined, seed: number): THREE.MeshStandardMaterial {
  const scanned = surfaces?.foundation;
  if (scanned) return cloneBorrowedMaterial(scanned);
  return pbrConcrete({ color: "#8f8b84", roughness: 0.9, repeat: [1, 1], seed });
}

export function rawTimber(surfaces: FarmSurfaces | undefined, seed: number): THREE.MeshStandardMaterial {
  const scanned = surfaces?.rack;
  if (scanned) return cloneBorrowedMaterial(scanned);
  return pbrWood({ color: "#6b5a46", roughness: 0.88, repeat: [1, 1], seed });
}

export function hayMaterial(surfaces: FarmSurfaces | undefined): THREE.MeshStandardMaterial {
  const scanned = surfaces?.hay;
  if (scanned) {
    const m = tinted(scanned, { albedo: "#a8884f", roughness: 0.95 });
    m.side = THREE.DoubleSide;
    return m;
  }
  return new THREE.MeshStandardMaterial({ color: "#a8884f", roughness: 0.95, side: THREE.DoubleSide });
}

export interface GroundGrimeOptions {
  height?: number;
  color?: THREE.ColorRepresentation;
  strength?: number;
}

export function applyGroundGrime<T extends THREE.MeshStandardMaterial>(material: T, opts: GroundGrimeOptions = {}): T {
  const grime = new THREE.Color(opts.color ?? "#5b4a36");
  addMaterialHook(material, {
    id: "farm-ground-grime",
    key: "farm-ground-grime-v1",
    uniforms: {
      uGrimeColor: { value: new THREE.Vector3(grime.r, grime.g, grime.b) },
      uGrimeHeight: { value: opts.height ?? 0.55 },
      uGrimeStrength: { value: opts.strength ?? 0.6 },
    },
    onBeforeCompile: (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vGrimeWorld;")
        .replace(
          "#include <worldpos_vertex>",
          `#include <worldpos_vertex>
{
  vec4 gp = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    gp = instanceMatrix * gp;
  #endif
  vGrimeWorld = (modelMatrix * gp).xyz;
}`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
varying vec3 vGrimeWorld;
uniform vec3 uGrimeColor;
uniform float uGrimeHeight;
uniform float uGrimeStrength;
float grimeHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float grimeNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(grimeHash(i), grimeHash(i + vec2(1, 0)), f.x), mix(grimeHash(i + vec2(0, 1)), grimeHash(i + vec2(1, 1)), f.x), f.y);
}`,
        )
        .replace(
          "#include <map_fragment>",
          `#include <map_fragment>
{
  vec2 along = vec2(vGrimeWorld.x + vGrimeWorld.z, vGrimeWorld.y);
  float n = grimeNoise(along * vec2(3.1, 1.3)) * 0.6 + grimeNoise(along * vec2(11.0, 4.0)) * 0.4;
  float reach = uGrimeHeight * (0.55 + 0.9 * n);
  float g = (1.0 - smoothstep(0.0, reach, vGrimeWorld.y)) * uGrimeStrength;
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * uGrimeColor * 1.6, g);
}`,
        );
    },
  });
  return material;
}

export interface PastureMottleOptions {
  dry?: THREE.ColorRepresentation;
  lush?: THREE.ColorRepresentation;
  clumps?: number;
  scale?: number;
}

export function applyPastureMottle<T extends THREE.MeshStandardMaterial>(material: T, opts: PastureMottleOptions = {}): T {
  const dry = new THREE.Color(opts.dry ?? "#f2e2b4");
  const lush = new THREE.Color(opts.lush ?? "#c4dcc0");
  addMaterialHook(material, {
    id: "farm-pasture-mottle",
    key: "farm-pasture-mottle-v1",
    uniforms: {
      uMottleDry: { value: new THREE.Vector3(dry.r, dry.g, dry.b) },
      uMottleLush: { value: new THREE.Vector3(lush.r, lush.g, lush.b) },
      uMottleClumps: { value: opts.clumps ?? 0.2 },
      uMottleScale: { value: opts.scale ?? 22 },
    },
    onBeforeCompile: (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec2 vMottleXZ;")
        .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvMottleXZ = (modelMatrix * vec4(transformed, 1.0)).xz;");
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
varying vec2 vMottleXZ;
uniform vec3 uMottleDry;
uniform vec3 uMottleLush;
uniform float uMottleClumps;
uniform float uMottleScale;
float mottleHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float mottleNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mottleHash(i), mottleHash(i + vec2(1, 0)), f.x), mix(mottleHash(i + vec2(0, 1)), mottleHash(i + vec2(1, 1)), f.x), f.y);
}
float mottleFbm(vec2 p) { return mottleNoise(p) * 0.55 + mottleNoise(p * 2.1 + 7.3) * 0.3 + mottleNoise(p * 4.3 + 1.7) * 0.15; }`,
        )
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
{
  vec2 q = vMottleXZ / uMottleScale;
  float swathe = mottleFbm(q + vec2(mottleNoise(q * 0.7), mottleNoise(q * 0.7 + 4.1)) * 1.3);
  vec3 tone = mix(uMottleLush, vec3(1.0), smoothstep(0.3, 0.5, swathe));
  tone = mix(tone, uMottleDry, smoothstep(0.55, 0.78, swathe));
  float clump = smoothstep(0.45, 0.8, mottleFbm(vMottleXZ * 0.55 + 31.0));
  float speck = mottleNoise(vMottleXZ * 2.7) - 0.5;
  diffuseColor.rgb *= tone * (1.0 - uMottleClumps * clump) * (1.0 + 0.12 * speck);
}`,
        );
    },
  });
  return material;
}
