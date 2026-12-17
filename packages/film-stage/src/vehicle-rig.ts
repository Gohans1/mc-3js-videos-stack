import * as THREE from "three";

import { loadModel } from "./assets.ts";

export interface WheelSpec {
  x: number;
  y: number;
  z: number;
  r: number;
  w: number;
}

export interface VehicleWheel {
  spec: WheelSpec;
  spin: THREE.Group;
  hub: THREE.Group;
}

export interface VehicleRig {
  name: string;
  group: THREE.Group;
  body: THREE.Group;
  wheels: VehicleWheel[];
  brakeLights: THREE.MeshStandardMaterial[];
  length: number;
  dispose: () => void;
}

export interface VehicleGlassSpec {
  on: RegExp;
  boxes: readonly [number, number, number, number][];
  darkThreshold?: number;
}

export interface VehicleRigSpec {
  name: string;
  url: string;
  length: number;
  yaw?: number;
  tires: RegExp;
  tail?: RegExp;
  drop?: RegExp;
  straighten?: readonly [RegExp, RegExp][];
  clearcoat?: boolean;
  glass?: VehicleGlassSpec;
}

export interface DriveWaypoint {
  t: number;
  v: number;
  z?: number;
  x?: number;
}

export type MotionAxisTrack = ((t: number) => number) & { vel: (t: number) => number };

export interface VehicleTrip {
  from: number;
  to: number;
  z: MotionAxisTrack;
  x: MotionAxisTrack;
  slip?: (t: number) => number;
  flat?: { at: number; side: "left" | "right" };
}

export interface VehicleMotionOptions {
  roadHeight?: (x: number, z: number, t: number) => number;
  hz?: number;
  stiffness?: number;
  damping?: number;
  brakePitch?: number;
  maxBrakeEmissive?: number;
}

export interface VehiclePose {
  visible: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  heave: number;
  pitch: number;
  roll: number;
}

export interface TireContactShadowsOptions {
  groundY?: (x: number, z: number) => number;
  maxHeight?: number;
  maxOpacity?: number;
}

const DEFAULT_WINDOW_DARK = 40;
const DEFAULT_SPRING = 80;
const DEFAULT_DAMP = 6.5;
const DEFAULT_BRAKE_PITCH = 0.006;
const DEFAULT_MAX_BRAKE_EMISSIVE = 2.2;
const MAX_DIP_ACCEL = 15;
const MIN_TURN_RADIUS = 2.8;
const SUSPENSION_TRAVEL = 0.06;
const GRAVITY = 9.81;
const WHEEL_DROOP = 0.12;
const FLAT_DROP = 0.09;
const SLIDE_LEAN = 0.08;

function pathOf(o: THREE.Object3D): string {
  const names: string[] = [];
  for (let p: THREE.Object3D | null = o; p; p = p.parent) names.push(p.name);
  return names.join("/");
}

function readTextureRgba(
  map: THREE.Texture,
): { width: number; height: number; data: Uint8ClampedArray | Uint8Array } | null {
  const image = map.image as
    | { width?: number; height?: number; data?: Uint8Array | Uint8ClampedArray }
    | undefined;
  if (!image || typeof image.width !== "number" || typeof image.height !== "number") return null;
  const w = image.width;
  const h = image.height;
  if (w <= 0 || h <= 0) return null;
  if (image.data && (image.data instanceof Uint8Array || image.data instanceof Uint8ClampedArray)) {
    return { width: w, height: h, data: image.data };
  }
  if (typeof OffscreenCanvas !== "undefined") {
    const ctx = new OffscreenCanvas(w, h).getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(image as CanvasImageSource, 0, 0);
    return { width: w, height: h, data: ctx.getImageData(0, 0, w, h).data };
  }
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(image as CanvasImageSource, 0, 0);
    return { width: w, height: h, data: ctx.getImageData(0, 0, w, h).data };
  }
  return null;
}

function windowMasks(
  map: THREE.Texture,
  boxes: readonly [number, number, number, number][],
  darkThreshold: number,
): { paint: THREE.DataTexture; glass: THREE.DataTexture } {
  const rgba = readTextureRgba(map);
  if (!rgba) {
    const solid = new Uint8Array([255, 255]);
    const empty = new Uint8Array([0, 0]);
    const makeOne = (data: Uint8Array) => {
      const t = new THREE.DataTexture(data, 1, 1, THREE.RGFormat);
      t.unpackAlignment = 1;
      t.needsUpdate = true;
      return t;
    };
    return { paint: makeOne(solid), glass: makeOne(empty) };
  }
  const { width: w, height: h, data: px } = rgba;
  const glass = new Uint8Array(w * h * 2);
  const paint = new Uint8Array(w * h * 2).fill(255);
  for (const [u0, v0, u1, v1] of boxes) {
    const yStart = Math.max(0, Math.floor(v0 * h));
    const yEnd = Math.min(h, Math.ceil(v1 * h));
    const xStart = Math.max(0, Math.floor(u0 * w));
    const xEnd = Math.min(w, Math.ceil(u1 * w));
    for (let y = yStart; y < yEnd; y++) {
      for (let x = xStart; x < xEnd; x++) {
        const p = y * w + x;
        const src = p * 4;
        const luma = 0.2126 * px[src]! + 0.7152 * px[src + 1]! + 0.0722 * px[src + 2]!;
        if (luma >= darkThreshold) continue;
        const dst = p * 2;
        glass[dst] = 255;
        glass[dst + 1] = 255;
        paint[dst] = 0;
        paint[dst + 1] = 0;
      }
    }
  }
  const makeTex = (data: Uint8Array) => {
    const t = new THREE.DataTexture(data, w, h, THREE.RGFormat);
    t.unpackAlignment = 1;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    return t;
  };
  return { paint: makeTex(paint), glass: makeTex(glass) };
}

function createGlassMaterial(mask: THREE.Texture): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    name: "Window glass",
    color: 0x10161b,
    roughness: 0.05,
    clearcoat: 1,
    clearcoatRoughness: 0.03,
    alphaMap: mask,
    transparent: true,
    opacity: 0.4,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

