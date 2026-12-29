import { loadTexture } from "film-stage/assets";
import { addMaterialHook } from "film-stage/material-hooks";
import { mulberry32 } from "film-stage/random";
import { MeshoptDecoder } from "meshoptimizer";
import * as THREE from "three";

import { worldUrl } from "../url";

const TURN = (-157 * Math.PI) / 180;
const RINGS = [
  { name: "inner", halves: 2, drop: 0 },
  { name: "outer", halves: 1, drop: -1.2 },
  { name: "far", halves: 1, drop: -6 },
] as const;

interface Ground {
  metres: number;
  cell: number;
  tiles: [x: number, z: number, vertices: number, indices: number, vertexBytes: number, indexBytes: number][];
}

const file = async (name: string) => {
  const response = await fetch(worldUrl(`aerial/${name}`));
  if (!response.ok) throw new Error(`airport: aerial/${name}: HTTP ${response.status}`);
  return response;
};

async function ground(name: string) {
  const data = await (await file(`${name}.ground`)).arrayBuffer();
  const size = new DataView(data).getUint32(0, true);
  const about = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, size))) as Ground;
  let at = 4 + size;
  const tiles = about.tiles.map(([x, z, vertices, indices, vertexBytes, indexBytes]) => {
    const packed = new Int16Array(vertices * 4);
    MeshoptDecoder.decodeVertexBuffer(new Uint8Array(packed.buffer), vertices, 8, new Uint8Array(data, at, vertexBytes));
    at += vertexBytes;
    const index = new Uint32Array(indices);
    MeshoptDecoder.decodeIndexBuffer(new Uint8Array(index.buffer), indices, 4, new Uint8Array(data, at, indexBytes));
    at += indexBytes;
    const g = new THREE.BufferGeometry();
    const position = new Float32Array(vertices * 3);
    const house = new Uint8Array(vertices);
    for (let i = 0; i < vertices; i++) {
      position.set([x + packed[i * 4]! * about.cell, packed[i * 4 + 1]! / 100, z + packed[i * 4 + 2]! * about.cell], i * 3);
      house[i] = packed[i * 4 + 3]!;
    }
    markFacades(position, index, house);
    g.setAttribute("position", new THREE.BufferAttribute(position, 3));
    g.setAttribute("aHouse", new THREE.BufferAttribute(house, 1));
    g.setIndex(new THREE.BufferAttribute(index, 1));
    return { x, z, g };
  });
  return { ...about, tiles };
}

function markFacades(position: Float32Array, index: Uint32Array, house: Uint8Array) {
  const facades: number[] = [];
  const corner = (i: number) => position.subarray(i * 3, i * 3 + 3);
  for (let i = 0; i < index.length; i += 3) {
    const at = [index[i]!, index[i + 1]!, index[i + 2]!] as const;
    const [a, b, c] = [corner(at[0]), corner(at[1]), corner(at[2])];
    const drop = Math.max(a[1]!, b[1]!, c[1]!) - Math.min(a[1]!, b[1]!, c[1]!);
    if (drop < 3 || (drop < 17 && !at.some((v) => house[v]! > 127))) continue;
    const flat = Math.abs((b[2]! - a[2]!) * (c[0]! - a[0]!) - (b[0]! - a[0]!) * (c[2]! - a[2]!));
    const across = Math.max(Math.hypot(b[0]! - a[0]!, b[2]! - a[2]!), Math.hypot(c[0]! - a[0]!, c[2]! - a[2]!), Math.hypot(c[0]! - b[0]!, c[2]! - b[2]!));
    if (flat < across * drop * 0.6) facades.push(...at);
  }
  for (const v of facades) house[v] = 255;
}

interface Clock {
  time: THREE.IUniform<number>;
  night: number;
}

