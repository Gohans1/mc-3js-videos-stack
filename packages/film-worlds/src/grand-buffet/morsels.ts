import * as THREE from "three";
import { ImprovedNoise } from "three/addons/math/ImprovedNoise.js";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";

import { asset } from "./assets";


const perlin = new ImprovedNoise();
const rough = (x: number, y: number, z: number) => perlin.noise(x, y, z) * 0.7 + perlin.noise(x * 2.3 + 9, y * 2.3, z * 2.3) * 0.3;

type Paint = (at: THREE.Vector3, noise: number, normal: THREE.Vector3) => THREE.Color;
interface Recipe {
  shape: THREE.BufferGeometry;
  lump?: [number, number];
  paint: Paint;
  rough?: number;
  open?: boolean;
  facets?: boolean;
  skin?: { photo: THREE.Texture; wide: number; bump: number };
}

const between = (...stops: string[]) => {
  const colours = stops.map((s) => new THREE.Color(s));
  return (k: number) => {
    const at = THREE.MathUtils.clamp(k, 0, 1) * (colours.length - 1);
    const i = Math.min(colours.length - 2, Math.floor(at));
    return colours[i]!.clone().lerp(colours[i + 1]!, at - i);
  };
};
const flat = (colour: string): Paint => () => new THREE.Color(colour);

function boxWrapped(g: THREE.BufferGeometry, wide: number) {
  const out = g.toNonIndexed();
  const p = out.getAttribute("position");
  const uv = new Float32Array(p.count * 2);
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i);
    b.fromBufferAttribute(p, i + 1).sub(a);
    c.fromBufferAttribute(p, i + 2).sub(a);
    const face = b.cross(c).toArray().map(Math.abs);
    const through = face.indexOf(Math.max(...face));
    const [u, v] = through === 0 ? [1, 2] : through === 1 ? [0, 2] : [0, 1];
    for (let k = i; k < i + 3; k++) uv.set([p.getComponent(k, u!) / wide + through * 0.37, p.getComponent(k, v!) / wide + through * 0.61], k * 2);
  }
  out.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return out;
}

function morsel(name: string, recipe: Recipe) {
  const bare = recipe.shape.index ? recipe.shape.clone() : recipe.shape;
  bare.deleteAttribute("uv");
  bare.deleteAttribute("normal");
  let g = mergeVertices(bare, 1e-5);
  g.computeVertexNormals();
  const p = g.getAttribute("position");
  const n = g.getAttribute("normal");
  const [at, normal] = [new THREE.Vector3(), new THREE.Vector3()];
  const colours = new Float32Array(p.count * 3);
  const [depth, per] = recipe.lump ?? [0, 60];
  for (let i = 0; i < p.count; i++) {
    at.fromBufferAttribute(p, i);
    normal.fromBufferAttribute(n, i);
    const k = rough(at.x * per + 3.1, at.y * per + 7.7, at.z * per);
    recipe.paint(at, k, normal).toArray(colours, i * 3);
    at.addScaledVector(normal, k * depth);
    p.setXYZ(i, at.x, at.y, at.z);
  }
  g.setAttribute("color", new THREE.BufferAttribute(colours, 3));
  if (recipe.facets) g = g.toNonIndexed();
  g.computeVertexNormals();
  if (recipe.skin) g = boxWrapped(g, recipe.skin.wide);
  g.computeBoundingBox();
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: recipe.rough ?? 0.5, side: recipe.open ? THREE.DoubleSide : THREE.FrontSide });
  if (recipe.skin) Object.assign(material, { map: recipe.skin.photo, bumpMap: recipe.skin.photo, bumpScale: recipe.skin.bump });
  material.name = name;
  const mesh = new THREE.Mesh(g, material);
  mesh.castShadow = mesh.receiveShadow = true;
  const out = new THREE.Group();
  out.name = name;
  out.add(mesh);
  out.userData.size = g.boundingBox!.getSize(new THREE.Vector3()).toArray();
  return out;
}

