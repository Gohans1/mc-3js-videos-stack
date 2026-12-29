import type { WorldPart } from "../types";
import { Stage } from "./area";
import { cornerPart, CORNERS } from "./corners";
import type { Kit } from "./kit";
import { car, type CarKind, model, scannedBag, truckChassis } from "./models";
import { airliner } from "./things/aircraft";
import { baggageCart, chock, cone, uldContainer, uldDolly } from "./things/carts";
import { bagWrapper, floorScale } from "./things/bag-wrap";
import { boardingPass, customsBench, eGate, eGateCabinet, passport, passportBooth } from "./things/border";
import { belt, holdScanner } from "./things/conveyor";
import { groundStation, siteTrailer } from "./things/dish";
import { fireExtinguisher, serviceDoor } from "./things/building";
import * as C from "./things/clutter";
import * as E from "./things/emergency";
import { headset, pilotSeat } from "./things/flightdeck";
import { cartonStack, goldBar, loadedPallet, pallet, racking, valuablesCrate, woodCrate } from "./things/goods";
import { bottle, trolleyFront } from "./things/galley";
import { cargoNet } from "./things/hold";
import { breathingSet, fireHelmet, foamDrum, hoseRoll, readyBoots, turnoutCoat } from "./things/firegear";
import { mainDeckContainer, nettedPallet } from "./things/freighter";
import { sofa, vendingMachine, waterCooler } from "./things/breakroom";
import { chafingDish, coffeeMachine, fruitBowl, juiceJar, wineCooler } from "./things/buffet";
import { barStool, diningChair, loopChair, tubChair } from "./things/lounge-seats";
import { bassinet, bikeBox, golfBag, guitarCase, oversizeCounter, skiBag, stroller } from "./things/oversize";
import { house } from "./things/house";
import { BAGS, bag, openCase, padlock } from "./things/luggage";
import { binders, deskLamp, deskPhone, filingCabinet, keyboard, monitor, mug, workDesk } from "./things/office";
import * as P from "./things/props";
import { beltLoader, containerLoader, controlTower, groundPower, lightMast, marshallingWands, pushbackTug, towbar } from "./things/ramp";
import { screenBay, screenBezel, bench } from "./things/seat";
import { bodyScanner, bottleBin, metalDetector, operatorDesk, rollerBed, stanchion, steelTable, taskChair, tray, trayStack, xray } from "./things/security";
import { foldedQuilt, pillow } from "./things/bedding";
import { DOMESTIC_FIRST, PREMIUM, recliners, trayMeal } from "./things/recliner";
import type { Show } from "./things/screens";
import { laidTable, pod, POD, type SeatMode, suite, SUITE } from "./things/suites";
import { simulator } from "./things/simulator";
import { bagSizer, beamSeats, checkinDesk, kiosk, trolley } from "./things/terminal";
import { truckBody } from "./things/truck";
import { edgeLamp, taxiSign, windsock } from "./things/airfield";
import { binoculars } from "./areas/tower";
import { makePerson, ROLES, type RoleName } from "./people";
import * as V from "./things/vehicles";
import { workingDog } from "./things/dog";
import { defibrillator, escalator, liftDoors, movingWalk, waterFountain } from "./things/walkways";
import { platform, toolChest } from "./things/workshop";
import { wetFloor } from "./areas/restroom";

export const PARTS: Record<string, WorldPart> = {};

const staged = (id: string, area: string, label: string, set: (stage: Stage) => void | Promise<void>) => {
  PARTS[id] = {
    label,
    area,
    async load(renderer) {
      const stage = new Stage();
      await set(stage);
      const { group, update } = await stage.finish(renderer, { name: id, room: { min: [0, 0, 0], max: [1, 1, 1] }, eye: [0, 0, 0], exposure: 1, outside: {} }, { baked: false });
      update(0);
      group.userData.update = update;
      return group;
    },
  };
};
const drawn = (id: string, area: string, label: string, draw: (k: Kit) => void) => staged(id, area, label, (stage) => draw(stage.kit));
const loaded = (id: string, area: string, label: string, file: string, height: number) =>
  staged(id, area, label, async (stage) => void stage.add(await model(file, height)));

