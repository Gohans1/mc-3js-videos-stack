import { createNotebookPen } from "film-props/home";
import { createLetterTray } from "film-props/office";
import { pickPart } from "film-stage/assets";
import { box, shadowed } from "film-stage/set-kit";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

import { DESK_KIT, type DeskItem } from "../hook-plan";
import { asWritten, plain, type Say, tag, type V3 } from "../kit";
import { BOSS_DESK, BOSS_KIT, OWEN_DESK, DESK_TOP } from "../layout";
import { loadRealModel, loadRealSurface } from "../load";
import { deskShade, grounded, roundShade } from "../floor-shade";
import { carafe, tumbler } from "../glass";
import { memoStack, reportPage } from "../papers";
import { createLaptop, loadProp, nameplate, pencilCup, sized } from "../props";
import { grainAlongZ, oak as oakVeneer, uprightGrain, walnut as walnutVeneer } from "./finishes";
import { photo } from "./shelves";
import type { Dressing } from "./dressing";

function unbrandCalculator(model: THREE.Object3D) {
  model.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const material = o.material as THREE.MeshStandardMaterial;
    if (!material.map || !["Nytt", "Runko"].includes(material.name)) return;
    const image = material.map.image as CanvasImageSource & { width: number; height: number };
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const c = canvas.getContext("2d")!;
    c.drawImage(image, 0, 0);
    const k = canvas.width / 1024;
    const [x0, y0, x1, y1, band] = [312, 864, 704, 966, 44].map((v) => Math.round(v * k)) as [number, number, number, number, number];
    const weave = c.getImageData(x0, y1, x1 - x0, band);
    for (let y = y0; y < y1; y += band) c.putImageData(weave, x0, y);
    const print = (text: string, x: number, y: number, size: number, color: string, spacing: number) => {
      c.save();
      c.translate(x * k, y * k);
      c.scale(1, -1);
      c.font = `700 ${size * k}px Arial`;
      c.letterSpacing = `${spacing * k}px`;
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillStyle = color;
      c.fillText(text, 0, 0);
      c.restore();
    };
    print("NOVEL", 378, 940, 27, "#e9e9e6", 7);
    print("NX-200", 655, 943, 17, "#d8d8d4", 1);
    const map = material.map.clone();
    map.source = new THREE.TextureSource(canvas);
    map.needsUpdate = true;
    material.map = map;
  });
  return model;
}

const recoat = (model: THREE.Object3D, change: (m: THREE.MeshStandardMaterial) => void) => {
  model.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const m = (o.material as THREE.MeshStandardMaterial).clone();
    change(m);
    o.material = m;
  });
  return model;
};

const FURNITURE = {
  laptop: () => loadRealModel("models/modern-slim-laptop.glb", "Laptop"),
  chair: async () => {
    const chair = await loadProp("models/office-chair.glb", "Office chair");
    const ahead = new THREE.Group();
    chair.rotation.y = -Math.PI / 2;
    ahead.add(chair);
    recoat(chair, (m) => {
      if (m.name === "Chairback") Object.assign(m, { color: new THREE.Color("#3c4146"), roughness: 0.9 });
    });
    return ahead as THREE.Object3D;
  },
  execChair: () => loadProp("models/executive-office-chair.glb", "Executive chair"),
  globe: () => loadProp("models/prop-globe.glb", "Globe"),
  calculator: () => loadProp("models/casio-classwiz-calculator.glb", "Calculator").then(unbrandCalculator),
  lamp: async () =>
    recoat(await loadProp("models/desk_lamp_arm_01/desk_lamp_arm_01_2k.gltf", "Desk lamp"), (m) => {
      if (m.name.endsWith("light")) Object.assign(m, { emissive: new THREE.Color("#ffd9a0"), emissiveIntensity: 1.6 });
      else m.color.set("#ff7a2e");
    }),
  phone: async () =>
    recoat(await loadProp("models/office-phone.glb", "Desk phone"), (m) => {
      m.color.set("#5d6168");
      m.roughness = 0.42;
    }),
  stationery: () => loadProp("models/stationery_supplies/stationery_supplies_2k.gltf", "Stationery"),
  books: () => loadProp("models/book_encyclopedia_set_01/book_encyclopedia_set_01_2k.gltf", "Books"),
  darkWood: async () => Object.assign(await loadRealSurface("textures/dark_wood/", { breakTiling: false, color: "#7f95a6" }), { roughness: 1.25, envMapIntensity: 0.6 }),
  deskVeneer: async () => Object.assign(await walnutVeneer("#4a3426", 1), { roughnessMap: null, roughness: 0.78 }),
  oak: () => oakVeneer(),
  walnut: () => walnutVeneer(),
  leather: () => loadRealSurface("textures/leather_white/", { color: "#2c2f33" }),
};
export type FurnitureKey = keyof typeof FURNITURE;
export const loadFurnitureMaterial = (key: "darkWood" | "deskVeneer" | "leather") => FURNITURE[key]();
type Loaded = { [K in FurnitureKey]: Awaited<ReturnType<(typeof FURNITURE)[K]>> };

