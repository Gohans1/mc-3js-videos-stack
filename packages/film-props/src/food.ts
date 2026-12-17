import * as THREE from "three";
import { ImprovedNoise } from "three/addons/math/ImprovedNoise.js";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { createCanvasTexture } from "film-stage/canvas";
import { clearGlass } from "film-stage/surfaces";

import { pbrCeramic, pbrFabric, pbrMetal, pbrPaper, pbrPlastic } from "./materials";
import { cachedCanvasTexture, createRng, disposeObject3D, shadowed } from "./shared";

export {
  createDiningBooth,
  createPendantLamp,
  type DiningBoothHandle,
  type DiningBoothOptions,
  type PendantLampHandle,
  type PendantLampOptions,
} from "./home";

const perlin = new ImprovedNoise();
const roughNoise = (x: number, y: number, z: number) =>
  perlin.noise(x, y, z) * 0.7 + perlin.noise(x * 2.3 + 9, y * 2.3, z * 2.3) * 0.3;

type PaintFn = (at: THREE.Vector3, noise: number, normal: THREE.Vector3) => THREE.Color;

interface MorselRecipe {
  shape: THREE.BufferGeometry;
  lump?: readonly [number, number];
  paint: PaintFn;
  rough?: number;
  open?: boolean;
  facets?: boolean;
}

function between(...stops: string[]): (k: number) => THREE.Color {
  const colours = stops.map((s) => new THREE.Color(s));
  return (k: number) => {
    const at = THREE.MathUtils.clamp(k, 0, 1) * (colours.length - 1);
    const i = Math.min(colours.length - 2, Math.floor(at));
    return colours[i]!.clone().lerp(colours[i + 1]!, at - i);
  };
}

const flatPaint =
  (colour: string): PaintFn =>
  () =>
    new THREE.Color(colour);

const shadedPaint =
  (low: string, high: string): PaintFn =>
  (_, k) =>
    between(low, high)(0.55 + k * 0.9);

function buildMorselObject(name: string, recipe: MorselRecipe): THREE.Group {
  const bare = recipe.shape.clone();
  recipe.shape.dispose();
  bare.deleteAttribute("uv");
  bare.deleteAttribute("normal");
  let g = mergeVertices(bare, 1e-5);
  bare.dispose();
  g.computeVertexNormals();
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  const n = g.getAttribute("normal") as THREE.BufferAttribute;
  const at = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const colours = new Float32Array(p.count * 3);
  const [depth, per] = recipe.lump ?? [0, 60];
  for (let i = 0; i < p.count; i++) {
    at.fromBufferAttribute(p, i);
    normal.fromBufferAttribute(n, i);
    const k = roughNoise(at.x * per + 3.1, at.y * per + 7.7, at.z * per);
    recipe.paint(at, k, normal).toArray(colours, i * 3);
    at.addScaledVector(normal, k * depth);
    p.setXYZ(i, at.x, at.y, at.z);
  }
  g.setAttribute("color", new THREE.BufferAttribute(colours, 3));
  if (recipe.facets) {
    const nonIdx = g.toNonIndexed();
    g.dispose();
    g = nonIdx;
  }
  g.computeVertexNormals();
  g.computeBoundingBox();

  const material = new THREE.MeshStandardMaterial({
    name,
    vertexColors: true,
    roughness: recipe.rough ?? 0.5,
    side: recipe.open ? THREE.DoubleSide : THREE.FrontSide,
  });
  const mesh = new THREE.Mesh(g, material);
  mesh.castShadow = mesh.receiveShadow = true;
  const out = new THREE.Group();
  out.name = name;
  out.add(mesh);
  const size = g.boundingBox!.getSize(new THREE.Vector3());
  out.userData.size = [size.x, size.y, size.z];
  return out;
}

const ballGeo = (r: number, detail = 2, squash: readonly [number, number, number] = [1, 1, 1]) =>
  new THREE.IcosahedronGeometry(r, detail).scale(squash[0], squash[1], squash[2]);

const softBlockGeo = (w: number, h: number, d: number, cuts = 4, soft = 0.45) => {
  const g = new THREE.BoxGeometry(w, h, d, cuts, cuts, cuts);
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.set((p.getX(i) * 2) / w, (p.getY(i) * 2) / h, (p.getZ(i) * 2) / d);
    v.multiplyScalar(THREE.MathUtils.lerp(1, 1.12 / Math.max(1e-4, v.length()), soft));
    p.setXYZ(i, (v.x * w) / 2, (v.y * h) / 2, (v.z * d) / 2);
  }
  return g;
};

const alongGeo = (points: readonly (readonly [number, number, number])[], r: number, steps = 10, sides = 7) => {
  const g = new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3(points.map((pt) => new THREE.Vector3(pt[0], pt[1], pt[2]))),
    steps,
    r,
    sides,
  );
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  const ring = sides + 1;
  for (const end of [0, steps]) {
    const pt = points[end ? points.length - 1 : 0]!;
    const mid = new THREE.Vector3(pt[0], pt[1], pt[2]);
    for (let i = 0; i < ring; i++) {
      const k = end * ring + i;
      p.setXYZ(
        k,
        THREE.MathUtils.lerp(mid.x, p.getX(k), 0.15),
        THREE.MathUtils.lerp(mid.y, p.getY(k), 0.15),
        THREE.MathUtils.lerp(mid.z, p.getZ(k), 0.15),
      );
    }
  }
  return g;
};

function leafShapeGeo(w: number, l: number, ruffle: number) {
  const g = new THREE.PlaneGeometry(w, l, 7, 9).rotateX(-Math.PI / 2);
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) / w;
    const v = p.getZ(i) / l;
    const width = Math.sqrt(Math.max(0.02, 1 - (2 * v) ** 2)) * (1 + 0.16 * Math.sin(v * 34));
    const edge = Math.abs(u * 2);
    p.setXYZ(
      i,
      u * w * width,
      ruffle * (Math.min(width, 1) * edge ** 2 * (0.5 + 0.8 * Math.sin(v * 15 + u * 4)) + 1.4 * v * v),
      v * l * (1 + 0.06 * Math.sin(u * 30)),
    );
  }
  return g;
}

function wheelShapeGeo(r: number, h: number, rings: readonly number[], sides: number, sweep = Math.PI * 2) {
  return new THREE.LatheGeometry(
    [
      ...rings.map((k) => new THREE.Vector2(k * r, h / 2)),
      ...rings.toReversed().map((k) => new THREE.Vector2(k * r, -h / 2)),
    ],
    sides,
    0,
    sweep,
  );
}

