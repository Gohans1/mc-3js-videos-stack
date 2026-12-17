import * as THREE from "three";

import { bakeToStaticTexture } from "./canvas";
import { addMaterialHook } from "./material-hooks";

const DEFAULT_AROUND = 8;
const DEFAULT_TILTS: readonly number[] = [4, 26, 58];
const DEFAULT_CELL = 256;

export interface ImpostorPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
}

export interface ImpostorSubject {
  name: string;
  parts: readonly ImpostorPart[];
  height: number;
  width: number;
}

export interface ImpostorTreeInstance {
  x: number;
  y: number;
  z: number;
  turn: number;
  size: number;
  kind: number;
  tone?: number;
}

export interface ImpostorAtlas {
  colour: THREE.Texture;
  normal: THREE.Texture;
  rows: number;
  around: number;
  tilts: readonly number[];
  cellSize: number;
  dispose: () => void;
}

export interface BakeImpostorAtlasOptions {
  cellSize?: number;
  around?: number;
  tilts?: readonly number[];
  samples?: number;
  clearColor?: THREE.ColorRepresentation;
}

const CAPTURE_VERTEX = `#include <common>
attribute vec3 color;
varying vec2 vUv;
varying vec3 vN;
varying float vAo;
uniform mat3 uMapTransform;
uniform bool uShaded;
void main() {
  vUv = (uMapTransform * vec3(uv, 1.0)).xy;
  vN = normalize(normal);
  vAo = uShaded ? color.r : 1.0;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}`;

const CAPTURE_FRAGMENT = `varying vec2 vUv;
varying vec3 vN;
varying float vAo;
uniform sampler2D tMap;
uniform bool uMapped;
uniform bool uLeaf;
uniform vec3 uTint;
uniform bool uNormals;
void main() {
  vec4 c = uMapped ? texture2D(tMap, vUv) : vec4(1.0);
  if (uLeaf && c.a < 0.35) discard;
  gl_FragColor = uNormals
    ? vec4(normalize(vN) * 0.5 + 0.5, vAo)
    : vec4(sqrt(clamp(c.rgb * uTint, 0.0, 1.0)), 1.0);
}`;