const SURFACES: readonly FurnitureKey[] = ["darkWood", "deskVeneer", "oak", "walnut", "leather"];

export async function loadFurniture(dressing: Pick<Dressing, "kit">, keys = Object.keys(FURNITURE) as FurnitureKey[]) {
  const wanted = [...new Set(keys)];
  const load = (surfaces: boolean) => Promise.all(wanted.filter((key) => SURFACES.includes(key) === surfaces).map(async (key) => [key, await FURNITURE[key]()] as const));
  const inFilmDrawOrder = [...(await load(false)), ...(await load(true))];
  return { ...(Object.fromEntries(inFilmDrawOrder) as Loaded), kit: dressing.kit };
}
export type Furniture = Awaited<ReturnType<typeof loadFurniture>>;

const slabTop = (w: number, d: number, material: THREE.Material, at: V3, thick = 0.036) => {
  const b = box(w, thick, d, material, [at[0], at[1] - thick, at[2]]);
  return b;
};

const paperWhite = plain("#e6e4de", 0.92, 0, "Clean paper");

export const deskNotebook = () => shadowed(createNotebookPen({ width: 0.16, height: 0.22, coverColor: "#1e2a3c", seed: 5 }));

export function filledTray() {
  const tray = createLetterTray(3, { seed: 4, color: "#202327" });
  tray.updateMatrixWorld(true);
  const papers = [0, 1, 2].map((i) => tray.getObjectByName(`LetterTrayPaper${i}`) as THREE.Mesh);
  for (const p of papers) p.material = paperWhite;
  const page = reportPage();
  papers[2]!.geometry.computeBoundingBox();
  page.position.y = papers[2]!.geometry.boundingBox!.max.y + 0.0003;
  papers[2]!.add(page);
  return { tray, papers };
}

export function deskCalculator(f: Pick<Furniture, "calculator">) {
  const calc = sized(f.calculator, 1, [0, 0, 0]);
  calc.updateMatrixWorld(true);
  const size = new THREE.Box3().setFromObject(calc).getSize(new THREE.Vector3());
  calc.scale.multiplyScalar(0.165 / Math.max(size.x, size.y, size.z));
  calc.name = "Calculator";
  return calc;
}

export function deskPen(f: Pick<Furniture, "stationery">, part: "pen_blue" | "pen_fancy") {
  const p = pickPart(f.stationery, `stationery_supplies_${part}`);
  p.position.y = part === "pen_blue" ? -0.0285 : -0.0575;
  const h = new THREE.Group();
  h.add(p);
  return shadowed(h);
}

export interface EmployeeDesk {
  group: THREE.Group;
  frame: THREE.Group;
  loose: Partial<Record<DeskItem, THREE.Object3D>>;
  pencils: THREE.Object3D[];
  papers: THREE.Object3D[];
}

const DESK_PARTS: Record<DeskItem, string> = {
  nameplate: "desk-nameplate",
  pencilCup: "pencil-cup",
  letterTray: "letter-tray",
  deskPhone: "desk-phone",
  notebook: "desk-notebook",
  mug: "coffee-mug",
  photo: "photo-frame",
  calculator: "calculator",
  penBlue: "blue-pen",
  penFancy: "fountain-pen",
  paperStack: "paper-stack",
};

