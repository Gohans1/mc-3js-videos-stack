import { mulberry32 } from "film-stage/random";
import { addMaterialHook } from "film-stage/material-hooks";
import * as THREE from "three";

import type { Area } from "./area";
import { polish } from "./shine";

export type Weather = "rain" | "snow" | "fog";

const TOP = 70;
const FLOOR = -30;
const PAVED = /^(slab|asphalt|concrete)$/;

/** Heights of whatever is highest at every point round the area, seen from above: below it no rain falls. */
function roofMap(renderer: THREE.WebGLRenderer, area: Area) {
  const { live, room, group } = area;
  const x = live ? live.centre[0] : (room.min[0] + room.max[0]) / 2;
  const z = live ? live.centre[2] : (room.min[2] + room.max[2]) / 2;
  const half = THREE.MathUtils.clamp(live?.radius ?? 0, 60, 120);
  const camera = new THREE.OrthographicCamera(-half, half, half, -half, 0, TOP - FLOOR);
  camera.position.set(x, TOP, z);
  camera.up.set(0, 0, -1);
  camera.lookAt(x, 0, z);
  const target = new THREE.WebGLRenderTarget(2048, 2048, { depthTexture: new THREE.DepthTexture(2048, 2048, THREE.FloatType), generateMipmaps: false });
  const scene = new THREE.Scene();
  scene.overrideMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const home = group.parent;
  scene.add(group);
  const before = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  renderer.clear();
  renderer.render(scene, camera);
  renderer.setRenderTarget(before);
  if (home) home.add(group);
  else scene.remove(group);
  scene.overrideMaterial.dispose();
  return { uniforms: { uRoof: { value: target.depthTexture }, uRoofAt: { value: new THREE.Vector3(x, z, half) } }, dispose: () => target.dispose() };
}

const ROOF = /* glsl */ `
uniform sampler2D uRoof;
uniform vec3 uRoofAt;
float roofOver(vec2 at) {
  vec2 uv = vec2(at.x - uRoofAt.x, uRoofAt.y - at.y) / (2.0 * uRoofAt.z) + 0.5;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return -1000.0;
  return ${TOP.toFixed(1)} - textureLod(uRoof, uv, 0.0).r * ${(TOP - FLOOR).toFixed(1)};
}
float skyHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float skyNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(skyHash(i), skyHash(i + vec2(1, 0)), f.x), mix(skyHash(i + vec2(0, 1)), skyHash(i + vec2(1, 1)), f.x), f.y);
}`;

const WET = /* glsl */ `
{
  float soak = smoothstep(0.35, 0.7, roughnessFactor) * (1.0 - metalnessFactor);
  float wet = skyOpen * smoothstep(-0.15, 0.5, skyUp);
  float deep = skyNoise(vSkyAt.xz * 0.13) * 0.6 + skyNoise(vSkyAt.xz * 0.55 + 7.0) * 0.28 + skyNoise(vSkyAt.xz * 2.7) * 0.12;
  float pool = skyOpen * smoothstep(0.975, 0.995, skyUp) * smoothstep(0.5, 0.58, deep);
  diffuseColor.rgb *= mix(1.0, 0.56, max(wet * soak, pool * 0.9));
  roughnessFactor = mix(roughnessFactor, min(roughnessFactor, mix(0.34, 0.2, smoothstep(0.35, 0.52, deep))), wet);
  roughnessFactor = mix(roughnessFactor, 0.035, pool);
  vec2 ring = vec2(0.0);
  float near = 1.0 - smoothstep(6.0, 22.0, length(vViewPosition));
  if (near * wet > 0.0) for (int i = 0; i < 3; i++) {
    vec2 q = vSkyAt.xz / 0.21 + float(i) * 17.3;
    vec2 id = floor(q);
    float beat = uSkyTime * 1.9 + skyHash(id + float(i)) * 9.0;
    vec2 c = vec2(skyHash(id + floor(beat) * 3.1), skyHash(id + 40.0 + floor(beat) * 5.7)) * 0.5 + 0.25;
    vec2 d = (fract(q) - c) * 0.21;
    float r = length(d), life = fract(beat);
    float front = (r - life * 0.055) / 0.007;
    ring += normalize(d + 1e-5) * sin(front * 3.0) * exp(-front * front) * (1.0 - life);
  }
  vec3 still = normalize((viewMatrix * vec4(ring.x * 0.5 * near, 1.0, ring.y * 0.5 * near, 0.0)).xyz);
  normal = normalize(mix(normal, still, max(pool, 0.35 * wet * smoothstep(0.97, 0.99, skyUp))));
}`;

