import { addMaterialHook } from "film-stage/material-hooks";
import { axisSteps, tensorGrid } from "film-stage/nature";
import * as THREE from "three";
import { Reflector } from "three/addons/objects/Reflector.js";

import type { Stage } from "./area";
import type { Height, Range } from "./land";

export interface RiverOptions {
  heightAt: Height;
  level: number;
  extent: readonly [x0: number, x1: number, z0: number, z1: number];
  focus: { x: readonly Range[]; z: readonly Range[] };
  flow: readonly [x: number, z: number];
  silt: string;
  murk?: number;
  chop?: number;
  mirror?: boolean;
}

const PARS = `
varying vec3 vRiver;
varying float vDepth;
uniform float uRiverTime;
uniform vec2 uFlow;
uniform vec3 uRiver;
vec3 riverNormal;
float riverFoam;
float riverHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec3 riverNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f), du = 6.0 * f * (1.0 - f);
  float a = riverHash(i), b = riverHash(i + vec2(1, 0)), c = riverHash(i + vec2(0, 1)), d = riverHash(i + vec2(1, 1));
  return vec3(a + (b - a) * u.x + (c - a) * u.y + (a - b - c + d) * u.x * u.y, du * (vec2(b - a, c - a) + (a - b - c + d) * u.yx));
}
vec2 riverSlope(vec2 p, float size) {
  vec2 along = normalize(uFlow), across = vec2(-along.y, along.x);
  vec2 q = vec2(dot(p, along), dot(p, across));
  float speed = length(uFlow) * uRiverTime;
  vec2 s = vec2(0.0);
  float f = 0.42, a = 0.2;
  for (int i = 0; i < 6; i++) {
    float fi = float(i), keep = 1.0 - smoothstep(0.25, 0.8, size * f);
    vec2 bend = 0.5 * vec2(sin(q.y * f * 0.7 + fi), sin(q.x * f * 0.5 + fi * 2.0));
    vec3 n = riverNoise((q * vec2(0.62, 1.25) + bend) * f - vec2(speed * f * (0.55 + 0.12 * fi), fi * 3.7 - 0.13 * uRiverTime * sin(fi)));
    s += n.yz * vec2(0.62, 1.25) * a * keep;
    f *= 1.93; a *= 0.86;
  }
  return along * s.x + across * s.y;
}`;

const MIRROR = `
{ vec2 waves = riverNormal.xz;
  vec4 plane = uMirrorAt * vec4(vRiver.x, -vRiver.z, 0.0, 1.0);
  vec2 at = plane.xy / plane.w + waves * vec2(0.05, 0.16);
  float smear = 0.004 + 0.012 * smoothstep(0.0, 1.5, length(fwidth(vRiver.xz)));
  vec3 seenIn = vec3(0.0);
  for (int i = -3; i <= 3; i++) seenIn += min(texture2D(uMirror, clamp(at + vec2(0.0, float(i) * smear), 0.001, 0.999)).rgb, vec3(12.0));
  float facing = clamp(dot(normalize(cameraPosition - vRiver), normalize(vec3(waves.x, 1.0, waves.y))), 0.0, 1.0);
  reflectedLight.indirectSpecular = seenIn / 7.0 * (0.02 + 0.98 * pow(1.0 - facing, 5.0)) * (1.0 - riverFoam); }`;

export function river(stage: Stage, o: RiverOptions) {
  const [x0, x1, z0, z1] = o.extent;
  const geometry = tensorGrid(axisSteps(x0, x1, o.focus.x, 0.8, 0.03), axisSteps(z0, z1, o.focus.z, 0.6, 0.03), () => o.level);
  const p = geometry.getAttribute("position");
  geometry.setAttribute("aDepth", new THREE.BufferAttribute(Float32Array.from({ length: p.count }, (_, i) => o.level - o.heightAt(p.getX(i), p.getZ(i))), 1));
  geometry.computeVertexNormals();
  const time = { value: 0 };
  const glass = o.mirror ? new Reflector(new THREE.PlaneGeometry(1, 1), { textureWidth: 1600, textureHeight: 900, clipBias: 0.002 }) : undefined;
  const material = new THREE.MeshPhysicalMaterial({ name: "river", roughness: 0.05, metalness: 0, ior: 1.33, transparent: true, depthWrite: false });
  addMaterialHook(material, {
    id: "korea-river",
    key: `korea-river-${o.murk ?? 0.5}-${o.chop ?? 1}-${!!glass}`,
    uniforms: { uRiverTime: time, uFlow: { value: new THREE.Vector2(...o.flow) }, uRiver: { value: new THREE.Color(o.silt) }, ...(glass && { uMirror: { value: glass.getRenderTarget().texture }, uMirrorAt: (glass.material as THREE.ShaderMaterial).uniforms.textureMatrix! }) },
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float aDepth;\nvarying vec3 vRiver;\nvarying float vDepth;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvRiver = (modelMatrix * vec4(position, 1.0)).xyz;\nvDepth = aDepth;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\n${PARS}${glass ? "\nuniform sampler2D uMirror;\nuniform mat4 uMirrorAt;" : ""}`)
        .replace("#include <map_fragment>", `{
  if (vDepth < -0.02) discard;
  vec2 xz = vRiver.xz;
  float size = length(fwidth(xz));
  float shoal = 1.0 - smoothstep(0.1, 0.8, vDepth);
  vec2 slope = riverSlope(xz, size) * ${(0.34 * (o.chop ?? 1)).toFixed(3)} * (1.0 + 1.2 * shoal);
  riverNormal = normalize(vec3(-slope.x, 1.0, -slope.y));
  float broken = length(slope) * (0.35 + shoal);
  riverFoam = smoothstep(0.42, 0.8, broken) * 0.6 * (1.0 - smoothstep(0.05, 0.4, size));
  float slick = riverNoise(xz * vec2(0.03, 0.11) - uFlow * uRiverTime * 0.02).x;
  diffuseColor.rgb = mix(uRiver * mix(1.25, 0.85, smoothstep(0.2, 2.0, vDepth)) * (0.92 + 0.16 * slick), vec3(0.62, 0.6, 0.55), riverFoam);
  float seen = clamp(1.0 - dot(normalize(cameraPosition - vRiver), riverNormal), 0.0, 1.0);
  diffuseColor.a = clamp(smoothstep(-0.02, ${(o.murk ?? 0.5).toFixed(2)}, vDepth) * 0.97 + pow(seen, 4.0) * 0.6 * smoothstep(-0.02, 0.06, vDepth) + riverFoam, 0.0, 1.0);
}`)
        .replace("#include <roughnessmap_fragment>", "float roughnessFactor = mix(roughness, 0.3, smoothstep(0.05, 1.6, length(fwidth(vRiver.xz)))) + riverFoam * 0.5;")
        .replace("#include <normal_fragment_maps>", "normal = normalize((viewMatrix * vec4(riverNormal, 0.0)).xyz);")
        .replace("#include <aomap_fragment>", glass ? MIRROR : "");
    },
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "River";
  mesh.receiveShadow = true;
  mesh.renderOrder = 2;
  if (glass) {
    glass.rotation.x = -Math.PI / 2;
    glass.position.y = o.level;
    glass.updateMatrixWorld();
    mesh.onBeforeRender = (renderer, scene, camera) => {
      mesh.visible = false;
      glass.onBeforeRender(renderer, scene, camera, mesh.geometry, material, null as never);
      mesh.visible = true;
    };
    mesh.userData.mirror = glass;
  }
  stage.add(mesh);
  stage.tick((t) => void (time.value = t));
}