const ball = (r: number, detail = 2, squash: [number, number, number] = [1, 1, 1]) => new THREE.IcosahedronGeometry(r, detail).scale(...squash);
const block = (w: number, h: number, d: number, cuts = 4, soft = 0.45) => {
  const g = new THREE.BoxGeometry(w, h, d, cuts, cuts, cuts);
  const p = g.getAttribute("position");
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.set((p.getX(i) * 2) / w, (p.getY(i) * 2) / h, (p.getZ(i) * 2) / d);
    v.multiplyScalar(THREE.MathUtils.lerp(1, 1.12 / v.length(), soft));
    p.setXYZ(i, (v.x * w) / 2, (v.y * h) / 2, (v.z * d) / 2);
  }
  return g;
};
const along = (points: [number, number, number][], r: number, steps = 10, sides = 7) => {
  const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), steps, r, sides);
  const p = g.getAttribute("position");
  const ring = sides + 1;
  for (const end of [0, steps]) {
    const mid = new THREE.Vector3(...points[end ? points.length - 1 : 0]!);
    for (let i = 0; i < ring; i++) {
      const k = end * ring + i;
      p.setXYZ(k, THREE.MathUtils.lerp(mid.x, p.getX(k), 0.15), THREE.MathUtils.lerp(mid.y, p.getY(k), 0.15), THREE.MathUtils.lerp(mid.z, p.getZ(k), 0.15));
    }
  }
  return g;
};

function leafShape(w: number, l: number, ruffle: number) {
  const g = new THREE.PlaneGeometry(w, l, 7, 9).rotateX(-Math.PI / 2);
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const [u, v] = [p.getX(i) / w, p.getZ(i) / l];
    const width = Math.sqrt(Math.max(0.02, 1 - (2 * v) ** 2)) * (1 + 0.16 * Math.sin(v * 34));
    const edge = Math.abs(u * 2);
    p.setXYZ(i, u * w * width, ruffle * (Math.min(width, 1) * edge ** 2 * (0.5 + 0.8 * Math.sin(v * 15 + u * 4)) + 1.4 * v * v), v * l * (1 + 0.06 * Math.sin(u * 30)));
  }
  return g;
}

function lemonShape() {
  const [r, h, sides] = [0.026, 0.006, 48];
  const reach = [0, 0.15, 0.3, 0.5, 0.7, 0.82, 0.88, 0.93, 1];
  const half = new THREE.LatheGeometry([...reach.map((k) => new THREE.Vector2(k * r, h / 2)), ...reach.toReversed().map((k) => new THREE.Vector2(k * r, -h / 2))], sides, 0, Math.PI);
  return half;
}
const lemonPaint: Paint = (p, k) => {
  const out = Math.hypot(p.x, p.z) / 0.026;
  if (out > 0.96) return between("#e8b915", "#f6d232")(0.5 + k);
  if (out > 0.85) return new THREE.Color("#f8f0c8");
  const wall = Math.abs(((Math.atan2(p.z, p.x) / Math.PI) * 5 + 10) % 1 - 0.5) * 2;
  return between("#f2cf3a", "#f4d856", "#f9edb4")(wall ** 5 + (out < 0.1 ? 1 : 0));
};

const RIB = 0.0265;
function ribMeat(n: number) {
  const [w, h, d] = [n * RIB, 0.026, 0.118];
  const g = new THREE.BoxGeometry(w, h, d, n * 7, 3, 18);
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    const [u, v] = [(2 * x) / w, (2 * z) / d];
    const over = Math.cos(((x + w / 2) / RIB - 0.5) * Math.PI * 2);
    const end = Math.sqrt(Math.max(0, 1 - Math.abs(v) ** 5)) * Math.sqrt(Math.max(0.05, 1 - Math.abs(u) ** (n > 1 ? 24 : 5)));
    const ragged = 1 + 0.035 * Math.sin(x * 260) + 0.03 * Math.sin(x * 97 + 1);
    p.setXYZ(i, x, y * end + (y > 0 ? 0.0024 * over : -0.001 * over) + 0.016 * (1 - v * v), z * ragged);
  }
  return g;
}

