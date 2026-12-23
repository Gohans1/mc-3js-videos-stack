import { createPictureFrame } from "film-props/home";
import { createDomeCamera, createFloorLamp, createFolderStack, createOfficeSafe, createSmokeDetector, createSprinkler, createTrophy } from "film-props/office";
import { createCanvasTexture } from "film-stage/canvas";
import * as THREE from "three";

import { deskShade, grounded } from "../floor-shade";
import { carafe, tumbler } from "../glass";
import { HANGING } from "../hook-plan";
import { asWritten, plain, type Say, tag, type V3 } from "../kit";
import { type Area, BOSS_KIT, BOSS_ROOM, CEILING, CORRIDOR, DESK_TOP, ROOMS } from "../layout";
import { memoStack } from "../papers";
import { nameplate, sized } from "../props";
import { oak as oakVeneer, walnut as walnutVeneer } from "./finishes";
import { BOOKCASE_PROPS, bookcase, bookRow, consoleTable, fillShelf, flatPart, loadPropKit, photo, PROP_KEYS, type PropKit, type ShelfItem, sprigs } from "./shelves";
import { worldUrl } from "../url";

const PRINTS = ["painting", "print_a", "print_b", "print_c", "print_d", "print_e", "print_f", "print_g"] as const;
export type Print = (typeof PRINTS)[number];

const STAFF_PROPS = [...BOOKCASE_PROPS, "plantTall", "plantLeafy", "jugPale", "ming", "vasePale", "armChair"] as const;
const ROOM_NEEDS: Record<Area | "staff", { props: readonly (keyof PropKit)[]; prints: readonly Print[]; woods: readonly ("walnut" | "oak")[] }> = {
  owen: { props: [...BOOKCASE_PROPS, "wallClock", "jugPale"], prints: ["print_c", "print_d", "print_e"], woods: ["walnut"] },
  left: { props: [...BOOKCASE_PROPS, "plantLeafy", "armChair"], prints: ["print_g"], woods: ["oak"] },
  right: { props: [...BOOKCASE_PROPS, "plantTall"], prints: ["print_f"], woods: ["walnut"] },
  corridor: { props: ["vasePale", "frameDark", "ming", "horse", "plantSpiky", "brassUrn", "armChair", "sideTable", "plantLeafy", "plantTall"], prints: ["print_b", "print_e", "print_f"], woods: ["oak"] },
  boss: {
    props: [...BOOKCASE_PROPS, "books", "bust", "brassJug", "camera", "vasePale", "cabinet", "mantelClock", "sofa", "coffeeTable", "armChair", "coffee", "diary", "wallClock"],
    prints: ["print_c", "print_g", "painting"],
    woods: [],
  },
  outside: { props: [], prints: [], woods: [] },
  staff: { props: STAFF_PROPS, prints: ["print_a", "print_b", "print_c", "print_f", "print_g"], woods: ["walnut", "oak"] },
};

export interface DressingNeeds {
  props?: readonly (keyof PropKit)[];
  prints?: readonly Print[];
  woods?: readonly ("walnut" | "oak")[];
}

export const roomNeeds = (rooms: readonly (Area | "staff")[]) => ({
  props: rooms.flatMap((r) => ROOM_NEEDS[r].props),
  prints: [...new Set(rooms.flatMap((r) => ROOM_NEEDS[r].prints))],
  woods: rooms.flatMap((r) => ROOM_NEEDS[r].woods),
});

export async function loadDressing(needs: DressingNeeds = {}) {
  const { props = PROP_KEYS, prints = PRINTS, woods = ["walnut", "oak"] } = needs;
  const loader = new THREE.ImageLoader();
  const [kit, walnut, oak, ...images] = await Promise.all([
    loadPropKit(props),
    woods.includes("walnut") ? walnutVeneer("#5f4434") : undefined,
    woods.includes("oak") ? oakVeneer("#a98f72") : undefined,
    ...prints.map((p) => loader.loadAsync(worldUrl(`textures/agy/${p}.jpg`))),
  ]);
  const art = Object.fromEntries(prints.map((p, i) => [p, images[i]!])) as Record<Print, HTMLImageElement>;
  return { kit, walnut: walnut!, oak: oak!, art, steel: plain("#23272c", 0.38, 0.55, "Black steel") };
}
export type Dressing = Awaited<ReturnType<typeof loadDressing>>;