function landAndWater(material: THREE.MeshStandardMaterial, patch: THREE.Vector4, clock: Clock, water: THREE.Color) {
  addMaterialHook(material, {
    id: "airport-aerial",
    key: "airport-aerial",
    uniforms: { uPatch: { value: patch }, uNight: { value: clock.night }, uSeaTime: clock.time, uWater: { value: water } },
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float aHouse; uniform vec4 uPatch; varying vec3 vLand; varying float vHouse;")
        .replace("#include <uv_vertex>", `vLand = position;
vHouse = aHouse;
#include <uv_vertex>
vMapUv = vec2((vLand.x - uPatch.x) / uPatch.z, 1.0 - (vLand.z - uPatch.y) / uPatch.z);
#ifdef USE_EMISSIVEMAP
vEmissiveMapUv = vec2(vLand.x, -vLand.z) / uPatch.w + 0.5;
#endif`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>
uniform float uNight; uniform float uSeaTime; uniform vec3 uWater; varying vec3 vLand; varying float vHouse;
float landHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float landBox(float x, float a, float b, float w) { return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x)); }
float seaHash(vec2 p) { p = fract(p * vec2(0.1031, 0.1137)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
vec3 seaNoise(vec2 x) { vec2 i = floor(x), f = fract(x); vec2 u = f*f*(3.0-2.0*f), du = 6.0*f*(1.0-f);
  float a = seaHash(i), b = seaHash(i+vec2(1,0)), c = seaHash(i+vec2(0,1)), d = seaHash(i+vec2(1,1));
  return vec3(a+(b-a)*u.x+(c-a)*u.y+(a-b-c+d)*u.x*u.y, du*(vec2(b-a,c-a)+(a-b-c+d)*u.yx)); }`)
        .replace("#include <color_fragment>", `#include <color_fragment>
float land = smoothstep(0.62, 0.88, diffuseColor.a);
diffuseColor.a = 1.0;
diffuseColor.rgb = mix(vec3(0.035, 0.075, 0.065), diffuseColor.rgb, land);
vec3 face = normalize(cross(dFdx(vLand), dFdy(vLand)));
float wall = smoothstep(0.75, 0.5, abs(face.y)) * smoothstep(0.35, 0.65, vHouse) * land;
float pane = 0.0; float lit = 0.0;
if (wall > 0.0) {
  vec2 block = floor(vLand.xz / 42.0);
  float kind = landHash(block);
  bool glassy = kind > 0.72;
  vec2 cell = glassy ? vec2(1.6, 3.7) : vec2(3.4, 3.2);
  vec2 q = vec2(abs(face.x) > abs(face.z) ? vLand.z : vLand.x, vLand.y - 1.0) / cell;
  vec2 wid = max(fwidth(q), vec2(1e-3));
  vec2 f = fract(q);
  float blur = smoothstep(0.3, 1.0, max(wid.x, wid.y));
  float hole = glassy ? landBox(f.x, 0.05, 0.95, wid.x) * landBox(f.y, 0.22, 0.97, wid.y) : landBox(f.x, 0.22, 0.78, wid.x) * landBox(f.y, 0.28, 0.8, wid.y);
  pane = mix(hole, glassy ? 0.68 : 0.29, blur) * wall;
  float here = landHash(floor(q) + block * 7.0);
  float storey = landHash(vec2(floor(q.y), kind * 91.0));
  float busy = glassy ? 0.08 + 0.5 * step(0.86, storey) : 0.3;
  lit = wall * mix(hole * step(1.0 - busy, here) * (0.35 + 0.65 * landHash(floor(q) + 7.0)), busy * (glassy ? 0.3 : 0.18), blur);
  vec3 plaster = mix(vec3(0.42, 0.4, 0.36), mix(vec3(0.5, 0.47, 0.42), vec3(0.3, 0.22, 0.17), step(0.55, landHash(block + 3.0))), landHash(block + 5.0));
  vec3 skin = mix(plaster, diffuseColor.rgb, 0.35);
  if (glassy) skin = vec3(0.2, 0.22, 0.23);
  diffuseColor.rgb = mix(diffuseColor.rgb, mix(skin, glassy ? vec3(0.05, 0.075, 0.085) : vec3(0.03, 0.036, 0.042), pane), wall);
}`)
        .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix(mix(0.17, roughnessFactor, land), 0.1, pane);")
        .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
vec2 seaSlope; float pix;
{ vec3 up = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
  float bend = mix(0.3, 1.0, max(wall, smoothstep(0.35, 0.65, vHouse)));
  vec3 solid = normalize(mix(up, normal, bend));
  vec2 g = vec2(0.0); pix = length(fwidth(vLand.xz));
  if (land < 0.99) for (int o = 0; o < 4; o++) { float k = 0.02 * pow(3.1, float(o)); vec2 dir = vec2(cos(float(o) * 1.3 + 0.4), sin(float(o) * 1.3 + 0.4));
    g += seaNoise(vLand.xz * k + dir * uSeaTime * (0.25 + 0.2 * float(o))).yz * 0.05 * (1.0 - smoothstep(0.25, 0.9, pix * k)); }
  vec3 wave = normalize((viewMatrix * vec4(normalize(vec3(-g.x, 1.0, -g.y)), 0.0)).xyz);
  seaSlope = g;
  normal = normalize(mix(wave, solid, land)); }`)
        .replace("#include <tonemapping_fragment>", `if (land < 0.99) {
  vec3 up = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
  vec3 toEye = normalize(vViewPosition);
  vec2 wind = vec2(0.82, 0.57);
  vec2 along = vec2(dot(vLand.xz, wind), dot(vLand.xz, vec2(-wind.y, wind.x)));
  float gusts = seaNoise(along * vec2(0.0009, 0.0026) + 3.0).x * 0.6 + seaNoise(along * vec2(0.0034, 0.0098) + 17.0 - uSeaTime * 0.004).x * 0.4;
  float slicks = smoothstep(0.62, 0.78, seaNoise(along * vec2(0.0006, 0.0052) + 41.0).x);
  float chop = dot(seaSlope, wind);
  float fresnel = 0.03 + 0.97 * pow(1.0 - clamp(dot(normalize(mix(normal, up, 0.35)), toEye), 0.0, 1.0), 4.0);
  vec3 sea = uWater * (0.62 + 0.62 * gusts + chop * 3.2 * (1.0 - 0.7 * slicks)) * mix(vec3(1.0), vec3(1.12, 1.22, 1.08), smoothstep(0.0, 0.5, land));
  sea = mix(sea, uWater * vec3(2.5, 2.1, 2.15), clamp(fresnel * 0.62 + slicks * 0.09, 0.0, 0.8));
#if NUM_DIR_LIGHTS > 0
  vec3 mid = normalize(directionalLights[0].direction + toEye);
  float level = max(dot(mid, up), 0.05);
  float steep = (1.0 - level * level) / (level * level);
  float sparkle = mix(1.0, smoothstep(0.55, 0.95, seaNoise(vLand.xz * 0.35 + uSeaTime * 0.6).x + chop * 1.5) * 3.2, 1.0 - smoothstep(0.6, 3.0, pix));
  sea += directionalLights[0].color * 0.055 * exp(-steep / 0.035) * sparkle * (0.6 + 0.8 * gusts);
#endif
  gl_FragColor.rgb = mix(sea, gl_FragColor.rgb, land);
}
#include <tonemapping_fragment>`)
        .replace("#include <emissivemap_fragment>", `#ifdef USE_EMISSIVEMAP
totalEmissiveRadiance *= texture2D(emissiveMap, vEmissiveMapUv).rgb * (diffuseColor.rgb * 1.4 + 0.05) * (1.0 - wall);
#endif
totalEmissiveRadiance += uNight * lit * mix(vec3(1.0, 0.7, 0.4), vec3(0.92, 0.95, 1.0), step(0.6, landHash(floor(vLand.xz / 42.0) + 11.0)));`);
    },
  });
}