function wheelShape(r: number, h: number, rings: number[], sides: number, sweep = Math.PI * 2) {
  return new THREE.LatheGeometry([...rings.map((k) => new THREE.Vector2(k * r, h / 2)), ...rings.toReversed().map((k) => new THREE.Vector2(k * r, -h / 2))], sides, 0, sweep);
}

const JOINT = { high: 0.044, wide: 0.06, long: 0.17 };
const roastCut: Paint = (p) => {
  const out = Math.max(0, Math.hypot(p.x / JOINT.high, p.z / JOINT.wide) + 0.06 * rough(p.x * 45, 2, p.z * 45));
  if (out > 0.955) return between("#4a2614", "#1f0f08")((out - 0.955) / 0.045);
  const fibre = rough(p.x * 330, 5, p.z * 120);
  const meat = between("#a23a34", "#a33e36", "#9c4036", "#8a4a38", "#6d4330", "#573422")(out ** 2).multiplyScalar(0.94 + 0.45 * fibre);
  return meat.lerp(new THREE.Color("#e3bb9c"), 0.7 * THREE.MathUtils.smoothstep(1 - Math.abs(rough(p.x * 34 + 4, 1, p.z * 22)) * 22, 0.2, 0.8) * THREE.MathUtils.smoothstep(rough(p.x * 20, 9, p.z * 20), 0.05, 0.2));
};
const RINGS = Array.from({ length: 19 }, (_, i) => (i / 18) ** 0.8);
const beefSlice = () => wheelShape(1, 0.0055, RINGS, 84).scale(JOINT.high, 1, JOINT.wide);
const STEAK = { wide: 0.025, long: 0.056 };
const steakCut: Paint = (p) => {
  const [u, v] = [p.x / STEAK.wide, p.z / STEAK.long];
  const out = Math.max(0, Math.hypot(u, v) + 0.07 * rough(p.x * 60, 3, p.z * 60));
  if (out > 0.93) return u < -0.25 && Math.abs(v) < 0.8 ? between("#d9b48c", "#b07a4a")((out - 0.93) / 0.07) : between("#7d4a2a", "#54301a")((out - 0.93) / 0.07);
  const fibre = rough(p.x * 150, 5, p.z * 420);
  const meat = between("#9c3f38", "#9c4238", "#95473a", "#845039", "#6e4630", "#573422")(out ** 2.2).multiplyScalar(0.95 + 0.5 * fibre);
  return meat.lerp(new THREE.Color("#c98a6e"), 0.5 * THREE.MathUtils.smoothstep(rough(p.x * 260 + 2, 1, p.z * 90), 0.18, 0.5));
};
const STEAK_RINGS = Array.from({ length: 26 }, (_, i) => (i / 25) ** 0.8);
function roastJoint(skins: Skins) {
  const { high, wide, long } = JOINT;
  const girth = (k: number) => {
    const back = Math.sqrt(Math.max(0, 1 - Math.max(0, (k - 0.62) / 0.38) ** 2.4));
    const tied = 1 - 0.035 * Math.max(0, Math.cos(k * Math.PI * 2 * 5)) ** 6;
    return Math.max(0, back * tied * (1 + 0.05 * Math.sin(k * 7)));
  };
  const side = Array.from({ length: 31 }, (_, i) => i / 30).map((k) => {
    return new THREE.Vector2(girth(k), long * (0.5 - k));
  });
  const crust = morsel("roast beef crust", { shape: new THREE.LatheGeometry(side, 60).scale(high, 1, wide), lump: [0.0032, 55], paint: shaded("#6e4a34", "#d8ac84"), rough: 0.42, skin: { photo: skins.pork, wide: 0.14, bump: 1.5 } });
  const cut = morsel("roast beef cut", { shape: new THREE.LatheGeometry(RINGS.map((k) => new THREE.Vector2(k, long / 2)), 84).scale(high, 1, wide), paint: roastCut, rough: 0.3 });
  const twine = new THREE.MeshStandardMaterial({ color: "#a98c64", roughness: 0.9 });
  twine.name = "kitchen twine";
  const lying = new THREE.Group();
  lying.add(...crust.children, ...cut.children);
  for (let i = 1; i < 4; i++) {
    const loop = new THREE.Mesh(new THREE.TorusGeometry(girth(i / 5) * 0.995, 0.016, 8, 64).rotateX(Math.PI / 2).scale(high, 0.06, wide), twine);
    loop.position.y = long * (0.5 - i / 5);
    lying.add(loop);
  }
  lying.rotation.z = -Math.PI / 2;
  lying.position.y = high * 0.94;
  const out = new THREE.Group();
  out.name = "roast beef joint";
  out.add(lying);
  out.userData.size = [long, high * 2, wide * 2];
  return out;
}

