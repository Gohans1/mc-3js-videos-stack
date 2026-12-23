import * as THREE from "three";
import { clone as cloneSkeleton } from "three/addons/utils/SkeletonUtils.js";

import { cloneRealisticEyes, disposeRealisticEyesHandle } from "./eyes";
import { type ActSpec, perform, type Performer } from "./perform";
import {
  dedupActorSkeletons,
  disposePersonClone,
  motionFor,
  stripAllMorphs,
  stripSharedUserData,
} from "./person";
import {
  attachMaterialShaderHook,
  type CreateCanvasFn,
  createDefaultCanvas,
  getCanvasDrawableImage,
} from "./skin";

export const DEFAULT_CROWD_PACES = [0.9, 0.97, 1.04, 1.11] as const;

export interface CrowdGait {
  file: string;
  act: string;
  stride: number;
}

export interface CrowdArea {
  tries: number;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  headings: readonly number[];
  spread?: number;
}

export type CrowdObstacle = readonly [x: number, z: number, radius: number];

export interface CrowdWalker {
  gait: number;
  pace: number;
  size: number;
  x: number;
  z: number;
  yaw: number;
  speed: number;
}

export interface CrowdPlan {
  gaits: readonly CrowdGait[];
  lasts: number;
  areas: readonly CrowdArea[];
  paces?: readonly number[];
  seed?: number;
  minSpacing?: number;
  sizeRange?: readonly [number, number];
  free?: (x: number, z: number) => boolean;
  obstacles?: readonly CrowdObstacle[];
  stands?: readonly [number, number, number];
  standClearance?: number;
  lens?: (t: number) => readonly [number, number, number];
  lensClearance?: number;
  lensSamples?: number;
  lensWindow?: number;
  headTop?: number;
  groundAt?: (x: number, z: number) => number;
  maxWalkers?: number;
}

export interface BuildCrowdOptions {
  name?: string;
  castShadow?: boolean;
  receiveShadow?: boolean;
  boundingRadius?: number;
  boundingCenterY?: number;
  natural?: boolean;
}

export interface CrowdHandle {
  readonly group: THREE.Group;
  readonly copies: THREE.Group;
  readonly walkers: readonly CrowdWalker[];
  readonly warnings: string[];
  at(t: number | null): void;
  dispose(): void;
}