function applyClearcoat(m: THREE.MeshStandardMaterial): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    name: m.name,
    color: m.color,
    map: m.map,
    roughness: m.roughness,
    roughnessMap: m.roughnessMap,
    metalness: m.metalness,
    metalnessMap: m.metalnessMap,
    normalMap: m.normalMap,
    emissive: m.emissive,
    emissiveMap: m.emissiveMap,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
  });
}

export function findWheelSpecs(
  points: readonly THREE.Vector3[],
  opts: { gapMetres?: number; minDiameter?: number } = {},
): WheelSpec[] {
  const gapMetres = opts.gapMetres ?? 0.25;
  const minDiameter = opts.minDiameter ?? 0.2;
  const wheels: WheelSpec[] = [];
  const box = new THREE.Box3();
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();

  for (const side of [1, -1] as const) {
    const pts = points.filter((p) => Math.sign(p.x) === side).sort((a, b) => a.z - b.z);
    let start = 0;
    for (let i = 1; i <= pts.length; i++) {
      if (i < pts.length && pts[i]!.z - pts[i - 1]!.z < gapMetres) continue;
      box.makeEmpty();
      for (let k = start; k < i; k++) box.expandByPoint(pts[k]!);
      box.getCenter(center);
      box.getSize(size);
      if (size.y > minDiameter) {
        wheels.push({
          x: center.x,
          y: center.y,
          z: center.z,
          r: Math.max(size.y, size.z) / 2,
          w: size.x,
        });
      }
      start = i;
    }
  }
  return wheels;
}

function isSharedResource(
  resource: { userData?: Record<string, unknown> } | null | undefined,
): boolean {
  const ud = resource?.userData;
  return Boolean(ud?.shared || ud?.cached || ud?.isPersistent);
}

interface UnsharedResourceSnapshot {
  geometries: Set<THREE.BufferGeometry>;
  materials: Set<THREE.Material>;
  textures: Set<THREE.Texture>;
  skeletons: Set<THREE.Skeleton>;
}

function collectUnsharedResources(root: THREE.Object3D): UnsharedResourceSnapshot {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const skeletons = new Set<THREE.Skeleton>();
  const visitTexture = (tex: THREE.Texture) => {
    if (!isSharedResource(tex)) textures.add(tex);
  };
  root.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh && o.skeleton) skeletons.add(o.skeleton);
    const withGeo = o as THREE.Object3D & { geometry?: THREE.BufferGeometry };
    if (withGeo.geometry && !isSharedResource(withGeo.geometry)) geometries.add(withGeo.geometry);
    const withMat = o as THREE.Object3D & { material?: THREE.Material | THREE.Material[] };
    if (!withMat.material) return;
    for (const mat of Array.isArray(withMat.material) ? withMat.material : [withMat.material]) {
      if (!mat) continue;
      if (!isSharedResource(mat)) materials.add(mat);
      for (const val of Object.values(mat)) {
        if (val instanceof THREE.Texture) visitTexture(val);
      }
      if (mat instanceof THREE.ShaderMaterial) {
        for (const uniform of Object.values(mat.uniforms)) {
          if (uniform?.value instanceof THREE.Texture) visitTexture(uniform.value);
        }
      }
    }
  });
  return { geometries, materials, textures, skeletons };
}

