import { basename, dirname, join } from "node:path";
import { Document, NodeIO, type Material } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { meshopt, prune } from "@gltf-transform/functions";
import { MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";

const HELP = `tree-cards.ts: turn a multi-million triangle Poly Haven tree into a light GLB that keeps every leaf shape

Mesh simplifiers melt trees: a leaf or needle twig has few triangles, so cutting them leaves shards. This tool finds each
leaf (connected piece of a leaf material), replaces it with one textured card in the same plane, drops some at random and
grows the rest to keep the same leaf area, then simplifies only the wood. Crown shade is baked into COLOR_0 and the leaf
normals are rounded over the crown. Every variant (node) is put on its own trunk base.

  bun scripts/tools/tree-cards.ts <tree_1k.gltf> <out.glb> [--leaves 30000] [--wood 9000] [--size 1024]

  --leaves <n>  most leaf cards per variant (default 30000)
  --wood <n>    most wood triangles per variant (default 9000)
  --size <px>   texture size (default 1024)
  --tint <r,g,b>  multiply the leaf colour (default 1,1,1)
  --sprigs <u0,v0,u1,v1;...>  conifers: the leaf texture also holds whole sprigs (stem at the bottom of each box). Every modelled
                stem becomes two crossed sprig cards and its loose needles are dropped
  --stem <n>    a leaf piece with at least this many triangles is a stem, with --sprigs (default 24)
  --cones <u0,v0,u1,v1>  pieces mapped here (pine cones) are dropped, with --sprigs
`;

const args = process.argv.slice(2);
if (args.length < 2 || args.includes("--help")) {
  console.log(HELP);
  process.exit(args.includes("--help") ? 0 : 1);
}
const [input, out] = args as [string, string];
const flag = (name: string, fallback: number) => {
  const at = args.indexOf(`--${name}`);
  return at < 0 ? fallback : Number(args[at + 1]);
};
const MAX_LEAVES = flag("leaves", 30000);
const MAX_WOOD = flag("wood", 9000);
const SIZE = flag("size", 1024);
const boxes = (name: string) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1]!.split(";").map((b) => b.split(",").map(Number) as [number, number, number, number]) : []);
const SPRIGS = boxes("sprigs");
const CONES = boxes("cones");
const TINT = args.includes("--tint") ? args[args.indexOf("--tint") + 1]!.split(",").map(Number) : [1, 1, 1];
const STEM = flag("stem", 24);

const dir = dirname(input);
const gltf = JSON.parse(await Bun.file(input).text());
const buffers: ArrayBuffer[] = await Promise.all(gltf.buffers.map((b: { uri: string }) => Bun.file(join(dir, b.uri)).arrayBuffer()));
const WIDTH: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
function read(i: number): Float32Array | Uint32Array | Uint16Array {
  const a = gltf.accessors[i];
  const v = gltf.bufferViews[a.bufferView];
  const Type = a.componentType === 5126 ? Float32Array : a.componentType === 5125 ? Uint32Array : Uint16Array;
  return new Type(buffers[v.buffer]!, (v.byteOffset ?? 0) + (a.byteOffset ?? 0), a.count * WIDTH[a.type]!);
}

interface Soup { pos: Float32Array; nor: Float32Array; uv: Float32Array; col: Float32Array; index: Uint32Array }

function weld(pos: Float32Array) {
  const n = pos.length / 3;
  const size = 2 ** Math.ceil(Math.log2(n * 2));
  const table = new Int32Array(size).fill(-1);
  const same = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    const [x, y, z] = [pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!];
    let h = (Math.imul(Math.round(x * 2e4), 73856093) ^ Math.imul(Math.round(y * 2e4), 19349663) ^ Math.imul(Math.round(z * 2e4), 83492791)) >>> 0;
    for (;;) {
      h &= size - 1;
      const j = table[h]!;
      if (j < 0) {
        table[h] = i;
        same[i] = i;
        break;
      }
      if (Math.abs(pos[j * 3]! - x) < 5e-5 && Math.abs(pos[j * 3 + 1]! - y) < 5e-5 && Math.abs(pos[j * 3 + 2]! - z) < 5e-5) {
        same[i] = j;
        break;
      }
      h++;
    }
  }
  return same;
}