export function planCrowd(plan: CrowdPlan): CrowdWalker[] {
  const { gaits, lasts, areas } = plan;
  if (!gaits.length || !areas.length || lasts < 0) return [];
  const paces = plan.paces ?? DEFAULT_CROWD_PACES;
  if (!paces.length) return [];

  let state = (plan.seed ?? 20261213) >>> 0;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };

  const apart = plan.minSpacing ?? 0.52;
  const [sizeMin, sizeMax] = plan.sizeRange ?? [0.95, 1.04];
  const standClearance = plan.standClearance ?? 0.8;
  const lensClearance = plan.lensClearance ?? 0.52;
  const headTop = plan.headTop ?? 1.95;
  const obstacles = plan.obstacles ?? [];
  const freeFn = plan.free;
  const stands = plan.stands;
  const maxWalkers = plan.maxWalkers ?? Infinity;

  const sampleCount = 24;
  const steps = Array.from({ length: sampleCount }, (_, i) => (i / (sampleCount - 1)) * lasts);

  const sight: { t: number; low: [number, number][] }[] = [];
  if (stands && plan.lens) {
    const [hx, eyes, hz] = stands;
    const lensSamples = Math.max(2, Math.round(plan.lensSamples ?? 18));
    const lensWindow = plan.lensWindow ?? Math.min(lasts, 1.7);
    for (let i = 0; i < lensSamples; i++) {
      const t = (i / (lensSamples - 1)) * lensWindow;
      const [x, y, z] = plan.lens(t);
      const low: [number, number][] = [];
      for (let step = 0; step <= 10; step++) {
        const k = step / 10;
        if (eyes + (y - eyes) * k < headTop) {
          low.push([hx + (x - hx) * k, hz + (z - hz) * k]);
        }
      }
      sight.push({ t, low });
    }
  }

  const walkers: CrowdWalker[] = [];
  const velocity = (w: CrowdWalker): readonly [number, number] => [
    Math.sin(w.yaw) * w.speed,
    Math.cos(w.yaw) * w.speed,
  ];
  const clash = (a: CrowdWalker, b: CrowdWalker) => {
    const [ax, az] = velocity(a);
    const [bx, bz] = velocity(b);
    const dx = a.x - b.x;
    const dz = a.z - b.z;
    const vx = ax - bx;
    const vz = az - bz;
    const vv = vx * vx + vz * vz;
    const t = vv > 1e-9 ? THREE.MathUtils.clamp(-(dx * vx + dz * vz) / vv, 0, lasts) : 0;
    return Math.hypot(dx + vx * t, dz + vz * t) < apart;
  };
  const spotFree = (x: number, z: number) => {
    if (obstacles.some(([px, pz, r]) => Math.hypot(x - px, z - pz) < r)) return false;
    if (freeFn && !freeFn(x, z)) return false;
    if (stands && Math.hypot(x - stands[0], z - stands[2]) <= standClearance) return false;
    return true;
  };
  const fits = (w: CrowdWalker) => {
    const [vx, vz] = velocity(w);
    for (let s = 0; s < steps.length; s++) {
      const t = steps[s]!;
      if (!spotFree(w.x + vx * t, w.z + vz * t)) return false;
    }
    for (let s = 0; s < sight.length; s++) {
      const { t, low } = sight[s]!;
      const wx = w.x + vx * t;
      const wz = w.z + vz * t;
      for (let k = 0; k < low.length; k++) {
        const [lx, lz] = low[k]!;
        if (Math.hypot(wx - lx, wz - lz) <= lensClearance) return false;
      }
    }
    for (let i = 0; i < walkers.length; i++) {
      if (clash(w, walkers[i]!)) return false;
    }
    return true;
  };

  for (const area of areas) {
    if (!area.headings.length) continue;
    const spread = area.spread ?? 0;
    for (let i = 0; i < area.tries && walkers.length < maxWalkers; i++) {
      const x = area.x0 + random() * (area.x1 - area.x0);
      const z = area.z0 + random() * (area.z1 - area.z0);
      const yaw =
        area.headings[Math.floor(random() * area.headings.length)]! +
        (random() - 0.5) * 2 * spread;
      const pace = Math.floor(random() * paces.length);
      const size = sizeMin + random() * (sizeMax - sizeMin);
      const nearest = gaits.map(() => 50 + random());
      for (let j = 0; j < walkers.length; j++) {
        const o = walkers[j]!;
        const d = Math.hypot(o.x - x, o.z - z);
        if (d < nearest[o.gait]!) nearest[o.gait] = d;
      }
      let gait = 0;
      for (let g = 1; g < nearest.length; g++) {
        if (nearest[g]! > nearest[gait]!) gait = g;
      }
      const w: CrowdWalker = {
        gait,
        pace,
        size,
        x,
        z,
        yaw,
        speed: gaits[gait]!.stride * paces[pace]! * size,
      };
      if (fits(w)) walkers.push(w);
    }
  }
  return walkers;
}