function buildVehicleRigInternal(
  root: THREE.Object3D,
  spec: Omit<VehicleRigSpec, "url">,
  ownsRoot: boolean,
): VehicleRig {
  const rootSnapshot = ownsRoot ? collectUnsharedResources(root) : null;
  const partGeometries: THREE.BufferGeometry[] = [];
  const ownedGeometries: THREE.BufferGeometry[] = [];
  const tailMaterial = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  const coat = new Map<THREE.Material, THREE.MeshPhysicalMaterial>();
  const maskCache = new Map<
    THREE.Texture,
    { paint: THREE.DataTexture; glass: THREE.DataTexture }
  >();
  const paintedCache = new Map<
    THREE.Material,
    Map<THREE.DataTexture, THREE.MeshStandardMaterial>
  >();
  const glassMaterialCache = new Map<THREE.DataTexture, THREE.MeshPhysicalMaterial>();
  const group = new THREE.Group();
  group.name = spec.name;

  const disposeAll = (includeGroupUnshared: boolean) => {
    group.removeFromParent();
    const geos = new Set<THREE.BufferGeometry>(ownedGeometries);
    for (const g of partGeometries) geos.add(g);
    if (rootSnapshot) {
      for (const g of rootSnapshot.geometries) geos.add(g);
    }
    const mats = new Set<THREE.Material>();
    for (const m of tailMaterial.values()) mats.add(m);
    for (const m of coat.values()) mats.add(m);
    for (const byMask of paintedCache.values()) {
      for (const m of byMask.values()) mats.add(m);
    }
    for (const m of glassMaterialCache.values()) mats.add(m);
    const texs = new Set<THREE.Texture>();
    for (const masks of maskCache.values()) {
      texs.add(masks.paint);
      texs.add(masks.glass);
    }
    if (includeGroupUnshared) {
      const groupRes = collectUnsharedResources(group);
      for (const m of groupRes.materials) mats.add(m);
      if (ownsRoot) {
        for (const t of groupRes.textures) texs.add(t);
      }
    }
    if (rootSnapshot) {
      for (const s of rootSnapshot.skeletons) s.dispose();
      for (const m of rootSnapshot.materials) mats.add(m);
      for (const t of rootSnapshot.textures) texs.add(t);
      rootSnapshot.skeletons.clear();
      rootSnapshot.geometries.clear();
      rootSnapshot.materials.clear();
      rootSnapshot.textures.clear();
    }
    for (const g of geos) g.dispose();
    for (const t of texs) t.dispose();
    for (const m of mats) m.dispose();
    ownedGeometries.length = 0;
    partGeometries.length = 0;
    tailMaterial.clear();
    coat.clear();
    paintedCache.clear();
    glassMaterialCache.clear();
    maskCache.clear();
  };

  try {
    if (!Number.isFinite(spec.length) || spec.length <= 0) {
      throw new Error(`${spec.name}: length must be a positive finite number, got ${spec.length}`);
    }
    for (const [steered, ref] of spec.straighten ?? []) {
      const targets: THREE.Object3D[] = [];
      let source: THREE.Object3D | undefined;
      root.traverse((o) => {
        if (steered.test(o.name)) targets.push(o);
        if (ref.test(o.name)) source ??= o;
      });
      if (!source || !targets.length) {
        throw new Error(`${spec.name}: nothing to straighten for ${steered}`);
      }
      for (const t of targets) t.quaternion.copy(source.quaternion);
    }

    if (spec.drop) {
      const gone: THREE.Object3D[] = [];
      root.traverse((o) => {
        if (spec.drop!.test(o.name)) gone.push(o);
      });
      for (const o of gone) o.removeFromParent();
    }

    const holder = new THREE.Group();
    holder.add(root);
    holder.rotation.y = spec.yaw ?? 0;
    holder.updateMatrixWorld(true);

    const meshes: THREE.Mesh[] = [];
    root.traverse((o) => {
      if (o instanceof THREE.Mesh && o.visible) meshes.push(o);
    });
    const box = new THREE.Box3();
    for (const m of meshes) box.expandByObject(m);
    if (box.isEmpty()) throw new Error(`${spec.name}: model has no visible mesh geometry`);
    const spanZ = box.max.z - box.min.z;
    if (!(spanZ > 1e-6)) throw new Error(`${spec.name}: model has zero Z length`);

    const scale = spec.length / spanZ;
    const centre = box.getCenter(new THREE.Vector3());
    const toVehicle = new THREE.Matrix4()
      .makeScale(scale, scale, scale)
      .multiply(new THREE.Matrix4().makeTranslation(-centre.x, -box.min.y, -centre.z));

    const parts = meshes.map((m) => {
      const geo = m.geometry.clone();
      partGeometries.push(geo);
      const matrix = toVehicle.clone().multiply(m.matrixWorld);
      geo.applyMatrix4(matrix);
      if (!geo.index) {
        const count = geo.attributes.position!.count;
        const seq = new Uint32Array(count);
        for (let i = 0; i < count; i++) seq[i] = i;
        geo.setIndex(new THREE.BufferAttribute(seq, 1));
      }
      if (matrix.determinant() < 0) {
        const idx = geo.index!;
        for (let i = 0; i < idx.count; i += 3) {
          const a = idx.getX(i + 1);
          idx.setX(i + 1, idx.getX(i + 2));
          idx.setX(i + 2, a);
        }
      }
      const rawMat = Array.isArray(m.material) ? m.material[0]! : m.material;
      const material = rawMat as THREE.MeshStandardMaterial;
      const label = `${material.name} ${pathOf(m)}`;
      return { geo, material, label };
    });

    const tyrePoints: THREE.Vector3[] = [];
    for (const p of parts) {
      if (!spec.tires.test(p.label)) continue;
      const pos = p.geo.attributes.position!;
      for (let i = 0; i < pos.count; i++) {
        tyrePoints.push(new THREE.Vector3().fromBufferAttribute(pos, i));
      }
    }
    const wheelSpecs = findWheelSpecs(tyrePoints);
    if (wheelSpecs.length < 4) {
      throw new Error(`${spec.name}: found ${wheelSpecs.length} wheels from ${spec.tires}`);
    }

    const body = new THREE.Group();
    body.name = `${spec.name} body`;
    group.add(body);

    const wheels: VehicleWheel[] = wheelSpecs.map((w, k) => {
      const hub = new THREE.Group();
      hub.name = `${spec.name} wheel ${k + 1}`;
      hub.position.set(w.x, w.y, w.z);
      const spin = new THREE.Group();
      hub.add(spin);
      group.add(hub);
      return { spec: w, hub, spin };
    });

    const brakeLights: THREE.MeshStandardMaterial[] = [];

    const materialFor = (p: (typeof parts)[number]) => {
      const isTire = spec.tires.test(p.label);
      if (spec.tail?.test(p.label)) {
        let lit = tailMaterial.get(p.material);
        if (!lit) {
          lit = spec.clearcoat && !isTire ? applyClearcoat(p.material) : p.material.clone();
          lit.emissive = new THREE.Color(0xff2010);
          lit.emissiveIntensity = 0;
          tailMaterial.set(p.material, lit);
          brakeLights.push(lit);
        }
        return lit;
      }
      if (spec.clearcoat && !isTire) {
        if (!coat.has(p.material)) coat.set(p.material, applyClearcoat(p.material));
        return coat.get(p.material)!;
      }
      return p.material;
    };

    const c = new THREE.Vector3();
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();

    for (const p of parts) {
      const pos = p.geo.attributes.position!;
      const idx = p.geo.index!;
      const buckets: number[][] = wheels.map(() => []);
      const rest: number[] = [];
      for (let i = 0; i < idx.count; i += 3) {
        const i0 = idx.getX(i);
        const i1 = idx.getX(i + 1);
        const i2 = idx.getX(i + 2);
        c.fromBufferAttribute(pos, i0);
        a.fromBufferAttribute(pos, i1);
        b.fromBufferAttribute(pos, i2);
        c.add(a).add(b).multiplyScalar(1 / 3);
        const k = wheelSpecs.findIndex(
          (w) =>
            Math.abs(c.x - w.x) < w.w / 2 + 0.04 && Math.hypot(c.y - w.y, c.z - w.z) < w.r * 1.03,
        );
        (k >= 0 ? buckets[k]! : rest).push(i0, i1, i2);
      }

      const material = materialFor(p);
      const makePiece = (indices: number[]) => {
        const g = new THREE.BufferGeometry();
        for (const [name, attr] of Object.entries(p.geo.attributes)) g.setAttribute(name, attr);
        g.setIndex(indices);
        ownedGeometries.push(g);
        const mesh = new THREE.Mesh(g, material);
        mesh.castShadow = mesh.receiveShadow = true;
        return mesh;
      };

      if (spec.glass?.on.test(p.label) && p.material.map && p.geo.attributes.uv) {
        if (rest.length) {
          const uv = p.geo.attributes.uv;
          const overlaps = (i: number) => {
            const u0v = uv.getX(rest[i]!);
            const u1v = uv.getX(rest[i + 1]!);
            const u2v = uv.getX(rest[i + 2]!);
            const v0v = uv.getY(rest[i]!);
            const v1v = uv.getY(rest[i + 1]!);
            const v2v = uv.getY(rest[i + 2]!);
            const uMin = Math.min(u0v, u1v, u2v);
            const uMax = Math.max(u0v, u1v, u2v);
            const vMin = Math.min(v0v, v1v, v2v);
            const vMax = Math.max(v0v, v1v, v2v);
            return spec.glass!.boxes.some(
              ([bu0, bv0, bu1, bv1]) => uMin <= bu1 && uMax >= bu0 && vMin <= bv1 && vMax >= bv0,
            );
          };
          const glazed: number[] = [];
          for (let i = 0; i < rest.length; i += 3) {
            if (overlaps(i)) glazed.push(rest[i]!, rest[i + 1]!, rest[i + 2]!);
          }
          if (glazed.length === 0) {
            body.add(makePiece(rest));
          } else {
            let masks = maskCache.get(p.material.map);
            if (!masks) {
              masks = windowMasks(
                p.material.map,
                spec.glass.boxes,
                spec.glass.darkThreshold ?? DEFAULT_WINDOW_DARK,
              );
              maskCache.set(p.material.map, masks);
            }
            let byMask = paintedCache.get(material);
            if (!byMask) {
              byMask = new Map();
              paintedCache.set(material, byMask);
            }
            let painted = byMask.get(masks.paint);
            if (!painted) {
              painted = (material as THREE.MeshStandardMaterial).clone();
              painted.alphaMap = masks.paint;
              painted.alphaTest = 0.5;
              byMask.set(masks.paint, painted);
            }
            let glassMat = glassMaterialCache.get(masks.glass);
            if (!glassMat) {
              glassMat = createGlassMaterial(masks.glass);
              glassMaterialCache.set(masks.glass, glassMat);
            }
            const solid = makePiece(rest);
            solid.material = painted;
            body.add(solid);
            const pane = makePiece(glazed);
            pane.material = glassMat;
            pane.castShadow = false;
            body.add(pane);
          }
        }
      } else if (rest.length) {
        body.add(makePiece(rest));
      }

      buckets.forEach((indices, k) => {
        if (!indices.length) return;
        const mesh = makePiece(indices);
        const w = wheelSpecs[k]!;
        mesh.position.set(-w.x, -w.y, -w.z);
        wheels[k]!.spin.add(mesh);
      });
    }

    let disposed = false;
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      disposeAll(true);
    };

    return {
      name: spec.name,
      group,
      body,
      wheels,
      brakeLights,
      length: spec.length,
      dispose,
    };
  } catch (err) {
    disposeAll(false);
    throw err;
  }
}

