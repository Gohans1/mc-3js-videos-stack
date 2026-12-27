import * as THREE from "three";

import type { WorldPart } from "../types";
import { Stage } from "./area";
import type { AreaName } from "./areas";
import { equipment, insides, STAND } from "./areas/apron";
import { handStation, makeup } from "./areas/baggage";
import { front, rowZ } from "./areas/cabin";
import { cage, CARGO } from "./areas/cargo";
import { fences, ground, lampPost, planting, yard } from "./areas/house";
import { INTERVIEW, plainChair, table } from "./areas/interview";
import { gate, ROWS } from "./areas/lounge";
import { boothX, PASSPORT } from "./areas/passport";
import { carousel, CAROUSELS } from "./areas/reclaim";
import { lane, queue, SECURITY } from "./areas/security";
import { AWAY, handsOn, LEFT, queueing, RIGHT, sits, stands, tows } from "./casting";
import { CAR_SEAT, drives, ENTRY, LANE, LEAVE, peopleOf, TASK } from "./extras";
import { car, scannedBag } from "./models";
import { type Extra, makePeople } from "./people";
import { airliner, DOORS } from "./things/aircraft";
import { EGATE, eGate, eGateCabinet, passport, passportBooth } from "./things/border";
import { binStation } from "./things/building";
import { CABIN, curtain, DECK_DOOR, flightDeckLeaf, partition, shortCabin } from "./things/cabin";
import { cargoOffice } from "./things/cargo-office";
import { clipboard, gloveBox, paperCup, radio, signPost, sprayBottle, trayLoad, wasteBin } from "./things/clutter";
import { belt, polyline, ridingBags } from "./things/conveyor";
import { house } from "./things/house";
import { BAGS, bag, openCase } from "./things/luggage";
import { papers } from "./things/office";
import { beltLine, LANE_TOP, steelTable, taskChair, tray } from "./things/security";
import { beamSeats, checkinDesk, DESK, kiosk, trolley } from "./things/terminal";
import { passengerStairs, taxi } from "./things/vehicles";

type V3 = readonly [number, number, number];
interface Corner {
  label: string;
  about: string;
  middle?: V3;
  set: (stage: Stage) => void | Promise<void>;
  people?: readonly Extra[];
}

const from = (area: AreaName, x0: number, z0: number, x1: number, z1: number) =>
  peopleOf(area)!.filter((extra) => !extra.rides && (extra.cues ?? [extra]).every(({ at }) => {
    const [x, z] = [at![0], at!.at(-1)!];
    return x > x0 && x < x1 && z > z0 && z < z1;
  }));

const SEARCH = [LANE + 1.15, LEAVE - 2.6] as const;
const [DESK_A, DESK_B] = [-DESK.pitch / 2, DESK.pitch / 2];
const GATES_X = 10.4;
const [KERB_TOP, ROAD] = [0, -0.16];
const [TX, TZ] = INTERVIEW.table;

