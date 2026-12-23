import * as THREE from "three";

import {
  bareTeeth,
  calmFace,
  createFurCoat,
  extractHairCardLocks,
  type FurCoat,
  type Fury,
  Groom,
  scatterFurCoat,
  type Strand,
  wrinkle,
  wrinkledShadow,
} from "./fur";
import { fbm, lcgRandom, loadGltfAsset, type ModelLoaderFn, registerGltfAssetCleanup, releaseGltfAssets, smooth } from "./noise";
import {
  attachOwnedTexturesOwnership,
  collectUnsharedModelTextures,
  disposePersonClone,
  disposeSupersededMaterials,
  isSharedMaterial,
  markSharedCacheAssets,
  stripSharedUserData,
} from "./person";
import { createQuadrupedRig, type QuadrupedClipMix, QuadrupedRig } from "./quadruped";
import { closeUnsharedBitmap, isPersistentTexture, markPersistentTexture } from "./skin";

export { releaseGltfAssets };

export interface ManeTone {
  face: string;
  middle: string;
  deep: string;
  full: number;
  sheen: number;
  through: number;
}

export const LION_MANE_GOLDEN: ManeTone = {
  face: "#ac8550",
  middle: "#6f4d2b",
  deep: "#2b1b10",
  full: 1.28,
  sheen: 1.15,
  through: 0.75,
};

export const LION_MANE_DARK: ManeTone = {
  face: "#44342a",
  middle: "#1b1512",
  deep: "#0a0808",
  full: 1.24,
  sheen: 0.42,
  through: 0.3,
};

export const LION_ASSETS = [
  {
    id: "lion-model",
    kind: "animal",
    origin: "edited",
    title: "Lion",
    path: "/models/lion.glb",
    license: "CC BY 4.0",
    author: "Animal Animator",
    source: "Sketchfab 2c724cd1629641389f58eaffce7e8a37",
  },
  {
    id: "lion-head-texture",
    path: "/textures/lion/head.jpg",
    license: "CC BY 4.0",
    author: "Animal Animator (repainted via scripts/lion-skin.py)",
    source: "Sketchfab 2c724cd1629641389f58eaffce7e8a37",
  },
  {
    id: "lion-body-texture",
    path: "/textures/lion/body.jpg",
    license: "CC BY 4.0",
    author: "Animal Animator (repainted via scripts/lion-skin.py)",
    source: "Sketchfab 2c724cd1629641389f58eaffce7e8a37",
  },
  {
    id: "lion-head-fur-mask",
    path: "/textures/lion/head-fur.png",
    license: "CC BY 4.0",
    author: "Animal Animator (generated via scripts/lion-skin.py)",
    source: "Sketchfab 2c724cd1629641389f58eaffce7e8a37",
  },
] as const;

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const NECK_BACK = V(0, 0.86, 0.2);
const NECK_FRONT = V(0, 1.06, 0.95);
const NOSE = V(-0.012, 1.07, 1.23);
const EYES = [V(0.072, 1.187, 1.02), V(-0.105, 1.187, 1.02)] as const;
const HAIRLINE = V(-0.015, 1.1, 0.93);

const neckLine = new THREE.Line3(NECK_BACK, NECK_FRONT);
function outward(p: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  neckLine.closestPointToPoint(p, true, out);
  return out.subVectors(p, out).normalize();
}