for (const [i, spec] of BAGS.entries())
  drawn(`bag-${i + 1}`, "luggage", `Bag ${i + 1}: ${spec.kind}, ${Math.round(spec.size[1] * 100)} cm tall`, (k) => bag(k, { ...spec, seed: i + 1 }));
staged("suitcase-open", "luggage", "Packed suitcase lying open; turn its child \"Case lid\" about x, 0 is shut", (stage) => void openCase(stage, BAGS[0]!, [0, 0, 0]));
for (const [kind, label] of [
  ["hard", "Hard-shell suitcase"],
  ["soft-large", "Large soft suitcase"],
  ["soft-cabin", "Soft cabin case"],
  ["soft-small", "Small soft bag"],
  ["shoulder", "Shoulder bag"],
  ["hand", "Leather tote"],
] as const)
  staged(`bag-${kind}-close`, "luggage", `${label}, scanned, shut, for close-ups`, async (stage) => void stage.add(await scannedBag(kind)));
drawn("water-bottle", "hand props", "Plastic water bottle, 24 cm", (k) => bottle(k, 0, 0, 0, 0.24));
drawn("newspaper", "hand props", "Folded broadsheet, invented masthead", P.newspaper);
drawn("padlock", "luggage", "Small luggage padlock", (k) => padlock(k));
drawn("padlock-open", "luggage", "Small luggage padlock, shackle up", (k) => padlock(k, undefined, true));

drawn("key-ring", "hand props", "Ring of seven keys with a tag", (k) => P.keyRing(k));
drawn("tracker", "hand props", "Coin-sized luggage tracker", P.tracker);
staged("phone", "hand props", "Phone lying flat, a live map on its screen", (stage) => void P.phone(stage, [0, 0, 0]));
drawn("cash-bundle", "hand props", "Banded bundle of banknotes, invented design", (k) => P.cashBundle(k));
drawn("cash-bundle-ink", "hand props", "The same bundle stained by security ink", (k) => P.cashBundle(k, 1, true));
drawn("gold-bar", "hand props", "Kilogram gold bar, 117 x 51 x 9 mm", goldBar);
drawn("badge", "hand props", "Staff ID card in its holder with a clip, lying flat", P.badge);
drawn("agent-badge", "hand props", "Federal agent's shield and card in an open wallet, invented seal", P.agentBadge);
drawn("lanyard", "hand props", "Lanyard ribbon lying in a loose loop", (k) => P.lanyard(k));
drawn("pilot-hat", "hand props", "Pilot's peaked cap", P.pilotHat);
drawn("screwdriver", "hand props", "Screwdriver", P.screwdriver);
staged("gyroscope", "hand props", "Desk gyroscope with a spinning wheel", (stage) => void P.gyroscope(stage, [0, 0, 0]));
drawn("blueprint", "hand props", "Unrolled drawing, unreadable on purpose", P.blueprint);
drawn("sealed-card", "hand props", "Sealed plastic code card", P.sealedCard);
staged("meal-tray", "hand props", "Economy meal on its tray", async (stage) => void (await P.mealTray(stage)));
drawn("ear-defenders", "hand props", "Ear defenders, 0 at the ear line", (k) => P.earDefenders(k));
drawn("headset", "hand props", "Pilot headset", headset);
staged("printer-3d", "hand props", "Desktop 3D printer at work", (stage) => void P.printer3d(stage, [0, 0, 0]));

