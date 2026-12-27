import { addMaterialHook } from "film-stage/material-hooks";
import * as THREE from "three";

/** The dusty air of a hall: it veils what is far away and shows the sun as shafts where the shadow map lets it through. */
const uniforms = {
  uAir: { value: 0 },
  uAirVeil: { value: 0 },
  uAirMin: { value: new THREE.Vector3() },
  uAirMax: { value: new THREE.Vector3() },
  uAirSun: { value: new THREE.Color(0, 0, 0) },
  uAirTo: { value: new THREE.Vector3(0, 1, 0) },
  uAirPlace: { value: new THREE.Matrix4() },
};

export function breathe(material: THREE.MeshStandardMaterial) {
  if (material.transparent) return;
  addMaterialHook(material, {
    id: "airport-air",
    key: "airport-air",
    uniforms,
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vAirAt;")
        .replace("#include <fog_vertex>", `#include <fog_vertex>
vec4 airAt = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  airAt = instanceMatrix * airAt;
#endif
vAirAt = (modelMatrix * airAt).xyz;`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>
varying vec3 vAirAt;
uniform float uAir;
uniform float uAirVeil;
uniform vec3 uAirMin;
uniform vec3 uAirMax;
uniform vec3 uAirSun;
uniform vec3 uAirTo;
uniform mat4 uAirPlace;`)
        .replace("#include <tonemapping_fragment>", `if (uAir > 0.0) {
  vec3 ray = vAirAt - cameraPosition;
  float far = length(ray);
  ray /= far;
  vec3 inverse = 1.0 / (ray + vec3(equal(ray, vec3(0.0))) * 1e-5);
  vec3 a = (uAirMin - cameraPosition) * inverse;
  vec3 b = (uAirMax - cameraPosition) * inverse;
  vec3 low = min(a, b);
  vec3 high = max(a, b);
  float from = max(0.0, max(low.x, max(low.y, low.z)));
  float to = min(far, min(high.x, min(high.y, high.z)));
  if (to > from) {
    float through = exp(-uAir * 0.3 * (to - from));
    gl_FragColor.rgb = gl_FragColor.rgb * through + uAirVeil * (1.0 - through);
    #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
      float pace = (to - from) / 20.0;
      float start = from + pace * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      float lit = 0.0;
      for (int i = 0; i < 20; i++) {
        vec3 seen = (uAirPlace * vec4(cameraPosition + ray * (start + pace * float(i)), 1.0)).xyz;
        vec2 rim = min(seen.xy, 1.0 - seen.xy);
        if (min(rim.x, rim.y) > 0.0) lit += step(seen.z, textureLod(directionalShadowMap[0], seen.xy, 0.0).r);
      }
      float ahead = 1.4225 - 1.3 * dot(ray, uAirTo);
      gl_FragColor.rgb += uAirSun * uAir * lit * pace * 0.04595 / (ahead * sqrt(ahead));
    #endif
  }
}
#include <tonemapping_fragment>`);
    },
  });
}

/** `density`: share of the sun one metre of air scatters; the veil of the room's own light is thinner, or everything black near the camera goes grey. Returns how to clear the air again. */
export function fillAir(density: number, box: THREE.Box3, mean: number, sun?: THREE.DirectionalLight): () => void {
  uniforms.uAir.value = density;
  uniforms.uAirVeil.value = mean;
  uniforms.uAirMin.value.copy(box.min);
  uniforms.uAirMax.value.copy(box.max);
  uniforms.uAirSun.value.setScalar(0);
  if (sun) {
    uniforms.uAirSun.value.copy(sun.color).multiplyScalar(sun.intensity);
    uniforms.uAirTo.value.copy(sun.position).sub(sun.target.position).normalize();
    uniforms.uAirPlace.value = sun.shadow.matrix;
  }
  return () => {
    uniforms.uAir.value = 0;
  };
}