export function growLionMane(
  cards: readonly THREE.SkinnedMesh[],
  tone: ManeTone,
  count: number,
  seed: number,
): FurCoat {
  const next = lcgRandom(seed);
  const locks = cards.flatMap((m) => extractHairCardLocks(m, 8, (uv) => (uv.y % 0.5) * 2));
  const groom = new Groom(count, next);
  const face = new THREE.Color(tone.face);
  const middle = new THREE.Color(tone.middle);
  const deep = new THREE.Color(tone.deep);
  const out = V();
  const p = V();
  const axis = V();
  const tint = new THREE.Color();
  const strand: Strand = {
    root: V(),
    a: V(),
    b: V(),
    c: V(),
    normal: V(),
    width: 0,
    from: new THREE.Color(),
    to: new THREE.Color(),
    bones: [0, 0, 0, 0],
    weights: [1, 0, 0, 0],
    stiff: 0,
  };
  const per = locks.length > 0 ? Math.ceil(count / locks.length) : 0;
  const pts = [V(), V(), V(), V()] as const;
  const ragged = lcgRandom(seed + 50);

  for (const lock of locks) {
    const root = lock.spine[0]!;
    const tail = root.z < -0.6;
    outward(root, out);
    if (tail) out.set(0, 0.3, -1).normalize();
    const at = (s: number, to: THREE.Vector3) => {
      const f = s * (lock.spine.length - 1);
      const i = Math.min(lock.spine.length - 2, Math.floor(f));
      return to.lerpVectors(lock.spine[i]!, lock.spine[i + 1]!, f - i);
    };
    const back = smooth(root.z, 0.95, 0.35);
    const low = smooth(root.y, 1.15, 0.6);
    const age = THREE.MathUtils.clamp(
      back * 0.75 + low * 0.6 + fbm(root.x * 5 + 3, root.z * 5 + root.y * 4, 3) * 0.55,
      0,
      1,
    );
    tint.copy(face).lerp(middle, smooth(age, 0.08, 0.5)).lerp(deep, smooth(age, 0.5, 1));
    if (tail) tint.copy(deep);
    tint.multiplyScalar(0.8 + 0.4 * next());
    const full = tail ? 1.1 : tone.full * (0.85 + 0.3 * next());
    const puff = tail ? 0.01 : 0.05 + 0.06 * next();
    const lockTwist = (next() - 0.5) * 0.05;
    const down = tail ? 0 : 0.02 + 0.05 * next();
    const hem = tail ? 0 : back;
    const cut = THREE.MathUtils.lerp(1, 0.55 + 0.75 * ragged(), hem);
    const crown = smooth(root.y, 1.2, 1.32) * smooth(root.z, 0.55, 0.8);
    const part = (Math.sign(root.x - NOSE.x) || 1) * (0.03 + 0.05 * ragged()) * crown;
    for (let j = 0; j < per && !groom.full; j++) {
      const across = (next() - 0.5) * 1.7;
      const r = next();
      const loose = next() < 0.12 ? 2.6 : 1;
      const long =
        full * cut * (0.62 + 0.5 * next()) * THREE.MathUtils.lerp(1, 0.5 + 0.75 * ragged(), hem);
      axis.copy(lock.across);
      const lift = (next() - 0.3) * 0.03;
      for (let k = 0; k < 4; k++) {
        const s = k / 3;
        const q = pts[k]!;
        at(s, q).sub(root).multiplyScalar(long);
        const pinch = 1 - 0.55 * s * s;
        q.addScaledVector(axis, across * pinch * (1 + s * 0.6));
        q.addScaledVector(
          out,
          lift * (1 - s) + puff * Math.sin(s * 2.4) + 0.014 * loose * s * (r - 0.5) * 2,
        );
        const wander = 0.02 * s * loose;
        q.x += (next() - 0.5) * wander + (lockTwist + part) * s * s;
        q.y += (next() - 0.5) * wander - (down + 0.06 * crown) * s * s;
        q.z += (next() - 0.5) * wander;
      }
      strand.root.copy(root).add(pts[0]).addScaledVector(out, -0.012);
      const [p0, p1, p2, p3] = pts;
      p1.sub(p0);
      p2.sub(p0);
      p3.sub(p0);
      strand.a.copy(p1).multiplyScalar(3).addScaledVector(p2, -1.5).addScaledVector(p3, 1 / 3);
      strand.b.copy(p1).multiplyScalar(-1.5).addScaledVector(p2, 3).addScaledVector(p3, -5 / 6);
      strand.c.copy(p3);
      strand.normal.copy(out).addScaledVector(p.copy(p3).normalize(), 0.25).normalize();
      strand.width = 0.0009 * (0.7 + 0.7 * next());
      const shade = 0.72 + 0.56 * r;
      strand.from.copy(tint).multiplyScalar(0.5 * shade);
      strand.to.copy(tint).lerp(face, 0.16).multiplyScalar(1.2 * shade);
      strand.bones = lock.bones;
      strand.weights = lock.weights;
      groom.add(strand, next());
    }
  }
  groom.shuffle(next);
  return createFurCoat(groom, cards[0]!, "Mane", {
    segments: 9,
    minPixels: 1.15,
    sheen: tone.sheen,
    through: tone.through,
    rootShade: 0.16,
    loose: 1,
  });
}

export function growLionNape(
  body: THREE.SkinnedMesh,
  tone: ManeTone,
  count: number,
  seed: number,
): FurCoat {
  const middle = new THREE.Color(tone.middle);
  const deep = new THREE.Color(tone.deep);
  const tint = new THREE.Color();
  const grown = (p: THREE.Vector3) =>
    smooth(
      p.z +
        0.3 * (fbm(p.x * 7 + 2, p.z * 5 + p.y * 7, 3) - 0.5) +
        0.2 * smooth(Math.abs(p.x), 0.16, 0.02) * smooth(p.y, 0.7, 0.85),
      0,
      0.46,
    ) * smooth(p.y, 0.42, 0.62);
  return scatterFurCoat(body, {
    name: "Nape mane",
    count,
    seed,
    segments: 7,
    minPixels: 1.1,
    sheen: tone.sheen,
    through: tone.through,
    rootShade: 0.3,
    loose: 0.9,
    density: (p) => grown(p) ** 1.3,
    tuft({ at, color }, out) {
      const k = grown(at);
      if (k < 0.02) return false;
      const flank = smooth(Math.abs(at.x), 0.05, 0.2);
      out.flow.set(0, -0.15 - 0.75 * flank, -1);
      out.length = THREE.MathUtils.lerp(0.03, 0.22, k);
      out.width = 0.0009;
      out.lift = 0.24 + 0.34 * k * (1 - flank * 0.6);
      out.hang = 0.3 * k;
      out.stray = 0.9;
      const age = fbm(at.x * 6 + 9, at.z * 6 + at.y * 5, 3);
      out.tint = tint
        .copy(color)
        .lerp(middle, smooth(k, 0.05, 0.5))
        .lerp(deep, smooth(k, 0.45, 1) * smooth(age, 0.2, 0.6) * 0.8);
      out.root = 0.6;
      out.tip = 1.15;
      return true;
    },
  });
}

