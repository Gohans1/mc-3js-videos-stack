import * as THREE from "three";

export function releaseTextures(root: THREE.Object3D) {
  root.traverse((object) => {
    for (const material of [(object as THREE.Mesh).material].flat()) {
      if (!material) continue;
      const uniforms = Object.values((material as THREE.ShaderMaterial).uniforms ?? {}).map((u) => u.value);
      for (const value of [...Object.values(material), ...uniforms])
        if (value instanceof THREE.Texture) value.dispose();
    }
  });
}

export function disposeTree(root: THREE.Object3D) {
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    mesh.geometry?.dispose();
    for (const material of [mesh.material, mesh.customDepthMaterial, mesh.customDistanceMaterial].flat())
      if (material) materials.add(material);
    (object as THREE.SkinnedMesh).skeleton?.dispose();
    if ((object as THREE.BatchedMesh).isBatchedMesh) (object as THREE.BatchedMesh).dispose();
    if ((object as THREE.InstancedMesh).isInstancedMesh) (object as THREE.InstancedMesh).dispose();
  });
  for (const material of materials) {
    for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value);
    material.dispose();
  }
  for (const texture of textures) disposeTexture(texture);
  root.removeFromParent();
}

export function disposeTexture(texture: THREE.Texture) {
  texture.dispose();
  const image = texture.source.data;
  if (typeof ImageBitmap !== "undefined" && image instanceof ImageBitmap) image.close();
}

export function releaseTree(root: THREE.Object3D) {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    mesh.geometry?.dispose();
    (object as THREE.SkinnedMesh).skeleton?.dispose();
    if ((object as THREE.InstancedMesh).isInstancedMesh) (object as THREE.InstancedMesh).dispose();
    for (const material of [mesh.material, mesh.customDepthMaterial, mesh.customDistanceMaterial].flat()) {
      if (!material) continue;
      const uniforms = Object.values((material as THREE.ShaderMaterial).uniforms ?? {}).map((u) => u.value);
      for (const value of [...Object.values(material), ...uniforms])
        if (value instanceof THREE.Texture && !value.isRenderTargetTexture) value.dispose();
      material.dispose();
    }
  });
  root.removeFromParent();
}
