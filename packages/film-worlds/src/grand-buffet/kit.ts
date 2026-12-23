import { createCanvasTexture } from "film-stage/canvas";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import { asset } from "./assets";
import type { V3 } from "./layout";
import { gpuUrl } from "./gpu";
import { loadRealModel } from "./lookdev";
import { say } from "./words";

const cache = new Map<string, Promise<THREE.Object3D>>();
const withNormals = (model: THREE.Object3D) => {
  model.traverse((o) => {
    if (o instanceof THREE.Mesh && !o.geometry.getAttribute("normal")) o.geometry.computeVertexNormals();
  });
  return model;
};
const source = (url: string) => {
  if (!cache.has(url)) cache.set(url, loadRealModel(asset(url), url.split("/").at(-1)!).then(withNormals));
  return cache.get(url)!;
};

export interface PropOptions {
  long?: number;
  tall?: number;
  stretch?: V3;
  turn?: V3;
  keep?: (name: string) => boolean;
  drop?: (name: string) => boolean;
  tint?: string;
  rough?: number;
  metal?: number;
  skin?: THREE.Material;
  repaint?: (colour: THREE.Color) => void;
  crop?: Keep;
  cropColour?: KeepColour;
  parts?: boolean;
}

type Keep = (at: THREE.Vector3) => boolean;
type KeepColour = (at: THREE.Vector3, colour: THREE.Color) => boolean;
export function sampler(map: THREE.Texture | null) {
  const colour = new THREE.Color(1, 1, 1);
  if (!map?.image) return () => colour;
  const image = map.image as HTMLImageElement;
  const c = document.createElement("canvas");
  [c.width, c.height] = [256, 256];
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0, 256, 256);
  const { data } = ctx.getImageData(0, 0, 256, 256);
  const texel = (k: number) => Math.floor((((k % 1) + 1) % 1) * 255.99);
  return (u: number, v: number) => {
    const i = (texel(map.flipY ? 1 - v : v) * 256 + texel(u)) * 4;
    return colour.setRGB(data[i]! / 255, data[i + 1]! / 255, data[i + 2]! / 255);
  };
}

export const crop = (group: THREE.Object3D, keep: Keep, material = /./) => cropWith(group, () => keep, material);
const cropColour = (group: THREE.Object3D, keep: KeepColour) =>
  cropWith(group, (map) => {
    const colourAt = sampler(map);
    return (at, u, v) => keep(at, colourAt(u, v));
  });

type Judge = (at: THREE.Vector3, u: number, v: number) => boolean;
function cropWith(group: THREE.Object3D, judge: (map: THREE.Texture | null) => Judge, material = /./) {
  group.updateMatrixWorld(true);
  const home = group.matrixWorld.clone().invert();
  const [mid, v, local] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Matrix4()];
  group.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !material.test((o.material as THREE.Material).name)) return;
    local.multiplyMatrices(home, o.matrixWorld);
    const g = o.geometry.clone() as THREE.BufferGeometry;
    const p = g.getAttribute("position");
    const uv = g.getAttribute("uv");
    const keep = judge((o.material as THREE.MeshStandardMaterial).map);
    const index = g.index ? Array.from(g.index.array) : Array.from({ length: p.count }, (_, i) => i);
    const kept: number[] = [];
    for (let i = 0; i + 2 < index.length; i += 3) {
      const tri = [index[i]!, index[i + 1]!, index[i + 2]!] as const;
      mid.set(0, 0, 0);
      for (const k of tri) mid.addScaledVector(v.fromBufferAttribute(p, k).applyMatrix4(local), 1 / 3);
      const [tu, tv] = uv ? [(uv.getX(tri[0]) + uv.getX(tri[1]) + uv.getX(tri[2])) / 3, (uv.getY(tri[0]) + uv.getY(tri[1]) + uv.getY(tri[2])) / 3] : [0, 0];
      if (keep(mid, tu, tv)) kept.push(...tri);
    }
    const used = [...new Set(kept)];
    const to = new Map(used.map((old, i) => [old, i]));
    const small = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(g.attributes)) {
      const out = new Float32Array(used.length * a.itemSize);
      used.forEach((old, i) => {
        for (let c = 0; c < a.itemSize; c++) out[i * a.itemSize + c] = a.getComponent(old, c);
      });
      small.setAttribute(name, new THREE.BufferAttribute(out, a.itemSize));
    }
    small.setIndex(kept.map((old) => to.get(old)!));
    o.geometry = small;
  });
  return group;
}