export function growLionBodyFur(
  body: THREE.SkinnedMesh,
  count: number,
  seed: number,
): FurCoat {
  return scatterFurCoat(body, {
    name: "Body fur",
    count,
    seed,
    segments: 3,
    minPixels: 1,
    sheen: 0.9,
    through: 0.45,
    rootShade: 0.8,
    loose: 0.35,
    density: (p) => 1 + 1.2 * smooth(p.y, 0.75, 0.95) + 2.2 * smooth(p.y, 0.5, 0.36),
    tuft({ at, color }, out) {
      const lum = color.r * 0.3 + color.g * 0.6 + color.b * 0.1;
      if (at.y < 0.028) return false;
      const leg = smooth(at.y, 0.62, 0.42);
      const belly =
        smooth(at.y, 0.62, 0.5) *
        smooth(Math.abs(at.x), 0.16, 0.06) *
        smooth(at.z, 0.5, 0.2) *
        smooth(at.z, -0.62, -0.3);
      out.flow.set(0, -0.28 - 1.4 * leg, -1 + 0.75 * leg);
      out.length = THREE.MathUtils.lerp(0.026, 0.009, leg) + belly * 0.035;
      out.width = THREE.MathUtils.lerp(0.0007, 0.0004, leg);
      out.lift = 0.26 - 0.06 * leg + belly * 0.3;
      out.root = THREE.MathUtils.lerp(0.84, 0.94, leg);
      out.tip = lum > 0.5 ? 0.95 : THREE.MathUtils.lerp(1.12, 1.02, leg);
      return true;
    },
  });
}

export function growLionFaceFur(
  head: THREE.SkinnedMesh,
  where: THREE.Texture | undefined,
  count: number,
  seed: number,
  look: { fine?: number; near?: (at: THREE.Vector3) => number; fury?: Fury } = {},
): FurCoat {
  return scatterFurCoat(head, {
    name: "Face fur",
    where: where?.image ? where : undefined,
    count,
    seed,
    fury: look.fury,
    segments: 4,
    minPixels: 0.85,
    sheen: 0.8,
    through: 0.45,
    rootShade: 0.55,
    loose: 0.2,
    density:
      look.near ??
      ((p) =>
        p.z > 1.08 && p.y < 1.12
          ? p.y < 1.06 && Math.abs(p.x - NOSE.x) < 0.075
            ? 7
            : 3.4
          : p.z > 0.86
            ? 1 + 1.6 * smooth(Math.abs(p.x - NOSE.x), 0.09, 0.05) * smooth(p.z, 0.98, 1.04)
            : 1.1),
    tuft({ at, color }, out) {
      const lum = color.r * 0.3 + color.g * 0.6 + color.b * 0.1;
      const eye = Math.min(...EYES.map((e) => e.distanceTo(at)));
      out.flow.set(
        (at.x - NOSE.x) * 1.5,
        at.y - 1.0 - 0.9 * smooth(at.y, 1.06, 0.96) * 0.2,
        (at.z - NOSE.z) * 0.35 - 0.02,
      );
      const muzzle = smooth(at.z, 1.1, 1.18);
      const ring = smooth(at.distanceTo(HAIRLINE), 0.1, 0.19) * (1 - muzzle) * smooth(at.z, 1.12, 1);
      const chin = smooth(at.y, 1.0, 0.93);
      if (eye < 0.0145) return false;
      out.length =
        (0.0088 - 0.0022 * muzzle + 0.011 * ring + 0.009 * chin) *
        (0.2 + 0.8 * smooth(eye, 0.015, 0.06));
      out.width = 0.0004 * (look.fine ?? 1) * (1 + ring * 0.6);
      out.lift = 0.24 + 0.14 * chin + 0.12 * ring;
      out.root = 0.62;
      out.tip = lum > 0.45 ? 1.08 : 1.3;
      return true;
    },
  });
}