export function framed(d: Dressing, print: Print, w: number, h: number, wood = "#2a2a2c", mat = 0.055) {
  const image = d.art[print];
  const map = createCanvasTexture(w, h, (c, cw, ch) => {
    const m = (mat / w) * cw;
    c.fillStyle = "#e9e6de";
    c.fillRect(0, 0, cw, ch);
    const [iw, ih] = [cw - 2 * m, ch - 2 * m];
    const k = Math.min(image.width / iw, image.height / ih);
    c.drawImage(image, (image.width - iw * k) / 2, (image.height - ih * k) / 2, iw * k, ih * k, m, m, iw, ih);
    c.strokeStyle = "rgba(60,54,46,0.5)";
    c.lineWidth = Math.max(1, cw / 420);
    if (mat) c.strokeRect(m, m, iw, ih);
  }, { pxPerM: 1500, maxPx: 2048 });
  const f = createPictureFrame(map, w, h, { frameWidth: 0.024, frameDepth: 0.028, frameColor: wood, glass: false });
  f.name = `Framed ${print}`;
  return f;
}

const placer = (group: THREE.Group) => <T extends THREE.Object3D>(object: T, at: V3, ry = 0, name?: string) => {
  object.position.set(...at);
  object.rotation.y = ry;
  if (name) object.name = name;
  group.add(object);
  return object;
};

export const inVase = (k: PropKit, vase: keyof PropKit, height: number, seed: number, tall = 0.42) => {
  const g = new THREE.Group();
  g.name = "Vase with eucalyptus";
  const s = sprigs(tall, seed);
  s.position.y = height * 0.62;
  g.add(sized(k[vase], height, [0, 0, 0]), s);
  return g;
};

const fittings = (put: ReturnType<typeof placer>, area: Area, x: number, z: number, camera = false) => {
  put(tag(createSmokeDetector(), "smoke-detector", [area]), [x, CEILING - 0.002, z]);
  put(tag(createSprinkler(), "sprinkler", [area]), [x + 0.6, CEILING - 0.002, z]);
  if (camera) put(tag(createDomeCamera(), "dome-camera", [area]), [x - 0.6, CEILING - 0.002, z]);
};

const WALL_UNIT: ShelfItem[][] = [
  [{ prop: "books", height: 0.24 }, { prop: "brassUrn", height: 0.2 }, { books: 7 }],
  [{ photo: "framePale", height: 0.26 }, { books: 5, lying: true }, { prop: "horse", height: 0.27, turn: 0.4 }],
  [{ books: 11 }, { prop: "ming", height: 0.34 }, { books: 6 }],
  [{ books: 12 }, { prop: "bust", height: 0.36, turn: 0.2 }, { books: 4, lying: true }],
  [{ prop: "brassJug", height: 0.38 }, { binders: 4 }, { photo: "frameDark", height: 0.25 }],
  [{ prop: "camera", height: 0.085, turn: 0.4 }, { books: 9 }, { prop: "jugPale", height: 0.27 }],
  [{ prop: "plantSpiky", height: 0.26 }, { prop: "books", height: 0.24 }, { prop: "vasePale", height: 0.3 }],
  [{ books: 8 }, { prop: "brassUrn", height: 0.24 }, { prop: "plantSpiky", height: 0.24 }],
];

export const WALL_UNIT_BAYS = { z: [-3.95, -2.55], width: 1.35, y: [0.74, 1.235, 1.715, 2.195], clear: 0.44, depth: 0.39 } as const;

export const SHELF_PROPS = [...new Set(WALL_UNIT.flat().flatMap((item): (keyof PropKit)[] => ("prop" in item ? [item.prop] : "photo" in item ? [item.photo] : "binders" in item ? ["binder"] : [])))];

