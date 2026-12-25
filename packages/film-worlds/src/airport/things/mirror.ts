import * as THREE from "three";
import { Reflector } from "three/addons/objects/Reflector.js";

const GLASS = {
  name: "Mirror",
  uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null } },
  vertexShader: `
    uniform mat4 textureMatrix;
    varying vec4 vSeen;
    void main() { vSeen = textureMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform vec3 color;
    uniform sampler2D tDiffuse;
    varying vec4 vSeen;
    void main() { gl_FragColor = vec4(texture2DProj(tDiffuse, vSeen).rgb * color, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};

/**
 * A real mirror: it draws the room a second time from the other side of the glass, people included. Centred, facing +z.
 * Put a `chrome` box of the same size 2 mm behind it: the light bake sees that one.
 */
export function mirror(w: number, h: number, tint = "#e6ebe9") {
  const tall = Math.min(1024, Math.round(h * 1100));
  const glass = new Reflector(new THREE.PlaneGeometry(w, h), { color: tint, textureWidth: Math.min(2048, Math.round((tall * w) / h)), textureHeight: tall, clipBias: 0.002, shader: GLASS });
  glass.userData.noBake = true;
  return glass;
}