function pastaShapeGeo(o: {
  r: number;
  wall: number;
  l: number;
  sides: number;
  steps: number;
  turn?: number;
  slant?: number;
  rib?: number;
}) {
  const at: number[] = [];
  const index: number[] = [];
  const turn = o.turn ?? 0;
  const slant = o.slant ?? 0;
  const rib = o.rib ?? 0;
  const loop = [
    ...Array.from({ length: o.steps + 1 }, (_, i) => [o.r, i / o.steps] as const),
    ...Array.from({ length: o.steps + 1 }, (_, i) => [o.r - o.wall, 1 - i / o.steps] as const),
  ];
  for (const [r, k] of loop) {
    for (let i = 0; i < o.sides; i++) {
      const a = (i / o.sides) * Math.PI * 2;
      const ridge = r === o.r ? 1 + (i % 2 ? rib : -rib) : 1;
      const x = Math.cos(a) * r * ridge;
      const y = Math.sin(a) * r * ridge;
      const z = (k - 0.5) * o.l + x * slant * Math.sign(k - 0.5) * Math.abs(k * 2 - 1);
      if (!turn) at.push(x, y, z);
      else {
        const bend = o.l / turn;
        const arc = (z / o.l) * turn;
        at.push((bend + x) * Math.cos(arc) - bend, y, (bend + x) * Math.sin(arc));
      }
    }
  }
  for (let j = 0; j < loop.length; j++) {
    for (let i = 0; i < o.sides; i++) {
      const a = j * o.sides + i;
      const b = j * o.sides + ((i + 1) % o.sides);
      const c = ((j + 1) % loop.length) * o.sides + i;
      const d = ((j + 1) % loop.length) * o.sides + ((i + 1) % o.sides);
      index.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
  g.setIndex(index);
  return g;
}

function potatoShapeGeo(size: readonly [number, number, number], cuts: readonly (readonly [THREE.Vector3, number])[]) {
  const g = ballGeo(1, 3);
  const p = g.getAttribute("position") as THREE.BufferAttribute;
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

const JOINT_DIM = { high: 0.044, wide: 0.06, long: 0.17 };
const RINGS_19 = Array.from({ length: 19 }, (_, i) => (i / 18) ** 0.8);
const STEAK_DIM = { wide: 0.025, long: 0.056 };
const STEAK_RINGS = Array.from({ length: 24 }, (_, i) => (i / 23) ** 0.8);

const roastCutPaint: PaintFn = (p) => {
  const out = Math.max(
    0,
    Math.hypot(p.x / JOINT_DIM.high, p.z / JOINT_DIM.wide) + 0.06 * roughNoise(p.x * 45, 2, p.z * 45),
  );
  if (out > 0.955) return between("#4a2614", "#1f0f08")((out - 0.955) / 0.045);
  const fibre = roughNoise(p.x * 330, 5, p.z * 120);
  const meat = between("#a23a34", "#a33e36", "#9c4036", "#8a4a38", "#6d4330", "#573422")(out ** 2).multiplyScalar(
    0.94 + 0.45 * fibre,
  );
  return meat.lerp(
    new THREE.Color("#d8b496"),
    0.7 *
      THREE.MathUtils.smoothstep(1 - Math.abs(roughNoise(p.x * 34 + 4, 1, p.z * 22)) * 22, 0.2, 0.8) *
      THREE.MathUtils.smoothstep(roughNoise(p.x * 20, 9, p.z * 20), 0.05, 0.2),
  );
};

const steakCutPaint: PaintFn = (p) => {
  const u = p.x / STEAK_DIM.wide;
  const v = p.z / STEAK_DIM.long;
  const out = Math.max(0, Math.hypot(u, v) + 0.07 * roughNoise(p.x * 60, 3, p.z * 60));
  if (out > 0.93) {
    return u < -0.25 && Math.abs(v) < 0.8
      ? between("#d2ae86", "#b07a4a")((out - 0.93) / 0.07)
      : between("#7d4a2a", "#54301a")((out - 0.93) / 0.07);
  }
  const fibre = roughNoise(p.x * 150, 5, p.z * 420);
  const meat = between("#9c3f38", "#9c4238", "#95473a", "#845039", "#6e4630", "#573422")(out ** 2.2).multiplyScalar(
    0.95 + 0.5 * fibre,
  );
  return meat.lerp(
    new THREE.Color("#c98a6e"),
    0.5 * THREE.MathUtils.smoothstep(roughNoise(p.x * 260 + 2, 1, p.z * 90), 0.18, 0.5),
  );
};

function createNigiriMorsel(): THREE.Group {
  const g = new THREE.Group();
  g.name = "nigiri";
  const rice = buildMorselObject("nigiri rice", {
    shape: softBlockGeo(0.032, 0.018, 0.058, 4, 0.55),
    lump: [0.0018, 180],
    paint: shadedPaint("#cfc8b6", "#d8d4c8"),
    rough: 0.65,
  });
  const fish = buildMorselObject("nigiri salmon", {
    shape: softBlockGeo(0.036, 0.01, 0.068, 5, 0.45),
    lump: [0.001, 140],
    paint: (p) => {
      const stripe = 0.5 + 0.5 * Math.sin(p.z * 260 + p.x * 60);
      return stripe > 0.8 ? new THREE.Color("#d8b8a4") : between("#c85a32", "#d47244")(0.5 + p.y * 50);
    },
    rough: 0.25,
  });
  fish.position.y = 0.011;
  g.add(rice, fish);
  g.userData.size = [0.036, 0.026, 0.068];
  return g;
}

function createSkewerMorsel(banana: THREE.Group, marshmallow: THREE.Group, brownie: THREE.Group, strawberry: THREE.Group): THREE.Group {
  const g = new THREE.Group();
  g.name = "skewer";
  const wood = new THREE.MeshStandardMaterial({ color: "#c29c64", roughness: 0.8 });
  const stick = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0016, 0.0016, 0.21, 6).rotateZ(Math.PI / 2),
    wood,
  );
  stick.position.y = 0.013;
  g.add(stick);
  const items = [strawberry, banana, marshmallow, brownie, strawberry] as const;
  items.forEach((src, i) => {
    const bit = src.clone();
    const upright = src === banana || src === marshmallow;
    bit.rotation.set(0, upright ? 0 : i, upright ? Math.PI / 2 : 0);
    bit.position.set(-0.045 + i * 0.026, 0.013, 0);
    g.add(bit);
  });
  g.userData.size = [0.21, 0.03, 0.03];
  return g;
}

const buildPorkCubeMorsel = () =>
  buildMorselObject("porkCube", {
    shape: softBlockGeo(0.034, 0.022, 0.03, 5, 0.42),
    lump: [0.005, 46],
    paint: shadedPaint("#723018", "#b8643a"),
    rough: 0.24,
  });

const buildPenneMorsel = () =>
  buildMorselObject("penne", {
    shape: pastaShapeGeo({ r: 0.0058, wall: 0.0013, l: 0.042, sides: 14, steps: 2, slant: 0.9, rib: 0.045 }),
    paint: flatPaint("#d4bc7a"),
    rough: 0.25,
  });

const buildParsleyMorsel = () =>
  buildMorselObject("parsley", {
    shape: leafShapeGeo(0.011, 0.013, 0.005),
    paint: flatPaint("#4f8a2c"),
    rough: 0.6,
    open: true,
  });

export type MorselCatalog = ReturnType<typeof createMorselCatalog>;
export type MorselName = keyof MorselCatalog;

export function createMorselCatalog() {
  const way = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).normalize();
  const tomatoR = 0.0135;
  const tomatoPts: THREE.Vector2[] = [];
  for (let i = 0; i <= 16; i++) {
    const a = (i / 16) * Math.PI;
    const dip = 0.2 * Math.exp(-((a / 0.34) ** 2));
    tomatoPts.push(new THREE.Vector2(Math.max(0, Math.sin(a)) * tomatoR, Math.cos(a) * tomatoR * 1.04 * (1 - dip)));
  }
  const tomatoHalfPts = [
    ...Array.from({ length: 9 }, (_, i) =>
      new THREE.Vector2(Math.sin((i / 8) * (Math.PI / 2)) * tomatoR, -Math.cos((i / 8) * (Math.PI / 2)) * tomatoR),
    ),
    ...[0.93, 0.84, 0.72, 0.58, 0.42, 0.26, 0.1, 0].map(
      (k) => new THREE.Vector2(k * tomatoR, k > 0.3 && k < 0.8 ? -0.0006 : 0),
    ),
  ];

  const rice = buildMorselObject("rice", {
    shape: new THREE.CapsuleGeometry(0.0011, 0.0056, 2, 6).rotateX(Math.PI / 2),
    paint: flatPaint("#d4d0c4"),
    rough: 0.5,
  });
  const pea = buildMorselObject("pea", {
    shape: ballGeo(0.0048, 1),
    lump: [0.0003, 300],
    paint: flatPaint("#76a43c"),
    rough: 0.35,
  });
  const corn = buildMorselObject("corn", {
    shape: softBlockGeo(0.0088, 0.0056, 0.0105, 3, 0.5),
    paint: (p) => between("#d4b43c", "#d8c456", "#d8ce8a")(p.z / 0.0105 + 0.5),
    rough: 0.28,
  });
  const chickpea = buildMorselObject("chickpea", {
    shape: ballGeo(0.0062, 2),
    lump: [0.0012, 170],
    paint: flatPaint("#cfa668"),
    rough: 0.5,
  });
  const potato = buildMorselObject("potato", {
    shape: potatoShapeGeo([0.021, 0.0155, 0.016], [[way(0.2, -1, 0.1), 0.35]]),
    lump: [0.0024, 60],
    paint: shadedPaint("#9e784c", "#d8c096"),
    rough: 0.5,
  });
  const potatoHalf = buildMorselObject("potatoHalf", {
    shape: potatoShapeGeo([0.024, 0.017, 0.018], [[way(0, -1, 0.15), 0.05]]),
    lump: [0.0024, 60],
    paint: shadedPaint("#9e784c", "#d8c096"),
    rough: 0.5,
  });
  const potatoWedge = buildMorselObject("potatoWedge", {
    shape: potatoShapeGeo([0.028, 0.018, 0.018], [[way(0, -0.8, 1), 0.1], [way(0.1, -0.8, -1), 0.1]]),
    lump: [0.0024, 60],
    paint: shadedPaint("#9e784c", "#d8c096"),
    rough: 0.5,
  });
  const carrot = buildMorselObject("carrot", {
    shape: wheelShapeGeo(0.0135, 0.006, [0, 0.28, 0.4, 0.75, 0.94, 1], 18),
    lump: [0.0007, 120],
    paint: (p) => between("#d69a48", "#d48a38", "#c86a1c", "#c85d18")(Math.hypot(p.x, p.z) / 0.0135),
    rough: 0.4,
  });
  const bean = buildMorselObject("bean", {
    shape: alongGeo([[0, 0, -0.05], [0.006, 0.002, -0.015], [0.005, 0, 0.02], [-0.006, 0.001, 0.05]], 0.0039),
    lump: [0.0006, 120],
    paint: (_, k) => between("#39641a", "#6f9a35")(0.5 + k),
    rough: 0.35,
  });
  const pepper = buildMorselObject("pepper", {
    shape: alongGeo([[-0.004, 0, -0.026], [0.004, 0.003, -0.008], [0.005, 0.003, 0.01], [-0.003, 0, 0.027]], 0.0042, 8, 5).scale(1, 0.55, 1),
    paint: flatPaint("#b83622"),
    rough: 0.25,
  });
  const beefStrip = buildMorselObject("beefStrip", {
    shape: softBlockGeo(0.02, 0.0075, 0.046, 5, 0.28),
    lump: [0.006, 62],
    paint: shadedPaint("#4d2c1b", "#8a5a3c"),
    rough: 0.36,
  });
  const porkCube = buildPorkCubeMorsel();
  const meatball = buildMorselObject("meatball", {
    shape: ballGeo(0.0195, 3),
    lump: [0.003, 105],
    paint: shadedPaint("#5a3420", "#8e5838"),
    rough: 0.38,
  });
  const roastSlice = buildMorselObject("roastSlice", {
    shape: wheelShapeGeo(1, 0.0055, RINGS_19, 48).scale(JOINT_DIM.high, 1, JOINT_DIM.wide),
    lump: [0.0012, 40],
    paint: roastCutPaint,
    rough: 0.28,
  });
  const steakSlice = buildMorselObject("steakSlice", {
    shape: wheelShapeGeo(1, 0.0105, STEAK_RINGS, 56).scale(STEAK_DIM.wide, 1, STEAK_DIM.long),
    lump: [0.002, 46],
    paint: steakCutPaint,
    rough: 0.3,
  });
  const salmonFillet = buildMorselObject("salmonFillet", {
    shape: softBlockGeo(0.055, 0.024, 0.12, 5, 0.35),
    lump: [0.002, 55],
    paint: (p, k) => {
      const flake = Math.abs(Math.sin(p.z * 110 + p.x * 30));
      return flake > 0.88 ? new THREE.Color("#d8b69c") : between("#b44a2a", "#cf7248")(0.5 + k * 0.6);
    },
    rough: 0.32,
  });
  const penne = buildPenneMorsel();
  const elbow = buildMorselObject("elbow", {
    shape: pastaShapeGeo({ r: 0.0048, wall: 0.0013, l: 0.027, sides: 10, steps: 6, turn: 2.5 }),
    paint: flatPaint("#d4bc7a"),
    rough: 0.3,
  });
  const parsley = buildParsleyMorsel();
  const saladLeaf = buildMorselObject("saladLeaf", {
    shape: leafShapeGeo(0.058, 0.072, 0.014),
    paint: (p, k) => between("#2d5a1c", "#6a9e3a")(0.5 + k * 0.5 + (p.z / 0.07) * 0.25),
    rough: 0.45,
    open: true,
  });
  const cucumber = buildMorselObject("cucumber", {
    shape: wheelShapeGeo(0.02, 0.0042, [0, 0.14, 0.3, 0.42, 0.54, 0.66, 0.8, 0.91, 0.97, 1], 28),
    paint: (p) => {
      const out = Math.hypot(p.x, p.z) / 0.02;
      if (out > 0.96) return new THREE.Color("#2a5420");
      if (out > 0.84) return new THREE.Color("#8fb84e");
      return new THREE.Color("#c2d492");
    },
    rough: 0.42,
  });
  const tomato = buildMorselObject("tomato", {
    shape: new THREE.LatheGeometry(tomatoPts.toReversed(), 18),
    paint: (p, k) => {
      const out = Math.hypot(p.x, p.z);
      if (p.y > 0 && out < 0.002) return new THREE.Color("#6b4a22");
      return between("#a81c0c", "#c82c18")(p.y / (tomatoR * 2) + 0.5 + k * 0.3);
    },
    rough: 0.18,
  });
  const tomatoHalf = buildMorselObject("tomatoHalf", {
    shape: new THREE.LatheGeometry(tomatoHalfPts, 24),
    paint: (p) => {
      if (p.y < -0.0008) return new THREE.Color("#b81f0e");
      const out = Math.hypot(p.x, p.z) / tomatoR;
      if (out > 0.88) return new THREE.Color("#b9200f");
      return between("#d47e58", "#c84c32")(out);
    },
    rough: 0.22,
  });
  const feta = buildMorselObject("feta", {
    shape: softBlockGeo(0.015, 0.012, 0.015),
    lump: [0.002, 130],
    paint: flatPaint("#d6d2c6"),
    rough: 0.75,
  });
  const olive = buildMorselObject("olive", {
    shape: ballGeo(0.009, 2, [0.86, 0.86, 1.2]),
    lump: [0.0005, 140],
    paint: (p) => (p.z > 0.0095 ? new THREE.Color("#3a2a1c") : new THREE.Color("#2b2026")),
    rough: 0.22,
  });
  const marshmallow = buildMorselObject("marshmallow", {
    shape: new THREE.CapsuleGeometry(0.0105, 0.008, 4, 14),
    lump: [0.0006, 90],
    paint: flatPaint("#d6d2c8"),
    rough: 0.85,
  });
  const banana = buildMorselObject("banana", {
    shape: wheelShapeGeo(0.0145, 0.009, [0, 0.2, 0.36, 0.65, 0.9, 1], 22),
    lump: [0.0007, 110],
    paint: (p) => between("#cfb87c", "#d6ca98")(Math.hypot(p.x, p.z) / 0.0145),
    rough: 0.4,
  });
  const brownie = buildMorselObject("brownie", {
    shape: softBlockGeo(0.026, 0.022, 0.026, 4),
    lump: [0.0024, 130],
    paint: (p, k) => (p.y > 0.0095 ? between("#2b1409", "#4b2611")(0.5 + k) : between("#1d0d06", "#3a1c0e")(0.5 + k)),
    rough: 0.6,
  });
  const pineapple = buildMorselObject("pineapple", {
    shape: new THREE.CylinderGeometry(0.02, 0.02, 0.016, 10, 2, false, 0, 1.1),
    lump: [0.0014, 120],
    paint: (_, k) => between("#c8981c", "#d6bc4c")(0.5 + k),
    rough: 0.3,
  });
  const melon = buildMorselObject("melon", {
    shape: ballGeo(0.0125, 2),
    lump: [0.0006, 100],
    paint: flatPaint("#cf7c38"),
    rough: 0.25,
  });
  const ginger = buildMorselObject("ginger", {
    shape: leafShapeGeo(0.024, 0.03, 0.012),
    paint: flatPaint("#d4a490"),
    rough: 0.3,
    open: true,
  });
  const lemon = buildMorselObject("lemon", {
    shape: wheelShapeGeo(0.026, 0.006, [0, 0.2, 0.5, 0.82, 0.92, 1], 28, Math.PI),
    paint: (p, k) => {
      const out = Math.hypot(p.x, p.z) / 0.026;
      if (out > 0.94) return between("#c89e18", "#d4b42c")(0.5 + k);
      if (out > 0.84) return new THREE.Color("#d6d0b4");
      return between("#cfb236", "#d6c054")(out);
    },
    rough: 0.28,
    open: true,
  });
  const strawberry = buildMorselObject("strawberry", {
    shape: new THREE.ConeGeometry(0.014, 0.032, 12).scale(1, -1, 1),
    lump: [0.0012, 180],
    paint: (p, k) => (p.y > 0.011 ? new THREE.Color("#3a6e24") : between("#9c1c16", "#c42c22")(0.5 + k)),
    rough: 0.32,
  });
  const mashedPotato = buildMorselObject("mashedPotato", {
    shape: ballGeo(0.032, 3, [1, 0.65, 1]),
    lump: [0.0045, 70],
    paint: shadedPaint("#c8bf9e", "#d6d0b4"),
    rough: 0.65,
  });
  const pastryTart = buildMorselObject("pastryTart", {
    shape: wheelShapeGeo(0.032, 0.018, [0, 0.4, 0.72, 0.88, 1], 24),
    lump: [0.0012, 95],
    paint: (p) => (p.y > 0.004 && Math.hypot(p.x, p.z) < 0.022 ? new THREE.Color("#7a2224") : new THREE.Color("#b8884c")),
    rough: 0.48,
  });
  const croissant = buildMorselObject("croissant", {
    shape: alongGeo([[-0.045, 0.005, 0.015], [-0.02, 0.02, -0.006], [0, 0.024, -0.01], [0.02, 0.02, -0.006], [0.045, 0.005, 0.015]], 0.016, 12, 10),
    lump: [0.0022, 85],
    paint: shadedPaint("#8c5422", "#c88e46"),
    rough: 0.44,
  });
  const nigiri = createNigiriMorsel();
  const skewer = createSkewerMorsel(banana, marshmallow, brownie, strawberry);

  return {
    rice,
    pea,
    corn,
    chickpea,
    potato,
    potatoHalf,
    potatoWedge,
    carrot,
    bean,
    pepper,
    beefStrip,
    porkCube,
    meatball,
    roastSlice,
    steakSlice,
    salmonFillet,
    penne,
    elbow,
    parsley,
    saladLeaf,
    cucumber,
    tomato,
    tomatoHalf,
    feta,
    olive,
    marshmallow,
    banana,
    brownie,
    pineapple,
    melon,
    ginger,
    lemon,
    strawberry,
    mashedPotato,
    pastryTart,
    croissant,
    nigiri,
    skewer,
  };
}

