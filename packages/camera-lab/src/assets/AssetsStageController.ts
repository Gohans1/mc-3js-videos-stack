import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import {
  attachStageMouseLook,
  createStageFlight,
  createStageGround,
  FLY_SPEED,
  type MoveMode,
  prefersTouchOrbit,
  STAGE_FOV,
  vectorTelemetry,
} from "../engine/stageFlight";
import { disposeLoadedAsset, loadAssetById } from "./assetsLoader";
import { ASSET_BY_ID, buildAssetImportSnippet, DEFAULT_ASSET_ID } from "./catalog";
import type {
  AssetAnglePreset,
  AssetMeta,
  AssetsStageControllerApi,
  AssetTelemetry,
  LoadedAsset,
  StageDomainContext,
} from "./types";

interface SavedFogState {
  fog: THREE.Fog;
  near: number;
  far: number;
}

interface SavedKeyLightState {
  light: THREE.DirectionalLight;
  position: THREE.Vector3;
  targetPosition: THREE.Vector3;
  direction: THREE.Vector3;
  left: number;
  right: number;
  top: number;
  bottom: number;
  near: number;
  far: number;
  normalBias: number;
  bias: number;
}

interface CachedAssetEntry {
  loaded: LoadedAsset;
  meshCount: number;
  boundsMeters: [number, number, number];
  boundsCenter: THREE.Vector3;
  boundsRadius: number;
  wrapperOffset: THREE.Vector3;
}

const DEG2RAD = Math.PI / 180;
const MAX_CACHED_ASSETS = 8;
const BATCH_BUDGET_MS = 5;

let propTexturesWarmed = false;

const NON_SHADOW_ANIM_ASSETS = new Set([
  "set-executive-office",
  "set-police-station",
  "set-tenement-corridor",
  "set-apartment-room",
  "set-construction-site",
  "set-farm",
  "set-savanna-enclosure",
  "set-savanna-plains",
  "set-living-room-home",
  "set-forest-clearing",
  "set-tropical-beach",
  "set-mangrove-river",
  "set-science-lab",
  "tech-smartphone",
  "street-traffic-signal",
  "docs-open-book",
  "outdoor-candles",
  "outdoor-campfire",
  "outdoor-swamp-log",
]);

const DYNAMIC_NODE_NAME_RE =
  /(Ceiling|Roof|Lights|CurtainWall|WallClock|StationClock|Clock|ServiceBell|MastFlag|Curtains|PaperBurst|Excavator|SlidingDoorActiveLeaf|Glint|Hearts|Campfire|FlyingSaucer)/i;

const STREAM_CUTAWAY_NAMES = [
  "Ceiling",
  "Hallway ceiling",
  "CeilingServices",
  "CeilingLight",
  "HouseRoof",
] as const;

const configureEmbeddedShadows = (root: THREE.Object3D, forceUpdate: boolean): void => {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Light) || !obj.castShadow) return;
    const withShadow = obj as THREE.Light & {
      shadow?: { autoUpdate?: boolean; needsUpdate?: boolean };
    };
    if (!withShadow.shadow) return;
    withShadow.shadow.autoUpdate = false;
    if (forceUpdate) {
      withShadow.shadow.needsUpdate = true;
    }
  });
};

const applyStreamCutaway = (root: THREE.Object3D, cutaway: boolean): void => {
  if (!cutaway) return;
  for (const name of STREAM_CUTAWAY_NAMES) {
    const node = root.getObjectByName(name);
    if (node) node.visible = false;
  }
};

const findShadowKeyLight = (scene: THREE.Scene): THREE.DirectionalLight | null => {
  for (const child of scene.children) {
    if (child instanceof THREE.DirectionalLight && child.castShadow) {
      return child;
    }
  }
  return null;
};

const roundMeters = (value: number): number => Math.round(value * 100) / 100;

const countMeshes = (root: THREE.Object3D): number => {
  let count = 0;
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      count += 1;
    }
  });
  return count;
};

const isMarkedSharedGeo = (geo: THREE.BufferGeometry): boolean => {
  const ud = geo.userData;
  return Boolean(ud && (ud.shared === true || ud.cached === true || ud.isPersistent === true));
};

const yieldOneFrame = (): Promise<void> =>
  typeof requestAnimationFrame === "function"
    ? new Promise((resolve) => requestAnimationFrame(() => resolve()))
    : Promise.resolve();

interface StaticBatchBucket {
  material: THREE.Material;
  castShadow: boolean;
  receiveShadow: boolean;
  hasNormal: boolean;
  hasUv: boolean;
  hasColor: boolean;
  meshes: THREE.Mesh[];
}