export const shelfDecor = (k: PropKit) =>
  WALL_UNIT_BAYS.z.flatMap((z, bay) =>
    WALL_UNIT_BAYS.y.map((y, tier) => {
      const things = fillShelf(k, WALL_UNIT[bay * 4 + tier]!, WALL_UNIT_BAYS, 60 + bay * 4 + tier);
      things.position.set(BOSS_ROOM.x1 - 0.012, y, z);
      things.rotation.y = -Math.PI / 2;
      return tag(things, "boss-shelf-decor", ["boss"]);
    }),
  );

export type BossThing = "coffee" | "diary" | "photo" | "memo" | "vase" | "books" | "nameplate" | "folders";

export function bossDeskThings(k: PropKit, say: Say = asWritten) {
  const lay = (item: BossThing, part: string, object: THREE.Object3D, name: string) => {
    const { x, z, ry } = BOSS_KIT[item];
    object.position.set(x, DESK_TOP, z);
    object.rotation.y = ry;
    object.name = name;
    return tag(object, part, ["boss"]);
  };
  return {
    coffee: lay("coffee", "coffee-cup", sized(k.coffee, 0.072, [0, 0, 0]), "Boss's coffee"),
    diary: lay("diary", "leather-diary", flatPart(k.diary, "binder_notebook_closed"), "Leather diary"),
    photo: lay("photo", "photo-frame", photo(k, "framePale", 0.22), "Boss's photo frame"),
    memo: lay("memo", "memo-pad", memoStack({ height: 0.009, layers: 2, seed: 12 }), "Boss's memo pad"),
    vase: lay("vase", "eucalyptus-vase", inVase(k, "vasePale", 0.27, 37, 0.5), "Boss desk vase"),
    books: lay("books", "book-pile", bookRow(3, 81, 0.28, true), "Boss desk books"),
    nameplate: lay("nameplate", "ceo-nameplate", nameplate(say("CHIEF EXECUTIVE")), "Boss's nameplate"),
    folders: lay("folders", "case-folders", caseFolders(), "Case folders"),
  } satisfies Record<BossThing, THREE.Object3D>;
}

