import * as THREE from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";

import { createCanvasTexture } from "./canvas";
import type { Vec3 } from "./lights-meta";

export interface ContactGroundSpec {
  name: string;
  parent: THREE.Object3D;
  at: Vec3;
  w: number;
  d: number;
  reach: number;
  strength?: number;
  px?: number;
  hide?: (o: THREE.Object3D) => boolean;
}

export interface ContactShadeHandle {
  films: THREE.Mesh[];
  dispose: () => void;
}

const CONTACT_LIFT = 0.0065;

const SOFT_CONTACT_MATERIAL_PROPS = {
  depthWrite: false,
  transparent: true,
  toneMapped: false,
  fog: false,
  polygonOffset: true,
  polygonOffsetFactor: -2,
  polygonOffsetUnits: -2,
} as const;

function createAoBakeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      near: { value: null },
      top: { value: null },
      size: { value: new THREE.Vector2() },
      reach: { value: 1 },
      strength: { value: 1 },
    },
    vertexShader:
      "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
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
              if (closeness > 0.0 && (1.0 - closeness) * reach <= y) {
                shut += 1.0;
                break;
              }
            }
          }
        }
        shut /= float(TURNS * TILTS);
        gl_FragColor = vec4(vec3(step(0.001, texture2D(top, vUv).r) * shut * strength), 1.0);
      }`,
    depthTest: false,
    depthWrite: false,
  });
}

export function bakeContactShade(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  grounds: readonly ContactGroundSpec[],
): ContactShadeHandle {
  const depth = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  const face = new THREE.MeshDepthMaterial();
  const ao = createAoBakeMaterial();
  const quad = new FullScreenQuad(ao);
  const camera = new THREE.OrthographicCamera();
  const prevTarget = renderer.getRenderTarget();
  const prevBg = scene.background;
  const prevShadowAuto = renderer.shadowMap.autoUpdate;
  const prevClearColor = renderer.getClearColor(new THREE.Color());
  const prevClearAlpha = renderer.getClearAlpha();
  const prevAutoClear = renderer.autoClear;
  const prevOverride = scene.overrideMaterial;

  const films: THREE.Mesh[] = [];
  const ownedTargets: THREE.WebGLRenderTarget[] = [];
  const ownedGeometries: THREE.BufferGeometry[] = [];
  const ownedMaterials: THREE.Material[] = [];

  try {
    scene.background = null;
    renderer.shadowMap.autoUpdate = false;
    renderer.autoClear = true;
    renderer.setClearColor(0x000000, 1);
    scene.updateMatrixWorld(true);

    for (const g of grounds) {
      const longSide = Math.max(8, g.px ?? 1024);
      const scale = longSide / Math.max(g.w, g.d, 1e-4);
      const pw = Math.max(8, Math.round(g.w * scale));
      const ph = Math.max(8, Math.round(g.d * scale));
      const makeShot = () =>
        new THREE.WebGLRenderTarget(pw, ph, {
          type: THREE.HalfFloatType,
          format: THREE.RedFormat,
        });
      const near = makeShot();
      const top = makeShot();
      let painted: THREE.WebGLRenderTarget | null = null;
      let planeGeo: THREE.BufferGeometry | null = null;
      let planeMat: THREE.MeshBasicMaterial | null = null;
      let committed = false;

      try {
        const hidden: THREE.Object3D[] = [];
        scene.traverse((o) => {
          const isGlass =
            o instanceof THREE.Mesh && !Array.isArray(o.material) && /glass/i.test(o.material.name);
          if (
            o.visible &&
            (isGlass || o.userData.film || o.userData.shadeless || o.name === "Steam" || g.hide?.(o))
          ) {
            hidden.push(o);
          }
        });
        for (const o of hidden) o.visible = false;

        try {
          const look = (up: boolean, target: THREE.WebGLRenderTarget) => {
            camera.left = -g.w * 0.5;
            camera.right = g.w * 0.5;
            camera.top = g.d * 0.5;
            camera.bottom = -g.d * 0.5;
            camera.near = 0;
            camera.far = up ? g.reach : 0.03;
            camera.updateProjectionMatrix();
            const here = new THREE.Matrix4()
              .makeRotationX(up ? Math.PI * 0.5 : -Math.PI * 0.5)
              .setPosition(g.at[0], g.at[1] + (up ? CONTACT_LIFT : 0.014), g.at[2]);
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
        } finally {
          scene.overrideMaterial = null;
          for (const o of hidden) o.visible = true;
        }

        painted = new THREE.WebGLRenderTarget(pw, ph, {
          format: THREE.RGFormat,
          generateMipmaps: true,
          minFilter: THREE.LinearMipmapLinearFilter,
          magFilter: THREE.LinearFilter,
          anisotropy: 8,
          depthBuffer: false,
        });
        ao.uniforms.near!.value = near.texture;
        ao.uniforms.top!.value = top.texture;
        (ao.uniforms.size!.value as THREE.Vector2).set(g.w, g.d);
        ao.uniforms.reach!.value = g.reach;
        ao.uniforms.strength!.value = g.strength ?? 0.85;
        renderer.setRenderTarget(painted);
        quad.render(renderer);

        planeGeo = new THREE.PlaneGeometry(g.w, g.d).rotateX(-Math.PI * 0.5);
        planeMat = new THREE.MeshBasicMaterial({
          color: 0x000000,
          alphaMap: painted.texture,
          ...SOFT_CONTACT_MATERIAL_PROPS,
        });
        const film = new THREE.Mesh(planeGeo, planeMat);
        film.name = `Shade on ${g.name}`;
        film.position.set(g.at[0], g.at[1] + CONTACT_LIFT, g.at[2]);
        film.userData.film = true;
        g.parent.add(film);

        films.push(film);
        ownedTargets.push(painted);
        ownedGeometries.push(planeGeo);
        ownedMaterials.push(planeMat);
        committed = true;
      } finally {
        near.dispose();
        top.dispose();
        if (!committed) {
          planeGeo?.dispose();
          planeMat?.dispose();
          painted?.dispose();
        }
      }
    }
  } catch (err) {
    for (const f of films) f.removeFromParent();
    for (const g of ownedGeometries) g.dispose();
    for (const m of ownedMaterials) m.dispose();
    for (const rt of ownedTargets) rt.dispose();
    throw err;
  } finally {
    scene.overrideMaterial = prevOverride;
    scene.background = prevBg;
    renderer.setRenderTarget(prevTarget);
    renderer.shadowMap.autoUpdate = prevShadowAuto;
    renderer.autoClear = prevAutoClear;
    renderer.setClearColor(prevClearColor, prevClearAlpha);
    depth.dispose();
    face.dispose();
    ao.dispose();
    quad.dispose();
  }

  let disposed = false;
  return {
    films,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const f of films) f.removeFromParent();
      for (const g of ownedGeometries) g.dispose();
      for (const m of ownedMaterials) m.dispose();
      for (const rt of ownedTargets) rt.dispose();
    },
  };
}

export interface SoftSpotsHandle {
  mesh: THREE.InstancedMesh;
  set: (i: number, at: Vec3, w: number, d: number, yaw: number, strength: number) => void;
  dispose: () => void;
}

export function createSoftSpots(count: number, name = "soft-spots"): SoftSpotsHandle {
  const safeCount = Math.max(1, Math.round(count));
  const strengthAttr = new THREE.InstancedBufferAttribute(new Float32Array(safeCount), 1).setUsage(
    THREE.DynamicDrawUsage,
  );
  const geometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI * 0.5);
  geometry.setAttribute("strength", strengthAttr);
  const material = new THREE.ShaderMaterial({
    name: `${name}-material`,
    ...SOFT_CONTACT_MATERIAL_PROPS,
    vertexShader:
      "attribute float strength; varying vec2 vAt; varying float vStrength; void main() { vAt = uv * 2.0 - 1.0; vStrength = strength; gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0); }",
    fragmentShader:
      "varying vec2 vAt; varying float vStrength; void main() { float k = 1.0 - smoothstep(0.3, 1.0, length(vAt)); gl_FragColor = vec4(0.0, 0.0, 0.0, k * vStrength); }",
  });
  const mesh = new THREE.InstancedMesh(geometry, material, safeCount);
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.userData.film = true;

  const mat = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const size = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  let disposed = false;

  return {
    mesh,
    set(i, at, w, d, yaw, strength) {
      if (disposed || i < 0 || i >= safeCount) return;
      mesh.setMatrixAt(
        i,
        mat.compose(pos.set(at[0], at[1], at[2]), turn.setFromAxisAngle(up, yaw), size.set(w, 1, d)),
      );
      strengthAttr.setX(i, Math.max(0, Number.isFinite(strength) ? strength : 0));
      mesh.instanceMatrix.needsUpdate = true;
      strengthAttr.needsUpdate = true;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      mesh.removeFromParent();
      mesh.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}

export type LightWashShape = "fall" | "pool" | "scallop";

const WASH_SHAPES: Record<LightWashShape, (u: number, v: number) => number> = {
  fall: (u, v) =>
    (v / (1 + 3.2 * (1 - v))) ** 1.4 *
    THREE.MathUtils.smoothstep(u, 0, 0.06) *
    THREE.MathUtils.smoothstep(1 - u, 0, 0.06),
  pool: (u, v) => Math.max(0, 1 - (u * 2 - 1) ** 2 - (v * 2 - 1) ** 2) ** 2,
  scallop: (u, v) => {
    const down = 1 - v;
    const half = 0.1 + 0.4 * Math.sqrt(down);
    return (
      THREE.MathUtils.smoothstep(1 - Math.min(1, Math.abs(u - 0.5) / half), 0, 0.5) *
      THREE.MathUtils.smoothstep(down, 0, 0.12) *
      (1 - down) ** 1.3
    );
  },
};

const WASH_GRADIENTS = new Map<LightWashShape, THREE.DataTexture>();

function getWashGradient(shape: LightWashShape): THREE.DataTexture {
  const existing = WASH_GRADIENTS.get(shape);
  if (existing) return existing;
  const n = 96;
  const data = new Float32Array(n * n * 4);
  const fn = WASH_SHAPES[shape];
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const val = fn((i + 0.5) / n, (j + 0.5) / n);
      const base = (j * n + i) * 4;
      data[base] = val;
      data[base + 1] = val;
      data[base + 2] = val;
      data[base + 3] = val;
    }
  }
  const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.FloatType);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.userData = { ...tex.userData, shared: true };
  tex.needsUpdate = true;
  WASH_GRADIENTS.set(shape, tex);
  return tex;
}

const flatOutMatrix = (at: Vec3, w: number, d: number, yaw = 0): THREE.Matrix4 =>
  new THREE.Matrix4().compose(
    new THREE.Vector3(at[0], at[1], at[2]),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI * 0.5, yaw, 0, "YXZ")),
    new THREE.Vector3(w, d, 1),
  );

export interface LightWashHandle {
  mesh: THREE.InstancedMesh;
  material: THREE.MeshBasicMaterial;
  dispose: () => void;
}

export function bakeLightWash(
  parent: THREE.Object3D,
  name: string,
  shape: LightWashShape,
  gain: number,
  spots: readonly THREE.Matrix4[],
  colour: THREE.ColorRepresentation = "#ffcf9a",
): LightWashHandle {
  const map = getWashGradient(shape);
  const material = new THREE.MeshBasicMaterial({
    name: `${name}-material`,
    map,
    color: new THREE.Color(colour).multiplyScalar(Math.max(0, gain)),
    ...SOFT_CONTACT_MATERIAL_PROPS,
    blending: THREE.CustomBlending,
    blendSrc: THREE.DstColorFactor,
    blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  });
  const count = Math.max(1, spots.length);
  const geometry = new THREE.PlaneGeometry(1, 1);
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  if (spots.length === 0) {
    mesh.count = 0;
  } else {
    spots.forEach((s, i) => mesh.setMatrixAt(i, s));
    mesh.instanceMatrix.needsUpdate = true;
  }
  mesh.name = name;
  mesh.userData.film = true;
  parent.add(mesh);
  let disposed = false;

  return {
    mesh,
    material,
    dispose() {
      if (disposed) return;
      disposed = true;
      mesh.removeFromParent();
      mesh.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}

export function bakeToeGlow(
  parent: THREE.Object3D,
  w: number,
  d: number,
  gain = 1.5,
  colour: THREE.ColorRepresentation = "#ffcf9a",
): LightWashHandle {
  const out = 0.3;
  const y = 0.0078;
  return bakeLightWash(
    parent,
    "Toe light on the floor",
    "fall",
    gain,
    [
      flatOutMatrix([0, y, d * 0.5 + out * 0.5 - 0.05], w, out),
      flatOutMatrix([0, y, -d * 0.5 - out * 0.5 + 0.05], w, out, Math.PI),
      flatOutMatrix([w * 0.5 + out * 0.5 - 0.05, y, 0], d, out, Math.PI * 0.5),
      flatOutMatrix([-w * 0.5 - out * 0.5 + 0.05, y, 0], d, out, -Math.PI * 0.5),
    ],
    colour,
  );
}

export interface PoolGlowSpot {
  at: Vec3;
  w: number;
  d: number;
}

export function bakePoolGlow(
  parent: THREE.Object3D,
  name: string,
  gain: number,
  spots: readonly PoolGlowSpot[],
  colour: THREE.ColorRepresentation = "#ffcf9a",
): LightWashHandle {
  return bakeLightWash(
    parent,
    name,
    "pool",
    gain,
    spots.map((s) => flatOutMatrix(s.at, s.w, s.d)),
    colour,
  );
}

export interface DeskShadeOptions {
  spill?: number;
  dark?: number;
  lift?: number;
  pxPerM?: number;
}

export function createDeskShade(
  width: number,
  depth: number,
  opts: DeskShadeOptions = {},
): THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
  const spill = Math.max(0.02, opts.spill ?? 0.3);
  const dark = Math.min(1, Math.max(0, opts.dark ?? 0.6));
  const w = width + spill * 2;
  const d = depth + spill * 2;
  const map = createCanvasTexture(
    w,
    d,
    (c, cw, ch) => {
      c.clearRect(0, 0, cw, ch);
      const m = cw / w;
      c.filter = `blur(${spill * 0.43 * m}px)`;
      c.fillStyle = `rgba(0,0,0,${dark})`;
      c.fillRect(spill * m, spill * m, width * m, depth * m);
      c.filter = "none";
    },
    { pxPerM: opts.pxPerM ?? 120 },
  );
  const patch = new THREE.Mesh(
    new THREE.PlaneGeometry(w, d).rotateX(-Math.PI * 0.5),
    new THREE.MeshBasicMaterial({
      name: "Desk shade",
      map,
      transparent: true,
      depthWrite: false,
    }),
  );
  patch.name = "Shade under the desk";
  patch.position.y = opts.lift ?? 0.006;
  patch.userData.film = true;
  return patch;
}

const MAX_SHARED_ROUND_MATERIALS = 64;
let sharedRoundDisc: THREE.Texture | undefined;
const sharedRoundMaterials = new Map<number, THREE.MeshBasicMaterial>();

function getRoundDiscTexture(): THREE.Texture {
  if (!sharedRoundDisc) {
    sharedRoundDisc = createCanvasTexture(
      1,
      1,
      (c, w, h) => {
        c.clearRect(0, 0, w, h);
        const fade = c.createRadialGradient(w * 0.5, h * 0.5, 0, w * 0.5, h * 0.5, w * 0.5);
        for (const [at, alpha] of [
          [0, 0.75],
          [0.56, 0.72],
          [0.66, 0.42],
          [0.8, 0.14],
          [1, 0],
        ] as const) {
          fade.addColorStop(at, `rgba(0,0,0,${alpha})`);
        }
        c.fillStyle = fade;
        c.fillRect(0, 0, w, h);
      },
      { pxPerM: 256 },
    );
    sharedRoundDisc.userData = { ...sharedRoundDisc.userData, shared: true };
  }
  return sharedRoundDisc;
}

export function createRoundShade(
  radius: number,
  lift = 0.004,
  dark = 1,
): THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
  const safeDark = Math.min(1, Math.max(0, Number.isFinite(dark) ? dark : 1));
  const key = Math.round(safeDark * 1000) / 1000;
  let mat = sharedRoundMaterials.get(key);
  if (mat) {
    sharedRoundMaterials.delete(key);
    sharedRoundMaterials.set(key, mat);
  } else {
    mat = new THREE.MeshBasicMaterial({
      name: "Round shade",
      transparent: true,
      depthWrite: false,
      opacity: key,
      map: getRoundDiscTexture(),
    });
    if (sharedRoundMaterials.size < MAX_SHARED_ROUND_MATERIALS) {
      mat.userData = { ...mat.userData, shared: true };
      sharedRoundMaterials.set(key, mat);
    }
  }
  const patch = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI * 0.5), mat);
  patch.name = "Shade at the foot";
  patch.scale.setScalar(Math.max(0.01, radius) * 3.4);
  patch.position.y = lift;
  patch.userData.film = true;
  return patch;
}

export interface TableShadeOptions {
  overall?: number;
  pxPerM?: number;
  lift?: number;
}

export function createTableShade(
  width: number,
  depth: number,
  draw: (c: CanvasRenderingContext2D) => void,
  optsOrOverall: number | TableShadeOptions = 0,
): THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
  const opts = typeof optsOrOverall === "number" ? { overall: optsOrOverall } : optsOrOverall;
  const overall = Math.min(1, Math.max(0, opts.overall ?? 0));
  const map = createCanvasTexture(
    width,
    depth,
    (c, w, h) => {
      c.clearRect(0, 0, w, h);
      const m = w / Math.max(1e-4, width);
      c.fillStyle = `rgba(0,0,0,${overall})`;
      c.fillRect(0, 0, w, h);
      c.fillStyle = c.strokeStyle = "#000000";
      for (const [blur, alpha] of [
        [0.009, 0.5],
        [0.0025, 0.5],
      ] as const) {
        c.save();
        c.filter = `blur(${blur * m}px)`;
        c.globalAlpha = alpha;
        c.setTransform(m, 0, 0, m, w * 0.5, h * 0.5);
        draw(c);
        c.restore();
      }
    },
    { pxPerM: opts.pxPerM ?? 2400 },
  );
  const patch = new THREE.Mesh(
    new THREE.PlaneGeometry(width, depth).rotateX(-Math.PI * 0.5),
    new THREE.MeshBasicMaterial({
      name: "Table shade",
      map,
      transparent: true,
      depthWrite: false,
    }),
  );
  patch.name = "Shade on the table";
  if (opts.lift !== undefined) patch.position.y = opts.lift;
  patch.userData.film = true;
  return patch;
}

export interface FloorShadeOptions {
  cellSize?: number;
  maxFootHeight?: number;
  lift?: number;
  dark?: number;
}

export function createFloorShade<T extends THREE.Object3D>(
  thing: T,
  opts: FloorShadeOptions = {},
): T {
  const cellSize = Math.max(0.005, opts.cellSize ?? 0.03);
  const maxY = opts.maxFootHeight ?? 0.025;
  const lift = opts.lift ?? 0.007;
  const dark = opts.dark ?? 1;

  thing.updateWorldMatrix(true, true);
  const inside = thing.matrixWorld.clone().invert();
  const v = new THREE.Vector3();
  const cells = new Map<string, THREE.Box3>();
  thing.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || o.userData.film) return;
    const p = o.geometry.getAttribute("position");
    if (!p) return;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld).applyMatrix4(inside);
      if (v.y > maxY) continue;
      const id = `${Math.floor(v.x / cellSize)},${Math.floor(v.z / cellSize)}`;
      let box = cells.get(id);
      if (!box) {
        box = new THREE.Box3();
        cells.set(id, box);
      }
      box.expandByPoint(v);
    }
  });
  if (!cells.size) {
    throw new Error(`createFloorShade: ${thing.name || "object"} has no vertices near y <= ${maxY}`);
  }
  while (cells.size) {
    const [first, foot] = cells.entries().next().value!;
    cells.delete(first);
    const open = [first];
    while (open.length) {
      const [x, z] = open.pop()!.split(",").map(Number) as [number, number];
      for (let dx = -2; dx <= 2; dx++) {
        for (let dz = -2; dz <= 2; dz++) {
          const id = `${x + dx},${z + dz}`;
          const next = cells.get(id);
          if (!next) continue;
          foot.union(next);
          cells.delete(id);
          open.push(id);
        }
      }
    }
    const size = foot.getSize(v);
    const rx = Math.max(0.024, size.x * 0.5);
    const rz = Math.max(0.024, size.z * 0.5);
    const patch = createRoundShade(1, lift, dark);
    patch.scale.set(Math.max(rx * 3.4, rx * 2 + 0.08), 1, Math.max(rz * 3.4, rz * 2 + 0.08));
    foot.getCenter(v);
    patch.position.x = v.x;
    patch.position.z = v.z;
    thing.add(patch);
  }
  return thing;
}

export interface FootShadowsHandle {
  hide: () => void;
  follow: (groundY?: number) => void;
  dispose: () => void;
}

const FOOT_PATCH_SIZE = { across: 0.4, along: 0.6 };
const SOLE_SIZE = { width: 0.105, length: 0.3 };
const FOOT_LIFT_GONE = 0.07;

let sharedFootPatchTex: THREE.Texture | undefined;

function drawRoundedRectPath(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.min(radius, w * 0.5, h * 0.5);
  const pi = Math.PI;
  c.beginPath();
  c.moveTo(x + r, y);
  c.lineTo(x + w - r, y);
  c.arc(x + w - r, y + r, r, -pi * 0.5, 0);
  c.lineTo(x + w, y + h - r);
  c.arc(x + w - r, y + h - r, r, 0, pi * 0.5);
  c.lineTo(x + r, y + h);
  c.arc(x + r, y + h - r, r, pi * 0.5, pi);
  c.lineTo(x, y + r);
  c.arc(x + r, y + r, r, pi, pi * 1.5);
  c.closePath();
}

function getFootPatchTexture(): THREE.Texture {
  if (!sharedFootPatchTex) {
    sharedFootPatchTex = createCanvasTexture(
      FOOT_PATCH_SIZE.across,
      FOOT_PATCH_SIZE.along,
      (c, w, h) => {
        c.clearRect(0, 0, w, h);
        const m = w / FOOT_PATCH_SIZE.across;
        for (const [blur, grow, alpha] of [
          [0.034, 0.06, 0.62],
          [0.009, 0.014, 0.78],
        ] as const) {
          c.filter = `blur(${blur * m}px)`;
          c.fillStyle = `rgba(0,0,0,${alpha})`;
          const sw = (SOLE_SIZE.width + grow) * m;
          const sl = (SOLE_SIZE.length + grow) * m;
          drawRoundedRectPath(c, (w - sw) * 0.5, (h - sl) * 0.5, sw, sl, sw * 0.5);
          c.fill();
        }
        c.filter = "none";
      },
      { pxPerM: 800 },
    );
    sharedFootPatchTex.userData = { ...sharedFootPatchTex.userData, shared: true };
  }
  return sharedFootPatchTex;
}

export function disposeContactCaches(): void {
  for (const tex of WASH_GRADIENTS.values()) tex.dispose();
  WASH_GRADIENTS.clear();
  for (const mat of sharedRoundMaterials.values()) mat.dispose();
  sharedRoundMaterials.clear();
  if (sharedRoundDisc) {
    sharedRoundDisc.dispose();
    sharedRoundDisc = undefined;
  }
  if (sharedFootPatchTex) {
    sharedFootPatchTex.dispose();
    sharedFootPatchTex = undefined;
  }
}

export function createFootShadows(
  person: THREE.Object3D,
  parent: THREE.Object3D,
): FootShadowsHandle {
  const resolved = (["Left", "Right"] as const).map((side) => {
    const foot = person.getObjectByName(`mixamorig${side}Foot`);
    const toe = person.getObjectByName(`mixamorig${side}ToeBase`);
    if (!foot || !toe) {
      throw new Error(`createFootShadows: ${person.name || "character"} missing ${side} foot/toe bones`);
    }
    return { side, foot, toe };
  });
  const map = getFootPatchTexture();
  const feet = resolved.map(({ side, foot, toe }) => {
    const geo = new THREE.PlaneGeometry(FOOT_PATCH_SIZE.across, FOOT_PATCH_SIZE.along).rotateX(
      -Math.PI * 0.5,
    );
    const mat = new THREE.MeshBasicMaterial({
      name: "Foot shadow",
      map,
      transparent: true,
      depthWrite: false,
    });
    const patch = new THREE.Mesh(geo, mat);
    patch.name = `${person.name || "actor"} ${side.toLowerCase()} foot shadow`;
    patch.renderOrder = 1;
    patch.visible = false;
    patch.userData.film = true;
    parent.add(patch);
    return { foot, toe, patch, geo, mat };
  });

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  let disposed = false;

  return {
    hide() {
      for (const f of feet) f.patch.visible = false;
    },
    follow(groundY = 0) {
      if (disposed) return;
      person.updateWorldMatrix(true, true);
      for (const { foot, toe, patch, mat } of feet) {
        foot.getWorldPosition(a);
        toe.getWorldPosition(b);
        const lift = Math.max(0, (a.y - groundY - 0.1 + (b.y - groundY - 0.005)) * 0.5);
        mat.opacity = 1 - THREE.MathUtils.smoothstep(lift, 0.004, FOOT_LIFT_GONE);
        patch.visible = mat.opacity > 0.01;
        patch.position.set(
          a.x * 0.42 + b.x * 0.58,
          groundY + 0.008,
          a.z * 0.42 + b.z * 0.58,
        );
        patch.rotation.y = Math.atan2(b.x - a.x, b.z - a.z);
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const { patch, geo, mat } of feet) {
        patch.removeFromParent();
        geo.dispose();
        mat.dispose();
      }
    },
  };
}