function repaintMap(from: THREE.Texture, paint: (colour: THREE.Color) => void) {
  const image = from.image as HTMLImageElement;
  const c = document.createElement("canvas");
  [c.width, c.height] = [image.width, image.height];
  const ctx = c.getContext("2d")!;
  ctx.drawImage(image, 0, 0);
  const picture = ctx.getImageData(0, 0, c.width, c.height);
  const px = picture.data;
  const colour = new THREE.Color();
  for (let i = 0; i < px.length; i += 4) {
    colour.r = px[i]! / 255;
    colour.g = px[i + 1]! / 255;
    colour.b = px[i + 2]! / 255;
    paint(colour);
    [px[i], px[i + 1], px[i + 2]] = [colour.r * 255, colour.g * 255, colour.b * 255];
  }
  ctx.putImageData(picture, 0, 0);
  const to = from.clone();
  to.source = new THREE.TextureSource(c);
  to.needsUpdate = true;
  return to;
}

function sheetTexture(group: THREE.Object3D) {
  group.updateMatrixWorld(true);
  const home = group.matrixWorld.clone().invert();
  const local = new THREE.Matrix4();
  const at = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] as const;
  const [ab, ac] = [new THREE.Vector3(), new THREE.Vector3()];
  group.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    local.multiplyMatrices(home, o.matrixWorld);
    const g = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()) as THREE.BufferGeometry;
    const p = g.getAttribute("position");
    const uv = new Float32Array(p.count * 2);
    for (let i = 0; i + 2 < p.count; i += 3) {
      at.forEach((v, k) => v.fromBufferAttribute(p, i + k).applyMatrix4(local));
      const face = ab.subVectors(at[1], at[0]).cross(ac.subVectors(at[2], at[0])).toArray().map(Math.abs);
      const through = face.indexOf(Math.max(...face));
      const [a, b] = through === 0 ? [2, 1] : through === 1 ? [0, 2] : [0, 1];
      at.forEach((v, k) => uv.set([v.getComponent(a!), v.getComponent(b!)], (i + k) * 2));
    }
    g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    o.geometry = g;
  });
}

export async function prop(url: string, opts: PropOptions = {}): Promise<THREE.Group> {
  const inner = (await source(opts.cropColour || opts.repaint ? url : gpuUrl(url))).clone(true);
  if (opts.keep || opts.drop) {
    const gone: THREE.Object3D[] = [];
    const parts = inner.getObjectsByProperty("isMesh", true);
    for (const mesh of parts) {
      const names: string[] = [];
      for (let o: THREE.Object3D | null = mesh; o && o !== inner.parent; o = o.parent) names.push(o.name);
      if ((opts.keep && !names.some(opts.keep)) || (opts.drop && names.some(opts.drop))) gone.push(mesh);
    }
    for (const o of gone) o.removeFromParent();
  }
  if (opts.skin)
    inner.traverse((o) => {
      if (o instanceof THREE.Mesh) o.material = opts.skin!;
    });
  if (opts.tint || opts.repaint || opts.rough !== undefined || opts.metal !== undefined) {
    const copies = new Map<THREE.Material, THREE.Material>();
    inner.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const tint = (m: THREE.Material) => {
        if (!copies.has(m)) {
          const c = m.clone() as THREE.MeshStandardMaterial;
          if (opts.repaint && c.map) c.map = repaintMap(c.map, opts.repaint);
          if (opts.tint) c.color.multiply(new THREE.Color(opts.tint));
          if (opts.rough !== undefined) Object.assign(c, { roughness: opts.rough, roughnessMap: null });
          if (opts.metal !== undefined) Object.assign(c, { metalness: opts.metal, metalnessMap: null });
          copies.set(m, c);
        }
        return copies.get(m)!;
      };
      o.material = Array.isArray(o.material) ? o.material.map(tint) : tint(o.material);
    });
  }
  if (opts.stretch) inner.scale.multiply(new THREE.Vector3(...opts.stretch));
  const turned = new THREE.Group();
  turned.add(inner);
  if (opts.turn) turned.rotation.set(...opts.turn);
  turned.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(turned, true);
  const size = box.getSize(new THREE.Vector3());
  const k = opts.tall ? opts.tall / size.y : opts.long ? opts.long / Math.max(size.x, size.z) : 1;
  const mid = box.getCenter(new THREE.Vector3());
  const scaled = new THREE.Group();
  scaled.scale.setScalar(k);
  scaled.position.set(-mid.x * k, -box.min.y * k, -mid.z * k);
  scaled.add(turned);
  const out = new THREE.Group();
  out.name = url.split("/").at(-1)!.replace(/\.\w+$/, "");
  out.userData.size = size.multiplyScalar(k).toArray();
  out.add(scaled);
  if (opts.crop || opts.cropColour) {
    if (opts.crop) crop(out, opts.crop);
    if (opts.cropColour) cropColour(out, opts.cropColour);
    const left = new THREE.Box3().setFromObject(out, true);
    const centre = left.getCenter(new THREE.Vector3());
    scaled.position.sub(new THREE.Vector3(centre.x, left.min.y, centre.z));
    out.userData.size = left.getSize(new THREE.Vector3()).toArray();
  }
  if (opts.skin?.userData.sheet) sheetTexture(out);
  let meshes = 0;
  out.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.castShadow = o.receiveShadow = true;
    meshes += 1;
  });
  return meshes > 3 && !opts.parts ? fuse(out) : out;
}