const POINT = {
  vertex: `attribute vec3 aGlow; attribute vec3 aAhead; uniform float uPixels; varying vec3 vGlow;
#include <common>
#include <fog_pars_vertex>
void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  float d = length(mvPosition.xyz);
  vec3 toEye = normalize((vec4(cameraPosition, 1.0) - modelMatrix * vec4(position, 1.0)).xyz);
  float seen = dot(aAhead, aAhead) < 0.5 ? 1.0 : smoothstep(-0.25, 0.7, dot(normalize(mat3(modelMatrix) * aAhead), toEye));
  float size = 0.9 * uPixels * projectionMatrix[1][1] * 0.5 / d;
  gl_PointSize = max(size, uPixels / 640.0);
  vGlow = aGlow * seen * clamp(900.0 / d, 0.25, 4.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`,
  fragment: `varying vec3 vGlow;
#include <common>
#include <fog_pars_fragment>
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  gl_FragColor = vec4(vGlow * smoothstep(1.0, 0.2, r), 1.0);
  #ifdef USE_FOG
  gl_FragColor.rgb *= exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
  #endif
}`,
};

function glows(count: number, name: string) {
  const g = new THREE.BufferGeometry();
  for (const key of ["position", "aGlow", "aAhead"]) g.setAttribute(key, new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  const material = new THREE.ShaderMaterial({
    vertexShader: POINT.vertex,
    fragmentShader: POINT.fragment,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uPixels: { value: 1080 } }]),
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: true,
    transparent: true,
  });
  const points = new THREE.Points(g, material);
  const size = new THREE.Vector2();
  points.onBeforeRender = (renderer) => {
    material.uniforms.uPixels!.value = (renderer.getRenderTarget()?.height ?? renderer.getDrawingBufferSize(size).y) | 0;
    material.uniformsNeedUpdate = true;
  };
  points.frustumCulled = false;
  points.name = name;
  return points;
}