export interface FoodMoundMixItem {
  food: THREE.Object3D;
  count: number;
  tones?: readonly string[];
  tilt?: number;
  scale?: readonly [number, number];
  deep?: number;
}

export interface FoodMoundOptions {
  width?: number;
  depth?: number;
  dome?: number;
  baseColor?: THREE.ColorRepresentation;
  wet?: boolean;
  sauce?: number;
  round?: boolean;
  seed?: number;
  mix?: readonly FoodMoundMixItem[];
}

export interface FoodMoundHandle {
  group: THREE.Group;
  dispose: () => void;
}

function scatterFoodGroup(
  food: THREE.Object3D,
  matrices: readonly THREE.Matrix4[],
  tones?: readonly string[],
  rand?: () => number,
  borrowed = false,
): THREE.Group {
  const holder = new THREE.Group();
  holder.name = food.name || "FoodScatter";
  const toneColors = tones?.map((t) => new THREE.Color(t));
  const c = new THREE.Color();

  food.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const im = new THREE.InstancedMesh(obj.geometry, obj.material, Math.max(1, matrices.length));
    im.count = matrices.length;
    im.castShadow = im.receiveShadow = true;
    if (borrowed) {
      im.userData.borrowedGeometry = true;
      im.userData.borrowedMaterial = true;
    }
    const m = new THREE.Matrix4();
    matrices.forEach((spot, i) => {
      m.copy(spot);
      if (!obj.position.equals(new THREE.Vector3())) {
        m.multiply(new THREE.Matrix4().makeTranslation(obj.position.x, obj.position.y, obj.position.z));
      }
      im.setMatrixAt(i, m);
      if (toneColors && toneColors.length > 0 && rand) {
        const pick = toneColors[Math.floor(rand() * toneColors.length)]!;
        im.setColorAt(i, c.copy(pick).multiplyScalar(0.86 + rand() * 0.22));
      }
    });
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    holder.add(im);
  });

  return holder;
}