const SNOWY = /* glsl */ `
{
  float drift = skyNoise(vSkyAt.xz * 0.35) * 0.55 + skyNoise(vSkyAt.xz * 1.9 + 3.0) * 0.3 + skyNoise(vSkyAt.xz * 9.0) * 0.15;
  float cover = skyOpen * smoothstep(0.3, 0.7, skyUp + (drift - 0.5) * 0.7);
  float swept = skyNoise(vec2(vSkyAt.x * 0.9, vSkyAt.z * 0.07)) * 0.55 + drift * 0.45;
  cover *= mix(1.0, 0.12 + 0.88 * smoothstep(0.42, 0.62, swept), uSwept);
  diffuseColor.rgb = mix(diffuseColor.rgb * mix(1.0, 0.7, skyOpen * uSwept), vec3(0.8, 0.83, 0.88) * (0.93 + 0.14 * drift), cover);
  roughnessFactor = mix(mix(roughnessFactor, 0.4, skyOpen * uSwept * 0.7), 0.9, cover);
  metalnessFactor *= 1.0 - cover;
  vec2 lump = vec2(skyNoise(vSkyAt.xz * 5.0 + 0.1) - skyNoise(vSkyAt.xz * 5.0), skyNoise(vSkyAt.xz * 5.0 + 9.1) - skyNoise(vSkyAt.xz * 5.0 + 9.0));
  normal = normalize(mix(normal, normalize((viewMatrix * vec4(lump.x * 1.6, 1.0, lump.y * 1.6, 0.0)).xyz), cover * 0.6));
}`;

const DROPS = /* glsl */ `
{
  vec3 out1 = inverseTransformDirection(normalize(vNormal), viewMatrix);
  float dry = min(roofOver(vSkyAt.xz + out1.xz * 0.5), roofOver(vSkyAt.xz - out1.xz * 0.5));
  if (dry < vSkyAt.y + 0.3) {
    vec2 pane = vec2(dot(vSkyAt.xz, vec2(-out1.z, out1.x)), vSkyAt.y);
    for (int i = 0; i < 3; i++) {
      float size = i == 0 ? 0.045 : i == 1 ? 0.02 : 0.011;
      vec2 q = pane / size;
      vec2 id = floor(q);
      float own = skyHash(id + float(i) * 31.0);
      if (own > 0.42) continue;
      if (i == 0) q.y += uSkyTime * 0.6 * step(own, 0.06), id.y = floor(q.y);
      vec2 d = fract(q) - 0.5 - (vec2(skyHash(id + 3.0), skyHash(id + 8.0)) - 0.5) * 0.4;
      float r = 0.12 + 0.17 * skyHash(id + 5.0);
      d.y *= 0.8;
      float inside = 1.0 - smoothstep(r * 0.82, r, length(d));
      if (inside <= 0.0) continue;
      float rim = smoothstep(0.35, 1.0, length(d) / r);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(mix(0.55, 0.06, rim * step(0.0, d.y) + 0.25 * rim)), inside);
      diffuseColor.a = max(diffuseColor.a, inside * (0.22 + 0.4 * rim));
      normal = normalize(normal + (viewMatrix * vec4(-out1.z * d.x / r, d.y / r, out1.x * d.x / r, 0.0)).xyz * 0.8 * inside);
    }
  }
}`;

function dampen(material: THREE.MeshStandardMaterial, kind: Weather, roof: Record<string, THREE.IUniform>, time: THREE.IUniform<number>) {
  const pane = material.name === "glass";
  if (pane && kind !== "rain") return;
  addMaterialHook(material, {
    id: "airport-weather",
    key: `airport-weather-${kind}-${pane}`,
    uniforms: { ...roof, uSkyTime: time, uSwept: { value: PAVED.test(material.name) ? 1 : 0 } },
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vSkyAt;").replace(
        "#include <project_vertex>",
        `#include <project_vertex>
vec4 skyAt = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
skyAt = instanceMatrix * skyAt;
#endif
vSkyAt = (modelMatrix * skyAt).xyz;`,
      );
      const surface = pane
        ? DROPS
        : `float skyUp = inverseTransformDirection(normalize(vNormal), viewMatrix).y * (gl_FrontFacing ? 1.0 : -1.0);
float skyOpen = 0.0;
for (int i = 0; i < 4; i++) skyOpen += step(roofOver(vSkyAt.xz + (vec2(i & 1, i >> 1) - 0.5) * 0.3 + (skyNoise(vSkyAt.xz * 3.0) - 0.5) * 0.3), vSkyAt.y + 0.12) * 0.25;
${kind === "rain" ? WET : kind === "snow" ? SNOWY : ""}`;
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\nvarying vec3 vSkyAt;\nuniform float uSkyTime;\nuniform float uSwept;${ROOF}`)
        .replace("#include <clearcoat_normal_fragment_maps>", `#include <clearcoat_normal_fragment_maps>\n${surface}`)
        /** Indoors the haze outside must not hang between the camera and the far wall. */
        .replace("#include <fog_fragment>", `#ifdef USE_FOG
if (roofOver(vSkyAt.xz) < vSkyAt.y + 0.3 || roofOver(cameraPosition.xz) < cameraPosition.y + 0.3) {
#include <fog_fragment>
}
#endif`);
    },
  });
}

