import { createDomeCamera, createFloorLamp, createOfficeSafe, createSmokeDetector, createSprinkler } from "film-props/office";
import { standModel } from "film-stage/assets";
import { createCanvasTexture } from "film-stage/canvas";
import { shadowed } from "film-stage/set-kit";
import * as THREE from "three";

import type { WorldPart } from "../types";
import { COSTUMES, sweat } from "./actors";
import { createCurtain } from "./curtain";
import { bossStation, letter, letterFan, owenStation, paintCopyScreen, paintLaptop, paintMailScreen } from "./desks";
import { deskShade, grounded, paintPatch, roundShade } from "./floor-shade";
import { carafe, tumbler } from "./glass";
import { breakingDoor } from "./hook";
import { KICK, LAPTOP_OPEN } from "./hook-plan";
import { BOSS_SEAT, DESK_TOP } from "./layout";
import { MATERIALS, swatch } from "./materials";
import { memoStack, reportPage } from "./papers";
import { createHardDrive, createUsbPlug, liveCable, loadProp, nameplate, pencilCup, PLUG_BACK, sized } from "./props";
import { PAPER_WHITE, paintCard, paintThought, PEOPLE } from "./screens";
import { buildBuilding, ceilingPanel, cityBackdrop, doorPull, doorSign, doorSteel, loadSkyline, panelTexture } from "./sets/building";
import { AWARD_PARTS, bossDeskThings, caseFolders, certificate, type DressingNeeds, dressStaffRoom, framed, goldTrophy, inVase, loadDressing, officeClock, type Print, roomNeeds, SHELF_PROPS, shelfDecor, staffNeeds } from "./sets/dressing";
import { createElevator } from "./sets/elevator";
import { drapery, paintedOak } from "./sets/finishes";
import {
  bossFurniture,
  clampedLamp,
  deskCalculator,
  deskNotebook,
  deskPen,
  employeeDesk,
  filledTray,
  type FurnitureKey,
  loadFurniture,
  makeLaptop,
  seatChair,
  sideboard,
} from "./sets/furniture";
import { closedDoor } from "./sets/joinery";
import { buildPrison, cellBars, cellWindow, steelToilet, stripLight, wallBunk } from "./sets/prison";
import { binder, bookcase, BOOKCASE_PROPS, bookRow, consoleTable, flatPart, loadPropKit, photo, type PropKit } from "./sets/shelves";
import { buildTower, mirrorPane, skyMirrors, STAFF } from "./sets/tower";
import { buildSlam } from "./slam";
import { takePortraits } from "./portraits";
import { neighbourDesk } from "./stage";
import { capTextures } from "./texture-budget";
import { loadDaySky, reflectSky, SET_SKIES } from "./world";

type Build = (renderer: THREE.WebGLRenderer) => Promise<THREE.Object3D>;

function stand(object: THREE.Object3D, keep: boolean) {
  capTextures(object, 1024, "data");
  const holder = new THREE.Group();
  holder.name = object.name;
  holder.userData = { ...object.userData };
  holder.add(object);
  if (keep) return holder;
  object.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(object);
  if (bounds.isEmpty()) throw new Error(`${object.name || "part"} holds nothing to show`);
  const middle = bounds.getCenter(new THREE.Vector3());
  object.position.sub(new THREE.Vector3(middle.x, bounds.min.y, middle.z));
  return holder;
}

export const PARTS: Record<string, WorldPart> = {};
const part = (id: string, area: string, label: string, build: Build, { keep = false } = {}) => {
  PARTS[id] = { label, area, load: async (renderer) => Object.assign(stand(await build(renderer), keep), { name: id }) };
};

function pick(root: THREE.Object3D, id: string, { first = false } = {}) {
  root.updateMatrixWorld(true);
  const found: THREE.Object3D[] = [];
  const walk = (o: THREE.Object3D) => {
    if (o !== root && o.userData.part === id) found.push(o);
    else for (const c of o.children) walk(c);
  };
  walk(root);
  if (!found.length) throw new Error(`Nothing is tagged ${id}`);
  const group = new THREE.Group();
  for (const o of first ? found.slice(0, 1) : found) group.attach(o);
  return group;
}

const group = (...objects: THREE.Object3D[]) => new THREE.Group().add(...objects);