function collectStaticBuckets(
  root: THREE.Object3D,
  freezeWholeTree: boolean,
  dynamicRoots?: readonly THREE.Object3D[],
): {
  rootInv: THREE.Matrix4;
  buckets: StaticBatchBucket[];
  geoRefCounts: Map<THREE.BufferGeometry, number>;
} {
  root.updateMatrixWorld(true);
  const rootInv = root.matrixWorld.clone().invert();
  const buckets = new Map<string, StaticBatchBucket>();
  const geoRefCounts = new Map<THREE.BufferGeometry, number>();
  const dynamicSet = dynamicRoots?.length ? new Set<THREE.Object3D>(dynamicRoots) : null;

  const visit = (obj: THREE.Object3D, insideDynamic: boolean): void => {
    if (obj instanceof THREE.Mesh && obj.geometry) {
      geoRefCounts.set(obj.geometry, (geoRefCounts.get(obj.geometry) ?? 0) + 1);
    }

    const isDynamic =
      insideDynamic ||
      !obj.visible ||
      Boolean(dynamicSet?.has(obj)) ||
      (!freezeWholeTree && DYNAMIC_NODE_NAME_RE.test(obj.name || "")) ||
      obj.userData?.borrowedResources === true;

    if (!isDynamic) {
      obj.matrixAutoUpdate = false;
      obj.updateMatrix();
    }

    if (
      !isDynamic &&
      obj instanceof THREE.Mesh &&
      !(obj instanceof THREE.InstancedMesh) &&
      !(obj instanceof THREE.SkinnedMesh) &&
      !obj.morphTargetInfluences &&
      !Array.isArray(obj.material) &&
      obj.material &&
      !obj.material.transparent &&
      obj.geometry?.attributes?.position &&
      obj.userData?.ownedGeometry !== true
    ) {
      const geo = obj.geometry;
      const hasNormal = Boolean(geo.attributes.normal);
      const hasUv = Boolean(geo.attributes.uv);
      const hasColor = Boolean(geo.attributes.color);
      const key = `${obj.material.id}|${obj.castShadow ? 1 : 0}|${obj.receiveShadow ? 1 : 0}|${hasNormal ? 1 : 0}|${hasUv ? 1 : 0}|${hasColor ? 1 : 0}`;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = {
          material: obj.material,
          castShadow: obj.castShadow,
          receiveShadow: obj.receiveShadow,
          hasNormal,
          hasUv,
          hasColor,
          meshes: [],
        };
        buckets.set(key, bucket);
      }
      bucket.meshes.push(obj);
    }

    for (const child of obj.children) {
      visit(child, isDynamic);
    }
  };

  visit(root, false);

  const eligible: StaticBatchBucket[] = [];
  for (const bucket of buckets.values()) {
    if (bucket.meshes.length >= 2) {
      eligible.push(bucket);
    }
  }
  return { rootInv, buckets: eligible, geoRefCounts };
}

const ALLOWED_BATCH_ATTRS = new Set(["position", "normal", "uv", "color"]);

const batchedGeometriesByAsset = new WeakMap<LoadedAsset, THREE.BufferGeometry[]>();

const trackBatchedGeometry = (loaded: LoadedAsset, geo: THREE.BufferGeometry): void => {
  let list = batchedGeometriesByAsset.get(loaded);
  if (!list) {
    list = [];
    batchedGeometriesByAsset.set(loaded, list);
  }
  list.push(geo);
};

const disposeAssetWithBatched = (loaded: LoadedAsset | null | undefined): void => {
  if (!loaded) return;
  const batched = batchedGeometriesByAsset.get(loaded);
  if (batched) {
    batchedGeometriesByAsset.delete(loaded);
  }
  try {
    disposeLoadedAsset(loaded);
  } finally {
    if (batched) {
      for (const geo of batched) {
        try {
          geo.dispose();
        } catch {}
      }
    }
  }
};

