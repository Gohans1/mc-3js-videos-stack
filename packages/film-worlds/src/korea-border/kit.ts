import * as THREE from "three";

import { mulberry32 } from "film-stage/random";

export type V3 = readonly [number, number, number];

export type Mat = string;

interface Bucket {
  position: number[];
  normal: number[];
  uv: number[];
  color: number[];
  foot: number[];
  index: number[];
  unbaked: { from: number; to: number; light: V3 }[];
}

export interface RoomMark {
  hero?: string;
  tag?: string;
  box: THREE.Box3;
}

export const INDOORS: V3 = [1.42, 1.38, 1.34];

const BAKED = /^(?!glass|stain|mesh|wrap|mood)/;

export interface BoxOptions {
  bevel?: number;
  ry?: number;
  rx?: number;
  rz?: number;
}

const PLAIN: Record<string, string> = {
  paint: "#c9cbca",
  gloss: "#d4d5d4",
  plastic: "#3a3c3f",
  laminate: "#cfcfca",
  wall: "#d0cfca",
  steel: "#b4b7ba",
  alu: "#c4c7c9",
  chrome: "#d8dadb",
  rubber: "#1f2022",
  mat: "#26282a",
  tread: "#8d9094",
  wood: "#a9855b",
  concrete: "#8b8b87",
  slab: "#8f8d87",
  block: "#a7a49c",
  asphalt: "#424243",
  terrazzo: "#c4c0b8",
  carpet: "#4b5661",
  fabric: "#33415a",
  leather: "#26282b",
  corrugated: "#a9adaf",
  grass: "#4d5a33",
  turf: "#6a6f45",
  gravel: "#8d877a",
  roof: "#4d4a47",
  brick: "#7d5a4d",
};

const tints = new Map<string, readonly [number, number, number]>();
const tintOf = (mat: Mat) => {
  if (mat.startsWith("print_")) return { key: mat, rgb: [1, 1, 1] as const };
  const at = mat.indexOf("#");
  const key = at < 0 ? mat : mat.slice(0, at);
  const hex = at < 0 ? (PLAIN[mat] ?? "#ffffff") : mat.slice(at);
  let rgb = tints.get(hex);
  if (!rgb) {
    const c = new THREE.Color(hex);
    rgb = [c.r, c.g, c.b];
    tints.set(hex, rgb);
  }
  return { key, rgb };
};

const AXES = [
  { n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0] },
  { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
  { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1] },
  { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] },
  { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
  { n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0] },
] as const;

export class Kit {
  private readonly buckets = new Map<string, Bucket>();
  private readonly stack: THREE.Matrix4[] = [new THREE.Matrix4()];
  private readonly random = mulberry32(7);
  private level = 0;
  private light: V3 = [1, 1, 1];
  private bake = "";
  private inside?: V3;
  private hero?: string;
  readonly rooms: RoomMark[] = [];

  constructor(private still = true) {}

  private get top() {
    return this.stack[this.stack.length - 1]!;
  }

  at(x: number, y: number, z: number, ry: number, draw: () => void) {
    return this.with(new THREE.Matrix4().makeRotationY(ry).setPosition(x, y, z), draw);
  }

  stand(x: number, y: number, z: number, ry: number, draw: () => void) {
    const before = this.level;
    this.level = new THREE.Vector3(x, y, z).applyMatrix4(this.top).y;
    try {
      return this.at(x, y, z, ry, draw);
    } finally {
      this.level = before;
    }
  }

  shaded(light: V3, draw: () => void) {
    const before = this.light;
    this.light = [before[0] * light[0], before[1] * light[1], before[2] * light[2]];
    try {
      draw();
    } finally {
      this.light = before;
    }
    return this;
  }

  baked(draw: () => void) {
    return this.tagged("in", draw);
  }

  farOff(draw: () => void) {
    const { still } = this;
    this.still = false;
    try {
      draw();
    } finally {
      this.still = still;
    }
    return this;
  }

  indoors(draw: () => void, light: V3 = INDOORS) {
    if (!this.still) return this.shaded(light, draw);
    const before = this.inside;
    this.inside = light;
    try {
      this.drawInside(draw);
    } finally {
      this.inside = before;
    }
    return this;
  }