const dressing = (needs: DressingNeeds) => loadDressing({ props: [], prints: [], woods: [], ...needs });
const kit = (...props: (keyof PropKit)[]) => loadPropKit(props);
const furniture = async (keys: FurnitureKey[], props: (keyof PropKit)[] = []) => loadFurniture({ kit: await loadPropKit(props) }, keys);
const OWEN_KEYS: FurnitureKey[] = ["laptop", "chair", "globe", "books", "stationery", "phone", "calculator", "darkWood", "walnut", "leather"];
const STAFF_KEYS: FurnitureKey[] = ["laptop", "chair", "stationery", "phone", "darkWood", "walnut", "leather"];
const BOSS_DESK_KEYS: FurnitureKey[] = ["deskVeneer", "lamp", "laptop", "phone", "stationery"];
const BOSS_KEYS: FurnitureKey[] = [...BOSS_DESK_KEYS, "execChair"];
const DESK_KEYS: FurnitureKey[] = ["stationery", "phone", "darkWood", "walnut", "leather"];
const owenFurniture = () => furniture(OWEN_KEYS, ["mug", "frameDark"]);

const FACE_CAST = { "OWEN HARTLEY": "owen", "CLARA VOSS": "clara", "DEREK HALE": "derek", "YUNA PARK": "yuna", "LEO BRANDT": "leo" } as const;
async function faces(renderer: THREE.WebGLRenderer, names: readonly string[] = PEOPLE) {
  const people = await Promise.all(names.map(async (name) => [name, await COSTUMES[FACE_CAST[name as keyof typeof FACE_CAST]].make()] as const));
  return takePortraits(renderer, Object.fromEntries(people));
}

const floorOf = async (area: "owen" | "left" | "right" | "corridor" | "boss") =>
  (await buildBuilding(await loadDressing(roomNeeds([area])), { areas: [area] })).group;

async function owenOffice(renderer: THREE.WebGLRenderer) {
  const [room, f, portraits] = await Promise.all([floorOf("owen"), owenFurniture(), faces(renderer)]);
  const own = owenStation(f);
  own.laptop.open(LAPTOP_OPEN);
  paintLaptop(own.laptop.screen, 5.2, portraits);
  room.add(...own.parts);
  return room;
}

async function bossRoom(renderer: THREE.WebGLRenderer) {
  const [room, f, portraits] = await Promise.all([floorOf("boss"), furniture(BOSS_KEYS), faces(renderer)]);
  const boss = bossStation(f, portraits);
  room.add(...boss.parts, ...boss.sheets);
  return room;
}

const staffOffice = (area: "left" | "right", x: number, name: string) => async () => {
  const [room, f] = await Promise.all([floorOf(area), furniture(STAFF_KEYS)]);
  room.add(...neighbourDesk(f, x, name));
  return room;
};

part("owen-office", "rooms", "Owen's employee office room whole: glass wall and door, curtain, desk, chair, bookcase, plant, pictures, clock", owenOffice);
part("boss-room", "rooms", "boss's room whole: desk, chair, bookshelves, safe, certificates, sofa, cabinet, windows, parquet", bossRoom);
part("corridor", "rooms", "corridor hallway with elevator, closed doors, console tables, waiting chairs, plants, pictures", () => floorOf("corridor"));
part("clara-office", "rooms", "Clara's employee office on the office floor, next to Owen's", staffOffice("left", -4.6, "CLARA VOSS"));
part("derek-office", "rooms", "Derek's employee office on the office floor, the other side of Owen's", staffOffice("right", 3.4, "DEREK HALE"));
part("office-floor", "rooms", "the whole office floor: all rooms, corridor, boss room and their desks, without people", async (renderer) => {
  const [dressed, f, portraits] = await Promise.all([loadDressing(), loadFurniture({ kit: await kit("mug", "frameDark") }), faces(renderer)]);
  const floor = (await buildBuilding(dressed, { areas: ["owen", "left", "right", "corridor", "boss"] })).group;
  const own = owenStation(f);
  const boss = bossStation(f, portraits);
  own.laptop.open(LAPTOP_OPEN);
  paintLaptop(own.laptop.screen, 5.2, portraits);
  floor.add(...own.parts, ...boss.parts, ...boss.sheets, ...neighbourDesk(f, -4.6, "CLARA VOSS"), ...neighbourDesk(f, 3.4, "DEREK HALE"));
  return floor;
});

