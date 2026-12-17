import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export interface MaterialPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
}

export function toFloatAttributes(g: THREE.BufferGeometry): void {
  for (const name of Object.keys(g.attributes)) {
    const attr = g.getAttribute(name) as THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
    if (attr.array instanceof Float32Array && !attr.normalized && !(attr as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) continue;
    const n = attr.itemSize;
    const out = new Float32Array(attr.count * n);
    for (let i = 0; i < attr.count; i++) for (let c = 0; c < n; c++) out[i * n + c] = attr.getComponent(i, c);
    g.setAttribute(name, new THREE.BufferAttribute(out, n));
  }
}

export function flattenByMaterial(model: THREE.Object3D): MaterialPart[] {
  model.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(model.matrixWorld).invert();
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  model.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || (mesh as unknown as THREE.SkinnedMesh).isSkinnedMesh) return;
    const material = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material)!;
    const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
    for (const name of Object.keys(g.attributes)) if (!["position", "normal", "uv"].includes(name)) g.deleteAttribute(name);
    toFloatAttributes(g);
    if (!g.getAttribute("uv")) g.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(g.getAttribute("position").count * 2), 2));
    if (!g.getAttribute("normal")) g.computeVertexNormals();
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld));
    const list = byMat.get(material) ?? [];
    list.push(g);
    byMat.set(material, list);
  });
  const parts: MaterialPart[] = [];
  for (const [material, list] of byMat) {
    const geometry = mergeGeometries(list, false);
    for (const g of list) g.dispose();
    if (geometry) parts.push({ geometry, material });
  }
  return parts;
}
