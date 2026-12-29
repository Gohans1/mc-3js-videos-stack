import type * as THREE from "three";

import type { WorldPart } from "../types";
import { Stage } from "./area";
import type { Kit } from "./kit";
import { car } from "./models";
import { makePerson, ROLES, type RoleName } from "./people";
import * as B from "./things/build";
import * as C from "./things/checkpoint";
import { registerDmzPrints } from "./things/dmz";
import { fence, type FenceKind } from "./things/fence";
import * as G from "./things/garden";
import * as J from "./things/jsa";
import * as P from "./things/posts";
import * as T from "./things/tumen";
import * as V from "./things/vehicles";
import * as Y from "./things/yalu";

export const PARTS: Record<string, WorldPart> = {};

const PRINTS = [registerDmzPrints, J.registerJsaPrints, T.registerTumenPrints, C.registerCheckpointPrints, Y.registerYaluPrints];
let printed = false;

const staged = (id: string, area: string, label: string, set: (stage: Stage) => void | Promise<void>) => {
  PARTS[id] = {
    label,
    area,
    async load(renderer) {
      if (!printed) for (const register of PRINTS) register();
      printed = true;
      const stage = new Stage();
      await set(stage);
      const { group, update } = await stage.finish(renderer, { name: id, room: { min: [0, 0, 0], max: [1, 1, 1] }, eye: [0, 0, 0], probes: { min: [0, 0, 0], max: [1, 1, 1], spacing: [1, 1, 1] }, exposure: 1, outside: {} }, { light: "live" });
      update(0);
      group.userData.update = update;
      return group;
    },
  };
};
const drawn = (id: string, area: string, label: string, draw: (k: Kit) => void) => staged(id, area, label, (stage) => draw(stage.kit));
const loaded = (id: string, label: string, load: () => Promise<THREE.Object3D>) => staged(id, "vehicles", label, async (stage) => void stage.add(await load(), label));

for (const [id, kind, label] of [
  ["fence-gop", "gop", "Southern GOP fence: tan mesh, Y arms and three coils, 11 m"],
  ["fence-kpa", "kpa", "North Korean electric fence: concrete posts, insulators and strands, 14 m"],
  ["fence-china", "china", "Chinese border fence: green welded mesh with a coil on top, 11 m"],
  ["fence-minefield", "picket", "Minefield wire on iron pickets, 12 m"],
] as const satisfies readonly (readonly [string, FenceKind, string])[])
  staged(id, "fortifications", label, (stage) => fence(stage, label, kind, [[-6, 0], [6, 0]], () => 0, 5));

drawn("gop-post", "fortifications", "South Korean guard post with sandbags, camouflage net and a furnished watch room", (k) => P.gopPost(k, 1));
drawn("kpa-post", "fortifications", "North Korean guard post, two floors, furnished, with flag and slogan", (k) => P.kpaPost(k, { seed: 2 }));
drawn("kpa-post-small", "fortifications", "North Korean guard post, one floor", (k) => P.kpaPost(k, { floors: 1, flag: false, seed: 3 }));
drawn("river-post", "fortifications", "White North Korean riverside guard box", Y.riverPost);
drawn("bunker", "fortifications", "Concrete bunker with a firing slit and sandbags", (k) => P.bunker(k, { seed: 4 }));
drawn("wooden-tower", "fortifications", "Timber watchtower, 6 m", (k) => P.woodenTower(k, 6, 2));
drawn("sandbag-wall", "fortifications", "Sandbag wall, 3.4 m", (k) => B.sandbags(k, 3.4, 5, { seed: 21, deep: 2 }));
drawn("jersey-barrier", "fortifications", "Concrete barrier with warning stripes", (k) => P.jersey(k, true));
drawn("hedgehog", "fortifications", "Steel anti-tank hedgehog", (k) => P.hedgehog(k));
drawn("dragon-tooth", "fortifications", "Concrete dragon's tooth", (k) => P.dragonTooth(k));
drawn("mines", "fortifications", "Anti-personnel mines breaking the soil", (k) => P.mines(k, 1));
drawn("mine-triangle", "fortifications", "Red MINE triangle that hangs on minefield wire", P.mineTriangle);
drawn("camera-pole", "fortifications", "Pole with border cameras", (k) => T.cameraPole(k));