drawn("two-way-radio", "hand props", "Hand-held two-way radio lying on its back", C.radio);
drawn("laptop", "hand props", "Closed laptop", (k) => C.laptop(k));
drawn("paper-cup", "hand props", "Paper coffee cup", (k) => C.paperCup(k));
drawn("clipboard", "hand props", "Clipboard with a filled-in form", (k) => C.clipboard(k));
drawn("shoes", "hand props", "Pair of leather shoes", (k) => C.shoes(k));
drawn("rolled-belt", "hand props", "Leather belt rolled up", (k) => C.rolledBelt(k));
drawn("liquids-bag", "hand props", "Clear bag of small bottles", C.liquidsBag);
drawn("coat", "hand props", "Coat dropped in a heap", (k) => C.heapedCoat(k));
drawn("glove-box", "hand props", "Box of disposable gloves", (k) => C.gloveBox(k));
drawn("handcuffs", "hand props", "Chain handcuffs, shut", E.handcuffs);
drawn("evidence-bag", "hand props", "Sealed evidence bag with a filled-in label", E.evidenceBag);
drawn("life-vest", "aircraft", "Life vest in its sealed pouch", E.lifeVest);
drawn("life-vest-inflated", "aircraft", "Life vest inflated, lying on its back", E.lifeVestInflated);
drawn("oxygen-masks", "aircraft", "Four oxygen masks hanging from their open flap, y 0 at the panel above", (k) => E.oxygenMasks(k));
drawn("flight-recorder", "aircraft", "Orange flight recorder with its underwater beacon", E.flightRecorder);
drawn("escape-slide", "aircraft", "Inflated escape slide, top at a 737's door sill, running down to +z", (k) => E.escapeSlide(k));

drawn("tray", "security", "Checkpoint tray, 60 x 42 cm", (k) => tray(k));
drawn("tray-stack", "security", "Stack of twelve trays", (k) => trayStack(k, 12));
drawn("roller-bed", "security", "Two metres of roller table", (k) => rollerBed(k, 1, -1));
drawn("search-table", "security", "Steel search table", (k) => steelTable(k, 1.8, 0.8, 0.85));
drawn("xray", "security", "Cabin-bag X-ray with lead curtains", (k) => xray(k));
drawn("xray-desk", "security", "X-ray operator's desk with two screens", operatorDesk);
drawn("task-chair", "security", "Swivel chair", (k) => taskChair(k));
drawn("metal-detector", "security", "Walk-through metal detector", metalDetector);
drawn("body-scanner", "security", "Body scanner", bodyScanner);
drawn("bottle-bin", "security", "Clear bin of surrendered bottles", bottleBin);
drawn("stanchion", "security", "Queue post", stanchion);
loaded("hand-wand", "security", "Hand-held metal detector", "wand", 0.42);

drawn("checkin-desk", "terminal", "Check-in desk with scale and belt", (k) => checkinDesk(k, 12));
drawn("kiosk", "terminal", "Self-service check-in kiosk", kiosk);
drawn("trolley", "terminal", "Baggage trolley", (k) => trolley(k));
drawn("beam-seats", "terminal", "Four lounge seats on a beam", (k) => beamSeats(k, 4));
drawn("fire-extinguisher", "terminal", "Wall fire extinguisher", fireExtinguisher);
drawn("service-door", "terminal", "Grey service door in its frame", (k) => serviceDoor(k, 0, 0));

drawn("passport-booth", "border", "Passport officer's booth, open, counter to +z", (k) => passportBooth(k, 2));
drawn("e-gate", "border", "Automatic passport gate, walked through towards -z", (k) => {
  eGateCabinet(k, -0.475);
  eGate(k, 1);
});
drawn("customs-bench", "border", "Customs search bench", customsBench);
drawn("passport", "hand props", "Passport lying open at the photo page, invented country", (k) => passport(k));
drawn("passport-closed", "hand props", "Closed passport", (k) => passport(k, true));
drawn("boarding-pass", "hand props", "Boarding pass with its stub", (k) => boardingPass(k));