export function bakeTreeImpostorAtlas(
  renderer: THREE.WebGLRenderer,
  subjects: readonly ImpostorSubject[],
  opts: BakeImpostorAtlasOptions = {},
): ImpostorAtlas {
  if (!subjects.length) {
    throw new Error("bakeTreeImpostorAtlas: at least one subject is required");
  }
  const around = Math.max(4, Math.round(opts.around ?? DEFAULT_AROUND));
  const tilts = opts.tilts?.length ? [...opts.tilts] : [...DEFAULT_TILTS];
  if (tilts.length < 2) {
    throw new Error("bakeTreeImpostorAtlas: tilts requires at least two elevation angles");
  }
  const cellSize = Math.max(32, Math.round(opts.cellSize ?? DEFAULT_CELL));
  const width = cellSize * around;
  const height = cellSize * tilts.length * subjects.length;
  const samples = Math.max(0, Math.round(opts.samples ?? 4));

  const renderAtlasPass = (isNormal: boolean) =>
    bakeToStaticTexture(
      renderer,
      width,
      height,
      (rt) => {
        rt.scissorTest = true;
        const keepAutoClear = renderer.autoClear;
        const keepColor = renderer.getClearColor(new THREE.Color());
        const keepAlpha = renderer.getClearAlpha();
        const camera = new THREE.OrthographicCamera();
        const scene = new THREE.Scene();
        try {
          renderer.autoClear = true;
          renderer.setClearColor(isNormal ? "#8080ff" : (opts.clearColor ?? "#5c6a3c"), isNormal ? 1 : 0);
          subjects.forEach((s, k) => {
            const reach = Math.max(s.height * 0.5, s.width * 0.5, 0.25) * 1.04;
            const centre = new THREE.Vector3(0, s.height * 0.5, 0);
            scene.clear();
            const materials: THREE.ShaderMaterial[] = [];
            try {
              for (const part of s.parts) {
                const from = part.material as THREE.MeshStandardMaterial;
                if (from.map && from.map.matrixAutoUpdate) from.map.updateMatrix();
                const m = new THREE.ShaderMaterial({
                  vertexShader: CAPTURE_VERTEX,
                  fragmentShader: CAPTURE_FRAGMENT,
                  side: THREE.DoubleSide,
                  uniforms: {
                    tMap: { value: from.map ?? null },
                    uMapped: { value: Boolean(from.map) },
                    uMapTransform: { value: from.map ? from.map.matrix.clone() : new THREE.Matrix3() },
                    uLeaf: { value: (from.alphaTest ?? 0) > 0 },
                    uTint: { value: from.color ? from.color.clone() : new THREE.Color(1, 1, 1) },
                    uShaded: { value: Boolean(from.vertexColors && part.geometry.getAttribute("color")) },
                    uNormals: { value: isNormal },
                  },
                });
                materials.push(m);
                const mesh = new THREE.Mesh(part.geometry, m);
                mesh.frustumCulled = false;
                scene.add(mesh);
              }
              camera.left = -reach;
              camera.right = reach;
              camera.top = reach;
              camera.bottom = -reach;
              camera.near = 0.1;
              camera.far = reach * 6;
              camera.updateProjectionMatrix();

              tilts.forEach((tilt, j) => {
                for (let i = 0; i < around; i++) {
                  const a = (i / around) * Math.PI * 2;
                  const e = THREE.MathUtils.degToRad(tilt);
                  camera.position
                    .set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e))
                    .multiplyScalar(reach * 3)
                    .add(centre);
                  camera.lookAt(centre);
                  const x = i * cellSize;
                  const y = (k * tilts.length + j) * cellSize;
                  rt.viewport.set(x, y, cellSize, cellSize);
                  rt.scissor.set(x, y, cellSize, cellSize);
                  renderer.setRenderTarget(rt);
                  renderer.render(scene, camera);
                }
              });
            } finally {
              scene.clear();
              for (const m of materials) m.dispose();
            }
          });
        } finally {
          renderer.setClearColor(keepColor, keepAlpha);
          renderer.autoClear = keepAutoClear;
        }
      },
      {
        samples,
        minFilter: THREE.LinearMipmapLinearFilter,
        magFilter: THREE.LinearFilter,
        generateMipmaps: true,
        anisotropy: 4,
      },
    );

  const colourBaked = renderAtlasPass(false);
  let normalBaked: { texture: THREE.Texture; dispose: () => void };
  try {
    normalBaked = renderAtlasPass(true);
  } catch (err) {
    colourBaked.dispose();
    throw err;
  }
  let disposed = false;

  return {
    colour: colourBaked.texture,
    normal: normalBaked.texture,
    rows: tilts.length * subjects.length,
    around,
    tilts,
    cellSize,
    dispose() {
      if (disposed) return;
      disposed = true;
      colourBaked.dispose();
      normalBaked.dispose();
    },
  };
}

export interface ImpostorForestOptions {
  name?: string;
  chunkSize?: number;
  fadeStart?: number;
  fadeEnd?: number;
  cellSize?: number;
  around?: number;
  tilts?: readonly number[];
  samples?: number;
  atlas?: ImpostorAtlas;
}

export interface ImpostorForestHandle {
  group: THREE.Group;
  atlas: ImpostorAtlas;
  material: THREE.MeshStandardMaterial;
  uniforms: {
    tShots: { value: THREE.Texture };
    tFacing: { value: THREE.Texture };
    uRows: { value: number };
    uTime: { value: number };
    uFade: { value: THREE.Vector2 };
    uTiltParams: { value: THREE.Vector4 };
  };
  update: (t: number) => void;
  setFadeRange: (fadeStart: number, fadeEnd: number) => void;
  dispose: () => void;
}

