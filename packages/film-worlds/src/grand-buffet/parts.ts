import { createCeilingSpeaker, createDomeCamera, createExitSign, createServiceBell, createSprinkler } from "film-props/office";
import { loadSky } from "film-stage/assets";
import { applyLightingRig, createLightingRig, lightsAt } from "film-stage/lights";
import * as THREE from "three";
import { RectAreaLightUniformsLib } from "three/addons/lights/RectAreaLightUniformsLib.js";

import type { WorldPart } from "../types";
import { asset } from "./assets";
import { buildCast, type Role } from "./cast";
import { bankCard, mobilePhone, orderPen, plateful, waiterTray, waterPitcher } from "./cast/acts";
import { handTools } from "./cast/hands";
import { HERO, MEALS, ROSTER } from "./cast/roster";
import { chefUniform, DRESSED, dress, neckerchief, toque } from "./cast/wardrobe";
import { glowOn, poolOn, softSpots, toeGlow } from "./contact";
import { cakeStand, crockery, type Crockery, type CrockeryName, eatenBowl, type FoodName, garnish, GN, type Larder, loadFood, platter, skewer, stacks, steelPan } from "./food";
import { readGpuPictures } from "./gpu";
import { box, dice, flock, place, pose, prop, slab } from "./kit";
import { HERO_TABLE } from "./layout";
import { LIGHT_SECONDS, LIGHTING, LIGHTS } from "./look";
import { loadMaterials, type Materials } from "./materials";
import { cutMorsels, type LeafName, loadLeaves, loadSkins, type MorselName } from "./morsels";
import { MEAT_BOWLS, type RecipeName, RECIPES, SIDES } from "./recipes";
import { airDuct, busTub, carton, dishMachine, dressBackKitchen, flourSack, glassRack, linedBin, mopBucket, notice, NOTICES, panTrolley, pitBench, pitPans, prepBowl, sprayArm, supplyPipe, tin, wetFloorSign } from "./sets/back-kitchen";
import { counter, dishLabel, heatLamp } from "./sets/counter";
import { bottle, buildDrinks, coffeeTag, coffeeUrn, cooler, DRINK_PROPS, drawnCan, fillJuice, juiceTag, loadDrinks, tumbler } from "./sets/drinks";
import { brandWall, buildEntrance, buildGags, ENTRANCE_PLANT, frontDesk, ropeLine, waitingCorner } from "./sets/entrance";
import { chocolateFountain } from "./sets/fountain";
import { bench, boothTable, buildFurniture, cruet, foldedNapkin, FURNITURE_PROPS, palmPot, pedestalTable, pendant, picture, placeSetting, planter, wallLamp } from "./sets/furniture";
import { charGrill, coldRoom, extractorHood, griddle, buildKitchen, KITCHEN_PROPS, kitchenShell, lineBench, passShelf, rotisserie, skillet, steelTopAt } from "./sets/kitchen";
import { crate, doubleOven, floorDrain, floorMat, ingredientBin, kitchenMat, kitchenTools, orderRails, panStack, sauceTube, spiceTub, trayRack, utensilShelf, wheelieBin } from "./sets/kitchen-dressing";
import { buildShell, column, COLUMNS, glazedDoor, jointed, passCounter, restRoomDoor, slattedCeiling, stoneSlab, swingDoor, wainscot, windowUnit } from "./sets/shell";
import { liveBoard, type LiveBoard } from "./sets/signs";
import { buildCarving, buildDessert, buildFillers, buildHot, buildPlates, buildSalad, buildSeafood, buildSushi, dressing, iceBed, sauceBottle, servingTool, type Shop, type Station, stock } from "./sets/stations";
import {
  BARE_CARS,
  buffetBand,
  building,
  BUILDINGS,
  buildStreet,
  cornerSign,
  doorCanopy,
  facade,
  flatWindow,
  flatWindowUnit,
  paintedSedan,
  paintedSuv,
  roadPaint,
  roofUnit,
  stairHouse,
  STREET_PROPS,
  streetSign,
  streetTree,
  TOWERS,
  treePit,
  underCar,
  waterTank,
  windowDecal,
  WINDOW_DECALS,
  WINDOW_LOOKS,
} from "./sets/street";
import { loadTableware, type Tableware } from "./tableware";
import { STAGING } from "./staging";
import { standBoard, steamOver } from "./world";

interface Kit {
  renderer: THREE.WebGLRenderer;
  m: Materials;
  food: () => Promise<Larder>;
  china: () => Crockery;
  ware: () => Promise<Tableware>;
  shop: () => Promise<Shop>;
}
type Make = (k: Kit) => THREE.Object3D | Promise<THREE.Object3D>;

const once = <T>(make: () => T) => {
  let held: { value: T } | undefined;
  return () => (held ??= { value: make() }).value;
};

async function kitOf(renderer: THREE.WebGLRenderer, materials: ReadonlySet<string>, scans: ReadonlySet<string>): Promise<Kit> {
  const m = await loadMaterials(materials);
  const food = once(() => loadFood(scans));
  const china = once(() => crockery(m));
  const ware = once(() => loadTableware(m));
  const shop = once(async (): Promise<Shop> => ({ m, food: await food(), china: china(), ware: await ware() }));
  return { renderer, m, food, china, ware, shop };
}

function usedBy(root: THREE.Object3D) {
  const materials = new Set<string>();
  const scans = new Set<string>();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    for (const material of [o.material].flat() as THREE.Material[]) {
      if (material.userData.material) materials.add(material.userData.material as string);
      if (material.userData.food) scans.add(material.userData.food as string);
    }
  });
  return { materials, scans };
}

function visibleBounds(o: THREE.Object3D) {
  const hidden: [THREE.Object3D, THREE.Object3D][] = [];
  o.traverse((c) => {
    if (!c.visible && c.parent) hidden.push([c.parent, c]);
  });
  for (const [, c] of hidden) c.removeFromParent();
  const bounds = new THREE.Box3().setFromObject(o);
  for (const [parent, c] of hidden) parent.add(c);
  return bounds;
}

function standing(o: THREE.Object3D, id: string) {
  if (o.parent) new THREE.Group().attach(o);
  o.removeFromParent();
  o.visible = true;
  o.position.set(0, 0, 0);
  o.updateMatrixWorld(true);
  const bounds = visibleBounds(o);
  const out = new THREE.Group();
  out.name = id;
  out.add(o);
  Object.assign(out.userData, o.userData);
  if (!bounds.isEmpty()) {
    const mid = bounds.getCenter(new THREE.Vector3());
    o.position.set(-mid.x, -bounds.min.y, -mid.z);
  }
  return out;
}

export const PARTS: Record<string, WorldPart> = {};

function part(id: string, area: string, label: string, make: Make, also: string[] = []) {
  if (PARTS[id]) throw new Error(`two parts are called ${id}`);
  PARTS[id] = {
    label,
    area,
    load: async (renderer) => {
      readGpuPictures(renderer);
      const sketch = await make(await kitOf(renderer, new Set(also), new Set()));
      const { materials, scans } = usedBy(sketch);
      const wanted = [...materials].some((key) => !also.includes(key)) || scans.size;
      const real = wanted ? await make(await kitOf(renderer, new Set([...also, ...materials]), scans)) : sketch;
      return standing(real, id);
    },
  };
}

export async function loadPart(renderer: THREE.WebGLRenderer, id: string) {
  const found = PARTS[id];
  if (!found) throw new Error(`grand-buffet has no part "${id}"; see PARTS in film-worlds/grand-buffet`);
  return found.load(renderer);
}

const kebab = (text: string) =>
  text
    .replace(/&/g, "and")
    .replace(/([a-z])([A-Z])/g, "$1-$2")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();

const group = (build: (g: THREE.Group) => void) => {
  const g = new THREE.Group();
  build(g);
  return g;
};
const pair = (build: (still: THREE.Group, live: THREE.Group) => void) =>
  group((g) => {
    const [still, live] = [new THREE.Group(), new THREE.Group()];
    build(still, live);
    g.add(still, live);
  });