function pieces(pos: Float32Array, index: ArrayLike<number>) {
  const parent = weld(pos);
  const find = (i: number) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
    return i;
  };
  for (let i = 0; i < index.length; i += 3) {
    const a = find(index[i]!);
    for (const j of [index[i + 1]!, index[i + 2]!]) {
      const b = find(j);
      if (a !== b) parent[b] = a;
    }
  }
  const id = new Int32Array(pos.length / 3).fill(-1);
  const names = new Map<number, number>();
  for (let i = 0; i < id.length; i++) {
    const r = find(i);
    let k = names.get(r);
    if (k === undefined) names.set(r, (k = names.size));
    id[i] = k;
  }
  return { id, count: names.size };
}

const random = (i: number) => {
  let t = Math.imul(i ^ (i >>> 15), 0x2c1b3c6d);
  t = Math.imul(t ^ (t >>> 12), 0x297a2d39);
  return ((t ^ (t >>> 15)) >>> 0) / 4294967296;
};

function mainAxes(c: readonly number[]) {
  const mul = (v: number[], s: readonly number[]) => [s[0]! * v[0]! + s[1]! * v[1]! + s[2]! * v[2]!, s[1]! * v[0]! + s[3]! * v[1]! + s[4]! * v[2]!, s[2]! * v[0]! + s[4]! * v[1]! + s[5]! * v[2]!];
  const top = (s: readonly number[], start: number[]) => {
    let v = start;
    for (let i = 0; i < 24; i++) {
      const w = mul(v, s);
      const l = Math.hypot(...w);
      if (l < 1e-20) break;
      v = w.map((x) => x / l);
    }
    return v;
  };
  const a = top(c, [0.57, 0.61, 0.55]);
  const l = mul(a, c).reduce((s, x, i) => s + x * a[i]!, 0);
  const d = [c[0]! - l * a[0]! ** 2, c[1]! - l * a[0]! * a[1]!, c[2]! - l * a[0]! * a[2]!, c[3]! - l * a[1]! ** 2, c[4]! - l * a[1]! * a[2]!, c[5]! - l * a[2]! ** 2];
  let b = top(d, [0.3, -0.5, 0.81]);
  const dot = a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  b = b.map((x, i) => x - dot * a[i]!);
  const m = Math.hypot(...b) || 1;
  return [a, b.map((x) => x / m)] as const;
}