const FALL = {
  rain: { count: 11000, box: [30, 17, 30], wind: [1.3, -8.4, 0.6], wide: 0.0011, shutter: 0.021 },
  snow: { count: 15000, box: [26, 14, 26], wind: [0.7, -1.15, 0.35], wide: 0.0065, shutter: 0 },
} as const;

function falling(kind: "rain" | "snow", roof: Record<string, THREE.IUniform>, time: THREE.IUniform<number>, lit: THREE.Color) {
  const { count, box, wind, wide, shutter } = FALL[kind];
  const random = mulberry32(12);
  const make = (n: number, vertexShader: string, fragmentShader: string) => {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute("aSeed", new THREE.InstancedBufferAttribute(Float32Array.from({ length: n * 4 }, () => random()), 4));
    g.instanceCount = n;
    const uniforms = { ...roof, uTime: time, uEye: { value: new THREE.Vector3() }, uPixel: { value: 0.001 }, uLit: { value: lit } };
    const m = new THREE.ShaderMaterial({ uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide, vertexShader: `${ROOF}\nattribute vec4 aSeed;\nuniform float uTime;\nuniform vec3 uEye;\nuniform float uPixel;\nvarying vec2 vAt;\nvarying float vSeen;\n${vertexShader}`, fragmentShader: `uniform vec3 uLit;\nvarying vec2 vAt;\nvarying float vSeen;\n${fragmentShader}` });
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.renderOrder = 6;
    Object.assign(mesh.userData, { offProbes: true, noBake: true, noShadow: true });
    mesh.onBeforeRender = (renderer, _, camera) => {
      uniforms.uEye.value.setFromMatrixPosition(camera.matrixWorld);
      uniforms.uPixel.value = 2 / (camera.projectionMatrix.elements[5]! * renderer.getDrawingBufferSize(new THREE.Vector2()).y);
      m.uniformsNeedUpdate = true;
    };
    return mesh;
  };
  const vec = (v: readonly number[]) => `vec3(${v.map((n) => n.toFixed(3)).join(", ")})`;
  const fall = make(count, `void main() {
  vec3 box = ${vec(box)};
  vec3 go = ${vec(wind)} * (0.82 + 0.36 * aSeed.w);
  vec3 p = mod(aSeed.xyz * box + go * uTime - uEye + box * 0.5, box) - box * 0.5 + uEye;
  ${kind === "snow" ? "p += vec3(sin(uTime * 1.1 + aSeed.w * 40.0), 0.0, cos(uTime * 0.9 + aSeed.x * 40.0)) * 0.12;" : ""}
  float far = distance(p, uEye);
  float size = ${wide} * (0.7 + 0.6 * aSeed.y);
  float drawn = max(size, far * uPixel * ${kind === "rain" ? "0.8" : "1.1"});
  vSeen = min(1.0, size / drawn) * smoothstep(${kind === "rain" ? "0.5, 1.4" : "0.35, 0.8"}, far);
  ${kind === "rain" ? `p += go * ${shutter} * position.y;
  p += normalize(cross(go, p - uEye)) * position.x * drawn;` : `vec3 right = normalize(cross(p - uEye, vec3(0.0, 1.0, 0.0)));
  p += (right * position.x + normalize(cross(right, p - uEye)) * (position.y - 0.5)) * drawn;`}
  if (roofOver(p.xz) > p.y) vSeen = 0.0;
  vAt = position.xy + vec2(0.0, -0.5);
  gl_Position = vSeen > 0.0 ? projectionMatrix * viewMatrix * vec4(p, 1.0) : vec4(0.0, 0.0, 2.0, 1.0);
}`, kind === "rain"
    ? "void main() { gl_FragColor = vec4(uLit * 1.25, vSeen * 0.5 * (1.0 - 2.0 * abs(vAt.x)) * (1.0 - 1.6 * abs(vAt.y))); }"
    : "void main() { gl_FragColor = vec4(uLit * 1.6, vSeen * (1.0 - smoothstep(0.25, 0.5, length(vAt)))); }");
  if (kind === "snow") return [fall];
  const splash = make(3600, `void main() {
  float beat = uTime * (3.2 + aSeed.w) + aSeed.z * 7.0;
  float life = fract(beat);
  vec2 box = vec2(24.0);
  vec2 at = mod(vec2(skyHash(aSeed.xy * 90.0 + floor(beat)), skyHash(aSeed.yz * 90.0 + floor(beat) * 1.7)) * box - uEye.xz + box * 0.5, box) - box * 0.5 + uEye.xz;
  vec3 p = vec3(at.x, roofOver(at), at.y);
  vec3 right = normalize(cross(p - uEye, vec3(0.0, 1.0, 0.0)));
  float size = (0.018 + 0.03 * aSeed.x) * sqrt(life);
  p += right * position.x * size * 1.7 + vec3(0.0, position.y * size, 0.0);
  vSeen = life < 0.6 && p.y > uEye.y - 9.0 && p.y < uEye.y + 1.0 ? 1.0 - life / 0.6 : 0.0;
  vAt = position.xy;
  gl_Position = vSeen > 0.0 ? projectionMatrix * viewMatrix * vec4(p, 1.0) : vec4(0.0, 0.0, 2.0, 1.0);
}`, `void main() {
  float crown = smoothstep(0.16, 0.0, abs(vAt.y - 0.15 - 2.6 * vAt.x * vAt.x)) * (0.55 + 0.45 * sin(vAt.x * 38.0));
  gl_FragColor = vec4(uLit * 1.4, crown * vSeen * 0.55);
}`);
  return [fall, splash];
}