function swapChunk(source: string, from: string, to: string): string {
  if (!source.includes(from)) {
    throw new Error(`forest shader missing chunk "${from}"`);
  }
  return source.replace(from, to);
}

export function buildImpostorForest(
  renderer: THREE.WebGLRenderer,
  subjects: readonly ImpostorSubject[],
  trees: readonly ImpostorTreeInstance[],
  opts: ImpostorForestOptions = {},
): ImpostorForestHandle {
  if (!subjects.length) {
    throw new Error("buildImpostorForest: at least one subject is required");
  }
  const ownAtlas = !opts.atlas;
  const atlas =
    opts.atlas ??
    bakeTreeImpostorAtlas(renderer, subjects, {
      cellSize: opts.cellSize,
      around: opts.around,
      tilts: opts.tilts,
      samples: opts.samples,
    });

  const around = atlas.around;
  const tilts = atlas.tilts;
  const cell = atlas.cellSize;
  const maxTiltIdx = Math.max(0, tilts.length - 1);
  const fadeStart = Math.max(0, opts.fadeStart ?? 45);
  const fadeEnd = Math.max(fadeStart + 0.1, opts.fadeEnd ?? 70);

  const tiltLo = tilts[0] ?? 4;
  const tiltBreak = tilts.length >= 2 ? tilts[1]! : tiltLo + 1;
  const tiltHi = tilts[tilts.length - 1] ?? tiltLo;

  const uniforms = {
    tShots: { value: atlas.colour },
    tFacing: { value: atlas.normal },
    uRows: { value: atlas.rows },
    uTime: { value: 0 },
    uFade: { value: new THREE.Vector2(fadeStart, fadeEnd) },
    uTiltParams: { value: new THREE.Vector4(tiltLo, tiltBreak, tiltHi, maxTiltIdx) },
  };

  const material = new THREE.MeshStandardMaterial({
    name: `${opts.name ?? "impostor-forest"}-material`,
    roughness: 0.85,
    metalness: 0,
    envMapIntensity: 0.9,
  });

  addMaterialHook(material, {
    id: "octahedral-impostor-forest",
    key: `film-stage-impostor-forest-${around}-${tilts.length}-${cell}`,
    uniforms,
    onBeforeCompile(shader) {
      let v = swapChunk(
        shader.vertexShader,
        "#include <common>",
        `#include <common>
attribute vec3 aAt;
attribute vec4 aTree;
attribute vec2 aBox;
varying vec2 vCard;
varying vec4 vPick;
varying vec2 vTurn;
varying float vTone;
varying float vKind;
varying float vAO;
varying float vDist;
uniform float uTime;
uniform vec4 uTiltParams;`,
      );
      v = swapChunk(
        v,
        "#include <begin_vertex>",
        `vec3 transformed;
{
  float s = aTree.y;
  vec3 middle = aAt + vec3(0.0, aBox.y * s, 0.0);
  vec3 toEye = cameraPosition - middle;
  vDist = length(toEye);
  vec3 to = toEye / max(vDist, 1e-4);
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), to) + vec3(1e-5, 0.0, 0.0));
  vec3 up = cross(to, right);
  vec2 c = position.xy;
  transformed = middle + (right * c.x + up * c.y) * aBox.x * s;
  transformed.x += 0.012 * aBox.x * s * (c.y + 1.0) * sin(uTime * 0.8 + aAt.x * 0.05 + aAt.z * 0.08);
  vCard = c * 0.5 + 0.5;
  float around = atan(to.x, to.z) - aTree.x;
  float turnAt = fract(around / 6.2831853) * ${around}.0;
  float tilt = degrees(asin(clamp(to.y, 0.0, 1.0)));
  float row = 0.0;
  if (uTiltParams.w > 0.5) {
    float span0 = max(0.1, uTiltParams.y - uTiltParams.x);
    float span1 = max(0.1, uTiltParams.z - uTiltParams.y);
    row = tilt < uTiltParams.y
      ? clamp((tilt - uTiltParams.x) / span0, 0.0, 1.0)
      : 1.0 + clamp((tilt - uTiltParams.y) / span1, 0.0, 1.0) * max(uTiltParams.w - 1.0, 0.0);
  }
  float maxRow = max(uTiltParams.w - 1.0, 0.0);
  float r0 = min(floor(row), maxRow);
  vPick = vec4(floor(turnAt), fract(turnAt), r0, uTiltParams.w > 0.5 ? clamp(row - r0, 0.0, 1.0) : 0.0);
  vTurn = vec2(cos(aTree.x), sin(aTree.x));
  vTone = aTree.w;
  vKind = aTree.z;
  vAO = smoothstep(-0.95, 0.45, c.y);
}`,
      );
      shader.vertexShader = v;

      let f = swapChunk(
        shader.fragmentShader,
        "#include <common>",
        `#include <common>
varying vec2 vCard;
varying vec4 vPick;
varying vec2 vTurn;
varying float vTone;
varying float vKind;
varying float vAO;
varying float vDist;
uniform sampler2D tShots, tFacing;
uniform float uRows;
uniform vec2 uFade;
vec4 gShot;
vec4 gFacing;
void shootImpostor(float turnAt, float row, float w, float lod) {
  vec2 cell = vec2(mod(turnAt, ${around}.0), vKind * ${tilts.length}.0 + row);
  vec2 uv = (cell + clamp(vCard, 0.02, 0.98)) / vec2(${around}.0, uRows);
  vec4 c = textureLod(tShots, uv, lod);
  gShot += vec4(c.rgb, 1.0) * c.a * w;
  gFacing += textureLod(tFacing, uv, lod) * c.a * w;
}`,
      );
      f = swapChunk(
        f,
        "#include <map_fragment>",
        `{
  float crossfade = smoothstep(uFade.x, uFade.y, vDist);
  if (crossfade < 0.01) discard;
  vec2 px = vCard * ${cell}.0;
  float lod = clamp(0.5 * log2(max(1e-8, max(dot(dFdx(px), dFdx(px)), dot(dFdy(px), dFdy(px))))) + 0.1, 0.0, 5.0);
  float k = smoothstep(0.3, 0.7, vPick.y);
  gShot = vec4(0.0);
  gFacing = vec4(0.0);
  shootImpostor(vPick.x, vPick.z, (1.0 - k) * (1.0 - vPick.w), lod);
  shootImpostor(vPick.x + 1.0, vPick.z, k * (1.0 - vPick.w), lod);
  shootImpostor(vPick.x, vPick.z + 1.0, (1.0 - k) * vPick.w, lod);
  shootImpostor(vPick.x + 1.0, vPick.z + 1.0, k * vPick.w, lod);
  if (gShot.a * (1.0 + lod * 0.22) * crossfade < 0.4) discard;
  vec3 c = gShot.rgb / max(gShot.a, 1e-4);
  gFacing /= max(gShot.a, 1e-4);
  c *= c;
  c.r = mix(c.r, min(c.r, c.g * 0.74), smoothstep(1.15, 1.7, c.g / max(c.b, 1e-3)));
  diffuseColor.rgb = c * mix(vec3(0.74, 0.88, 0.74), vec3(1.14, 1.12, 0.86), vTone);
}`,
      );
      f = swapChunk(
        f,
        "#include <normal_fragment_begin>",
        `vec3 facing = normalize(gFacing.xyz * 2.0 - 1.0);
facing.xz = vec2(vTurn.x * facing.x + vTurn.y * facing.z, -vTurn.y * facing.x + vTurn.x * facing.z);
vec2 dome = (vCard * 2.0 - vec2(1.0, 0.75)) * vec2(1.15, 1.0);
vec3 crown = vec3(dome, sqrt(max(0.0, 1.0 - dot(dome, dome))));
vec3 normal = normalize(mix((viewMatrix * vec4(facing, 0.0)).xyz, crown, 0.6));
vec3 nonPerturbedNormal = normal;`,
      );
      f = swapChunk(
        f,
        "#include <aomap_fragment>",
        `{
  float ao = gFacing.a * vAO;
  reflectedLight.directDiffuse *= smoothstep(0.08, 0.62, ao);
  reflectedLight.directSpecular *= 0.15;
  reflectedLight.indirectDiffuse *= mix(0.2, 1.0, ao);
  reflectedLight.indirectSpecular *= 0.3 * ao;
  #if NUM_DIR_LIGHTS > 0
    vec3 L = directionalLights[0].direction;
    float through = pow(clamp(dot(normalize(vViewPosition), -L), 0.0, 1.0), 3.0) + 0.25 * clamp(0.5 - 0.5 * dot(normal, L), 0.0, 1.0);
    reflectedLight.directDiffuse += directionalLights[0].color * diffuseColor.rgb * vec3(1.3, 1.45, 0.5) * through * ao * RECIPROCAL_PI;
  #endif
}`,
      );
      shader.fragmentShader = f;
    },
  });

  const group = new THREE.Group();
  const baseName = opts.name ?? "ImpostorForest";
  group.name = baseName;
  const chunk = Math.max(10, opts.chunkSize ?? 260);
  const buckets = new Map<string, ImpostorTreeInstance[]>();
  for (const t of trees) {
    const key = `${Math.floor(t.x / chunk)}|${Math.floor(t.z / chunk)}`;
    const arr = buckets.get(key) ?? [];
    arr.push(t);
    buckets.set(key, arr);
  }

  const card = new THREE.PlaneGeometry(2, 2);
  const geometries: THREE.BufferGeometry[] = [card];
  const centerVec = new THREE.Vector3();

  for (const list of buckets.values()) {
    const g = new THREE.InstancedBufferGeometry();
    g.index = card.index;
    g.setAttribute("position", card.getAttribute("position"));
    g.setAttribute("normal", card.getAttribute("normal"));
    g.setAttribute("uv", card.getAttribute("uv"));
    const at = new Float32Array(list.length * 3);
    const tree = new Float32Array(list.length * 4);
    const box = new Float32Array(list.length * 2);
    const bounds = new THREE.Box3();
    list.forEach((t, i) => {
      const kindIdx = Math.min(subjects.length - 1, Math.max(0, Math.round(t.kind)));
      const s = subjects[kindIdx]!;
      at.set([t.x, t.y, t.z], i * 3);
      tree.set([t.turn, t.size, kindIdx, t.tone ?? 0.5], i * 4);
      box.set([Math.max(s.height * 0.5, s.width * 0.5) * 1.04, s.height * 0.5], i * 2);
      bounds.expandByPoint(centerVec.set(t.x, t.y, t.z));
    });
    g.setAttribute("aAt", new THREE.InstancedBufferAttribute(at, 3));
    g.setAttribute("aTree", new THREE.InstancedBufferAttribute(tree, 4));
    g.setAttribute("aBox", new THREE.InstancedBufferAttribute(box, 2));
    g.instanceCount = list.length;
    g.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere());
    g.boundingSphere.radius += 25;
    geometries.push(g);
    const mesh = new THREE.Mesh(g, material);
    mesh.name = `${baseName} ${list.length}`;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    group.add(mesh);
  }

  let disposed = false;
  return {
    group,
    atlas,
    material,
    uniforms,
    update(t) {
      if (disposed) return;
      uniforms.uTime.value = Number.isFinite(t) ? t : 0;
    },
    setFadeRange(start, end) {
      if (disposed) return;
      const s = Math.max(0, Number.isFinite(start) ? start : 45);
      const e = Math.max(s + 0.1, Number.isFinite(end) ? end : s + 25);
      uniforms.uFade.value.set(s, e);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      for (const g of geometries) g.dispose();
      material.dispose();
      if (ownAtlas) atlas.dispose();
    },
  };
}