export function dressOffice(d: Dressing, opts: { areas?: readonly Area[]; say?: Say } = {}) {
  const { kit: k } = d;
  const { say = asWritten } = opts;
  const has = (area: Area) => !opts.areas || opts.areas.includes(area);
  const group = new THREE.Group();
  group.name = "Office dressing";
  const put = placer(group);

  const hung = {} as Record<"hallPrint" | "clock" | "sidePrint", THREE.Object3D>;
  const hang = (name: keyof typeof hung, part: string, area: Area, make: () => THREE.Object3D) => {
    if (!has(area)) return;
    const { at, yaw } = HANGING[name];
    hung[name] = put(tag(make(), part, [area]), [...at], yaw);
  };
  hang("hallPrint", "framed-print-b", "corridor", () => framed(d, "print_b", 0.6, 0.8));
  hang("clock", "wall-clock", "owen", () => officeClock(k));
  hang("sidePrint", "framed-print-d", "owen", () => framed(d, "print_d", 0.4, 0.54, "#6a4a30", 0.04));

  if (has("owen")) {
    const own = <T extends THREE.Object3D>(part: string, object: T) => tag(object, part, ["owen"]);
    const [dx0, dx1] = [ROOMS.owen[0] + 0.062, ROOMS.owen[1] - 0.062];
    put(own("framed-print-c", framed(d, "print_c", 0.78, 0.58, "#2a2a2c", 0.05)), [dx0, 1.62, -2.1], Math.PI / 2);
    put(own("filled-bookcase", bookcase(k, d.walnut, { seed: 3, tiers: 5 })), [dx1, 0, -2.75], -Math.PI / 2);
    put(own("framed-print-e", framed(d, "print_e", 0.5, 0.66, "#6a4a30")), [dx1, 1.5, -0.95], -Math.PI / 2);
    put(own("eucalyptus-vase", inVase(k, "jugPale", 0.4, 6, 0.6)), [dx1 - 0.3, 0, -1.85], 0.4);
    fittings(put, "owen", 0.75, -0.55);
  }

  if (has("left")) {
    const own = <T extends THREE.Object3D>(part: string, object: T) => tag(object, part, ["left"]);
    const [ex0, ex1] = [ROOMS.left[0] + 0.062, ROOMS.left[1] - 0.062];
    put(own("filled-bookcase", bookcase(k, d.oak, { seed: 1 })), [ex0, 0, -1.0], Math.PI / 2);
    put(own("filled-bookcase", bookcase(k, d.oak, { seed: 5 })), [ex0, 0, -2.02], Math.PI / 2);
    put(own("potted-plant-leafy", grounded(sized(k.plantLeafy, 0.95, [0, 0, 0]))), [ex0 + 0.45, 0, -0.45], 1.1);
    put(own("armchair", grounded(sized(k.armChair, 0.82, [0, 0, 0]))), [ex0 + 1.15, 0, -0.75], 2.4);
    put(own("framed-print-g", framed(d, "print_g", 0.9, 1.2, "#2a2a2c", 0.07)), [ex1, 1.55, -1.1], -Math.PI / 2);
    fittings(put, "left", -4.1, -0.6);
  }

  if (has("right")) {
    const own = <T extends THREE.Object3D>(part: string, object: T) => tag(object, part, ["right"]);
    const mx0 = ROOMS.right[0] + 0.062;
    put(own("filled-bookcase", bookcase(k, d.walnut, { seed: 6, width: 0.9 })), [mx0, 0, -1.15], Math.PI / 2);
    put(own("framed-print-f", framed(d, "print_f", 0.5, 0.66)), [mx0, 1.55, -2.2], Math.PI / 2);
    put(own("potted-plant-tall", grounded(sized(k.plantTall, 1.3, [0, 0, 0]))), [mx0 + 0.45, 0, -0.5], 2.2);
  }

  if (has("corridor")) {
    const own = <T extends THREE.Object3D>(part: string, object: T) => tag(object, part, ["corridor"]);
    const wall = CORRIDOR.z1 - 0.05;
    const table = (x: number, ...things: [THREE.Object3D, number, number, number, number?][]) => {
      const t = put(own("console-table", grounded(consoleTable(d.oak, d.steel, 1.2))), [x, 0, wall], Math.PI);
      const under = deskShade(1.16, 0.3, { spill: 0.16, dark: 0.42 });
      under.position.z = 0.16;
      t.add(under);
      const on = placer(t);
      for (const [object, ox, oy, oz, ry] of things) on(object, [ox, oy, oz], ry);
    };
    const TOP = 0.78;
    const LOW = 0.184;
    table(
      HANGING.hallPrint.at[0],
      [tag(inVase(k, "vasePale", 0.27, 11), "eucalyptus-vase"), -0.38, TOP, 0.16],
      [tag(bookRow(4, 31, 0.28, true), "book-pile"), 0.02, TOP, 0.26],
      [tag(photo(k, "frameDark", 0.22), "photo-frame"), 0.4, TOP, 0.15, -0.2],
      [tag(bookRow(9, 32, 0.28), "book-row"), -0.45, LOW, 0.27],
      [tag(sized(k.ming, 0.3, [0, 0, 0]), "ming-vase"), 0.3, LOW, 0.16],
    );
    table(
      1.25,
      [tag(sized(k.horse, 0.28, [0, 0, 0]), "horse-statue"), 0.38, TOP, 0.16, 0.4],
      [tag(bookRow(3, 41, 0.28, true), "book-pile"), -0.05, TOP, 0.26],
      [tag(sized(k.plantSpiky, 0.24, [0, 0, 0]), "potted-plant-spiky"), -0.42, TOP, 0.16],
      [tag(bookRow(10, 42, 0.28), "book-row"), 0.0, LOW, 0.27],
      [tag(sized(k.brassUrn, 0.26, [0, 0, 0]), "brass-urn"), -0.35, LOW, 0.16],
    );
    for (const [x, turn] of [[-6.05, 0.12], [-4.95, -0.12]] as const)
      put(own("armchair", grounded(sized(k.armChair, 0.8, [0, 0, 0]))), [x, 0, wall - 0.42], Math.PI + turn, "Waiting chair");
    put(own("side-table", grounded(sized(k.sideTable, 0.46, [0, 0, 0]))), [-5.5, 0, wall - 0.3], Math.PI / 2);
    put(own("eucalyptus-vase", inVase(k, "brassUrn", 0.2, 17, 0.3)), [-5.5, 0.46, wall - 0.3]);
    for (const [x, plant, h, turn] of [[-3.15, "plantLeafy", 0.72, 0.4], [0.45, "plantTall", 1.35, 1.7], [-6.45, "plantTall", 1.3, 0.2]] as const)
      put(own(plant === "plantLeafy" ? "potted-plant-leafy" : "potted-plant-tall", grounded(sized(k[plant], h, [0, 0, 0]))), [x, 0, x < -6 ? 0.45 : wall - 0.36], turn);
    fittings(put, "corridor", -6.1, 0.6, true);
    fittings(put, "corridor", -1.3, 0.6);
    fittings(put, "corridor", 3.4, 0.6, true);
  }

  const bossLoose = {} as Record<BossThing, THREE.Object3D>;
  if (has("boss")) {
    const own = <T extends THREE.Object3D>(part: string, object: T) => tag(object, part, ["boss"]);
    group.add(...shelfDecor(k));

    const { x0: bx0, z0: bz0, z1: bz1 } = BOSS_ROOM;
    const door = bx0 + 0.125;
    put(own("slatted-cabinet", grounded(sized(k.cabinet, 0.66, [0, 0, 0]))), [door + 0.27, 0, -1.6], Math.PI / 2, "Slatted cabinet").scale.x *= 0.82;
    put(own("mantel-clock", sized(k.mantelClock, 0.2, [0, 0, 0])), [door + 0.26, 0.66, -1.6], Math.PI / 2);
    put(own("eucalyptus-vase", inVase(k, "vasePale", 0.32, 23, 0.46)), [door + 0.27, 0.66, -0.95], 0.8);
    const pile = put(own("book-pile", bookRow(4, 51, 0.28, true)), [door + 0.36, 0.66, -2.3], Math.PI / 2);
    pile.add(tag(sized(k.camera, 0.085, [0, 0.135, -0.1], 0.3), "film-camera"));

    put(own("leather-sofa", grounded(sized(k.sofa, 0.78, [0, 0, 0]))), [7.3, 0, bz1 - 0.5], Math.PI, "Leather sofa");
    put(own("coffee-table", grounded(sized(k.coffeeTable, 0.4, [0, 0, 0]))), [7.3, 0, 2.02], Math.PI / 2, "Coffee table");
    put(own("book-pile", bookRow(3, 71, 0.28, true)), [7.55, 0.4, 2.1], 0.5);
    put(own("eucalyptus-vase", inVase(k, "brassUrn", 0.18, 29, 0.26)), [7.02, 0.4, 2.0]);
    put(own("framed-print-c", framed(d, "print_c", 0.8, 1.06, "#8a6a40", 0.08)), [7.3, 1.62, bz1 - 0.002], Math.PI);
    put(own("floor-lamp", grounded(createFloorLamp({ height: 1.6 }))), [8.75, 0, bz1 - 0.42]);
    put(own("armchair", grounded(sized(k.armChair, 0.82, [0, 0, 0]))), [6.45, 0, -1.55], Math.PI / 2 + 0.25, "Guest chair");
    fittings(put, "boss", 7.8, 2.6, true);
    fittings(put, "boss", 7.8, -2.6);

    Object.assign(bossLoose, bossDeskThings(k, say));
    group.add(...Object.values(bossLoose));
    const glasses = placer(group);
    glasses(own("carafe", carafe()), [6.9, 0.74, bz0 + 0.28]);
    for (const x of [7.02, 7.12]) glasses(own("water-glass", tumbler()), [x, 0.74, bz0 + 0.3 + (x - 7) * 0.4]);
    glasses(own("marble-bust", sized(k.bust, 0.42, [0, 0, 0])), [6.15, 0.74, bz0 + 0.3], 0.3);
    glasses(own("potted-plant-spiky", sized(k.plantSpiky, 0.24, [0, 0, 0])), [6.55, 0.74, bz0 + 0.3]);
    const doorFace = bx0 + 0.12;
    for (const [z, title, seed] of [[-2.6, "CERTIFICATE OF EXCELLENCE", 1], [-0.62, "EXECUTIVE OF THE YEAR", 2]] as const)
      put(own(AWARD_PARTS[title], certificate(say(title), seed)), [doorFace, 1.62, z], Math.PI / 2, "Framed award");
    put(own("wall-clock", sized(k.wallClock, 0.36, [0, -0.18, 0.015])), [doorFace, 2.06, 2.62], Math.PI / 2, "Boss room clock");
    put(own("office-safe", grounded(createOfficeSafe())), [5.35, 0, bz1 - 0.32], Math.PI, "Office safe");
    put(own("gold-trophy", goldTrophy(say)), [5.35, 0.95, bz1 - 0.3], Math.PI + 0.3, "Gold trophy");
    for (const [x, title, seed] of [[5.04, "MASTER OF BUSINESS ADMINISTRATION", 3], [5.66, "BOARD OF DIRECTORS AWARD", 4]] as const)
      put(own(AWARD_PARTS[title], certificate(say(title), seed)), [x, 1.5, bz1 - 0.002], Math.PI, "Framed award");
  }
  return { group, hung, bossLoose };
}