export function createFoodMound(opts: FoodMoundOptions = {}): FoodMoundHandle {
  const w = Math.max(0.06, opts.width ?? 0.295);
  const d = Math.max(0.06, opts.depth ?? 0.5);
  const dome = Math.max(0.005, opts.dome ?? 0.045);
  const seed = opts.seed ?? 1;
  const rand = createRng(seed);
  const round = opts.round ?? false;
  const sauce = opts.sauce ?? 0;

  const lumps = [0, 1, 2, 3].map(() => [rand() - 0.5, rand() - 0.5, 0.3 + rand() * 0.7] as const);
  const heightAt = (x: number, z: number) => {
    const u = (2 * x) / w;
    const v = (2 * z) / d;
    const bulge = lumps.reduce((sum, [a, b, k]) => sum + k * Math.exp(-((u - a) ** 2 + (v - b) ** 2) * 5), 0);
    const edge = round ? 1 - u * u - v * v : (1 - u ** 4) * (1 - v ** 4);
    return dome * Math.sqrt(Math.max(0, edge)) * (0.72 + 0.16 * bulge);
  };

  const bed = round
    ? new THREE.RingGeometry(0, 0.5, 28, 6).rotateX(-Math.PI / 2).scale(w, 1, d)
    : new THREE.PlaneGeometry(w, d, 20, 26).rotateX(-Math.PI / 2);
  const bp = bed.getAttribute("position") as THREE.BufferAttribute;
  const low = (round ? 0.01 : 0.003) - sauce;
  for (let i = 0; i < bp.count; i++) {
    bp.setY(
      i,
      Math.max(
        0,
        heightAt(bp.getX(i), bp.getZ(i)) - low + Math.sin(bp.getX(i) * 170) * Math.sin(bp.getZ(i) * 150) * 0.0015,
      ),
    );
  }
  bed.computeVertexNormals();

  const underMat = new THREE.MeshStandardMaterial({
    name: "FoodBed",
    color: opts.baseColor ?? "#8e2d14",
    roughness: sauce ? 0.16 : opts.wet ? 0.3 : 0.7,
  });

  const group = new THREE.Group();
  group.name = "FoodMound";
  const bedMesh = new THREE.Mesh(bed, underMat);
  bedMesh.receiveShadow = true;
  group.add(bedMesh);

  const callerMix = opts.mix !== undefined;
  let mix = opts.mix;
  if (!mix) {
    mix = [
      { food: buildPenneMorsel(), count: 140, tilt: 0.7, deep: 0.016 },
      { food: buildParsleyMorsel(), count: 28, tilt: 0.7, deep: 0.008 },
    ];
  }

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();

  for (const part of mix) {
    const count = Math.max(1, part.count);
    const cols = Math.max(1, Math.round(Math.sqrt((count * w) / d)));
    const rows = Math.max(1, Math.ceil(count / cols));
    const tilt = part.tilt ?? 0.5;
    const scaleRange = part.scale ?? [0.88, 1.1];
    const deep = part.deep ?? 0.006;
    const fSize = (part.food.userData.size as [number, number, number] | undefined) ?? [0.03, 0.02, 0.03];
    const reach = round ? Math.max(0.3, 0.5 - (0.32 * Math.max(fSize[0], fSize[2])) / Math.min(w, d)) : 0;

    const total = round ? count : cols * rows;
    const spots: THREE.Matrix4[] = [];
    for (let i = 0; i < total; i++) {
      const a = i * 2.39996 + (rand() - 0.5) * 0.6;
      const rad = Math.sqrt((i + 0.5) / count) * reach;
      const x = round ? Math.cos(a) * rad * w : (((i % cols) + rand()) / cols - 0.5) * w * 0.96;
      const z = round ? Math.sin(a) * rad * d : ((Math.floor(i / cols) + rand()) / rows - 0.5) * d * 0.97;
      const y = heightAt(x, z) + (rand() - 0.45) * deep;
      pos.set(x, Math.max(0.002, y), z);
      e.set((rand() * 2 - 1) * tilt, rand() * Math.PI * 2, (rand() * 2 - 1) * tilt);
      q.setFromEuler(e);
      scl.setScalar(THREE.MathUtils.lerp(scaleRange[0], scaleRange[1], rand()));
      spots.push(m.compose(pos, q, scl).clone());
    }
    group.add(scatterFoodGroup(part.food, spots, part.tones, rand, callerMix));
  }

  return {
    group,
    dispose: () => {
      disposeObject3D(group);
    },
  };
}

export interface BuffetPanOptions {
  name?: string;
  width?: number;
  depth?: number;
  panDepth?: number;
  mound?: FoodMoundOptions;
}

export interface BuffetPanHandle {
  group: THREE.Group;
  fill: (amount01: number) => void;
  dispose: () => void;
}

export function createBuffetPan(opts: BuffetPanOptions = {}): BuffetPanHandle {
  const w = Math.max(0.16, opts.width ?? 0.325);
  const d = Math.max(0.16, opts.depth ?? 0.53);
  const panDepth = Math.max(0.03, opts.panDepth ?? 0.065);

  const group = new THREE.Group();
  group.name = opts.name ?? "BuffetPan";

  const steelMat = pbrMetal({ color: "#b6bcc2", roughness: 0.24, metalness: 0.92, resolution: 128 });
  const rimMat = pbrMetal({ color: "#c4c9ce", roughness: 0.18, metalness: 0.95, resolution: 128 });

  const panGeos: THREE.BufferGeometry[] = [
    new THREE.BoxGeometry(w - 0.02, 0.004, d - 0.02).translate(0, 0.002, 0),
  ];
  const rimGeos: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1] as const) {
    rimGeos.push(new THREE.BoxGeometry(w, 0.006, 0.02).translate(0, panDepth - 0.003, s * (d / 2 - 0.01)));
    rimGeos.push(new THREE.BoxGeometry(0.02, 0.006, d).translate(s * (w / 2 - 0.01), panDepth - 0.003, 0));
    panGeos.push(
      new THREE.BoxGeometry(w - 0.02, panDepth, 0.003).translate(0, panDepth * 0.5, s * (d / 2 - 0.012)),
    );
    panGeos.push(
      new THREE.BoxGeometry(0.003, panDepth, d - 0.02).translate(s * (w / 2 - 0.012), panDepth * 0.5, 0),
    );
  }
  const panMesh = new THREE.Mesh(mergeGeometries(panGeos), steelMat);
  for (const g of panGeos) g.dispose();
  panMesh.name = "SteelPan";
  const rimMesh = new THREE.Mesh(mergeGeometries(rimGeos), rimMat);
  for (const g of rimGeos) g.dispose();
  rimMesh.name = "PanRim";
  panMesh.castShadow = panMesh.receiveShadow = true;
  rimMesh.castShadow = rimMesh.receiveShadow = true;
  group.add(panMesh, rimMesh);

  const mound = createFoodMound({
    ...opts.mound,
    width: w - 0.028,
    depth: d - 0.028,
  });
  group.add(mound.group);

  const fill = (amount01: number) => {
    const a = THREE.MathUtils.clamp(amount01, 0, 1);
    mound.group.visible = a > 0.02;
    mound.group.position.y = panDepth - 0.012 - (1 - a) * (panDepth - 0.02);
  };
  fill(1);

  return {
    group,
    fill,
    dispose: () => {
      mound.dispose();
      disposeObject3D(group);
    },
  };
}

export interface PlatedHelpingOptions {
  bedRadius?: number;
  bedColor?: THREE.ColorRepresentation;
  tiers?: readonly (readonly [number, number, number])[];
  seed?: number;
}

export interface PlatedHelpingHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createPlatedHelping(opts: PlatedHelpingOptions = {}): PlatedHelpingHandle {
  const bedRadius = Math.max(0.04, opts.bedRadius ?? 0.072);
  const seed = opts.seed ?? 7;
  const rand = createRng(seed);
  const tiers = opts.tiers ?? [
    [0.012, bedRadius * 0.72, 12],
    [0.026, bedRadius * 0.8, 16],
    [0.042, bedRadius * 0.65, 11],
    [0.056, bedRadius * 0.36, 5],
  ];

  const group = new THREE.Group();
  group.name = "PlatedHelping";

  const sauceMat = new THREE.MeshStandardMaterial({
    name: "HelpingSauce",
    color: opts.bedColor ?? "#3a1608",
    roughness: 0.22,
  });
  const sauce = new THREE.Mesh(new THREE.CircleGeometry(bedRadius, 28).rotateX(-Math.PI / 2), sauceMat);
  sauce.position.y = 0.002;
  sauce.receiveShadow = true;
  group.add(sauce);

  const porkCube = buildPorkCubeMorsel();
  const spots: THREE.Matrix4[] = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  for (const [y, r, n] of tiers) {
    for (let i = 0; i < n; i++) {
      const a = i * 2.39996 + y * 90 + (rand() - 0.5) * 0.7;
      const reach = r * Math.sqrt((i + 0.5) / Math.max(1, n));
      pos.set(Math.cos(a) * reach, y + (rand() - 0.5) * 0.004, Math.sin(a) * reach);
      e.set((rand() - 0.5) * 1.1, rand() * Math.PI * 2, (rand() - 0.5) * 1.1);
      q.setFromEuler(e);
      scl.setScalar(0.76 + rand() * 0.3);
      spots.push(m.compose(pos, q, scl).clone());
    }
  }
  group.add(scatterFoodGroup(porkCube, spots, ["#ffffff", "#ffd9c4", "#ffc9a8"], rand));

  return {
    group,
    dispose: () => {
      disposeObject3D(group);
    },
  };
}

export interface EatenBowlOptions {
  radius?: number;
  height?: number;
  color?: THREE.ColorRepresentation;
  seed?: number;
}

export interface EatenBowlHandle {
  group: THREE.Group;
  dispose: () => void;
}

function bowlProfile(r: number, h: number): THREE.Vector2[] {
  return [
    [0, 0.004],
    [r * 0.42, 0.004],
    [r * 0.44, 0],
    [r * 0.48, 0.006],
    [r * 0.72, h * 0.32],
    [r * 0.93, h * 0.75],
    [r, h],
    [r * 0.97, h + 0.002],
    [r * 0.9, h * 0.76],
    [r * 0.69, h * 0.36],
    [r * 0.4, 0.012],
    [0, 0.011],
  ].map(([x, y]) => new THREE.Vector2(x, y));
}

