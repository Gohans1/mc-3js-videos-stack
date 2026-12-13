import * as THREE from "three";

export const POINT_CLEARANCE = {
  minClearanceM: 0.45,
  minIntensity: 2.0,
  maxIrradiance: 50,
} as const;

export interface PointLightHotspotHit {
  lightName: string;
  surfaceName: string;
  intensity: number;
  clearanceM: number;
  irradiance: number;
  at: [number, number, number];
}

const DIRECTIONS: readonly THREE.Vector3[] = [
  new THREE.Vector3(0, 1, 0),
  new THREE.Vector3(0, -1, 0),
  new THREE.Vector3(1, 0, 0),
  new THREE.Vector3(-1, 0, 0),
  new THREE.Vector3(0, 0, 1),
  new THREE.Vector3(0, 0, -1),
];

function hasOpaqueMaterial(material: THREE.Material | THREE.Material[] | undefined): boolean {
  if (!material) return false;
  if (Array.isArray(material)) return material.some(hasOpaqueMaterial);
  return Boolean(material.visible && (!material.transparent || material.opacity >= 0.5));
}

export function auditPointLightClearance(scene: THREE.Object3D): PointLightHotspotHit[] {
  const lights: THREE.PointLight[] = [];
  const meshes: Array<{ mesh: THREE.Mesh; box: THREE.Box3 | null }> = [];

  scene.traverseVisible((obj) => {
    if (obj instanceof THREE.PointLight) {
      if (obj.intensity > POINT_CLEARANCE.minIntensity) lights.push(obj);
      return;
    }
    if (!(obj instanceof THREE.Mesh) || obj instanceof THREE.SkinnedMesh) return;
    if (!hasOpaqueMaterial(obj.material)) return;
    let box: THREE.Box3 | null = null;
    if (
      !(obj instanceof THREE.InstancedMesh) &&
      !(obj instanceof THREE.BatchedMesh) &&
      obj.geometry
    ) {
      if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
      if (obj.geometry.boundingBox && !obj.geometry.boundingBox.isEmpty()) {
        box = obj.geometry.boundingBox.clone().applyMatrix4(obj.matrixWorld);
      }
    }
    meshes.push({ mesh: obj, box });
  });

  if (!lights.length || !meshes.length) return [];

  const ray = new THREE.Raycaster();
  ray.near = 0.005;
  ray.far = POINT_CLEARANCE.minClearanceM;
  const wp = new THREE.Vector3();
  const hits: PointLightHotspotHit[] = [];
  const pad = POINT_CLEARANCE.minClearanceM + 0.02;

  for (const light of lights) {
    light.getWorldPosition(wp);
    const candidates: THREE.Object3D[] = [];
    for (const entry of meshes) {
      const b = entry.box;
      if (
        b &&
        (wp.x < b.min.x - pad ||
          wp.x > b.max.x + pad ||
          wp.y < b.min.y - pad ||
          wp.y > b.max.y + pad ||
          wp.z < b.min.z - pad ||
          wp.z > b.max.z + pad)
      ) {
        continue;
      }
      candidates.push(entry.mesh);
    }
    if (!candidates.length) continue;

    let closestDist = Infinity;
    let closestName = "";
    for (const dir of DIRECTIONS) {
      ray.set(wp, dir);
      const found = ray.intersectObjects(candidates, false);
      if (found.length && found[0]!.distance < closestDist) {
        closestDist = found[0]!.distance;
        closestName = found[0]!.object.name || "(unnamed mesh)";
      }
    }

    if (closestDist < POINT_CLEARANCE.minClearanceM) {
      const effectiveD = Math.max(closestDist, 0.02);
      const irradiance = light.intensity / (effectiveD * effectiveD);
      if (irradiance > POINT_CLEARANCE.maxIrradiance) {
        hits.push({
          lightName: light.name || light.userData?.id || "PointLight",
          surfaceName: closestName,
          intensity: Math.round(light.intensity * 100) / 100,
          clearanceM: Math.round(closestDist * 1000) / 1000,
          irradiance: Math.round(irradiance * 10) / 10,
          at: [
            Math.round(wp.x * 100) / 100,
            Math.round(wp.y * 100) / 100,
            Math.round(wp.z * 100) / 100,
          ],
        });
      }
    }
  }

  return hits;
}