export async function buildCrowd(
  plan: CrowdPlan,
  cast: (file: string) => Promise<Performer>,
  acts: Record<string, ActSpec>,
  opts: BuildCrowdOptions = {},
): Promise<CrowdHandle> {
  const paces = plan.paces ?? DEFAULT_CROWD_PACES;
  const groundAt = plan.groundAt ?? (() => 0);
  const castShadow = opts.castShadow ?? true;
  const receiveShadow = opts.receiveShadow ?? true;
  const reach = new THREE.Sphere(
    new THREE.Vector3(0, opts.boundingCenterY ?? 0.95, 0),
    opts.boundingRadius ?? 1.3,
  );

  const walkers = planCrowd(plan);
  const group = new THREE.Group();
  group.name = opts.name ?? "Crowd";
  const copies = new THREE.Group();
  copies.name = `${group.name} master copies`;
  copies.visible = false;

  const runs: ReturnType<typeof perform>[] = [];
  const bodies: THREE.SkinnedMesh[][][] = [];
  let inProgressBase: Performer | undefined;
  let inProgressPerson: Performer | undefined;
  let placed: { o: THREE.Group; w: CrowdWalker; meshes: THREE.SkinnedMesh[] }[];
  try {
    if (paces.length > 0) {
      for (const { file, act } of plan.gaits) {
        const base = await cast(file);
        inProgressBase = base;
        stripAllMorphs(base);
        dedupActorSkeletons(base);
        const actSpec = acts[act]!;
        let retargetedClip: THREE.AnimationClip | undefined;
        if (!(actSpec.motion instanceof THREE.AnimationClip)) {
          const lib = actSpec.motion;
          const src = actSpec.clip ? lib.clips.find((c) => c.name === actSpec.clip) : lib.clips[0];
          if (src) {
            retargetedClip = motionFor(base, src, lib.source, lib.rig);
          }
        }
        const paceMeshes: THREE.SkinnedMesh[][] = [];
        for (const [i, rate] of paces.entries()) {
          const person: Performer = i === 0 ? base : (cloneSkeleton(base) as Performer);
          if (i === 0) inProgressBase = undefined;
          inProgressPerson = person;
          if (i > 0) {
            dedupActorSkeletons(person);
            cloneRealisticEyes(base, person, { cloneMaterials: false });
          }
          copies.add(person);
          inProgressPerson = undefined;
          const paceSpec: ActSpec = retargetedClip
            ? { ...actSpec, motion: retargetedClip, clip: undefined, rate }
            : { ...actSpec, rate };
          runs.push(
            perform(
              person,
              { [act]: paceSpec },
              [{ t: -i * 0.31, at: [0, 0, 0], act, yaw: 0 }],
              { seed: runs.length, natural: opts.natural },
            ),
          );
          const meshes: THREE.SkinnedMesh[] = [];
          person.traverse((o) => {
            if (o instanceof THREE.SkinnedMesh) meshes.push(o);
          });
          paceMeshes.push(meshes);
        }
        bodies.push(paceMeshes);
      }
    }

    placed = walkers.map((w, i) => {
      const o = new THREE.Group();
      o.name = `${group.name} walker ${i + 1}`;
      o.rotation.y = w.yaw;
      o.scale.setScalar(w.size);
      const meshes: THREE.SkinnedMesh[] = [];
      for (const source of bodies[w.gait]![w.pace]!) {
        const mesh = new THREE.SkinnedMesh(source.geometry, source.material);
        mesh.bind(source.skeleton, source.bindMatrix);
        mesh.bindMode = THREE.DetachedBindMode;
        mesh.applyMatrix4(source.bindMatrix);
        mesh.castShadow = castShadow;
        mesh.receiveShadow = receiveShadow;
        mesh.boundingSphere = reach.clone().applyMatrix4(source.bindMatrixInverse);
        o.add(mesh);
        meshes.push(mesh);
      }
      group.add(o);
      return { o, w, meshes };
    });
  } catch (err) {
    for (const run of runs) run.dispose();
    if (inProgressPerson && inProgressPerson.parent !== copies) {
      copies.add(inProgressPerson);
    }
    if (inProgressBase && inProgressBase.parent !== copies) {
      copies.add(inProgressBase);
    }
    for (const copy of copies.children) {
      disposeRealisticEyesHandle(copy);
    }
    disposePersonClone(copies);
    group.clear();
    copies.clear();
    throw err;
  }

  group.visible = false;
  return {
    group,
    copies,
    walkers,
    warnings: runs.flatMap((r) => r.warnings).filter((w) => !w.includes("walks on the spot")),
    at(t: number | null) {
      group.visible = t !== null;
      if (t === null) return;
      for (let i = 0; i < runs.length; i++) runs[i]!.at(t);
      for (let i = 0; i < placed.length; i++) {
        const { o, w } = placed[i]!;
        const x = w.x + Math.sin(w.yaw) * w.speed * t;
        const z = w.z + Math.cos(w.yaw) * w.speed * t;
        o.position.set(x, groundAt(x, z), z);
      }
    },
    dispose() {
      for (const run of runs) run.dispose();
      for (const copy of copies.children) {
        disposeRealisticEyesHandle(copy);
      }
      disposePersonClone(copies);
      group.clear();
      copies.clear();
    },
  };
}