export function buildVehicleRig(
  root: THREE.Object3D,
  spec: Omit<VehicleRigSpec, "url">,
): VehicleRig {
  return buildVehicleRigInternal(root, spec, false);
}

export async function loadVehicleRig(spec: VehicleRigSpec): Promise<VehicleRig> {
  const root = await loadModel(spec.url, { name: spec.name });
  return buildVehicleRigInternal(root, spec, true);
}

function hermiteTrack(ts: number[], vs: number[], ms: number[]): MotionAxisTrack {
  const span = (t: number) => {
    let i = 0;
    while (i < ts.length - 2 && t > ts[i + 1]!) i++;
    return i;
  };
  const at = (t: number) => {
    if (t <= ts[0]!) return vs[0]! + ms[0]! * (t - ts[0]!);
    const n = ts.length - 1;
    if (t >= ts[n]!) return vs[n]! + ms[n]! * (t - ts[n]!);
    const i = span(t);
    const h = ts[i + 1]! - ts[i]!;
    const u = (t - ts[i]!) / h;
    return (
      (2 * u ** 3 - 3 * u ** 2 + 1) * vs[i]! +
      (u ** 3 - 2 * u ** 2 + u) * h * ms[i]! +
      (-2 * u ** 3 + 3 * u ** 2) * vs[i + 1]! +
      (u ** 3 - u ** 2) * h * ms[i + 1]!
    );
  };
  const vel = (t: number) => {
    if (t <= ts[0]!) return ms[0]!;
    const n = ts.length - 1;
    if (t >= ts[n]!) return ms[n]!;
    const i = span(t);
    const h = ts[i + 1]! - ts[i]!;
    const u = (t - ts[i]!) / h;
    return (
      ((6 * u ** 2 - 6 * u) * vs[i]! + (6 * u - 6 * u ** 2) * vs[i + 1]!) / h +
      (3 * u ** 2 - 4 * u + 1) * ms[i]! +
      (3 * u ** 2 - 2 * u) * ms[i + 1]!
    );
  };
  return Object.assign(at, { vel });
}