  private drawInside(draw: () => void) {
    return this.tagged(this.rooms.at(-1)?.hero === this.hero ? (this.rooms.at(-1)?.tag ?? "in") : "in", draw);
  }

  private tagged(tag: string, draw: () => void) {
    const before = this.bake;
    this.bake = this.still ? tag : "";
    try {
      draw();
    } finally {
      this.bake = before;
    }
    return this;
  }

  heroRoom(name: string, draw: () => void) {
    this.hero = name;
    try {
      draw();
    } finally {
      this.hero = undefined;
    }
    return this;
  }

  markRoom(w: number, h: number, d: number) {
    if (!this.still) return;
    const box = new THREE.Box3(new THREE.Vector3(-w / 2, 0, -d / 2), new THREE.Vector3(w / 2, h, d / 2)).applyMatrix4(this.top);
    this.rooms.push({ hero: this.hero, tag: this.hero && `${this.hero} ${this.rooms.length}`, box });
  }

  lightUnbaked() {
    for (const { color, unbaked } of this.buckets.values()) for (const { from, to, light } of unbaked) for (let i = from * 3; i < to * 3; i++) color[i]! *= light[i % 3]!;
  }

  takeBaked() {
    const out = new Kit();
    for (const [key, b] of this.buckets)
      if (key.includes("@")) {
        out.buckets.set(key, b);
        this.buckets.delete(key);
      }
    out.rooms.push(...this.rooms);
    return out;
  }

  with(matrix: THREE.Matrix4, draw: () => void) {
    this.stack.push(this.top.clone().multiply(matrix));
    try {
      draw();
    } finally {
      this.stack.pop();
    }
    return this;
  }

  stamp(other: Kit) {
    const m = this.top;
    const nm = new THREE.Matrix3().getNormalMatrix(m);
    const v = new THREE.Vector3();
    for (const [key, from] of other.buckets) {
      const b = this.bucket(key);
      const base = b.position.length / 3;
      for (const r of from.unbaked) b.unbaked.push({ ...r, from: r.from + base, to: r.to + base });
      for (let i = 0; i < from.position.length; i += 3) {
        v.fromArray(from.position, i).applyMatrix4(m);
        b.position.push(v.x, v.y, v.z);
        v.fromArray(from.normal, i).applyMatrix3(nm).normalize();
        b.normal.push(v.x, v.y, v.z);
      }
      for (const x of from.uv) b.uv.push(x);
      for (const x of from.color) b.color.push(x);
      for (const x of from.foot) b.foot.push(x);
      const flip = m.determinant() < 0;
      for (let i = 0; i < from.index.length; i += 3) b.index.push(base + from.index[i]!, base + from.index[i + (flip ? 2 : 1)]!, base + from.index[i + (flip ? 1 : 2)]!);
    }
    for (const r of other.rooms) this.rooms.push({ ...r, box: r.box.clone().applyMatrix4(m) });
    return this;
  }

  private bucket(key: string) {
    let b = this.buckets.get(key);
    if (!b) {
      b = { position: [], normal: [], uv: [], color: [], foot: [], index: [], unbaked: [] };
      this.buckets.set(key, b);
    }
    return b;
  }