loaded("wheelchair", "terminal", "Folding wheelchair", "wheelchair", 0.92);
drawn("bag-wrapper", "terminal", "Bag wrapping machine with a wrapped case on its turntable", bagWrapper);
drawn("floor-scale", "terminal", "Bag scale on the floor with its display on a post", floorScale);
drawn("bag-sizer", "terminal", "Cabin-bag sizer frame with its sign", bagSizer);
drawn("marshalling-wands", "apron", "Pair of lit marshalling wands", marshallingWands);
drawn("binoculars", "hand props", "Rubber-armoured binoculars", binoculars);
PARTS["working-dog"] = {
  label: "Detection dog in its harness, German shepherd; userData.pose(t, metres walked or null, sniff 0..1)",
  area: "border",
  async load() {
    const dog = await workingDog();
    dog.object.userData.pose = dog.pose;
    return dog.object;
  },
};
drawn("tool-chest", "hangar", "Mechanic's tool chest, one drawer open", (k) => toolChest(k));
drawn("work-platform", "hangar", "Rolling work platform, 1.7 m high", (k) => platform(k, 3.4, 1.2, 1.7, -1));
drawn("wet-floor-sign", "terminal", "Folding wet-floor board", wetFloor);
drawn("windsock", "airfield", "Windsock on its mast inside a ring of markers", windsock);
drawn("taxiway-sign", "airfield", "Lit holding-point sign, taxiway A1 and runway 27-9", (k) => taxiSign(k, [{ words: "A1", kind: "location" }, { words: "27-9", kind: "mandatory" }]));
drawn("runway-edge-lamp", "airfield", "Elevated runway edge lamp", (k) => edgeLamp(k, 0, 0, "#e9e4d4"));
drawn("conveyor", "baggage", "Four metres of belt conveyor", (k) => belt(k, [0, 0.7, 0], [4, 0.7, 0]));
drawn("hold-scanner", "baggage", "Hold-baggage scanner", (k) => holdScanner(k, 0.8));
drawn("baggage-cart", "baggage", "Covered baggage cart", (k) => baggageCart(k, { covered: true }));
drawn("baggage-cart-open", "baggage", "Open baggage cart", (k) => baggageCart(k));
drawn("uld-container", "baggage", "LD3 container", (k) => uldContainer(k));
drawn("uld-dolly", "baggage", "Container dolly", uldDolly);
loaded("baggage-tractor", "baggage", "Electric baggage tractor", "baggage-tractor", 2);

