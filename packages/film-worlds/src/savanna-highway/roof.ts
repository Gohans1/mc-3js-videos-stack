import * as THREE from "three";
import { addMaterialHook } from "film-stage/material-hooks";
import { CULVERT, CULVERT_MOUTH, TUNNEL_Z } from "./layout";

const f = (n: number) => n.toFixed(3);

export function createTube() {
  const uniform = { value: new THREE.Vector4(0, CULVERT.floor, CULVERT.floor, 0) };
  const v = uniform.value;
  return {
    uniform,
    set(halfWide: number, roof: number, on: boolean) {
      v.set(halfWide, CULVERT.floor, roof, on ? 1 : 0);
    },
    openAt(p: THREE.Vector3) {
      const depth = CULVERT_MOUTH - Math.abs(p.x);
      if (depth <= 0 || v.w < 0.5) return 1;
      const under = Math.abs(p.z - TUNNEL_Z) < v.x + WALL && p.y < v.z + 0.02;
      if (!under) return 1;
      const hole = 2 * v.x * (v.z - v.y);
      const sky = (d: number) => hole / (hole + SPREAD * d * d);
      return THREE.MathUtils.clamp(sky(depth) + sky(2 * CULVERT_MOUTH - depth), 0.02, 1);
    },
  };
}
export type Tube = ReturnType<typeof createTube>;
const WALL = 0.6;
const SPREAD = 2.5;

const ROOF_GLSL =  `
uniform vec4 uTube;
float roofSky(float hole, float d) {
  return hole / (hole + ${f(SPREAD)} * d * d);
}
float roofOpen(vec3 p) {
  float depth = ${f(CULVERT_MOUTH)} - abs(p.x);
  if (depth <= 0.0 || uTube.w < 0.5) return 1.0;
  float under = abs(p.z - ${f(TUNNEL_Z)}) < uTube.x + ${f(WALL)} && p.y < uTube.z + 0.02 ? 1.0 : 0.0;
  float hole = 2.0 * uTube.x * (uTube.z - uTube.y);
  float open = clamp(roofSky(hole, depth) + roofSky(hole, ${f(2 * CULVERT_MOUTH)} - depth), 0.02, 1.0);
  return mix(1.0, open, under);
}

// 1 where the ray from p towards a directional light leaves the tube through a mouth, 0 where its roof, floor or
// walls stop it first; each of these is a distance along that ray.
float roofSun(vec3 p, vec3 l) {
  float mouth = ${f(CULVERT_MOUTH)};
  float halfWide = uTube.x;
  if (uTube.w < 0.5 || abs(p.x) > mouth || abs(p.z - ${f(TUNNEL_Z)}) > halfWide + 0.05 || p.y > uTube.z + 0.02) return 1.0;
  float leave = (mouth - p.x * sign(l.x)) / max(abs(l.x), 1e-4);
  float lid = l.y > 1e-4 ? (uTube.z - p.y) / l.y : l.y < -1e-4 ? (uTube.y - p.y) / l.y : 1e6;
  float side = max(0.0, halfWide - (p.z - ${f(TUNNEL_Z)}) * sign(l.z)) / max(abs(l.z), 1e-4);
  return smoothstep(-0.2, 0.2, min(lid, side) - leave);
}
`;
const DIR_LIGHT = /(getDirectionalLightInfo\([\s\S]*?)(RE_Direct\()/;

export function roofShade(material: THREE.MeshStandardMaterial, key: string, tube: Tube) {
  addMaterialHook(material, {
    id: `roof-${key}`,
    key: `roof-${key}`,
    priority: 20,
    uniforms: { uTube: tube.uniform },
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vRoofW;")
        .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvRoofW = (modelMatrix * vec4(transformed, 1.0)).xyz;");
      let frag = shader.fragmentShader
        .replace("#include <common>", `#include <common>\nvarying vec3 vRoofW;\n${ROOF_GLSL}`)
        .replace("#include <lights_fragment_end>", "#include <lights_fragment_end>\n{ float open = roofOpen(vRoofW); reflectedLight.indirectDiffuse *= open; reflectedLight.indirectSpecular *= open; }");
      frag = frag.replace("#include <lights_fragment_begin>", `${THREE.ShaderChunk.lights_fragment_begin}\n/*fs-after:lights_fragment_begin*/`);
      if (!DIR_LIGHT.test(frag)) throw new Error(`roofShade(${key}): no directional light loop to stop at the roof`);
      shader.fragmentShader = frag.replace(DIR_LIGHT, "$1\ndirectLight.color *= roofSun(vRoofW, (vec4(directLight.direction, 0.0) * viewMatrix).xyz);\n$2");
    },
  });
  return material;
}