export interface VatBakedActor {
  readonly geometry: THREE.BufferGeometry;
  readonly poses: THREE.DataTexture;
  readonly actNames: readonly string[];
  readonly framesPerAct: number;
  readonly lasts: Readonly<Record<string, number>>;
  readonly vertexCount: number;
}

export interface BakeVatActorOptions {
  cellSize?: number;
  framesPerAct?: number;
  excludePattern?: RegExp;
  createCanvas?: CreateCanvasFn;
  natural?: boolean;
}

export interface VatCrowdAgent {
  x: number;
  y?: number;
  z: number;
  yaw: number;
  scale?: number;
  act?: string;
  phase?: number;
  speed?: number;
  loop?: boolean;
  color?: THREE.ColorRepresentation;
  stateAt?: (
    t: number,
    out: { x: number; y: number; z: number; yaw: number; scale: number; act: string; phase: number },
  ) => void;
}

export interface VatCrowdOptions {
  name?: string;
  roughness?: number;
  metalness?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  material?: THREE.MeshStandardMaterial;
}

export interface VatCrowdHandle {
  readonly mesh: THREE.InstancedMesh;
  readonly material: THREE.MeshStandardMaterial;
  readonly depthMaterial: THREE.MeshDepthMaterial;
  readonly poses: THREE.DataTexture;
  readonly count: number;
  update(t: number): void;
  dispose(): void;
}

function readMeshVertexColors(
  mesh: THREE.SkinnedMesh,
  createCanvas: CreateCanvasFn,
): (vertexIndex: number) => THREE.Color {
  const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as
    | THREE.MeshStandardMaterial
    | undefined;
  const fallback = mat?.color ? mat.color.clone() : new THREE.Color(1, 1, 1);
  const uv = mesh.geometry.getAttribute("uv");
  const image = mat?.map?.image as
    | (CanvasImageSource & { width?: number; height?: number; data?: Uint8Array | Uint8ClampedArray })
    | undefined;
  if (!uv || !image || !mat?.map || mat.map instanceof THREE.CompressedTexture) {
    return () => fallback.clone();
  }
  const color = new THREE.Color();
  if (image.data instanceof Uint8Array || image.data instanceof Uint8ClampedArray) {
    const w = image.width ?? 0;
    const h = image.height ?? 0;
    if (w <= 0 || h <= 0) return () => fallback.clone();
    return (i: number) => {
      const x = Math.min(w - 1, Math.max(0, Math.floor(uv.getX(i) * w)));
      const v = mat.map!.flipY ? 1 - uv.getY(i) : uv.getY(i);
      const y = Math.min(h - 1, Math.max(0, Math.floor(v * h)));
      const k = (y * w + x) * 4;
      return color.setRGB(
        image.data![k]! / 255,
        image.data![k + 1]! / 255,
        image.data![k + 2]! / 255,
        THREE.SRGBColorSpace,
      );
    };
  }
  const drawable = getCanvasDrawableImage(mat.map);
  if (!drawable) return () => fallback.clone();
  const canvas = createCanvas(256, 256);
  if (!canvas) return () => fallback.clone();
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return () => fallback.clone();
  try {
    (ctx.drawImage as (img: CanvasImageSource, dx: number, dy: number, dw?: number, dh?: number) => void)(
      drawable,
      0,
      0,
      256,
      256,
    );
  } catch {
    return () => fallback.clone();
  }
  const d = ctx.getImageData(0, 0, 256, 256).data;
  return (i: number) => {
    const x = Math.min(255, Math.max(0, Math.floor(uv.getX(i) * 256)));
    const v = mat.map!.flipY ? 1 - uv.getY(i) : uv.getY(i);
    const k = (Math.min(255, Math.max(0, Math.floor(v * 256))) * 256 + x) * 4;
    return color.setRGB(d[k]! / 255, d[k + 1]! / 255, d[k + 2]! / 255, THREE.SRGBColorSpace);
  };
}