function pastaShape(o: { r: number; wall: number; l: number; sides: number; steps: number; turn?: number; slant?: number; rib?: number }) {
  const at: number[] = [];
  const index: number[] = [];
  const { turn = 0, slant = 0, rib = 0 } = o;
  const loop = [...Array.from({ length: o.steps + 1 }, (_, i) => [o.r, i / o.steps] as const), ...Array.from({ length: o.steps + 1 }, (_, i) => [o.r - o.wall, 1 - i / o.steps] as const)];
  for (const [r, k] of loop)
    for (let i = 0; i < o.sides; i++) {
      const a = (i / o.sides) * Math.PI * 2;
      const ridge = r === o.r ? 1 + (i % 2 ? rib : -rib) : 1;
      const [x, y] = [Math.cos(a) * r * ridge, Math.sin(a) * r * ridge];
      const z = (k - 0.5) * o.l + x * slant * Math.sign(k - 0.5) * Math.abs(k * 2 - 1);
      if (!turn) at.push(x, y, z);
      else {
        const [bend, arc] = [o.l / turn, (z / o.l) * turn];
        at.push((bend + x) * Math.cos(arc) - bend, y, (bend + x) * Math.sin(arc));
      }
    }
  for (let j = 0; j < loop.length; j++)
    for (let i = 0; i < o.sides; i++) {
      const [a, b] = [j * o.sides + i, j * o.sides + ((i + 1) % o.sides)];
      const [c, d] = [((j + 1) % loop.length) * o.sides + i, ((j + 1) % loop.length) * o.sides + ((i + 1) % o.sides)];
      index.push(a, b, c, b, d, c);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
  g.setIndex(index);
  return g;
}

function kernelShape() {
  const g = block(0.0088, 0.0056, 0.0105, 3, 0.5);
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const k = p.getZ(i) / 0.0105 + 0.5;
    const dimple = k > 0.85 && Math.hypot(p.getX(i) / 0.0044, p.getY(i) / 0.0028) < 0.5 ? 0.0012 : 0;
    p.setXYZ(i, p.getX(i) * (0.52 + 0.55 * k), p.getY(i) * (0.7 + 0.35 * k), p.getZ(i) - dimple);
  }
  return g;
}
const kernelPaint: Paint = (p) => between("#fbf3cf", "#fff6cf", "#ffffff", "#ffffff")(p.z / 0.0105 + 0.5);