export function growLionWhiskers(
  head: THREE.SkinnedMesh,
  muzzle: number,
  seed: number,
): FurCoat {
  const next = lcgRandom(seed);
  const count = 64;
  const groom = new Groom(count, next);
  const at = head.geometry.getAttribute("position");
  const normal = head.geometry.getAttribute("normal");
  const ray = V();
  const strand: Strand = {
    root: V(),
    a: V(),
    b: V(),
    c: V(),
    normal: V(),
    width: 0,
    from: new THREE.Color("#d8cbb4"),
    to: new THREE.Color("#fffaf0"),
    bones: [Math.max(0, muzzle), 0, 0, 0],
    weights: [1, 0, 0, 0],
    stiff: 0.75,
  };
  if (at && at.count > 0) {
    for (let i = 0; i < count; i++) {
      const side = i % 2 ? 1 : -1;
      const row = Math.floor(i / 2) % 4;
      ray.set(
        NOSE.x + side * (0.045 + 0.022 * next()),
        1.0 + row * 0.011 + next() * 0.004,
        1.155 + 0.035 * next(),
      );
      let best = 0;
      let near = Infinity;
      for (let k = 0; k < at.count; k++) {
        const d =
          (at.getX(k) - ray.x) ** 2 + (at.getY(k) - ray.y) ** 2 + (at.getZ(k) - ray.z) ** 2;
        if (d < near && (!normal || normal.getX(k) * side > 0.3)) {
          near = d;
          best = k;
        }
      }
      strand.root.fromBufferAttribute(at, best);
      if (normal) strand.normal.fromBufferAttribute(normal, best);
      else strand.normal.set(side, 0, 0.3).normalize();
      const long = 0.13 + 0.12 * next();
      const out = V(side * 0.9, 0.12 * (row - 1) + 0.15 * (next() - 0.5), -0.25 - 0.3 * next());
      strand.a
        .copy(strand.normal)
        .multiplyScalar(0.4)
        .add(out)
        .normalize()
        .multiplyScalar(long * 0.33);
      strand.b.copy(out).normalize().multiplyScalar(long * 0.68);
      strand.c.copy(out).add(V(0, -0.28 - 0.2 * next(), -0.15)).normalize().multiplyScalar(long);
      strand.width = 0.0011;
      groom.add(strand, next());
    }
  }
  groom.shuffle(next);
  return createFurCoat(groom, head, "Whiskers", {
    segments: 10,
    minPixels: 1,
    sheen: 0.6,
    through: 0.6,
    rootShade: 0.9,
    loose: 0.3,
  });
}

export interface LionOptions {
  tone?: ManeTone;
  mane?: number;
  nape?: number;
  body?: number;
  face?: number;
  seed?: number;
  modelUrl?: string;
  textureBase?: string;
  loadModel?: ModelLoaderFn;
  loadTexture?: (url: string, srgb?: boolean) => Promise<THREE.Texture>;
}

const textureLoader = new THREE.TextureLoader();

interface CachedLionTextureEntry {
  promise: Promise<THREE.Texture>;
  texture?: THREE.Texture;
  evicted?: boolean;
  disposed?: boolean;
  readonly owners: Set<symbol>;
}

const lionTextureCache = new Map<string, CachedLionTextureEntry>();

async function loadLionTexture(url: string, srgb = true): Promise<THREE.Texture> {
  const t = await textureLoader.loadAsync(url);
  t.flipY = false;
  t.anisotropy = 8;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function disposeEvictedLionTextureIfUnused(entry: CachedLionTextureEntry): void {
  if (!entry.evicted || entry.disposed || entry.owners.size > 0 || !entry.texture) return;
  entry.disposed = true;
  closeUnsharedBitmap(entry.texture.source);
  entry.texture.dispose();
}

async function acquireCachedLionTexture(
  url: string,
  srgb: boolean,
  ownerId: symbol,
): Promise<{ texture: THREE.Texture; release: () => void }> {
  const key = `${url}|${srgb ? "srgb" : "linear"}`;
  let entry = lionTextureCache.get(key);
  if (!entry) {
    const nextEntry: CachedLionTextureEntry = {
      promise: null as unknown as Promise<THREE.Texture>,
      owners: new Set(),
    };
    nextEntry.promise = loadLionTexture(url, srgb)
      .then((tex) => {
        nextEntry.texture = tex;
        if (!nextEntry.evicted) {
          markPersistentTexture(tex);
        } else {
          disposeEvictedLionTextureIfUnused(nextEntry);
        }
        return tex;
      })
      .catch((err) => {
        if (lionTextureCache.get(key) === nextEntry) lionTextureCache.delete(key);
        throw err;
      });
    lionTextureCache.set(key, nextEntry);
    entry = nextEntry;
  }
  entry.owners.add(ownerId);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    entry.owners.delete(ownerId);
    disposeEvictedLionTextureIfUnused(entry);
  };
  try {
    const texture = await entry.promise;
    return { texture, release };
  } catch (err) {
    release();
    throw err;
  }
}

export function releaseLionTextures(keepUrls?: Iterable<string>): number {
  const keepSet = keepUrls !== undefined ? new Set(keepUrls) : undefined;
  let released = 0;
  for (const [key, entry] of lionTextureCache.entries()) {
    const sep = key.lastIndexOf("|");
    const url = sep >= 0 ? key.slice(0, sep) : key;
    if (keepSet && keepSet.has(url)) continue;
    entry.evicted = true;
    lionTextureCache.delete(key);
    released++;
    disposeEvictedLionTextureIfUnused(entry);
  }
  return released;
}

