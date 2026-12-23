import { metreBox, pickPart } from "film-stage/assets";
import { createCanvas, createCanvasTexture } from "film-stage/canvas";
import { box, shadowed } from "film-stage/set-kit";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import { clearGlass } from "../glass";
import { loadProp, sized } from "../props";

const poly = (name: string, res = "1k") => `models/${name}/${name}_${res}.gltf`;
const MODELS = {
  armChair: poly("modern_arm_chair_01"),
  binder: "models/ring-binders.glb",
  books: poly("book_encyclopedia_set_01", "2k"),
  brassJug: poly("brass_vase_02"),
  brassUrn: poly("brass_vase_03"),
  bust: poly("marble_bust_01"),
  cabinet: poly("modern_wooden_cabinet", "2k"),
  camera: poly("Camera_01"),
  coffee: "models/coffee-cup.glb",
  coffeeTable: poly("modern_coffee_table_01"),
  diary: poly("binder_notebook", "2k"),
  frameDark: poly("standing_picture_frame_01"),
  framePale: poly("standing_picture_frame_02"),
  horse: poly("horse_statue_01"),
  jugPale: poly("ceramic_vase_04"),
  mantelClock: poly("mantel_clock_01"),
  mobile: "models/android-phone.glb",
  mug: "models/office-mug.glb",
  ming: poly("antique_ceramic_vase_01"),
  notepads: poly("office_notepads", "2k"),
  plantLeafy: poly("potted_plant_02"),
  plantSpiky: poly("potted_plant_04"),
  plantTall: poly("potted_plant_01"),
  sideTable: poly("side_table_01"),
  sofa: poly("sofa_02"),
  vasePale: poly("ceramic_vase_01"),
  wallClock: poly("wall_clock"),
} as const;
export type PropKit = Record<keyof typeof MODELS, THREE.Object3D>;

const reglaze = (model: THREE.Object3D) => {
  const glass = clearGlass("Prop glass", { face: 0.02, edge: 0.3 });
  model.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !/glass/i.test((o.material as THREE.Material).name)) return;
    o.material = glass;
    o.castShadow = false;
  });
  return model;
};

export const PROP_KEYS = Object.keys(MODELS) as (keyof PropKit)[];
export const BOOKCASE_PROPS = ["brassUrn", "binder", "frameDark", "plantSpiky", "jugPale", "ming", "horse", "framePale"] as const;

export async function loadPropKit(keys: readonly (keyof PropKit)[] = PROP_KEYS): Promise<PropKit> {
  const entries = [...new Set(keys)].map(async (key) => [key, reglaze(await loadProp(MODELS[key], key))] as const);
  const kit = Object.fromEntries(await Promise.all(entries)) as PropKit;
  kit.mug?.traverse((o) => {
    const m = o instanceof THREE.Mesh && (o.material as THREE.MeshStandardMaterial);
    if (m && m.name === "Coffee") m.map = recolor(m.map!, (r, g, b) => [Math.max(r, 70), Math.max(g, 50), Math.max(b, 36)]);
  });
  return kit;
}

const recolor = (source: THREE.Texture, paint: (r: number, g: number, b: number) => [number, number, number] | null) => {
  const image = source.image as HTMLImageElement;
  const canvas = createCanvas(image.width, image.height) as unknown as HTMLCanvasElement;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0);
  const pixels = ctx.getImageData(0, 0, image.width, image.height);
  const d = pixels.data;
  for (let i = 0; i < d.length; i += 4) {
    const to = paint(d[i]!, d[i + 1]!, d[i + 2]!);
    if (to) d.set(to, i);
  }
  ctx.putImageData(pixels, 0, 0);
  const t = source.clone();
  t.source = new THREE.TextureSource(canvas);
  t.needsUpdate = true;
  return t;
};

export const randomFrom = (seed: number) => {
  let n = seed * 7.13 + 1;
  return () => {
    n += 1;
    return (((Math.sin(n * 91.17) * 43758.5453) % 1) + 1) % 1;
  };
};