export function driveWaypoints(
  from: number,
  to: number,
  waypoints: readonly DriveWaypoint[],
  opts: { forwardSign?: 1 | -1 } = {},
): VehicleTrip {
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) {
    throw new Error(`driveWaypoints: invalid [from, to] interval [${from}, ${to}]`);
  }
  if (!waypoints.length) {
    throw new Error("driveWaypoints: at least one waypoint is required");
  }
  for (let i = 1; i < waypoints.length; i++) {
    if (!(waypoints[i]!.t > waypoints[i - 1]!.t)) {
      throw new Error(
        `driveWaypoints: waypoint ${i} (t=${waypoints[i]!.t}) must be strictly after waypoint ${i - 1} (t=${waypoints[i - 1]!.t})`,
      );
    }
  }
  const sign = opts.forwardSign ?? -1;
  const n = waypoints.length;
  const z = waypoints.map((w) => (w.z !== undefined && Number.isFinite(w.z) ? w.z : NaN));
  const anchor = z.findIndex((v) => !Number.isNaN(v));
  if (anchor < 0) {
    throw new Error("driveWaypoints: at least one waypoint must specify z");
  }
  const step = (i: number, j: number) =>
    ((waypoints[i]!.v + waypoints[j]!.v) / 2) * (waypoints[j]!.t - waypoints[i]!.t);

  for (let i = anchor - 1; i >= 0; i--) z[i] = z[i + 1]! - sign * step(i, i + 1);
  for (let i = anchor + 1; i < n; i++) {
    if (Number.isNaN(z[i]!)) z[i] = z[i - 1]! + sign * step(i - 1, i);
  }

  const x: number[] = [];
  for (let i = 0; i < n; i++) {
    x.push(waypoints[i]!.x ?? x[i - 1] ?? 0);
  }
  const ts = waypoints.map((w) => w.t);
  const vx = x.map((_, i) =>
    i > 0 && i < n - 1 && waypoints[i]!.v !== 0 ? (x[i + 1]! - x[i - 1]!) / (ts[i + 1]! - ts[i - 1]!) : 0,
  );
  return {
    from,
    to,
    z: hermiteTrack(
      ts,
      z,
      waypoints.map((w) => sign * w.v),
    ),
    x: hermiteTrack(ts, x, vx),
  };
}

interface BakedTrip {
  t0: number;
  dt: number;
  invDt: number;
  len: number;
  y: Float32Array;
  pitch: Float32Array;
  roll: Float32Array;
  yaw: Float32Array;
  dist: Float32Array;
  speed: Float32Array;
  accel: Float32Array;
  wheelY: Float32Array[];
}

function contactHeight(
  roadHeight: (x: number, z: number, t: number) => number,
  x: number,
  z: number,
  r: number,
  halfW: number,
  t: number,
  yaw: number,
): number {
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  let best = -Infinity;
  for (let i = -6; i <= 6; i++) {
    const dz = (i / 6) * r;
    const lift = r - Math.sqrt(Math.max(0, r * r - dz * dz));
    for (const dx of [-halfW, 0, halfW]) {
      const h = roadHeight(x + dz * fx + dx * fz, z + dz * fz - dx * fx, t) - lift;
      if (h > best) best = h;
    }
  }
  return Number.isFinite(best) ? best : 0;
}

function sampleBaked(arr: Float32Array, len: number, f: number): number {
  const i = f <= 0 ? 0 : f >= len - 2 ? len - 2 : Math.floor(f);
  const u = f - i <= 0 ? 0 : f - i >= 1 ? 1 : f - i;
  return arr[i]! * (1 - u) + arr[i + 1]! * u;
}