function clusterActorMeshes(
  person: THREE.Object3D,
  cellSize: number,
  excludePattern: RegExp,
  createCanvas: CreateCanvasFn,
) {
  const meshes: THREE.SkinnedMesh[] = [];
  person.traverse((o) => {
    if (!(o instanceof THREE.SkinnedMesh)) return;
    const mat = Array.isArray(o.material) ? o.material[0] : o.material;
    if (mat && excludePattern.test(mat.name)) return;
    meshes.push(o);
  });

  const groups = new Map<string, number>();
  const members: { mesh: number; i: number }[][] = [];
  const tint: THREE.Color[] = [];
  const index: number[] = [];
  const p = new THREE.Vector3();

  const boneSide = (mesh: THREE.SkinnedMesh, i: number) => {
    const si = mesh.geometry.getAttribute("skinIndex");
    const sw = mesh.geometry.getAttribute("skinWeight");
    if (!si || !sw || !mesh.skeleton?.bones.length) return "C";
    let best = 0;
    for (let k = 1; k < 4; k++) {
      if (sw.getComponent(i, k) > sw.getComponent(i, best)) best = k;
    }
    const name = mesh.skeleton.bones[si.getComponent(i, best)]?.name ?? "";
    return /Left/.test(name) ? "L" : /Right/.test(name) ? "R" : "C";
  };

  const personInv = new THREE.Matrix4().copy(person.matrixWorld).invert();
  const toPersonList = meshes.map(() => new THREE.Matrix4());

  meshes.forEach((mesh, n) => {
    mesh.skeleton.update();
    const at = mesh.geometry.getAttribute("position");
    if (!at || at.count === 0) return;
    const toPerson = toPersonList[n]!.copy(personInv).multiply(mesh.matrixWorld);
    const colourAt = readMeshVertexColors(mesh, createCanvas);
    const id = new Uint32Array(at.count);
    for (let i = 0; i < at.count; i++) {
      mesh.getVertexPosition(i, p).applyMatrix4(toPerson);
      const side = boneSide(mesh, i);
      const key = `${n}|${side}|${Math.round(p.x / cellSize)}|${Math.round(p.y / cellSize)}|${Math.round(p.z / cellSize)}`;
      let g = groups.get(key);
      if (g === undefined) {
        g = members.length;
        groups.set(key, g);
        members.push([]);
        tint.push(new THREE.Color(0, 0, 0));
      }
      members[g]!.push({ mesh: n, i });
      tint[g]!.add(colourAt(i));
      id[i] = g;
    }
    const tri = mesh.geometry.index;
    const triLen = tri ? tri.count : at.count;
    for (let k = 0; k + 2 < triLen; k += 3) {
      const a = id[tri ? tri.getX(k) : k]!;
      const b = id[tri ? tri.getX(k + 1) : k + 1]!;
      const c = id[tri ? tri.getX(k + 2) : k + 2]!;
      if (a !== b && b !== c && a !== c) index.push(a, b, c);
    }
  });

  for (let g = 0; g < members.length; g++) {
    tint[g]!.multiplyScalar(1 / members[g]!.length);
  }
  const shape = new THREE.BufferGeometry();
  shape.setAttribute("position", new THREE.BufferAttribute(new Float32Array(members.length * 3), 3));
  shape.setIndex(index);

  return {
    count: members.length,
    index,
    tint,
    pose(out: Float32Array, offset: number, lit: number) {
      if (members.length === 0) return;
      const at = shape.getAttribute("position");
      person.updateMatrixWorld(true);
      personInv.copy(person.matrixWorld).invert();
      for (let m = 0; m < meshes.length; m++) {
        meshes[m]!.skeleton.update();
        toPersonList[m]!.copy(personInv).multiply(meshes[m]!.matrixWorld);
      }
      const sum = new THREE.Vector3();
      for (let g = 0; g < members.length; g++) {
        const list = members[g]!;
        sum.set(0, 0, 0);
        const step = Math.max(1, Math.floor(list.length / 6));
        let n = 0;
        for (let k = 0; k < list.length; k += step, n++) {
          const entry = list[k]!;
          sum.add(
            meshes[entry.mesh]!
              .getVertexPosition(entry.i, p)
              .applyMatrix4(toPersonList[entry.mesh]!),
          );
        }
        sum.multiplyScalar(1 / Math.max(1, n));
        out.set([sum.x, sum.y, sum.z, 1], (offset + g) * 4);
        at.setXYZ(g, sum.x, sum.y, sum.z);
      }
      shape.computeVertexNormals();
      const norm = shape.getAttribute("normal");
      for (let g = 0; g < members.length; g++) {
        out.set([norm.getX(g), norm.getY(g), norm.getZ(g), 0], (lit + g) * 4);
      }
    },
    dispose() {
      shape.dispose();
    },
  };
}