const TOMATO = 0.0135;
function tomatoShape() {
  const points: THREE.Vector2[] = [];
  for (let i = 0; i <= 16; i++) {
    const a = (i / 16) * Math.PI;
    const dip = 0.2 * Math.exp(-((a / 0.34) ** 2));
    points.push(new THREE.Vector2(Math.max(0, Math.sin(a)) * TOMATO, Math.cos(a) * TOMATO * 1.04 * (1 - dip)));
  }
  return new THREE.LatheGeometry(points.reverse(), 22);
}
const tomatoPaint: Paint = (p, k) => {
  const out = Math.hypot(p.x, p.z);
  if (p.y > 0 && out < 0.0013) return new THREE.Color("#6b4a22");
  if (p.y > 0 && out < 0.0042) return between("#b98a2c", "#d8541e")((out - 0.0013) / 0.0029);
  return between("#b4170a", "#cf2410", "#de3a1c")(p.y / (TOMATO * 2) + 0.5 + k * 0.35);
};
function tomatoHalfShape() {
  const skin = Array.from({ length: 9 }, (_, i) => new THREE.Vector2(Math.sin((i / 8) * (Math.PI / 2)) * TOMATO, -Math.cos((i / 8) * (Math.PI / 2)) * TOMATO));
  const face = [0.93, 0.84, 0.72, 0.58, 0.42, 0.26, 0.1, 0].map((k) => new THREE.Vector2(k * TOMATO, k > 0.3 && k < 0.8 ? -0.0006 : 0));
  return new THREE.LatheGeometry([...skin, ...face], 36);
}
const tomatoHalfPaint: Paint = (p) => {
  if (p.y < -0.0008) return new THREE.Color("#c81f0e");
  const out = Math.hypot(p.x, p.z) / TOMATO;
  if (out > 0.9) return new THREE.Color("#c9200f");
  const lobe = Math.cos(Math.atan2(p.z, p.x) * 3);
  if (out > 0.3 && out < 0.82 && lobe > -0.35) return Math.sin(Math.atan2(p.z, p.x) * 18 + out * 22) > 0.45 ? new THREE.Color("#efcf83") : new THREE.Color("#d2511c");
  return between("#ee8a62", "#e0553a")(out);
};
const cucumberPaint: Paint = (p) => {
  const out = Math.hypot(p.x, p.z) / 0.02;
  if (out > 0.985) return between("#1d4218", "#34651f")(0.5 + 0.5 * Math.sin(Math.atan2(p.z, p.x) * 9));
  if (out > 0.9) return new THREE.Color("#8fb84e");
  if (out > 0.66) return new THREE.Color("#d5e4a0");
  const lobe = Math.cos(Math.atan2(p.z, p.x) * 3);
  const seed = out > 0.3 && Math.sin(Math.atan2(p.z, p.x) * 18) > 0.3 && lobe > -0.5;
  return seed ? new THREE.Color("#f3f0cb") : between("#c9dc8e", "#b9d07b")(out / 0.66 + lobe * 0.2);
};

const bananaPaint: Paint = (p) => {
  const out = Math.hypot(p.x, p.z) / 0.0145;
  const turn = Math.atan2(p.z, p.x);
  const star = Math.cos(turn * 3);
  if (out > 0.15 && out < 0.32 && star > 0.55 && Math.sin(turn * 15) > 0) return new THREE.Color("#c9a566");
  if (out < 0.4) return new THREE.Color("#ecd592").lerp(new THREE.Color("#f8e9b8"), 0.5 + 0.5 * star);
  return between("#fbf0cc", "#faeec4", "#f3dc98")((out - 0.4) / 0.6);
};

function potatoShape(size: [number, number, number], cuts: [THREE.Vector3, number][]) {
  const g = ball(1, 4);
  const p = g.getAttribute("position");
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    for (const [n, d] of cuts) {
      const over = v.dot(n) - d;
      if (over > 0) v.addScaledVector(n, -over * 0.96);
    }
    p.setXYZ(i, v.x * size[0], v.y * size[1], v.z * size[2]);
  }
  return g;
}
const way = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).normalize();