drawn("airliner", "apron", "Boeing 737-800 size airliner, invented livery, nose at z 0, tail to +z", (k) => airliner(k));
drawn("airliner-open", "apron", "The airliner with its front door and forward hold open", (k) => airliner(k, { open: ["holdFront", "l1"] }));
drawn("freighter", "apron", "The airliner as a freighter: no cabin windows, cargo livery, main deck door open", (k) => airliner(k, { open: ["main"], cargo: true }));
drawn("belt-loader", "apron", "Belt loader", (k) => beltLoader(k));
drawn("container-loader", "apron", "Container loader, platform low", (k) => containerLoader(k));
drawn("container-loader-raised", "apron", "Container loader raised to a freighter's main deck", (k) => containerLoader(k, { bridge: 2.67, platform: 2.67 }));
drawn("pushback-tug", "apron", "Pushback tug", (k) => pushbackTug(k));
drawn("towbar", "apron", "Aircraft towbar", (k) => towbar(k));
drawn("ground-power", "apron", "Ground power unit", groundPower);
drawn("light-mast", "apron", "Apron light mast, 18 m", (k) => lightMast(k));
drawn("control-tower", "apron", "Airport control tower", controlTower);
drawn("chock", "apron", "Pair of wheel chocks on a rope", chock);
drawn("cone", "apron", "Traffic cone", cone);
staged("catering-truck", "vehicles", "High-lift catering truck, box raised to a 737's door", async (stage) => void (await V.cateringTruck(stage)));
drawn("passenger-stairs", "vehicles", "Passenger stairs on wheels, top step at a 737's door", (k) => V.passengerStairs(k));
drawn("apron-bus", "vehicles", "Low-floor apron bus, doors shut", (k) => V.apronBus(k));
drawn("apron-bus-open", "vehicles", "Low-floor apron bus, doors open on its left", (k) => V.apronBus(k, true));
drawn("crash-tender", "vehicles", "Airport fire engine, 6x6", (k) => V.crashTender(k));
staged("follow-me", "vehicles", "Yellow follow-me car with its lit board", async (stage) => void (await V.followMe(stage)));
staged("deicer", "vehicles", "De-icing truck with its boom raised", async (stage) => void (await V.deicer(stage)));
staged("lavatory-truck", "vehicles", "Aircraft lavatory service truck", async (stage) => void (await V.serviceTruck(stage, true)));
staged("water-truck", "vehicles", "Aircraft drinking-water truck", async (stage) => void (await V.serviceTruck(stage, false)));
staged("taxi", "vehicles", "Yellow cab with a lit roof sign", async (stage) => void (await V.taxi(stage)));
staged("police-car", "vehicles", "Black and white police car with light bar", async (stage) => void (await V.policeCar(stage)));
staged("ambulance", "vehicles", "Ambulance van", async (stage) => void (await V.ambulance(stage)));
staged("city-bus", "vehicles", "City bus", async (stage) => void (await V.cityBus(stage)));
for (const [kind, colour] of Object.entries({ compact: "#a9b4ba", coupe: "#2a2c30", hatchback: "#8f1c1c", minivan: "#c9ccce", offroad: "#4b5a3c", pickup: "#e2e3e0", sedan: "#23364d", sport: "#b3271c", suv: "#c9ccce", wagon: "#5c6266" } satisfies Record<CarKind, string>) as [CarKind, string][])
  staged(`car-${kind}`, "vehicles", `Plain car: ${kind}; \`car(kind, colour)\` in models.ts gives any paint`, async (stage) => void stage.add(await car(kind, colour)));
staged("fuel-truck", "apron", "Aircraft fuel truck with hose reel and rear platform", async (stage) => void (await V.fuelTruck(stage)));

drawn("cargo-net", "aircraft", "Hold divider net", (k) => cargoNet(k, 0));
const FRONT_CABIN: readonly (readonly [string, SeatMode, Show, boolean, boolean, number])[] = [
  ["ready for boarding", "upright", "welcome", false, true, 0],
  ["leaned back", "lounge", "dish", false, false, 0],
  ["main course on the table", "upright", "dish", true, false, 0],
  ["made up as a bed", "bed", "off", false, false, 1],
  ["quilt over a sleeper", "slept", "map", false, false, 1],
];
for (const [i, [state, mode, screen, meal, gifts, door]] of FRONT_CABIN.entries()) {
  drawn(`business-seat-${i + 1}`, "aircraft", `Business suite, ${state}; aisle side at x 0`, (k) => pod(k, POD.window, { mode, screen, meal, gifts, door, seed: i + 1, place: "4K" }));
  drawn(`first-suite-${i + 1}`, "aircraft", `First-class suite, ${state}; aisle side at x 0, front wall at z 0`, (k) => suite(k, SUITE.window, { mode, screen, meal, gifts, door, seed: i + 1, place: "1K" }));
}
drawn("premium-seats", "aircraft", "Pair of premium economy seats, one leaned back", (k) => recliners(k, PREMIUM, 2, 3, [{ show: "house" }, { show: "map", back: true }]));
drawn("domestic-first-seats", "aircraft", "Pair of first-class seats of a single-aisle aircraft", (k) => recliners(k, DOMESTIC_FIRST, 2, 5, [{ show: "off" }, { show: "off", ready: true }]));
drawn("tray-meal", "aircraft", "Economy meal on its tray", (k) => trayMeal(k, 1));
drawn("laid-table", "aircraft", "Main course as served in the front cabins", (k) => laidTable(k, 1));
drawn("folded-blanket", "aircraft", "Folded cabin blanket", (k) => foldedQuilt(k, "fabric#54627a", 0.32, 0.24, 0.05, 3));
drawn("cabin-pillow", "aircraft", "Cabin pillow", (k) => pillow(k, "fabric#c9cdd2", 0.4, 0.28, 0.1, 4));
drawn("seat-triple", "aircraft", "Row of three economy seats", (k) => bench(k, 6));
drawn("seat-screen-bezel", "aircraft", "Seatback screen frame", (k) => screenBezel(k));
drawn("seat-screen-bay", "aircraft", "What lies behind a seatback screen", screenBay);
drawn("galley-trolley", "aircraft", "Front of a galley trolley", (k) => trolleyFront(k, 0, 0));
drawn("pilot-seat", "aircraft", "Pilot seat", pilotSeat);