async function tower(renderer: THREE.WebGLRenderer, floors: number[], facade: boolean) {
  const inside = floors.length > 0;
  const [f, d, day, skyline] = await Promise.all([
    inside ? furniture(STAFF_KEYS) : undefined,
    inside ? loadDressing(floors.length === 1 ? staffNeeds(floors[0]!) : roomNeeds(["staff"])) : undefined,
    loadDaySky(renderer),
    loadSkyline(),
  ]);
  const built = await buildTower(f, d, { floors, facade });
  built.showCards(0);
  if (inside) {
    const portraits = await faces(renderer);
    for (const r of built.rooms) paintLaptop(r.laptop.screen, 5.2, portraits);
  }
  reflectSky(renderer, day, cityBackdrop(skyline, [2, 1.4, 0]), built.glazing, SET_SKIES.tower.turn);
  return built.group;
}

part("office-tower", "tower", "the whole five-floor office tower: facade, windows and every employee's room", (r) => tower(r, [0, 1, 2, 3, 4], true));
part("tower-facade", "tower", "facade of the office tower: precast stone piers, mirrored sky-coated windows, mullions", (r) => tower(r, [], true));
STAFF.forEach((staff, i) => {
  const first = staff.name.split(" ")[0]!;
  part(`tower-floor-${first.toLowerCase()}`, "tower", `${first}'s employee room, floor ${STAFF.length - i} of the tower, with its own wall colour, desk and decoration`, (r) => tower(r, [i], false));
});
part("sky-coated-window", "tower", "one mirrored curtain-wall window pane of the facade", async (r) => {
  const [day, skyline] = await Promise.all([loadDaySky(r), loadSkyline()]);
  const mirrors = skyMirrors();
  reflectSky(r, day, cityBackdrop(skyline, [2, 1.4, 0]), mirrors, SET_SKIES.tower.turn);
  return group(mirrorPane(mirrors, 1.62, -80));
});
part("staff-room-decor", "tower", "decoration of one tower room: framed prints, bookcases, plants, vase, photo, armchair", async () => dressStaffRoom(await loadDressing(staffNeeds(0)), 0, 2));
part("notification-card", "tower", "floating email notification card (bubble) over a tower window", async () =>
  Object.assign(
    new THREE.Mesh(
      new THREE.PlaneGeometry(1.95, 0.64),
      new THREE.MeshBasicMaterial({ map: createCanvasTexture(1.95, 0.64, paintCard, { pxPerM: 500 }), color: new THREE.Color().setScalar(PAPER_WHITE), transparent: true, depthWrite: false }),
    ),
    { name: "notification" },
  ),
);

const shell = async (id: string, areas?: ("owen" | "left" | "right" | "corridor" | "boss")[], needs: DressingNeeds = {}) =>
  (await buildBuilding(await dressing(needs), { parts: [id], areas })).group;