const LEAVES = {
  lettuceA: { cell: 0, size: 0.075, curl: 0.02, frill: 0.011 },
  lettuceB: { cell: 1, size: 0.07, curl: -0.014, frill: 0.012 },
  lettuceC: { cell: 2, size: 0.066, curl: 0.024, frill: 0.01 },
  lolloA: { cell: 3, size: 0.07, curl: 0.018, frill: 0.013 },
  lolloB: { cell: 4, size: 0.064, curl: -0.012, frill: 0.013 },
  spinachA: { cell: 5, size: 0.068, curl: 0.016, frill: 0.004 },
  spinachB: { cell: 6, size: 0.062, curl: -0.013, frill: 0.004 },
  rocketA: { cell: 7, size: 0.08, curl: 0.02, frill: 0.005 },
  rocketB: { cell: 8, size: 0.072, curl: -0.016, frill: 0.005 },
  romaineA: { cell: 9, size: 0.085, curl: 0.026, frill: 0.007 },
  romaineB: { cell: 10, size: 0.078, curl: -0.02, frill: 0.008 },
  chard: { cell: 11, size: 0.066, curl: 0.016, frill: 0.004 },
  curlyParsley: { cell: 12, size: 0.05, curl: 0.014, frill: 0.006 },
  flatParsley: { cell: 15, size: 0.05, curl: 0.012, frill: 0.004 },
  rosemary: { cell: 17, size: 0.085, curl: 0.006, frill: 0.001 },
} as const;
export type LeafName = keyof typeof LEAVES;
function cutLeaf(name: LeafName, material: THREE.Material) {
  const { cell, size, curl, frill } = LEAVES[name];
  const g = new THREE.PlaneGeometry(size, size, 8, 8).rotateX(-Math.PI / 2);
  const p = g.getAttribute("position");
  const uv = g.getAttribute("uv");
  for (let i = 0; i < p.count; i++) {
    const [u, v] = [(2 * p.getX(i)) / size, (2 * p.getZ(i)) / size];
    const edge = Math.abs(u) ** 1.6;
    const wave = Math.sin(v * 7.5 + cell * 2.1 + (u > 0 ? 1.7 : 0)) * edge + 0.6 * Math.sin(u * 8 + cell) * Math.max(0, -v) ** 2;
    p.setY(i, curl * v * v + Math.abs(curl) * 0.7 * edge + frill * wave);
    uv.setXY(i, ((cell % 5) + uv.getX(i)) / 5, 1 - (Math.floor(cell / 5) + 1 - uv.getY(i)) / 4);
  }
  g.computeVertexNormals();
  g.computeBoundingBox();
  const leaf = new THREE.Mesh(g, material);
  leaf.castShadow = leaf.receiveShadow = true;
  const out = new THREE.Group();
  out.name = name;
  out.add(leaf);
  out.userData.size = g.boundingBox!.getSize(new THREE.Vector3()).toArray();
  return out;
}
export async function loadLeaves() {
  const picture = await new THREE.TextureLoader().loadAsync(asset("textures/agy/leaves.png"));
  picture.colorSpace = THREE.SRGBColorSpace;
  picture.anisotropy = 8;
  const material = new THREE.MeshStandardMaterial({ map: picture, bumpMap: picture, bumpScale: 0.9, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.42 });
  material.name = "salad leaves";
  return Object.fromEntries((Object.keys(LEAVES) as LeafName[]).map((name) => [name, cutLeaf(name, material)])) as Record<LeafName, THREE.Group>;
}

const SKINS = { pork: "bbq-bark", beef: "seared-beef", meatball: "meatball-crust", potato: "potato-crust" } as const;
export async function loadSkins() {
  const loader = new THREE.TextureLoader();
  const photos = await Promise.all(
    Object.entries(SKINS).map(async ([food, file]) => {
      const photo = await loader.loadAsync(asset(`textures/agy/${file}.jpg`));
      photo.colorSpace = THREE.SRGBColorSpace;
      photo.wrapS = photo.wrapT = THREE.MirroredRepeatWrapping;
      photo.anisotropy = 8;
      return [food, photo] as const;
    }),
  );
  return Object.fromEntries(photos) as Record<keyof typeof SKINS, THREE.Texture>;
}
type Skins = Awaited<ReturnType<typeof loadSkins>>;
const shaded = (low: string, high: string): Paint => (_, k) => between(low, high)(0.55 + k * 0.9);

function boned(meat: THREE.Group, n: number) {
  const bone = along([[0, 0.004, -0.07], [0, 0.0145, -0.02], [0, 0.0145, 0.02], [0, 0.004, 0.07]], 0.0054, 32, 10).scale(1, 0.8, 1);
  const ends = morsel("rib bone", { shape: bone, lump: [0.0008, 190], paint: (p, k) => between("#6e3a1c", "#c79a68", "#e2c79c")((Math.abs(p.z) - 0.052) / 0.014 + k * 0.5), rough: 0.55 }).children[0] as THREE.Mesh;
  for (let i = 0; i < n; i++) {
    const one = ends.clone();
    one.position.set((i + 0.5 - n / 2) * RIB, -0.001, 0.0015 * Math.sin(i * 2.4));
    meat.add(one);
  }
  for (const o of meat.children) o.position.y += 0.013;
  return meat;
}

