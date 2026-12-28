import {
  attribute,
  cameraPosition,
  cameraViewMatrix,
  diffuseColor,
  float,
  max,
  mix,
  normalGeometry,
  normalize,
  normalView,
  positionGeometry,
  positionViewDirection,
  property,
  smoothstep,
  texture,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";

import { bakeToStaticTexture } from "./canvas";
import { addMaterialHook, type HookNodes } from "./material-hooks";
import type { FilmRenderer } from "./renderer";
import { wgslLibrary } from "./wgsl-library";
import { WgslMaterial, wgslSurface } from "./wgsl-material";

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

const captureShader = {
  name: "treeCapture",
  body: `
  if (shot.a < uCutoff) { discard; }
  if (uNormals > 0.5) { return vec4f(normalize(facing) * 0.5 + 0.5, shade); }
  return vec4f(sqrt(clamp(shot.rgb * uTint, vec3f(0.0), vec3f(1.0))), 1.0);
`,
};

function captureMaterial(part: ImpostorPart, normals: boolean): WgslMaterial {
  const { map, alphaTest, color, vertexColors } = part.material as THREE.MeshStandardMaterial;
  return new WgslMaterial({
    ...captureShader,
    uniforms: {
      uCutoff: { value: alphaTest > 0 ? 0.35 : 0 },
      uTint: { value: color?.clone() ?? new THREE.Color(1, 1, 1) },
      uNormals: { value: normals ? 1 : 0 },
    },
    inputs: () => ({
      shot: vec4(map ? texture(map) : vec4(1)),
      facing: varying(normalize(normalGeometry)),
      shade: vertexColors && part.geometry.hasAttribute("color") ? vec3(attribute("color", "vec3")).x : float(1),
    }),
    settings: { side: THREE.DoubleSide },
  });
}

export function bakeTreeImpostorAtlas(
  renderer: FilmRenderer,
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
        const keepAutoClear = renderer.autoClear;
        const keepColor = renderer.getClearColor(new THREE.Color());
        const keepAlpha = renderer.getClearAlpha();
        const camera = new THREE.OrthographicCamera();
        const scene = new THREE.Scene();
        try {
          renderer.setClearColor(isNormal ? "#8080ff" : (opts.clearColor ?? "#5c6a3c"), isNormal ? 1 : 0);
          renderer.setRenderTarget(rt);
          renderer.clear();
          renderer.autoClear = false;
          rt.scissorTest = true;
          subjects.forEach((s, k) => {
            const reach = Math.max(s.height * 0.5, s.width * 0.5, 0.25) * 1.04;
            const centre = new THREE.Vector3(0, s.height * 0.5, 0);
            scene.clear();
            const materials: THREE.Material[] = [];
            try {
              for (const part of s.parts) {
                const m = captureMaterial(part, isNormal);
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
                  const y = height - (k * tilts.length + j + 1) * cellSize;
                  rt.viewport.set(x, y, cellSize, cellSize);
                  rt.scissor.set(x, y, cellSize, cellSize);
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

const treeCards = wgslLibrary(`
fn treeCardMiddle(at: vec3f, tree: vec4f, box: vec2f) -> vec3f { return at + vec3f(0.0, box.y * tree.y, 0.0); }
fn treeCardPlace(c: vec2f, at: vec3f, tree: vec4f, box: vec2f, eye: vec3f, time: f32) -> vec3f {
  let s = tree.y;
  let middle = treeCardMiddle(at, tree, box);
  let to = normalize(eye - middle);
  let right = normalize(cross(vec3f(0.0, 1.0, 0.0), to) + vec3f(1e-5, 0.0, 0.0));
  let up = cross(to, right);
  var placed = middle + (right * c.x + up * c.y) * box.x * s;
  placed.x += 0.012 * box.x * s * (c.y + 1.0) * sin(time * 0.8 + at.x * 0.05 + at.z * 0.08);
  return placed;
}
fn treeCardPick(at: vec3f, tree: vec4f, box: vec2f, eye: vec3f, tilts: vec4f, shotsAround: f32) -> vec4f {
  let to = normalize(eye - treeCardMiddle(at, tree, box));
  let turnAt = fract((atan2(to.x, to.z) - tree.x) / 6.2831853) * shotsAround;
  let tilt = degrees(asin(saturate(to.y)));
  var row = 0.0;
  if (tilts.w > 0.5) {
    let span0 = max(0.1, tilts.y - tilts.x);
    let span1 = max(0.1, tilts.z - tilts.y);
    row = select(1.0 + saturate((tilt - tilts.y) / span1) * max(tilts.w - 1.0, 0.0), saturate((tilt - tilts.x) / span0), tilt < tilts.y);
  }
  let r0 = min(floor(row), max(tilts.w - 1.0, 0.0));
  return vec4f(floor(turnAt), fract(turnAt), r0, select(0.0, saturate(row - r0), tilts.w > 0.5));
}
`);

const impostorShader = {
  name: "impostorShot",
  functions: `
var<private> gShot: vec4f;
var<private> gFacing: vec4f;
fn shootImpostor(turnAt: f32, row: f32, w: f32, lod: f32) {
  let cell = vec2f(turnAt - uAround * floor(turnAt / uAround), vKind * uTilts + row);
  let uv = (cell + clamp(vCard, vec2f(0.02), vec2f(0.98))) / vec2f(uAround, uRows);
  let c = textureSampleLevel(tShots, tShotsSampler, uv, lod);
  gShot += vec4f(c.rgb, 1.0) * c.a * w;
  gFacing += textureSampleLevel(tFacing, tFacingSampler, uv, lod) * c.a * w;
}
`,
  body: `
  let crossfade = smoothstep(uFade.x, uFade.y, vDist);
  if (crossfade < 0.01) { discard; }
  let px = vCard * uCell;
  let lod = clamp(0.5 * log2(max(1e-8, max(dot(dpdx(px), dpdx(px)), dot(dpdy(px), dpdy(px))))) + 0.1, 0.0, 5.0);
  let k = smoothstep(0.3, 0.7, vPick.y);
  gShot = vec4f(0.0);
  gFacing = vec4f(0.0);
  shootImpostor(vPick.x, vPick.z, (1.0 - k) * (1.0 - vPick.w), lod);
  shootImpostor(vPick.x + 1.0, vPick.z, k * (1.0 - vPick.w), lod);
  shootImpostor(vPick.x, vPick.z + 1.0, (1.0 - k) * vPick.w, lod);
  shootImpostor(vPick.x + 1.0, vPick.z + 1.0, k * vPick.w, lod);
  if (gShot.a * (1.0 + lod * 0.22) * crossfade < 0.4) { discard; }
  var c = gShot.rgb / max(gShot.a, 1e-4);
  gFacing /= max(gShot.a, 1e-4);
  c *= c;
  c.r = mix(c.r, min(c.r, c.g * 0.74), smoothstep(1.15, 1.7, c.g / max(c.b, 1e-3)));
  return mat3x3f(c * mix(vec3f(0.74, 0.88, 0.74), vec3f(1.14, 1.12, 0.86), vTone), gFacing.xyz, vec3f(gFacing.a));
`,
};

export function buildImpostorForest(
  renderer: FilmRenderer,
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
    nodes: (u) => {
      const at = attribute("aAt", "vec3");
      const tree = attribute("aTree", "vec4");
      const box = attribute("aBox", "vec2");
      const corner = positionGeometry.xy;
      const card = varying(corner.mul(0.5).add(0.5));
      const middle = treeCards.treeCardMiddle(at, tree, box);
      const sample = wgslSurface(impostorShader, {
        ...(u as HookNodes),
        vCard: card,
        vPick: varying(treeCards.treeCardPick(at, tree, box, cameraPosition, u.uTiltParams, float(around))),
        vTone: varying(tree.w),
        vKind: varying(tree.z),
        vDist: varying(cameraPosition.sub(middle).length()),
        uAround: float(around),
        uTilts: float(tilts.length),
        uCell: float(cell),
      });
      const occlusion = () => sample()[2].x.mul(varying(smoothstep(-0.95, 0.45, corner.y)));
      const through = property("vec3", "treeLightThrough");
      return {
        position: () => treeCards.treeCardPlace(corner, at, tree, box, cameraPosition, u.uTime),
        color: (c) => vec4(sample()[0], c.a),
        normal: () => {
          const shot = normalize(sample()[1].mul(2).sub(1));
          const turn = varying(tree.x);
          const [cos, sin] = [turn.cos(), turn.sin()];
          const facing = vec3(
            cos.mul(shot.x).add(sin.mul(shot.z)),
            shot.y,
            cos.mul(shot.z).sub(sin.mul(shot.x)),
          );
          const dome = card.mul(2).sub(vec2(1, 0.75)).mul(vec2(1.15, 1));
          const crown = vec3(dome, max(0, dome.dot(dome).oneMinus()).sqrt());
          return normalize(mix(cameraViewMatrix.mul(vec4(facing, 0)).xyz, crown, 0.6));
        },
        surface: () => {
          through.assign(vec3(0));
        },
        direct: (light, next) => {
          next();
          const source = (light.lightNode as THREE.AnalyticLightNode<THREE.Light>).light;
          if (!(source instanceof THREE.DirectionalLight)) return;
          const { lightDirection, lightColor } = light;
          const glow = positionViewDirection
            .dot(lightDirection.negate())
            .clamp()
            .pow(3)
            .add(normalView.dot(lightDirection).mul(-0.5).add(0.5).clamp().mul(0.25));
          through.addAssign(lightColor.mul(glow));
        },
        lights: (light) => {
          const ao = occlusion();
          light.directDiffuse.mulAssign(smoothstep(0.08, 0.62, ao));
          light.directSpecular.mulAssign(0.15);
          light.indirectDiffuse.mulAssign(mix(0.2, 1, ao));
          light.indirectSpecular.mulAssign(ao.mul(0.3));
          light.directDiffuse.addAssign(
            through.mul(diffuseColor.rgb).mul(vec3(1.3, 1.45, 0.5)).mul(ao).div(Math.PI),
          );
        },
      };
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
    mesh.receiveShadow = true;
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