function leafCards(pos: Float32Array, uv: Float32Array, index: ArrayLike<number>): Soup {
  const { id, count } = pieces(pos, index);
  const keep = Math.min(1, MAX_LEAVES / count);
  const grow = 0.94 / Math.sqrt(keep);
  const slot = new Int32Array(count).fill(-1);
  let kept = 0;
  for (let i = 0; i < count; i++) if (random(i + 1) < keep) slot[i] = kept++;
  const sum = new Float64Array(kept * 12);
  const each = (use: (s: number, v: number) => void) => {
    for (let v = 0; v < id.length; v++) {
      const s = slot[id[v]!]!;
      if (s >= 0) use(s, v);
    }
  };
  each((s, v) => {
    const o = s * 12;
    sum[o]!++;
    for (let k = 0; k < 3; k++) sum[o + 1 + k]! += pos[v * 3 + k]!;
    for (let k = 0; k < 2; k++) sum[o + 4 + k]! += uv[v * 2 + k]!;
  });
  for (let s = 0; s < kept; s++) for (let k = 1; k < 6; k++) sum[s * 12 + k]! /= sum[s * 12]!;
  each((s, v) => {
    const o = s * 12;
    const [x, y, z] = [pos[v * 3]! - sum[o + 1]!, pos[v * 3 + 1]! - sum[o + 2]!, pos[v * 3 + 2]! - sum[o + 3]!];
    for (const [k, q] of [x * x, x * y, x * z, y * y, y * z, z * z].entries()) sum[o + 6 + k]! += q;
  });
  const axes = new Float32Array(kept * 6);
  for (let s = 0; s < kept; s++) {
    const [a, b] = mainAxes(Array.from(sum.subarray(s * 12 + 6, s * 12 + 12)));
    axes.set([...a, ...b], s * 6);
  }
  const fit = new Float64Array(kept * 10);
  for (let s = 0; s < kept; s++) fit.set([1e9, -1e9, 1e9, -1e9], s * 10);
  each((s, v) => {
    const [o, f, x] = [s * 12, s * 10, s * 6];
    let [a, b] = [0, 0];
    for (let k = 0; k < 3; k++) {
      const d = pos[v * 3 + k]! - sum[o + 1 + k]!;
      a += d * axes[x + k]!;
      b += d * axes[x + 3 + k]!;
    }
    fit[f] = Math.min(fit[f]!, a);
    fit[f + 1] = Math.max(fit[f + 1]!, a);
    fit[f + 2] = Math.min(fit[f + 2]!, b);
    fit[f + 3] = Math.max(fit[f + 3]!, b);
    const [du, dv] = [uv[v * 2]! - sum[o + 4]!, uv[v * 2 + 1]! - sum[o + 5]!];
    fit[f + 4]! += a * a;
    fit[f + 5]! += b * b;
    fit[f + 6]! += du * a;
    fit[f + 7]! += dv * a;
    fit[f + 8]! += du * b;
    fit[f + 9]! += dv * b;
  });
  const soup: Soup = { pos: new Float32Array(kept * 12), nor: new Float32Array(kept * 12), uv: new Float32Array(kept * 8), col: new Float32Array(kept * 12).fill(1), index: new Uint32Array(kept * 6) };
  for (let s = 0; s < kept; s++) {
    const [o, f, x] = [s * 12, s * 10, s * 6];
    const [a, b] = [axes.subarray(x, x + 3), axes.subarray(x + 3, x + 6)];
    const n = [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
    for (const [c, [i, j]] of ([[0, 2], [1, 2], [1, 3], [0, 3]] as const).entries()) {
      const [p, q] = [fit[f + i]!, fit[f + j]!];
      for (let k = 0; k < 3; k++) {
        soup.pos[o + c * 3 + k] = sum[o + 1 + k]! + (a[k]! * p + b[k]! * q) * grow;
        soup.nor[o + c * 3 + k] = n[k]!;
      }
      for (let k = 0; k < 2; k++) soup.uv[s * 8 + c * 2 + k] = sum[o + 4 + k]! + (fit[f + 6 + k]! / Math.max(fit[f + 4]!, 1e-12)) * p + (fit[f + 8 + k]! / Math.max(fit[f + 5]!, 1e-12)) * q;
    }
    soup.index.set([0, 1, 2, 0, 2, 3].map((k) => s * 4 + k), s * 6);
  }
  console.log(`    ${count} leaves -> ${kept} cards, grown x${grow.toFixed(2)}`);
  return soup;
}

function sprigCards(pos: Float32Array, uv: Float32Array, index: ArrayLike<number>): Soup {
  const { id, count } = pieces(pos, index);
  const triangles = new Uint32Array(count);
  for (let i = 0; i < index.length; i += 3) triangles[id[index[i]!]!]!++;
  const stems = new Map<number, number[]>();
  for (let v = 0; v < id.length; v++) if (triangles[id[v]!]! >= STEM) (stems.get(id[v]!) ?? stems.set(id[v]!, []).get(id[v]!)!).push(v);
  let list = [...stems.values()].filter((vs) => !CONES.some(([a, b, c, d]) => uv[vs[0]! * 2]! > a && uv[vs[0]! * 2]! < c && uv[vs[0]! * 2 + 1]! > b && uv[vs[0]! * 2 + 1]! < d));
  const total = list.length;
  const keep = Math.min(1, MAX_LEAVES / 2 / total);
  list = list.filter((_, i) => random(i + 1) < keep);
  const grow = 1.15 / Math.sqrt(keep);
  const middle = [0, 0];
  for (let i = 0; i < pos.length; i += 3) {
    middle[0]! += (pos[i]! * 3) / pos.length;
    middle[1]! += (pos[i + 2]! * 3) / pos.length;
  }
  const n = list.length * 2;
  const soup: Soup = { pos: new Float32Array(n * 12), nor: new Float32Array(n * 12), uv: new Float32Array(n * 8), col: new Float32Array(n * 12).fill(1), index: new Uint32Array(n * 6) };
  for (const [s, vs] of list.entries()) {
    const c = [0, 0, 0];
    for (const v of vs) for (let k = 0; k < 3; k++) c[k]! += pos[v * 3 + k]! / vs.length;
    const m = [0, 0, 0, 0, 0, 0];
    for (const v of vs) {
      const [x, y, z] = [pos[v * 3]! - c[0]!, pos[v * 3 + 1]! - c[1]!, pos[v * 3 + 2]! - c[2]!];
      for (const [k, q] of [x * x, x * y, x * z, y * y, y * z, z * z].entries()) m[k]! += q;
    }
    let along = mainAxes(m)[0];
    if (along[0]! * (c[0]! - middle[0]!) + along[2]! * (c[2]! - middle[1]!) + along[1]! * 0.3 < 0) along = along.map((x) => -x);
    let [lo, hi] = [1e9, -1e9];
    for (const v of vs) {
      const d = along[0]! * (pos[v * 3]! - c[0]!) + along[1]! * (pos[v * 3 + 1]! - c[1]!) + along[2]! * (pos[v * 3 + 2]! - c[2]!);
      lo = Math.min(lo, d);
      hi = Math.max(hi, d);
    }
    const flat = V.unit(V.cross(along, Math.abs(along[1]!) > 0.95 ? [1, 0, 0] : [0, 1, 0]));
    const [u0, v0, u1, v1] = SPRIGS[Math.floor(random(s + 77) * SPRIGS.length)]!;
    const length = (hi - lo) * grow;
    const half = (length * (u1 - u0)) / (v1 - v0) / 2;
    const roll = (random(s + 991) - 0.5) * 0.9;
    for (const [t, turn] of [roll, roll + 1.25].entries()) {
      const side = flat.map((x, k) => x * Math.cos(turn) + V.cross(along, flat)[k]! * Math.sin(turn));
      const normal = V.cross(along, side);
      const q = s * 2 + t;
      for (const [corner, [a, b, u, v]] of ([[0, -1, u0, v1], [0, 1, u1, v1], [1, 1, u1, v0], [1, -1, u0, v0]] as const).entries()) {
        for (let k = 0; k < 3; k++) {
          soup.pos[q * 12 + corner * 3 + k] = c[k]! + along[k]! * (lo + a * length) + side[k]! * b * half;
          soup.nor[q * 12 + corner * 3 + k] = normal[k]!;
        }
        soup.uv.set([u, v], q * 8 + corner * 2);
      }
      soup.index.set([0, 1, 2, 0, 2, 3].map((k) => q * 4 + k), q * 6);
    }
  }
  console.log(`    ${total} stems -> ${n} sprig cards, grown x${grow.toFixed(2)}`);
  return soup;
}

const V = {
  cross: (a: readonly number[], b: readonly number[]) => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!],
  unit: (a: readonly number[]) => a.map((x) => x / (Math.hypot(...a) || 1)),
};