export function createEatenBowl(opts: EatenBowlOptions = {}): EatenBowlHandle {
  const r = Math.max(0.04, opts.radius ?? 0.078);
  const h = Math.max(0.03, opts.height ?? 0.062);
  const seed = opts.seed ?? 31;
  const rand = createRng(seed);
  const ownedTextures = new Set<THREE.Texture>();

  const group = new THREE.Group();
  group.name = "EatenBowl";

  const ceramic = pbrCeramic({ color: opts.color ?? "#cfc9be", roughness: 0.22, clearcoat: 0.85, resolution: 128 });
  const bowlMesh = new THREE.Mesh(new THREE.LatheGeometry(bowlProfile(r, h), 36), ceramic);
  bowlMesh.castShadow = bowlMesh.receiveShadow = true;

  const streaksTex = cachedCanvasTexture(`food:eatenbowl:${opts.seed ?? 1}`, () => {
    const t = createCanvasTexture(
      0.4,
      0.1,
      (ctx, cw, ch) => {
        ctx.clearRect(0, 0, cw, ch);
        for (let i = 0; i < 80; i++) {
          const low = rand() ** 1.8;
          const rv = Math.round(70 + rand() * 50);
          const gv = Math.round(28 + rand() * 20);
          const a = (0.12 + rand() * 0.38).toFixed(2);
          ctx.fillStyle = `rgba(${rv},${gv},14,${a})`;
          ctx.beginPath();
          ctx.ellipse(
            rand() * cw,
            ch * (1 - low * 0.85),
            (0.01 + rand() * 0.04) * cw,
            (0.02 + rand() * 0.08) * ch,
            (rand() - 0.5) * 1.0,
            0,
            Math.PI * 2,
          );
          ctx.fill();
        }
      },
      { pxPerM: 1200, maxPx: 512 },
    );
    t.wrapS = THREE.RepeatWrapping;
    return t;
  });

  const gravyMat = new THREE.MeshStandardMaterial({
    name: "DriedGravy",
    map: streaksTex,
    transparent: true,
    roughness: 0.25,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const inside = new THREE.Mesh(
    new THREE.LatheGeometry(
      [
        [0, 0.0118],
        [r * 0.4, 0.0128],
        [r * 0.685, h * 0.37],
        [r * 0.893, h * 0.77],
      ].map(([x, y]) => new THREE.Vector2(x, y)),
      36,
    ),
    gravyMat,
  );
  inside.castShadow = false;

  group.add(bowlMesh, inside);

  return {
    group,
    dispose: () => disposeObject3D(group, ownedTextures),
  };
}

export type CrockeryKind = "plate" | "smallPlate" | "saucer" | "bowl" | "soupBowl";

export interface CrockeryStackOptions {
  kind?: CrockeryKind;
  columns?: readonly (readonly [number, number, number])[];
  color?: THREE.ColorRepresentation;
  seed?: number;
}

export interface CrockeryStackHandle {
  group: THREE.Group;
  dispose: () => void;
}

function plateProfile(r: number, h: number, lip: number, t = 0.004): THREE.Vector2[] {
  return [
    [0, 0.002],
    [r * 0.55, 0.002],
    [r * 0.6, 0],
    [r * 0.62, 0.004],
    [r * 0.74, h * 0.45],
    [r, h],
    [r + lip * 0.1, h + t * 0.5],
    [r, h + t],
    [r * 0.72, h * 0.45 + t],
    [r * 0.58, 0.006 + t],
    [0, 0.006 + t],
  ].map(([x, y]) => new THREE.Vector2(x, y));
}

export function createCrockeryStack(opts: CrockeryStackOptions = {}): CrockeryStackHandle {
  const kind = opts.kind ?? "plate";
  const columns = opts.columns ?? [[0, 0, 8]];
  const seed = opts.seed ?? 3;
  const rand = createRng(seed);

  const stackStep: Record<CrockeryKind, number> = {
    plate: 0.0075,
    smallPlate: 0.007,
    saucer: 0.006,
    bowl: 0.0175,
    soupBowl: 0.015,
  };

  let profile: THREE.Vector2[];
  if (kind === "plate") profile = plateProfile(0.135, 0.02, 0.01);
  else if (kind === "smallPlate") profile = plateProfile(0.09, 0.015, 0.008);
  else if (kind === "saucer") profile = plateProfile(0.06, 0.011, 0.006);
  else if (kind === "bowl") profile = bowlProfile(0.078, 0.062);
  else profile = bowlProfile(0.095, 0.055);

  const geo = new THREE.LatheGeometry(profile, 36);
  const mat = pbrCeramic({ color: opts.color ?? "#cfc9be", roughness: 0.22, clearcoat: 0.85, resolution: 128 });
  const total = columns.reduce((sum, [, , n]) => sum + Math.max(0, Math.round(n)), 0);
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, total));
  mesh.count = total;
  mesh.castShadow = mesh.receiveShadow = true;

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3(1, 1, 1);
  let idx = 0;
  for (const [x, z, n] of columns) {
    for (let i = 0; i < Math.round(n); i++) {
      pos.set(x + (rand() - 0.5) * 0.0024, i * stackStep[kind], z + (rand() - 0.5) * 0.0024);
      e.set(0, rand() * Math.PI * 2, 0);
      q.setFromEuler(e);
      mesh.setMatrixAt(idx++, m.compose(pos, q, scl));
    }
  }
  mesh.instanceMatrix.needsUpdate = true;

  const group = new THREE.Group();
  group.name = `CrockeryStack-${kind}`;
  group.add(mesh);

  return {
    group,
    dispose: () => disposeObject3D(group),
  };
}

export interface ChocolateFountainOptions {
  chocolateColor?: THREE.ColorRepresentation;
  metalColor?: THREE.ColorRepresentation;
}

export interface ChocolateFountainHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createChocolateFountain(opts: ChocolateFountainOptions = {}): ChocolateFountainHandle {
  const tiers = [
    { y: 0.245, r: 0.138, lands: 0.108 },
    { y: 0.37, r: 0.104, lands: 0.262 },
    { y: 0.48, r: 0.072, lands: 0.384 },
    { y: 0.565, r: 0.042, lands: 0.492 },
  ] as const;
  const around = 120;
  const poolSpec = { y: 0.104, r: 0.172 };

  const group = new THREE.Group();
  group.name = "ChocolateFountain";

  const chrome = pbrMetal({ color: opts.metalColor ?? "#c6ccd2", roughness: 0.18, metalness: 0.94, resolution: 128 });
  const darkTrim = pbrPlastic({ color: "#282a2e", roughness: 0.55, resolution: 64 });
  const chocolate = new THREE.MeshStandardMaterial({
    name: "MeltedChocolate",
    color: opts.chocolateColor ?? "#3d1a0a",
    roughness: 0.17,
    side: THREE.DoubleSide,
  });

  const basePts = [
    [0, 0],
    [0.135, 0],
    [0.138, 0.006],
    [0.132, 0.012],
    [0.12, 0.05],
    [0.118, 0.062],
    [0.15, 0.068],
    [0.188, 0.088],
    [0.196, 0.122],
    [0.199, 0.125],
    [0.196, 0.128],
    [0.191, 0.125],
    [0.183, 0.095],
    [0.15, 0.078],
    [0, 0.076],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const spirePts = [
    [0.024, 0.09],
    [0.024, 0.6],
    [0.03, 0.606],
    [0.03, 0.62],
    [0.018, 0.632],
    [0, 0.636],
  ].map(([r, y]) => new THREE.Vector2(r, y));

  group.add(
    new THREE.Mesh(new THREE.LatheGeometry(basePts, 48), chrome),
    new THREE.Mesh(new THREE.LatheGeometry(spirePts, 24), chrome),
  );

  const ringTrim = new THREE.Mesh(new THREE.TorusGeometry(0.121, 0.004, 8, 48).rotateX(Math.PI / 2), darkTrim);
  ringTrim.position.y = 0.052;
  const switchBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.012, 18).rotateX(Math.PI / 2), darkTrim);
  switchBtn.position.set(0, 0.03, 0.128);
  group.add(ringTrim, switchBtn);

  tiers.forEach((tier, idx) => {
    const seed = idx * 1.9 + 0.4;
    const dome: [number, number][] = [
      [0.026, tier.y + 0.03],
      [tier.r * 0.45, tier.y + 0.024],
      [tier.r * 0.75, tier.y + 0.014],
      [tier.r * 0.93, tier.y + 0.005],
      [tier.r, tier.y - 0.003],
    ];
    const drop = tier.y - 0.003 - tier.lands;
    const fall = Array.from({ length: 12 }, (_, i): [number, number] => {
      const k = (i + 1) / 12;
      return [
        tier.r * (1 + 0.035 * Math.sin(Math.min(1, k * 4) * Math.PI * 0.5) - 0.11 * k),
        tier.y - 0.003 - drop * k,
      ];
    });
    const rings = [...dome, ...fall];
    const at: number[] = [];
    const index: number[] = [];
    rings.forEach(([radius, height], j) => {
      const k = Math.max(0, (j - dome.length + 1) / fall.length);
      for (let i = 0; i < around; i++) {
        const a = (i / around) * Math.PI * 2;
        const folds =
          0.5 * Math.sin(a * 9 + seed) +
          0.32 * Math.sin(a * 14 + seed * 2.3 + k * 0.8) +
          0.18 * Math.sin(a * 23 + seed * 3.7 - k);
        const out = radius + (0.0006 + 0.006 * k ** 0.8) * folds;
        at.push(Math.cos(a) * out, height, Math.sin(a) * out);
        if (j) {
          const p = (j - 1) * around + i;
          const q = (j - 1) * around + ((i + 1) % around);
          index.push(p, q, p + around, q, q + around, p + around);
        }
      }
    });
    const cg = new THREE.BufferGeometry();
    cg.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
    cg.setIndex(index);
    cg.computeVertexNormals();
    group.add(new THREE.Mesh(cg, chocolate));
  });

  const capDome = new THREE.Mesh(
    new THREE.SphereGeometry(0.03, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.7, 1),
    chocolate,
  );
  capDome.position.y = 0.592;
  group.add(capDome);

  const poolGeo = new THREE.RingGeometry(0.02, poolSpec.r, 96, 32).rotateX(-Math.PI / 2);
  const pp = poolGeo.getAttribute("position") as THREE.BufferAttribute;
  const landing = tiers[0].r * 0.92;
  for (let i = 0; i < pp.count; i++) {
    const x = pp.getX(i);
    const z = pp.getZ(i);
    const r = Math.hypot(x, z);
    const a = Math.atan2(z, x);
    const off = r - landing - 0.004 * Math.sin(a * 9);
    pp.setY(i, 0.0035 * Math.exp(-((off / 0.007) ** 2)) + 0.0016 * Math.cos(off * 420) * Math.exp(-Math.abs(off) * 45));
  }
  poolGeo.computeVertexNormals();
  const poolMesh = new THREE.Mesh(poolGeo, chocolate);
  poolMesh.position.y = poolSpec.y;
  group.add(poolMesh);

  shadowed(group);

  return {
    group,
    dispose: () => disposeObject3D(group),
  };
}

export interface SandwichBite {
  x: number;
  w: number;
  d: number;
}

export interface EggSandwichOptions {
  seed?: number;
  bites?: readonly SandwichBite[];
}

export interface EggSandwichHandle {
  group: THREE.Group;
  dispose: () => void;
}

const SANDO_HALF = 0.07;
const SANDO_CUT_Y = SANDO_HALF * 0.38;
const SANDO_APEX_Y = -SANDO_HALF * 0.62;
const SANDO_BREAD = 0.011;
const SANDO_FILL = 0.021;
const SANDO_PRESSED = 0.3;

function sandoBitten(bites: readonly SandwichBite[], x: number): number {
  let max = 0;
  for (const { x: c, w, d } of bites) {
    const u = (x - c) / w;
    if (Math.abs(u) < 1) {
      max = Math.max(max, d * Math.sqrt(1 - u * u) * (1 + 0.08 * Math.cos(u * 9)));
    }
  }
  return max;
}

function sandoSpread(y: number): number {
  return SANDO_PRESSED + (1 - SANDO_PRESSED) * THREE.MathUtils.clamp((y - SANDO_APEX_Y) / (SANDO_CUT_Y - SANDO_APEX_Y), 0, 1);
}