const SPINES = [
  ["#7a2a24", "THE LONG QUARTER"], ["#1f3a52", "SYSTEMS AT SCALE"], ["#c9b98f", "FIELD NOTES"], ["#2d4a3a", "CORPORATE LAW IV"],
  ["#d8d2c4", "DESIGN OF THINGS"], ["#20242b", "POWER & PROFIT"], ["#a8642c", "MODERN OFFICES"], ["#46536a", "RISK"],
  ["#8c8574", "THE QUIET MERGER"], ["#5a2136", "NEGOTIATION"], ["#e0dccf", "ANNUAL REVIEW"], ["#34607a", "NETWORKS"],
  ["#3b3226", "A HISTORY OF WORK"], ["#b8483a", "LEADING PEOPLE"], ["#6c7a5a", "GARDENS"], ["#162a45", "CAPITAL"],
] as const;
let spineSheet: THREE.MeshStandardMaterial | undefined;
const spines = () =>
  (spineSheet ??= new THREE.MeshStandardMaterial({
    name: "Book covers",
    roughness: 0.62,
    map: createCanvasTexture(1.6, 0.8, (c, w, h) => {
      const cell = w / SPINES.length;
      SPINES.forEach(([cover, title], i) => {
        const pale = new THREE.Color(cover).getHSL({ h: 0, s: 0, l: 0 }).l > 0.5;
        c.fillStyle = cover;
        c.fillRect(i * cell, 0, cell, h);
        const round = c.createLinearGradient(i * cell, 0, (i + 1) * cell, 0);
        round.addColorStop(0, "rgba(0,0,0,0.35)");
        round.addColorStop(0.2, "rgba(0,0,0,0)");
        round.addColorStop(0.45, "rgba(255,255,255,0.12)");
        round.addColorStop(0.85, "rgba(0,0,0,0)");
        round.addColorStop(1, "rgba(0,0,0,0.35)");
        c.fillStyle = round;
        c.fillRect(i * cell, h * 0.06, cell, h * 0.94);
        c.fillStyle = pale ? "#3a2f26" : i % 3 ? "#e8dfc8" : "#c9a45a";
        for (const y of [0.12, 0.135, 0.9]) c.fillRect((i + 0.12) * cell, h * y, cell * 0.76, h * 0.005);
        c.save();
        c.translate((i + 0.5) * cell, h * 0.5);
        c.rotate(Math.PI / 2);
        c.font = `700 ${cell * 0.46}px Georgia, serif`;
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText(title, 0, 0, h * 0.66);
        c.restore();
      });
    }, { pxPerM: 1280, maxPx: 2048 }),
  }));
const pages = new THREE.MeshStandardMaterial({
  name: "Page blocks",
  roughness: 0.95,
  map: createCanvasTexture(0.1, 0.1, (c, w, h) => {
    const r = randomFrom(5);
    for (let x = 0; x < w; x++) {
      const l = 178 + 40 * r();
      c.fillStyle = `rgb(${l}, ${l * 0.955}, ${l * 0.865})`;
      c.fillRect(x, 0, 1, h);
    }
  }, { pxPerM: 1280 }),
});

export function bookRow(count: number, seed: number, maxHeight = 0.3, lying = false) {
  const r = randomFrom(seed);
  const covers: THREE.BufferGeometry[] = [];
  const blocks: THREE.BufferGeometry[] = [];
  const skin = 0.0025;
  let along = 0;
  for (let i = 0; i < count; i++) {
    const w = 0.018 + r() * 0.026;
    const h = Math.min(maxHeight, 0.19 + r() * 0.1);
    const d = h * (0.68 + r() * 0.08);
    const cell = Math.floor(r() * SPINES.length);
    const shift = (r() - 0.5) * 0.03;
    const settle = (g: THREE.BufferGeometry) =>
      lying ? g.translate(0, -h / 2, 0).rotateZ(Math.PI / 2).translate(shift, along + w / 2, 0) : g.translate(along + w / 2, 0, 0);
    const cover = (g: THREE.BufferGeometry) => {
      const uv = g.getAttribute("uv");
      for (let v = 0; v < uv.count; v++) uv.setXY(v, (cell + 0.5) / SPINES.length, 0.975);
      return g;
    };
    const spine = new THREE.PlaneGeometry(w, h).translate(0, h / 2, 0.0002);
    const uv = spine.getAttribute("uv");
    for (let v = 0; v < uv.count; v++) uv.setX(v, (cell + uv.getX(v)) / SPINES.length);
    covers.push(
      settle(
        mergeGeometries([
          cover(new THREE.BoxGeometry(w, h, skin).translate(0, h / 2, -skin / 2)),
          ...[-1, 1].map((s) => cover(new THREE.BoxGeometry(skin, h, d).translate((s * (w - skin)) / 2, h / 2, -d / 2))),
          spine,
        ]),
      ),
    );
    blocks.push(settle(new THREE.BoxGeometry(w - 2 * skin, h - 0.008, d - 0.006).translate(0, h / 2, -d / 2 + 0.001)));
    along += w + 0.0012;
  }
  const g = new THREE.Group();
  g.name = lying ? "Pile of books" : "Books";
  g.add(new THREE.Mesh(mergeGeometries(covers), spines()), new THREE.Mesh(mergeGeometries(blocks), pages));
  return shadowed(g);
}