function wood(pos: Float32Array, nor: Float32Array, uv: Float32Array, index: ArrayLike<number>, target: number): Soup {
  let kept = Uint32Array.from(index);
  const { id, count } = pieces(pos, index);
  if (count > 400) {
    const box = new Float32Array(count * 6).map((_, i) => (i % 6 < 3 ? 1e9 : -1e9));
    for (let v = 0; v < id.length; v++) for (let k = 0; k < 3; k++) {
      const o = id[v]! * 6 + k;
      box[o] = Math.min(box[o]!, pos[v * 3 + k]!);
      box[o + 3] = Math.max(box[o + 3]!, pos[v * 3 + k]!);
    }
    const size = Float32Array.from({ length: count }, (_, i) => Math.hypot(box[i * 6 + 3]! - box[i * 6]!, box[i * 6 + 4]! - box[i * 6 + 1]!, box[i * 6 + 5]! - box[i * 6 + 2]!));
    const least = Float32Array.from(size).sort().at(-Math.min(count, Math.round(target / 14)))!;
    kept = kept.filter((_, i) => size[id[index[i - (i % 3)]!]!]! >= least);
  }
  const [cut] = MeshoptSimplifier.simplify(kept, pos, 3, Math.min(kept.length, target * 3), 1, []);
  const remap = new Map<number, number>();
  const small = Uint32Array.from(cut, (v) => {
    let r = remap.get(v);
    if (r === undefined) remap.set(v, (r = remap.size));
    return r;
  });
  const soup: Soup = { pos: new Float32Array(remap.size * 3), nor: new Float32Array(remap.size * 3), uv: new Float32Array(remap.size * 2), col: new Float32Array(remap.size * 3).fill(1), index: small };
  for (const [v, r] of remap) {
    soup.pos.set(pos.subarray(v * 3, v * 3 + 3), r * 3);
    soup.nor.set(nor.subarray(v * 3, v * 3 + 3), r * 3);
    soup.uv.set(uv.subarray(v * 2, v * 2 + 2), r * 2);
  }
  console.log(`    wood ${index.length / 3} -> ${small.length / 3} triangles`);
  return soup;
}