export function bakeVatActor(
  person: THREE.Object3D,
  acts: Record<string, ActSpec | THREE.AnimationClip>,
  opts: BakeVatActorOptions = {},
): VatBakedActor {
  const actEntries = Object.entries(acts);
  if (!actEntries.length) {
    throw new Error("bakeVatActor: expected at least one act");
  }
  const cellSize = opts.cellSize ?? 0.045;
  const framesPerAct = Math.max(2, Math.round(opts.framesPerAct ?? 10));
  const excludePattern = opts.excludePattern ?? /opacity/;
  const createCanvas = opts.createCanvas ?? createDefaultCanvas;

  person.updateMatrixWorld(true);
  const clustered = clusterActorMeshes(person, cellSize, excludePattern, createCanvas);
  let poses: THREE.DataTexture | null = null;
  let geometry: THREE.BufferGeometry | null = null;
  let succeeded = false;
  try {
    if (clustered.count === 0) {
      throw new Error(`bakeVatActor: ${person.name || "actor"} has no skinned vertices to bake`);
    }

    const rows = actEntries.length * framesPerAct;
    const data = new Float32Array(clustered.count * rows * 2 * 4);
    const lasts: Record<string, number> = {};
    const actNames = actEntries.map(([name]) => name);

    const normalizedActs: Record<string, ActSpec> = {};
    for (const [name, spec] of actEntries) {
      const act = spec instanceof THREE.AnimationClip ? { motion: spec } : spec;
      normalizedActs[name] = { ...act, blink: false };
    }

    for (let a = 0; a < actEntries.length; a++) {
      const name = actNames[a]!;
      const play = perform(
        person,
        { [name]: normalizedActs[name]! },
        [{ t: 0, at: [0, 0], act: name }],
        { seed: 0, natural: opts.natural },
      );
      try {
        const full = Math.max(1e-4, play.facts[name]!.duration);
        lasts[name] = full;
        for (let k = 0; k < framesPerAct; k++) {
          play.at((k / framesPerAct) * full);
          person.position.set(0, 0, 0);
          person.rotation.set(0, 0, 0);
          clustered.pose(
            data,
            (a * framesPerAct + k) * clustered.count,
            (rows + a * framesPerAct + k) * clustered.count,
          );
        }
      } finally {
        play.dispose();
      }
    }

    poses = new THREE.DataTexture(
      data,
      clustered.count,
      rows * 2,
      THREE.RGBAFormat,
      THREE.FloatType,
    );
    poses.minFilter = THREE.NearestFilter;
    poses.magFilter = THREE.NearestFilter;
    poses.generateMipmaps = false;
    poses.needsUpdate = true;

    geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(clustered.count * 3), 3));
    const normal = new Float32Array(clustered.count * 3);
    const colour = new Float32Array(clustered.count * 3);
    for (let i = 0; i < clustered.count; i++) {
      clustered.tint[i]!.toArray(colour, i * 3);
      normal[i * 3 + 1] = 1;
    }
    geometry.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(colour, 3));
    geometry.setIndex(clustered.index);
    succeeded = true;

    return {
      geometry,
      poses,
      actNames,
      framesPerAct,
      lasts,
      vertexCount: clustered.count,
    };
  } finally {
    clustered.dispose();
    if (!succeeded) {
      poses?.dispose();
      geometry?.dispose();
    }
  }
}