export function employeeDesk(f: Furniture, name: string, opts: { simple?: boolean; say?: Say } = {}): EmployeeDesk {
  const { say = asWritten } = opts;
  const group = tag(new THREE.Group(), opts.simple ? "staff-desk" : "owen-desk");
  group.name = `${name} desk`;
  const frame = new THREE.Group();
  frame.name = "Desk frame";
  group.add(frame);
  const { x0, x1, z0, z1 } = OWEN_DESK;
  const black = plain("#25282c", 0.45, 0.3, "Desk carcass");
  const shade = deskShade(x1 - x0, z1 - z0);
  shade.position.x = (x0 + x1) / 2;
  shade.position.z = (z0 + z1) / 2;
  group.add(shade);
  frame.add(slabTop(x1 - x0, z1 - z0, f.darkWood, [x0, DESK_TOP, z0]));
  box(x1 - x0 - 0.5, 0.42, 0.018, f.darkWood, [x0 + 0.45, 0.28, z0 + 0.1], frame);
  box(0.42, DESK_TOP - 0.06, z1 - z0 - 0.08, f.darkWood, [x0 + 0.02, 0.02, z0 + 0.04], frame);
  for (const y of [0.06, 0.27, 0.48]) {
    box(0.38, 0.2, 0.014, f.walnut, [x0 + 0.04, y, z1 - 0.045], frame);
    box(0.14, 0.01, 0.012, plain("#b08d55", 0.28, 0.9, "Brushed brass"), [x0 + 0.16, y + 0.15, z1 - 0.032], frame);
  }
  box(0.04, DESK_TOP - 0.036, z1 - z0 - 0.06, black, [x1 - 0.06, 0, z0 + 0.03], frame);

  const mat = new THREE.Mesh(new RoundedBoxGeometry(0.78, 0.004, 0.46, 2, 0.0019), f.leather);
  mat.position.set(0, DESK_TOP + 0.002, -1.9);
  frame.add(shadowed(mat));

  const loose: EmployeeDesk["loose"] = {};
  const lay = (item: DeskItem, object: THREE.Object3D) => {
    const { x, z, ry } = DESK_KIT[item];
    object.position.set(x, DESK_TOP, z);
    object.rotation.y = ry;
    loose[item] = object;
    group.add(tag(object, DESK_PARTS[item]));
  };
  lay("nameplate", nameplate(say(name)));
  const { cup, pencils } = pencilCup(f.stationery);
  lay("pencilCup", cup);
  const { tray, papers } = filledTray();
  lay("letterTray", tray);
  lay("deskPhone", sized(f.phone, 0.085, [0, 0, 0]));
  lay("notebook", deskNotebook());
  if (!opts.simple) {
    lay("mug", sized(f.kit.mug, 0.095, [0, 0, 0]));
    lay("photo", photo(f.kit, "frameDark", 0.23));
    lay("calculator", deskCalculator(f));
    lay("penBlue", deskPen(f, "pen_blue"));
    lay("penFancy", deskPen(f, "pen_fancy"));
  }
  lay("paperStack", memoStack({ height: 0.012, layers: 3, seed: 9 }));
  group.updateMatrixWorld(true);
  for (const o of pencils) group.attach(tag(o, "pencil"));
  for (const o of papers) group.attach(tag(o, "letter-tray"));
  return { group, frame, loose, pencils, papers };
}