const GRID = 40;
function shade(leaves: Soup[], woods: Soup[]) {
  const [lo, hi] = [[1e9, 1e9, 1e9], [-1e9, -1e9, -1e9]];
  for (const s of leaves) for (let i = 0; i < s.pos.length; i++) {
    lo[i % 3] = Math.min(lo[i % 3]!, s.pos[i]!);
    hi[i % 3] = Math.max(hi[i % 3]!, s.pos[i]!);
  }
  const step = Math.max(...hi.map((h, i) => h - lo[i]!)) / GRID;
  const filled = new Float32Array(GRID ** 3);
  const cell = (p: readonly number[]) => {
    const c = p.map((v, i) => Math.floor((v - lo[i]!) / step));
    return c.some((v) => v < 0 || v >= GRID) ? -1 : (c[0]! * GRID + c[1]!) * GRID + c[2]!;
  };
  let used = 0;
  for (const s of leaves) for (let i = 0; i < s.pos.length; i += 12) {
    const c = cell([0, 1, 2].map((k) => (s.pos[i + k]! + s.pos[i + 6 + k]!) / 2));
    if (c >= 0) filled[c]!++;
  }
  for (const f of filled) if (f) used++;
  const mean = filled.reduce((a, b) => a + b, 0) / Math.max(1, used);
  const ways = [[0, 1, 0], [0.7, 0.7, 0], [-0.7, 0.7, 0], [0, 0.7, 0.7], [0, 0.7, -0.7], [0.9, 0.2, 0.4], [-0.9, 0.2, -0.4], [0.4, 0.2, -0.9], [-0.4, 0.2, 0.9]];
  const open = (p: number[]) => {
    let light = 0;
    for (const w of ways) {
      let thick = 0;
      for (let d = 1; d <= 14; d++) {
        const c = cell(p.map((v, k) => v + w[k]! * d * step));
        if (c >= 0) thick += Math.min(2, filled[c]! / mean);
      }
      light += Math.exp(-0.42 * thick);
    }
    return 0.16 + 0.84 * Math.min(1, (light / ways.length) * 1.25);
  };
  const centre = [(lo[0]! + hi[0]!) / 2, lo[1]! + (hi[1]! - lo[1]!) * 0.42, (lo[2]! + hi[2]!) / 2];
  for (const s of leaves) for (let i = 0; i < s.pos.length; i += 12) {
    const mid = [0, 1, 2].map((k) => (s.pos[i + k]! + s.pos[i + 6 + k]!) / 2);
    const away = mid.map((v, k) => (v - centre[k]!) / (hi[k]! - lo[k]!));
    const l = Math.hypot(...away) || 1;
    const flat = [s.nor[i]!, s.nor[i + 1]!, s.nor[i + 2]!];
    const side = Math.sign(flat[0]! * away[0]! + flat[1]! * away[1]! + flat[2]! * away[2]!) || 1;
    const n = away.map((v, k) => (v / l) * 0.75 + flat[k]! * side * 0.55 + (k === 1 ? 0.2 : 0));
    const m = Math.hypot(...n) || 1;
    const lit = open(mid);
    for (let c = 0; c < 4; c++) for (let k = 0; k < 3; k++) {
      s.nor[i + c * 3 + k] = n[k]! / m;
      s.col[i + c * 3 + k] = lit;
    }
  }
  for (const s of woods) for (let i = 0; i < s.pos.length; i += 3) s.col.fill(open([s.pos[i]!, s.pos[i + 1]!, s.pos[i + 2]!]), i, i + 3);
}