drawn("mdl-marker", "signs", "Rusted Military Demarcation Line marker, two sided", (k) => P.mdlMarker(k, "print_drawn_dmz_mdl_south", "print_drawn_dmz_mdl_north", 2));
for (const [id, print, w, h, label] of [
  ["sign-mines", "print_drawn_dmz_mines_red", 0.8, 0.6, "Red Korean minefield sign"],
  ["sign-dmz-warning", "print_dmz_warning", 0.95, 0.66, "Korean and English civilian control sign"],
  ["sign-north-warning", "print_drawn_dmz_north_warning", 1.1, 0.78, "North Korean warning board"],
  ["sign-china-warning", "print_china_warning", 1.8, 0.9, "Chinese border warning sign"],
  ["sign-china-border", "print_china_border", 2.2, 0.7, "Chinese border sign"],
] as const) drawn(id, "signs", label, (k) => P.stakeSign(k, print, w, h, { posts: w > 1 ? 2 : 1, seed: 3 }));
drawn("sign-yalu", "signs", "Stone-footed photo board of the Yalu promenade with both flags", Y.borderBoard);
for (const [id, print, ratio, label] of [
  ["flag-un", "print_un_flag", 0.667, "UN flag on a 12 m pole"],
  ["flag-rok", "print_rok_flag", 0.667, "South Korean flag on a 12 m pole"],
  ["flag-dprk", "print_drawn_jsa_dprk_flag", 0.5, "North Korean flag on a 12 m pole"],
  ["flag-china", "print_china_flag", 0.667, "Chinese flag on a 12 m pole"],
] as const) drawn(id, "signs", label, (k) => P.flagpole(k, 12, print, 2.6, ratio));

drawn("conference-hut", "buildings", "Blue JSA conference hut, furnished, door open", (k) => J.conferenceHut(k, { open: true }));
drawn("grey-hut", "buildings", "Grey JSA hut", J.greyHut);
drawn("freedom-house", "buildings", "Freedom House with its sail roof", J.freedomHouse);
drawn("panmungak", "buildings", "Panmungak hall", J.panmungak);
drawn("blue-post", "buildings", "Blue JSA guard building with a tower", J.bluePost);
drawn("pavilion", "buildings", "Korean pavilion with a painted hip roof", G.pavilion);
drawn("flag-tower-north", "buildings", "Kijong-dong flag tower, 130 m", (k) => J.flagTower(k, 130, "print_drawn_jsa_dprk_flag", 0.5));
drawn("customs-hall", "buildings", "Chinese customs hall, furnished", C.customsHall);
drawn("barracks", "buildings", "Border guard barracks", (k) => C.barracks(k));
drawn("port-gate", "buildings", "Chinese border port gate", C.portGate);
drawn("guard-booth", "buildings", "Checkpoint booth, furnished", (k) => C.guardBooth(k, { stop: true }));
drawn("lane-roof", "buildings", "Steel roof over the checkpoint lanes", (k) => C.laneRoof(k, 15.4, 9.4));
drawn("north-house", "buildings", "North Korean village house with a furnished room", (k) => T.northHouse(k, 0));
drawn("north-house-two", "buildings", "North Korean village house, second kind", (k) => T.northHouse(k, 1));
drawn("mill-shed", "buildings", "Sinuiju factory shed", (k) => Y.millShed(k, 40, 20, 702));
drawn("chimney", "buildings", "Brick factory chimney, 44 m", (k) => Y.chimney(k, 44, 2.1));
drawn("disc-block", "buildings", "Sinuiju's round apartment block", Y.sinuijuDisc);
drawn("dandong-tower", "buildings", "Dandong residential tower, 26 floors", (k) => Y.highrise(k, { w: 27, d: 15, floors: 26, wall: "render#cfc9ba", accent: "render#a8775c", crown: "curve", seed: 11 }));
drawn("floating-restaurant", "buildings", "Five-tier restaurant on piles in the river", Y.floatingRestaurant);