export function createVehicleMotion(
  rig: VehicleRig,
  trips: readonly VehicleTrip[],
  opts: VehicleMotionOptions = {},
): {
  at: (t: number) => void;
  poseAt: (t: number, out?: VehiclePose) => VehiclePose;
} {
  const roadHeight = opts.roadHeight ?? (() => 0);
  const hz = opts.hz ?? 240;
  if (!Number.isFinite(hz) || hz <= 0) {
    throw new Error(`createVehicleMotion: hz must be positive, got ${hz}`);
  }
  const spring = opts.stiffness ?? DEFAULT_SPRING;
  const damp = opts.damping ?? DEFAULT_DAMP;
  const brakePitch = opts.brakePitch ?? DEFAULT_BRAKE_PITCH;
  const maxBrakeEmissive = opts.maxBrakeEmissive ?? DEFAULT_MAX_BRAKE_EMISSIVE;

  const wheelSpecs = rig.wheels.map((w) => w.spec);
  if (!wheelSpecs.length) {
    throw new Error(`createVehicleMotion: vehicle "${rig.name}" has no wheels`);
  }
  const frontZ = Math.max(...wheelSpecs.map((w) => w.z));
  const rearZ = Math.min(...wheelSpecs.map((w) => w.z));
  const midZ = (frontZ + rearZ) * 0.5;
  const wheelbase = Math.max(1e-3, frontZ - rearZ);
  const track = Math.max(1e-3, 2 * Math.max(...wheelSpecs.map((w) => Math.abs(w.x))));

  const stepSpring = (h: number, vv: number, target: number, dt: number, floor = -Infinity) => {
    const a = Math.max(floor, spring * (target - h) - damp * vv);
    const nv = vv + a * dt;
    return [h + nv * dt, nv] as const;
  };

  const bakes: BakedTrip[] = trips.map((trip) => {
    const { z, x } = trip;
    const slip = trip.slip ?? (() => 0);
    const flat = trip.flat;
    let flatWheel = -1;
    if (flat) {
      let bestZ = -Infinity;
      for (let i = 0; i < wheelSpecs.length; i++) {
        const ws = wheelSpecs[i]!;
        const onSide = flat.side === "left" ? ws.x > 0 : ws.x < 0;
        if (ws.z >= midZ && onSide && ws.z > bestZ) {
          bestZ = ws.z;
          flatWheel = i;
        }
      }
    }

    const dt = 1 / hz;
    const invDt = hz;
    const len = Math.max(2, Math.ceil((trip.to - trip.from) / dt) + 2);
    const y = new Float32Array(len);
    const pitch = new Float32Array(len);
    const roll = new Float32Array(len);
    const yaw = new Float32Array(len);
    const dist = new Float32Array(len);
    const speed = new Float32Array(len);
    const accel = new Float32Array(len);
    const wheelY = rig.wheels.map(() => new Float32Array(len));

    let heading = Math.PI;
    for (let t = trip.from; t < trip.to; t += dt) {
      const mx = x(t + dt) - x(t);
      const mz = z(t + dt) - z(t);
      if (Math.hypot(mx, mz) > 1e-5) {
        heading = Math.atan2(mx, mz);
        break;
      }
    }

    let driven = 0;
    let hy = 0;
    let vy = 0;
    let hp = 0;
    let vp = 0;
    let hr = 0;
    let vr = 0;
    let lastV = x.vel(trip.from) * Math.sin(heading) + z.vel(trip.from) * Math.cos(heading);
    let lastY = 0;
    let lastP = 0;
    const heights = new Float64Array(rig.wheels.length);

    for (let k = 0; k < len; k++) {
      const t = trip.from + k * dt;
      const cz = z(t);
      const cx = x(t);
      const mx = x(t + dt) - cx;
      const mz = z(t + dt) - cz;
      const moved = Math.hypot(mx, mz);
      const sl = slip(t);
      dist[k] = driven;
      driven += moved * Math.abs(Math.cos(sl));
      if (moved > 1e-5) {
        const want = Math.atan2(mx, mz);
        const turn = Math.atan2(Math.sin(want - heading), Math.cos(want - heading));
        const most = moved / MIN_TURN_RADIUS;
        heading += Math.max(-most, Math.min(most, turn));
      }
      const facing = heading + sl;
      yaw[k] = facing;
      const sinF = Math.sin(facing);
      const cosF = Math.cos(facing);

      let sumAll = 0;
      let sumF = 0;
      let countF = 0;
      let sumB = 0;
      let countB = 0;
      let sumL = 0;
      let countL = 0;
      let sumR = 0;
      let countR = 0;

      for (let i = 0; i < rig.wheels.length; i++) {
        const ws = wheelSpecs[i]!;
        const burst =
          i === flatWheel ? FLAT_DROP * Math.min(1, Math.max(0, (t - flat!.at) / 0.08)) : 0;
        const h =
          contactHeight(
            roadHeight,
            cx + ws.x * cosF + ws.z * sinF,
            cz - ws.x * sinF + ws.z * cosF,
            ws.r,
            ws.w * 0.5,
            t,
            facing,
          ) - burst;
        heights[i] = h;
        wheelY[i]![k] = h;
        sumAll += h;
        if (ws.z >= midZ) {
          sumF += h;
          countF++;
        } else {
          sumB += h;
          countB++;
        }
        if (ws.x >= 0) {
          sumL += h;
          countL++;
        } else {
          sumR += h;
          countR++;
        }
      }

      const hf = countF > 0 ? sumF / countF : sumAll / rig.wheels.length;
      const hb = countB > 0 ? sumB / countB : sumAll / rig.wheels.length;
      const hl = countL > 0 ? sumL / countL : sumAll / rig.wheels.length;
      const hrt = countR > 0 ? sumR / countR : sumAll / rig.wheels.length;

      const vel = x.vel(t) * Math.sin(heading) + z.vel(t) * Math.cos(heading);
      const dv = k === 0 ? 0 : (vel - lastV) * invDt;
      lastV = vel;
      speed[k] = vel;

      const targetY = sumAll / rig.wheels.length;
      const targetP =
        -Math.atan2(hf - hb, wheelbase) -
        Math.max(-MAX_DIP_ACCEL, Math.min(MAX_DIP_ACCEL, dv)) * brakePitch;
      const targetR =
        Math.atan2(hl - hrt, track) +
        SLIDE_LEAN * Math.sin(sl) * Math.min(1, Math.abs(vel) / 5);

      if (k === 0) {
        hy = targetY;
        hp = targetP;
        hr = targetR;
        lastY = targetY;
        lastP = targetP;
      } else {
        const airborne = hy - targetY > GRAVITY / spring;
        [hy, vy] = stepSpring(hy, vy, targetY, dt, -GRAVITY);
        if (airborne) {
          hp += vp * dt;
          hr += vr * dt;
        } else {
          [hp, vp] = stepSpring(hp, vp, targetP, dt);
          [hr, vr] = stepSpring(hr, vr, targetR, dt);
        }
        const pitchTravel = (2 * SUSPENSION_TRAVEL) / wheelbase;
        if (hy < targetY - SUSPENSION_TRAVEL) {
          hy = targetY - SUSPENSION_TRAVEL;
          vy = Math.max(vy, (targetY - lastY) * invDt);
        }
        if (Math.abs(hp - targetP) > pitchTravel) {
          hp = targetP + Math.sign(hp - targetP) * pitchTravel;
          vp = (targetP - lastP) * invDt;
        }
        lastY = targetY;
        lastP = targetP;
      }

      y[k] = hy;
      pitch[k] = hp;
      roll[k] = hr;

      for (let i = 0; i < rig.wheels.length; i++) {
        const ws = wheelSpecs[i]!;
        const hang = hy - ws.z * Math.sin(hp) + ws.x * Math.sin(hr) - WHEEL_DROOP;
        if (wheelY[i]![k]! < hang) wheelY[i]![k] = hang;
      }
    }

    const lookAheadSteps = Math.max(1, Math.round(0.05 * hz));
    for (let k = 0; k < len; k++) {
      const kNext = Math.min(len - 1, k + lookAheadSteps);
      const span = (kNext - k) * dt;
      accel[k] = span > 1e-6 ? (speed[kNext]! - speed[k]!) / span : 0;
      if (k > 0 && span <= 1e-6) {
        accel[k] = (speed[k]! - speed[k - 1]!) * invDt;
      }
    }

    return { t0: trip.from, dt, invDt, len, y, pitch, roll, yaw, dist, speed, accel, wheelY };
  });

  const findTrip = (t: number): number => {
    for (let i = 0; i < trips.length; i++) {
      const tr = trips[i]!;
      if (t >= tr.from && t <= tr.to) return i;
    }
    return -1;
  };

  const at = (t: number): void => {
    const idx = findTrip(t);
    rig.group.visible = idx >= 0;
    if (idx < 0) return;
    const trip = trips[idx]!;
    const b = bakes[idx]!;
    const f = (t - b.t0) * b.invDt;
    const cx = trip.x(t);
    const cz = trip.z(t);
    const heave = sampleBaked(b.y, b.len, f);
    const p = sampleBaked(b.pitch, b.len, f);
    const r = sampleBaked(b.roll, b.len, f);
    const yw = sampleBaked(b.yaw, b.len, f);
    const travelled = sampleBaked(b.dist, b.len, f);
    const spd = sampleBaked(b.speed, b.len, f);
    const acc = sampleBaked(b.accel, b.len, f);

    rig.group.position.set(cx, 0, cz);
    rig.group.rotation.y = yw;
    rig.body.position.y = heave;
    rig.body.rotation.set(p, 0, r);

    for (let i = 0; i < rig.wheels.length; i++) {
      const w = rig.wheels[i]!;
      w.hub.position.y = w.spec.y + sampleBaked(b.wheelY[i]!, b.len, f);
      w.spin.rotation.x = travelled / w.spec.r;
    }

    const emissive = acc < -1.5 || Math.abs(spd) < 0.3 ? maxBrakeEmissive : 0.15;
    for (let i = 0; i < rig.brakeLights.length; i++) {
      rig.brakeLights[i]!.emissiveIntensity = emissive;
    }
  };

  const poseAt = (t: number, out?: VehiclePose): VehiclePose => {
    const target: VehiclePose = out ?? {
      visible: false,
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      speed: 0,
      heave: 0,
      pitch: 0,
      roll: 0,
    };
    const idx = findTrip(t);
    if (idx < 0) {
      target.visible = false;
      target.x = 0;
      target.y = 0;
      target.z = 0;
      target.yaw = 0;
      target.speed = 0;
      target.heave = 0;
      target.pitch = 0;
      target.roll = 0;
      return target;
    }
    const trip = trips[idx]!;
    const b = bakes[idx]!;
    const f = (t - b.t0) * b.invDt;
    const heave = sampleBaked(b.y, b.len, f);
    target.visible = true;
    target.x = trip.x(t);
    target.y = heave;
    target.z = trip.z(t);
    target.yaw = sampleBaked(b.yaw, b.len, f);
    target.speed = sampleBaked(b.speed, b.len, f);
    target.heave = heave;
    target.pitch = sampleBaked(b.pitch, b.len, f);
    target.roll = sampleBaked(b.roll, b.len, f);
    return target;
  };

  return { at, poseAt };
}