  strap(mat: Mat, points: readonly V3[], width: number, up: V3 | readonly V3[] = [0, 1, 0], thick = 0.003) {
    const face = new THREE.Vector3();
    const position: number[] = [];
    const uv: number[] = [];
    const index: number[] = [];
    const pts = points.map((p) => new THREE.Vector3(...p));
    let run = 0;
    for (const [i, p] of pts.entries()) {
      const along = pts[Math.min(i + 1, pts.length - 1)]!.clone().sub(pts[Math.max(i - 1, 0)]!).normalize();
      face.set(...((typeof up[0] === "number" ? up : up[i]) as V3));
      const side = along.clone().cross(face).normalize();
      const n = side.clone().cross(along).multiplyScalar(thick / 2);
      side.multiplyScalar(width / 2);
      if (i) run += p.distanceTo(pts[i - 1]!);
      for (const [a, b] of [[-1, 1], [1, 1], [1, -1], [-1, -1]] as const) {
        const q = p.clone().addScaledVector(side, a).addScaledVector(n, b);
        position.push(q.x, q.y, q.z);
        uv.push(run, a * width * 0.5 + b * thick);
      }
      if (i) for (let j = 0; j < 4; j++) {
        const [a, b] = [(i - 1) * 4 + j, (i - 1) * 4 + ((j + 1) % 4)];
        index.push(a, b, a + 4, b, b + 4, a + 4);
      }
    }
    const e = (pts.length - 1) * 4;
    index.push(0, 2, 1, 0, 3, 2, e, e + 1, e + 2, e, e + 2, e + 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(index);
    return this.geo(mat, creaseNormals(g, 0.7));
  }

  geo(mat: Mat, geometry: THREE.BufferGeometry, matrix?: THREE.Matrix4, ownUv = false) {
    const { key, rgb } = tintOf(mat);
    const b = this.bucket(this.bake && BAKED.test(key) ? `${key}@${this.bake}` : key);
    const dim = /^(glow|room|mood)/.test(key) ? ([1, 1, 1] as const) : this.light;
    const m = matrix ? this.top.clone().multiply(matrix) : this.top;
    const nm = new THREE.Matrix3().getNormalMatrix(m);
    const flip = m.determinant() < 0;
    if (!geometry.getAttribute("normal")) geometry.computeVertexNormals();
    const p = geometry.getAttribute("position");
    const n = geometry.getAttribute("normal");
    const uv = geometry.getAttribute("uv");
    const base = b.position.length / 3;
    const v = new THREE.Vector3();
    const ou = ownUv ? 0 : this.random() * 7;
    const ov = ownUv ? 0 : this.random() * 7;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(m);
      b.position.push(v.x, v.y, v.z);
      b.foot.push(v.y - this.level);
      v.fromBufferAttribute(n, i).applyMatrix3(nm).normalize();
      b.normal.push(v.x, v.y, v.z);
      b.uv.push((uv ? uv.getX(i) : 0) + ou, (uv ? uv.getY(i) : 0) + ov);
      b.color.push(rgb[0] * dim[0], rgb[1] * dim[1], rgb[2] * dim[2]);
    }
    if (this.inside && this.bake && !/^(glow|room|mood)/.test(key)) b.unbaked.push({ from: base, to: base + p.count, light: this.inside });
    const count = geometry.index ? geometry.index.count : p.count;
    for (let i = 0; i + 2 < count; i += 3) {
      const a = geometry.index ? geometry.index.getX(i) : i;
      const c = geometry.index ? geometry.index.getX(i + 1) : i + 1;
      const d = geometry.index ? geometry.index.getX(i + 2) : i + 2;
      if (flip) b.index.push(base + a, base + d, base + c);
      else b.index.push(base + a, base + c, base + d);
    }
    return this;
  }

  box(mat: Mat, w: number, h: number, d: number, x: number, y: number, z: number, opts: BoxOptions = {}) {
    const bevel = Math.min(opts.bevel ?? 0.003, w * 0.45, h * 0.45, d * 0.45);
    const matrix = new THREE.Matrix4()
      .makeRotationFromEuler(new THREE.Euler(opts.rx ?? 0, opts.ry ?? 0, opts.rz ?? 0, "YXZ"))
      .setPosition(x, y + h / 2, z);
    const [long, across] = [Math.max(w, h, d), [w, h, d].sort((a, b) => a - b)[1]!];
    const grain = /^(timber|wood)/.test(mat) ? [w, h, d].indexOf(long) : undefined;
    const pieces = across < 0.03 ? Math.ceil(long / 4) : 1;
    if (pieces === 1) return this.geo(mat, bevelledBox(w, h, d, bevel, grain), matrix);
    const step = (size: number) => (size === long ? size / pieces : 0);
    const cut = (size: number) => step(size) || size;
    for (let i = 0; i < pieces; i++) {
      const o = i + 0.5 - pieces / 2;
      this.geo(mat, bevelledBox(cut(w), cut(h), cut(d), bevel, grain), matrix.clone().multiply(new THREE.Matrix4().makeTranslation(step(w) * o, step(h) * o, step(d) * o)));
    }
    return this;
  }