export const cutMorsels = (skins: Skins) => {
  const roasted = { lump: [0.0026, 60], paint: shaded("#b08a60", "#fff2dc"), rough: 0.5, skin: { photo: skins.potato, wide: 0.06, bump: 1 } } satisfies Omit<Recipe, "shape">;
  return {
  rice: morsel("rice", { shape: new THREE.CapsuleGeometry(0.0011, 0.0056, 2, 6).rotateX(Math.PI / 2), paint: flat("#ffffff"), rough: 0.5 }),
  pea: morsel("pea", { shape: ball(0.0048, 1), lump: [0.0003, 300], paint: flat("#ffffff"), rough: 0.35 }),
  corn: morsel("corn", { shape: kernelShape(), paint: kernelPaint, rough: 0.28 }),
  chickpea: morsel("chickpea", { shape: ball(0.0062, 2), lump: [0.0012, 170], paint: flat("#ffffff"), rough: 0.5 }),
  potato: morsel("potato", { ...roasted, shape: potatoShape([0.021, 0.0155, 0.016], [[way(0.2, -1, 0.1), 0.35]]) }),
  potatoHalf: morsel("half potato", { ...roasted, shape: potatoShape([0.024, 0.017, 0.018], [[way(0, -1, 0.15), 0.05]]) }),
  potatoWedge: morsel("potato wedge", { ...roasted, shape: potatoShape([0.028, 0.018, 0.018], [[way(0, -0.8, 1), 0.1], [way(0.1, -0.8, -1), 0.1]]) }),
  carrot: morsel("carrot", { shape: wheelShape(0.0135, 0.006, [0, 0.28, 0.4, 0.75, 0.94, 1], 20), lump: [0.0007, 120], paint: (p) => between("#f2b25a", "#f0a144", "#dd7a1c", "#e4821f", "#d8691a")(Math.hypot(p.x, p.z) / 0.0135), rough: 0.4 }),
  bean: morsel("green bean", { shape: along([[0, 0, -0.05], [0.006, 0.002, -0.015], [0.005, 0, 0.02], [-0.006, 0.001, 0.05]], 0.0039), lump: [0.0006, 120], paint: (_, k) => between("#39641a", "#6f9a35")(0.5 + k), rough: 0.35 }),
  pepper: morsel("pepper strip", { shape: along([[-0.004, 0, -0.026], [0.004, 0.003, -0.008], [0.005, 0.003, 0.01], [-0.003, 0, 0.027]], 0.0042, 8, 5).scale(1, 0.55, 1), paint: flat("#ffffff"), rough: 0.25 }),
  beef: morsel("beef strip", { shape: block(0.02, 0.0075, 0.046, 6, 0.28), lump: [0.0075, 62], paint: shaded("#7a4e34", "#f2c9a0"), rough: 0.36, skin: { photo: skins.beef, wide: 0.08, bump: 0.9 } }),
  pork: morsel("glazed pork", { shape: block(0.036, 0.022, 0.032, 6, 0.42), lump: [0.006, 46], paint: shaded("#c8785a", "#ffcfae"), rough: 0.24, skin: { photo: skins.pork, wide: 0.085, bump: 1.1 } }),
  meatball: morsel("meatball", { shape: ball(0.0195, 4), lump: [0.0034, 105], paint: shaded("#9a6c4a", "#ffdcb4"), rough: 0.38, skin: { photo: skins.meatball, wide: 0.055, bump: 1.8 } }),
  ribRack: boned(morsel("rib rack", { shape: ribMeat(13), lump: [0.0034, 70], paint: shaded("#8a5638", "#ffd0a0"), rough: 0.26, skin: { photo: skins.pork, wide: 0.11, bump: 1.3 } }), 13),
  rib: boned(morsel("cut rib", { shape: ribMeat(1), lump: [0.003, 80], paint: shaded("#8a5638", "#ffd0a0"), rough: 0.28, skin: { photo: skins.pork, wide: 0.11, bump: 1.3 } }), 1),
  roastJoint: roastJoint(skins),
  roastSlice: morsel("roast beef slice", { shape: beefSlice(), lump: [0.0012, 40], paint: roastCut, rough: 0.28 }),
  steakSlice: morsel("steak slice", { shape: wheelShape(1, 0.0105, STEAK_RINGS, 110).scale(STEAK.wide, 1, STEAK.long), lump: [0.0022, 46], paint: steakCut, rough: 0.3 }),
  penne: morsel("penne", { shape: pastaShape({ r: 0.0058, wall: 0.0013, l: 0.042, sides: 16, steps: 2, slant: 0.9, rib: 0.045 }), paint: flat("#ffffff"), rough: 0.2 }),
  elbow: morsel("elbow macaroni", { shape: pastaShape({ r: 0.0048, wall: 0.0013, l: 0.027, sides: 10, steps: 6, turn: 2.5 }), paint: flat("#ffffff"), rough: 0.3 }),
  parsley: morsel("parsley", { shape: leafShape(0.011, 0.013, 0.005), paint: flat("#4f8a2c"), rough: 0.6, open: true }),
  cucumber: morsel("cucumber", { shape: wheelShape(0.02, 0.0042, [0, 0.14, 0.3, 0.42, 0.54, 0.66, 0.8, 0.91, 0.97, 1], 36), paint: cucumberPaint, rough: 0.42 }),
  tomato: morsel("cherry tomato", { shape: tomatoShape(), paint: tomatoPaint, rough: 0.16 }),
  tomatoHalf: morsel("half cherry tomato", { shape: tomatoHalfShape(), paint: tomatoHalfPaint, rough: 0.2 }),
  feta: morsel("feta", { shape: block(0.015, 0.012, 0.015), lump: [0.0022, 130], paint: flat("#f4f0e4"), rough: 0.75 }),
  olive: morsel("olive", { shape: ball(0.009, 2, [0.86, 0.86, 1.2]), lump: [0.0005, 140], paint: (p) => between("#ffffff", "#ffffff", "#3a2a1c")(p.z > 0.0095 ? 1 : 0), rough: 0.2 }),
  marshmallow: morsel("marshmallow", { shape: new THREE.CapsuleGeometry(0.0105, 0.008, 5, 18), lump: [0.0006, 90], paint: flat("#ffffff"), rough: 0.85 }),
  banana: morsel("banana slice", { shape: wheelShape(0.0145, 0.009, [0, 0.1, 0.2, 0.28, 0.36, 0.6, 0.9, 1], 30), lump: [0.0008, 110], paint: bananaPaint, rough: 0.4 }),
  brownie: morsel("brownie cube", { shape: block(0.026, 0.022, 0.026, 5), lump: [0.0026, 130], paint: (p, k) => (p.y > 0.0095 ? between("#2b1409", "#4b2611")(0.5 + k) : between("#1d0d06", "#3a1c0e")(0.5 + k)), rough: 0.6 }),
  pineapple: morsel("pineapple", { shape: new THREE.CylinderGeometry(0.02, 0.02, 0.016, 10, 2, false, 0, 1.1), lump: [0.0016, 120], paint: (_, k) => between("#e8b21e", "#f8d75a")(0.5 + k), rough: 0.3 }),
  melon: morsel("melon ball", { shape: ball(0.0125, 2), lump: [0.0006, 100], paint: flat("#ffffff"), rough: 0.25 }),
  ginger: morsel("pickled ginger", { shape: leafShape(0.024, 0.03, 0.012), paint: flat("#f2b9a4"), rough: 0.3, open: true }),
  lemon: morsel("lemon slice", { shape: lemonShape(), paint: lemonPaint, rough: 0.28, open: true }),
  ice: morsel("ice chip", { shape: ball(0.012, 0, [1.35, 0.7, 1]), lump: [0.0065, 120], paint: (_, k) => between("#b9cdd8", "#dbe7ec", "#f7fbfc")(0.5 + k), rough: 0.1, facets: true }),
  };
};
export type Morsels = ReturnType<typeof cutMorsels>;
export type MorselName = keyof Morsels;