const VAT_READ_POSE = `
uniform sampler2D tPoses;
attribute vec2 aPose;
vec3 raVatPoseAt(int from) {
  return mix(
    texelFetch(tPoses, ivec2(gl_VertexID, from + int(floor(aPose.x))), 0).xyz,
    texelFetch(tPoses, ivec2(gl_VertexID, from + int(floor(aPose.y))), 0).xyz,
    fract(aPose.x)
  );
}
`;

function attachVatHook(
  material: THREE.Material,
  poses: THREE.DataTexture,
  normalOffsetRows: number,
  lit: boolean,
): () => void {
  const uniforms = {
    tPoses: { value: poses },
    uVatNormalOffsetRows: { value: normalOffsetRows },
  };
  return attachMaterialShaderHook(
    material,
    lit ? "real-actor-vat-lit" : "real-actor-vat-depth",
    `ra-vat-v1:${lit ? 1 : 0}`,
    (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          `#include <common>\nuniform float uVatNormalOffsetRows;\n${VAT_READ_POSE}`,
        )
        .replace("#include <begin_vertex>", "vec3 transformed = raVatPoseAt(0);");
      if (lit) {
        shader.vertexShader = shader.vertexShader.replace(
          "#include <beginnormal_vertex>",
          "vec3 objectNormal = raVatPoseAt(int(uVatNormalOffsetRows));",
        );
      }
    },
  );
}