export function sideboard(f: Furniture) {
  const g = tag(new THREE.Group(), "sideboard");
  g.name = "Sideboard";
  const black = plain("#1d1f22", 0.18, 0.25, "Black lacquer");
  const len = 1.55;
  const brass = plain("#b08d55", 0.28, 0.9, "Brushed brass");
  grainAlongZ(box(0.43, 0.024, len + 0.01, f.walnut, [0, 0.706, -0.005], g));
  box(0.4, 0.6, len, f.walnut, [0, 0.1, 0], g);
  box(0.004, 0.586, len - 0.04, black, [0.399, 0.12, 0.02], g);
  const door = (len - 0.052) / 3;
  for (let i = 0; i < 3; i++) {
    const z = 0.02 + i * (door + 0.006);
    uprightGrain(box(0.018, 0.556, door, f.walnut, [0.402, 0.122, z], g));
    box(0.012, 0.16, 0.01, brass, [0.428, 0.46, z + (i === 1 ? 0.03 : door - 0.04)], g);
  }
  for (const z of [0.1, len - 0.13]) for (const x of [0.04, 0.34]) box(0.03, 0.1, 0.03, brass, [x, 0, z], g);
  g.add(tag(sized(f.globe, 0.3, [0.2, 0.73, 0.28], 0.8), "desk-globe"));
  const b = carafe();
  b.position.set(0.22, 0.73, 1.02);
  g.add(b);
  for (const [x, z] of [[0.3, 1.2], [0.16, 1.26]] as const) {
    const c = tumbler({ radius: 0.034 });
    c.position.set(x, 0.73, z);
    g.add(c);
  }
  g.add(tag(sized(f.books, 0.22, [0.19, 0.73, 0.66], Math.PI / 2), "encyclopedia-books"));
  return g;
}

export function clampedLamp(f: Furniture, scale: number, [x, y, z]: V3, out: number) {
  const lamp = new THREE.Group();
  lamp.name = "Orange desk lamp";
  lamp.add(shadowed(f.lamp.clone()));
  lamp.scale.setScalar(scale);
  lamp.rotation.y = out;
  lamp.position.set(x - 0.018 * scale * Math.sin(out), y, z - 0.018 * scale * Math.cos(out));
  return lamp;
}

export function bossFurniture(f: Furniture) {
  const g = tag(new THREE.Group(), "boss-desk");
  g.name = "Boss desk";
  const { x0, x1, z0, z1 } = BOSS_DESK;
  const black = plain("#1c1d1f", 0.35, 0.6, "Desk steel");
  g.add(grainAlongZ(slabTop(x1 - x0, z1 - z0, f.deskVeneer, [x0, DESK_TOP, z0], 0.05)));
  box(0.03, 0.5, z1 - z0 - 0.3, f.deskVeneer, [x0 + 0.14, 0.16, z0 + 0.15], g);
  for (const z of [z0 + 0.08, z1 - 0.14]) box(x1 - x0 - 0.16, DESK_TOP - 0.05, 0.06, black, [x0 + 0.08, 0, z], g);
  g.add(tag(clampedLamp(f, 0.75, [7.74, DESK_TOP, z0], Math.PI), "desk-lamp"));
  const water = tumbler({ fill: 0.6 });
  water.name = "Boss's water";
  const laptop = createLaptop(f.laptop, "#3a3d42");
  laptop.open(0);
  laptop.group.name = "Boss's laptop, closed";
  const phone = sized(f.phone, 0.085, [0, 0, 0]);
  phone.name = "Boss's phone";
  const pen = pickPart(f.stationery, "stationery_supplies_pen_fancy");
  pen.position.y = -0.0575;
  const penAt = new THREE.Group();
  penAt.name = "Boss's pen";
  penAt.add(pen);
  const loose = { water: tag(water, "water-glass"), laptop: tag(laptop.group, "laptop"), phone: tag(phone, "desk-phone"), pen: tag(shadowed(penAt), "fountain-pen") };
  for (const [item, o] of Object.entries(loose)) {
    const { x, z, ry } = BOSS_KIT[item as keyof typeof loose];
    o.position.set(x, DESK_TOP + (item === "pen" ? 0.0105 : 0), z);
    o.rotation.set(0, ry, 0);
    g.add(o);
  }
  return { group: g, loose };
}

export const seatChair = (model: THREE.Object3D, height: number, at: V3, ry: number, name: string) => {
  const c = grounded(sized(model, height, at, ry));
  c.add(roundShade(0.27, 0.0065, 0.55));
  c.name = name;
  return c;
};

export const makeLaptop = (f: Furniture) => createLaptop(f.laptop);