const BINDER_TINTS: (readonly [number, number, number] | null)[] = [null, [38, 78, 128], [142, 44, 34], [52, 96, 70], [178, 132, 48]];
const binderSkins = new Map<number, THREE.MeshStandardMaterial>();
const binderSkin = (source: THREE.MeshStandardMaterial, tint: number) => {
  const dye = BINDER_TINTS[tint];
  if (!dye) return source;
  const known = binderSkins.get(tint);
  if (known) return known;
  const map = recolor(source.map!, (r, g, b) => {
    const l = 0.3 * r + 0.59 * g + 0.11 * b;
    if (l > 95) return null;
    const k = 0.7 + 0.3 * Math.min(2, l / 32);
    return [dye[0] * k, dye[1] * k, dye[2] * k];
  });
  const skin = Object.assign(source.clone(), { map });
  binderSkins.set(tint, skin);
  return skin;
};

export function binder(k: PropKit, tint: number) {
  const b = sized(k.binder, 0.32, [0, 0, 0], Math.PI / 2);
  b.name = "Lever-arch file";
  b.traverse((o) => {
    if (o instanceof THREE.Mesh) o.material = binderSkin(o.material as THREE.MeshStandardMaterial, tint % BINDER_TINTS.length);
  });
  return b;
}

const leafSkin = new THREE.MeshStandardMaterial({
  name: "Eucalyptus leaf",
  roughness: 0.62,
  side: THREE.DoubleSide,
  vertexColors: true,
  map: createCanvasTexture(0.1, 0.1, (c, w, h) => {
    const g = c.createRadialGradient(w / 2, h * 0.2, 0, w / 2, h / 2, w * 0.55);
    g.addColorStop(0, "#8fa68c");
    g.addColorStop(0.75, "#6f8a72");
    g.addColorStop(1, "#56705c");
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "rgba(196,208,178,0.85)";
    const vein = (x0: number, y0: number, x1: number, y1: number, width: number) => {
      c.lineWidth = width * w;
      c.beginPath();
      c.moveTo(x0 * w, y0 * h);
      c.lineTo(x1 * w, y1 * h);
      c.stroke();
    };
    vein(0.5, 1, 0.5, 0.04, 0.02);
    c.strokeStyle = "rgba(176,192,162,0.5)";
    for (const y of [0.82, 0.66, 0.5, 0.34]) for (const s of [-1, 1]) vein(0.5, y, 0.5 + s * 0.4, y - 0.2, 0.009);
  }, { pxPerM: 2560 }),
});
const stemSkin = new THREE.MeshStandardMaterial({ name: "Eucalyptus stem", color: "#5c4a34", roughness: 0.85 });
export function sprigs(height: number, seed: number, stems = 5) {
  const r = randomFrom(seed);
  const leaves: THREE.BufferGeometry[] = [];
  const wood: THREE.BufferGeometry[] = [];
  const m = new THREE.Matrix4();
  for (let s = 0; s < stems; s++) {
    const a = (s / stems) * Math.PI * 2 + r();
    const reach = height * (0.22 + 0.3 * r());
    const h = height * (0.75 + 0.25 * r());
    const at = (u: number, out = reach) => new THREE.Vector3(Math.cos(a) * out * u * u, h * u - 0.12 * reach * u * u, Math.sin(a) * out * u * u);
    const curve = new THREE.CatmullRomCurve3([0, 0.35, 0.7, 1].map((u) => at(u)));
    wood.push(new THREE.TubeGeometry(curve, 16, 0.0016, 5));
    const pairs = 9;
    for (let i = 0; i < pairs; i++) {
      const u = 0.36 + (0.64 * i) / (pairs - 1);
      const size = 0.017 + 0.014 * (1 - Math.abs(u - 0.55)) + 0.004 * r();
      for (const side of [0, Math.PI]) {
        const leaf = new THREE.CircleGeometry(size, 12).scale(0.82, 1, 1).translate(0, size * 1.05, 0);
        const p = leaf.getAttribute("position");
        for (let v = 0; v < p.count; v++) p.setZ(v, -6 * p.getX(v) ** 2 - 3 * p.getY(v) ** 2);
        leaf.computeVertexNormals();
        const tint = 0.78 + 0.34 * r();
        const warm = 0.94 + 0.16 * r();
        leaf.setAttribute("color", new THREE.Float32BufferAttribute(Array.from({ length: p.count }, () => [tint * warm, tint, tint * (2 - warm)]).flat(), 3));
        const turn = new THREE.Euler(0.9 + 0.5 * r(), i * 1.9 + side + a, 0.4 * (r() - 0.5), "YXZ");
        leaves.push(leaf.applyMatrix4(m.makeRotationFromEuler(turn).setPosition(curve.getPoint(u))));
      }
    }
  }
  const g = new THREE.Group();
  g.name = "Eucalyptus";
  g.add(new THREE.Mesh(mergeGeometries(wood), stemSkin), new THREE.Mesh(mergeGeometries(leaves), leafSkin));
  return shadowed(g);
}