drawn("pallet", "cargo", "Wooden pallet, 120 x 80 cm", (k) => pallet(k));
drawn("loaded-pallet", "cargo", "Pallet of cartons in stretch film", (k) => loadedPallet(k, 1.4, 3));
drawn("carton-stack", "cargo", "Loose stack of cartons", (k) => void cartonStack(k, 1.1, 5));
drawn("wood-crate", "cargo", "Wooden crate", (k) => woodCrate(k, 1.1, 0.8, 0.8));
drawn("valuables-crate", "cargo", "Sealed valuables crate", (k) => valuablesCrate(k));
drawn("valuables-crate-open", "cargo", "Valuables crate open", (k) => valuablesCrate(k, 1, true));
drawn("main-deck-container", "cargo", "Contoured container for a freighter's main deck, 125 x 88 inches", (k) => mainDeckContainer(k));
drawn("netted-pallet", "cargo", "Aircraft pallet of cartons and crates under a net", (k) => nettedPallet(k, 2));
drawn("racking", "cargo", "Two bays of pallet racking", (k) => racking(k, 2, [1.6, 3.2], 4.8));
loaded("forklift", "cargo", "Forklift", "forklift", 2.1);
loaded("pallet-truck", "cargo", "Hand pallet truck", "pallet-truck", 1.2);
staged("box-truck", "cargo", "Box truck, plain white body", async (stage) => {
  stage.add(await truckChassis());
  truckBody(stage.kit);
});

staged("moving-walkway", "terminal", "Moving walkway, 12 m, running", (stage) => movingWalk(stage, stage.kit, "Moving walkway", [0, 0, 0], 0, 12, 0.5));
staged("escalator", "terminal", "Escalator, 4 m rise, running up", (stage) => escalator(stage, stage.kit, "Escalator", [0, 0, 0], 0, 4, 0.5));
staged("lift-doors", "terminal", "Lift doors with call buttons", (stage) => liftDoors(stage, stage.kit, [0, 0, 0], 0));
drawn("defibrillator", "terminal", "Defibrillator in its wall cabinet with sign", defibrillator);
drawn("water-fountain", "terminal", "Drinking fountain with bottle filler", waterFountain);