export const sizeOf = (o: THREE.Object3D) => o.userData.size as V3;

export function place(model: THREE.Object3D, parent: THREE.Object3D, at: V3, yaw = 0, scale = 1) {
  const copy = model.clone(true);
  copy.position.set(...at);
  copy.rotation.y = yaw;
  copy.scale.multiplyScalar(scale);
  parent.add(copy);
  return copy;
}

export const pose = (at: V3, turn: V3 = [0, 0, 0], scale: number | V3 = 1) =>
  new THREE.Matrix4().compose(
    new THREE.Vector3(...at),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...turn, "YXZ")),
    typeof scale === "number" ? new THREE.Vector3(scale, scale, scale) : new THREE.Vector3(...scale),
  );

export function flock(model: THREE.Object3D, spots: THREE.Matrix4[], name = model.name) {
  const group = new THREE.Group();
  group.name = name;
  model.updateMatrixWorld(true);
  const home = model.matrixWorld.clone().invert();
  const m = new THREE.Matrix4();
  const meshes: THREE.InstancedMesh[] = [];
  model.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const local = new THREE.Matrix4().multiplyMatrices(home, o.matrixWorld);
    const many = new THREE.InstancedMesh(o.geometry, o.material, spots.length);
    spots.forEach((s, i) => many.setMatrixAt(i, m.multiplyMatrices(s, local)));
    many.castShadow = o.castShadow;
    many.receiveShadow = true;
    many.computeBoundingSphere();
    meshes.push(many);
    group.add(many);
  });
  const show = (n: number) => {
    for (const mesh of meshes) mesh.count = Math.max(0, Math.min(spots.length, Math.round(n)));
  };
  return Object.assign(group, { show, total: spots.length });
}
export type Flock = ReturnType<typeof flock>;