  cyl(
    mat: Mat,
    r: number,
    h: number,
    x: number,
    y: number,
    z: number,
    opts: { r2?: number; sides?: number; axis?: "x" | "y" | "z"; bevel?: number; ry?: number } = {},
  ) {
    const g = bevelledCylinder(r, opts.r2 ?? r, h, opts.sides ?? 24, opts.bevel ?? Math.min(0.002, h * 0.2, r * 0.3));
    const m = new THREE.Matrix4();
    if (opts.axis === "x") m.makeRotationZ(Math.PI / 2);
    else if (opts.axis === "z") m.makeRotationX(Math.PI / 2);
    if (opts.ry) m.premultiply(new THREE.Matrix4().makeRotationY(opts.ry));
    m.setPosition(x, opts.axis === "x" || opts.axis === "z" ? y : y + h / 2, z);
    return this.geo(mat, g, m);
  }

  pipe(mat: Mat, points: readonly V3[], r: number, opts: { bend?: number; sides?: number; closed?: boolean } = {}) {
    const pts = points.map((p) => new THREE.Vector3(...p));
    const curve = roundedPath(pts, opts.bend ?? r * 2.5, opts.closed ?? false);
    const segments = Math.max(1, curve.userData.segments);
    const g = new THREE.TubeGeometry(curve.path, segments, r, opts.sides ?? 10, false);
    const uv = g.getAttribute("uv") as THREE.BufferAttribute;
    const length = curve.path.getLength();
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * length, uv.getY(i) * r * 2 * Math.PI);
    this.geo(mat, g);
    if (!opts.closed)
      for (const [end, toward] of [
        [pts[0]!, pts[1]!],
        [pts[pts.length - 1]!, pts[pts.length - 2]!],
      ] as const) {
        const out = end.clone().sub(toward).normalize();
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), out);
        this.geo(mat, new THREE.CircleGeometry(r, opts.sides ?? 10), new THREE.Matrix4().makeRotationFromQuaternion(q).setPosition(end));
      }
    return this;
  }

  extrude(mat: Mat, shape: THREE.Shape, depth: number, opts: { bevel?: number; matrix?: THREE.Matrix4; curveSegments?: number } = {}) {
    const bevel = opts.bevel ?? 0.003;
    const g = new THREE.ExtrudeGeometry(shape, {
      depth: Math.max(0.0001, depth - 2 * bevel),
      bevelEnabled: bevel > 0,
      bevelSize: bevel,
      bevelOffset: -bevel,
      bevelThickness: bevel,
      bevelSegments: 2,
      curveSegments: opts.curveSegments ?? 10,
    });
    g.translate(0, 0, -depth / 2 + bevel);
    return this.geo(mat, creaseNormals(g), opts.matrix);
  }

  lathe(mat: Mat, profile: readonly (readonly [number, number])[], x: number, y: number, z: number, opts: { sides?: number } = {}) {
    const g = new THREE.LatheGeometry(profile.map(([r, h]) => new THREE.Vector2(r, h)), opts.sides ?? 24);
    const uv = g.getAttribute("uv") as THREE.BufferAttribute;
    const p = g.getAttribute("position");
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2 * Math.PI * Math.hypot(p.getX(i), p.getZ(i)), p.getY(i));
    return this.geo(mat, creaseNormals(g), new THREE.Matrix4().setPosition(x, y, z));
  }

  sheet(mat: Mat, w: number, h: number, x: number, y: number, z: number, opts: { rx?: number; ry?: number; rz?: number; cells?: number } = {}) {
    const n = opts.cells ? Math.max(1, Math.round(Math.max(w, h) / opts.cells)) : 1;
    const g = new THREE.PlaneGeometry(w, h, n, n);
    const uv = g.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w, uv.getY(i) * h);
    return this.geo(
      mat,
      g,
      new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(opts.rx ?? 0, opts.ry ?? 0, opts.rz ?? 0, "YXZ")).setPosition(x, y, z),
    );
  }

  print(key: string, w: number, h: number, x: number, y: number, z: number, opts: { rx?: number; ry?: number; rz?: number; repeat?: number } = {}) {
    const g = new THREE.PlaneGeometry(w, h);
    if (opts.repeat) {
      const uv = g.getAttribute("uv") as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * opts.repeat);
    }
    return this.geo(
      key,
      g,
      new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(opts.rx ?? 0, opts.ry ?? 0, opts.rz ?? 0, "YXZ")).setPosition(x, y, z),
      true,
    );
  }

  stain(key: string, w: number, d: number, x: number, z: number, y = 0.003, ry = 0, matrix?: THREE.Matrix4) {
    return this.geo(key, new THREE.PlaneGeometry(w, d), matrix ?? new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-Math.PI / 2, ry, 0, "YXZ")).setPosition(x, y, z), true);
  }

  floor(mat: Mat, x0: number, z0: number, x1: number, z1: number, y: number, down = false) {
    return this.sheet(mat, x1 - x0, z1 - z0, (x0 + x1) / 2, y, (z0 + z1) / 2, { rx: down ? Math.PI / 2 : -Math.PI / 2 });
  }

  wall(
    mat: Mat,
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    y: number,
    height: number,
    thick = 0.15,
    holes: readonly { u0: number; u1: number; v0: number; v1: number }[] = [],
  ) {
    const length = Math.hypot(x1 - x0, z1 - z0);
    const us = [...new Set([0, length, ...holes.flatMap((h) => [h.u0, h.u1])])].filter((u) => u >= 0 && u <= length).sort((a, b) => a - b);
    return this.at(x0, y, z0, -Math.atan2(z1 - z0, x1 - x0), () => {
      for (let i = 0; i + 1 < us.length; i++) {
        const a = us[i]!;
        const b = us[i + 1]!;
        if (b - a < 1e-4) continue;
        const mid = (a + b) / 2;
        let v = 0;
        for (const h of holes.filter((o) => o.u0 < mid && mid < o.u1).sort((p, q) => p.v0 - q.v0)) {
          if (h.v0 - v > 1e-4) this.box(mat, b - a, h.v0 - v, thick, mid, v, 0, { bevel: 0 });
          v = Math.max(v, h.v1);
        }
        if (height - v > 1e-4) this.box(mat, b - a, height - v, thick, mid, v, 0, { bevel: 0 });
      }
    });
  }

  get keys() {
    return [...this.buckets.keys()];
  }

  get triangles() {
    let n = 0;
    for (const b of this.buckets.values()) n += b.index.length / 3;
    return n;
  }

  build(materials: (key: string) => THREE.Material): THREE.Mesh[] {
    return [...this.buckets].map(([key, b]) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(b.position, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(b.normal, 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute(b.uv, 2));
      g.setAttribute("color", new THREE.Float32BufferAttribute(b.color, 3));
      g.setAttribute("aFoot", new THREE.Float32BufferAttribute(b.foot, 1));
      g.setIndex(b.index);
      const material = materials(key);
      const mesh = new THREE.Mesh(g, material);
      mesh.name = key;
      mesh.castShadow = !material.transparent;
      mesh.receiveShadow = true;
      return mesh;
    });
  }
}