drawn("stroller", "terminal", "Folding pushchair", (k) => stroller(k));
drawn("stroller-baby", "terminal", "Pushchair with a sleeping baby", (k) => stroller(k, { baby: true }));
drawn("bassinet", "aircraft", "Cot on the cabin wall with a sleeping baby; wall at z 0", (k) => bassinet(k));
drawn("bassinet-empty", "aircraft", "Cot on the cabin wall, empty; wall at z 0", (k) => bassinet(k, false));
drawn("oversize-counter", "terminal", "Oversize baggage counter with its belt and scanner", oversizeCounter);
drawn("ski-bag", "luggage", "Ski bag", (k) => skiBag(k));
drawn("golf-bag", "luggage", "Golf travel bag", golfBag);
drawn("bike-box", "luggage", "Bicycle in its cardboard box", bikeBox);
drawn("guitar-case", "luggage", "Hard guitar case", guitarCase);
drawn("loop-chair", "lounge", "Lounge armchair with looped oak arms", (k) => loopChair(k));
drawn("tub-chair", "lounge", "Tub armchair", (k) => tubChair(k));
drawn("bar-stool", "lounge", "Leather bar stool", (k) => barStool(k));
drawn("dining-chair", "lounge", "Dining chair", (k) => diningChair(k));
drawn("coffee-machine", "lounge", "Bean-to-cup coffee machine", coffeeMachine);
drawn("chafing-dish", "lounge", "Buffet dish of scrambled eggs", (k) => chafingDish(k, "eggs"));
drawn("fruit-bowl", "lounge", "Bowl of fruit", (k) => fruitBowl(k));
drawn("juice-jar", "lounge", "Juice dispenser", (k) => juiceJar(k, "#d98a1f", "Orange"));
drawn("wine-cooler", "lounge", "Ice bowl of wine bottles", wineCooler);
drawn("sofa", "office", "Worn two-seat sofa", (k) => sofa(k, 2, "fabric#59606b"));
drawn("vending-machine-snacks", "office", "Snack vending machine", (k) => vendingMachine(k, "snacks"));
drawn("vending-machine-drinks", "office", "Drinks vending machine", (k) => vendingMachine(k, "drinks"));
drawn("water-cooler", "office", "Bottled water cooler", waterCooler);
drawn("turnout-coat", "fire", "Firefighter's coat on its hook", (k) => turnoutCoat(k, "HALE"));
drawn("fire-helmet", "fire", "Fire helmet with visor", (k) => fireHelmet(k));
drawn("fire-boots", "fire", "Boots standing in turnout trousers", (k) => readyBoots(k));
drawn("hose-roll", "fire", "Rolled fire hose", (k) => hoseRoll(k));
drawn("breathing-set", "fire", "Breathing apparatus", breathingSet);
drawn("foam-drum", "fire", "Drum of foam concentrate", foamDrum);
drawn("work-desk", "office", "Office desk", (k) => workDesk(k, 1.6));
drawn("monitor", "office", "Desktop monitor", (k) => monitor(k));
drawn("keyboard", "office", "Keyboard", (k) => keyboard(k));
drawn("mug", "office", "Mug", (k) => mug(k));
drawn("desk-phone", "office", "Desk phone", deskPhone);
drawn("filing-cabinet", "office", "Four-drawer filing cabinet", (k) => filingCabinet(k));
drawn("binders", "office", "Row of binders", (k) => binders(k, 6, 2));
drawn("desk-lamp", "office", "Desk lamp", (k) => deskLamp(k));

drawn("house", "off-airport", "Two-storey suburban house, front to -z", (k) => house(k));
drawn("satellite-dish", "off-airport", "Nine-metre ground station dish", (k) => groundStation(k, [0.6, 0.7]));
drawn("site-trailer", "off-airport", "Site office trailer", siteTrailer);
staged("flight-simulator", "off-airport", "Full-motion flight simulator on six legs", (stage) => void simulator(stage, [0, 0, 0], "737-800   SIM 2", () => ({ turn: [0, 0, 0], move: [0, 0, 0] })));

for (const id of Object.keys(CORNERS)) PARTS[id] = cornerPart(id);
for (const role of Object.keys(ROLES) as RoleName[])
  PARTS[`person-${role.replace(/[A-Z0-9]+/g, (s) => `-${s.toLowerCase()}`)}`] = { label: `${ROLES[role].label}, rigged person; \`makePeople\` in people.ts gives acts and walks`, area: "people", load: () => makePerson(role, 2048) };