export const photo = (k: PropKit, which: "frameDark" | "framePale", height = 0.24) => {
  const g = new THREE.Group();
  g.name = "Photo frame";
  g.add(sized(k[which], height, [0, 0, 0], -Math.PI / 2));
  return g;
};

export type ShelfItem =
  | { books: number; lying?: boolean }
  | { binders: number }
  | { prop: keyof PropKit; height: number; turn?: number; sprigs?: number }
  | { photo: "frameDark" | "framePale"; height?: number }
  | { space: number };

function shelfItem(k: PropKit, item: ShelfItem, seed: number, clear: number): THREE.Object3D | number {
  if ("space" in item) return item.space;
  if ("books" in item) return bookRow(item.books, seed, clear - 0.03, item.lying);
  if ("photo" in item) return photo(k, item.photo, Math.min(item.height ?? 0.24, clear - 0.03));
  const g = new THREE.Group();
  if ("binders" in item) {
    for (let i = 0; i < item.binders; i++) {
      const b = binder(k, seed + (i >> 1));
      b.scale.multiplyScalar(Math.min(1, (clear - 0.02) / 0.32));
      b.position.x = i * 0.077;
      g.add(b);
    }
    return g;
  }
  const height = Math.min(item.height, clear - 0.03 - (item.sprigs ?? 0));
  g.add(sized(k[item.prop], height, [0, 0, 0], item.turn ?? 0));
  if (item.sprigs) {
    const s = sprigs(item.sprigs + height * 0.4, seed);
    s.position.y = height * 0.6;
    g.add(s);
  }
  return g;
}

export function fillShelf(k: PropKit, items: ShelfItem[], size: { width: number; depth: number; clear: number }, seed: number) {
  const group = new THREE.Group();
  group.name = "Shelf contents";
  const laid = items.map((item, i) => {
    const object = shelfItem(k, item, seed * 13 + i * 5, size.clear);
    if (typeof object === "number") return { object: null, width: object, box: null };
    const b = new THREE.Box3().setFromObject(object);
    return { object, width: b.max.x - b.min.x, box: b };
  });
  const gap = (size.width - 0.03 - laid.reduce((sum, l) => sum + l.width, 0)) / Math.max(1, laid.length);
  if (gap < 0) throw new Error(`Shelf ${seed} is ${(-gap * laid.length).toFixed(3)} m too narrow for what it holds`);
  let x = 0.015 + gap / 2;
  for (const { object, width, box: b } of laid) {
    if (object && b) {
      object.position.x += x - b.min.x;
      object.position.z += Math.min(size.depth - 0.025 - b.max.z, (size.depth + 0.04) / 2 - (b.min.z + b.max.z) / 2);
      group.add(object);
    }
    x += width + gap;
  }
  return group;
}