export function createVatCrowd(
  baked: VatBakedActor,
  agents: readonly VatCrowdAgent[],
  opts: VatCrowdOptions = {},
): VatCrowdHandle {
  const count = agents.length;
  const g = baked.geometry.clone();
  stripSharedUserData(g);
  let material: THREE.MeshStandardMaterial | undefined;
  let detachMain: (() => void) | undefined;
  let depthMaterial: THREE.MeshDepthMaterial | undefined;
  let detachDepth: (() => void) | undefined;
  let mesh: THREE.InstancedMesh | undefined;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    detachMain?.();
    detachDepth?.();
    mesh?.removeFromParent();
    mesh?.dispose();
    g.dispose();
    material?.dispose();
    depthMaterial?.dispose();
  };

  try {
    const poseAttr = new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2);
    poseAttr.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute("aPose", poseAttr);

    material = opts.material
      ? opts.material.clone()
      : new THREE.MeshStandardMaterial({
          name: opts.name ? `${opts.name} cloth` : "VAT crowd cloth",
          vertexColors: Boolean(g.getAttribute("color")),
          roughness: opts.roughness ?? 0.85,
          metalness: opts.metalness ?? 0,
        });
    if (opts.material) stripSharedUserData(material);

    const normalOffsetRows = baked.actNames.length * baked.framesPerAct;
    detachMain = attachVatHook(material, baked.poses, normalOffsetRows, true);

    depthMaterial = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
    });
    detachDepth = attachVatHook(depthMaterial, baked.poses, normalOffsetRows, false);

    const instanced = new THREE.InstancedMesh(g, material, count);
    mesh = instanced;
    instanced.name = opts.name ?? "VAT Crowd";
    instanced.customDepthMaterial = depthMaterial;
    instanced.castShadow = opts.castShadow ?? true;
    instanced.receiveShadow = opts.receiveShadow ?? true;
    instanced.frustumCulled = false;

    const tint = new THREE.Color();
    let anyColor = false;
    for (let i = 0; i < count; i++) {
      const ag = agents[i]!;
      if (ag.color !== undefined) {
        instanced.setColorAt(i, tint.set(ag.color));
        anyColor = true;
      }
    }
    if (anyColor && instanced.instanceColor) {
      instanced.instanceColor.needsUpdate = true;
    }

    const actIndexMap = new Map<string, number>();
    baked.actNames.forEach((n, idx) => actIndexMap.set(n, idx));

    const m = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const scl = new THREE.Vector3();
    const stateOut = { x: 0, y: 0, z: 0, yaw: 0, scale: 1, act: baked.actNames[0]!, phase: 0 };

    const update = (t: number) => {
      const frames = baked.framesPerAct;
      for (let i = 0; i < count; i++) {
        const ag = agents[i]!;
        let x = ag.x;
        let y = ag.y ?? 0;
        let z = ag.z;
        let yaw = ag.yaw;
        let scale = ag.scale ?? 1;
        let act = ag.act ?? baked.actNames[0]!;
        let phase: number;
        if (ag.stateAt) {
          stateOut.x = x;
          stateOut.y = y;
          stateOut.z = z;
          stateOut.yaw = yaw;
          stateOut.scale = scale;
          stateOut.act = act;
          stateOut.phase = ag.phase ?? 0;
          ag.stateAt(t, stateOut);
          x = stateOut.x;
          y = stateOut.y;
          z = stateOut.z;
          yaw = stateOut.yaw;
          scale = stateOut.scale;
          act = stateOut.act;
          phase = stateOut.phase;
        } else {
          const dur = Math.max(1e-4, baked.lasts[act] ?? 1);
          const speed = ag.speed ?? 0;
          if (speed !== 0) {
            x += Math.sin(yaw) * speed * t;
            z += Math.cos(yaw) * speed * t;
          }
          const turns = (t + (ag.phase ?? 0)) / dur;
          const wrapped = THREE.MathUtils.euclideanModulo(turns, 1);
          const pingpong = Math.abs(THREE.MathUtils.euclideanModulo(turns * 0.5, 1) * 2 - 1);
          phase = (ag.loop ?? true) ? wrapped : pingpong * ((frames - 1.001) / frames);
        }

        const actIdx = actIndexMap.get(act) ?? 0;
        const row = actIdx * frames;
        const k = THREE.MathUtils.clamp(phase, 0, 1) * frames;
        const f0 = Math.floor(k) % frames;
        const f1 = (f0 + 1) % frames;
        const frac = Math.min(k - Math.floor(k), 0.999);
        poseAttr.setXY(i, row + f0 + frac, row + f1);
        instanced.setMatrixAt(
          i,
          m.compose(pos.set(x, y, z), q.setFromAxisAngle(up, yaw), scl.setScalar(scale)),
        );
      }
      instanced.instanceMatrix.needsUpdate = true;
      poseAttr.needsUpdate = true;
    };

    update(0);

    const posed = baked.poses.image.data as Float32Array;
    const poseBounds = new THREE.Box3();
    for (let i = 0, n = (baked.poses.image.height / 2) * baked.vertexCount; i < n; i++) {
      poseBounds.expandByPoint(pos.fromArray(posed, i * 4));
    }
    const next = new THREE.Vector3();
    const getInstanceVertexPosition = (instance: number, vertex: number, target: THREE.Vector3) => {
      const first = poseAttr.getX(instance);
      const atRow = (row: number) => (Math.floor(row) * baked.vertexCount + vertex) * 4;
      target.fromArray(posed, atRow(first));
      return target.lerp(next.fromArray(posed, atRow(poseAttr.getY(instance))), first - Math.floor(first));
    };
    Object.assign(instanced, { poseBounds, getInstanceVertexPosition });

    return {
      mesh: instanced,
      material,
      depthMaterial,
      poses: baked.poses,
      count,
      update,
      dispose,
    };
  } catch (err) {
    dispose();
    throw err;
  }
}