registerGltfAssetCleanup((keepUrls) => {
  if (!keepUrls) releaseLionTextures();
});

export async function castLion(name: string, o: LionOptions = {}) {
  const modelUrl = o.modelUrl ?? "/models/lion.glb";
  const textureBase = (o.textureBase ?? "/textures/lion").replace(/\/+$/, "");
  const ownerId = Symbol(`lion:${name}`);
  const maskTexFn = o.loadTexture ?? loadLionTexture;
  const loadShared = (url: string): Promise<{ texture: THREE.Texture; release?: () => void }> =>
    o.loadTexture
      ? o.loadTexture(url, true).then((texture) => ({ texture }))
      : acquireCachedLionTexture(url, true, ownerId);
  const settled = await Promise.allSettled([
    loadGltfAsset(modelUrl, name, o.loadModel),
    loadShared(`${textureBase}/head.jpg`),
    loadShared(`${textureBase}/body.jpg`),
    maskTexFn(`${textureBase}/head-fur.png`, true),
  ]);
  const rejected = settled.find((r): r is PromiseRejectedResult => r.status === "rejected");
  if (rejected) {
    if (settled[0].status === "fulfilled" && !o.loadModel) disposePersonClone(settled[0].value);
    if (settled[1].status === "fulfilled") settled[1].value.release?.();
    if (settled[2].status === "fulfilled") settled[2].value.release?.();
    if (settled[3].status === "fulfilled" && !o.loadTexture && !isPersistentTexture(settled[3].value)) {
      closeUnsharedBitmap(settled[3].value.source);
      settled[3].value.dispose();
    }
    throw rejected.reason;
  }
  const model = (settled[0] as PromiseFulfilledResult<THREE.Object3D>).value;
  const externalSharedRoot = Boolean(
    o.loadModel && (model.userData?.shared || model.userData?.cached),
  );
  if (externalSharedRoot) {
    markSharedCacheAssets(model);
  }
  const rawModelTextures =
    o.loadModel && !externalSharedRoot ? collectUnsharedModelTextures(model) : undefined;
  const headRes = (settled[1] as PromiseFulfilledResult<{ texture: THREE.Texture; release?: () => void }>).value;
  const bodyRes = (settled[2] as PromiseFulfilledResult<{ texture: THREE.Texture; release?: () => void }>).value;
  const grow = (settled[3] as PromiseFulfilledResult<THREE.Texture>).value;
  const head = headRes.texture;
  const body = bodyRes.texture;
  let growDisposed = false;
  const disposeGrow = () => {
    if (growDisposed) return;
    growDisposed = true;
    if (!o.loadTexture && grow && !isPersistentTexture(grow) && grow !== head && grow !== body) {
      closeUnsharedBitmap(grow.source);
      grow.dispose();
    }
  };
  let detachWrinkle: (() => void) | undefined;
  let disposeWrinkledShadow: (() => void) | undefined;
  const coats: FurCoat[] = [];
  const clonedMaterials: {
    mesh: THREE.SkinnedMesh;
    orig: THREE.Material;
    cloned: THREE.Material;
  }[] = [];
  try {
    const rig = createQuadrupedRig(name, model, {
      rename: (n) =>
        n
          .replace(/_\d+$/, "")
          .replace(/([LR])$/, (s, side, i, all) => (all[i - 1] === "." ? s : `.${side}`)),
    });
    const parts = new Map<string, THREE.SkinnedMesh[]>();
    model.traverse((m) => {
      if (!(m instanceof THREE.SkinnedMesh)) return;
      m.frustumCulled = false;
      m.castShadow = m.receiveShadow = true;
      const key = (m.material as THREE.Material).name.replace("male_lion_", "");
      (parts.get(key) ?? parts.set(key, []).get(key)!).push(m);
    });
    const dress = (key: string, map: THREE.Texture) => {
      const mesh = parts.get(key)![0]!;
      const orig = mesh.material as THREE.MeshPhysicalMaterial;
      const shouldClone = Boolean(o.loadModel || isSharedMaterial(orig));
      const material = shouldClone ? orig.clone() : orig;
      if (shouldClone) {
        stripSharedUserData(material);
        clonedMaterials.push({ mesh, orig, cloned: material });
      }
      material.map = map;
      if ("sheen" in material) material.sheen = 0;
      mesh.material = material;
      return mesh;
    };
    const headMesh = dress("head", head);
    const fury = calmFace();
    detachWrinkle = wrinkle(headMesh.material as THREE.Material, fury);
    disposeWrinkledShadow = wrinkledShadow(headMesh, fury);
    const bodyMesh = dress("body", body);
    const hide = bodyMesh.material as THREE.MeshPhysicalMaterial;
    hide.color.setRGB(0.66, 0.55, 0.46);
    hide.roughness = 1;
    hide.roughnessMap = null;
    if ("specularIntensity" in hide) hide.specularIntensity = 0.15;
    for (const eye of parts.get("eye") ?? []) {
      const orig = eye.material as THREE.MeshPhysicalMaterial;
      const shouldClone = Boolean(o.loadModel || isSharedMaterial(orig));
      const material = shouldClone ? orig.clone() : orig;
      if (shouldClone) {
        stripSharedUserData(material);
        clonedMaterials.push({ mesh: eye, orig, cloned: material });
      }
      material.color.setRGB(1.12, 1.2, 0.78);
      eye.material = material;
    }
    const muzzle = headMesh.skeleton.bones.indexOf(rig.bone("muzzle_snarl"));
    const seed = o.seed ?? 7;
    const tone = o.tone ?? LION_MANE_GOLDEN;
    const cards = parts.get("mane_cards") ?? [];
    if (cards.length > 0) coats.push(growLionMane(cards, tone, o.mane ?? 100_000, seed));
    coats.push(growLionNape(bodyMesh, tone, o.nape ?? 120_000, seed + 4));
    coats.push(growLionBodyFur(bodyMesh, o.body ?? 580_000, seed + 1));
    coats.push(growLionFaceFur(headMesh, grow, o.face ?? 260_000, seed + 2, { fury }));
    disposeGrow();
    coats.push(growLionWhiskers(headMesh, muzzle, seed + 3));
    for (const m of [...cards, ...(parts.get("body_fur") ?? [])]) m.visible = false;
    if (rawModelTextures) {
      attachOwnedTexturesOwnership(model, rawModelTextures);
    }
    let disposed = false;
    return Object.assign(rig, {
      coats,
      fury,
      dispose() {
        if (disposed) return;
        disposed = true;
        for (const c of coats) c.coat.dispose();
        detachWrinkle?.();
        disposeWrinkledShadow?.();
        const detachedOrigs = new Set<THREE.Material>();
        for (const { orig } of clonedMaterials) {
          if (!isSharedMaterial(orig)) detachedOrigs.add(orig);
        }
        disposeSupersededMaterials(rig.root, detachedOrigs);
        disposePersonClone(rig.root);
        headRes.release?.();
        bodyRes.release?.();
      },
    });
  } catch (err) {
    for (const c of coats) c.coat.dispose();
    detachWrinkle?.();
    disposeWrinkledShadow?.();
    if (!o.loadModel) {
      disposePersonClone(model);
    } else {
      for (const { mesh, orig, cloned } of clonedMaterials) {
        if (mesh.material === cloned) mesh.material = orig;
        cloned.dispose();
      }
    }
    headRes.release?.();
    bodyRes.release?.();
    throw err;
  } finally {
    disposeGrow();
  }
}