function createRadialShadowTexture(): THREE.DataTexture {
  const size = 48;
  const data = new Uint8Array(size * size * 4);
  const mid = (size - 1) * 0.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dist = Math.hypot(x - mid, y - mid) / mid;
      const u = Math.max(0, Math.min(1, dist));
      const alpha = u >= 1 ? 0 : (1 - u) * (1 - u) * 0.85;
      const i = (y * size + x) * 4;
      data[i] = 21;
      data[i + 1] = 21;
      data[i + 2] = 26;
      data[i + 3] = Math.round(alpha * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export function createTireContactShadows(
  wheels: readonly { spec: WheelSpec; hub: THREE.Object3D }[],
  opts: TireContactShadowsOptions = {},
): {
  group: THREE.Group;
  update: () => void;
  dispose: () => void;
} {
  const groundY = opts.groundY ?? (() => 0);
  const maxHeight = Math.max(1e-3, opts.maxHeight ?? 1.0);
  const maxOpacity = opts.maxOpacity ?? 0.75;

  const map = createRadialShadowTexture();
  const geometry = new THREE.PlaneGeometry(1, 1);
  geometry.rotateX(-Math.PI / 2);

  const group = new THREE.Group();
  group.name = "Tire contact shadows";

  const decals = wheels.map((w) => {
    const mat = new THREE.MeshBasicMaterial({
      map,
      transparent: true,
      opacity: maxOpacity,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.name = `${w.hub.name || "Wheel"} shadow`;
    group.add(mesh);
    return {
      wheel: w,
      mesh,
      material: mat,
      baseW: Math.max(0.28, w.spec.w * 2.2),
      baseL: Math.max(0.45, w.spec.r * 3.0),
    };
  });

  const worldPos = new THREE.Vector3();

  const update = () => {
    for (let i = 0; i < decals.length; i++) {
      const d = decals[i]!;
      d.wheel.hub.updateWorldMatrix(true, false);
      worldPos.setFromMatrixPosition(d.wheel.hub.matrixWorld);
      const gy = groundY(worldPos.x, worldPos.z);
      const tireBottom = worldPos.y - d.wheel.spec.r;
      const height = Math.max(0, tireBottom - gy);
      const u = Math.min(1, height / maxHeight);
      const smooth = u * u * (3 - 2 * u);
      const spread = 1 + u * 0.55;
      d.mesh.position.set(worldPos.x, gy + 0.008, worldPos.z);
      d.mesh.scale.set(d.baseW * spread, 1, d.baseL * spread);
      d.material.opacity = maxOpacity * (1 - smooth);
    }
  };

  const dispose = () => {
    geometry.dispose();
    map.dispose();
    for (let i = 0; i < decals.length; i++) {
      decals[i]!.material.dispose();
    }
  };

  return { group, update, dispose };
}

export interface VehicleTripLimits {
  maxAccel: number;
  maxDecel: number;
  length?: number;
  width?: number;
}

export interface ValidatedVehicleEntry {
  name: string;
  trips: readonly VehicleTrip[];
  limits?: Partial<VehicleTripLimits>;
  length?: number;
  width?: number;
}

export interface ValidateVehicleTripsOptions {
  dt?: number;
  defaultMaxAccel?: number;
  defaultMaxDecel?: number;
  defaultLength?: number;
  defaultWidth?: number;
  minGap?: number;
  inFrame?: (t: number, x: number, z: number) => boolean;
}

export interface VehicleTripFinding {
  kind: "accel" | "decel" | "overlap";
  vehicle: string;
  other?: string;
  from: number;
  to: number;
  peak: number;
  limit: number;
  message: string;
}

export interface VehicleTripValidationReport {
  ok: boolean;
  findings: VehicleTripFinding[];
  summary: { name: string; from: number; to: number; topSpeedMps: number; topSpeedKmh: number }[];
}

export function validateVehicleTrips(
  entriesOrMap: readonly ValidatedVehicleEntry[] | Record<string, readonly VehicleTrip[]>,
  opts: ValidateVehicleTripsOptions = {},
): VehicleTripValidationReport {
  const dt = opts.dt !== undefined && Number.isFinite(opts.dt) && opts.dt > 0 ? opts.dt : 1 / 60;
  const defaultMaxAccel =
    opts.defaultMaxAccel !== undefined && Number.isFinite(opts.defaultMaxAccel)
      ? Math.max(0.1, opts.defaultMaxAccel)
      : 6;
  const defaultMaxDecel =
    opts.defaultMaxDecel !== undefined && Number.isFinite(opts.defaultMaxDecel)
      ? Math.max(0.1, opts.defaultMaxDecel)
      : 9;
  const defaultLength =
    opts.defaultLength !== undefined && Number.isFinite(opts.defaultLength)
      ? Math.max(0.5, opts.defaultLength)
      : 4.6;
  const defaultWidth =
    opts.defaultWidth !== undefined && Number.isFinite(opts.defaultWidth)
      ? Math.max(0.5, opts.defaultWidth)
      : 2.0;
  const minGap =
    opts.minGap !== undefined && Number.isFinite(opts.minGap) ? Math.max(0, opts.minGap) : 0.5;
  const inFrame = opts.inFrame ?? (() => true);

  const entries: ValidatedVehicleEntry[] = Array.isArray(entriesOrMap)
    ? [...entriesOrMap]
    : Object.entries(entriesOrMap).map(([name, trips]) => ({ name, trips }));

  const paths = entries.flatMap((entry) =>
    entry.trips.map((trip, i) => ({
      name: entry.trips.length > 1 ? `${entry.name} ${i}` : entry.name,
      trip,
      maxAccel: entry.limits?.maxAccel ?? defaultMaxAccel,
      maxDecel: entry.limits?.maxDecel ?? defaultMaxDecel,
      length: entry.length ?? entry.limits?.length ?? defaultLength,
      width: entry.width ?? entry.limits?.width ?? defaultWidth,
    })),
  );

  const speedAt = (trip: VehicleTrip, t: number) => Math.hypot(trip.z.vel(t), trip.x.vel(t));
  const mergeWindow = Math.max(0.1, dt * 3);

  interface RunRecord {
    kind: VehicleTripFinding["kind"];
    vehicle: string;
    other?: string;
    from: number;
    to: number;
    peak: number;
    limit: number;
  }

  const findings: VehicleTripFinding[] = [];
  const runs = new Map<string, RunRecord>();

  const formatFinding = (r: RunRecord): VehicleTripFinding => {
    const span = `${r.from.toFixed(2)}-${r.to.toFixed(2)} s`;
    const message =
      r.kind === "accel"
        ? `${r.vehicle}: accelerates at ${r.peak.toFixed(1)} m/s^2 (limit ${r.limit}) ${span}`
        : r.kind === "decel"
          ? `${r.vehicle}: brakes at ${r.peak.toFixed(1)} m/s^2 (limit ${r.limit}) ${span}`
          : `${r.vehicle} / ${r.other}: overlap gap ${r.peak.toFixed(2)} m (min ${r.limit.toFixed(2)} m) ${span}`;
    return {
      kind: r.kind,
      vehicle: r.vehicle,
      ...(r.other !== undefined ? { other: r.other } : {}),
      from: r.from,
      to: r.to,
      peak: r.peak,
      limit: r.limit,
      message,
    };
  };

  const recordHit = (
    key: string,
    kind: VehicleTripFinding["kind"],
    vehicle: string,
    other: string | undefined,
    t: number,
    value: number,
    limit: number,
  ) => {
    const prev = runs.get(key);
    if (prev && t - prev.to <= mergeWindow) {
      prev.to = t;
      prev.peak = kind === "overlap" ? Math.min(prev.peak, value) : Math.max(prev.peak, value);
    } else {
      if (prev) findings.push(formatFinding(prev));
      runs.set(key, { kind, vehicle, other, from: t, to: t, peak: value, limit });
    }
  };

  const summary: VehicleTripValidationReport["summary"] = [];
  for (const p of paths) {
    let top = 0;
    for (let t = p.trip.from; t < p.trip.to - dt * 0.5; t += dt) {
      if (!inFrame(t, p.trip.x(t), p.trip.z(t))) continue;
      const v0 = speedAt(p.trip, t);
      const v1 = speedAt(p.trip, t + dt);
      if (v0 > top) top = v0;
      const a = (v1 - v0) / dt;
      if (a > p.maxAccel) {
        recordHit(`${p.name}:accel`, "accel", p.name, undefined, t, a, p.maxAccel);
      } else if (-a > p.maxDecel) {
        recordHit(`${p.name}:decel`, "decel", p.name, undefined, t, -a, p.maxDecel);
      }
    }
    summary.push({
      name: p.name,
      from: p.trip.from,
      to: p.trip.to,
      topSpeedMps: top,
      topSpeedKmh: top * 3.6,
    });
  }

  for (let i = 0; i < paths.length; i++) {
    const a = paths[i]!;
    for (let j = i + 1; j < paths.length; j++) {
      const b = paths[j]!;
      const from = Math.max(a.trip.from, b.trip.from);
      const to = Math.min(a.trip.to, b.trip.to);
      if (to <= from) continue;
      const latLimit = (a.width + b.width) * 0.5;
      const longLimit = (a.length + b.length) * 0.5 + minGap;
      for (let t = from; t <= to; t += dt) {
        const ax = a.trip.x(t);
        const az = a.trip.z(t);
        const bx = b.trip.x(t);
        const bz = b.trip.z(t);
        if (!inFrame(t, ax, az) && !inFrame(t, bx, bz)) continue;
        const dx = Math.abs(ax - bx);
        const dz = Math.abs(az - bz);
        if (dx < latLimit && dz < longLimit) {
          recordHit(`${a.name}|${b.name}:overlap`, "overlap", a.name, b.name, t, dz, longLimit);
        }
      }
    }
  }

  for (const r of runs.values()) findings.push(formatFinding(r));
  return { ok: findings.length === 0, findings, summary };
}