function buildSandwichLayer(
  inset: number,
  z0: number,
  z1: number,
  round: number,
  mat: THREE.Material,
  bites: readonly SandwichBite[],
): THREE.Mesh {
  const eff = inset + round;
  const s = new THREE.Shape();
  const x0 = -SANDO_HALF + eff * 2.4;
  const x1 = SANDO_HALF - eff * 2.4;
  s.moveTo(x0, SANDO_CUT_Y - eff);
  if (bites.length > 0) {
    for (let x = x0 + 0.002; x < x1; x += 0.002) {
      s.lineTo(x, SANDO_CUT_Y - eff - sandoBitten(bites, x));
    }
  }
  s.lineTo(x1, SANDO_CUT_Y - eff);
  s.lineTo(0, SANDO_APEX_Y + eff * 1.4);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: Math.max(0.001, z1 - z0 - 2 * round),
    bevelEnabled: round > 0,
    bevelThickness: round,
    bevelSize: round,
    bevelSegments: 3,
    curveSegments: 1,
  });
  geo.translate(0, 0, z0 + round);
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) pos.setZ(i, pos.getZ(i) * sandoSpread(pos.getY(i)));
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

function createSandwichMaterials(seed: number, _ownedTextures: Set<THREE.Texture>) {
  const crumbTex = cachedCanvasTexture(`food:sando-crumb:${seed}`, () =>
    createCanvasTexture(
      0.05,
      0.05,
      (g, w, h) => {
        const r = createRng(seed + 7);
        g.fillStyle = "#d4c5a5";
        g.fillRect(0, 0, w, h);
        for (let i = 0; i < 800; i++) {
          const s = r() < 0.06 ? 2.2 + r() * 2.5 : 0.6 + r() * 1.1;
          g.fillStyle = r() < 0.7 ? `rgba(170,140,95,${(0.12 + r() * 0.2).toFixed(2)})` : `rgba(235,230,216,${(0.3 + r() * 0.3).toFixed(2)})`;
          g.beginPath();
          g.ellipse(r() * w, r() * h, s, s * (0.5 + r() * 0.5), r() * Math.PI, 0, Math.PI * 2);
          g.fill();
        }
      },
      { pxPerM: 5120, maxPx: 256, repeat: [20, 20] },
    ),
  );
  const eggTex = cachedCanvasTexture(`food:sando-egg:${seed}`, () =>
    createCanvasTexture(
      0.03,
      0.03,
      (g, w, h) => {
        const r = createRng(seed + 11);
        g.fillStyle = "#d4b04e";
        g.fillRect(0, 0, w, h);
        for (let i = 0; i < 320; i++) {
          const s = 2 + r() * 7;
          g.fillStyle =
            r() < 0.45
              ? `rgba(232,228,208,${(0.55 + r() * 0.4).toFixed(2)})`
              : `rgba(${Math.round(195 + r() * 25)},${Math.round(150 + r() * 35)},${Math.round(40 + r() * 30)},0.6)`;
          g.beginPath();
          g.ellipse(r() * w, r() * h, s, s * (0.5 + r() * 0.5), r() * Math.PI, 0, Math.PI * 2);
          g.fill();
        }
      },
      { pxPerM: 8500, maxPx: 256, repeat: [33, 33] },
    ),
  );
  return {
    breadMat: new THREE.MeshStandardMaterial({ name: "SandoBread", map: crumbTex, bumpMap: crumbTex, bumpScale: 0.008, roughness: 0.92 }),
    eggMat: new THREE.MeshStandardMaterial({ name: "SandoEgg", map: eggTex, bumpMap: eggTex, bumpScale: 0.012, roughness: 0.55 }),
  };
}

function buildSandwichHalf(
  seed: number,
  bites: readonly SandwichBite[],
  breadMat: THREE.Material,
  eggMat: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  g.name = "EggSandwich";
  g.add(
    buildSandwichLayer(0, -SANDO_FILL / 2 - SANDO_BREAD, -SANDO_FILL / 2, 0.0035, breadMat, bites),
    buildSandwichLayer(0.0025, -SANDO_FILL / 2 - 0.0005, SANDO_FILL / 2 + 0.0005, 0, eggMat, bites),
    buildSandwichLayer(0, SANDO_FILL / 2, SANDO_FILL / 2 + SANDO_BREAD, 0.0035, breadMat, bites),
  );

  const len = 2 * SANDO_HALF - 0.012;
  const bulgeGeo = new THREE.CylinderGeometry(1, 1, len, 20, 32, false).rotateZ(Math.PI / 2);
  const pos = bulgeGeo.getAttribute("position") as THREE.BufferAttribute;
  const r = createRng(seed + 3);
  const bumps = Array.from({ length: 9 }, () => [r() * len - len / 2, r() * Math.PI * 2, 0.15 + r() * 0.25] as const);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ang = Math.atan2(z, y);
    let k = 1 + 0.08 * Math.sin(x * 260 + ang * 3) * Math.cos(x * 170 - ang * 2);
    for (const [bx, ba, bs] of bumps) {
      k += bs * Math.exp(-(((x - bx) / 0.012) ** 2) - ((ang - ba) % (Math.PI * 2)) ** 2 * 2);
    }
    const taper = (1 - (Math.abs(x) / (len / 2)) ** 4) * THREE.MathUtils.clamp(1 - sandoBitten(bites, x) / 0.003, 0, 1);
    pos.setXYZ(
      i,
      x,
      y * (SANDO_FILL / 2) * k * (0.35 + 0.65 * taper),
      z * (SANDO_FILL / 2 + 0.0015) * k * (0.35 + 0.65 * taper),
    );
  }
  bulgeGeo.computeVertexNormals();
  const bulge = new THREE.Mesh(bulgeGeo, eggMat);
  bulge.position.y = SANDO_CUT_Y - 0.0035;
  g.add(bulge);
  g.position.y = -SANDO_APEX_Y;
  return shadowed(g);
}

export function createEggSandwich(opts: EggSandwichOptions = {}): EggSandwichHandle {
  const seed = opts.seed ?? 1;
  const bites = opts.bites ?? [];
  const owned = new Set<THREE.Texture>();
  const { breadMat, eggMat } = createSandwichMaterials(seed, owned);
  const group = buildSandwichHalf(seed, bites, breadMat, eggMat);
  return {
    group,
    dispose: () => disposeObject3D(group, owned),
  };
}

export interface EatenSandwichOptions {
  bites?: readonly SandwichBite[];
  seed?: number;
}

export interface EatenSandwichHandle {
  group: THREE.Group;
  eaten: (biteCount: number) => void;
  dispose: () => void;
}

export function createEatenSandwich(opts: EatenSandwichOptions = {}): EatenSandwichHandle {
  const seed = opts.seed ?? 1;
  const bites = opts.bites ?? [
    { x: -0.025, w: 0.022, d: 0.016 },
    { x: 0.01, w: 0.025, d: 0.02 },
    { x: 0.038, w: 0.02, d: 0.018 },
  ];
  const owned = new Set<THREE.Texture>();
  const { breadMat, eggMat } = createSandwichMaterials(seed, owned);
  const group = new THREE.Group();
  group.name = "EatenSandwich";
  const stages = [
    ...bites.map((_, n) => buildSandwichHalf(seed, bites.slice(0, n), breadMat, eggMat)),
    buildSandwichHalf(seed, bites, breadMat, eggMat),
  ];
  group.add(...stages);
  const eaten = (n: number) => {
    const idx = THREE.MathUtils.clamp(Math.round(n), 0, bites.length);
    stages.forEach((s, i) => {
      s.visible = i === idx;
    });
  };
  eaten(0);

  return {
    group,
    eaten,
    dispose: () => disposeObject3D(group, owned),
  };
}

export interface SandwichPackOptions {
  seed?: number;
  label?: string;
}

export interface SandwichPackHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createSandwichPack(opts: SandwichPackOptions = {}): SandwichPackHandle {
  const seed = opts.seed ?? 1;
  const owned = new Set<THREE.Texture>();
  const { breadMat, eggMat } = createSandwichMaterials(seed, owned);

  const g = new THREE.Group();
  g.name = "SandwichPack";
  const D = 2 * (SANDO_FILL + 2 * SANDO_BREAD) + 0.01;
  const tri = new THREE.Shape();
  tri.moveTo(-SANDO_HALF - 0.008, SANDO_CUT_Y + 0.004);
  tri.lineTo(SANDO_HALF + 0.008, SANDO_CUT_Y + 0.004);
  tri.lineTo(0, SANDO_APEX_Y - 0.005);
  tri.closePath();

  const shellGeo = new THREE.ExtrudeGeometry(tri, {
    depth: D,
    bevelEnabled: true,
    bevelThickness: 0.002,
    bevelSize: 0.002,
    bevelSegments: 2,
  });
  shellGeo.translate(0, -SANDO_APEX_Y + 0.007, -D / 2);
  const pet = clearGlass({ name: "PackShell", color: "#d4dce2", faceOpacity: 0.16, edgeOpacity: 0.45, roughness: 0.08 });
  const packBox = new THREE.Mesh(shellGeo, pet);
  packBox.renderOrder = 2;
  g.add(packBox);

  for (const s of [-1, 1] as const) {
    const half = buildSandwichHalf(seed + s, [], breadMat, eggMat);
    half.position.z = s * (SANDO_FILL / 2 + SANDO_BREAD + 0.003);
    half.position.y += 0.007;
    g.add(half);
  }

  const labelText = opts.label ?? "たまごサンド";
  const labelTex = cachedCanvasTexture(`food:sando-label:${D}:${labelText}`, () =>
    createCanvasTexture(
      D + 0.006,
      0.05,
      (c, w, h) => {
        c.fillStyle = "#d8d4c8";
        c.fillRect(0, 0, w, h);
        c.fillStyle = "#d8231c";
        c.fillRect(0, 0, w, h * 0.22);
        c.fillStyle = "#d8ad28";
        c.fillRect(0, h * 0.78, w, h * 0.22);
        c.fillStyle = "#2b2b2b";
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.font = `bold ${Math.round(h * 0.24)}px sans-serif`;
        c.fillText(labelText, w / 2, h * 0.5);
      },
      { pxPerM: 2800, maxPx: 512 },
    ),
  );
  const label = new THREE.Mesh(
    new THREE.PlaneGeometry(D + 0.006, 0.05),
    new THREE.MeshStandardMaterial({ map: labelTex, roughness: 0.6 }),
  );
  label.rotation.set(-Math.PI / 2, 0, Math.PI / 2);
  label.position.y = SANDO_CUT_Y - SANDO_APEX_Y + 0.0115;
  g.add(label);