const animated = <T extends THREE.Object3D>(o: T, update: (t: number, camera?: THREE.Camera) => void) => {
  update(0);
  o.userData.update = update;
  return o;
};
const written = (board: { show: LiveBoard["show"] }, name: keyof typeof STAGING.boards) => board.show(STAGING.boards[name]![0]!);
const shown = (o: THREE.Object3D) => {
  o.visible = true;
  return o;
};


const MATERIALS = {
  terrazzo: "terrazzo floor stone",
  parquet: "herringbone parquet wood floor",
  travertine: "travertine stone",
  oak: "oak veneer wood",
  walnut: "walnut veneer wood",
  marble: "white marble",
  cream: "cream marble counter top",
  granite: "dark marble granite",
  plaster: "white plaster wall",
  green: "green leather",
  terracotta: "terracotta orange leather",
  tan: "tan leather",
  steel: "brushed stainless steel",
  backSteel: "stainless steel of the back kitchen",
  applianceSteel: "appliance stainless steel",
  hoodSteel: "extractor hood stainless steel",
  rim: "satin steel pan rim",
  asphalt: "asphalt road",
  paving: "concrete paving slabs pavement",
  brickDark: "dark red brick wall",
  concrete: "concrete",
  kerb: "kerb stone",
  roofFelt: "roof felt",
  whiteTile: "white subway wall tile",
  beigeTile: "beige wall tile",
  greenTile: "green wall tile",
  quarry: "quarry floor tile",
  brass: "brass",
  copper: "copper",
  black: "black steel",
  blackMatte: "matte black",
  chrome: "chrome polished steel",
  china: "white china porcelain",
  blackChina: "black china",
  linen: "linen napkin cloth",
  cotton: "starched white cotton cloth",
  ceiling: "ceiling paint",
  ceilingDark: "dark ceiling void",
  rubber: "rubber",
  white: "white plastic",
  red: "red paint",
  rope: "red velvet rope",
  roofUnit: "grey painted metal",
  glass: "clear glass",
  guard: "sneeze guard glass",
  tumblerEdge: "thick glass edge",
  tumblerGlass: "drinking glass",
  water: "water",
  meniscus: "drink surface ring meniscus",
  glassEdge: "green glass edge",
  windowGlass: "window glass",
  streetGlass: "window glass seen from the street",
  led: "led strip light glow",
  warmGlow: "warm strip light glow",
  lampshade: "lit lampshade",
  bulb: "light bulb glow",
  heat: "heat lamp glow",
  panel: "ceiling light panel glow",
} satisfies Record<keyof Materials, string>;

for (const [key, label] of Object.entries(MATERIALS) as [keyof Materials, string][])
  part(`material-${kebab(key)}`, "materials", `${label} material texture, sample panel`, (k) => group((g) => slab(1, 1, 0.06, k.m[key], [0, 0, 0], g, 0.01)), [key]);
part("material-kitchen-mat", "materials", "rubber kitchen floor mat with holes material texture", () => group((g) => slab(1, 0.014, 1, kitchenMat(), [0, 0, 0], g, 0.005)));


const SCANS = {
  steakPlate: "sliced steak on a plate meat",
  steakSliced: "sliced steak meat",
  tomahawk: "tomahawk steak meat bone",
  primeRib: "prime rib roast beef on a board meat",
  chickenGold: "golden roast chicken whole",
  chickenRoast: "roast chicken whole",
  chickenBbq: "barbecue chicken whole",
  chickenLeg: "roast chicken leg",
  drumstick: "fried chicken drumstick",
  wing: "chicken wing",
  nugget: "chicken nugget",
  sausage: "smoked sausage",
  sausageGarlic: "garlic sausage",
  fries: "french fries",
  pizzaBasil: "basil pizza",
  pizzaSalami: "salami pizza",
  pizzaSlice: "pizza slice",
  meatballs: "spaghetti with meatballs pasta",
  mac: "mac and cheese bowl",
  mash: "mashed potato plate",
  noodles: "noodles",
  friedRice: "fried rice plate",
  ramen: "ramen noodle soup bowl",
  corn: "corn on the cob vegetable",
  fruitSalad: "fruit salad bowl",
  saladTomato: "tomato salad bowl",
  saladGreen: "green salad wooden bowl",
  lettuce: "lettuce bowl",
  nigiriSalmon: "salmon nigiri sushi",
  nigiriTuna: "tuna nigiri sushi",
  makiCucumber: "cucumber maki sushi roll",
  makiAvocado: "avocado maki sushi roll",
  makiEgg: "egg maki sushi roll",
  makiSalmon: "salmon maki sushi roll",
  uramaki: "uramaki inside out sushi roll",
  sushiRoe: "salmon roe gunkan sushi",
  nigiriToro: "toro fatty tuna nigiri sushi",
  salmon: "salmon fillet fish seafood",
  shrimp: "cooked shrimp prawn seafood",
  crab: "whole crab seafood",
  shrimpCorn: "shrimp and corn bowl",
  lobster: "lobster seafood",
  lobsterPlate: "lobster on a plate seafood",
  crabLegs: "king crab legs seafood",
  oysters: "oysters on the shell seafood",
  cakeChocolate: "chocolate cake dessert",
  cakeMarble: "marble cheesecake dessert",
  cakeSlice: "slice of layer cake dessert",
  cakeFruit: "blueberry fruit cake dessert",
  pie: "raspberry pie dessert",
  donuts: "donuts dessert",
  macarons: "french macaron cookie dessert",
  donutTray: "tray of donuts dessert",
  cheese: "cheese board",
  prosciutto: "prosciutto ham",
  breadBasket: "bread basket",
  baguettes: "baguettes bread",
  croissant: "croissant pastry",
  carrotCake: "carrot cake dessert",
  strawberryCake: "strawberry chocolate cake dessert",
  strawberry: "strawberry fruit",
  broccoli: "broccoli vegetable",
  sashimi: "sashimi plate raw fish",
  lemon: "whole lemon fruit",
  bananas: "bunch of bananas fruit",
} satisfies Record<FoodName, string>;

const OPEN_UNDERNEATH = new Set<FoodName>(["corn", "makiCucumber", "makiAvocado", "makiEgg", "makiSalmon", "uramaki", "lobsterPlate"]);
for (const [key, label] of Object.entries(SCANS) as [FoodName, string][])
  part(kebab(key), "food", OPEN_UNDERNEATH.has(key) ? `${label}, open underneath: set it into a tray or among others, never alone in a close-up` : label, async () => (await loadFood(new Set([key])))[key].clone());

const MORSELS = {
  rice: "grain of rice",
  pea: "green pea vegetable",
  corn: "sweetcorn kernel",
  chickpea: "chickpea",
  potato: "roast potato",
  potatoHalf: "half a roast potato",
  potatoWedge: "potato wedge",
  carrot: "carrot slice vegetable",
  bean: "green bean vegetable",
  pepper: "bell pepper strip vegetable",
  beef: "beef strip meat",
  pork: "glazed barbecue pork cube meat",
  meatball: "meatball",
  ribRack: "rack of barbecue ribs meat",
  rib: "single barbecue rib meat",
  roastJoint: "roast beef joint meat",
  roastSlice: "slice of roast beef meat",
  steakSlice: "slice of steak meat",
  penne: "penne pasta",
  elbow: "elbow macaroni pasta",
  parsley: "chopped parsley herb",
  cucumber: "cucumber slice vegetable",
  tomato: "cherry tomato vegetable",
  tomatoHalf: "half cherry tomato",
  feta: "feta cheese cube",
  olive: "olive",
  marshmallow: "marshmallow sweet",
  banana: "banana slice fruit",
  brownie: "brownie cube dessert",
  pineapple: "pineapple chunk fruit",
  ginger: "pickled ginger sushi",
  lemon: "lemon slice fruit",
  ice: "ice chip",
} satisfies Record<Exclude<MorselName, "melon">, string>;

const TONES: Partial<Record<MorselName, string>> = { rice: "#f6f1e4", pea: "#6f9f35", corn: "#f6cb3e", chickpea: "#dcb473", pepper: "#c92a1a", olive: "#93a23f", penne: "#f4e2b4", elbow: "#f3b63e" };