const MIXED: ShelfItem[][] = [
  [{ books: 9 }, { prop: "brassUrn", height: 0.19 }, { books: 6 }],
  [{ binders: 5 }, { photo: "frameDark" }],
  [{ books: 5, lying: true }, { prop: "plantSpiky", height: 0.2 }, { books: 7 }],
  [{ prop: "jugPale", height: 0.24 }, { books: 12 }],
  [{ binders: 3 }, { prop: "ming", height: 0.24 }, { books: 5 }],
  [{ books: 8 }, { prop: "horse", height: 0.23, turn: 0.5 }, { books: 4, lying: true }],
  [{ photo: "framePale" }, { books: 10 }],
];

export function bookcase(k: PropKit, wood: THREE.Material, opts: { width?: number; tiers?: number; pitch?: number; seed?: number } = {}) {
  const { width = 0.98, tiers = 5, pitch = 0.37, seed = 1 } = opts;
  const depth = 0.31;
  const t = 0.028;
  const g = new THREE.Group();
  g.name = "Filled bookcase";
  const height = 0.08 + tiers * pitch + t;
  const board = (w: number, h: number, d: number, at: [number, number, number], upright = false) => {
    const b = new THREE.Mesh(metreBox(w, h, d), wood);
    b.position.set(at[0] + w / 2, at[1] + h / 2, at[2] + d / 2);
    if (upright) {
      const uv = b.geometry.getAttribute("uv");
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i), uv.getX(i));
    }
    g.add(b);
  };
  for (const x of [-width / 2, width / 2 - t]) board(t, height, depth, [x, 0, 0], true);
  board(width - 2 * t, height - 0.02, 0.012, [-width / 2 + t, 0.01, 0], true);
  board(width - 2 * t, 0.08, 0.02, [-width / 2 + t, 0, depth - 0.04]);
  for (let i = 0; i <= tiers; i++) {
    const y = 0.08 + i * pitch;
    board(width - 2 * t, t, depth - 0.015, [-width / 2 + t, y, 0.012]);
    if (i === tiers) break;
    const inside = fillShelf(k, MIXED[(i * 3 + seed) % MIXED.length]!, { width: width - 2 * t, depth: depth - 0.01, clear: pitch - t }, seed * 10 + i);
    inside.position.set(-width / 2 + t, y + t, 0.002);
    g.add(inside);
  }
  return shadowed(g);
}

export function flatPart(model: THREE.Object3D, part: string) {
  const p = pickPart(model, part);
  const b = new THREE.Box3().setFromObject(p);
  const c = b.getCenter(new THREE.Vector3());
  p.position.sub(new THREE.Vector3(c.x, b.min.y, c.z));
  const g = new THREE.Group();
  g.add(p);
  return shadowed(g);
}

export function consoleTable(wood: THREE.Material, steel: THREE.Material, width = 1.1, height = 0.78, depth = 0.32) {
  const g = new THREE.Group();
  g.name = "Console table";
  box(width, 0.036, depth, wood, [-width / 2, height - 0.036, 0], g);
  box(width - 0.12, 0.024, depth - 0.06, wood, [-width / 2 + 0.06, 0.16, 0.03], g);
  for (const x of [-width / 2 + 0.03, width / 2 - 0.055])
    for (const z of [0.02, depth - 0.045]) box(0.025, height - 0.036, 0.025, steel, [x, 0, z], g);
  for (const x of [-width / 2 + 0.03, width / 2 - 0.055]) for (const y of [0.135, height - 0.061]) box(0.025, 0.025, depth - 0.06, steel, [x, y, 0.03], g);
  return g;
}
