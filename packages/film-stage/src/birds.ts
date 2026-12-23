import * as THREE from "three";

import { loadModel, standModel } from "./assets";
import { createCanvas } from "./canvas";
import { addMaterialHook, removeMaterialHook } from "./material-hooks";
import { markUnderwater } from "./nature";
import { mulberry32 } from "./random";

export const BIRD_ASSETS = {
  crow: {
    kind: "animal",
    path: "models/crow.glb",
    title: "Crow",
    author: "zixisun02",
    url: "https://sketchfab.com/3d-models/crow-45a169ef98804f06a9b7a4af1a04d6f9",
    license: "Creative Commons Attribution",
    licenseUrl: "http://creativecommons.org/licenses/by/4.0/",
  },
  flyingCrow: {
    kind: "animal",
    path: "models/bird-crow.glb",
    title: "Bird CROW",
    author: "MAXDESIGN-3D",
    url: "https://sketchfab.com/3d-models/bird-crow-e008aaf89caf4958a3a34c54b40652bb",
    license: "Creative Commons Attribution",
    licenseUrl: "http://creativecommons.org/licenses/by/4.0/",
  },
  greatEgret: {
    kind: "animal",
    path: "models/great-egret.glb",
    title: "Great egret",
    author: "Fayer Wildlife 3D",
    url: "https://sketchfab.com/3d-models/great-egret-90724aa379644f95bc1542b565232fa1",
    license: "Creative Commons Attribution",
    licenseUrl: "http://creativecommons.org/licenses/by/4.0/",
  },
} as const;

function resolveBirdUrl(path: string, assetsBase?: string, explicitUrl?: string): string {
  if (explicitUrl) return explicitUrl;
  if (!assetsBase) return path;
  const base = assetsBase.replace(/\/+$/, "");
  return base ? `${base}/${path.replace(/^\/+/, "")}` : path;
}

function isSharedResource(
  resource: { userData?: Record<string, unknown> } | null | undefined,
): boolean {
  const ud = resource?.userData;
  return Boolean(ud?.shared || ud?.cached || ud?.isPersistent);
}