  return {
    group: g,
    dispose: () => disposeObject3D(g, owned),
  };
}

export interface ConvenienceBagOptions {
  color?: THREE.ColorRepresentation;
  seed?: number;
  contents?: readonly THREE.Object3D[];
}

export interface ConvenienceBagHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createConvenienceBag(opts: ConvenienceBagOptions = {}): ConvenienceBagHandle {
  const r = createRng(opts.seed ?? 5);
  const g = new THREE.Group();
  g.name = "ConvenienceBag";

  const film = new THREE.MeshPhysicalMaterial({
    name: "KonbiniFilm",
    color: opts.color ?? "#d4d2cb",
    roughness: 0.4,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    side: THREE.DoubleSide,
    sheen: 0.4,
    sheenColor: "#d8d8d8",
  });

  const body = new THREE.SphereGeometry(1, 44, 28, 0, Math.PI * 2, 0.32, Math.PI - 0.32).rotateZ(-Math.PI / 2);
  const pos = body.getAttribute("position") as THREE.BufferAttribute;
  const creases = Array.from({ length: 14 }, () => [r() * 2 - 1, r() * 2 - 1, r() * 2 - 1, 6 + r() * 14] as const);
  let minY = Infinity;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    let crease = 0;
    for (const [a, b, c, f] of creases) crease += 0.01 * Math.sin((x * a + y * b + z * c) * f);
    x = x * 0.17 * (1 + crease);
    z = z * 0.13 * (1 + crease);
    y = (y < 0 ? y * 0.02 : y * 0.095) * (1 + crease) + 0.004;
    if (y < minY) minY = y;
    pos.setXYZ(i, x, y, z);
  }
  body.translate(0, -minY, 0);
  body.computeVertexNormals();
  const sack = new THREE.Mesh(body, film);
  sack.name = "BagSack";
  g.add(sack);

  for (const s of [-1, 1] as const) {
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.006, 6, 32, Math.PI * 1.2), film);
    handle.scale.set(1, 1, 0.35);
    handle.rotation.set(-Math.PI / 2 + 0.05 * s, 0, -Math.PI * 0.1);
    handle.position.set(0.19, 0.008, s * 0.05);
    g.add(handle);
  }

  const contents = opts.contents ? [...opts.contents] : [];
  for (const item of contents) g.add(item);
  shadowed(g);

  return {
    group: g,
    dispose: () => {
      for (const item of contents) {
        let cur: THREE.Object3D | null = item.parent;
        while (cur && cur !== g) cur = cur.parent;
        if (cur === g) item.removeFromParent();
      }
      disposeObject3D(g, contents.length > 0 ? { skipObjects: contents } : undefined);
    },
  };
}

export interface CupNoodleOptions {
  sticks?: boolean;
  lidOpen?: boolean;
  cupColor?: THREE.ColorRepresentation;
  bandColor?: THREE.ColorRepresentation;
}

export interface CupNoodleHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createCupNoodle(opts: CupNoodleOptions = {}): CupNoodleHandle {
  const g = new THREE.Group();
  g.name = "CupNoodle";

  const cupMat = pbrPaper({ color: opts.cupColor ?? "#d4d0c6", roughness: 0.55, resolution: 128 });
  const bandMat = pbrPaper({ color: opts.bandColor ?? "#c4271f", roughness: 0.45, resolution: 128 });
  const soupMat = new THREE.MeshStandardMaterial({ name: "NoodleSoup", color: "#a8752e", roughness: 0.25 });
  const lidMat = pbrMetal({ color: "#c8c5be", roughness: 0.35, metalness: 0.6, side: THREE.DoubleSide, resolution: 64 });

  const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.047, 0.036, 0.105, 28, 1, true), cupMat);
  cup.position.y = 0.0525;
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.0478, 0.0445, 0.03, 28, 1, true), bandMat);
  band.position.y = 0.07;
  const base = new THREE.Mesh(new THREE.CircleGeometry(0.036, 28), cupMat);
  base.rotation.x = Math.PI / 2;
  base.position.y = 0.001;
  const soup = new THREE.Mesh(new THREE.CircleGeometry(0.045, 28), soupMat);
  soup.rotation.x = -Math.PI / 2;
  soup.position.y = 0.092;
  const lid = new THREE.Mesh(new THREE.CircleGeometry(0.049, 28, 0, Math.PI), lidMat);
  lid.rotation.x = opts.lidOpen ?? true ? -Math.PI / 2 - 1.1 : -Math.PI / 2;
  lid.position.set(0, 0.106, -0.004);
  g.add(cup, band, base, soup, lid);

  if (opts.sticks ?? true) {
    const stickMat = new THREE.MeshStandardMaterial({ name: "ChopstickWood", color: "#c9b38a", roughness: 0.72 });
    for (const s of [-1, 1] as const) {
      const stick = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.006, 0.21), stickMat);
      stick.position.set(s * 0.008, 0.109, 0.02);
      stick.rotation.y = 0.35;
      g.add(stick);
    }
  }

  shadowed(g);

  return {
    group: g,
    dispose: () => disposeObject3D(g),
  };
}

export interface PackagedSnackOptions {
  kind?: "pouch" | "box";
  title?: string;
  color?: string;
  accentColor?: string;
  width?: number;
  height?: number;
  depth?: number;
}

export interface PackagedSnackHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createPackagedSnack(opts: PackagedSnackOptions = {}): PackagedSnackHandle {
  const kind = opts.kind ?? "pouch";
  const w = Math.max(0.06, opts.width ?? (kind === "pouch" ? 0.14 : 0.11));
  const h = Math.max(0.08, opts.height ?? (kind === "pouch" ? 0.2 : 0.16));
  const d = Math.max(0.025, opts.depth ?? 0.048);
  const title = opts.title ?? (kind === "pouch" ? "POTATO CHIPS" : "BISCUIT");
  const bg = opts.color ?? (kind === "pouch" ? "#c8462c" : "#2e5c94");
  const accent = opts.accentColor ?? "#d8b43a";

  const tex = cachedCanvasTexture(`food:snack:${kind}:${w}:${h}:${title}:${bg}:${accent}`, () =>
    createCanvasTexture(
      w,
      h,
      (c, cw, ch) => {
        c.fillStyle = bg;
        c.fillRect(0, 0, cw, ch);
        c.fillStyle = accent;
        c.fillRect(0, ch * 0.18, cw, ch * 0.18);
        c.fillStyle = "#d4d0c5";
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.font = `bold ${Math.round(ch * 0.095)}px sans-serif`;
        c.fillText(title, cw * 0.5, ch * 0.27, cw * 0.88);
        c.fillStyle = "rgba(40,40,40,0.22)";
        c.beginPath();
        c.ellipse(cw * 0.5, ch * 0.62, cw * 0.3, ch * 0.18, 0, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = accent;
        c.beginPath();
        c.ellipse(cw * 0.5, ch * 0.6, cw * 0.28, ch * 0.16, 0, 0, Math.PI * 2);
        c.fill();
      },
      { pxPerM: 1800, maxPx: 512 },
    ),
  );
  const owned = new Set<THREE.Texture>();
  const mat = new THREE.MeshStandardMaterial({
    name: "SnackWrap",
    map: tex,
    roughness: kind === "pouch" ? 0.32 : 0.58,
    metalness: kind === "pouch" ? 0.18 : 0,
  });

  const group = new THREE.Group();
  group.name = "PackagedSnack";
  if (kind === "box") {
    const boxMesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    boxMesh.position.y = h * 0.5;
    group.add(boxMesh);
  } else {
    const geo = new THREE.BoxGeometry(w, h, d, 10, 14, 4);
    const p = geo.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      const z = p.getZ(i);
      const v = y / (h * 0.5);
      const u = x / (w * 0.5);
      const crimp =
        Math.max(0.08, Math.max(0, Math.cos((v * Math.PI) / 2)) ** 0.7) *
        Math.max(0.2, Math.max(0, Math.cos((u * Math.PI) / 2)) ** 0.35);
      p.setZ(i, z * crimp);
    }
    geo.computeVertexNormals();
    const bag = new THREE.Mesh(geo, mat);
    bag.position.y = h * 0.5;
    group.add(bag);
  }
  shadowed(group);

  return {
    group,
    dispose: () => disposeObject3D(group, owned),
  };
}

export interface TumblerOptions {
  radius?: number;
  height?: number;
  fill?: number;
  liquidColor?: THREE.ColorRepresentation;
  liquidOpacity?: number;
}

export interface TumblerHandle {
  group: THREE.Group;
  dispose: () => void;
}

function buildWaterColumn(radius: number, fromY: number, toY: number, color: THREE.ColorRepresentation, opacity: number): THREE.Group {
  const g = new THREE.Group();
  g.name = "Water";
  const bodyMat = clearGlass({ name: "WaterBody", color, faceOpacity: Math.min(0.45, opacity * 0.25), edgeOpacity: 0.45 });
  const surfMat = clearGlass({ name: "WaterSurface", color, faceOpacity: Math.min(0.65, opacity * 0.4), edgeOpacity: 0.55 });
  const body = new THREE.Mesh(
    new THREE.LatheGeometry(
      [
        [0, fromY],
        [radius, fromY],
        [radius, toY],
      ].map(([r, y]) => new THREE.Vector2(r, y)),
      36,
    ),
    bodyMat,
  );
  const surface = new THREE.Mesh(
    new THREE.LatheGeometry(
      [
        [0, toY - 0.0006],
        [radius - 0.002, toY - 0.0006],
        [radius, toY + 0.0012],
      ].map(([r, y]) => new THREE.Vector2(r, y)),
      36,
    ),
    surfMat,
  );
  body.castShadow = surface.castShadow = false;
  g.add(body, surface);
  return g;
}

