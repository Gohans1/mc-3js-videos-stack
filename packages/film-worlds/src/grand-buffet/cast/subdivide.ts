import * as THREE from "three";

export function roundOff(mesh: THREE.SkinnedMesh) {
  const from = mesh.geometry as THREE.BufferGeometry;
  const index = from.index!;
  const { position, normal } = from.attributes as Record<string, THREE.BufferAttribute>;
  const pairs: [number, number][] = [];
  const seen = new Map<string, number>();
  const count = position!.count;
  const middle = (a: number, b: number) => {
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    const old = seen.get(key);
    if (old !== undefined) return old;
    pairs.push([a, b]);
    seen.set(key, count + pairs.length - 1);
    return count + pairs.length - 1;
  };
  const faces: number[] = [];
  const groups: { start: number; count: number; materialIndex?: number }[] = [];
  for (const group of from.groups.length ? from.groups : [{ start: 0, count: index.count }]) {
    const start = faces.length;
    for (let i = group.start; i < group.start + group.count; i += 3) {
      const [a, b, c] = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
      const [ab, bc, ca] = [middle(a, b), middle(b, c), middle(c, a)];
      faces.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
    }
    groups.push({ ...group, start, count: faces.length - start });
  }
  const grown = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) => {
    const out = new Float32Array((count + pairs.length) * a.itemSize);
    for (let i = 0; i < count; i++) for (let k = 0; k < a.itemSize; k++) out[i * a.itemSize + k] = a.getComponent(i, k);
    pairs.forEach(([p, q], n) => {
      for (let k = 0; k < a.itemSize; k++) out[(count + n) * a.itemSize + k] = (a.getComponent(p, k) + a.getComponent(q, k)) / 2;
    });
    return new THREE.BufferAttribute(out, a.itemSize);
  };
  const to = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(from.attributes)) if (!name.startsWith("skin")) to.setAttribute(name, grown(a));
  const [pa, pb, na, nb, edge, at] = Array.from({ length: 6 }, () => new THREE.Vector3()) as [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
  pairs.forEach(([a, b], n) => {
    pa.fromBufferAttribute(position!, a);
    pb.fromBufferAttribute(position!, b);
    na.fromBufferAttribute(normal!, a);
    nb.fromBufferAttribute(normal!, b);
    edge.subVectors(pb, pa);
    at.addVectors(pa, pb).multiplyScalar(0.5);
    if (na.dot(nb) > 0.2) at.addScaledVector(na, -edge.dot(na) / 8).addScaledVector(nb, edge.dot(nb) / 8);
    to.getAttribute("position").setXYZ(count + n, at.x, at.y, at.z);
    na.add(nb).normalize();
    to.getAttribute("normal").setXYZ(count + n, na.x, na.y, na.z);
  });

  const { skinIndex, skinWeight } = from.attributes;
  const bones = new Uint16Array((count + pairs.length) * 4);
  const weights = new Float32Array((count + pairs.length) * 4);
  const write = (i: number, all: Map<number, number>) => {
    const best = [...all].sort((x, y) => y[1] - x[1]).slice(0, 4);
    const sum = best.reduce((s, [, w]) => s + w, 0) || 1;
    best.forEach(([bone, w], k) => {
      bones[i * 4 + k] = bone;
      weights[i * 4 + k] = w / sum;
    });
  };
  const gather = (into: Map<number, number>, i: number) => {
    for (let k = 0; k < 4; k++) {
      const [bone, w] = [skinIndex!.getComponent(i, k), skinWeight!.getComponent(i, k)];
      if (w > 0) into.set(bone, (into.get(bone) ?? 0) + w);
    }
    return into;
  };
  for (let i = 0; i < count; i++) write(i, gather(new Map(), i));
  pairs.forEach(([a, b], n) => write(count + n, gather(gather(new Map(), a), b)));
  to.setAttribute("skinIndex", new THREE.BufferAttribute(bones, 4));
  to.setAttribute("skinWeight", new THREE.BufferAttribute(weights, 4));

  for (const [name, shapes] of Object.entries(from.morphAttributes)) to.morphAttributes[name as "position"] = shapes!.map(grown);
  to.morphTargetsRelative = from.morphTargetsRelative;
  to.setIndex(faces);
  for (const g of groups) if (from.groups.length) to.addGroup(g.start, g.count, g.materialIndex);
  mesh.geometry = to;
}