for (const [key, label] of Object.entries(MORSELS) as [Exclude<MorselName, "melon">, string][])
  part(`piece-${kebab(key)}`, "food-pieces", `${label}, one piece`, async () => {
    const piece = cutMorsels(await loadSkins())[key].clone();
    const tone = TONES[key];
    if (tone) ((piece.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial).color.set(tone);
    return piece;
  });

const LEAF_LABELS = {
  lettuceA: "lettuce leaf",
  lettuceB: "lettuce leaf, second shape",
  lettuceC: "lettuce leaf, third shape",
  lolloA: "red lollo lettuce leaf",
  lolloB: "red lollo lettuce leaf, second shape",
  spinachA: "spinach leaf",
  spinachB: "spinach leaf, second shape",
  rocketA: "rocket arugula leaf",
  rocketB: "rocket arugula leaf, second shape",
  romaineA: "romaine lettuce leaf",
  romaineB: "romaine lettuce leaf, second shape",
  chard: "red chard leaf",
  curlyParsley: "curly parsley sprig",
  flatParsley: "flat parsley sprig",
  rosemary: "rosemary sprig herb",
} satisfies Record<LeafName, string>;

for (const [key, label] of Object.entries(LEAF_LABELS) as [LeafName, string][]) part(`leaf-${kebab(key)}`, "food-pieces", `${label} salad`, async () => (await loadLeaves())[key].clone());


for (const name of Object.keys(RECIPES) as RecipeName[])
  part(`pan-${kebab(name)}`, "pans", `steel buffet pan full of ${name.toLowerCase()} dish`, async (k) => {
    const full = RECIPES[name](await k.shop());
    full.group.userData.fill = full.fill;
    return full.group;
  });
for (const key of Object.keys(MEAT_BOWLS) as (keyof typeof MEAT_BOWLS)[])
  part(`bowl-of-${kebab(key)}`, "bowls", `bowl heaped with ${key} meat, the big eater's order`, async (k) => {
    const shop = await k.shop();
    return group((g) => g.add(shop.china.soupBowl.clone(), MEAT_BOWLS[key](shop.food)));
  });
for (const key of Object.keys(SIDES) as (keyof typeof SIDES)[]) part(`side-${kebab(key)}`, "bowls", `small helping of ${key} for a plate`, async (k) => SIDES[key](await k.food()));
for (const key of Object.keys(MEALS) as (keyof typeof MEALS)[])
  part(`meal-${kebab(key)}`, "bowls", `filled dinner plate, ${key} meal`, async (k) => {
    const shop = await k.shop();
    return plateful(shop, MEALS[key](shop.food));
  });


const served = (id: string, label: string, build: (shop: Shop) => Station, names: [dish: string, id: string, label: string][]) => {
  part(id, "counters", label, async (k) => {
    const station = build(await k.shop());
    const whole = station.group;
    whole.userData.fill = (amount: number) => Object.values(station.dishes).forEach((d) => d.fill(amount));
    return whole;
  });
  for (const [dish, dishId, dishLabelText] of names)
    part(dishId, id, dishLabelText, async (k) => {
      const found = build(await k.shop()).dishes[dish]!;
      found.group.rotation.set(0, 0, 0);
      found.group.userData.fill = found.fill;
      return found.group;
    });
};

served("filler-island", "whole filler island counter with rice potatoes pasta pizza bread", buildFillers, [
  ["Mac & Cheese", "mac-and-cheese-dish", "mac and cheese dish pasta"],
  ["Spaghetti", "spaghetti-dish", "spaghetti and meatballs dish pasta"],
  ["Pizza", "salami-pizza-board", "salami pizza on a wooden board"],
  ["Pizza 2", "rocket-pizza-board", "rocket basil pizza on a wooden board"],
  ["Bread basket", "bread-basket-dish", "bread basket on the buffet"],
  ["Baguettes", "baguettes-dish", "baguettes on the buffet bread"],
]);
served("salad-bar", "whole salad bar counter with greens olives dressings", buildSalad, []);
served("hot-bar", "whole hot food counter with chicken sausage prawns stir fry", buildHot, []);
served("carving-counter", "whole meat carving counter under copper heat lamps", buildCarving, [
  ["Prime Rib", "prime-rib-board", "prime rib on its board meat"],
  ["Roast Beef", "roast-beef-board", "carved roast beef with slices meat"],
  ["Roast Chicken", "roast-chicken-platter", "platter of whole roast chickens"],
  ["Smoked Chicken", "smoked-chicken-board", "board of smoked chickens"],
  ["Tomahawk Steak", "tomahawk-board", "board of tomahawk steaks"],
  ["Salmon Fillet", "salmon-fillet-slate", "salmon fillet on slate"],
  ["Prosciutto", "prosciutto-stand", "prosciutto ham at the counter"],
  ["Fried Chicken", "fried-chicken-platter", "platter heaped with fried chicken"],
  ["Smoked Sausage", "smoked-sausage-board", "board heaped with smoked sausages"],
  ["BBQ Ribs", "bbq-ribs-slate", "barbecue ribs on slate"],
  ["Sliced Ribeye", "sliced-ribeye-plate", "sliced ribeye steak"],
  ["Hickory Drumsticks", "hickory-drumsticks-slate", "hickory glazed chicken drumsticks"],
  ["Cheese", "cheese-board-dish", "cheese board on the buffet"],
]);
served("seafood-bar", "whole seafood on ice counter", buildSeafood, [
  ["Lobster", "lobsters-on-ice", "lobsters as laid on the seafood bar, without the ice (put ice-bed under them)"],
  ["King Crab", "king-crab-on-ice", "king crab legs as laid on the seafood bar, without the ice (put ice-bed under them)"],
  ["Brown Crab", "brown-crabs-on-ice", "crabs as laid on the seafood bar, without the ice (put ice-bed under them)"],
  ["Oysters", "oysters-on-ice", "oyster plates as laid on the seafood bar, without the ice (put ice-bed under them)"],
  ["Shrimp", "shrimp-heap", "heap of jumbo shrimp prawns seafood"],
  ["Cocktail sauce", "cocktail-sauce", "cocktail sauce bowl"],
  ["Chili sauce", "chili-sauce", "chili sauce bowl"],
  ["Garlic butter", "garlic-butter", "garlic butter bowl"],
  ["Tartare sauce", "tartare-sauce", "tartare sauce bowl"],
]);
served("sushi-bar", "whole sushi bar counter", buildSushi, [
  ["Sashimi", "sashimi-plates", "plates of sashimi raw fish"],
  ["Maki & Nigiri", "maki-slate", "slate of maki sushi rolls"],
  ["Salmon Nigiri", "salmon-nigiri-slate", "slate of salmon nigiri sushi"],
  ["Tuna Nigiri", "tuna-nigiri-slate", "slate of tuna nigiri sushi"],
  ["Toro", "toro-nigiri-slate", "slate of toro nigiri sushi"],
  ["Salmon Roe", "salmon-roe-row", "salmon roe sushi"],
  ["Ramen", "ramen-bowls", "bowls of ramen noodle soup"],
  ["Pickled ginger", "pickled-ginger-bowl", "bowl of pickled ginger"],
  ["Wasabi", "wasabi-bowl", "bowl of wasabi"],
]);
served("dessert-island", "whole dessert island with cakes chocolate fountain sweets", buildDessert, [
  ["Carrot Cake", "carrot-cake-stand", "carrot cake on a cake stand"],
  ["Strawberry Cake", "strawberry-cake-stand", "strawberry cake on a cake stand"],
  ["Chocolate Cake", "chocolate-cake-dish", "chocolate cake on the buffet"],
  ["Cheesecake", "cheesecake-dish", "cheesecake on the buffet"],
  ["Strawberries", "strawberries-bowl", "bowl of strawberries fruit"],
  ["Bananas", "banana-slices-bowl", "bowl of banana slices fruit"],
  ["Marshmallows", "marshmallows-bowl", "bowl of marshmallows"],
  ["Brownie bites", "brownies-bowl", "bowl of brownie bites"],
  ["Pineapple", "pineapple-bowl", "bowl of pineapple chunks fruit"],
  ["Macarons", "macaron-tower", "tower of french macarons cookies biscuits"],
  ["Donuts", "donuts-tray-dish", "tray of donuts"],
  ["Cake slices", "cake-slices-platter", "platter of cake slices"],
  ["Blueberry cake", "blueberry-cake-platter", "platter of blueberry cake"],
  ["Raspberry Pie", "raspberry-pie-platter", "platter of raspberry pies"],
  ["Fruit Salad", "fruit-salad-dish", "fruit salad on the buffet"],
  ["Skewers", "fruit-skewers-slate", "fruit skewers for the chocolate fountain"],
]);
part("plate-station", "counters", "plate station counter with stacked plates bowls and cutlery cups", async (k) => {
  const station = buildPlates(await k.shop());
  station.group.userData.piles = station.piles;
  return station.group;
});


const COUNTER = "counter-fittings";
part("buffet-counter", COUNTER, "empty buffet counter with a sneeze guard", (k) => counter(k.m, "Buffet counter", { w: 1.8, d: 0.95, body: k.m.oak, top: k.m.cream, guard: "front" }));
part("heat-lamp", COUNTER, "copper heat lamp on its drop", (k) => group((g) => void heatLamp(k.m, g, [0, 0.6, 0])));
part("dish-label", COUNTER, "dish name card label sign", (k) => dishLabel(k.m, "Fried Chicken"));
part("chocolate-fountain", COUNTER, "chocolate fountain dessert", (k) => chocolateFountain(k.m));
part("cake-stand", COUNTER, "china cake stand", (k) => cakeStand(k.m, 0.17, 0.1));
for (const kind of ["china", "wood", "slate", "steel"] as const) part(`platter-${kind}`, COUNTER, `${kind} platter serving board tray`, (k) => platter(k.m, 0.48, 0.34, kind));
part("steel-pan", COUNTER, "empty steel buffet gastro pan tray", (k) => steelPan(k.m, "Empty", GN.w, GN.d));
part("salad-dressing", COUNTER, "white crock of salad dressing with ladle and name", async (k) => {
  const shop = await k.shop();
  return group((g) => dressing(shop, g, [0, 0, 0], "Ranch", "#eee7d6", true));
});
part("sauce-bottle", COUNTER, "soy sauce bottle", (k) => group((g) => sauceBottle(k.m, g, [0, 0, 0], "#1c0d08")));
part("ice-bed", COUNTER, "bed of crushed ice", async (k) => iceBed(await k.shop(), 1.4, 0.65, 5));
part("garnish", COUNTER, "garnish of lettuce parsley tomatoes and lemon round a roast", async (k) => garnish(await k.food(), 0.48, 0.34, 3, 4));
part("skewer", COUNTER, "fruit and sweets skewer on a stick", async (k) => skewer(await k.food()));
part("crockery-shelf-stock", COUNTER, "stacks of clean plates bowls and napkins on the counter shelves", async (k) => {
  const shop = await k.shop();
  return group((g) => stock(shop, g, 1.42, [-1.3, 1.3], 4));
});
part("napkin", "crockery", "folded linen napkin", (k) => group((g) => void g.add(new THREE.Mesh(foldedNapkin(0.112, 0.215), k.m.linen))));

const CROCKERY = {
  plate: "dinner plate",
  smallPlate: "small plate",
  saucer: "tiny saucer plate",
  bowl: "bowl",
  darkBowl: "black bowl",
  soupBowl: "soup bowl",
} satisfies Record<CrockeryName, string>;
for (const [key, label] of Object.entries(CROCKERY) as [CrockeryName, string][]) {
  part(kebab(key), "crockery", `${label} china crockery`, (k) => k.china()[key].clone());
  part(`${kebab(key)}-stack`, "crockery", `stack of ${label}s crockery`, (k) => stacks(k.china(), key, [[0, 0, 14]]));
}
part("eaten-bowl", "crockery", "empty used bowl with dried gravy", (k) => eatenBowl(k.china()));
part("stacked-empty-bowls", "crockery", "columns of empty bowls the big eater finished", (k) => {
  const bowl = eatenBowl(k.china());
  const spots = Array.from({ length: 40 }, (_, i) => pose([(Math.floor(i / 10) % 2) * 0.17, (i % 10) * 0.0175, Math.floor(i / 20) * 0.18], [0, i, 0]));
  const many = flock(bowl, spots, "Empty bowls");
  many.userData.show = many.show;
  return many;
});
for (const key of ["fork", "spoon", "knife", "servingSpoon", "tongs"] as const) part(kebab(key), "cutlery", `${kebab(key).replace("-", " ")} cutlery utensil`, async (k) => (await k.ware())[key].clone());
part("serving-tongs-laid", "cutlery", "serving tongs lying on a pan", async (k) => {
  const ware = await k.ware();
  return group((g) => servingTool(ware, g, "tongs", [0, 0, 0], 1, dice(1)));
});


const HANDHELD = {
  fork: "fork with a bite of meat",
  knife: "chef's carving knife",
  carvingFork: "carving fork",
  tongs: "tongs held in a hand",
  ladle: "serving ladle",
  spatula: "spatula turner",
  brush: "dish washing brush",
  plate: "plate being washed",
  cloth: "cleaning cloth",
  clipboard: "waiter's order pad clipboard",
};
for (const [key, label] of Object.entries(HANDHELD) as [keyof typeof HANDHELD, string][])
  part(`hand-${kebab(key)}`, "hand-props", `${label}, held by the cast`, async (k) => handTools(k.m, await k.shop())[key]().object);
part("mobile-phone", "hand-props", "mobile phone", (k) => mobilePhone(k.m));
part("water-pitcher", "hand-props", "steel water pitcher jug", (k) => waterPitcher(k.m));
part("bank-card", "hand-props", "bank card payment", (k) => bankCard(k.m));
part("order-pen", "hand-props", "pen", (k) => orderPen(k.m));
for (const load of ["drinks", "dirty"] as const) part(`waiter-tray-${load}`, "hand-props", `waiter's round tray with ${load === "drinks" ? "glasses of drinks" : "dirty plates and bowls"}`, (k) => waiterTray(k.m, k.china(), load));


const DRINKS = "drinks";
const DRINK_LABELS = {
  coke: "cola can drink",
  pepsi: "blue cola can drink",
  dew: "green soda can drink",
  cokeMachine: "cola soda fountain machine dispenser",
  soda: "soda fountain machine dispenser",
  juice: "juice dispenser",
  espresso: "espresso coffee machine",
} satisfies Record<keyof typeof DRINK_PROPS, string>;
for (const [key, label] of Object.entries(DRINK_LABELS) as [keyof typeof DRINK_PROPS, string][]) part(key === "juice" ? "juice-dispenser-bare" : key === "soda" ? "soda-fountain" : kebab(key), DRINKS, label, () => DRINK_PROPS[key]());
part("lemon-lime-can", DRINKS, "lemon lime soda can drink", (k) => drawnCan(k.m, "sevenUp"));
part("orange-can", DRINKS, "orange soda can drink", (k) => drawnCan(k.m, "orange"));
part("orange-juice-bottle", DRINKS, "orange juice bottle drink", (k) => bottle(k.m, "orangeJuice", "#f09a1a", "#2f7d3a"));
part("water-bottle", DRINKS, "water bottle drink", (k) => bottle(k.m, "water", "#cfe4ea", "#2a6fb0", true));
for (const [color, text] of [["#f0951a", "Orange Juice"], ["#b3202c", "Cranberry"], ["#e6cf6a", "Lemonade"]] as const)
  part(`${kebab(text)}-dispenser`, DRINKS, `${text.toLowerCase()} drink dispenser with name tag`, async (k) => {
    const urn = await DRINK_PROPS.juice();
    fillJuice(k.m, urn, color, text);
    const tag = juiceTag(text);
    tag.position.set(0, 0.035, 0.265);
    tag.rotation.x = -0.3;
    return group((g) => g.add(urn, tag));
  });
part("coffee-urn", DRINKS, "steel coffee urn", (k) => coffeeUrn(k.m));
part("coffee-tag", DRINKS, "coffee name tag", () => coffeeTag("Coffee"));
part("glass", DRINKS, "empty drinking glass tumbler cup", (k) => tumbler(k.m));
part("glass-of-water", DRINKS, "glass of water", (k) => tumbler(k.m, { color: "#dfeaf0", level: 0.7, opacity: 0.3 }));
part("glass-of-juice", DRINKS, "glass of orange juice", (k) => tumbler(k.m, { color: "#f0951a", level: 0.7 }));
part("drinks-fridge", DRINKS, "glass door drinks fridge cooler full of cans and bottles", async (k) => cooler(k.m, await loadDrinks(k.m)));
part("drinks-wall", DRINKS, "whole drinks counter with fountains juice coffee fridge and menu board", async (k) => {
  const drinks = await buildDrinks(k.m, await loadDrinks(k.m));
  written(drinks.board, "drinks");
  return drinks.group;
});
part("menu-board", DRINKS, "menu board screen sign, show() changes its text", () => {
  const board = liveBoard(1.9, 0.8);
  written(board, "drinks");
  board.mesh.userData.show = board.show;
  return board.mesh;
});


const HALL_AREA = "hall";
part("hall-shell", HALL_AREA, "the whole room: floors walls windows doors ceiling columns", (k) => buildShell(k.m).group);
part("front-door", HALL_AREA, "glazed front door leaf entrance", (k) => glazedDoor(k.m, 1.1, 2.5, -1));
part("kitchen-door", HALL_AREA, "steel kitchen swing door with round window", (k) => swingDoor(k.m));
part("wooden-door", HALL_AREA, "wooden rest room door with handle and sign", (k) => group((g) => restRoomDoor(k.m, g)));
part("window", HALL_AREA, "black steel framed window", (k) => windowUnit(k.m, 2.9, 0.42, 3.35, 3));
part("column", HALL_AREA, "travertine column pillar", (k) => group((g) => column(k.m, g, COLUMNS[0]![0], COLUMNS[0]![1])));
part("slatted-ceiling", HALL_AREA, "timber slat ceiling with led lines", (k) => group((g) => slattedCeiling(k.m, g)));
part("wood-panelling", HALL_AREA, "walnut wainscot wall panelling", (k) => group((g) => wainscot(k.m, g)));
part("pass-counter", HALL_AREA, "wall with the pass window to the show kitchen, wall tiles", (k) => group((g) => passCounter(k.m, g)));
part("terrazzo-floor", HALL_AREA, "terrazzo floor slabs with brass joints", (k) => {
  const floor = group((g) => {
    let i = 0;
    for (let x = 0; x < 3.6; x += 1.2) for (let z = 0; z < 3.6; z += 1.2) stoneSlab(k.m.terrazzo, x, z, 1.2, 1.2, i++, g);
  });
  jointed(k.m.terrazzo);
  return floor;
});
part("parquet-floor", HALL_AREA, "herringbone parquet floor with brass edge", (k) =>
  group((g) => {
    box(3, 0.004, 3, k.m.parquet, [0, 0, 0], g);
    box(0.02, 0.006, 3, k.m.brass, [3, 0, 0], g);
  }),
);
part("door-mat", HALL_AREA, "rubber door mat", (k) => group((g) => slab(2.6, 0.012, 1.6, k.m.rubber, [0, 0, 0], g, 0.004)));
part("door-sill", HALL_AREA, "granite door sill threshold", (k) => group((g) => void box(3.8, 0.1, 0.36, k.m.granite, [0, 0, 0], g)));
part("exit-sign", HALL_AREA, "lit exit sign", () => createExitSign());
part("sprinkler", HALL_AREA, "ceiling sprinkler smoke detector disc", () => createSprinkler());
part("ceiling-speaker", HALL_AREA, "ceiling speaker disc", () => createCeilingSpeaker());
part("dome-camera", HALL_AREA, "cctv dome camera", () => createDomeCamera());


const DINING = "dining";
part("dining-room", DINING, "whole dining room: tables chairs booths lamps pictures plants", async (k) => (await buildFurniture(k.m, await k.ware())).group);
const FURNITURE_LABELS = {
  leatherChair: "leather dining chair seat",
  bentwoodChair: "bentwood cafe chair seat",
  tallPlant: "tall potted plant",
  leafPlant: "leafy potted plant",
  tinyPlant: "tiny potted plant on the table",
  palm: "indoor palm plant",
} satisfies Record<keyof typeof FURNITURE_PROPS, string>;
for (const [key, label] of Object.entries(FURNITURE_LABELS) as [keyof typeof FURNITURE_PROPS, string][]) part(kebab(key), DINING, label, () => FURNITURE_PROPS[key]());
part("table", DINING, "square walnut pedestal dining table", (k) => pedestalTable(k.m));
part("booth-table", DINING, "walnut booth table", (k) => group((g) => boothTable(k.m, g, 0, 0)));
part("booth-bench-green", DINING, "green leather booth bench seat sofa", (k) => bench(k.m, 1.5, k.m.green));
part("booth-bench-orange", DINING, "terracotta leather booth bench seat sofa", (k) => bench(k.m, 1.5, k.m.terracotta));
part("waiting-bench", DINING, "tan leather waiting bench sofa", (k) => bench(k.m, 2.2, k.m.tan, 0.95));
part("pendant-lamp", DINING, "brass pendant ceiling lamp light", (k) => pendant(k.m));
part("wall-lamp", DINING, "brass wall lamp with shade and its light", (k) => pair((still, live) => wallLamp(k.m, still, live, 0)));
for (let i = 0; i < 4; i++) part(`picture-${i + 1}`, DINING, "framed wall picture art print painting", (k) => picture(k.m, [0, 0, 0], i));
part("condiments", DINING, "salt pepper and napkin holder on the table", (k) => cruet(k.m));
part("table-setting", DINING, "place setting: napkin fork knife spoon", async (k) => placeSetting(k.m, await k.ware()));
part("palm-pot", DINING, "china plant pot with a palm", async (k) => {
  const palm = await FURNITURE_PROPS.palm();
  return group((g) => {
    palmPot(k.m.blackChina, g, 0, 0);
    place(palm, g, [0, 0.42, 0]);
  });
});
part("planter-box", DINING, "oak planter box with stone top and plants", async (k) => {
  const [a, b] = await Promise.all([FURNITURE_PROPS.tallPlant(), FURNITURE_PROPS.leafPlant()]);
  return group((g) => {
    planter(k.m, g, [0, 0, 0]);
    for (let i = 0; i < 4; i++) place(i % 2 ? a : b, g, [0, 0.84, -0.95 + i * 0.63], i * 2, i % 2 ? 0.52 : 0.72);
  });
});


const ENTRANCE = "entrance";
part("entrance-area", ENTRANCE, "whole front desk area: desk till price board brand wall ropes waiting corner", async (k) => {
  const entrance = await buildEntrance(k.m);
  written(entrance.price, "price");
  return entrance.group;
});
part("front-desk", ENTRANCE, "cashier front desk counter with till bell and vase", (k) => frontDesk(k.m));
part("cash-register", ENTRANCE, "till point of sale cash register", async (k) => (await frontDesk(k.m)).getObjectByName("Till")!);
part("service-bell", ENTRANCE, "desk service bell", () => createServiceBell().group);
part("brand-wall", ENTRANCE, "slatted brand wall with the restaurant name and price board", (k) => pair((still, live) => written(brandWall(k.m, still, live), "price")));
part("price-board", ENTRANCE, "price board screen sign, show() changes its text", () => {
  const board = liveBoard(1.5, 1.0);
  written(board, "price");
  board.mesh.userData.show = board.show;
  return board.mesh;
});
part("waiting-corner", ENTRANCE, "waiting corner bench side table and plants", async (k) => {
  const plant = await ENTRANCE_PLANT();
  return pair((still, live) => waitingCorner(k.m, still, live, plant));
});
part("banana-plant", ENTRANCE, "big banana leaf plant", () => ENTRANCE_PLANT());
part("rope-line", ENTRANCE, "brass queue posts with red velvet rope barrier", (k) => ropeLine(k.m, [[0, 0], [1.4, 0], [2.8, 0]]));
const GAGS: [name: string, id: string, label: string][] = [
  ["Meat rope", "meat-rope", "long velvet rope barrier before the meat counter"],
  ["Aisle rope", "aisle-rope", "short rope barrier across an aisle"],
  ["Meat cage", "meat-cage", "locked glass cage over the meat"],
  ["Meat trolley", "meat-trolley", "serving trolley cart"],
  ["Weigh scale", "weigh-scale", "weighing scale for guests"],
  ["Sign stand", "sign-stand", "standing sign frame"],
  ["Table timer", "table-timer", "table countdown timer"],
  ["Banned wall", "banned-wall", "banned for life photo wall portraits"],
  ["Sample tray", "sample-tray", "free sample tray with little cups"],
];
for (const [name, id, label] of GAGS)
  part(id, ENTRANCE, label, async (k) => {
    const gag = (await buildGags(k.m, new Set([name])))[name]!;
    const board = standBoard(gag, name);
    if (board) written(board, board.name);
    return shown(gag);
  });


const KITCHEN_AREA = "kitchen";
part("show-kitchen", KITCHEN_AREA, "whole kitchen: cookline, dish pit, prep and cold store", async (k) => {
  const built = await buildKitchen(await k.shop());
  return animated(built.group, built.update);
});
part("kitchen-room", KITCHEN_AREA, "kitchen floor tiled walls ceiling and light panels", (k) => group((g) => kitchenShell(k.m, g)));
const KITCHEN_LABELS = {
  line: "cooking range line with steel cabinets",
  stove: "stove cooker hob",
  fryer: "deep fryer",
  fridge: "steel fridge refrigerator",
  shelving: "kitchen shelving rack",
  sink: "kitchen sink",
  stockpot: "stock pot",
  pot: "black cooking pot",
  knife: "kitchen knife",
} satisfies Record<keyof typeof KITCHEN_PROPS, string>;
for (const [key, label] of Object.entries(KITCHEN_LABELS) as [keyof typeof KITCHEN_PROPS, string][]) part(key === "knife" ? "kitchen-knife" : key === "line" ? "cooking-line" : kebab(key), KITCHEN_AREA, label, (k) => KITCHEN_PROPS[key](k.m));
part("pass-shelf", KITCHEN_AREA, "steel pass shelf with brass rail", (k) => group((g) => passShelf(k.m, g)));
part("line-bench", KITCHEN_AREA, "steel cooking bench with cupboard doors", (k) => group((g) => lineBench(k.m, g, 0, 1.6)));
part("work-table", KITCHEN_AREA, "steel work table", (k) => group((g) => steelTopAt(g, k.m.steel, 0, 0, 2.6)));
part("char-grill", KITCHEN_AREA, "char grill with coals fire flames and meat on it", async (k) => {
  const food = await k.food();
  let flames: ReturnType<typeof charGrill>["flames"] = [];
  const out = pair((still, live) => (flames = charGrill(k.m, food, still, live).flames));
  return animated(out, (t) => flames.forEach((f) => f.update(t)));
});
part("skillet", KITCHEN_AREA, "black frying pan skillet", (k) => pair((still, live) => void skillet(k.m, still, live, 0, 0)));
part("griddle", KITCHEN_AREA, "flat griddle with ribs and chicken", async (k) => {
  const food = await k.food();
  return pair((still, live) => griddle(k.m, food, still, live));
});
part("rotisserie", KITCHEN_AREA, "chicken rotisserie oven with turning spits", async (k) => {
  const food = await k.food();
  let spits: THREE.Group[] = [];
  const out = pair((still, live) => (spits = rotisserie(k.m, food, still, live)));
  return animated(out, (t) => spits.forEach((s, i) => (s.rotation.x = t * 0.7 + i * 1.3)));
});
part("extractor-hood", KITCHEN_AREA, "extractor hood with filters and lamps", (k) => group((g) => extractorHood(k.m, g)));
part("cold-room", KITCHEN_AREA, "walk in cold store door", (k) => group((g) => coldRoom(k.m, g)));
part("utensil-shelf", KITCHEN_AREA, "steel wall shelf with tool rail", (k) => group((g) => utensilShelf(k.m, g)));
for (const [key, label] of [["ladle", "hanging ladle"], ["turner", "hanging turner spatula"], ["whisk", "whisk"], ["skimmer", "skimmer strainer"], ["pan", "hanging frying pan"]] as const)
  part(`kitchen-${kebab(key)}`, KITCHEN_AREA, `${label} kitchen tool`, (k) => kitchenTools(k.m)[key]());
part("spice-tub", KITCHEN_AREA, "spice tub", (k) => group((g) => spiceTub(k.m, g, 0, k.m.red)));
part("pan-stack", KITCHEN_AREA, "stack of steel trays pans", (k) => group((g) => panStack(k.m, g, dice(31), 0, 8)));
part("squeeze-bottle", KITCHEN_AREA, "squeeze bottle of sauce", () => group((g) => sauceTube(g, 0, 0, "#8d1a12")));
part("order-rails", KITCHEN_AREA, "rails of order slips tickets", (k) => group((g) => orderRails(k.m, g, dice(31))));
part("oven", KITCHEN_AREA, "stacked double oven, microwave style", (k) => group((g) => doubleOven(k.m, g, 0)));
part("floor-mat", KITCHEN_AREA, "kitchen anti fatigue floor mat", (k) => group((g) => floorMat(k.m, g, kitchenMat(), 0)));
part("floor-drain", KITCHEN_AREA, "floor drain grate", (k) => group((g) => floorDrain(k.m, g, 0)));
part("crate", KITCHEN_AREA, "plastic crate", (k) => group((g) => crate(g, 0, 0, 0, k.m.rubber)));
part("tray-rack", KITCHEN_AREA, "rolling tray rack trolley", (k) => group((g) => trayRack(k.m, g, 0, 0)));
part("wheelie-bin", KITCHEN_AREA, "tall kitchen bin", (k) => group((g) => wheelieBin(g, 0, 0, k.m.roofUnit)));
part("ingredient-bin", KITCHEN_AREA, "white ingredient bin tub", (k) => group((g) => ingredientBin(k.m, g, 0)));
part("cutting-board", KITCHEN_AREA, "oak cutting board", (k) => group((g) => slab(0.5, 0.03, 0.34, k.m.oak, [0, 0, 0], g, 0.006)));

const BACK = "back-kitchen";
const paint = (color: string, roughness = 0.5, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
part("back-kitchen-room", BACK, "whole dish pit, prep table and dry store", async (k) => dressBackKitchen(await k.shop()));
part("steel-bench", BACK, "steel dish pit bench", (k) => group((g) => pitBench(k.m, g, [0, 0], 1.35, 0.78, true)));
const dishRack = () => prop("models/kitchen/dish-rack.glb", { long: 0.5 });
part("dish-rack", BACK, "dishwasher rack with plates", dishRack);
part("dishwasher", BACK, "hood dishwasher machine", async (k) => dishMachine(k.m, await dishRack()));
part("bus-tub", BACK, "plastic bus tub for dirty cutlery", (k) => group((g) => busTub(g, [0, 0, 0], k.m.blackMatte)));
part("spray-arm", BACK, "pre rinse spray arm tap over the sink", (k) => group((g) => sprayArm(k.m, g)));
part("pit-pans", BACK, "stack of clean steel pans", (k) => group((g) => pitPans(k.m, g, dice(77), [0, 0, 0], 9)));
part("glass-rack", BACK, "rack of clean glasses", (k) => group((g) => glassRack(k.m, g, paint("#2f6ea3"), [0, 0, 0])));
part("supply-pipe", BACK, "copper water pipe with valve", (k) => group((g) => supplyPipe(k.m, g, 0, 1.14, k.m.red)));
part("air-duct", BACK, "galvanised air duct with grilles and sprinkler pipe", (k) => group((g) => airDuct(k.m, g, paint("#a3a7a9", 0.42, 0.75))));
for (const [key, label] of [["handWash", "wash your hands notice sign"], ["shiftRota", "staff shift rota notice"]] as const)
  part(`notice-${kebab(key)}`, BACK, label, () => group((g) => notice(g, NOTICES[key].w, NOTICES[key].h, [0, 0, 0], 0, NOTICES[key].opts)));
part("wall-fuse-box", BACK, "steel wall box", (k) =>
  group((g) => {
    slab(0.5, 0.7, 0.14, k.m.applianceSteel, [0, 0, 0], g, 0.006);
    slab(0.02, 0.1, 0.02, k.m.blackMatte, [0.19, 0.3, 0.08], g, 0.003);
  }),
);
part("prep-bowl", BACK, "steel bowl of cut tomatoes on the prep table", async (k) => {
  const food = await k.food();
  return pair((still, live) => prepBowl(k.m, food, still, live, 0, 0, 0.19, "#8f1d10", [{ food: food.cut.tomato, n: 110, tilt: 1.5, deep: 0.012 }]));
});
part("pan-trolley", BACK, "trolley with five full pans", async (k) => {
  const shop = await k.shop();
  return pair((still, live) => panTrolley(shop, still, live));
});
part("carton", BACK, "cardboard box carton", () => group((g) => carton(g, paint("#a88257", 0.9), paint("#c9a779", 0.4), 0, 0, 0, [0.55, 0.34, 0.4])));
part("food-tin", BACK, "tin can of tomatoes", (k) => group((g) => tin(k.m, g, 0, 0, 0, paint("#a92a1a", 0.35))));
part("flour-sack", BACK, "sack of flour", () => group((g) => flourSack(g, dice(77), paint("#d9cdb4", 0.95), 0)));
part("lined-bin", BACK, "waste bin with liner", (k) => group((g) => linedBin(k.m, g, 0, 0, paint("#6f7476", 0.6))));
part("mop-bucket", BACK, "yellow mop bucket with mop", (k) => group((g) => mopBucket(k.m, g, paint("#e0b31c", 0.45))));
part("wet-floor-sign", BACK, "wet floor caution sign", () => pair((still, live) => wetFloorSign(still, live, paint("#e0b31c", 0.45))));


const PEOPLE = "people";
const WHO: Record<string, string> = {
  bigEater: "the big eater, a very fat guest",
  headChef: "head chef with tall white hat",
  chefWoman: "woman chef in whites",
  chefYoung: "young chef in whites",
  chefAsian: "asian chef in whites",
  chefBlack: "black chef in whites",
  dishwasher: "dishwasher with blue gloves",
  waiter: "waiter in waistcoat uniform",
  waiterTwo: "second waiter in waistcoat uniform",
  waitress: "waitress in waistcoat uniform",
  cashier: "cashier in waistcoat uniform",
  busser: "busser clearing tables",
  guard: "security guard",
  owner: "restaurant owner in a suit",
  manager: "manager in a suit",
};
for (const who of new Set([...Object.keys(DRESSED), ...ROSTER.map((r) => r.who)])) {
  const guest = `${/Female/.test(who) ? "woman" : "man"}${/Child/.test(who) ? " child" : ""} guest`;
  part(`person-${kebab(who)}`, PEOPLE, `${WHO[who] ?? guest}, rigged person`, (k) => dress(k.m, who));
}
part("chef-uniform", "costumes", "chef's white uniform with tall hat and neckerchief; chefUniform(null, head, hat) puts any Rocketbox head on it: a name from this cast (install its person-* part) or the path of a film's own model", (k) => chefUniform(k.m));
part("chef-hat", "costumes", "chef's tall white hat toque; putOnToque(null, person, tall) puts it on any loaded person", (k) => toque(k.m, 0.24));
part("chef-hat-short", "costumes", "chef's short white hat toque", (k) => toque(k.m, 0.13));
part("neckerchief", "costumes", "cook's white neck scarf", async (k) => {
  const person = await dress(k.m, "Male_Adult_05");
  neckerchief(k.m, person);
  return person.getObjectByName("Neckerchief")!;
});


const [heroX, heroZ] = HERO_TABLE.at;
const ACT_ROOM = {
  seats: [
    { id: "heroa", at: [heroX + 0.78, heroZ] as [number, number], yaw: -Math.PI / 2, kind: "chair" as const, table: "hero" },
    { id: "r1a", at: [10.56, 1.5] as [number, number], yaw: -Math.PI / 2, kind: "chair" as const, table: "r1" },
    { id: "r1b", at: [9.24, 1.5] as [number, number], yaw: Math.PI / 2, kind: "chair" as const, table: "r1" },
  ],
  tables: [
    { id: "hero", at: [heroX, heroZ] as [number, number], w: 0.8, d: 1.6 },
    { id: "r1", at: [9.9, 1.5] as [number, number], w: 0.8, d: 0.8 },
  ],
};
const act = (id: string, label: string, casting: (r: Role) => boolean) =>
  part(id, "acts", `${label}; moves with userData.update(t)`, async (k) => {
    const cast = await buildCast(await k.shop(), ACT_ROOM, { only: casting });
    const g = group((g) => void g.add(cast.group));
    const taken = ACT_ROOM.seats.filter((s) => ROSTER.some((r) => casting(r) && r.seat === s.id));
    if (taken.length) {
      const chair = await FURNITURE_PROPS.leatherChair();
      g.add(flock(chair, taken.map((s) => (s.id === "heroa" ? pose([heroX + 0.8, 0, heroZ], [0, s.yaw, 0], [1.42, 1, 1.12]) : pose([s.at[0], 0, s.at[1]], [0, s.yaw, 0]))), "Chairs"));
      const spots = ACT_ROOM.tables.filter((t) => taken.some((s) => s.table === t.id)).flatMap((t) => (t.d > 1 ? [-0.4, 0.4] : [0]).map((dz) => pose([t.at[0], 0, t.at[1] + dz])));
      g.add(flock(pedestalTable(k.m), spots, "Tables"));
    }
    return animated(g, (t) => {
      g.remove(cast.group);
      cast.group.updateMatrixWorld(true);
      cast.update(t);
      g.add(cast.group);
      g.updateWorldMatrix(true, true);
    });
  });
const named = (...ids: string[]) => (r: Role) => ids.includes(r.id ?? r.seat ?? "");
act("act-big-eater-eating", "the big eater feasting at his table", named(HERO));
act("act-guests-eating-and-chatting", "two guests at a table, one laughing and talking, one eating", named("r1a", "r1b"));
act("act-chef-carving", "chef carving meat with knife and fork", named("carver"));
act("act-chef-using-tongs", "chef picking food up with tongs", named("seafood chef"));
act("act-chef-slicing-sushi", "chef slicing sushi with a knife", named("sushi chef"));
act("act-chef-grilling", "cook turning food on the grill", named("grill cook"));
act("act-chef-cooking-at-stove", "cook working a pan with a spatula", named("stove cook"));
act("act-head-chef-plating", "head chef plating with tongs", named("head chef"));
act("act-dishwasher-scrubbing", "dishwasher scrubbing plates", named("dishwasher"));
act("act-server-serving-food", "server dishing food onto a plate, set a counter in front", (r) => r.who === "Male_Adult_14" && r.crew === "hot");
act("act-guest-carrying-plate", "guest walking with a full plate", named("plate walker"));
act("act-waiter-carrying-tray", "waiter walking with a drinks tray", named("drinks waiter"));
act("act-guest-filling-drink", "guest filling a glass at a tap", (r) => r.who === "Male_Adult_12" && r.crew === "drinks");
act("act-cashier-taking-payment", "cashier at the till and a guest paying", named("cashier", "payer"));
act("act-busser-wiping-table", "busser wiping a table", named("busser"));
act("act-waiter-pouring-water", "waiter pouring water", named("water server"));
act("act-manager-inspecting", "manager standing and looking someone over", named("manager"));
act("act-owner-worried", "angry worried restaurant owner", named("owner"));
act("act-guard-on-watch", "security guard keeping watch", named("guard"));
act("act-guest-using-phone", "guest waiting and looking at a phone", (r) => r.who === "Male_Adult_10" && !r.seat);


const STREET_AREA = "street";
const SKY = "hdri/kloofendal_48d_partly_cloudy_puresky_4k.hdr";
part("street", STREET_AREA, "whole street block: the restaurant building, road, traffic, buildings, skyline", async (k) => {
  const built = await buildStreet(k.m);
  return animated(built.group, built.update);
});
const looks = () => WINDOW_LOOKS.map(flatWindow);
part("restaurant-building", STREET_AREA, "the big brick corner building with awning, signs, water tower", (k) => facade(k.m, looks()));
for (const look of WINDOW_LOOKS)
  part(`flat-window-${kebab(look)}`, STREET_AREA, `apartment window with stone sill, ${look}`, (k) => group((g) => flatWindowUnit(k.m, g, flatWindow(look), dice(31), 0, 0)));
part("door-canopy", STREET_AREA, "entrance awning canopy with lights and name sign", (k) => group((g) => void g.add(doorCanopy(k.m, g))));
part("buffet-sign", STREET_AREA, "all you can eat buffet lit sign", (k) => group((g) => void g.add(buffetBand(k.m, g))));
part("corner-sign", STREET_AREA, "restaurant name sign on the corner", (k) => group((g) => void g.add(cornerSign(k.m, g))));
WINDOW_DECALS.forEach(([, text], i) => part(`window-decal-${i + 1}`, STREET_AREA, `window lettering "${text}"`, () => windowDecal(text)));
part("roof-unit", STREET_AREA, "rooftop air conditioning unit", (k) => roofUnit(k.m, 2.6));
part("water-tower", STREET_AREA, "rooftop timber water tank tower", (k) => waterTank(k.m));
part("roof-stair-house", STREET_AREA, "rooftop stair house", (k) => group((g) => stairHouse(k.m, g, [0, 0, 0])));
part("street-sign", STREET_AREA, "street name sign pole", (k) => streetSign(k.m, ["W 24 St", "7 Av"]));
const STREET_LABELS = {
  busStop: "bus stop shelter",
  bench: "street bench",
  bin: "street litter bin",
  hydrant: "fire hydrant",
  signal: "traffic light signal",
  lamp: "street lamp post light pole",
  treeBig: "big garden tree",
  treeMid: "medium garden tree",
  manhole: "manhole cover",
} satisfies Record<keyof typeof STREET_PROPS, string>;
for (const [key, label] of Object.entries(STREET_LABELS) as [keyof typeof STREET_PROPS, string][]) part(key === "bench" ? "street-bench" : key === "bin" ? "street-bin" : kebab(key), STREET_AREA, label, () => STREET_PROPS[key]());
part("street-tree", STREET_AREA, "tall street tree", async () => streetTree(await STREET_PROPS.treeBig(), 1.5));
part("street-tree-small", STREET_AREA, "smaller street tree", async () => streetTree(await STREET_PROPS.treeMid(), 1.8));
part("tree-pit", STREET_AREA, "tree pit in the pavement", (k) => treePit(k.m));

const stripes = async (k: Kit, lay: (paint: ReturnType<typeof roadPaint>) => void, color: string, w: number, d: number) => {
  const stones = await new THREE.TextureLoader().loadAsync(asset("textures/asphalt_04/asphalt_04_disp_1k.jpg"));
  stones.wrapS = stones.wrapT = THREE.RepeatWrapping;
  stones.anisotropy = 8;
  const marks = roadPaint("road paint", color, k.m.asphalt, stones);
  lay(marks);
  return group((g) => {
    box(w, 0.05, d, k.m.asphalt, [-w / 2, -0.056, -d / 2], g);
    g.add(marks.mesh());
  });
};
part("road-crosswalk", STREET_AREA, "zebra crosswalk road marking on asphalt", (k) => stripes(k, (p) => {
  for (let i = 0; i < 9; i++) p.add(0, (i - 4) * 1.19, 2.6, 0.55, 0);
}, "#cfccc1", 3.6, 11.4), ["asphalt"]);
part("road-stop-line", STREET_AREA, "stop line road marking on asphalt", (k) => stripes(k, (p) => p.add(0, 0, 0.4, 5.1, 0), "#cfccc1", 1.4, 5.6), ["asphalt"]);
part("road-double-yellow-line", STREET_AREA, "double yellow centre line road marking on asphalt", (k) => stripes(k, (p) => {
  for (const o of [-0.1, 0.1]) p.add(0, o, 8, 0.09, 0);
}, "#c0912a", 8.4, 1.4), ["asphalt"]);
part("road", STREET_AREA, "plain asphalt road slab", (k) => group((g) => void box(4, 0.1, 4, k.m.asphalt, [0, 0, 0], g)));
part("pavement-kerb", STREET_AREA, "pavement slab with kerb stone", (k) =>
  group((g) => {
    box(4, 0.3, 3, k.m.paving, [0, 0, 0], g);
    box(4, 0.16, 0.17, k.m.kerb, [0, 0.15, 2.85], g);
  }),
);

const CARS = "vehicles";
for (const colour of ["silver", "navy", "red", "white"] as const)
  part(`car-sedan-${colour}`, CARS, `${colour} sedan car`, async () => {
    const car = paintedSedan(await BARE_CARS.sedan(), colour);
    return car.body.add(underCar(car.length));
  });
for (const colour of ["green", "pearl", "graphite"] as const)
  part(`car-suv-${colour}`, CARS, `${colour} suv car`, async () => {
    const car = paintedSuv(await BARE_CARS.suv(), colour);
    return car.body.add(underCar(car.length));
  });
for (const [key, id, label] of [["taxi", "car-taxi", "yellow taxi cab car"], ["bus", "city-bus", "city bus"]] as const)
  part(id, CARS, label, async () => {
    const car = await BARE_CARS[key]();
    return car.body.add(underCar(car.length));
  });
part("car-shadow", CARS, "soft shade under a parked car", () => underCar(4.9));

const BUILDING_AREA = "buildings";
const KIT_LABEL = { b: "brownstone town house", d: "downtown office block tower", c: "midtown commercial building" } as const;
for (const kit of ["b", "d", "c"] as const)
  BUILDINGS[kit].forEach((name, i) => part(`building-${kebab(name)}`, BUILDING_AREA, `${KIT_LABEL[kit]} ${name.replace(/_/g, " ")}`, async (k) => (await building(k.m, looks(), kit, i)).model));
part("skyscraper", BUILDING_AREA, "skyscraper tower skyline", () => TOWERS.skyscraper());
part("office-tower", BUILDING_AREA, "glass office tower skyline", () => TOWERS.office());


const LIGHT = "light";
part("sky", LIGHT, "partly cloudy blue sky and sunlight hdri (userData.environment)", async (k) => {
  const sky = await loadSky(k.renderer, asset(SKY), { backdrop: "none", sun: "key", rotationDeg: -33, keepEquirect: true });
  const out = new THREE.Group();
  const scene = new THREE.Scene();
  sky.apply(scene);
  out.userData.environment = { map: sky.env, rotation: scene.environmentRotation.clone(), intensity: 1, exposure: LIGHTS.keys![0]!.exposure, background: sky.equirect, backgroundIntensity: 1.7 };
  return out;
});
const MOODS = { street: LIGHT_SECONDS.street, hall: LIGHT_SECONDS.hall, kitchen: LIGHT_SECONDS.kitchen };
for (const [mood, seconds] of Object.entries(MOODS))
  part(`light-${mood}`, LIGHT, `${mood} light setup: sun and lamps of the delivered look`, () => {
    RectAreaLightUniformsLib.init();
    const scene = new THREE.Scene();
    const rig = createLightingRig(scene, LIGHTING);
    const spec = lightsAt(LIGHTS, seconds);
    applyLightingRig(rig, spec);
    const out = new THREE.Group();
    const lit = scene.children.filter((o) => !(o instanceof THREE.Light) || (o.intensity > 0 && o !== rig.hemisphere && o !== rig.ambient));
    if (lit.length) out.add(...lit);
    out.userData.spec = spec;
    return Promise.resolve(out);
  });
part("steam", LIGHT, "rising food steam particles", () => {
  const out = new THREE.Group();
  const puffs = steamOver(out, [[-0.2, 0, 0], [0.2, 0, 0]]);
  return animated(out, (t, camera) => camera && puffs.forEach((p) => p.update(t, camera)));
});
part("walking-shade", LIGHT, "soft round contact shade under feet and bowls", () => {
  const spots = softSpots(1, "Shade");
  spots.set(0, [0, 0, 0], 0.75, 0.75, 0, 0.6);
  return spots.mesh;
});
part("counter-toe-light", LIGHT, "warm strip light on the floor round a counter", () => group((g) => toeGlow(g, 2.4, 1.1)));
part("table-light-pool", LIGHT, "round pool of lamplight on a table", () => group((g) => poolOn(g, "Lamplight", 0.75, [{ at: [0, 0, 0], w: 0.9, d: 0.9 }], "#ffd9ab")));
part("wall-light-wash", LIGHT, "shelf light washing down a wall", () => group((g) => glowOn(g, "Shelf light", "fall", 2.4, [new THREE.Matrix4().makeScale(2.55, 0.34, 1)])));