part("window-wall", "building", "office window wall with black mullions, sill and glass", () => shell("window-wall", ["owen"]));
part("glass-partition", "building", "glass wall of an office with door pull and name plate", () => shell("glass-partition", ["left"]));
part("glass-door", "building", "glass wall with the swinging glass door; userData.update(t) kicks it in (story seconds, negative), 0 is whole", async () => {
  const built = await buildBuilding(undefined, { parts: ["glass-door"] });
  const breaking = breakingDoor(built.door);
  built.group.add(breaking.pane);
  breaking.update(0);
  built.group.userData.update = breaking.update;
  return built.group;
});
part("broken-door-glass", "building", "shattering glass door, tempered glass pebbles in flight; userData.update(t) moves them", async () => {
  const built = await buildBuilding(undefined, { parts: ["glass-door"] });
  const breaking = breakingDoor(built.door);
  built.group.add(breaking.pane);
  breaking.update(KICK + 0.35);
  built.group.userData.update = breaking.update;
  return built.group;
});
part("door-sign", "building", "name plate and job title lettering on a glass wall", async () => doorSign("CLARA VOSS", 0, new THREE.Group()));
part("door-pull", "building", "steel door pull handle", async () => doorPull(0, new THREE.Group(), doorSteel()));
part("interior-wall", "building", "painted wall between two offices with skirting", () => shell("interior-wall", ["right"]));
part("corridor-wall", "building", "cream wallpapered corridor walls with the lift surround", () => shell("corridor-wall"));
part("boss-room-wall", "building", "boss room walls with the doorway and black door frame", () => shell("boss-room-wall", ["boss"]));
part("plank-floor", "building", "laminate plank floor of the offices", () => shell("plank-floor"));
part("carpet-floor", "building", "carpet tile floor of the corridor", () => shell("carpet-floor"));
part("parquet-floor", "building", "herringbone parquet floor of the boss room", () => shell("parquet-floor"));
part("concrete-ceiling-slab", "building", "concrete slab above the whole floor", () => shell("concrete-ceiling-slab"));
part("suspended-ceiling", "building", "suspended acoustic tile ceiling with its grid", () => shell("suspended-ceiling", ["boss"]));
part("ceiling-light-panel", "building", "ceiling light panel lamp in a brass rim", async () => ceilingPanel(panelTexture()));
part("elevator", "building", "stainless lift with sliding doors, lit car, call panel and floor indicator; userData.setOpen(0..1)", async () => {
  const lift = createElevator();
  lift.group.userData.setOpen = lift.setOpen;
  return lift.group;
});
part("curtain", "building", "pleated linen curtain on a ceiling track that draws shut; userData.draw(leadX, swing)", async () => {
  const curtain = createCurtain(await drapery("#8a8479"));
  curtain.show(0);
  curtain.group.userData.draw = curtain.draw;
  return curtain.group;
});
part("closed-door", "building", "closed panelled office door with architrave and lever", async () =>
  closedDoor({
    leaf: await paintedOak(),
    trim: new THREE.MeshStandardMaterial({ name: "Skirting", color: "#d6d4ce", roughness: 0.5 }),
    steel: new THREE.MeshStandardMaterial({ name: "Steel", color: "#c3c6c9", roughness: 0.25, metalness: 0.95 }),
  }),
);
part("hall-wood-panel", "building", "vertical oak slat (batten) wall panel of the corridor", async () => {
  const built = await shell("hall-wood-panel");
  return built.children[0]!;
});
part("slatted-walnut-wall", "building", "walnut slat (batten) wall behind the boss", () => shell("slatted-walnut-wall"));
part("boss-door", "building", "walnut door of the boss's office with lever and hinges", () => shell("boss-door"));
part("light-switch", "building", "wall light switch plate", () => shell("light-switch"));
part("city-backdrop", "outside", "city skyline photograph seen out of the windows, on a far arc", async () => cityBackdrop(await loadSkyline(), [0, 0, 0]), { keep: true });
part("sky-dome", "outside", "cloudy blue HDRI sky that lights the world, as a dome you can show (the film itself shows black above the city)", async (r) => {
  const day = await loadDaySky(r, { keepEquirect: true });
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(200, 64, 32),
    new THREE.ShaderMaterial({
      name: "Day sky",
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: { map: { value: day.equirect } },
      vertexShader: "varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: "#include <common>\nuniform sampler2D map; varying vec3 vDir; void main() { gl_FragColor = texture2D(map, equirectUv(normalize(vDir)));\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}",
    }),
  );
  dome.rotation.y = THREE.MathUtils.degToRad(SET_SKIES.office.turn);
  return dome;
}, { keep: true });

const bossShelves = async (withUnit: boolean) => {
  const [k, unit] = await Promise.all([loadPropKit(SHELF_PROPS), withUnit ? buildBuilding(undefined, { parts: ["boss-bookshelves"], areas: ["boss"] }) : undefined]);
  const decor = group(...shelfDecor(k));
  return unit ? group(unit.group, decor) : decor;
};
part("boss-bookshelves", "boss-room", "boss's walnut wall unit bookshelves with every book and ornament and the shelf lights", () => bossShelves(true));
part("boss-shelf-decor", "boss-room", "books and ornaments that stand on the boss's shelves", () => bossShelves(false));
part("walnut-credenza", "boss-room", "low walnut and oak credenza cabinet under the boss's window", () => shell("walnut-credenza"));
part("wool-rug", "boss-room", "beige wool rug", () => shell("wool-rug"));
part("boss-desk", "boss-room", "boss's big desk with lamp, water glass, closed laptop, phone and pen", async () => bossFurniture(await furniture(BOSS_DESK_KEYS)).group);
part("boss-desk-slam", "boss-room", "boss's desk things that jump when a fist slams the table, with their baked physics; userData.update(t) replays it from story second 27.65", async () => {
  const [k, f] = await Promise.all([kit("coffee", "diary", "framePale", "vasePale"), furniture(BOSS_DESK_KEYS)]);
  const dressed = bossDeskThings(k);
  const desk = bossFurniture(f);
  const things = group(desk.group, ...Object.values(dressed));
  things.userData.update = buildSlam({ bossLoose: dressed }, { bossLoose: desk.loose });
  return things;
});
part("executive-chair", "boss-room", "boss's leather executive chair", async () =>
  seatChair((await furniture(["execChair"])).execChair, 1.24, [BOSS_SEAT[0], 0, BOSS_SEAT[1]], -Math.PI / 2, "Boss chair"),
);
part("desk-lamp", "boss-room", "orange clamped desk lamp with arm", async () => clampedLamp(await furniture(["lamp"]), 0.75, [0, DESK_TOP, 0], Math.PI));
part("dismissal-letter", "boss-room", "printed dismissal letter with the person's photo", async (r) => {
  const sheet = letter("OWEN HARTLEY", await faces(r, ["OWEN HARTLEY"]));
  sheet.rotation.x = -Math.PI / 2;
  return sheet;
});
part("boss-letters", "boss-room", "the five dismissal letters fanned out on the boss's desk", async (r) => {
  const { sheets, fan } = letterFan(await faces(r));
  fan(Number.POSITIVE_INFINITY);
  return group(...sheets);
});

