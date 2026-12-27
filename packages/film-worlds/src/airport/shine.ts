import { addMaterialHook } from "film-stage/material-hooks";
import * as THREE from "three";
import { Reflector } from "three/addons/objects/Reflector.js";

/** Off while light probes are taken: a reflection is right for one camera only. */
export const SHINE = { value: 1 };

/** Floors that lie at height `y` mirror what stands on them, blurred by their own roughness. */
export function polish(floors: readonly THREE.Mesh[], y = 0): () => void {
  if (!floors.length) return () => {};
  const glass = new Reflector(new THREE.PlaneGeometry(1, 1), { textureWidth: 1536, textureHeight: 864, multisample: 0, clipBias: 0.004 });
  glass.rotation.x = -Math.PI / 2;
  glass.position.y = y;
  glass.forceUpdate = true;
  glass.updateMatrixWorld();
  const seen = glass.getRenderTarget().texture;
  seen.generateMipmaps = true;
  seen.minFilter = THREE.LinearMipmapLinearFilter;
  const place = { value: new THREE.Matrix4() };
  const away = glass.matrixWorld.clone().invert();
  let drawing = false;
  const on = { value: 0 };
  let last = -1;
  const mirror: THREE.Mesh["onBeforeRender"] = (renderer, scene, camera) => {
    if (drawing || last === renderer.info.render.frame) return;
    const from = camera.matrixWorld.elements[13]! - y;
    on.value = SHINE.value && camera instanceof THREE.PerspectiveCamera && from > 0.01 ? 1 : 0;
    if (!on.value) return;
    drawing = true;
    on.value = 0;
    glass.onBeforeRender(renderer, scene, camera, glass.geometry, glass.material as THREE.Material, null as never);
    place.value.copy((glass.material as THREE.ShaderMaterial).uniforms.textureMatrix!.value as THREE.Matrix4).multiply(away);
    on.value = 1;
    drawing = false;
    last = renderer.info.render.frame;
  };
  for (const floor of floors) floor.onBeforeRender = mirror;
  for (const material of new Set(floors.map((f) => f.material as THREE.Material))) addMaterialHook(material, {
    id: "airport-shine",
    key: "airport-shine",
    uniforms: { uShineY: { value: y }, uShine: on, uShineSeen: { value: seen }, uShinePlace: place },
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nuniform mat4 uShinePlace;\nvarying vec4 vShineAt;\nvarying vec4 vShinePos;")
        .replace("#include <project_vertex>", "#include <project_vertex>\nvShinePos = modelMatrix * vec4(position, 1.0);\nvShinePos.w = normalize(mat3(modelMatrix) * normal).y;\nvShineAt = uShinePlace * vec4(vShinePos.xyz, 1.0);");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform float uShine;\nuniform float uShineY;\nuniform sampler2D uShineSeen;\nvarying vec4 vShineAt;\nvarying vec4 vShinePos;")
        .replace("#include <lights_fragment_end>", `if (uShine > 0.5 && abs(vShinePos.y - uShineY) < 0.03 && vShinePos.w > 0.99) {
  vec2 at = vShineAt.xy / vShineAt.w;
  float spread = material.roughness * 9.0;
  vec2 texel = exp2(spread) / vec2(textureSize(uShineSeen, 0));
  vec3 sum = textureLod(uShineSeen, at, spread).rgb * 0.25;
  for (int i = 0; i < 4; i++) {
    vec2 d = vec2(i < 2 ? -0.75 : 0.75, (i & 1) == 0 ? -0.75 : 0.75) * texel;
    sum += textureLod(uShineSeen, at + d, spread).rgb * 0.1875;
  }
  radiance = sum;
}
#include <lights_fragment_end>`);
    },
  });
  return () => glass.dispose();
}