export type Lion = Awaited<ReturnType<typeof castLion>>;

export interface LionPose {
  clips: QuadrupedClipMix;
  at: readonly [x: number, y: number, z: number];
  yaw: number;
  pitch?: number;
  crouch?: readonly [front: number, rear: number];
  neck?: readonly [down: number, side?: number];
  head?: readonly [down: number, side?: number, tilt?: number];
  glower?: number;
  look?: { at: THREE.Vector3; weight: number };
  jaw?: number;
  snarl?: number;
  lids?: number;
  ears?: number;
  tail?: readonly [side: number, curl?: number];
  paws?: Partial<Record<"L" | "R", readonly [spot: THREE.Vector3, weight?: number]>>;
}

const JAW_SHUT = 0.42;
const ACROSS = new THREE.Vector3(1, 0, 0);
const ALONG = new THREE.Vector3(0, 0, 1);
const _forward = new THREE.Vector3();
const _want = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _full = new THREE.Quaternion();
const _parent = new THREE.Quaternion();
const _gaze = new THREE.Matrix4();

const faceAxis = new WeakMap<QuadrupedRig, THREE.Vector3>();

function turnTowards(lion: QuadrupedRig, axis: THREE.Vector3, bone: string, spot: THREE.Vector3, share: number): void {
  if (!lion.bones.has(bone) || share <= 0) return;
  const b = lion.bone(bone);
  const head = lion.bone("head");
  head.updateWorldMatrix(true, false);
  _forward.copy(axis).transformDirection(head.matrixWorld);
  _want.setFromMatrixPosition(head.matrixWorld).sub(spot).negate();
  if (_forward.lengthSq() < 1e-12 || _want.lengthSq() < 1e-12) return;
  _forward.normalize();
  _want.normalize();
  _full.setFromUnitVectors(_forward, _want);
  _q.identity().slerp(_full, share);
  if (b.parent) {
    b.parent.getWorldQuaternion(_parent);
    b.quaternion.premultiply(_parent.clone().invert().multiply(_q).multiply(_parent));
  } else {
    b.quaternion.premultiply(_q);
  }
}