const prop = (id: string, area: string, label: string, key: keyof PropKit, make: (k: PropKit) => THREE.Object3D) =>
  part(id, area, label, async () => make(await kit(key)));

prop("armchair", "furniture", "grey modern armchair, waiting chair, guest chair", "armChair", (k) => grounded(sized(k.armChair, 0.82, [0, 0, 0])));
prop("leather-sofa", "furniture", "black leather sofa couch", "sofa", (k) => grounded(sized(k.sofa, 0.78, [0, 0, 0])));
prop("coffee-table", "furniture", "low modern coffee table", "coffeeTable", (k) => grounded(sized(k.coffeeTable, 0.4, [0, 0, 0])));
prop("side-table", "furniture", "small round side table", "sideTable", (k) => grounded(sized(k.sideTable, 0.46, [0, 0, 0])));
prop("slatted-cabinet", "furniture", "wooden slatted sideboard cabinet of the boss room", "cabinet", (k) => {
  const cabinet = grounded(sized(k.cabinet, 0.66, [0, 0, 0]));
  cabinet.scale.x *= 0.82;
  return cabinet;
});
prop("mantel-clock", "decor", "mantel clock", "mantelClock", (k) => sized(k.mantelClock, 0.2, [0, 0, 0]));
prop("wall-clock", "decor", "round wall clock showing Friday 4:35", "wallClock", officeClock);
prop("marble-bust", "decor", "marble bust sculpture", "bust", (k) => sized(k.bust, 0.42, [0, 0, 0]));
prop("horse-statue", "decor", "horse statue ornament", "horse", (k) => sized(k.horse, 0.28, [0, 0, 0]));
prop("ming-vase", "decor", "blue and white ming porcelain vase", "ming", (k) => sized(k.ming, 0.3, [0, 0, 0]));
prop("brass-urn", "decor", "brass urn vase", "brassUrn", (k) => sized(k.brassUrn, 0.26, [0, 0, 0]));
prop("brass-jug", "decor", "tall brass jug", "brassJug", (k) => sized(k.brassJug, 0.38, [0, 0, 0]));
prop("pale-vase", "decor", "pale ceramic vase", "vasePale", (k) => sized(k.vasePale, 0.3, [0, 0, 0]));
prop("pale-jug", "decor", "pale ceramic jug", "jugPale", (k) => sized(k.jugPale, 0.27, [0, 0, 0]));
prop("film-camera", "decor", "old film photo camera ornament", "camera", (k) => sized(k.camera, 0.085, [0, 0, 0], 0.3));
prop("lever-arch-file", "decor", "lever-arch file binder", "binder", (k) => binder(k, 1));
prop("potted-plant-leafy", "plants", "leafy potted plant, foliage", "plantLeafy", (k) => grounded(sized(k.plantLeafy, 0.95, [0, 0, 0])));
prop("potted-plant-spiky", "plants", "small spiky potted plant succulent", "plantSpiky", (k) => sized(k.plantSpiky, 0.24, [0, 0, 0]));
prop("coffee-mug", "desk", "coffee mug with coffee on Owen's desk", "mug", (k) => sized(k.mug, 0.095, [0, 0, 0]));
prop("coffee-cup", "boss-room", "boss's coffee cup and saucer", "coffee", (k) => sized(k.coffee, 0.072, [0, 0, 0]));
prop("leather-diary", "boss-room", "closed leather diary notebook", "diary", (k) => flatPart(k.diary, "binder_notebook_closed"));
prop("photo-frame", "decor", "standing photo frame", "frameDark", (k) => photo(k, "frameDark", 0.23));
prop("mobile-phone", "desk", "smartphone (in the prop kit, not placed in the film)", "mobile", (k) => sized(k.mobile, 0.009, [0, 0, 0]));
prop("notepads", "desk", "office notepads (in the prop kit, not placed in the film)", "notepads", (k) => sized(k.notepads, 0.02, [0, 0, 0]));

