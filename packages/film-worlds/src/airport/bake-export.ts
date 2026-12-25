import * as THREE from "three";

import { geometryChecksum } from "./baked-light";
import { LAMP_DRAWN } from "./materials";

/**
 * Packs an area for tools/bake-airport.py: a JSON header, then per mesh its positions, normals, colours and indices.
 * `target` meshes receive light in the map; the rest only block, bounce or give it.
 */
export function packForBake(targets: readonly THREE.Mesh[], occluders: readonly THREE.Object3D[]): Blob {
  const header: Record<string, unknown>[] = [];
  const parts: BlobPart[] = [];
  const add = (name: string, role: "target" | "lamp" | "occluder", g: THREE.BufferGeometry, matrix: THREE.Matrix4 | null, tint: THREE.Color, radiance: number) => {
    const geometry = matrix ? g.clone().applyMatrix4(matrix) : g;
    const p = geometry.getAttribute("position");
    const n = geometry.getAttribute("normal") ?? geometry.computeVertexNormals() ?? geometry.getAttribute("normal");
    const c = geometry.getAttribute("color");
    const position = new Float32Array(p.count * 3);
    const normal = new Float32Array(p.count * 3);
    const colour = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      position.set([p.getX(i), p.getY(i), p.getZ(i)], i * 3);
      normal.set([n.getX(i), n.getY(i), n.getZ(i)], i * 3);
      if (c) colour.set([c.getX(i) * tint.r, c.getY(i) * tint.g, c.getZ(i) * tint.b], i * 3);
      else colour.set([tint.r, tint.g, tint.b], i * 3);
    }
    const index = geometry.index ? Uint32Array.from(geometry.index.array) : Uint32Array.from({ length: p.count }, (_, i) => i);
    header.push({ name, role, vertices: p.count, triangles: index.length / 3, radiance, checksum: geometryChecksum(position) });
    parts.push(position, normal, colour, index);
  };
  for (const m of targets) {
    const material = m.material as THREE.MeshStandardMaterial;
    // Mood lamps are packed at full strength; the bake turns them down per time of day.
    const radiance = Number(/^(?:glow|mood)([\d.]+)$/.exec(m.name)?.[1] ?? material.userData.gives ?? 0);
    if (radiance) add(m.name, "lamp", m.geometry, null, new THREE.Color(1, 1, 1), radiance);
    else if (!material.transparent) add(m.name, "target", m.geometry, null, new THREE.Color(1, 1, 1), 0);
  }
  const at = new THREE.Matrix4();
  for (const root of occluders) {
    root.updateMatrixWorld(true);
    root.traverseVisible((o) => {
      if (!(o instanceof THREE.Mesh) || o.userData.noBake) return;
      const material = [o.material].flat()[0] as THREE.MeshStandardMaterial;
      if (material.transparent) return;
      const lit = material instanceof THREE.MeshBasicMaterial;
      const places = o instanceof THREE.InstancedMesh ? Array.from({ length: o.count }, (_, i) => (o.getMatrixAt(i, at), at.clone().premultiply(o.matrixWorld))) : [o.matrixWorld];
      for (const place of places) add(o.name || "piece", lit ? "lamp" : "occluder", o.geometry, place, lit ? new THREE.Color(0.5, 0.5, 0.5) : material.map ? new THREE.Color(0.35, 0.35, 0.35) : material.color, lit ? Math.min(LAMP_DRAWN, 1) : 0);
    });
  }
  const text = new TextEncoder().encode(JSON.stringify({ meshes: header }));
  const padded = new Uint8Array(Math.ceil((text.length + 4) / 4) * 4).fill(32);
  new DataView(padded.buffer).setUint32(0, padded.length - 4, true);
  padded.set(text, 4);
  return new Blob([padded, ...parts]);
}