export const officeClock = (k: PropKit) => {
  const clock = new THREE.Group().add(sized(k.wallClock, HANGING.clock.h, [0, -HANGING.clock.h / 2, 0.015]));
  clock.getObjectByName("wall_clock_hours_hand")!.rotation.z += THREE.MathUtils.degToRad(167);
  clock.getObjectByName("wall_clock_minute_hand")!.rotation.z -= THREE.MathUtils.degToRad(156);
  return clock;
};

export const caseFolders = () => createFolderStack({ count: 5, seed: 9, colors: ["#2d3a4f", "#6b2f2a", "#2d3a4f", "#c9c2b2", "#3b3b3d"] });

export const goldTrophy = (say: Say = asWritten) => createTrophy({ height: 0.3, plaqueText: say("TOP CEO") });

export const AWARD_PARTS = {
  "CERTIFICATE OF EXCELLENCE": "certificate-of-excellence",
  "EXECUTIVE OF THE YEAR": "executive-of-the-year-award",
  "MASTER OF BUSINESS ADMINISTRATION": "mba-certificate",
  "BOARD OF DIRECTORS AWARD": "board-of-directors-award",
} as const;

export function certificate(title: string, seed: number, w = 0.42, h = 0.32) {
  const map = createCanvasTexture(w, h, (c, cw, ch) => {
    c.fillStyle = "#f1ebdb";
    c.fillRect(0, 0, cw, ch);
    c.strokeStyle = seed % 2 ? "#7a5c2e" : "#2f4560";
    c.lineWidth = cw * 0.012;
    c.strokeRect(cw * 0.05, ch * 0.06, cw * 0.9, ch * 0.88);
    c.lineWidth = cw * 0.003;
    c.strokeRect(cw * 0.075, ch * 0.1, cw * 0.85, ch * 0.8);
    c.fillStyle = "#2a2a2a";
    c.textAlign = "center";
    c.font = `700 ${ch * 0.075}px Georgia`;
    c.fillText(title, cw / 2, ch * 0.32, cw * 0.78);
    c.font = `italic ${ch * 0.05}px Georgia`;
    c.fillText("is hereby presented in recognition of outstanding leadership", cw / 2, ch * 0.47, cw * 0.74);
    c.fillRect(cw * 0.18, ch * 0.74, cw * 0.24, ch * 0.004);
    c.fillRect(cw * 0.58, ch * 0.74, cw * 0.24, ch * 0.004);
    c.fillStyle = "#b8923e";
    c.beginPath();
    c.arc(cw / 2, ch * 0.72, ch * 0.075, 0, Math.PI * 2);
    c.fill();
  }, { pxPerM: 1800, maxPx: 1024 });
  return createPictureFrame(map, w, h, { frameWidth: 0.022, frameDepth: 0.024, frameColor: "#1e1b18", glass: false });
}