const plant = (id: string, label: string, url: string, name: string, height: number) =>
  part(id, "plants", label, async () => grounded(standModel(shadowed((await loadProp(url, name)).clone()), height)));
plant("potted-plant-tall", "tall potted plant tree, foliage", "models/potted_plant_01/potted_plant_01_1k.gltf", "Tall plant", 1.45);
plant("potted-plant-terracotta", "bushy plant in a terracotta pot, foliage", "models/potted_plant_02/potted_plant_02_1k.gltf", "Terracotta plant", 0.9);

part("filled-bookcase", "furniture", "open bookcase full of books, binders and ornaments", async () => {
  const d = await loadDressing({ props: BOOKCASE_PROPS, prints: [], woods: ["walnut"] });
  return bookcase(d.kit, d.walnut, { seed: 3, tiers: 5 });
});
part("book-row", "decor", "row of hardback books with titles", async () => bookRow(9, 32, 0.28));
part("book-pile", "decor", "pile of books lying flat", async () => bookRow(4, 31, 0.28, true));
part("eucalyptus-vase", "plants", "vase with eucalyptus sprigs", async () => inVase(await kit("jugPale"), "jugPale", 0.4, 6, 0.6));
part("console-table", "furniture", "narrow oak and black steel console table", async () => {
  const d = await dressing({ woods: ["oak"] });
  return consoleTable(d.oak, d.steel, 1.2);
});

const print = (id: string, label: string, name: Print, w: number, h: number, wood: string, mat?: number) =>
  part(id, "pictures", label, async () => framed(await dressing({ prints: [name] }), name, w, h, wood, mat));
print("boss-painting", "large painting in a gilt frame behind the boss", "painting", 1.15, 1.5, "#b59a63", 0);
print("framed-print-a", "framed art picture A (tower room)", "print_a", 0.56, 0.75, "#6a4a30");
print("framed-print-b", "framed art picture B (corridor)", "print_b", 0.6, 0.8, "#2a2a2c");
print("framed-print-c", "framed art picture C (Owen's office)", "print_c", 0.78, 0.58, "#2a2a2c", 0.05);
print("framed-print-d", "framed art picture D (Owen's office, small)", "print_d", 0.4, 0.54, "#6a4a30", 0.04);
print("framed-print-e", "framed art picture E (corridor)", "print_e", 0.6, 0.8, "#5a3c22");
print("framed-print-f", "framed art picture F (corridor)", "print_f", 0.6, 0.8, "#5a3c22");
print("framed-print-g", "framed art picture G (boss room)", "print_g", 0.75, 1.0, "#2a2a2c", 0.06);

const AWARD_SEEDS = { "CERTIFICATE OF EXCELLENCE": 1, "EXECUTIVE OF THE YEAR": 2, "MASTER OF BUSINESS ADMINISTRATION": 3, "BOARD OF DIRECTORS AWARD": 4 } as const;
for (const [title, id] of Object.entries(AWARD_PARTS))
  part(id, "boss-room", `framed certificate award "${title}"`, async () => certificate(title, AWARD_SEEDS[title as keyof typeof AWARD_SEEDS]));

