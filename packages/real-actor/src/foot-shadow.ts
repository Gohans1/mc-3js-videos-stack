import * as THREE from "three";

import { markPersistentTexture } from "./skin";

export interface FootShadowTextureOptions {
  across?: number;
  along?: number;
  soleWidth?: number;
  soleLength?: number;
  resolution?: number;
}

export interface FootShadowsOptions extends FootShadowTextureOptions {
  floorY?: number;
  yOffset?: number;
  groundAt?: (x: number, z: number) => number;
  liftGone?: number;
  opacity?: number;
  bonePrefix?: string;
}

export interface FootShadowsHandle {
  readonly meshes: THREE.Mesh[];
  hide(): void;
  follow(): void;
  dispose(): void;
}

const DEFAULT_ACROSS = 0.3;
const DEFAULT_ALONG = 0.5;
const DEFAULT_SOLE_WIDTH = 0.085;
const DEFAULT_SOLE_LENGTH = 0.27;
const DEFAULT_LIFT_GONE = 0.16;

const textureCache = new Map<string, THREE.DataTexture>();

function roundedRectSdf(px: number, py: number, halfW: number, halfL: number, radius: number): number {
  const rx = Math.max(0, halfW - radius);
  const ry = Math.max(0, halfL - radius);
  const qx = Math.abs(px) - rx;
  const qy = Math.abs(py) - ry;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
}

export function createFootShadowTexture(opts: FootShadowTextureOptions = {}): THREE.DataTexture {
  const across = opts.across ?? DEFAULT_ACROSS;
  const along = opts.along ?? DEFAULT_ALONG;
  const soleWidth = opts.soleWidth ?? DEFAULT_SOLE_WIDTH;
  const soleLength = opts.soleLength ?? DEFAULT_SOLE_LENGTH;
  const width = Math.max(32, Math.round(opts.resolution ?? 128));
  const height = Math.max(32, Math.round((width * along) / across));
  const key = `${across}:${along}:${soleWidth}:${soleLength}:${width}x${height}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const data = new Uint8Array(width * height * 4);
  const layers = [
    { blur: 0.032, grow: 0.03, alpha: 0.42 },
    { blur: 0.01, grow: 0.006, alpha: 0.62 },
  ] as const;

  for (let y = 0; y < height; y++) {
    const my = ((y + 0.5) / height - 0.5) * along;
    for (let x = 0; x < width; x++) {
      const mx = ((x + 0.5) / width - 0.5) * across;
      let a = 0;
      for (const layer of layers) {
        const hw = (soleWidth + layer.grow) * 0.5;
        const hl = (soleLength + layer.grow) * 0.5;
        const sd = roundedRectSdf(mx, my, hw, hl, hw);
        const soft = 1 - THREE.MathUtils.smoothstep(sd, -layer.blur * 0.5, layer.blur * 2.2);
        const layerAlpha = layer.alpha * soft;
        a = a + layerAlpha * (1 - a);
      }
      const idx = (y * width + x) * 4;
      data[idx] = 0;
      data[idx + 1] = 0;
      data[idx + 2] = 0;
      data[idx + 3] = Math.round(THREE.MathUtils.clamp(a, 0, 1) * 255);
    }
  }

  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  markPersistentTexture(tex);
  textureCache.set(key, tex);
  return tex;
}

export function footShadows(
  person: THREE.Object3D,
  parent: THREE.Object3D,
  opts: FootShadowsOptions = {},
): FootShadowsHandle {
  const across = opts.across ?? DEFAULT_ACROSS;
  const along = opts.along ?? DEFAULT_ALONG;
  const liftGone = opts.liftGone ?? DEFAULT_LIFT_GONE;
  const maxOpacity = THREE.MathUtils.clamp(opts.opacity ?? 1, 0, 1);
  const baseFloorY = opts.floorY ?? 0;
  const yOffset = opts.yOffset ?? 0.008;
  const groundAt = opts.groundAt;
  const prefix = opts.bonePrefix ?? "mixamorig";
  const map = createFootShadowTexture(opts);

  const feet: {
    foot: THREE.Object3D;
    toe: THREE.Object3D;
    patch: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
    geometry: THREE.PlaneGeometry;
    material: THREE.MeshBasicMaterial;
  }[] = [];
  try {
    for (const side of ["Left", "Right"] as const) {
      const foot =
        person.getObjectByName(`${prefix}${side}Foot`) ?? person.getObjectByName(`${side}Foot`);
      const toe =
        person.getObjectByName(`${prefix}${side}ToeBase`) ??
        person.getObjectByName(`${side}ToeBase`);
      if (!foot || !toe) {
        throw new Error(`footShadows: ${person.name || "person"} has no ${side} foot bones`);
      }
      const geometry = new THREE.PlaneGeometry(across, along).rotateX(-Math.PI / 2);
      const material = new THREE.MeshBasicMaterial({
        name: "Foot shadow",
        map,
        transparent: true,
        depthWrite: false,
      });
      const patch = new THREE.Mesh(geometry, material);
      patch.name = `${person.name ? `${person.name} ` : ""}${side.toLowerCase()} foot shadow`;
      patch.renderOrder = 1;
      patch.visible = false;
      feet.push({ foot, toe, patch, geometry, material });
      parent.add(patch);
    }
  } catch (err) {
    for (const { patch, geometry, material } of feet) {
      patch.removeFromParent();
      geometry.dispose();
      material.dispose();
    }
    throw err;
  }

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();

  return {
    meshes: feet.map((f) => f.patch),
    hide() {
      for (const { patch } of feet) patch.visible = false;
    },
    follow() {
      person.updateWorldMatrix(true, true);
      for (const { foot, toe, patch } of feet) {
        foot.getWorldPosition(a);
        toe.getWorldPosition(b);
        const px = a.x * 0.42 + b.x * 0.58;
        const pz = a.z * 0.42 + b.z * 0.58;
        const baseGround = groundAt ? groundAt(px, pz) : baseFloorY;
        const lift = Math.max(0, Math.min(a.y - baseGround - 0.1, b.y - baseGround - 0.03));
        const op = maxOpacity * (1 - THREE.MathUtils.smoothstep(lift, 0.01, liftGone));
        patch.material.opacity = op;
        patch.visible = op > 0.01;
        patch.position.set(px, baseGround + yOffset, pz);
        patch.rotation.y = Math.atan2(b.x - a.x, b.z - a.z);
      }
    },
    dispose() {
      for (const { patch, geometry, material } of feet) {
        patch.removeFromParent();
        geometry.dispose();
        material.dispose();
      }
    },
  };
}