const STAFF_STYLE: { print: Print; wood: "walnut" | "oak"; plant: keyof PropKit; height: number; plantX: number }[] = [
  { print: "print_b", wood: "oak", plant: "plantLeafy", height: 0.95, plantX: -1.78 },
  { print: "print_f", wood: "walnut", plant: "plantTall", height: 1.4, plantX: 1.7 },
  { print: "print_a", wood: "oak", plant: "plantTall", height: 1.3, plantX: -1.75 },
  { print: "print_g", wood: "walnut", plant: "plantLeafy", height: 1.0, plantX: 1.72 },
  { print: "print_c", wood: "walnut", plant: "plantTall", height: 1.35, plantX: -1.75 },
];

const STAFF_VASES = ["jugPale", "ming", "vasePale"] as const;

export const staffNeeds = (i: number): DressingNeeds => {
  const s = STAFF_STYLE[i % STAFF_STYLE.length]!;
  return {
    props: [...BOOKCASE_PROPS, "armChair", s.plant, STAFF_VASES[i % 3]!, ...(i % 2 === 0 ? (["plantTall"] as const) : [])],
    prints: [s.print, STAFF_STYLE[(i + 2) % 5]!.print],
    woods: [s.wood],
  };
};

export function dressStaffRoom(d: Dressing, i: number, back: number) {
  const { kit: k } = d;
  const s = STAFF_STYLE[i % STAFF_STYLE.length]!;
  const group = tag(new THREE.Group(), "staff-room-decor");
  group.name = "Staff room dressing";
  const put = placer(group);
  put(tag(framed(d, s.print, 0.56, 0.75, s.wood === "oak" ? "#6a4a30" : "#2a2a2c"), `framed-${s.print.replace("_", "-")}`), [0.42, 1.6, back], Math.PI);
  if (i % 2 === 0) put(tag(grounded(sized(k.plantTall, 1.45, [0, 0, 0])), "potted-plant-tall"), [-0.55, 0, back - 0.42], 1 + i, "Plant behind the desk");
  put(tag(bookcase(k, d[s.wood], { seed: i + 2, width: 1.05 }), "filled-bookcase"), [1.35, 0, back], Math.PI);
  const second = STAFF_STYLE[(i + 2) % 5]!.print;
  put(tag(framed(d, second, 0.5, 0.66), `framed-${second.replace("_", "-")}`), [-2.19, 1.6, -1.3], Math.PI / 2);
  put(tag(bookcase(k, d[s.wood], { seed: i + 7, tiers: 2, width: 1.1 }), "filled-bookcase"), [2.19, 0, -1.2], -Math.PI / 2);
  put(tag(inVase(k, STAFF_VASES[i % 3]!, 0.26, i + 40), "eucalyptus-vase"), [2.05, 0.85, -1.4]);
  put(tag(photo(k, i % 2 ? "framePale" : "frameDark", 0.22), "photo-frame"), [2.05, 0.85, -0.95], -Math.PI / 2 + 0.2);
  put(tag(grounded(sized(k[s.plant], s.height, [0, 0, 0])), s.plant === "plantLeafy" ? "potted-plant-leafy" : "potted-plant-tall"), [s.plantX, 0, -3.7], i * 1.3);
  put(tag(grounded(sized(k.armChair, 0.82, [0, 0, 0])), "armchair"), [-1.65, 0, 0.75], 2.2 + 0.2 * i);
  return group;
}