part("floor-lamp", "furniture", "standing floor lamp", async () => grounded(createFloorLamp({ height: 1.6 })));
part("office-safe", "boss-room", "steel office safe", async () => grounded(createOfficeSafe()));
part("gold-trophy", "boss-room", "gold TOP CEO trophy cup", async () => goldTrophy());
part("case-folders", "boss-room", "stack of coloured case folders", async () => caseFolders());
part("ceo-nameplate", "boss-room", "CHIEF EXECUTIVE desk name plate", async () => nameplate("CHIEF EXECUTIVE"));
part("memo-pad", "boss-room", "pad of printed memo paper", async () => memoStack({ height: 0.009, layers: 2, seed: 12 }));
part("carafe", "decor", "glass water carafe", async () => carafe());
part("water-glass", "decor", "drinking glass of water", async () => tumbler({ fill: 0.6 }));
part("smoke-detector", "building", "ceiling smoke detector", async () => createSmokeDetector());
part("sprinkler", "building", "ceiling fire sprinkler", async () => createSprinkler());
part("dome-camera", "building", "ceiling CCTV dome camera", async () => createDomeCamera());

part("owen-desk", "desk", "Owen's desk with everything on it: mat, lamp shade, name plate, pencils, tray, phone, mug, photo, calculator, papers", async () => employeeDesk(await furniture([...DESK_KEYS, "calculator"], ["mug", "frameDark"]), "OWEN HARTLEY").group);
part("staff-desk", "desk", "plain employee desk with tray, phone, notebook and pencils", async () => employeeDesk(await furniture(DESK_KEYS), "CLARA VOSS", { simple: true }).group);
part("sideboard", "desk", "walnut sideboard with globe, carafe, glasses and books", async () => sideboard(await furniture(["walnut", "globe", "books"])));
part("desk-globe", "desk", "desk globe", async () => sized((await furniture(["globe"])).globe, 0.3, [0, 0, 0], 0.8));
part("encyclopedia-books", "desk", "set of encyclopedia books", async () => sized((await furniture(["books"])).books, 0.22, [0, 0, 0], Math.PI / 2));
part("office-chair", "furniture", "black rolling office chair", async () => seatChair((await furniture(["chair"])).chair, 1.16, [0, 0, 0], Math.PI, "Office chair"));
part("laptop", "screens", "slim aluminium laptop, open", async () => {
  const laptop = makeLaptop(await furniture(["laptop"]));
  laptop.open(LAPTOP_OPEN);
  return laptop.group;
});
type Paint = (screen: ReturnType<typeof makeLaptop>["screen"], at: number) => void;
const screenPart = (id: string, label: string, t: number, painter: (renderer: THREE.WebGLRenderer) => Promise<Paint>) =>
  part(id, "screens", label, async (r) => {
    const [f, paint] = await Promise.all([furniture(["laptop"]), painter(r)]);
    const laptop = makeLaptop(f);
    laptop.open(LAPTOP_OPEN);
    paint(laptop.screen, t);
    laptop.group.userData.paint = (at: number) => paint(laptop.screen, at);
    return laptop.group;
  });
screenPart("laptop-mail-screen", "laptop showing the layoffs email; userData.paint(t) animates it", 5.2, async (r) => {
  const portraits = await faces(r);
  return (screen, at) => paintMailScreen(screen, at, portraits);
});
screenPart("laptop-copy-screen", "laptop showing the files copying to the drive; userData.paint(t) animates it", 13, async () => paintCopyScreen);
part("desk-nameplate", "desk", "employee desk name plate", async () => nameplate("OWEN HARTLEY"));
part("pencil-cup", "desk", "pencil cup with pencils", async () => {
  const { cup, pencils } = pencilCup((await furniture(["stationery"])).stationery);
  cup.userData.pencils = pencils.length;
  return cup;
});
part("pencil", "desk", "single pencil or ruler out of the cup", async () => pencilCup((await furniture(["stationery"])).stationery).pencils[0]!);
part("letter-tray", "desk", "three-tier letter tray with papers and a printed report", async () => filledTray().tray);
part("report-page", "desk", "printed report page with a bar chart", async () => reportPage());
part("desk-phone", "desk", "office desk telephone", async () => sized((await furniture(["phone"])).phone, 0.085, [0, 0, 0]));
part("desk-notebook", "desk", "notebook with a pen", async () => deskNotebook());
part("calculator", "desk", "pocket calculator", async () => deskCalculator(await furniture(["calculator"])));
part("blue-pen", "desk", "blue ballpoint pen", async () => deskPen(await furniture(["stationery"]), "pen_blue"));
part("fountain-pen", "desk", "fancy fountain pen", async () => deskPen(await furniture(["stationery"]), "pen_fancy"));
part("paper-stack", "desk", "stack of printed memo papers", async () => memoStack({ height: 0.012, layers: 3, seed: 9 }));
part("flying-memo-page", "desk", "one loose memo page that flies in the break-in", async () => memoStack({ height: 0.0006, layers: 1, seed: 20 }));
part("hard-drive", "desk", "blue portable SSD hard drive with a light", async () => createHardDrive());
part("usb-plug", "desk", "USB-C plug", async () => createUsbPlug());
part("drive-cable", "desk", "braided USB cable; userData.set(points) reshapes it", async () => {
  const cord = liveCable("Drive cable");
  const point = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  cord.set([point(0, 0, 0), point(0.08, 0.002, 0.04), point(0.16, 0, 0.01), point(0.2 + PLUG_BACK, 0.004, 0)]);
  cord.mesh.userData.set = cord.set;
  return cord.mesh;
});