const wrapped = (pos: Float32Array) => Float32Array.from({ length: (pos.length / 3) * 2 }, (_, i) => {
  const v = (i >> 1) * 3;
  return i % 2 ? pos[v + 1]! / 2 : Math.atan2(pos[v]!, pos[v + 2]!) / (Math.PI * 2);
});

await MeshoptSimplifier.ready;
const doc = new Document();
const buffer = doc.createBuffer();
const scene = doc.createScene();
const isLeaf = (name: string) => /twig|leaf|leaves/i.test(name) && !/branch/i.test(name);

async function bleed(png: Buffer) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const n = info.width * info.height;
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) data[i * 4 + k] = Math.min(255, data[i * 4 + k]! * TINT[k]!);
  const solid = Buffer.alloc(n * 3);
  const mask = Buffer.alloc(n);
  for (let i = 0; i < n; i++) if (data[i * 4 + 3]! > 150) {
    mask[i] = 255;
    data.copy(solid, i * 3, i * 4, i * 4 + 3);
  }
  const raw = { width: info.width, height: info.height };
  for (const sigma of [2, 6, 24, 90]) {
    const [c, a] = await Promise.all([sharp(solid, { raw: { ...raw, channels: 3 } }).blur(sigma).raw().toBuffer(), sharp(mask, { raw: { ...raw, channels: 1 } }).blur(sigma).toColourspace("b-w").raw().toBuffer()]);
    for (let i = 0; i < n; i++) if (!mask[i] && a[i]! > 6) {
      for (let k = 0; k < 3; k++) data[i * 4 + k] = solid[i * 3 + k] = Math.min(255, (c[i * 3 + k]! * 255) / a[i]!);
      mask[i] = 255;
    }
  }
  return sharp(data, { raw: { ...raw, channels: 4 } }).png().toBuffer();
}

const made = new Map<number, Material>();
async function material(i: number) {
  const done = made.get(i);
  if (done) return done;
  const from = gltf.materials[i];
  const uri = (t?: { index: number }) => (t ? join(dir, gltf.images[gltf.textures[t.index].source].uri) : undefined);
  const leaf = isLeaf(from.name);
  const m = doc.createMaterial(from.name).setRoughnessFactor(leaf ? 0.75 : 1).setMetallicFactor(0);
  const colour = uri(from.pbrMetallicRoughness.baseColorTexture)!;
  let picture = sharp(await Bun.file(colour).arrayBuffer()).resize(SIZE, SIZE);
  if (leaf) {
    const alpha = join(dir, "textures", `${from.name}_alpha_1k.png`);
    if (!(await picture.metadata()).hasAlpha && (await Bun.file(alpha).exists())) picture = sharp(await picture.removeAlpha().toBuffer()).joinChannel(await sharp(alpha).resize(SIZE, SIZE).extractChannel(0).toBuffer());
    picture = sharp(await bleed(await picture.png().toBuffer()));
    m.setAlphaMode("MASK").setAlphaCutoff(0.4).setDoubleSided(true);
  }
  m.setBaseColorTexture(doc.createTexture(`${from.name}_diff`).setMimeType("image/webp").setImage(await picture.webp({ quality: 88, alphaQuality: 90, exact: true }).toBuffer()));
  const normal = uri(from.normalTexture);
  if (normal && !leaf) m.setNormalTexture(doc.createTexture(`${from.name}_nor`).setMimeType("image/webp").setImage(await sharp(await Bun.file(normal).arrayBuffer()).resize(SIZE / 2, SIZE / 2).webp({ quality: 88 }).toBuffer()));
  made.set(i, m);
  return m;
}