export function bevelledBox(w: number, h: number, d: number, bevel: number, grain?: number): THREE.BufferGeometry {
  const half = [w / 2, h / 2, d / 2];
  const position: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const corner = (axis: number, sign: V3) => {
    const p = [0, 0, 0];
    for (let k = 0; k < 3; k++) p[k] = sign[k]! * (half[k]! - (k === axis ? 0 : bevel));
    return p;
  };
  const push = (p: number[], n: readonly number[], face: (typeof AXES)[number]) => {
    position.push(...p);
    normal.push(...n);
    const [u, v] = [p[0]! * face.u[0] + p[1]! * face.u[1] + p[2]! * face.u[2], p[0]! * face.v[0] + p[1]! * face.v[1] + p[2]! * face.v[2]];
    if (grain !== undefined && face.u[grain]) uv.push(v, u);
    else uv.push(u, v);
    return position.length / 3 - 1;
  };
  for (const [f, face] of AXES.entries()) {
    const axis = f >> 1;
    const ids = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].map(([a, b]) => {
      const s = [0, 1, 2].map((k) => face.n[k]! + face.u[k]! * a! + face.v[k]! * b!) as unknown as V3;
      return push(corner(axis, s), face.n, face);
    });
    index.push(ids[0]!, ids[1]!, ids[2]!, ids[0]!, ids[2]!, ids[3]!);
  }
  if (bevel > 0) {
    const centre = new THREE.Vector3();
    const facing = new THREE.Vector3();
    const [pa, pb, pc] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    const tri = (a: number, b: number, c: number) => {
      pa.fromArray(position, a * 3);
      pb.fromArray(position, b * 3);
      pc.fromArray(position, c * 3);
      centre.copy(pa).add(pb).add(pc);
      facing.copy(pb).sub(pa).cross(pc.clone().sub(pa));
      if (facing.dot(centre) >= 0) index.push(a, b, c);
      else index.push(a, c, b);
    };
    const axisNormal = (k: number, s: number) => [0, 1, 2].map((i) => (i === k ? s : 0));
    for (const [a, b, c] of [
      [0, 1, 2],
      [1, 2, 0],
      [0, 2, 1],
    ] as const)
      for (const sa of [-1, 1])
        for (const sb of [-1, 1]) {
          const face = AXES[a * 2 + (sa > 0 ? 0 : 1)]!;
          const s = (sc: number) => {
            const v = [0, 0, 0];
            v[a] = sa;
            v[b] = sb;
            v[c] = sc;
            return v as unknown as V3;
          };
          const q = [
            push(corner(a, s(-1)), axisNormal(a, sa), face),
            push(corner(a, s(1)), axisNormal(a, sa), face),
            push(corner(b, s(1)), axisNormal(b, sb), face),
            push(corner(b, s(-1)), axisNormal(b, sb), face),
          ];
          tri(q[0]!, q[1]!, q[2]!);
          tri(q[0]!, q[2]!, q[3]!);
        }
    for (const sx of [-1, 1])
      for (const sy of [-1, 1])
        for (const sz of [-1, 1]) {
          const s = [sx, sy, sz] as const;
          tri(
            push(corner(0, s), [sx, 0, 0], AXES[0]),
            push(corner(1, s), [0, sy, 0], AXES[0]),
            push(corner(2, s), [0, 0, sz], AXES[0]),
          );
        }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  return g;
}