drawn("friendship-panel", "bridges", "Friendship Bridge truss, one 7.9 m panel; road deck at y 5.3", Y.friendshipPanel);
drawn("friendship-tower", "bridges", "Friendship Bridge tower with its curved chords, half a span each way", Y.friendshipTower);
drawn("friendship-approach", "bridges", "Friendship Bridge approach, one 13 m bay", Y.approachBay);
drawn("bridge-pier", "bridges", "Oval river pier of the Yalu bridges", (k) => Y.bridgePier(k));
drawn("broken-span", "bridges", "Broken Bridge, one 79 m bow span with its walkway", Y.brokenSpan);
drawn("broken-end", "bridges", "Broken Bridge, the torn last span", Y.tornSpan);
drawn("broken-head", "bridges", "Broken Bridge stone head with stairs and gate", Y.bridgeHead);
drawn("old-bridge-bay", "bridges", "Tumen port bridge, one concrete bay", (k) => C.oldBridgeBay(k, 0));
drawn("bridge-lamp", "bridges", "Tumen port bridge lamp", C.bridgeLamp);
drawn("border-gate", "bridges", "Chained gate in the middle of the port bridge", C.borderGate);

drawn("boom-gate", "road", "Boom gate with STOP plate, 3.2 m", (k) => C.boomGate(k, 3.2, { stop: true }));
drawn("crowd-barrier", "road", "Steel crowd barrier", C.crowdBarrier);
drawn("spike-strip", "road", "Tyre spike strip", (k) => C.spikes(k, 3.4));
drawn("traffic-cone", "road", "Traffic cone", C.cone);
drawn("light-pole", "road", "Floodlight pole", (k) => P.lightPole(k, 9.5, { heads: 3 }));
drawn("utility-pole", "road", "Timber power pole", (k) => P.utilityPole(k, 8.4, 1));
drawn("park-lamp", "road", "White park lamp", G.parkLamp);

drawn("balustrade", "riverside", "Yalu promenade balustrade, one 2.7 m bay with the river wall", Y.balustrade);
drawn("viewer", "riverside", "Coin viewer looking across the river", Y.viewer);
drawn("souvenir-stall", "riverside", "Souvenir table with a parasol", Y.souvenirs);
drawn("shore-crane", "riverside", "North Korean harbour crane", Y.shoreCrane);
drawn("tour-boat", "riverside", "Dandong tour boat, two decks, seats inside", (k) => Y.tourBoat(k));
drawn("sand-barge", "riverside", "North Korean sand barge", (k) => Y.barge(k, 5));
drawn("freighter", "riverside", "Rusty North Korean coaster, 62 m", Y.freighter);

drawn("drum", "things", "Rusted oil drum", (k) => P.drum(k, 0, 0, 0, 0.4));
drawn("crate", "things", "Ammunition crate", (k) => P.crate(k, 0, 0, 0, 0));
drawn("desk", "things", "Guard-room desk", (k) => B.desk(k, 0, 0));
drawn("bunk", "things", "Steel bunk with bedding", (k) => B.bunk(k, 0, 0));
drawn("stove", "things", "Iron stove with its pipe", (k) => B.stove(k, 0, 0, 2.6));
drawn("rifle-rack", "things", "Rifle rack", (k) => B.rifleRack(k, 0, 0));
drawn("field-radio", "things", "Field radio", (k) => B.radio(k, 0, 0, 0));
drawn("binoculars", "things", "Tripod binoculars", (k) => B.binoculars(k, 0, 0));
drawn("woodpile", "things", "Stacked firewood, 2 m", (k) => T.woodpile(k, 0, 0, 2, 4));

drawn("army-truck", "vehicles", "Canvas-topped army lorry, benches inside", (k) => V.armyTruck(k, { load: "benches" }));
drawn("jeep", "vehicles", "Open-sided army jeep", (k) => V.jeep(k));
drawn("container-lorry", "vehicles", "Container lorry of the Friendship Bridge queue", (k) => Y.lorry(k, "enamel#8f3029", "enamel#96362e"));
loaded("bus", "Dusty country bus", () => car("bus", "#d8d6cc", 0.55));
loaded("sedan", "Dusty sedan", () => car("sedan", "#c9cbcd"));
loaded("suv", "Dusty SUV", () => car("suv", "#d9dad5"));
loaded("minivan", "Dusty minivan", () => car("minivan", "#8f9396"));
loaded("pickup", "Dusty pickup", () => car("pickup", "#2f4f7a"));

for (const [role, { label }] of Object.entries(ROLES) as [RoleName, { label: string }][])
  staged(role.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`), "people", label, async (stage) => void stage.add(await makePerson(role, 1024), label));
