import { loadSky } from "film-stage/assets";
import * as THREE from "three";

import { asset } from "./assets";

export const SKIES = {
  clear: asset("hdri/kloofendal_48d_partly_cloudy_puresky_4k.hdr"),
} as const;
export type SkyName = keyof typeof SKIES;

export interface SkyLook {
  name: SkyName;
  to?: SkyName;
  mix?: number;
  sunAzimuth: number;
  gain: number;
  tint?: THREE.ColorRepresentation;
  haze: THREE.ColorRepresentation;
  hazeAmount: number;
  env: number;
}

function averageSky(equirect: THREE.DataTexture) {
  const { data, width, height } = equirect.image as unknown as { data: Uint16Array; width: number; height: number };
  const sum = [0, 0, 0];
  let weight = 0;
  const half = THREE.DataUtils.fromHalfFloat;
  for (let row = 0; row < height / 2; row += 16) {
    const el = (0.5 - (row + 0.5) / height) * Math.PI;
    const w = Math.cos(el) * Math.sin(el);
    for (let c = 0; c < width; c += 16) {
      const i = (row * width + c) * 4;
      for (let k = 0; k < 3; k++) sum[k]! += Math.min(half(data[i + k]!), 6) * w;
      weight += w;
    }
  }
  return new THREE.Color(sum[0]! / weight, sum[1]! / weight, sum[2]! / weight);
}

export async function buildSky(renderer: THREE.WebGLRenderer) {
  const names = Object.keys(SKIES) as SkyName[];
  const loaded = await Promise.all(names.map((n) => loadSky(renderer, SKIES[n], { backdrop: "none", keepEquirect: true, sun: "key" })));
  const skies = Object.fromEntries(
    names.map((n, i) => {
      const t = loaded[i]!.equirect as THREE.DataTexture;
      t.minFilter = THREE.LinearFilter;
      t.wrapS = THREE.RepeatWrapping;
      t.needsUpdate = true;
      return [n, { ...loaded[i]!, average: averageSky(t) }];
    }),
  ) as Record<SkyName, (typeof loaded)[number] & { average: THREE.Color }>;
  const uniforms = {
    tSky: { value: skies.clear.equirect as THREE.Texture },
    tSkyTo: { value: skies.clear.equirect as THREE.Texture },
    uMix: { value: 0 },
    uTurn: { value: 0 },
    uTurnTo: { value: 0 },
    uGain: { value: new THREE.Color(1, 1, 1) },
    uHaze: { value: new THREE.Color() },
    uHazeAmount: { value: 0 },
  };
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(1, 48, 32),
    new THREE.ShaderMaterial({
      name: "Sky dome",
      uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      vertexShader:  `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  gl_Position = p.xyww;
}`,
      fragmentShader:  `
#include <common>
varying vec3 vDir;
uniform sampler2D tSky, tSkyTo;
uniform float uTurn, uTurnTo, uMix, uHazeAmount;
uniform vec3 uGain, uHaze;
vec3 panorama(sampler2D sky, vec3 d, float turn) {
  vec3 q = d;
  q.y = max(q.y, 0.004);
  float c = cos(turn), s = sin(turn);
  q.xz = vec2(c * q.x - s * q.z, s * q.x + c * q.z);
  vec2 uv = vec2(atan(q.z, q.x) * RECIPROCAL_PI2 + 0.5, asin(clamp(q.y, -1.0, 1.0)) * RECIPROCAL_PI + 0.5);
  return textureLod(sky, uv, 0.0).rgb;
}
void main() {
  vec3 d = normalize(vDir);
  vec3 col = mix(panorama(tSky, d, uTurn), panorama(tSkyTo, d, uTurnTo), uMix) * uGain;
  col = mix(col, uHaze, uHazeAmount * exp(-max(d.y, 0.0) * 7.0));
  gl_FragColor = vec4(min(col, vec3(60.0)), 1.0);
}`,
    }),
  );
  dome.name = "Sky";
  dome.frustumCulled = false;
  dome.renderOrder = -10;
  dome.castShadow = false;
  return {
    dome,
    sun: (name: SkyName) => skies[name].sun,
    set(scene: THREE.Scene, look: SkyLook) {
      const sky = skies[look.name];
      const to = skies[look.to ?? look.name];
      const turn = look.sunAzimuth - sky.sun.azimuth;
      uniforms.tSky.value = sky.equirect;
      uniforms.uTurn.value = THREE.MathUtils.degToRad(turn);
      uniforms.tSkyTo.value = to.equirect;
      uniforms.uTurnTo.value = THREE.MathUtils.degToRad(look.sunAzimuth - to.sun.azimuth);
      uniforms.uMix.value = look.mix ?? 0;
      uniforms.uGain.value.set(look.tint ?? "#ffffff").multiplyScalar(look.gain);
      uniforms.uHaze.value.set(look.haze);
      uniforms.uHazeAmount.value = look.hazeAmount;
      scene.environment = sky.env;
      scene.environmentRotation.set(0, THREE.MathUtils.degToRad(turn), 0);
      scene.environmentIntensity = look.env;
    },
    dispose() {
      for (const s of Object.values(skies)) s.dispose();
      dome.geometry.dispose();
      dome.material.dispose();
    },
  };
}
export type Sky = Awaited<ReturnType<typeof buildSky>>;