function bevelledCylinder(r0: number, r1: number, h: number, sides: number, bevel: number) {
  const slope = Math.atan2(r0 - r1, h);
  const rings: { r: number; y: number; nr: number; ny: number }[] = [
    { r: r0, y: -h / 2 + bevel, nr: Math.cos(slope), ny: Math.sin(slope) },
    { r: r1, y: h / 2 - bevel, nr: Math.cos(slope), ny: Math.sin(slope) },
    { r: r1 - bevel, y: h / 2, nr: 0, ny: 1 },
  ];
  const position: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const ring = (r: number, y: number, nr: number, ny: number, flatUv: boolean) => {
    const start = position.length / 3;
    for (let i = 0; i <= sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const [c, s] = [Math.cos(a), Math.sin(a)];
      position.push(c * r, y, s * r);
      normal.push(c * nr, ny, s * nr);
      if (flatUv) uv.push(c * r, s * r);
      else uv.push(a * r0, y);
    }
    return start;
  };
  const join = (a: number, b: number) => {
    for (let i = 0; i < sides; i++) index.push(a + i, b + i, a + i + 1, a + i + 1, b + i, b + i + 1);
  };
  const cap = (r: number, y: number, up: boolean) => {
    const start = ring(r, y, 0, up ? 1 : -1, true);
    const c = position.length / 3;
    position.push(0, y, 0);
    normal.push(0, up ? 1 : -1, 0);
    uv.push(0, 0);
    for (let i = 0; i < sides; i++) {
      if (up) index.push(c, start + i + 1, start + i);
      else index.push(c, start + i, start + i + 1);
    }
  };
  const low = ring(r0 - bevel, -h / 2, 0, -1, false);
  const side0 = ring(rings[0]!.r, rings[0]!.y, rings[0]!.nr, rings[0]!.ny, false);
  const side1 = ring(rings[1]!.r, rings[1]!.y, rings[1]!.nr, rings[1]!.ny, false);
  const high = ring(rings[2]!.r, rings[2]!.y, 0, 1, false);
  join(low, side0);
  join(side0, side1);
  join(side1, high);
  cap(r1 - bevel, h / 2, true);
  cap(r0 - bevel, -h / 2, false);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  return g;
}

