import * as THREE from "three";

const MATERIAL_TEXTURE_SLOTS = [
  "map",
  "alphaMap",
  "aoMap",
  "bumpMap",
  "clearcoatMap",
  "clearcoatNormalMap",
  "clearcoatRoughnessMap",
  "displacementMap",
  "emissiveMap",
  "envMap",
  "iridescenceMap",
  "iridescenceThicknessMap",
  "lightMap",
  "metalnessMap",
  "normalMap",
  "roughnessMap",
  "sheenColorMap",
  "sheenRoughnessMap",
  "specularColorMap",
  "specularIntensityMap",
  "thicknessMap",
  "transmissionMap",
] as const;

function isSharedResource(res: { userData?: Record<string, unknown> } | null | undefined): boolean {
  const ud = res?.userData;
  return Boolean(ud && (ud.shared === true || ud.cached === true || ud.isPersistent === true));
}

function isUncachedTexture(val: unknown): val is THREE.Texture {
  if (!val || typeof val !== "object") return false;
  const tex = val as THREE.Texture & { isTexture?: boolean };
  if (!(val instanceof THREE.Texture) && tex.isTexture !== true) return false;
  return !tex.isRenderTargetTexture && !isSharedResource(tex);
}

function collectMaterialTextures(mat: THREE.Material, textures: Set<THREE.Texture>): void {
  const rec = mat as unknown as Record<string, unknown>;
  for (const slot of MATERIAL_TEXTURE_SLOTS) {
    const val = rec[slot];
    if (isUncachedTexture(val)) textures.add(val);
  }
  const uniforms = (mat as THREE.ShaderMaterial).uniforms;
  if (uniforms && typeof uniforms === "object") {
    for (const uniform of Object.values(uniforms)) {
      const val = uniform?.value;
      if (Array.isArray(val)) {
        for (const item of val) {
          if (isUncachedTexture(item)) textures.add(item);
        }
      } else if (isUncachedTexture(val)) {
        textures.add(val);
      }
    }
  }
}

export function disposeSceneResources(root: THREE.Object3D): void {
  const instanced = new Set<THREE.InstancedMesh>();
  const skeletons = new Set<THREE.Skeleton>();
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const lights = new Set<THREE.Light>();

  root.traverse((obj) => {
    if (isSharedResource(obj)) return;
    if (obj instanceof THREE.InstancedMesh) instanced.add(obj);
    if (obj instanceof THREE.SkinnedMesh && obj.skeleton) skeletons.add(obj.skeleton);
    if (obj instanceof THREE.Light) lights.add(obj);
    const withGeo = obj as THREE.Object3D & { geometry?: THREE.BufferGeometry };
    if (
      withGeo.geometry &&
      !(obj instanceof THREE.Sprite && obj.userData?.ownedGeometry !== true) &&
      obj.userData?.borrowedGeometry !== true &&
      !isSharedResource(withGeo.geometry)
    ) {
      geometries.add(withGeo.geometry);
    }
    const withMat = obj as THREE.Object3D & {
      material?: THREE.Material | THREE.Material[];
      customDepthMaterial?: THREE.Material | null;
      customDistanceMaterial?: THREE.Material | null;
    };
    const addMat = (mat: THREE.Material | null | undefined) => {
      if (mat && !isSharedResource(mat)) {
        materials.add(mat);
        collectMaterialTextures(mat, textures);
      }
    };
    if (Array.isArray(withMat.material)) {
      for (const m of withMat.material) addMat(m);
    } else {
      addMat(withMat.material);
    }
    addMat(withMat.customDepthMaterial);
    addMat(withMat.customDistanceMaterial);
  });

  for (const im of instanced) im.dispose();
  for (const sk of skeletons) sk.dispose();
  for (const geo of geometries) geo.dispose();
  for (const mat of materials) mat.dispose();
  for (const tex of textures) tex.dispose();
  for (const light of lights) {
    const shadow = (light as THREE.Light & { shadow?: THREE.LightShadow | null }).shadow;
    shadow?.map?.depthTexture?.dispose();
    shadow?.map?.dispose();
    shadow?.mapPass?.depthTexture?.dispose();
    shadow?.mapPass?.dispose();
    light.dispose();
  }
}