function disposeUnsharedResources(
  roots: readonly THREE.Object3D[],
  opts?: {
    skipGeometries?: ReadonlySet<THREE.BufferGeometry>;
    skipMaterials?: ReadonlySet<THREE.Material>;
    skipTextures?: ReadonlySet<THREE.Texture>;
    skipSkeletons?: ReadonlySet<THREE.Skeleton>;
  },
): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const skeletons = new Set<THREE.Skeleton>();

  const visitTexture = (tex: THREE.Texture) => {
    if (!isSharedResource(tex) && !opts?.skipTextures?.has(tex)) {
      textures.add(tex);
    }
  };

  for (const root of roots) {
    root.traverse((o) => {
      if (o instanceof THREE.SkinnedMesh && o.skeleton && !opts?.skipSkeletons?.has(o.skeleton)) {
        skeletons.add(o.skeleton);
      }
      const withGeo = o as THREE.Object3D & { geometry?: THREE.BufferGeometry };
      if (
        withGeo.geometry &&
        !isSharedResource(withGeo.geometry) &&
        !opts?.skipGeometries?.has(withGeo.geometry)
      ) {
        geometries.add(withGeo.geometry);
      }
      const withMat = o as THREE.Object3D & { material?: THREE.Material | THREE.Material[] };
      if (!withMat.material) return;
      for (const mat of Array.isArray(withMat.material) ? withMat.material : [withMat.material]) {
        if (!mat) continue;
        if (!isSharedResource(mat) && !opts?.skipMaterials?.has(mat)) {
          materials.add(mat);
        }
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
  }

  for (const skel of skeletons) skel.dispose();
  for (const geo of geometries) geo.dispose();
  for (const tex of textures) tex.dispose();
  for (const mat of materials) mat.dispose();
}

function applyBlackFeathers(m: THREE.MeshStandardMaterial, tracked: Set<THREE.Material>): void {
  if (!tracked.has(m)) {
    tracked.add(m);
    addMaterialHook(m, {
      id: "black-feathers",
      key: "film-stage-black-feathers",
      onBeforeCompile(shader) {
        if (!shader.fragmentShader.includes("#include <map_fragment>")) return;
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <map_fragment>",
          "#include <map_fragment>\n{ float l = min(dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15)), 0.35); diffuseColor.rgb = vec3(0.84, 0.93, 1.14) * (0.012 + pow(l, 1.45) * 1.7); }",
        );
      },
    });
  }
  m.roughness = 0.36;
}

export interface StandingCrowsOptions {
  count?: number;
  assetsBase?: string;
  url?: string;
  scale?: number;
  underwater?: boolean;
}

export interface StandingCrowEntry {
  group: THREE.Group;
  pose: (x: number, y: number, z: number, yaw: number, t: number, size?: number) => void;
}

export type StandingCrowHandle = StandingCrowEntry;

export interface StandingCrowsHandle {
  group: THREE.Group;
  crows: StandingCrowEntry[];
  dispose: () => void;
}

export async function createStandingCrows(
  opts: StandingCrowsOptions = {},
): Promise<StandingCrowsHandle> {
  const count = Math.max(1, Math.round(opts.count ?? 2));
  const scaleFactor = opts.scale ?? 0.23;
  const url = resolveBirdUrl(BIRD_ASSETS.crow.path, opts.assetsBase, opts.url);
  const bird = await loadModel(url, "Crow");
  const hooked = new Set<THREE.Material>();
  const group = new THREE.Group();
  group.name = "Standing crows";

  try {
    bird.traverse((o) => {
      if (o instanceof THREE.Mesh && o.material) {
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
          if (m instanceof THREE.MeshStandardMaterial) applyBlackFeathers(m, hooked);
        }
      }
    });

    const crows: StandingCrowEntry[] = Array.from({ length: count }, (_, i) => {
      const body = bird.clone();
      body.scale.multiplyScalar(scaleFactor);
      const tilt = new THREE.Group();
      tilt.add(body);
      const box = new THREE.Box3().setFromObject(body);
      if (!box.isEmpty()) body.position.y -= box.min.y;
      const crowGroup = new THREE.Group();
      crowGroup.name = `Crow ${i + 1}`;
      crowGroup.add(tilt);
      crowGroup.traverse((o) => {
        if (o instanceof THREE.Mesh) o.castShadow = o.receiveShadow = true;
      });
      if (opts.underwater !== false) markUnderwater(crowGroup);
      group.add(crowGroup);
      return {
        group: crowGroup,
        pose(x: number, y: number, z: number, yaw: number, t: number, size = 1) {
          const beat = t * 1.35 + i * 0.37;
          const peck = THREE.MathUtils.smoothstep(Math.sin(beat * 2.1), 0.55, 0.95);
          const hop = Math.max(0, Math.sin(beat * 5.2)) * 0.02 * (1 - peck);
          crowGroup.visible = size > 0.01;
          crowGroup.position.set(x, y + hop, z);
          crowGroup.rotation.y = yaw + 0.25 * Math.sin(beat * 1.3);
          crowGroup.scale.setScalar(Math.max(size, 0.01));
          tilt.rotation.x = 0.06 * Math.sin(beat * 3.1) + peck * 0.62;
        },
      };
    });

    let disposed = false;
    return {
      group,
      crows,
      dispose() {
        if (disposed) return;
        disposed = true;
        group.removeFromParent();
        for (const c of crows) c.group.removeFromParent();
        for (const m of hooked) removeMaterialHook(m, "black-feathers");
        disposeUnsharedResources([group, bird]);
      },
    };
  } catch (err) {
    group.removeFromParent();
    for (const m of hooked) removeMaterialHook(m, "black-feathers");
    disposeUnsharedResources([group, bird]);
    throw err;
  }
}

export interface FlyingCrowOptions {
  assetsBase?: string;
  url?: string;
  height?: number;
}

export interface FlyingCrowHandle {
  group: THREE.Group;
  clip: THREE.AnimationClip | undefined;
  flap: (t: number) => void;
  update: (t: number) => void;
  dispose: () => void;
}

