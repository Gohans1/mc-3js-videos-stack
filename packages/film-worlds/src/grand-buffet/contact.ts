import * as THREE from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import type { V3 } from "./layout";

export interface Ground {
  name: string;
  parent: THREE.Object3D;
  at: V3;
  w: number;
  d: number;
  reach: number;
  strength?: number;
  px?: number;
  hide?: (o: THREE.Object3D) => boolean;
}

const LIFT = 0.0065;
const soft = { depthWrite: false, transparent: true, toneMapped: false, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 } as const;

const aoMaterial = () =>
  new THREE.ShaderMaterial({
    uniforms: { near: { value: null }, top: { value: null }, size: { value: new THREE.Vector2() }, reach: { value: 1 }, strength: { value: 1 } },
    vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader: `
      varying vec2 vUv;
      uniform sampler2D near;
      uniform sampler2D top;
      uniform vec2 size;
      uniform float reach;
      uniform float strength;
      const int TURNS = 20;
      const int TILTS = 5;
      const int STEPS = 9;
      void main() {
        float shut = 0.0;
        for (int i = 0; i < TURNS; i++) {
          float a = (float(i) + 0.5) * 6.2831853 / float(TURNS);
          vec2 way = vec2(cos(a), sin(a));
          for (int j = 0; j < TILTS; j++) {
            float u = (float(j) + 0.5) / float(TILTS);
            float slope = sqrt(u / (1.0 - u));
            for (int k = 0; k < STEPS; k++) {
              float s = (float(k) + 0.5) / float(STEPS);
              float y = reach * s * s;
              vec2 p = vUv + way * slope * y / size;
              if (p.x < 0.0 || p.y < 0.0 || p.x > 1.0 || p.y > 1.0) break;
              float closeness = texture2D(near, vec2(p.x, 1.0 - p.y)).r;
              if (closeness > 0.0 && (1.0 - closeness) * reach <= y) { shut += 1.0; break; }
            }
          }
        }
        shut /= float(TURNS * TILTS);
        gl_FragColor = vec4(vec3(step(0.001, texture2D(top, vUv).r) * shut * strength), 1.0);
      }`,
    depthTest: false,
    depthWrite: false,
  });

export function contactShade(renderer: THREE.WebGLRenderer, scene: THREE.Scene, grounds: Ground[]) {
  const depth = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  const face = new THREE.MeshDepthMaterial();
  const ao = aoMaterial();
  const quad = new FullScreenQuad(ao);
  const camera = new THREE.OrthographicCamera();
  const before = { background: scene.background, shadows: renderer.shadowMap.autoUpdate, clear: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), auto: renderer.autoClear };
  scene.background = null;
  renderer.shadowMap.autoUpdate = false;
  renderer.autoClear = true;
  renderer.setClearColor(0x000000, 1);
  scene.updateMatrixWorld(true);
  const films: THREE.Mesh[] = [];
  for (const g of grounds) {
    const long = g.px ?? 1024;
    const k = long / Math.max(g.w, g.d);
    const [pw, ph] = [Math.max(8, Math.round(g.w * k)), Math.max(8, Math.round(g.d * k))];
    const shot = () => new THREE.WebGLRenderTarget(pw, ph, { type: THREE.HalfFloatType, format: THREE.RedFormat });
    const [near, top] = [shot(), shot()];
    const hidden: THREE.Object3D[] = [];
    scene.traverse((o) => {
      const clear = o instanceof THREE.Mesh && !Array.isArray(o.material) && /glass/.test(o.material.name);
      if (o.visible && (clear || o.userData.film || o.userData.shadeless || o.name === "Steam" || g.hide?.(o))) hidden.push(o);
    });
    for (const o of hidden) o.visible = false;
    const look = (up: boolean, target: THREE.WebGLRenderTarget) => {
      Object.assign(camera, { left: -g.w / 2, right: g.w / 2, top: g.d / 2, bottom: -g.d / 2, near: 0, far: up ? g.reach : 0.03 });
      camera.updateProjectionMatrix();
      const here = new THREE.Matrix4().makeRotationX(up ? Math.PI / 2 : -Math.PI / 2).setPosition(g.at[0], g.at[1] + (up ? LIFT : 0.014), g.at[2]);
      here.premultiply(g.parent.matrixWorld).decompose(camera.position, camera.quaternion, camera.scale);
      camera.updateMatrixWorld(true);
      scene.overrideMaterial = up ? depth : face;
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(scene, camera);
      scene.overrideMaterial = null;
    };
    look(true, near);
    look(false, top);
    for (const o of hidden) o.visible = true;

    const painted = new THREE.WebGLRenderTarget(pw, ph, { format: THREE.RGFormat, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, anisotropy: 8, depthBuffer: false });
    Object.assign(ao.uniforms.near!, { value: near.texture });
    Object.assign(ao.uniforms.top!, { value: top.texture });
    ao.uniforms.size!.value.set(g.w, g.d);
    ao.uniforms.reach!.value = g.reach;
    ao.uniforms.strength!.value = g.strength ?? 0.85;
    renderer.setRenderTarget(painted);
    quad.render(renderer);
    renderer.setRenderTarget(null);
    near.dispose();
    top.dispose();

    const film = new THREE.Mesh(new THREE.PlaneGeometry(g.w, g.d).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: painted.texture, ...soft }));
    film.name = `Shade on ${g.name}`;
    film.position.set(g.at[0], g.at[1] + LIFT, g.at[2]);
    film.userData.film = true;
    g.parent.add(film);
    films.push(film);
  }
  scene.background = before.background;
  renderer.shadowMap.autoUpdate = before.shadows;
  renderer.autoClear = before.auto;
  renderer.setClearColor(before.clear, before.alpha);
  for (const m of [depth, face, ao]) m.dispose();
  quad.dispose();
  return films;
}