export function createTumbler(opts: TumblerOptions = {}): TumblerHandle {
  const r = Math.max(0.022, opts.radius ?? 0.036);
  const h = Math.max(0.05, opts.height ?? 0.1);
  const fill = THREE.MathUtils.clamp(opts.fill ?? 0.65, 0, 1);
  const foot = r * 0.84;
  const wall = 0.0016;
  const base = 0.0012;

  const g = new THREE.Group();
  g.name = "Tumbler";
  const glassMat = clearGlass({ name: "TumblerGlass" });
  const profile = [
    [0, base],
    [foot - 0.003, base],
    [foot, 0.004],
    [r, h - 0.0008],
    [r - wall / 2, h],
    [r - wall, h - 0.0008],
    [foot - wall, 0.011],
    [0, 0.009],
  ].map(([rx, ry]) => new THREE.Vector2(rx, ry));
  const cup = new THREE.Mesh(new THREE.LatheGeometry(profile, 40), glassMat);
  cup.castShadow = false;
  g.add(cup);

  if (fill > 0.01) {
    const top = 0.0105 + (h - 0.018) * fill;
    const wide = foot + (r - foot) * fill * 0.8 - wall;
    g.add(buildWaterColumn(wide, 0.0105, top, opts.liquidColor ?? "#8fb0b4", opts.liquidOpacity ?? 0.65));
  }

  return {
    group: g,
    dispose: () => disposeObject3D(g),
  };
}

export interface CarafeOptions {
  height?: number;
  fill?: number;
  capColor?: THREE.ColorRepresentation;
  liquidColor?: THREE.ColorRepresentation;
}

export interface CarafeHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createCarafe(opts: CarafeOptions = {}): CarafeHandle {
  const scale = Math.max(0.6, (opts.height ?? 0.29) / 0.29);
  const fill = THREE.MathUtils.clamp(opts.fill ?? 0.72, 0, 1);
  const base = 0.0012;

  const g = new THREE.Group();
  g.name = "Carafe";
  const glassMat = clearGlass({ name: "CarafeGlass", color: "#5c7f7a", faceOpacity: 0.06, edgeOpacity: 0.85 });
  const outer: [number, number][] = [
    [0, base],
    [0.036, base],
    [0.039, 0.006],
    [0.039, 0.15],
    [0.036, 0.172],
    [0.026, 0.195],
    [0.016, 0.218],
    [0.0135, 0.24],
    [0.0135, 0.268],
    [0.0155, 0.274],
  ];
  const inner = outer.slice(2).reverse().map(([x, y]): [number, number] => [Math.max(0.004, x - 0.0018), y]);
  const pts = [...outer, ...inner, [0.034, 0.008], [0, 0.007]].map(([x, y]) => new THREE.Vector2(x * scale, y * scale));
  const body = new THREE.Mesh(new THREE.LatheGeometry(pts, 40), glassMat);
  body.castShadow = false;
  g.add(body);

  if (fill > 0.01) {
    const topY = (0.01 + 0.135 * fill) * scale;
    g.add(buildWaterColumn(0.0365 * scale, 0.0085 * scale, topY, opts.liquidColor ?? "#8fb0b4", 0.65));
  }

  const capMat = pbrMetal({ color: opts.capColor ?? "#a98748", roughness: 0.3, metalness: 0.9, resolution: 128 });
  const cap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.016 * scale, 0.0155 * scale, 0.022 * scale, 24),
    capMat,
  );
  cap.position.y = 0.284 * scale;
  cap.castShadow = true;
  g.add(cap);

  return {
    group: g,
    dispose: () => disposeObject3D(g),
  };
}

export interface PartyCupOptions {
  color?: THREE.ColorRepresentation;
  height?: number;
  fill?: number;
  liquidColor?: THREE.ColorRepresentation;
}

export interface PartyCupHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createPartyCup(opts: PartyCupOptions = {}): PartyCupHandle {
  const scale = Math.max(0.6, (opts.height ?? 0.105) / 0.105);
  const g = new THREE.Group();
  g.name = "PartyCup";

  const outline = [
    [0, 0.002],
    [0.027, 0],
    [0.029, 0.004],
    [0.0385, 0.1],
    [0.0405, 0.103],
    [0.0385, 0.105],
    [0.037, 0.1],
    [0.028, 0.008],
    [0, 0.007],
  ].map(([r, y]) => new THREE.Vector2(r * scale, y * scale));

  const cupMat = pbrPlastic({
    color: opts.color ?? "#d4d2cc",
    roughness: 0.35,
    clearcoat: 0.4,
    side: THREE.DoubleSide,
    resolution: 128,
  });
  const cup = new THREE.Mesh(new THREE.LatheGeometry(outline, 28), cupMat);
  cup.castShadow = cup.receiveShadow = true;
  g.add(cup);

  const fill = opts.fill ?? 0;
  if (fill > 0.01) {
    const topY = (0.01 + 0.082 * THREE.MathUtils.clamp(fill, 0, 1)) * scale;
    const rad = (0.027 + 0.009 * THREE.MathUtils.clamp(fill, 0, 1)) * scale;
    const liq = new THREE.Mesh(
      new THREE.CylinderGeometry(rad, 0.026 * scale, topY - 0.008 * scale, 24),
      new THREE.MeshPhysicalMaterial({
        color: opts.liquidColor ?? "#9c3824",
        roughness: 0.12,
        clearcoat: 0.85,
      }),
    );
    liq.position.y = (0.008 * scale + topY) * 0.5;
    g.add(liq);
  }

  return {
    group: g,
    dispose: () => disposeObject3D(g),
  };
}

export interface BanquetDrinkSpot {
  position: readonly [number, number, number];
  color: THREE.ColorRepresentation;
}

export interface BanquetDrinksHandle {
  mesh: THREE.InstancedMesh;
  dispose: () => void;
}

export function createBanquetDrinks(spots: readonly BanquetDrinkSpot[]): BanquetDrinksHandle {
  const count = Math.max(1, spots.length);
  const geo = new THREE.CylinderGeometry(0.028, 0.022, 0.05, 20).translate(0, 0.037, 0);
  const mat = new THREE.MeshPhysicalMaterial({ name: "BanquetDrinks", roughness: 0.08, clearcoat: 1 });
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.count = spots.length;
  mesh.name = "BanquetDrinks";
  const m = new THREE.Matrix4();
  const c = new THREE.Color();
  spots.forEach((spot, i) => {
    mesh.setMatrixAt(i, m.makeTranslation(spot.position[0], spot.position[1], spot.position[2]));
    mesh.setColorAt(i, c.set(spot.color));
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

  return {
    mesh,
    dispose: () => {
      mesh.dispose();
      geo.dispose();
      mat.dispose();
    },
  };
}

export interface TablewareSpreadOptions {
  napkinColor?: THREE.ColorRepresentation;
  plateColor?: THREE.ColorRepresentation;
  includeGlass?: boolean;
}

export interface TablewareSpreadHandle {
  group: THREE.Group;
  dispose: () => void;
}

function foldedNapkinGeo(w: number, l: number): THREE.BufferGeometry {
  const layers = 4;
  const g = new THREE.BoxGeometry(w, 0.012, l, 12, layers, 18);
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const u = (2 * p.getX(i)) / w;
    const v = (2 * p.getZ(i)) / l;
    const level = Math.round((p.getY(i) / 0.012 + 0.5) * layers);
    const soft = 1 - 0.55 * Math.max(Math.abs(u) ** 14, Math.abs(v) ** 18);
    const wave = 0.0011 * Math.sin(u * 3.1 + v * 4.3) + 0.0008 * Math.sin(v * 9 - u * 2);
    const inset = (level % 2 ? 0.0012 : 0) + 0.0007 * level;
    p.setXYZ(
      i,
      p.getX(i) * (1 - inset / w),
      (level / layers) * 0.0115 * soft + (level ? wave * (level / layers) : 0),
      p.getZ(i) * (1 - inset / l),
    );
  }
  g.computeVertexNormals();
  return g;
}

export function createTablewareSpread(opts: TablewareSpreadOptions = {}): TablewareSpreadHandle {
  const g = new THREE.Group();
  g.name = "TablewareSpread";

  const china = pbrCeramic({ color: opts.plateColor ?? "#d2cec4", roughness: 0.22, clearcoat: 0.85, resolution: 128 });
  const linen = pbrFabric({ color: opts.napkinColor ?? "#cfc9bd", roughness: 0.9, resolution: 128 });
  const steel = pbrMetal({ color: "#c2c7cc", roughness: 0.18, metalness: 0.94, resolution: 128 });

  const plate = new THREE.Mesh(new THREE.LatheGeometry(plateProfile(0.135, 0.02, 0.01), 36), china);
  g.add(plate);

  const napkin = new THREE.Mesh(foldedNapkinGeo(0.112, 0.215), linen);
  napkin.position.set(0.215, 0.006, 0);
  g.add(napkin);

  const fork = new THREE.Group();
  const forkHandle = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.0025, 0.125), steel);
  forkHandle.position.z = 0.04;
  const forkHead = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.0025, 0.055), steel);
  forkHead.position.z = -0.045;
  fork.add(forkHandle, forkHead);
  fork.position.set(0.185, 0.0135, 0);
  fork.rotation.y = 0.02;

  const knife = new THREE.Group();
  const knifeHandle = new THREE.Mesh(new THREE.BoxGeometry(0.011, 0.004, 0.105), steel);
  knifeHandle.position.z = 0.05;
  const knifeBlade = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.0018, 0.11), steel);
  knifeBlade.position.z = -0.05;
  knife.add(knifeHandle, knifeBlade);
  knife.position.set(0.219, 0.0135, 0);
  knife.rotation.y = -0.015;

  const spoon = new THREE.Group();
  const spoonHandle = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.0025, 0.135), steel);
  spoonHandle.position.z = 0.03;
  const spoonBowl = new THREE.Mesh(new THREE.SphereGeometry(0.018, 12, 8).scale(0.85, 0.25, 1.3), steel);
  spoonBowl.position.z = -0.055;
  spoon.add(spoonHandle, spoonBowl);
  spoon.position.set(0.249, 0.0135, 0);
  spoon.rotation.y = 0.01;

  g.add(fork, knife, spoon);

  let tumblerDispose: (() => void) | null = null;
  if (opts.includeGlass ?? true) {
    const tumbler = createTumbler({ fill: 0.6 });
    tumbler.group.position.set(0.16, 0, -0.14);
    g.add(tumbler.group);
    tumblerDispose = tumbler.dispose;
  }

  shadowed(g);

  return {
    group: g,
    dispose: () => {
      tumblerDispose?.();
      disposeObject3D(g);
    },
  };
}