export async function createFlyingCrow(opts: FlyingCrowOptions = {}): Promise<FlyingCrowHandle> {
  const url = resolveBirdUrl(BIRD_ASSETS.flyingCrow.path, opts.assetsBase, opts.url);
  const bird = await loadModel(url, "Flying crow");
  const group = new THREE.Group();
  group.name = "Flying crow";
  const hooked = new Set<THREE.Material>();
  let mixer: THREE.AnimationMixer | null = null;

  try {
    const stood = standModel(bird, opts.height ?? 0.33);
    group.add(stood);

    group.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || !o.material) return;
      o.castShadow = true;
      o.frustumCulled = false;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (m instanceof THREE.MeshStandardMaterial) {
          applyBlackFeathers(m, hooked);
          if (m.transparent) {
            m.transparent = false;
            m.alphaTest = 0.12;
            m.side = THREE.DoubleSide;
            m.needsUpdate = true;
          }
        }
      }
    });

    mixer = new THREE.AnimationMixer(bird);
    const clip = bird.animations[0];
    if (clip) mixer.clipAction(clip).play();

    let disposed = false;
    const flap = (t: number) => {
      if (disposed || !clip || !(clip.duration > 0)) return;
      mixer!.setTime(THREE.MathUtils.euclideanModulo(Number.isFinite(t) ? t : 0, clip.duration));
    };

    return {
      group,
      clip,
      flap,
      update: flap,
      dispose() {
        if (disposed) return;
        disposed = true;
        mixer?.stopAllAction();
        mixer?.uncacheRoot(bird);
        group.removeFromParent();
        for (const m of hooked) removeMaterialHook(m, "black-feathers");
        disposeUnsharedResources([group, bird]);
      },
    };
  } catch (err) {
    mixer?.stopAllAction();
    mixer?.uncacheRoot(bird);
    group.removeFromParent();
    for (const m of hooked) removeMaterialHook(m, "black-feathers");
    disposeUnsharedResources([group, bird]);
    throw err;
  }
}

export interface EgretSpot {
  x: number;
  z: number;
  yaw: number;
  tall: number;
}

export interface EgretsOptions {
  spots: readonly EgretSpot[];
  groundAt: (x: number, z: number) => number;
  assetsBase?: string;
  url?: string;
  underwater?: boolean;
  name?: string;
}

export interface EgretsHandle {
  group: THREE.Group;
  dispose: () => void;
}