export const CORNERS: Record<string, Corner> = {
  queue: {
    label: "Queue between belt barriers",
    about: "waiting line, people waiting with bags, belt posts in three rows, for check-in, security, boarding or passport",
    middle: [4, 0, 2.25],
    set({ kit: k }) {
      for (const z of [0, 3]) beltLine(k, [[0, z], [6.6, z]]);
      for (const z of [1.5, 4.5]) beltLine(k, [[1.4, z], [8, z]]);
      beltLine(k, [[0, 0], [0, 4.5]]);
      beltLine(k, [[8, 1.5], [8, 4.5]]);
      k.at(8.5, 0, 0.1, 0.2, () => signPost(k, ["Please", "wait here"]));
    },
    people: [
      ...queueing(0.75, LEFT, [[7.3, "passenger22", 8], [6.1, "passenger15", "#1d2836"], [4.9, "passenger29", 10], [3.6, "passenger8"], [2.4, "passenger7", "#23262b"], [1.2, "passenger19", 3]]),
      ...queueing(2.25, RIGHT, [[1, "passenger24", "#7a3b34"], [2.2, "passenger13", 8], [3.5, "child1"], [4.1, "passenger9", 3], [5.4, "passenger17", "#2f3a2c"], [6.7, "passenger25", 10]]),
      ...queueing(3.75, LEFT, [[6.2, "passenger3", "#4a2430"], [4.8, "passenger20", 0], [3.3, "passenger28", 5]]),
    ],
  },
  "id-check": {
    label: "Boarding pass and ID check",
    about: "checkpoint entrance, officers check passports and boarding passes at three desks, belt queue with waiting people, bins for liquids",
    middle: [12, 0, 26],
    set: queue,
    people: [
      ...from("security", 0, 22.5, SECURITY.width, SECURITY.depth),
      stands("officerTwo", 12, 28.34, 0, "talk"),
      stands("passenger11", 11.95, 29.62, AWAY),
      stands("screenerTwo", 7.6, 28.34, 0),
      stands("passenger14", 7.65, 29.62, AWAY),
    ],
  },
  "security-lane": {
    label: "One complete security lane",
    about: "scanning point, X-ray bag scanner, rollers and trays, body scanner, operator at the screens, bag search table; the lane sign hangs from 5.2 m",
    middle: [LANE, 0, SECURITY.xrayZ],
    set(stage) {
      const k = stage.kit;
      lane(stage, LANE, 1);
      for (const [n, z] of [ENTRY + 1.45, ENTRY + 2.2, ENTRY + 2.95, LEAVE - 0.55, LEAVE - 1.35, LEAVE - 2.1].entries())
        k.at(LANE, LANE_TOP + 0.002, z, ((n * 7) % 5) * 0.02 - 0.04, () => {
          tray(k);
          k.at(0, 0.012, 0, n % 2 ? Math.PI : 0, () => trayLoad(k, n % 4));
        });
      openCase(stage, { ...BAGS[10]!, seed: 41 }, [LANE + 1.12, 0.862, LEAVE - 2.42], Math.PI / 2);
    },
    people: from("security", LANE - 3.2, 8, LANE + 2.9, 22),
  },
  "bag-search": {
    label: "Hand search of a bag",
    about: "inspection table, officer searches an open suitcase while the passenger watches, gloves, swab bottle, radio",
    middle: [SEARCH[0], 0, SEARCH[1]],
    set(stage) {
      const k = stage.kit;
      k.at(SEARCH[0], 0, SEARCH[1], 0, () => {
        steelTable(k, 0.75, 1.5, 0.86);
        k.at(-0.17, 0.865, 0.5, 0.2, () => gloveBox(k));
        k.at(0.23, 0.865, 0.55, 0.6, () => sprayBottle(k));
        k.at(-0.1, 0.865, -0.52, 0.35, () => clipboard(k, 4));
        k.at(0.27, 0.865, -0.5, 0.9, () => radio(k));
        k.at(0.9, 0, 1.4, 0, () => wasteBin(k));
      });
      openCase(stage, { ...BAGS[10]!, seed: 41 }, [LANE + 1.12, 0.862, LEAVE - 2.42], Math.PI / 2);
    },
    people: [...from("security", LANE + 1.5, LEAVE - 3, LANE + 2.2, LEAVE - 2), stands("passenger2", SEARCH[0] - 0.95, SEARCH[1] + 0.15, LEFT, "arms")],
  },
  "checkin-desks": {
    label: "Two check-in desks with scale and belt",
    about: "check-in counter, agents check in passengers, suitcase on the weighing scale, bags leaving on the collector belt, baggage drop",
    middle: [0, 0, -1],
    set(stage) {
      const k = stage.kit;
      const z = DESK.collectorZ;
      for (const [i, x] of [DESK_A, DESK_B].entries()) {
        k.at(x, 0, 0, 0, () => checkinDesk(k, 14 + i, i ? "18.6" : "21.4"));
        k.at(x + DESK.counterX, 0, -1.35, 0.3 * i, () => taskChair(k, "#23364d"));
      }
      belt(k, [-3.4, 0.5, z], [3.4, 0.5, z], { width: 0.95, guard: [0.25, 0], frame: "steel", motor: false });
      const track = polyline([[-3.1, 0.5, z], [3.1, 0.5, z]]);
      ridingBags(stage, "Checked bag", { count: 2, length: track.length, speed: 0.45, seed: 17 }, (d) => track.at(d));
      stage.piece("Bags on the scales", (b) => {
        b.at(DESK_A + DESK.beltX, DESK.beltY + 0.01, -0.42, Math.PI / 2, () => bag(b, { ...BAGS[1]!, seed: 240 }));
        b.at(DESK_B + DESK.beltX, DESK.beltY + 0.01, -0.42, Math.PI / 2, () => bag(b, { ...BAGS[7]!, seed: 241 }));
        b.at(DESK_A + DESK.counterX + 0.08, DESK.top + 0.001, -0.16, 0.2, () => passport(b));
      });
    },
    people: [
      sits("checkinAgent", DESK_A + DESK.counterX, -1.35, 0, TASK, "chat"),
      sits("gateAgent", DESK_B + DESK.counterX, -1.35, 0, TASK),
      stands("passenger13", DESK_A + DESK.counterX, 0.5, AWAY, "stand", { pose: handsOn([DESK_A + DESK.counterX - 0.13, DESK.top + 0.02, -0.06], [DESK_A + DESK.counterX + 0.2, DESK.top + 0.02, -0.02], [0.05, -0.1, -1]) }),
      stands("passenger6", DESK_B + DESK.counterX, 0.75, AWAY),
      tows(stands("passenger15", 0.1, 2.6, AWAY, "phone"), BAGS[8]!),
    ],
  },
  kiosks: {
    label: "Self check-in kiosks",
    about: "self-service machines back to back, passengers tap the screens and print boarding passes",
    set({ kit: k }) {
      for (const x of [-0.95, 0, 0.95]) {
        k.at(x, 0, 0.45, 0, () => kiosk(k));
        k.at(x, 0, -0.45, Math.PI, () => kiosk(k));
      }
      k.at(2, 0, 0.6, -0.3, () => signPost(k, ["Self", "check-in"]));
    },
    people: [
      stands("passenger3", 0, 1.2, AWAY, "reach"),
      stands("passenger10", -0.95, -1.2, 0, "reach"),
      tows(stands("passenger11", 0.9, 2.5, AWAY), BAGS[8]!),
    ],
  },
  "boarding-gate": {
    label: "Gate desk and boarding lanes",
    about: "boarding, gate agents at the desk, boarding pass readers, queue at gate 12, doors to the aircraft bridge",
    middle: [26, 0, -8],
    set: ({ kit }) => gate(kit),
    people: [
      ...from("lounge", 22, -12, 30, -3),
      stands("passenger14", 27.45, -7.45, AWAY),
      tows(stands("passenger25", 27.35, -6.1, AWAY + 0.1), BAGS[10]!),
      stands("passenger15", 27.5, -4.7, AWAY - 0.15, "phone", { pack: "#1d2836" }),
      tows(stands("passenger20", 26.6, -4.1, LEFT), BAGS[8]!),
    ],
  },
  "gate-seats": {
    label: "Seating at a gate",
    about: "waiting area, rows of lounge seats back to back, passengers waiting for boarding",
    middle: [1.6, 0, -6.2],
    set({ kit: k }) {
      for (const { x, z, ry, n } of ROWS.slice(8, 16)) k.at(x + 1, 0, z, ry, () => beamSeats(k, n, "#1c1e22"));
    },
    people: from("lounge", -3, -9.5, 6, -3),
  },
  "passport-control": {
    label: "Passport booths and automatic gates",
    about: "border control, two officers in booths check passports, two e-gates for chipped passports, travellers waiting",
    middle: [8.1, 0, PASSPORT.line],
    set({ kit: k }) {
      for (const i of [1, 2]) k.at(boothX(i), 0, PASSPORT.line, 0, () => passportBooth(k, i + 1));
      k.at(GATES_X - EGATE.pitch, 0, PASSPORT.line, 0, () => eGateCabinet(k, EGATE.pitch / 2));
      for (const i of [0, 1]) k.at(GATES_X + i * EGATE.pitch, 0, PASSPORT.line, 0, () => eGate(k, i + 1));
      beltLine(k, [[3.7, 12.2], [9.1, 12.2]]);
      k.at(9.4, 0, 11.4, 0.2, () => signPost(k, ["Have your passport", "open at the photo page"]));
    },
    people: [...from("passport", 3, 8, 9.2, 11.8), stands("passenger7", GATES_X, PASSPORT.line + 0.5, AWAY)],
  },
  "baggage-carousel": {
    label: "One baggage carousel",
    about: "reclaim, passengers wait for their bags at the moving belt, suitcases ride round; the two screens hang from 4.1 m",
    middle: [CAROUSELS[0].cx, 0, CAROUSELS[0].cz],
    set: (stage) => carousel(stage, CAROUSELS[0], 1),
    people: from("reclaim", 7, 3, 22, 12),
  },
  "makeup-belt": {
    label: "Make-up belt with carts",
    about: "baggage hall, handlers load suitcases from the moving belt into baggage carts and containers",
    middle: [30, 0, 6],
    set: makeup,
    people: from("baggage", 24, 2, 46, 11),
  },
  "loading-station": {
    label: "Hand loading station",
    about: "baggage hall, handler at the roller table with suitcases, screen and two carts; place of the theft",
    middle: [7.5, 0, 6.4],
    set: handStation,
    people: from("baggage", 2, 3, 13, 10),
  },
  "aircraft-stand": {
    label: "Aircraft on its stand with service vehicles",
    about: "737 being loaded and fuelled, belt loaders at both holds, baggage tug and carts, stairs at the front door, containers, crew",
    middle: [STAND.x, 0, -42],
    async set(stage) {
      const k = stage.kit;
      k.at(STAND.x, 0, STAND.noseZ, Math.PI, () => airliner(k, { open: ["l1", "holdFront", "holdAft"] }));
      insides(k, true);
      await equipment(stage);
      for (const [thing, name] of stage.objects) if (name.startsWith("Passing")) thing.removeFromParent();
      const { l1 } = DOORS;
      stage.piece("Stairs at the front door", (b) => passengerStairs(b, l1.y0), [STAND.x + 4.02, 0, STAND.noseZ - (l1.s0 + l1.s1) / 2], RIGHT);
    },
    people: peopleOf("apron")!.filter((x) => !x.rides?.startsWith("Passing")),
  },
  "cabin-rows": {
    label: "Six rows of the aircraft cabin",
    about: "inside the plane, seats, windows and bins, passengers buckled in, aisle; open at both ends, to be filmed from inside",
    middle: [0, -0.01, rowZ(3.5)],
    set: ({ kit }) => void shortCabin(kit, 6),
    people: from("cabin", -2, CABIN.entry, 2, rowZ(6) + 0.3),
  },
  "aircraft-galley": {
    label: "Aircraft entrance with galley",
    about: "inside the plane, front door, kitchen with ovens and trolleys, crew seat, lavatory door, locked flight deck door, cabin crew at work; the curtain to the cabin is drawn, so every side is closed",
    middle: [0, -0.01, 4.8],
    set(stage) {
      front(stage.kit);
      curtain(stage.kit, -0.01, CABIN.entry + 0.02, 0.92, true);
      partition(stage.kit, -0.5, 0.48, CABIN.entry + 0.07);
      stage.piece("Flight deck door", (p) => p.at(-DECK_DOOR.w / 2, 0, 0, 0, () => flightDeckLeaf(p)), [DECK_DOOR.w / 2, 0, CABIN.front - 0.02]);
    },
    people: [stands("stewardess", 0.9, 4.72, 0, "reach")],
  },
  "house-front": {
    label: "House front with drive, garden and street",
    about: "suburban home from the street, porch, lawn, parked car, mailbox, trees, the man walks to his door; no neighbours, ground 240 m wide",
    middle: [0, -0.14, -6],
    async set(stage) {
      const k = stage.kit;
      ground(k);
      house(k, { lit: [1, 3, 4] });
      fences(k);
      yard(k);
      lampPost(k);
      await planting(stage);
      stage.put(await car("wagon", "#5c6266"), [-3.2, 0.02, -5.2], Math.PI, "Parked car");
    },
    people: peopleOf("house"),
  },
  "taxi-dropoff": {
    label: "Taxi at the drop-off kerb",
    about: "arriving at the airport, taxi with driver at the kerb, travellers unload suitcases, loaded trolley, pavement and piece of road",
    middle: [0, ROAD - 0.02, 0],
    async set(stage) {
      const k = stage.kit;
      k.floor("slab#a8a59d", -7, -4.5, 7, -0.16, KERB_TOP);
      for (let x = -7; x < 7; x++) k.box("block#b7b4ab", 0.992, 0.17, 0.16, x + 0.5, ROAD - 0.005, -0.08, { bevel: 0.012 });
      k.floor("asphalt#4b4b49", -7, 0, 7, 6.8, ROAD);
      const cab = await taxi(stage);
      cab.position.set(-0.6, ROAD, 1.4);
      cab.rotation.y = RIGHT;
      k.at(-5.4, 0, -3.9, 0, () => binStation(k));
      stage.put(await scannedBag("soft-large"), [2.35, 0, -0.75], 2.3, "Large soft case");
      stage.piece("Loaded trolley", (t) => {
        trolley(t);
        t.at(0, 0.21, -0.08, 0, () => bag(t, { ...BAGS[2]!, seed: 311, tag: false }));
        t.at(0.02, 0.21, 0.24, 0.05, () => bag(t, { ...BAGS[9]!, seed: 312, tag: false }));
      }, [3.6, 0, -1.6], 2.5);
    },
    people: [
      drives("passenger4", "Taxi 214", CAR_SEAT),
      stands("passenger2", 1.7, -0.95, 0.4, "talk"),
      stands("passenger10", 2.6, -1.7, RIGHT + 0.6),
      stands("policewoman", -4.2, -2.4, 0.3, "arms"),
    ],
  },
  "interview-table": {
    label: "Interview table with three chairs",
    about: "police interview, two agents question the baggage handler, papers and coffee on the table",
    middle: [TX, 0, TZ],
    set({ kit: k }) {
      k.at(TX, 0, TZ, 0, () => table(k));
      k.at(TX - 0.1, 0, TZ - 0.95, 0.12, () => plainChair(k));
      k.at(TX - 0.25, 0, TZ + 0.95, Math.PI - 0.1, () => plainChair(k));
      k.at(TX + 0.45, 0, TZ + 1.05, Math.PI + 0.25, () => plainChair(k));
      k.at(TX - 0.2, 0.752, TZ + 0.22, 0.1, () => papers(k, 9, 11));
      k.at(TX + 0.42, 0.752, TZ - 0.18, 0, () => paperCup(k));
      k.at(TX + 0.55, 0.752, TZ + 0.24, 0.7, () => paperCup(k));
    },
    people: peopleOf("interview"),
  },
  "valuables-cage": {
    label: "Valuables cage",
    about: "cargo shed, locked mesh cage with gold and bank crates, guard at the gate, clerk inside; needs a wall behind and on its right",
    middle: [35.7, 0, 25.5],
    set: cage,
    people: [stands("officer", 32.6, 20.8, AWAY, "arms"), stands("clerk", 37.35, 22.5, 0)],
  },
  "cargo-counter": {
    label: "Cargo office with its counter",
    about: "cargo shed, driver collects a shipment with papers from the clerk; a room open towards -x and +z",
    middle: [3.2, 0, 24.7],
    set: (stage) => cargoOffice(stage, CARGO.depth),
    people: from("cargo", 0, 19, 6.4, CARGO.depth),
  },
};

export const cornerPart = (id: string): WorldPart => {
  const { label, about, middle: [x, y, z] = [0, 0, 0], set, people = [] } = CORNERS[id]!;
  return {
    label,
    about,
    area: "corners",
    async load(renderer, { people: wanted = true } = {}) {
      const stage = new Stage();
      await set(stage);
      const area = await stage.finish(renderer, { name: id, room: { min: [0, 0, 0], max: [1, 1, 1] }, eye: [0, 0, 0], exposure: 1, outside: {} }, { baked: false });
      const crowd = wanted ? await makePeople(people, area.objects) : undefined;
      if (crowd) area.cast.add(crowd.group);
      const corner = new THREE.Group().add(area.group);
      corner.name = label;
      const update = (t: number) => {
        area.update(t);
        if (crowd) {
          area.group.parent = null;
          area.group.position.set(0, 0, 0);
          area.group.updateMatrixWorld(true);
          crowd.update(t);
          area.group.parent = corner;
        }
        area.group.position.set(-x, -y, -z);
      };
      update(0);
      corner.userData.update = update;
      return corner;
    },
  };
};