export function poseLion(lion: Lion, p: LionPose): void {
  let axis = faceAxis.get(lion);
  if (!axis) {
    lion.play([]);
    lion.root.updateMatrixWorld(true);
    _gaze.copy(lion.bone("head").matrixWorld).invert().multiply(lion.root.matrixWorld);
    axis = new THREE.Vector3(0, 0, 1).transformDirection(_gaze).normalize();
    faceAxis.set(lion, axis);
  }
  lion.root.position.set(p.at[0], p.at[1], p.at[2]);
  lion.root.rotation.set(p.pitch ?? 0, p.yaw, 0, "YXZ");
  lion.root.updateMatrixWorld(true);
  lion.play(p.clips);
  const feet = (["L", "R"] as const).flatMap((s) => [
    [`upperarm.${s}`, `forearm.${s}`, `hand.${s}`] as const,
    [`thigh.${s}`, `shin.${s}`, `foot.${s}`] as const,
  ]);
  if (p.crouch) {
    lion.root.updateMatrixWorld(true);
    const hasAllFeet = feet.every(([a, b, c]) => lion.bones.has(a) && lion.bones.has(b) && lion.bones.has(c));
    const stood = hasAllFeet ? feet.map(([, , end]) => lion.world(end)) : [];
    const [front, rear] = p.crouch;
    if (lion.bones.has("pelvis")) {
      lion.shift("pelvis", 0, -rear, 0);
      lion.turn("pelvis", Math.atan2(front - rear, 0.95));
    }
    lion.root.updateMatrixWorld(true);
    if (hasAllFeet) {
      feet.forEach(([a, b, c], i) => lion.reach(a, b, c, stood[i]!));
    }
  }
  for (const side of ["L", "R"] as const) {
    const paw = p.paws?.[side];
    if (paw && lion.bones.has(`hand.${side}`)) {
      lion.reach(`upperarm.${side}`, `forearm.${side}`, `hand.${side}`, paw[0], paw[1]);
    }
  }
  const [down = 0, side = 0] = p.neck ?? [];
  for (const b of ["neck_01", "neck_02", "neck_03"]) {
    if (lion.bones.has(b)) lion.turn(b, down / 3, side / 3);
  }
  if (p.look && p.look.weight > 0) {
    for (const [b, k] of [
      ["neck_01", 0.2],
      ["neck_02", 0.3],
      ["neck_03", 0.4],
      ["head", 1],
    ] as const) {
      turnTowards(lion, axis, b, p.look.at, k * p.look.weight);
    }
  }
  const [nod = 0, turn = 0, tilt = 0] = p.head ?? [];
  lion.turn("head", nod, turn, tilt);
  const gape = p.jaw ?? 0;
  const snarl = p.snarl ?? 0;
  const glower = p.glower ?? 0;
  if (glower) {
    lion.turn("head", glower);
    for (const s of ["L", "R"]) {
      if (lion.bones.has(`eye.${s}`)) lion.twist(`eye.${s}`, ACROSS, -0.86 * glower);
    }
  }
  if (lion.bones.has("jaw")) {
    lion.twist("jaw", ACROSS, -JAW_SHUT * (1 - gape));
  }
  const sheath = 1 - THREE.MathUtils.smoothstep(Math.max(gape, snarl), 0.08, 0.4);
  bareTeeth(lion, snarl, sheath);
  lion.fury.snarl.value = THREE.MathUtils.clamp(snarl, 0, 1.2);
  lion.fury.sheath.value = sheath - 0.28 * THREE.MathUtils.clamp(snarl, 0, 1);
  const lids = p.lids ?? 0.2;
  for (const [s, out] of [
    ["L", 1],
    ["R", -1],
  ] as const) {
    if (lion.bones.has(`eyelid_upper.${s}`)) lion.twist(`eyelid_upper.${s}`, ACROSS, 0.5 * lids);
    if (lion.bones.has(`eyelid_lower.${s}`)) lion.twist(`eyelid_lower.${s}`, ACROSS, -0.25 * lids);
    if (!p.ears || !lion.bones.has(`ear_01.${s}`)) continue;
    lion.twist(`ear_01.${s}`, ACROSS, -0.75 * p.ears);
    lion.twist(`ear_01.${s}`, ALONG, -out * 0.75 * p.ears);
  }
  const [swing = 0, curl = 0] = p.tail ?? [];
  if (swing || curl) {
    for (let i = 1; i <= 9; i++) {
      const tName = `tail_0${i}`;
      if (lion.bones.has(tName)) lion.turn(tName, -curl / 9, swing / 9);
    }
  }
  lion.root.updateMatrixWorld(true);
}

const _mouth = new THREE.Vector3();

export function mouthOfLion(lion: QuadrupedRig): THREE.Vector3 {
  const jaw = lion.bone("lip_lower");
  const nose = lion.bone("muzzle_snarl");
  jaw.updateWorldMatrix(true, false);
  nose.updateWorldMatrix(true, false);
  return _mouth
    .setFromMatrixPosition(jaw.matrixWorld)
    .lerp(new THREE.Vector3().setFromMatrixPosition(nose.matrixWorld), 0.4)
    .clone();
}

export type LionPresetName =
  | "snarl"
  | "roar"
  | "growl"
  | "stalk"
  | "charge"
  | "pounce"
  | "rivalFaceOff"
  | "idle";