for (const node of gltf.nodes) {
  if (node.mesh === undefined) continue;
  console.log(node.name);
  const parts: { soup: Soup; material: number; leaf: boolean }[] = [];
  const prims = gltf.meshes[node.mesh].primitives;
  const woodTotal = prims.reduce((s: number, p: { material: number; indices: number }) => s + (isLeaf(gltf.materials[p.material].name) ? 0 : Math.sqrt(gltf.accessors[p.indices].count)), 0);
  for (const p of prims) {
    const [pos, nor, index] = [read(p.attributes.POSITION) as Float32Array, read(p.attributes.NORMAL) as Float32Array, read(p.indices)];
    const uv = p.attributes.TEXCOORD_0 === undefined ? wrapped(pos) : (read(p.attributes.TEXCOORD_0) as Float32Array);
    const leaf = isLeaf(gltf.materials[p.material].name);
    parts.push({ leaf, material: p.material, soup: leaf ? (SPRIGS.length ? sprigCards : leafCards)(pos, uv, index) : wood(pos, nor, uv, index, Math.round((MAX_WOOD * Math.sqrt(index.length)) / woodTotal)) });
  }
  shade(parts.filter((p) => p.leaf).map((p) => p.soup), parts.filter((p) => !p.leaf).map((p) => p.soup));
  let foot = 1e9;
  for (const { soup } of parts.filter((p) => !p.leaf)) for (let i = 1; i < soup.pos.length; i += 3) foot = Math.min(foot, soup.pos[i]!);
  const base = [0, 0, 0];
  for (const { soup } of parts.filter((p) => !p.leaf)) for (let i = 0; i < soup.pos.length; i += 3) if (soup.pos[i + 1]! < foot + 0.35) {
    base[0]! += soup.pos[i]!;
    base[1]!++;
    base[2]! += soup.pos[i + 2]!;
  }
  const mesh = doc.createMesh(node.name);
  for (const { soup, material: m } of parts) {
    for (let i = 0; i < soup.pos.length; i += 3) {
      soup.pos[i]! -= base[0]! / base[1]!;
      soup.pos[i + 1]! -= Math.max(foot, 0);
      soup.pos[i + 2]! -= base[2]! / base[1]!;
    }
    const attribute = (type: "VEC2" | "VEC3", array: Float32Array) => doc.createAccessor().setType(type).setArray(new Float32Array(array)).setBuffer(buffer);
    mesh.addPrimitive(
      doc.createPrimitive()
        .setAttribute("POSITION", attribute("VEC3", soup.pos))
        .setAttribute("NORMAL", attribute("VEC3", soup.nor))
        .setAttribute("TEXCOORD_0", attribute("VEC2", soup.uv))
        .setAttribute("COLOR_0", attribute("VEC3", soup.col))
        .setIndices(doc.createAccessor().setType("SCALAR").setArray(new Uint32Array(soup.index)).setBuffer(buffer))
        .setMaterial(await material(m)),
    );
  }
  scene.addChild(doc.createNode(node.name).setMesh(mesh));
}

await MeshoptEncoder.ready;
await doc.transform(prune(), meshopt({ encoder: MeshoptEncoder, level: "medium" }));
await new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.encoder": MeshoptEncoder }).write(out, doc);
console.log(`${basename(out)} ${(Bun.file(out).size / 1e6).toFixed(1)} MB`);