const LAMP = ["#fff0d6", "#ffae5c", "#ffe9c8"].map((c) => new THREE.Color(c));

function lamps(data: Int16Array, night: number) {
  const n = data.length / 4;
  const points = glows(n, "street lights");
  const { position, aGlow } = points.geometry.attributes as Record<string, THREE.BufferAttribute>;
  for (let i = 0; i < n; i++) {
    position!.setXYZ(i, data[i * 4]! / 2, data[i * 4 + 1]! / 2, data[i * 4 + 2]! / 2);
    const c = LAMP[data[i * 4 + 3]!]!;
    const power = 5 * night * (0.7 + 0.6 * ((i * 0.618) % 1));
    aGlow!.setXYZ(i, c.r * power, c.g * power, c.b * power);
  }
  return points;
}

interface Route {
  kind: number;
  at: [number, number, number][];
}

const PAINT = ["#d8dadb", "#c9cbcc", "#202226", "#8a8d90", "#5d6266", "#7d1a18", "#233f63", "#b9b2a2", "#e4e4e0"];

function traffic(routes: readonly Route[], night: number) {
  const random = mulberry32(31);
  const cars = routes.flatMap((route) => {
    const length = (route.at.length - 1) * 25;
    const lanes = route.kind === 2 ? [-9, -5.5, 5.5, 9] : [-2.2, 2.2];
    return lanes.flatMap((lane) =>
      Array.from({ length: Math.round((length / (route.kind === 2 ? 130 : 420)) * (0.6 + random() * 0.8)) }, () => ({
        route,
        length,
        lane,
        start: random() * length,
        speed: (route.kind === 2 ? 17 : 10) * (0.9 + random() * 0.25),
        colour: PAINT[Math.floor(random() * PAINT.length)]!,
      })),
    );
  });
  const body = new THREE.BoxGeometry(1.85, 0.75, 4.6).translate(0, 0.65, 0);
  const cabin = new THREE.BoxGeometry(1.6, 0.6, 2.4).translate(0, 1.3, -0.2);
  const paint = new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.2 });
  const bodies = new THREE.InstancedMesh(body, paint, cars.length);
  const cabins = new THREE.InstancedMesh(cabin, new THREE.MeshStandardMaterial({ color: "#15181b", roughness: 0.15 }), cars.length);
  for (const [i, c] of cars.entries()) bodies.setColorAt(i, new THREE.Color(c.colour));
  const group = new THREE.Group();
  group.name = "traffic";
  for (const m of [bodies, cabins]) {
    m.frustumCulled = false;
    m.castShadow = true;
    group.add(m);
  }
  const lights = night ? glows(cars.length * 2, "car lights") : null;
  if (lights) {
    const glow = lights.geometry.getAttribute("aGlow");
    for (let i = 0; i < cars.length; i++) {
      glow.setXYZ(i * 2, 7 * night, 6.6 * night, 6 * night);
      glow.setXYZ(i * 2 + 1, 2.6 * night, 0.12 * night, 0.05 * night);
    }
    group.add(lights);
  }
  const [m, q, one, up, at, ahead] = [new THREE.Matrix4(), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(), new THREE.Vector3()];
  const update = (t: number) => {
    for (const [i, { route, length, lane, start, speed }] of cars.entries()) {
      const along = THREE.MathUtils.euclideanModulo(start + Math.sign(lane) * speed * t, length);
      const k = Math.min(Math.floor(along / 25), route.at.length - 2);
      const [a, b] = [route.at[k]!, route.at[k + 1]!];
      const f = along / 25 - k;
      ahead.set(b[0] - a[0], 0, b[2] - a[2]).normalize();
      at.set(a[0] + (b[0] - a[0]) * f - ahead.z * lane, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f + ahead.x * lane);
      if (lane < 0) ahead.negate();
      m.compose(at, q.setFromAxisAngle(up, Math.atan2(ahead.x, ahead.z)), one);
      bodies.setMatrixAt(i, m);
      cabins.setMatrixAt(i, m);
      if (!lights) continue;
      const { position, aAhead } = lights.geometry.attributes as Record<string, THREE.BufferAttribute>;
      position!.setXYZ(i * 2, at.x + ahead.x * 2.4, at.y + 0.8, at.z + ahead.z * 2.4);
      position!.setXYZ(i * 2 + 1, at.x - ahead.x * 2.4, at.y + 0.9, at.z - ahead.z * 2.4);
      aAhead!.setXYZ(i * 2, ahead.x, 0, ahead.z);
      aAhead!.setXYZ(i * 2 + 1, -ahead.x, 0, -ahead.z);
    }
    bodies.instanceMatrix.needsUpdate = cabins.instanceMatrix.needsUpdate = true;
    if (lights) for (const key of ["position", "aAhead"]) lights.geometry.getAttribute(key).needsUpdate = true;
  };
  update(0);
  return { group, update };
}