function roundedPath(points: THREE.Vector3[], bend: number, closed: boolean) {
  const pts = points.filter((p, i) => i === 0 || p.distanceTo(points[i - 1]!) > 1e-5);
  if (closed && pts[0]!.distanceTo(pts[pts.length - 1]!) < 1e-5) pts.pop();
  const path = new THREE.CurvePath<THREE.Vector3>();
  let segments = 0;
  const n = pts.length;
  const line = (a: THREE.Vector3, b: THREE.Vector3) => {
    if (a.distanceTo(b) < 1e-5) return;
    path.add(new THREE.LineCurve3(a.clone(), b.clone()));
    segments += 1;
  };
  const cut = (i: number) => {
    const here = pts[i]!;
    const before = pts[(i - 1 + n) % n]!;
    const after = pts[(i + 1) % n]!;
    const r = Math.min(bend, here.distanceTo(before) * 0.49, here.distanceTo(after) * 0.49);
    return {
      into: here.clone().lerp(before, r / here.distanceTo(before)),
      out: here.clone().lerp(after, r / here.distanceTo(after)),
    };
  };
  let from = closed ? cut(0).out : pts[0]!.clone();
  for (let i = 1; i < (closed ? n + 1 : n - 1); i++) {
    const c = cut(i % n);
    line(from, c.into);
    if (c.into.distanceTo(c.out) > 1e-5) {
      path.add(new THREE.QuadraticBezierCurve3(c.into, pts[i % n]!.clone(), c.out));
      segments += 5;
    }
    from = c.out;
  }
  if (!closed) line(from, pts[n - 1]!);
  const length = path.getLength();
  const shortest = Math.min(...path.curves.map((c) => (c instanceof THREE.LineCurve3 ? Infinity : c.getLength() / 5)));
  const walk = Number.isFinite(shortest) ? Math.min(400, Math.ceil(length / Math.max(shortest, 0.004))) : segments;
  return { path, userData: { segments: Math.max(segments, walk) } };
}

export function creaseNormals(geometry: THREE.BufferGeometry, angle = 0.6): THREE.BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  const p = g.getAttribute("position");
  const faces: THREE.Vector3[] = [];
  const at = new Map<string, number[]>();
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const key = (i: number) => `${Math.round(p.getX(i) * 1e5)},${Math.round(p.getY(i) * 1e5)},${Math.round(p.getZ(i) * 1e5)}`;
  for (let f = 0; f < p.count / 3; f++) {
    a.fromBufferAttribute(p, f * 3);
    b.fromBufferAttribute(p, f * 3 + 1);
    c.fromBufferAttribute(p, f * 3 + 2);
    faces.push(b.sub(a).cross(c.sub(a)).clone());
    for (let k = 0; k < 3; k++) {
      const id = key(f * 3 + k);
      const list = at.get(id);
      if (list) list.push(f);
      else at.set(id, [f]);
    }
  }
  const unit = faces.map((n) => n.clone().normalize());
  const limit = Math.cos(angle);
  const normals = new Float32Array(p.count * 3);
  const sum = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    const own = unit[Math.floor(i / 3)]!;
    sum.set(0, 0, 0);
    for (const f of at.get(key(i))!) if (unit[f]!.dot(own) > limit) sum.add(faces[f]!);
    sum.normalize().toArray(normals, i * 3);
  }
  g.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  return g;
}

export const roundRect = (w: number, h: number, r: number, x = 0, y = 0) => {
  const s = new THREE.Shape();
  const [l, b] = [x - w / 2, y - h / 2];
  s.moveTo(l + r, b);
  s.lineTo(l + w - r, b);
  s.absarc(l + w - r, b + r, r, -Math.PI / 2, 0, false);
  s.lineTo(l + w, b + h - r);
  s.absarc(l + w - r, b + h - r, r, 0, Math.PI / 2, false);
  s.lineTo(l + r, b + h);
  s.absarc(l + r, b + h - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(l, b + r);
  s.absarc(l + r, b + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
};

export const polygon = (points: readonly (readonly [number, number])[]) => new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));

export function insideOut(g: THREE.BufferGeometry) {
  const index = g.getIndex()!;
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i);
    index.setX(i, index.getX(i + 2));
    index.setX(i + 2, a);
  }
  const n = g.getAttribute("normal");
  for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
  return g;
}
