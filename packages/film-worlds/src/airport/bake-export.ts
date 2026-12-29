import * as THREE from "three";

import { geometryChecksum } from "./baked-light";

const PAPER = 0.4;

function given({ name, material }: THREE.Mesh) {
  const lamp = /^(?:glow|mood|wash|room)([\d.]+)$/.exec(name);
  const { lit = 0 } = ([material].flat()[0] as THREE.Material).userData as { lit?: number };
  return { radiance: lamp ? Number(lamp[1]) : lit * PAPER, picture: lit > 0 };
}

export function packForBake(targets: readonly THREE.Mesh[], occluders: readonly THREE.Object3D[]): Blob {
  const header: Record<string, unknown>[] = [];
  const parts: BlobPart[] = [];
  const add = (name: string, role: "target" | "lamp" | "occluder", g: THREE.BufferGeometry, matrix: THREE.Matrix4 | null, tint: THREE.Color, radiance = 0, picture = false) => {
    const p = g.getAttribute("position");
    const n = g.getAttribute("normal") ?? g.computeVertexNormals() ?? g.getAttribute("normal");
    const c = g.getAttribute("color");
    const turn = matrix && new THREE.Matrix3().getNormalMatrix(matrix);
    const v = new THREE.Vector3();
    const position = new Float32Array(p.count * 3);
    const normal = new Float32Array(p.count * 3);
    const colour = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      if (matrix) v.applyMatrix4(matrix);
      v.toArray(position, i * 3);
      v.fromBufferAttribute(n, i);
      if (turn) v.applyNormalMatrix(turn);
      v.toArray(normal, i * 3);
      if (c) colour.set([c.getX(i) * tint.r, c.getY(i) * tint.g, c.getZ(i) * tint.b], i * 3);
      else colour.set([tint.r, tint.g, tint.b], i * 3);
    }
    const index = g.index ? Uint32Array.from(g.index.array) : Uint32Array.from({ length: p.count }, (_, i) => i);
    header.push({ name, role, vertices: p.count, triangles: index.length / 3, radiance, picture, checksum: geometryChecksum(position) });
    parts.push(position, normal, colour, index);
  };
  for (const m of targets) {
    const material = m.material as THREE.MeshStandardMaterial;
    const { radiance, picture } = given(m);
    if (radiance) add(m.name, "lamp", m.geometry, null, new THREE.Color(1, 1, 1), radiance, picture);
    else if (!material.transparent) add(m.name, "target", m.geometry, null, new THREE.Color(1, 1, 1));
  }
  const at = new THREE.Matrix4();
  for (const root of occluders) {
    root.updateMatrixWorld(true);
    root.traverseVisible((o) => {
      if (!(o instanceof THREE.Mesh) || o.userData.noBake) return;
      const material = [o.material].flat()[0] as THREE.MeshStandardMaterial;
      if (material.transparent) return;
      const { radiance, picture } = given(o);
      const places = o instanceof THREE.InstancedMesh ? Array.from({ length: o.count }, (_, i) => (o.getMatrixAt(i, at), at.clone().premultiply(o.matrixWorld))) : [o.matrixWorld];
      for (const place of places) add(o.name || "piece", radiance ? "lamp" : "occluder", o.geometry, place, radiance ? new THREE.Color(1, 1, 1) : material.map ? new THREE.Color(0.35, 0.35, 0.35) : material.color, radiance, picture);
    });
  }
  const text = new TextEncoder().encode(JSON.stringify({ meshes: header }));
  const padded = new Uint8Array(Math.ceil((text.length + 4) / 4) * 4).fill(32);
  new DataView(padded.buffer).setUint32(0, padded.length - 4, true);
  padded.set(text, 4);
  return new Blob([padded, ...parts]);
}