export async function aerial(night = 0, sunset = false) {
  await MeshoptDecoder.ready;
  const clock: Clock = { time: { value: 0 }, night };
  const water = night ? new THREE.Color(0.003, 0.006, 0.008) : sunset ? new THREE.Color(0.075, 0.12, 0.13) : new THREE.Color(0.058, 0.137, 0.155);
  const group = new THREE.Group();
  group.name = "ground from the air";
  group.rotation.y = TURN;
  const picture = (name: string) => loadTexture(worldUrl(`aerial/${name}.webp`), { wrap: THREE.ClampToEdgeWrapping, anisotropy: 8 });
  const [streets, routes] = await Promise.all([
    file("lamps.bin").then(async (r) => new Int16Array(await r.arrayBuffer())),
    file("routes.json").then((r) => r.json() as Promise<Route[]>),
    ...RINGS.map(async ({ name, halves, drop }) => {
      const [land, light, ...photos] = await Promise.all([
        ground(name),
        night ? picture(`${name}-night`) : null,
        ...(halves === 1 ? [picture(name)] : ["-00", "-01", "-10", "-11"].map((k) => picture(name + k))),
      ]);
      const size = land.metres / halves;
      const materials = photos.map((map, i) => {
        const m = new THREE.MeshStandardMaterial({ map, color: sunset ? "#e8b48c" : "#cfcfcf", roughness: 0.92, flatShading: true });
        if (light) {
          m.emissiveMap = light;
          m.emissive.setScalar(night * 0.12);
        }
        landAndWater(m, new THREE.Vector4((i % halves) * size - land.metres / 2, Math.floor(i / halves) * size - land.metres / 2, size, land.metres), clock, water);
        return m;
      });
      for (const { x, z, g } of land.tiles) {
        const which = Math.floor((x + land.metres / 2) / size) + halves * Math.floor((z + land.metres / 2) / size);
        const mesh = new THREE.Mesh(g, materials[which]!);
        mesh.name = `${name} ground`;
        mesh.position.y = drop;
        mesh.userData.noShadow = name !== "inner";
        mesh.receiveShadow = true;
        group.add(mesh);
      }
    }),
  ] as const);
  const cars = traffic(routes, night);
  group.add(cars.group);
  if (night) group.add(lamps(streets, night));
  return {
    group,
    update: (t: number) => {
      clock.time.value = t;
      cars.update(t);
    },
  };
}