export function fuse<T extends THREE.Object3D>(group: T, name = group.name): T {
  group.updateMatrixWorld(true);
  const home = group.matrixWorld.clone().invert();
  const buckets = new Map<THREE.Material, { parts: THREE.BufferGeometry[]; cast: boolean }>();
  const done: THREE.Object3D[] = [];
  const skip = (o: THREE.Object3D) => {
    for (let p: THREE.Object3D | null = o; p && p !== group; p = p.parent) if (p.userData.loose) return true;
    return false;
  };
  group.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || o instanceof THREE.InstancedMesh || o instanceof THREE.SkinnedMesh) return;
    if (Array.isArray(o.material) || skip(o)) return;
    const local = new THREE.Matrix4().multiplyMatrices(home, o.matrixWorld);
    const src = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()) as THREE.BufferGeometry;
    const flat = new THREE.BufferGeometry();
    const keys = o.material.vertexColors ? ["position", "normal", "uv", "color"] : ["position", "normal", "uv"];
    for (const key of keys) {
      const a = src.getAttribute(key);
      const size = key === "uv" ? 2 : 3;
      const out = new Float32Array(src.getAttribute("position").count * size);
      if (a) for (let i = 0; i < a.count; i++) for (let c = 0; c < size; c++) out[i * size + c] = a.getComponent(i, c);
      flat.setAttribute(key, new THREE.BufferAttribute(out, size));
    }
    flat.applyMatrix4(local);
    if (local.determinant() < 0) {
      for (const key of keys) {
        const a = flat.getAttribute(key) as THREE.BufferAttribute;
        for (let i = 0; i + 2 < a.count; i += 3)
          for (let c = 0; c < a.itemSize; c++) {
            const held = a.getComponent(i + 1, c);
            a.setComponent(i + 1, c, a.getComponent(i + 2, c));
            a.setComponent(i + 2, c, held);
          }
      }
    }
    const bucket = buckets.get(o.material) ?? { parts: [], cast: false };
    bucket.parts.push(flat);
    bucket.cast ||= o.castShadow;
    buckets.set(o.material, bucket);
    done.push(o);
  });
  for (const o of done) o.removeFromParent();
  for (const [material, { parts, cast }] of buckets) {
    const mesh = new THREE.Mesh(mergeGeometries(parts), material);
    mesh.name = `${name} ${material.name}`.trim();
    mesh.castShadow = cast && !(material as THREE.MeshStandardMaterial).transparent;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

export function solid<T extends THREE.Object3D>(group: T): T {
  const instanced: THREE.InstancedMesh[] = [];
  group.traverse((o) => o instanceof THREE.InstancedMesh && instanced.push(o));
  const [at, tint] = [new THREE.Matrix4(), new THREE.Color()];
  for (const many of instanced) {
    const parts = Array.from({ length: many.count }, (_, i) => {
      many.getMatrixAt(i, at);
      const g = many.geometry.clone().applyMatrix4(at);
      const colour = g.getAttribute("color");
      if (colour && many.instanceColor) {
        many.getColorAt(i, tint);
        for (let k = 0; k < colour.count; k++) colour.setXYZ(k, colour.getX(k) * tint.r, colour.getY(k) * tint.g, colour.getZ(k) * tint.b);
      }
      return g;
    });
    const one = new THREE.Mesh(mergeGeometries(parts), many.material);
    one.name = many.name;
    one.castShadow = one.receiveShadow = true;
    one.applyMatrix4(many.matrix);
    many.parent!.add(one);
    many.removeFromParent();
  }
  return group;
}

export const loose = <T extends THREE.Object3D>(o: T) => {
  o.userData.loose = true;
  return o;
};

export function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, at: V3 = [0, 0, 0], parent?: THREE.Object3D) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(...at);
  m.castShadow = m.receiveShadow = true;
  parent?.add(m);
  return m;
}

const jitter = (...seed: number[]) => Math.abs(Math.sin(seed.reduce((sum, n, i) => sum + n * (12.9898 + i * 7.233), 1)) * 43758.5453) % 1;

function metreTexture(g: THREE.BufferGeometry, size: V3, material: THREE.Material, centre: V3) {
  const p = g.getAttribute("position");
  const n = g.getAttribute("normal");
  const uv = new Float32Array(p.count * 2);
  const wood = Boolean(material.userData.grain);
  const long = size[1] > 0.5 ? 1 : size.indexOf(Math.max(...size));
  const [du, dv] = wood ? [jitter(...centre, size[0]) * 3, jitter(...centre, size[2], 5) * 3] : [0, 0];
  for (let i = 0; i < p.count; i++) {
    const face = [Math.abs(n.getX(i)), Math.abs(n.getY(i)), Math.abs(n.getZ(i))];
    const through = face.indexOf(Math.max(...face));
    let [a, b] = through === 0 ? [2, 1] : through === 1 ? [0, 2] : [0, 1];
    if (wood && a === long) [a, b] = [b!, a!];
    uv[i * 2] = p.getComponent(i, a!) + (wood ? du! : centre[a!]!);
    uv[i * 2 + 1] = p.getComponent(i, b!) + (wood ? dv! : centre[b!]!);
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return g;
}

export function slab(w: number, h: number, d: number, material: THREE.Material, at: V3, parent?: THREE.Object3D, radius = 0.008) {
  const g = new RoundedBoxGeometry(w, h, d, 2, Math.min(radius, h / 2.01, w / 2.01, d / 2.01));
  const centre: V3 = [at[0], at[1] + h / 2, at[2]];
  return mesh(metreTexture(g, [w, h, d], material, centre), material, centre, parent);
}

export function box(w: number, h: number, d: number, material: THREE.Material, corner: readonly [number, number, number], parent?: THREE.Object3D) {
  const centre: V3 = [corner[0] + w / 2, corner[1] + h / 2, corner[2] + d / 2];
  return mesh(metreTexture(new THREE.BoxGeometry(w, h, d), [w, h, d], material, centre), material, centre, parent);
}

export function panels(w: number, h: number, d: number, material: THREE.Material, at: V3, parent?: THREE.Object3D, sheet = 1.2) {
  const n = Math.max(1, Math.round(Math.max(w, d) / sheet));
  for (let i = 0; i < n; i++) {
    const k = (i + 0.5) / n - 0.5;
    if (w >= d) slab(w / n, h, d, material, [at[0] + k * w, at[1], at[2]], parent, 0.004);
    else slab(w, h, d / n, material, [at[0], at[1], at[2] + k * d], parent, 0.004);
  }
}

export function rod(a: V3, b: V3, radius: number, material: THREE.Material, parent?: THREE.Object3D, sides = 12) {
  const from = new THREE.Vector3(...a);
  const to = new THREE.Vector3(...b);
  const length = from.distanceTo(to);
  const g = new THREE.CylinderGeometry(radius, radius, length, sides);
  const uv = g.getAttribute("uv");
  const [du, dv] = [jitter(...a) * 3, jitter(...b, 5) * 3];
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.PI * 2 * radius + du, uv.getY(i) * length + dv);
  const m = mesh(g, material);
  m.position.copy(from).lerp(to, 0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.sub(from).normalize());
  parent?.add(m);
  return m;
}