function applySingleStaticBucket(
  root: THREE.Object3D,
  rootInv: THREE.Matrix4,
  bucket: StaticBatchBucket,
  relMat: THREE.Matrix4,
  geoRefCounts: Map<THREE.BufferGeometry, number>,
): THREE.BufferGeometry | null {
  const prepared: THREE.BufferGeometry[] = [];
  for (const mesh of bucket.meshes) {
    if (!mesh.parent) continue;
    const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
    for (const attrName of Object.keys(g.attributes)) {
      if (!ALLOWED_BATCH_ATTRS.has(attrName)) {
        g.deleteAttribute(attrName);
      }
    }
    if (!bucket.hasNormal && g.attributes.normal) g.deleteAttribute("normal");
    if (!bucket.hasUv && g.attributes.uv) g.deleteAttribute("uv");
    if (!bucket.hasColor && g.attributes.color) g.deleteAttribute("color");
    relMat.multiplyMatrices(rootInv, mesh.matrixWorld);
    g.applyMatrix4(relMat);
    prepared.push(g);
  }

  if (prepared.length < 2) {
    for (const g of prepared) g.dispose();
    return null;
  }

  const merged = mergeGeometries(prepared, false);
  for (const g of prepared) g.dispose();
  if (!merged) return null;

  merged.computeBoundingSphere();
  const batchedMesh = new THREE.Mesh(merged, bucket.material);
  batchedMesh.castShadow = bucket.castShadow;
  batchedMesh.receiveShadow = bucket.receiveShadow;
  batchedMesh.matrixAutoUpdate = false;
  batchedMesh.updateMatrix();
  root.add(batchedMesh);

  for (const mesh of bucket.meshes) {
    if (!mesh.parent) continue;
    mesh.removeFromParent();
    const geo = mesh.geometry;
    const nextRef = (geoRefCounts.get(geo) ?? 1) - 1;
    geoRefCounts.set(geo, nextRef);
    if (nextRef <= 0 && mesh.userData?.borrowedGeometry !== true && !isMarkedSharedGeo(geo)) {
      geo.dispose();
    }
  }
  return merged;
}

export class AssetsStageController implements AssetsStageControllerApi {
  private readonly stageGroup = new THREE.Group();
  private readonly assetWrapper = new THREE.Group();
  private readonly camera = new THREE.PerspectiveCamera(STAGE_FOV, 16 / 9, 0.05, 160);
  private readonly controls: OrbitControls;
  private readonly flight = createStageFlight();
  private detachMouseLook: (() => void) | null = null;
  private flySpeed: number = FLY_SPEED.start;
  private readonly ground = createStageGround();

  private readonly boundsBox = new THREE.Box3();
  private readonly boundsSize = new THREE.Vector3(1, 1, 1);
  private readonly boundsCenter = new THREE.Vector3(0, 0.5, 0);
  private readonly boundsSphere = new THREE.Sphere(new THREE.Vector3(0, 0.5, 0), 1);
  private readonly shiftOffset = new THREE.Vector3();

  private readonly assetCache = new Map<string, CachedAssetEntry>();
  private readonly snippetCache = new Map<string, string>();

  private ctx: StageDomainContext | null = null;
  private savedFog: SavedFogState | null = null;
  private savedKeyLight: SavedKeyLightState | null = null;

  private readonly onStatusChange?: () => void;
  private activeMeta: AssetMeta = ASSET_BY_ID[DEFAULT_ASSET_ID]!;
  private loaded: LoadedAsset | null = null;
  private streamingRoot: THREE.Group | null = null;
  private activeAbort: AbortController | null = null;
  private angle: AssetAnglePreset = "three-quarter";
  private cutaway = true;
  private loading = false;
  private streaming = false;
  private streamStage: string | null = null;
  private error: string | null = null;
  private boundsMeters: [number, number, number] = [0, 0, 0];
  private meshCount = 0;
  private boundsRadius = 1.5;

  private loadSeq = 0;
  private controlsConnected = false;
  private updatingControls = false;
  private disposed = false;