export interface LionPresetOptions {
  at?: readonly [x: number, y: number, z: number];
  yaw?: number;
  look?: { at: THREE.Vector3; weight: number };
  paws?: LionPose["paws"];
  side?: 1 | -1;
}

export function lionPreset(
  preset: LionPresetName,
  t: number,
  opts: LionPresetOptions = {},
): LionPose {
  const at = opts.at ?? [0, 0, 0];
  const yaw = opts.yaw ?? Math.PI / 2;
  switch (preset) {
    case "snarl":
      return {
        clips: [["Idle_Breathe", t * 1.5, 1]],
        at,
        yaw,
        crouch: [0.26, 0.18],
        neck: [0.3, 0],
        head: [0.02 * Math.sin(t * 4.4), 0, 0.025 * Math.sin(t * 1.3)],
        look: opts.look,
        jaw: 1.2 + 0.15 * Math.sin(t * 5.3),
        snarl: 1.12,
        glower: 0.48,
        lids: 0.25,
        ears: 1.0,
        tail: [0.9 * Math.sin(t * 4.6), -0.2],
      };
    case "roar":
      return {
        clips: [["Idle_Breathe", t * 1.15, 1]],
        at,
        yaw,
        crouch: [0.15, 0.1],
        neck: [-0.08, 0],
        head: [-0.15, 0, 0],
        look: opts.look,
        jaw: 2.1 + 0.2 * Math.sin(t * 6.5),
        snarl: 1.0,
        glower: 0.2,
        lids: 0.35,
        ears: 0.9,
        tail: [0.6 * Math.sin(t * 3.2), -0.3],
      };
    case "growl":
      return {
        clips: [["Idle_Breathe", t * 1.25, 1]],
        at,
        yaw,
        crouch: [0.2 + 0.012 * Math.sin(t * 2.1), 0.08],
        neck: [0.18, 0.03 * Math.sin(t * 2.1)],
        head: [0.02 * Math.sin(t * 3), 0, 0.04],
        look: opts.look,
        jaw: 1.7 + 0.16 * Math.sin(t * 5.3) + 0.05 * Math.sin(t * 34),
        snarl: 1.12,
        glower: 0.12,
        lids: 0.24,
        ears: 0.95,
        tail: [0.9 * Math.sin(t * 2.6), -0.3],
      };
    case "stalk":
      return {
        clips: [["Walk", t * 0.3, 1]],
        at,
        yaw,
        crouch: [0.3 + 0.015 * Math.sin(t * 2.2), 0.22],
        neck: [0.5, 0.03 * Math.sin(t * 1.1)],
        head: [0, 0, 0.03 * Math.sin(t * 0.8)],
        look: opts.look,
        jaw: 0.02,
        lids: 0.35,
        ears: 0.5 + 0.35 * Math.max(0, Math.sin(t * 2.3)) ** 8,
        tail: [0.5 * Math.sin(t * 2.1), -0.4],
      };
    case "charge":
      return {
        clips: [["Run_Gallop", 0.1 + t * 0.9, 1]],
        at,
        yaw,
        neck: [0.12, 0],
        look: opts.look,
        jaw: 0.92,
        lids: 0.35,
        ears: 0.8,
        tail: [0, -0.65],
      };
    case "pounce":
      return {
        clips: [["Attack_Pounce", 1.05 + t * 0.6, 1]],
        at,
        yaw,
        pitch: -0.22,
        look: opts.look,
        jaw: 0.95,
        snarl: 0.9,
        lids: 0.3,
        ears: 0.95,
        tail: [0.25 * Math.sin(t * 9), -0.9],
        paws: opts.paws,
      };
    case "rivalFaceOff": {
      const side = opts.side ?? 1;
      const beat = side > 0 ? 2.1 : 0;
      const sway = Math.sin(t * 2.1 + beat);
      return {
        clips: [["Idle_Breathe", t * 1.25 + beat, 1]],
        at,
        yaw: opts.yaw ?? -side * (Math.PI / 2) - side * 0.07,
        crouch: [0.2 + 0.012 * sway, 0.08],
        neck: [0.18, 0.03 * sway],
        head: [0.02 * Math.sin(t * 3 + beat), 0, side * 0.04],
        look: opts.look ?? { at: new THREE.Vector3(-side * 0.14, 0.96, 0), weight: 0.9 },
        jaw: 1.7 + 0.16 * Math.sin(t * 5.3 + beat) + 0.05 * Math.sin(t * 34 + beat),
        snarl: 1.12,
        glower: 0.12,
        lids: 0.24,
        ears: 0.95,
        tail: [0.9 * Math.sin(t * 2.6 + beat), -0.3],
      };
    }
    case "idle":
      return {
        clips: [["Idle_Breathe", t, 1]],
        at,
        yaw,
        crouch: [0.08, 0.05],
        look: opts.look,
        jaw: 0.05,
        snarl: 0,
        lids: 0.2,
        ears: 0.15,
        tail: [0.2 * Math.sin(t * 1.4), -0.35],
      };
  }
}
