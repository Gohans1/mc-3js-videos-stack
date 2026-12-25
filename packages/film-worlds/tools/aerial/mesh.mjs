// Height maps from build.py to compact meshes: bun mesh.mjs <place folder> <out folder>
// Flat ground keeps few triangles and walls keep theirs; tile borders stay put, so tiles meet.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";

const [place, out] = process.argv.slice(2);
await MeshoptSimplifier.ready;
await MeshoptEncoder.ready;
const RINGS = [["far", 6, 100], ["outer", 2, 96], ["inner", 0.6, 200]];
const about = Object.fromEntries(RINGS.filter(([name]) => existsSync(join(place, name, `${name}.json`))).map(([name]) => [name, JSON.parse(readFileSync(join(place, name, `${name}.json`), "utf8"))]));

for (const [r, [name, error, side]] of RINGS.entries()) {
  if (!about[name]) continue;
  const { n, metres } = about[name];
  const cell = metres / n;
  const read = (type, ext) => {
    const b = readFileSync(join(place, name, `${name}.${ext}`));
    return new type(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  };
  const height = read(Float32Array, "bin");
  const kind = read(Uint8Array, "kind");
  const inside = about[RINGS[r + 1]?.[0]] ? about[RINGS[r + 1][0]].metres / 2 - cell * 2 : 0;
  const tiles = [];
  const parts = [];
  let bytes = 0;
  const push = (data, stride, index) => {
    const coded = index ? MeshoptEncoder.encodeIndexBuffer(data, data.byteLength / stride, stride) : MeshoptEncoder.encodeVertexBuffer(data, data.byteLength / stride, stride);
    parts.push(coded);
    bytes += coded.length;
    return coded.length;
  };
  let before = 0;
  let after = 0;
  for (let ty = 0; ty < n - 1; ty += side)
    for (let tx = 0; tx < n - 1; tx += side) {
      const w = Math.min(side, n - 1 - tx) + 1;
      const h = Math.min(side, n - 1 - ty) + 1;
      const position = new Float32Array(w * h * 3);
      const attribute = new Float32Array(w * h);
      for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++) {
          const at = (ty + j) * n + tx + i;
          const p = j * w + i;
          position.set([(tx + i + 0.5) * cell - metres / 2, height[at], (ty + j + 0.5) * cell - metres / 2], p * 3);
          attribute[p] = kind[at];
        }
      const index = [];
      for (let j = 0; j + 1 < h; j++)
        for (let i = 0; i + 1 < w; i++) {
          const p = j * w + i;
          const [x, z] = [position[p * 3], position[p * 3 + 2]];
          if (inside && Math.max(Math.abs(x), Math.abs(z), Math.abs(x + cell), Math.abs(z + cell)) < inside) continue;
          const [a, b, c, d] = [p, p + 1, p + w, p + w + 1];
          if (Math.abs(position[a * 3 + 1] - position[d * 3 + 1]) < Math.abs(position[b * 3 + 1] - position[c * 3 + 1])) index.push(a, c, d, a, d, b);
          else index.push(a, c, b, b, c, d);
        }
      if (!index.length) continue;
      const all = Uint32Array.from(index);
      const [kept] = MeshoptSimplifier.simplifyWithAttributes(all, position, 3, attribute, 1, [error * 3], null, 0, error, ["LockBorder", "ErrorAbsolute"]);
      before += all.length / 3;
      after += kept.length / 3;
      const [map, count] = MeshoptEncoder.reorderMesh(kept, true, true);
      const packed = new Int16Array(count * 4);
      const [x0, z0] = [position[0], position[2]];
      for (let p = 0; p < w * h; p++) {
        const to = map[p];
        if (to === 0xffffffff) continue;
        packed.set([Math.round((position[p * 3] - x0) / cell), Math.round(position[p * 3 + 1] * 100), Math.round((position[p * 3 + 2] - z0) / cell), attribute[p]], to * 4);
      }
      const v = push(new Uint8Array(packed.buffer), 8, false);
      const f = push(new Uint8Array(kept.buffer, kept.byteOffset, kept.byteLength), 4, true);
      tiles.push([x0, z0, count, kept.length, v, f]);
    }
  const head = new TextEncoder().encode(JSON.stringify({ metres, cell, tiles }));
  const file = new Uint8Array(4 + head.length + bytes);
  new DataView(file.buffer).setUint32(0, head.length, true);
  file.set(head, 4);
  let at = 4 + head.length;
  for (const p of parts) {
    file.set(p, at);
    at += p.length;
  }
  writeFileSync(join(out, `${name}.ground`), file);
  console.log(name, "triangles", before, "->", after, "file", (file.length / 1e6).toFixed(1), "MB");
}