/** Height at which most of the paving lies. */
function groundOf(paved: readonly THREE.Mesh[]) {
  const spread = new Map<number, number>();
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (const mesh of paved) {
    mesh.updateWorldMatrix(true, false);
    const at = mesh.geometry.getAttribute("position");
    const index = mesh.geometry.getIndex();
    for (let i = 0; i < (index?.count ?? at.count); i += 3) {
      for (const [n, v] of [a, b, c].entries()) v.fromBufferAttribute(at, index ? index.getX(i + n) : i + n).applyMatrix4(mesh.matrixWorld);
      const y = Math.round(a.y * 100) / 100;
      const up = b.sub(a).cross(c.sub(a)).y;
      if (up > 0) spread.set(y, (spread.get(y) ?? 0) + up);
    }
  }
  return [...spread].sort((p, q) => q[1] - p[1])[0]?.[0] ?? 0;
}

const HAZE = { rain: { day: "#8b8f92", density: 0.0042 }, snow: { day: "#a9adb1", density: 0.0065 }, fog: { day: "#a3a7aa", density: 0.016 } } as const;

/** Lets it rain, snow or be foggy outside an area. Call it right after the area is built, before its sky is loaded and its light set up. */
export function letItWeather(renderer: THREE.WebGLRenderer, area: Area, kind: Weather) {
  const out = area.outside[area.daylight];
  if (!out?.sky) return;
  const night = area.daylight === "night";
  const colour = night ? "#0c0f13" : HAZE[kind].day;
  area.outside = { ...area.outside, [area.daylight]: { ...out, haze: { colour, density: HAZE[kind].density, up: kind === "fog" ? 300 : kind === "snow" ? 40 : 16 } } };
  const roof = roofMap(renderer, area);
  const time = { value: 0 };
  const seen = new Set<THREE.Material>();
  const paved: THREE.Mesh[] = [];
  area.group.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    if (PAVED.test(o.name) || PAVED.test((o.material as THREE.Material).name ?? "")) paved.push(o);
    for (const m of [o.material].flat()) if (m instanceof THREE.MeshStandardMaterial && !seen.has(m)) {
      seen.add(m);
      dampen(m, kind, roof.uniforms, time);
    }
  });
  const dull = kind === "rain" && paved.length ? polish(paved, groundOf(paved)) : undefined;
  if (kind !== "fog") {
    const lit = new THREE.Color(colour).multiplyScalar(night ? 3.5 : 1.15);
    const sheet = new THREE.Group();
    sheet.name = kind;
    sheet.add(...falling(kind, roof.uniforms, time, lit));
    area.loose.add(sheet);
    area.still.push(sheet);
  }
  const { update, dispose } = area;
  area.update = (t) => {
    time.value = t;
    update(t);
  };
  area.dispose = () => {
    dull?.();
    roof.dispose();
    dispose();
  };
}