const bubble = (id: string, stamp: "REJECTED" | "HIRED", size: number) =>
  part(id, "screens", `thought bubble with Owen's file stamped ${stamp}`, async (r) =>
    new THREE.Mesh(
      new THREE.PlaneGeometry(size, size).translate(0, size / 2, 0),
      new THREE.MeshBasicMaterial({ color: new THREE.Color().setScalar(1.5), map: createCanvasTexture(size, size, paintThought(stamp, await faces(r, ["OWEN HARTLEY"])), { pxPerM: 2200 }), transparent: true, alphaTest: 0.4 }),
    ),
  );
bubble("thought-bubble-rejected", "REJECTED", 0.62);
bubble("thought-bubble-hired", "HIRED", 0.24);

part("desk-shade", "shades", "soft contact shadow patch under a desk or table (floor shade)", async () => deskShade(1.16, 0.3));
part("round-shade", "shades", "soft round contact shadow under a chair or pot", async () => roundShade(0.27, 0.0065, 0.55));
part("foot-shadow", "shades", "soft shadow patch under a shoe", async () =>
  new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.6).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ name: "Foot shadow", map: paintPatch(), transparent: true, depthWrite: false })),
);

const cell = async (only?: string[]) => (await buildPrison(only)).group;
part("prison-cell", "prison", "the whole prison cell with bars, bunk, toilet, window and strip light", () => cell());
part("cell-walls", "prison", "painted brick walls and piers of the cell", async () => pick(await cell(["cell-wall"]), "cell-wall"));
part("cell-wall", "prison", "one painted brick wall of the cell", async () => pick(await cell(["cell-wall"]), "cell-wall", { first: true }));
part("cell-floor", "prison", "concrete floor of the cell", async () => pick(await cell(["cell-floor"]), "cell-floor"));
part("cell-ceiling", "prison", "concrete ceiling of the cell", async () => pick(await cell(["cell-ceiling"]), "cell-ceiling"));
part("cell-bars", "prison", "jail cell bars with straps, lock and keyhole", async () => cellBars());
part("prison-wall-bunk", "prison", "steel wall bunk bed with mattress", wallBunk);
part("prison-toilet", "prison", "steel prison toilet and basin", steelToilet);
part("cell-window", "prison", "high frosted barred window of the cell", async () => cellWindow());
part("strip-light", "prison", "fluorescent strip light tube in its housing", async () => stripLight());

const COSTUME_LABELS: Record<keyof typeof COSTUMES, string> = {
  owen: "Owen in his navy suit with a red dotted tie, office employee",
  prisoner: "Owen in the orange prison uniform",
  boss: "the boss in a charcoal suit",
  agentA: "federal agent with FEDERAL AGENT jacket (by the window)",
  agentB: "federal agent with FEDERAL AGENT jacket (by the wall)",
  clara: "Clara, employee in a pale top",
  derek: "Derek, employee in a navy jacket",
  yuna: "Yuna, employee in a green top with auburn hair",
  leo: "Leo, employee in shirt and tie",
};
for (const [key, costume] of Object.entries(COSTUMES)) part(costume.part, "people", COSTUME_LABELS[key as keyof typeof COSTUMES], async () => costume.make());
part("sweat-beads", "people", "beads of sweat and wet skin on a face (shown on Yuna; actors.sweat(person) puts them on anyone)", async () => {
  const person = await COSTUMES.yuna.make();
  sweat(person)(1);
  return person;
});

for (const [name, material] of Object.entries(MATERIALS)) part(`material-${name}`, "materials", `material: ${material.label}`, () => swatch(name));
