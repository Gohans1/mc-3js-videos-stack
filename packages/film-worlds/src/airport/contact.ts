import * as THREE from "three";

const SIZE = 4096;
const LAYER = 29;
const BELOW = 30;
const ABOVE = 5;

const uniforms = {
  uContact: { value: null as THREE.Texture | null },
  uContactBox: { value: new THREE.Vector4() },
};

export interface ContactShade {
  follow: (camera: THREE.PerspectiveCamera) => void;
  dispose: () => void;
}

export function makeContactShade(renderer: THREE.WebGLRenderer, things: () => THREE.Object3D[]): ContactShade {
  // Heights go to a filtered colour map: read from the depth buffer, which cannot be filtered, the shade came out in square blocks.
  renderer.getContext().getExtension("OES_texture_float_linear");
  const target = new THREE.WebGLRenderTarget(SIZE, SIZE, { format: THREE.RedFormat, type: THREE.FloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  const outline = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide, blending: THREE.NoBlending });
  const view = new THREE.Scene();
  view.overrideMaterial = outline;
  const upwards = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, BELOW + ABOVE);
  upwards.layers.set(LAYER);
  upwards.up.set(0, 0, 1);
  const ahead = new THREE.Vector3();
  const clear = new THREE.Color();
  return {
    follow(camera) {
      const half = 6.5 / Math.tan(THREE.MathUtils.degToRad(Math.min(camera.fov, 100)) / 2);
      camera.getWorldDirection(ahead).setY(0).multiplyScalar(half * 0.9);
      const texel = (half * 2) / SIZE;
      const x = Math.round((camera.position.x + ahead.x) / texel) * texel;
      const z = Math.round((camera.position.z + ahead.z) / texel) * texel;
      const low = camera.position.y - BELOW;
      Object.assign(upwards, { left: -half, right: half, top: half, bottom: -half });
      upwards.updateProjectionMatrix();
      upwards.position.set(x, low, z);
      upwards.lookAt(x, low + 1, z);
      view.children = things();
      for (const thing of view.children) thing.traverse((o) => void (o.castShadow && o.layers.enable(LAYER)));
      const before = renderer.getRenderTarget();
      const { autoClear } = renderer;
      const alpha = renderer.getClearAlpha();
      renderer.getClearColor(clear);
      renderer.setClearColor(0x000000, 0);
      renderer.autoClear = true;
      renderer.setRenderTarget(target);
      renderer.render(view, upwards);
      renderer.setRenderTarget(before);
      renderer.setClearColor(clear, alpha);
      renderer.autoClear = autoClear;
      uniforms.uContact.value = target.texture;
      uniforms.uContactBox.value.set(x - half, z - half, 1 / (half * 2), low);
    },
    dispose() {
      uniforms.uContact.value = null;
      uniforms.uContactBox.value.set(0, 0, 0, 0);
      target.dispose();
      outline.dispose();
    },
  };
}

export const CONTACT = {
  uniforms,
  vertexPars: "varying vec3 vContactAt;",
  vertex: "vContactAt = (modelMatrix * vec4(transformed, 1.0)).xyz;",
  fragmentPars: `
varying vec3 vContactAt;
uniform highp sampler2D uContact;
uniform vec4 uContactBox;
float contactShade() {
  if (uContactBox.z == 0.0) return 1.0;
  vec2 at = (vContactAt.xz - uContactBox.xy) * uContactBox.z;
  vec2 rim = min(at, 1.0 - at);
  float seen = smoothstep(0.0, 0.05, min(rim.x, rim.y));
  if (seen == 0.0) return 1.0;
  float shut = 0.0;
  for (int i = 0; i < 16; i++) {
    float turn = float(i) * 0.3926991;
    vec2 way = vec2(cos(turn), sin(turn)) * uContactBox.z;
    float reach = 0.012 * (1.0 + fract(float(i) * 0.618034));
    float top = 0.0;
    float foot = 1.0;
    for (int k = 0; k < 6; k++) {
      float high = uContactBox.w + ${(BELOW + ABOVE).toFixed(1)} * (1.0 - textureLod(uContact, at + way * reach, 0.0).r) - vContactAt.y;
      if (high > -0.015) {
        high = max(high, 0.0);
        float across = reach * reach;
        float upper = (high + 0.5) * (high + 0.5);
        top = max(top, upper / (upper + across) * (1.0 - across / 0.64));
        foot = min(foot, high * high / (high * high + across));
      }
      reach *= 2.0;
    }
    shut += max(0.0, top - foot);
  }
  return 1.0 - seen * shut / 16.0;
}`,
};