  constructor(onStatusChange?: () => void) {
    this.onStatusChange = onStatusChange;
    this.stageGroup.name = "AssetsStageGroup";
    this.assetWrapper.name = "AssetsWrapper";
    this.stageGroup.add(this.assetWrapper);

    this.controls = new OrbitControls(this.camera);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.screenSpacePanning = true;
    this.controls.minPolarAngle = 0.04;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };
    this.controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.PAN,
    };
    this.controls.addEventListener("change", () => {
      if (!this.updatingControls) {
        this.ctx?.markDirty();
      }
    });

    this.frameCamera(this.angle);
  }

  private readonly onCanvasDblClick = (): void => {
    this.resetView();
  };

  private readonly onCanvasContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private getSnippet(meta: AssetMeta): string {
    let cached = this.snippetCache.get(meta.id);
    if (!cached) {
      cached = buildAssetImportSnippet(meta);
      this.snippetCache.set(meta.id, cached);
    }
    return cached;
  }

  private captureSceneEnvironment(scene: THREE.Scene): void {
    this.savedFog = null;
    if (scene.fog instanceof THREE.Fog) {
      this.savedFog = {
        fog: scene.fog,
        near: scene.fog.near,
        far: scene.fog.far,
      };
    }

    this.savedKeyLight = null;
    const keyLight = findShadowKeyLight(scene);
    if (keyLight) {
      const dir = new THREE.Vector3().subVectors(keyLight.position, keyLight.target.position);
      if (dir.lengthSq() < 1e-6) {
        dir.set(0.45, 0.72, 0.52);
      } else {
        dir.normalize();
      }
      this.savedKeyLight = {
        light: keyLight,
        position: keyLight.position.clone(),
        targetPosition: keyLight.target.position.clone(),
        direction: dir,
        left: keyLight.shadow.camera.left,
        right: keyLight.shadow.camera.right,
        top: keyLight.shadow.camera.top,
        bottom: keyLight.shadow.camera.bottom,
        near: keyLight.shadow.camera.near,
        far: keyLight.shadow.camera.far,
        normalBias: keyLight.shadow.normalBias,
        bias: keyLight.shadow.bias,
      };
    }
  }

  private restoreSceneEnvironment(): void {
    if (this.savedFog) {
      this.savedFog.fog.near = this.savedFog.near;
      this.savedFog.fog.far = this.savedFog.far;
      this.savedFog = null;
    }

    if (this.savedKeyLight) {
      const s = this.savedKeyLight;
      s.light.position.copy(s.position);
      s.light.target.position.copy(s.targetPosition);
      s.light.target.updateMatrixWorld();
      s.light.shadow.camera.left = s.left;
      s.light.shadow.camera.right = s.right;
      s.light.shadow.camera.top = s.top;
      s.light.shadow.camera.bottom = s.bottom;
      s.light.shadow.camera.near = s.near;
      s.light.shadow.camera.far = s.far;
      s.light.shadow.normalBias = s.normalBias;
      s.light.shadow.bias = s.bias;
      s.light.shadow.camera.updateProjectionMatrix();
      s.light.shadow.needsUpdate = true;
      this.savedKeyLight = null;
    }
  }

  private applyScaleEnvironment(): void {
    const r = Math.max(0.08, this.boundsRadius);
    this.camera.near = THREE.MathUtils.clamp(r * 0.015, 0.004, 0.25);
    this.camera.far = Math.max(80, r * 26);
    this.camera.updateProjectionMatrix();

    if (this.ctx?.scene.fog instanceof THREE.Fog) {
      const baseNear = this.savedFog?.near ?? 16;
      const baseFar = this.savedFog?.far ?? 48;
      this.ctx.scene.fog.near = Math.max(baseNear, r * 4.5);
      this.ctx.scene.fog.far = Math.max(baseFar, r * 14);
    }

    if (this.savedKeyLight) {
      const { light, direction } = this.savedKeyLight;
      const lightDist = Math.max(8, r * 3.2);
      light.target.position.copy(this.boundsCenter);
      light.target.updateMatrixWorld();
      light.position.copy(this.boundsCenter).addScaledVector(direction, lightDist);

      const halfExtent = Math.max(1.5, r * 1.45);
      const mapSize = Math.max(512, light.shadow.mapSize.x || 1024);
      light.shadow.camera.left = -halfExtent;
      light.shadow.camera.right = halfExtent;
      light.shadow.camera.top = halfExtent;
      light.shadow.camera.bottom = -halfExtent;
      light.shadow.camera.near = Math.max(0.2, lightDist - r * 2.2);
      light.shadow.camera.far = lightDist + r * 2.6;
      light.shadow.normalBias = THREE.MathUtils.clamp((2.2 * halfExtent) / mapSize, 0.004, 0.06);
      light.shadow.bias = halfExtent <= 2 ? -0.0001 : -0.00025;
      light.shadow.camera.updateProjectionMatrix();
      light.shadow.needsUpdate = true;
    }
  }

  syncSkyLighting(
    keyDirection: THREE.Vector3,
    defaultKeyPosition: THREE.Vector3,
    baseFogNear: number,
    baseFogFar: number,
  ): void {
    if (!this.ctx) return;
    if (this.ctx.scene.fog instanceof THREE.Fog) {
      this.savedFog = {
        fog: this.ctx.scene.fog,
        near: baseFogNear,
        far: baseFogFar,
      };
    }
    if (this.savedKeyLight) {
      if (keyDirection.lengthSq() > 1e-6) {
        this.savedKeyLight.direction.copy(keyDirection).normalize();
      }
      this.savedKeyLight.position.copy(defaultKeyPosition);
    }
    this.applyScaleEnvironment();
    const shadowRoot = this.loaded?.root ?? this.streamingRoot;
    if (shadowRoot) configureEmbeddedShadows(shadowRoot, true);
    this.ctx.invalidateShadow?.();
    this.ctx.markDirty();
  }

  private frameCamera(angle: AssetAnglePreset): void {
    const r = Math.max(0.08, this.boundsRadius);
    const halfFov = (STAGE_FOV * 0.5) * DEG2RAD;
    const dist = THREE.MathUtils.clamp((r / Math.sin(halfFov)) * 1.18, 0.18, 260);
    const isCutawaySet = this.activeMeta.supportsCutaway === true && this.cutaway;

    let azDeg = 36;
    let elDeg = isCutawaySet ? 38 : 24;
    if (angle === "front") {
      azDeg = 0;
      elDeg = 12;
    } else if (angle === "side") {
      azDeg = 90;
      elDeg = 14;
    } else if (angle === "top") {
      azDeg = 0;
      elDeg = 84;
    }

    const az = azDeg * DEG2RAD;
    const el = elDeg * DEG2RAD;
    const cosEl = Math.cos(el);

    this.controls.minDistance = Math.max(0.06, r * 0.45);
    this.controls.maxDistance = Math.max(1.5, r * 6.5);
    this.controls.target.copy(this.boundsCenter);
    this.camera.position.set(
      this.boundsCenter.x + Math.sin(az) * cosEl * dist,
      this.boundsCenter.y + Math.sin(el) * dist,
      this.boundsCenter.z + Math.cos(az) * cosEl * dist,
    );
    this.camera.lookAt(this.controls.target);
    this.flight.hover();

    this.updatingControls = true;
    this.controls.update(0);
    this.updatingControls = false;
  }

  private cancelPendingLoad(): void {
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
    if (this.streamingRoot) {
      this.assetWrapper.remove(this.streamingRoot);
      this.streamingRoot = null;
    }
    this.streaming = false;
    this.streamStage = null;
  }

  private async batchStaticSubtreesTimeSliced(
    loaded: LoadedAsset,
    freezeWholeTree: boolean,
    seq: number,
  ): Promise<void> {
    if (this.disposed || seq !== this.loadSeq || this.loaded !== loaded) return;
    const { rootInv, buckets, geoRefCounts } = collectStaticBuckets(
      loaded.root,
      freezeWholeTree,
      loaded.dynamicRoots,
    );
    if (buckets.length === 0) return;

    const relMat = new THREE.Matrix4();
    let sliceStart = performance.now();
    for (const bucket of buckets) {
      if (this.disposed || seq !== this.loadSeq || this.loaded !== loaded) return;
      if (performance.now() - sliceStart >= BATCH_BUDGET_MS) {
        await yieldOneFrame();
        if (this.disposed || seq !== this.loadSeq || this.loaded !== loaded) return;
        sliceStart = performance.now();
      }
      const merged = applySingleStaticBucket(loaded.root, rootInv, bucket, relMat, geoRefCounts);
      if (merged) {
        trackBatchedGeometry(loaded, merged);
      }
    }
    if (!this.disposed && seq === this.loadSeq && this.loaded === loaded) {
      this.meshCount = countMeshes(loaded.root);
      const cached = this.assetCache.get(loaded.meta.id);
      if (cached && cached.loaded === loaded) {
        cached.meshCount = this.meshCount;
      }
      this.ctx?.markDirty();
      this.onStatusChange?.();
    }
  }

  private detachActiveAsset(): void {
    if (!this.loaded) return;
    this.assetWrapper.remove(this.loaded.root);
    this.ground.setSolids(null);
    if (!this.assetCache.has(this.loaded.meta.id)) {
      disposeAssetWithBatched(this.loaded);
    }
    this.loaded = null;
  }

  private cacheBuiltAsset(entry: CachedAssetEntry): void {
    const id = entry.loaded.meta.id;
    const existing = this.assetCache.get(id);
    if (existing) {
      this.assetCache.delete(id);
      if (existing.loaded !== entry.loaded && existing.loaded !== this.loaded) {
        disposeAssetWithBatched(existing.loaded);
      }
    } else if (this.assetCache.size >= MAX_CACHED_ASSETS) {
      for (const [oldId, oldEntry] of this.assetCache) {
        if (oldId !== this.loaded?.meta.id) {
          this.assetCache.delete(oldId);
          disposeAssetWithBatched(oldEntry.loaded);
          break;
        }
      }
    }
    this.assetCache.set(id, entry);
  }

  private groundAndMeasure(root: THREE.Object3D, framingBounds?: THREE.Box3): THREE.Vector3 {
    this.assetWrapper.position.set(0, 0, 0);
    this.assetWrapper.updateMatrixWorld(true);
    if (framingBounds) this.boundsBox.copy(framingBounds).applyMatrix4(root.matrixWorld);
    else this.boundsBox.setFromObject(root);

    if (
      this.boundsBox.isEmpty() ||
      !Number.isFinite(this.boundsBox.min.x) ||
      !Number.isFinite(this.boundsBox.max.x)
    ) {
      this.boundsMeters = [0, 0, 0];
      this.boundsCenter.set(0, 0.5, 0);
      this.boundsRadius = 1.0;
      return new THREE.Vector3(0, 0, 0);
    }

    const centerX = (this.boundsBox.min.x + this.boundsBox.max.x) * 0.5;
    const centerZ = (this.boundsBox.min.z + this.boundsBox.max.z) * 0.5;
    const minY = this.boundsBox.min.y;

    this.shiftOffset.set(-centerX, -minY, -centerZ);
    this.assetWrapper.position.copy(this.shiftOffset);
    this.assetWrapper.updateMatrixWorld(true);
    this.boundsBox.translate(this.shiftOffset);
    this.boundsBox.getSize(this.boundsSize);
    this.boundsBox.getCenter(this.boundsCenter);
    this.boundsBox.getBoundingSphere(this.boundsSphere);

    this.boundsMeters = [
      roundMeters(this.boundsSize.x),
      roundMeters(this.boundsSize.y),
      roundMeters(this.boundsSize.z),
    ];
    this.boundsRadius = Math.max(0.08, this.boundsSphere.radius);
    return this.shiftOffset.clone();
  }

  mount(ctx: StageDomainContext): void {
    if (this.disposed) return;
    if (this.ctx === ctx) return;
    this.unmount();

    this.ctx = ctx;
    this.captureSceneEnvironment(ctx.scene);
    ctx.scene.add(this.stageGroup);
    ctx.setStudioFloorVisible(!this.activeMeta.hideStudioFloor);
    this.applyScaleEnvironment();

    if (prefersTouchOrbit()) {
      this.controls.connect(ctx.canvas);
      this.controlsConnected = true;
      this.controls.enabled = true;
    } else {
      this.detachMouseLook = attachStageMouseLook(ctx.canvas, this.camera, this.controls.target, () =>
        ctx.markDirty(),
      );
    }
    ctx.canvas.addEventListener("dblclick", this.onCanvasDblClick);
    ctx.canvas.addEventListener("contextmenu", this.onCanvasContextMenu);
    if (!propTexturesWarmed) {
      propTexturesWarmed = true;
      void import("film-props/materials")
        .then((m) => m.preloadPropTextures?.())
        .catch(() => {
          propTexturesWarmed = false;
        });
    }
    ctx.invalidateShadow?.();
    ctx.markDirty();
  }

  unmount(): void {
    const prev = this.ctx;
    this.ctx = null;
    this.flight.clear(true);
    this.detachMouseLook?.();
    this.detachMouseLook = null;
    this.cancelPendingLoad();
    this.loadSeq += 1;
    this.loading = false;
    this.controls.enabled = false;
    if (this.controlsConnected) {
      this.controls.disconnect();
      this.controlsConnected = false;
    }
    this.restoreSceneEnvironment();

    if (prev) {
      prev.canvas.removeEventListener("dblclick", this.onCanvasDblClick);
      prev.canvas.removeEventListener("contextmenu", this.onCanvasContextMenu);
      prev.scene.remove(this.stageGroup);
      prev.setStudioFloorVisible(true);
      prev.invalidateShadow?.();
    }
  }

  async loadAsset(id: string): Promise<void> {
    const meta = ASSET_BY_ID[id] ?? ASSET_BY_ID[DEFAULT_ASSET_ID]!;
    this.cancelPendingLoad();
    const seq = ++this.loadSeq;
    this.activeMeta = meta;
    this.error = null;
    this.ctx?.setStudioFloorVisible(!meta.hideStudioFloor);

    const cached = this.assetCache.get(meta.id);
    if (cached) {
      this.assetCache.delete(meta.id);
      this.assetCache.set(meta.id, cached);
      this.detachActiveAsset();
      this.loaded = cached.loaded;
      this.activeMeta = cached.loaded.meta;
      this.assetWrapper.position.copy(cached.wrapperOffset);
      this.assetWrapper.add(cached.loaded.root);
      if (cached.loaded.meta.supportsCutaway && cached.loaded.setCutaway) {
        try {
          cached.loaded.setCutaway(this.cutaway);
        } catch {
        }
      }
      configureEmbeddedShadows(cached.loaded.root, true);
      this.meshCount = cached.meshCount;
      this.boundsMeters = [...cached.boundsMeters];
      this.boundsCenter.copy(cached.boundsCenter);
      this.boundsRadius = cached.boundsRadius;
      this.applyScaleEnvironment();
      this.ground.setSolids(this.assetWrapper);
      this.frameCamera(this.angle);
      this.loading = false;
      this.streaming = false;
      this.streamStage = null;
      this.ctx?.invalidateShadow?.();
      this.ctx?.markDirty();
      this.onStatusChange?.();
      return;
    }

    this.loading = true;
    this.streaming = false;
    this.streamStage = null;
    this.ctx?.markDirty();
    this.onStatusChange?.();
    await yieldOneFrame();
    if (this.disposed || seq !== this.loadSeq) return;

    const abortController = new AbortController();
    this.activeAbort = abortController;
    let stageMounted = false;
    let stageWrapperOffset: THREE.Vector3 | null = null;
    let localStreamingRoot: THREE.Group | null = null;

    const result = await loadAssetById(meta.id, {
      progressive: {
        signal: abortController.signal,
        yieldFrame: yieldOneFrame,
        onStageReady: (root, stageLabel) => {
          if (this.disposed || seq !== this.loadSeq || abortController.signal.aborted) return;
          if (!stageMounted) {
            stageMounted = true;
            localStreamingRoot = root;
            this.detachActiveAsset();
            this.streamingRoot = root;
            this.assetWrapper.add(root);
            if (meta.supportsCutaway) {
              applyStreamCutaway(root, this.cutaway);
            }
            configureEmbeddedShadows(root, true);
            const earlyBounds =
              root.userData?.framingBounds instanceof THREE.Box3
                ? root.userData.framingBounds
                : undefined;
            stageWrapperOffset = this.groundAndMeasure(root, earlyBounds);
            this.ctx?.setStudioFloorVisible(!meta.hideStudioFloor);
            this.applyScaleEnvironment();
            this.ground.setSolids(this.assetWrapper);
            this.frameCamera(this.angle);
            this.loading = false;
            this.streaming = true;
            this.streamStage = stageLabel;
            this.meshCount = countMeshes(root);
            this.ctx?.invalidateShadow?.();
            this.ctx?.markDirty();
            this.onStatusChange?.();
            return;
          }
          if (meta.supportsCutaway) {
            applyStreamCutaway(root, this.cutaway);
          }
          configureEmbeddedShadows(root, true);
          this.streamStage = stageLabel;
          this.meshCount = countMeshes(root);
          this.ctx?.invalidateShadow?.();
          this.ctx?.markDirty();
          this.onStatusChange?.();
        },
      },
    });

    if (this.activeAbort === abortController) {
      this.activeAbort = null;
    }
    if (this.disposed || seq !== this.loadSeq || abortController.signal.aborted) {
      if (result.ok) {
        disposeAssetWithBatched(result.asset);
      }
      if (localStreamingRoot !== null && this.streamingRoot === localStreamingRoot) {
        this.assetWrapper.remove(localStreamingRoot);
        this.streamingRoot = null;
      }
      return;
    }

    if (!result.ok) {
      if (localStreamingRoot !== null && this.streamingRoot === localStreamingRoot) {
        this.assetWrapper.remove(localStreamingRoot);
        this.streamingRoot = null;
      }
      if (result.aborted) return;
      this.detachActiveAsset();
      this.loading = false;
      this.streaming = false;
      this.streamStage = null;
      this.error = result.error;
      this.meshCount = 0;
      this.boundsMeters = [0, 0, 0];
      this.ctx?.markDirty();
      this.onStatusChange?.();
      return;
    }

    const loaded = result.asset;
    if (!stageMounted) {
      this.detachActiveAsset();
      this.assetWrapper.add(loaded.root);
    } else if (loaded.root.parent !== this.assetWrapper) {
      this.assetWrapper.add(loaded.root);
    }
    if (this.streamingRoot === localStreamingRoot) {
      this.streamingRoot = null;
    }
    this.loaded = loaded;
    this.activeMeta = loaded.meta;

    if (loaded.meta.supportsCutaway && loaded.setCutaway) {
      try {
        loaded.setCutaway(this.cutaway);
      } catch {
      }
    }

    if (loaded.update) {
      try {
        loaded.update(0);
      } catch {
      }
    }

    configureEmbeddedShadows(loaded.root, true);
    this.meshCount = countMeshes(loaded.root);
    const wrapperOffset =
      stageMounted && stageWrapperOffset
        ? stageWrapperOffset
        : this.groundAndMeasure(loaded.root, loaded.framingBounds);
    this.cacheBuiltAsset({
      loaded,
      meshCount: this.meshCount,
      boundsMeters: [this.boundsMeters[0], this.boundsMeters[1], this.boundsMeters[2]],
      boundsCenter: this.boundsCenter.clone(),
      boundsRadius: this.boundsRadius,
      wrapperOffset,
    });

    this.ctx?.setStudioFloorVisible(!loaded.meta.hideStudioFloor);
    this.applyScaleEnvironment();
    this.ground.setSolids(this.assetWrapper);
    if (!stageMounted) {
      this.frameCamera(this.angle);
    }

    this.loading = false;
    this.streaming = false;
    this.streamStage = null;
    this.error = null;
    this.ctx?.invalidateShadow?.();
    this.ctx?.markDirty();
    this.onStatusChange?.();

    const isStaticAsset = !loaded.update && !loaded.setCutaway;
    if (isStaticAsset || loaded.meta.scale === "set") {
      void this.batchStaticSubtreesTimeSliced(loaded, isStaticAsset, seq);
    }
  }

  setAngle(angle: AssetAnglePreset): void {
    this.angle = angle;
    this.frameCamera(angle);
    this.ctx?.markDirty();
  }

  setCutaway(on: boolean): void {
    this.cutaway = Boolean(on);
    if (this.loaded?.meta.supportsCutaway && this.loaded.setCutaway) {
      try {
        this.loaded.setCutaway(this.cutaway);
      } catch {
      }
      configureEmbeddedShadows(this.loaded.root, true);
      this.ground.setSolids(this.assetWrapper);
      this.ctx?.invalidateShadow?.();
    } else if (this.streamingRoot && this.activeMeta.supportsCutaway) {
      for (const name of STREAM_CUTAWAY_NAMES) {
        const node = this.streamingRoot.getObjectByName(name);
        if (node) node.visible = !this.cutaway;
      }
      configureEmbeddedShadows(this.streamingRoot, true);
      this.ctx?.invalidateShadow?.();
    }
    this.ctx?.markDirty();
  }

  flyPress(code: string, atSec: number): boolean {
    return this.ctx !== null && this.flight.press(code, atSec);
  }

  flyRelease(code: string): void {
    this.flight.release(code);
  }

  flyClear(): void {
    this.flight.clear();
  }

  setFlySpeed(mps: number): void {
    this.flySpeed = mps;
  }

  setMoveMode(mode: MoveMode): void {
    this.flight.setMode(mode);
    this.ctx?.markDirty();
  }

  resetView(): void {
    this.frameCamera(this.angle);
    this.ctx?.markDirty();
  }

  setTheme(_theme: "dark" | "light"): void {
    this.applyScaleEnvironment();
    this.ctx?.markDirty();
  }

  update(dtSec: number, tSec: number, playing: boolean): boolean {
    let animated = false;
    if (playing && this.loaded?.update) {
      try {
        this.loaded.update(tSec);
        animated = true;
        if (!NON_SHADOW_ANIM_ASSETS.has(this.activeMeta.id)) {
          this.ctx?.invalidateShadow?.();
        }
      } catch {
        animated = false;
      }
    }

    const clampedDt = THREE.MathUtils.clamp(dtSec, 0.001, 0.05);
    const flew = this.flight.step(
      clampedDt,
      this.flySpeed,
      this.camera,
      this.controls.target,
      this.ground.below,
    );
    this.updatingControls = true;
    const moved = this.controlsConnected && this.controls.update(clampedDt);
    this.updatingControls = false;

    return moved || animated || flew;
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, w: number, h: number): void {
    const safeW = Math.max(2, Math.round(w));
    const safeH = Math.max(2, Math.round(h));
    const nextAspect = safeW / Math.max(1, safeH);
    if (Math.abs(this.camera.aspect - nextAspect) > 1e-4) {
      this.camera.aspect = nextAspect;
      this.camera.updateProjectionMatrix();
    }

    renderer.setRenderTarget(null);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, safeW, safeH);
    renderer.clearDepth();
    renderer.render(scene, this.camera);
  }

  getTelemetry(): AssetTelemetry {
    return {
      assetId: this.activeMeta.id,
      label: this.activeMeta.label,
      scale: this.activeMeta.scale,
      category: this.activeMeta.category,
      subpath: this.activeMeta.subpath,
      angle: this.angle,
      cutaway: this.cutaway,
      supportsCutaway: this.activeMeta.supportsCutaway === true,
      loading: this.loading,
      streaming: this.streaming,
      streamStage: this.streamStage,
      error: this.error,
      boundsMeters: [this.boundsMeters[0], this.boundsMeters[1], this.boundsMeters[2]],
      meshCount: this.meshCount,
      hasAnimation: this.activeMeta.hasAnimation,
      importSnippet: this.getSnippet(this.activeMeta),
      cameraPosition: vectorTelemetry(this.camera.position),
      cameraTarget: vectorTelemetry(this.controls.target),
      flying: this.flight.flying(),
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unmount();
    if (this.loaded && !this.assetCache.has(this.loaded.meta.id)) {
      this.assetWrapper.remove(this.loaded.root);
      disposeAssetWithBatched(this.loaded);
    }
    this.loaded = null;
    for (const entry of this.assetCache.values()) {
      disposeAssetWithBatched(entry.loaded);
    }
    this.assetCache.clear();
  }
}

export function createAssetsStageController(
  onStatusChange?: () => void,
): AssetsStageControllerApi {
  return new AssetsStageController(onStatusChange);
}