function createFootShadeMaterial(): {
  material: THREE.MeshBasicMaterial;
  texture: THREE.CanvasTexture;
} {
  const canvas = createCanvas(64, 64);
  const g = canvas.getContext("2d");
  if (g) {
    const fade = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    fade.addColorStop(0, "rgba(0,0,0,0.6)");
    fade.addColorStop(0.45, "rgba(0,0,0,0.3)");
    fade.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = fade;
    g.fillRect(0, 0, 64, 64);
  }
  const texture = new THREE.CanvasTexture(canvas as unknown as HTMLCanvasElement);
  texture.needsUpdate = true;
  const material = new THREE.MeshBasicMaterial({
    name: "Foot shade",
    map: texture,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  return { material, texture };
}

export async function createEgrets(opts: EgretsOptions): Promise<EgretsHandle> {
  const url = resolveBirdUrl(BIRD_ASSETS.greatEgret.path, opts.assetsBase, opts.url);
  const source = await loadModel(url, "Egret");
  const plumage = new Set<THREE.Material>();
  const hookedPlumage = new Set<THREE.Material>();
  const flock = new THREE.Group();
  flock.name = opts.name ?? "Egrets";
  let shadeMat: THREE.MeshBasicMaterial | null = null;
  let shadeTex: THREE.CanvasTexture | null = null;
  let shadeGeo: THREE.BufferGeometry | null = null;

  const cleanup = () => {
    flock.removeFromParent();
    for (const m of hookedPlumage) removeMaterialHook(m, "white-plumage");
    shadeGeo?.dispose();
    shadeMat?.dispose();
    shadeTex?.dispose();
    disposeUnsharedResources([flock, source], {
      skipGeometries: shadeGeo ? new Set([shadeGeo]) : undefined,
      skipMaterials: shadeMat ? new Set([shadeMat]) : undefined,
      skipTextures: shadeTex ? new Set([shadeTex]) : undefined,
    });
  };

  try {
    source.traverse((o) => {
      if (o instanceof THREE.Mesh && o.material) {
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) plumage.add(m);
      }
    });
    for (const material of plumage) {
      addMaterialHook(material, {
        id: "white-plumage",
        key: "film-stage-white-plumage",
        onBeforeCompile(shader) {
          if (!shader.vertexShader.includes("#include <begin_vertex>")) return;
          if (!shader.fragmentShader.includes("#include <map_fragment>")) return;
          shader.vertexShader = shader.vertexShader
            .replace("#include <common>", "#include <common>\nvarying float vTall;")
            .replace("#include <begin_vertex>", "#include <begin_vertex>\nvTall = position.y;");
          shader.fragmentShader = shader.fragmentShader
            .replace("#include <common>", "#include <common>\nvarying float vTall;")
            .replace(
              "#include <map_fragment>",
              "#include <map_fragment>\n{ float body = smoothstep(0.78, 0.86, vTall) * (1.0 - smoothstep(1.5, 1.6, vTall)); diffuseColor.rgb = mix(diffuseColor.rgb, max(diffuseColor.rgb, vec3(0.62, 0.62, 0.6)), body); }",
            );
        },
      });
      hookedPlumage.add(material);
    }

    const shade = createFootShadeMaterial();
    shadeMat = shade.material;
    shadeTex = shade.texture;
    shadeGeo = new THREE.PlaneGeometry(0.42, 0.34).rotateX(-Math.PI / 2);

    for (const s of opts.spots) {
      const bird = standModel(source.clone(), s.tall);
      bird.position.set(s.x, opts.groundAt(s.x, s.z) - 0.01, s.z);
      bird.rotation.y = s.yaw;
      const dim = new THREE.Mesh(shadeGeo, shadeMat);
      dim.position.copy(bird.position);
      dim.position.y += 0.02;
      flock.add(bird, dim);
    }
    flock.traverse((o) => {
      if (o instanceof THREE.Mesh) o.castShadow = o.receiveShadow = o.material !== shadeMat;
    });
    if (opts.underwater !== false) markUnderwater(flock);
  } catch (err) {
    cleanup();
    throw err;
  }

  let disposed = false;
  return {
    group: flock,
    dispose() {
      if (disposed) return;
      disposed = true;
      cleanup();
    },
  };
}

export interface DistantBirdFlockOptions {
  count?: number;
  seed?: number;
  origin?: readonly [number, number, number];
  speed?: readonly [number, number, number];
  color?: THREE.ColorRepresentation;
  yaw?: number;
  name?: string;
}

export interface DistantBirdFlockHandle {
  group: THREE.Group;
  update: (t: number) => void;
  fly: (t: number) => void;
  dispose: () => void;
}

export const ANIMALS = { createDistantBirdFlock: "Distant bird flock" };

export function createDistantBirdFlock(
  opts: DistantBirdFlockOptions = {},
): DistantBirdFlockHandle {
  const count = Math.max(1, Math.round(opts.count ?? 6));
  const origin = opts.origin ?? [-46, 21, -62];
  const speed = opts.speed ?? [1.2, 0, 0.4];
  const yaw = opts.yaw ?? 1.25;

  const group = new THREE.Group();
  group.name = opts.name ?? "Distant birds";
  const feather = new THREE.MeshStandardMaterial({
    name: "Distant feathers",
    color: opts.color ?? "#3b3d40",
    roughness: 0.8,
    side: THREE.DoubleSide,
  });
  const wing = new THREE.BufferGeometry();
  wing.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      [0, 0, 0.11, 0, 0, -0.12, 0.36, 0.05, -0.02, 0.36, 0.05, 0.12, 0.74, 0, -0.12],
      3,
    ),
  );
  wing.setIndex([0, 1, 2, 0, 2, 3, 3, 2, 4]);
  wing.computeVertexNormals();
  const trunk = new THREE.SphereGeometry(1, 8, 6).scale(0.07, 0.06, 0.32);

  const next = mulberry32(opts.seed ?? 52);
  const flock = Array.from({ length: count }, (_, i) => {
    const bird = new THREE.Group();
    const left = new THREE.Mesh(wing, feather);
    const right = new THREE.Mesh(wing, feather);
    left.scale.x = -1;
    bird.add(new THREE.Mesh(trunk, feather), left, right);
    group.add(bird);
    return {
      bird,
      left,
      right,
      side: (i % 2 ? 1 : -1) * Math.ceil(i / 2),
      slip: next(),
      beat: THREE.MathUtils.lerp(7.5, 9.5, next()),
      phase: next() * 6,
    };
  });

  let disposed = false;
  const update = (t: number) => {
    if (disposed) return;
    const safeT = Number.isFinite(t) ? t : 0;
    for (const { bird, left, right, side, slip, beat, phase } of flock) {
      const flap = 0.15 + 0.6 * Math.sin(safeT * beat + phase);
      bird.position.set(
        origin[0] + safeT * speed[0] + Math.abs(side) * -2.1 + slip,
        origin[1] + safeT * speed[1] + slip * 1.6 + 0.12 * Math.sin(safeT * beat + phase + 1.5),
        origin[2] + side * 2.3 + safeT * speed[2],
      );
      bird.rotation.y = yaw;
      right.rotation.z = flap;
      left.rotation.z = -flap;
    }
  };
  update(0);

  return {
    group,
    update,
    fly: update,
    dispose() {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      wing.dispose();
      trunk.dispose();
      feather.dispose();
    },
  };
}