export const lathe = (profile: [number, number][], material: THREE.Material, sides = 40) =>
  mesh(new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), sides), material);

export function pane(w: number, h: number, material: THREE.Material, at: V3, turn: V3 = [0, 0, 0], parent?: THREE.Object3D, opts: { back?: THREE.Material; edge?: THREE.Material; thick?: number } = {}) {
  const g = new THREE.Group();
  g.position.set(...at);
  g.rotation.set(...turn, "YXZ");
  const t = opts.thick ?? 0.008;
  mesh(new THREE.PlaneGeometry(w, h), material, [0, 0, t / 2], g);
  mesh(new THREE.PlaneGeometry(w, h).rotateY(Math.PI), opts.back ?? material, [0, 0, -t / 2], g);
  if (opts.edge) {
    for (const s of [-1, 1]) {
      mesh(new THREE.BoxGeometry(0.004, h, t), opts.edge, [(s * w) / 2, 0, 0], g);
      mesh(new THREE.BoxGeometry(w, 0.004, t), opts.edge, [0, (s * h) / 2, 0], g);
    }
  }
  for (const o of g.children) o.castShadow = o.receiveShadow = false;
  parent?.add(g);
  return g;
}

export interface SignOptions {
  bg?: string;
  ink?: string;
  font?: string;
  weight?: string;
  pxPerM?: number;
  lines: { text: string; size: number; y: number; ink?: string; weight?: string; font?: string; align?: CanvasTextAlign; x?: number }[];
  paint?: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  glow?: number;
  clear?: boolean;
}
const FONT = '"Georgia", "Times New Roman", serif';

export function sign(width: number, height: number, opts: SignOptions) {
  const map = createCanvasTexture(
    width,
    height,
    (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      if (!opts.clear) {
        ctx.fillStyle = opts.bg ?? "#17181a";
        ctx.fillRect(0, 0, w, h);
      }
      opts.paint?.(ctx, w, h);
      ctx.textBaseline = "middle";
      for (const line of opts.lines) {
        ctx.fillStyle = line.ink ?? opts.ink ?? "#f3ead8";
        ctx.textAlign = line.align ?? "center";
        ctx.font = `${line.weight ?? opts.weight ?? "600"} ${Math.round(line.size * h)}px ${line.font ?? opts.font ?? FONT}`;
        ctx.fillText(say(line.text), (line.x ?? 0.5) * w, line.y * h, w * 0.94);
      }
    },
    { pxPerM: opts.pxPerM ?? 1400, maxPx: 2048 },
  );
  const material = new THREE.MeshStandardMaterial({ map, roughness: 0.55, transparent: Boolean(opts.clear) });
  if (opts.glow) Object.assign(material, { emissive: new THREE.Color("#ffffff"), emissiveMap: map, emissiveIntensity: opts.glow });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
  m.name = opts.lines[0]?.text ?? "sign";
  m.receiveShadow = true;
  return m;
}

export interface Dice {
  (): number;
  at: (n: number) => number;
  span: (lo: number, hi: number) => number;
  pick: <T>(list: readonly T[]) => T;
}
export function dice(seed: number): Dice {
  let a = (seed * 2654435761) >>> 0 || 1;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return Object.assign(next, { at: (n: number) => dice(seed * 131 + n * 7 + 1)(), span: (lo: number, hi: number) => lo + (hi - lo) * next(), pick: <T>(list: readonly T[]) => list[Math.floor(next() * list.length)]! });
}
