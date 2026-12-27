import { standModel } from "film-stage/assets";
import { loadRealModel } from "film-stage/lookdev";
import { addMaterialHook } from "film-stage/material-hooks";
import * as THREE from "three";
import { clone } from "three/addons/utils/SkeletonUtils.js";

import { worldUrl } from "./url";

const loaded = new Map<string, Promise<THREE.Object3D>>();

const TURN: Record<string, number> = { ...Object.fromEntries(["compact", "hatchback", "minivan", "offroad", "pickup", "sedan", "sport", "suv", "wagon"].map((kind) => [`car-${kind}`, Math.PI])) };

export async function model(name: string, height: number): Promise<THREE.Object3D> {
  let source = loaded.get(name);
  if (!source) {
    source = loadRealModel(worldUrl(`models/${name}.glb`), name, { realism: { relief: false } });
    loaded.set(name, source);
  }
  const holder = standModel(clone(await source), height);
  holder.rotation.y = TURN[name] ?? 0;
  const out = new THREE.Group();
  out.name = name;
  out.add(holder);
  return out;
}

export type CarKind = "compact" | "coupe" | "hatchback" | "minivan" | "offroad" | "pickup" | "sedan" | "sport" | "suv" | "wagon";
const CAR_HEIGHT: Record<CarKind, number> = { compact: 1.32, coupe: 1.28, hatchback: 1.35, minivan: 1.76, offroad: 1.57, pickup: 1.7, sedan: 1.34, sport: 1.04, suv: 1.73, wagon: 1.38 };

function dusty(material: THREE.Material, amount: number) {
  addMaterialHook(material, {
    id: "korea-road-dust",
    key: "korea-road-dust",
    uniforms: { uRoadDust: { value: amount } },
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vRoad, vRoadUp;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvRoad = (modelMatrix * vec4(position, 1.0)).xyz; vRoadUp = mat3(modelMatrix) * normal;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>
varying vec3 vRoad, vRoadUp;
uniform float uRoadDust;
float roadHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float roadNoise(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(roadHash(i), roadHash(i + vec3(1,0,0)), f.x), mix(roadHash(i + vec3(0,1,0)), roadHash(i + vec3(1,1,0)), f.x), f.y), mix(mix(roadHash(i + vec3(0,0,1)), roadHash(i + vec3(1,0,1)), f.x), mix(roadHash(i + vec3(0,1,1)), roadHash(i + vec3(1,1,1)), f.x), f.y), f.z); }`)
        .replace("#include <color_fragment>", `#include <color_fragment>
float roadGrain = roadNoise(vRoad * 3.0) * 0.5 + roadNoise(vRoad * 11.0) * 0.3 + roadNoise(vRoad * 41.0) * 0.2;
float roadDust = uRoadDust * clamp(smoothstep(1.15, 0.15, vRoad.y + (roadGrain - 0.5) * 0.9) * 0.95 + smoothstep(0.4, 0.95, normalize(vRoadUp).y) * (0.25 + 0.5 * roadGrain) + 0.14 * roadGrain, 0.0, 0.92);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.25, 0.2, 0.14) * (0.7 + 0.6 * roadGrain), roadDust);`)
        .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.95, roadDust);")
        .replace("#include <metalnessmap_fragment>", "#include <metalnessmap_fragment>\nmetalnessFactor *= 1.0 - roadDust;");

    },
  });
}

export async function car(kind: CarKind, colour: string, dust = 0.75): Promise<THREE.Object3D> {
  const out = await model(`car-${kind}`, CAR_HEIGHT[kind]);
  return soil(out, dust, colour);
}

export function soil(out: THREE.Object3D, dust: number, colour?: string): THREE.Object3D {
  const own = new Map<THREE.Material, THREE.Material>();
  out.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || Array.isArray(o.material)) return;
    let m = own.get(o.material);
    if (!m) {
      m = colour && o.material.name.startsWith("Body") ? new THREE.MeshPhysicalMaterial({ color: colour, metalness: 0.2, roughness: 0.4, clearcoat: 0.45, clearcoatRoughness: 0.25 }) : (o.material as THREE.Material).clone();
      if (!m.transparent && m instanceof THREE.MeshStandardMaterial) dusty(m, dust);
      own.set(o.material, m);
    }
    o.material = m;
  });
  return out;
}