export function softSpots(count: number, name: string) {
  const strength = new THREE.InstancedBufferAttribute(new Float32Array(count), 1).setUsage(THREE.DynamicDrawUsage);
  const geometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  geometry.setAttribute("strength", strength);
  const material = new THREE.ShaderMaterial({
    ...soft,
    vertexShader: "attribute float strength; varying vec2 vAt; varying float vStrength; void main() { vAt = uv * 2.0 - 1.0; vStrength = strength; gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0); }",
    fragmentShader: "varying vec2 vAt; varying float vStrength; void main() { float k = 1.0 - smoothstep(0.3, 1.0, length(vAt)); gl_FragColor = vec4(0.0, 0.0, 0.0, k * vStrength); }",
  });
  const spots = new THREE.InstancedMesh(geometry, material, count);
  spots.name = name;
  spots.frustumCulled = false;
  spots.userData.film = true;
  const m = new THREE.Matrix4();
  const at = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const size = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const set = (i: number, [x, y, z]: V3, w: number, d: number, yaw: number, k: number) => {
    spots.setMatrixAt(i, m.compose(at.set(x, y, z), turn.setFromAxisAngle(up, yaw), size.set(w, 1, d)));
    strength.setX(i, k);
    spots.instanceMatrix.needsUpdate = true;
    strength.needsUpdate = true;
  };
  return { mesh: spots, set };
}

type Shape = "fall" | "pool" | "scallop";
const fade = (a: number, b: number, x: number) => THREE.MathUtils.smoothstep(x, a, b);
const SHAPES: Record<Shape, (u: number, v: number) => number> = {
  fall: (u, v) => (v / (1 + 3.2 * (1 - v))) ** 1.4 * fade(0, 0.06, u) * fade(0, 0.06, 1 - u),
  pool: (u, v) => Math.max(0, 1 - (u * 2 - 1) ** 2 - (v * 2 - 1) ** 2) ** 2,
  scallop: (u, v) => {
    const down = 1 - v;
    const half = 0.1 + 0.4 * Math.sqrt(down);
    return fade(0, 0.5, 1 - Math.min(1, Math.abs(u - 0.5) / half)) * fade(0, 0.12, down) * (1 - down) ** 1.3;
  },
};
const drawn = new Map<Shape, THREE.DataTexture>();
function gradient(shape: Shape) {
  const n = 96;
  if (!drawn.has(shape)) {
    const data = new Float32Array(n * n * 4);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) data.fill(SHAPES[shape]((i + 0.5) / n, (j + 0.5) / n), (j * n + i) * 4, (j * n + i) * 4 + 4);
    const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.FloatType);
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    drawn.set(shape, t);
  }
  return drawn.get(shape)!;
}

const flatOut = (at: V3, w: number, d: number, yaw = 0) => new THREE.Matrix4().compose(new THREE.Vector3(...at), new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, yaw, 0, "YXZ")), new THREE.Vector3(w, d, 1));
export function toeGlow(parent: THREE.Object3D, w: number, d: number, gain = 1.5) {
  const [out, y] = [0.3, 0.0078];
  glowOn(parent, "Toe light on the floor", "fall", gain, [
    flatOut([0, y, d / 2 + out / 2 - 0.05], w, out),
    flatOut([0, y, -d / 2 - out / 2 + 0.05], w, out, Math.PI),
    flatOut([w / 2 + out / 2 - 0.05, y, 0], d, out, Math.PI / 2),
    flatOut([-w / 2 - out / 2 + 0.05, y, 0], d, out, -Math.PI / 2),
  ]);
}
export const poolOn = (parent: THREE.Object3D, name: string, gain: number, spots: { at: V3; w: number; d: number }[], colour?: string) => glowOn(parent, name, "pool", gain, spots.map((s) => flatOut(s.at, s.w, s.d)), colour);

export function glowOn(parent: THREE.Object3D, name: string, shape: Shape, gain: number, spots: THREE.Matrix4[], colour = "#ffcf9a") {
  const material = new THREE.MeshBasicMaterial({
    map: gradient(shape),
    color: new THREE.Color(colour).multiplyScalar(gain),
    ...soft,
    blending: THREE.CustomBlending,
    blendSrc: THREE.DstColorFactor,
    blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  });
  const cards = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), material, spots.length);
  spots.forEach((s, i) => cards.setMatrixAt(i, s));
  cards.name = name;
  cards.userData.film = true;
  parent.add(cards);
  return cards;
}
