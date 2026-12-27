import type * as THREE from "three";

import { type Area, type AreaSpec, type BuildOptions, Stage } from "../area";
import { airlineMark } from "../flights";
import type { Kit } from "../kit";
import { model } from "../models";
import { drawnKey, plateKey } from "../prints";
import { airliner, DOORS } from "../things/aircraft";
import { chock, cone, uldDolly } from "../things/carts";
import { ballUnit, BALLS, DECK, deckRoller, freighterDeck, LOCKS, mainDeckContainer, nettedPallet, palletLock, ROLLERS } from "../things/freighter";
import { containerLoader, groundPower, lightMast } from "../things/ramp";
import { fuelTruck } from "../things/vehicles";
import { plant, treeLine } from "../things/woods";
import { APRON_SPEC, far, ground, parked, STAND } from "./apron";

const [a, b] = [parked(1.6, DECK.floor, DECK.s0 + 0.1), parked(-1.6, DECK.ceiling, DECK.s1 - 0.1)];
const mid = (DOORS.main.s0 + DOORS.main.s1) / 2;

export const FREIGHTER = { floor: DECK.floor, door: parked(-1.72, DECK.floor, mid), loader: parked(-6.33, 0, mid) } as const;

export const FREIGHTER_SPEC: AreaSpec = {
  name: "freighter",
  room: { min: [a[0], DECK.floor, b[2]], max: [b[0], DECK.ceiling, a[2]] },
  floor: DECK.floor,
  eye: parked(0, 4.2, 12),
  spacing: 1,
  near: 0.03,
  far: 2000,
  exposure: { day: 1.15, overcast: 1.6, sunset: 1.4, night: 1.6 },
  dark: 3,
  live: { centre: [10, 0, -38], radius: 46 },
  outside: APRON_SPEC.outside,
};

function shed(k: Kit) {
  const [x0, x1, z, h] = [-62, 74, STAND.front + 2, 11];
  const w = x1 - x0;
  const cx = (x0 + x1) / 2;
  const bays = Array.from({ length: 11 }, (_, i) => x0 + 8 + i * 12);
  k.wall("corrugated#b7bcbd", x0, z, x1, z, 0, h, 0.3, bays.map((x) => ({ u0: x - x0 - 2.6, u1: x - x0 + 2.6, v0: 0, v1: 4.6 })));
  k.box("block#a5a299", w, 1.1, 0.14, cx, 0, z - 0.2, { bevel: 0.01 });
  for (const [i, x] of bays.entries()) {
    if (i % 3 !== 1) for (let j = 0; j < 12; j++) k.box("paint#8a949a", 5.2, 0.37, 0.05, x, j * 0.385, z + 0.05, { bevel: 0.012 });
    else {
      k.floor("concrete", x - 5, z, x + 5, z + 14, 0.002);
      k.box("corrugated#a7acae", 12, 5.4, 0.2, x, 0, z + 14);
      for (const dz of [4, 9]) k.box("glow18#fff6ea", 3, 0.06, 0.2, x, 5, z + dz, { bevel: 0 });
      k.box("paint#8a949a", 5.2, 0.5, 0.3, x, 4.4, z - 0.05, { bevel: 0.02 });
    }
    for (const s of [-1, 1]) {
      k.box("paint#d8a512", 0.2, 1.1, 0.2, x + s * 3, 0, z - 0.5, { bevel: 0.03 });
      k.box("paint#60686c", 0.14, 4.7, 0.2, x + s * 2.68, 0, z - 0.2, { bevel: 0.01 });
    }
    k.print(plateKey(String(i + 1), 0.9, 0.9, "#16304f", "#ffffff"), 0.9, 0.9, x, 5.4, z - 0.18, { ry: Math.PI });
    k.box("glow14#fff0d8", 1.2, 0.08, 0.2, x + 4.5, 5, z - 0.3, { bevel: 0 });
  }
  k.box("paint#dfe0db", w + 2, 0.3, 5, cx, 6.6, z - 2.2, { bevel: 0.04 });
  for (let x = x0 + 2; x < x1; x += 12) k.pipe("steel#70777a", [[x, 9.4, z - 0.1], [x, 6.9, z - 4.4]], 0.05);
  k.box("paint#41637f", w + 0.3, 1.2, 0.4, cx, h - 1.2, z, { bevel: 0.02 });
  k.print(drawnKey("shed_sign", { w: 16, h: 2.4, pxPerM: 90, roughness: 0.5, draw: airlineMark("C A R G O") }), 16, 2.4, 8, 8.5, z - 0.2, { ry: Math.PI });
  for (const x of [-41, -5, 31]) k.box("paint#b9bdbd", 5, 1.8, 3.4, x, h, z + 8, { bevel: 0.03 });
  k.box("wood#8d8f8a", w, 0.2, 15, cx, h, z + 7.4, { bevel: 0 });
}

export async function freighter(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}): Promise<Area> {
  const stage = new Stage();
  const k = stage.kit;
  ground(k);
  far(k);
  shed(k);
  k.at(STAND.x, 0, STAND.noseZ, Math.PI, () => {
    airliner(k, { open: ["main"], cargo: true });
    freighterDeck(k);
  });
  for (const x of [-44, 52]) k.at(x, 0, STAND.noseZ, Math.PI, () => airliner(k, { cargo: true }));
  for (const x of [-17, 31]) k.at(x, 0, -20.6, Math.PI, () => lightMast(k));
  const on = (places: readonly (readonly [number, number])[]) => places.map(([x, s]) => [...parked(x, DECK.floor, s), Math.PI] as [number, number, number, number]);
  stage.repeat("Ball units", ballUnit, on(BALLS));
  stage.repeat("Deck rollers", deckRoller, on(ROLLERS));
  stage.repeat("Pallet locks", palletLock, on(LOCKS));
  for (const [i, s] of [17.75, 20.05, 22.35, 24.65, 26.95].entries()) stage.piece(`Main deck container ${i + 1}`, (b) => mainDeckContainer(b, { code: `AAY ${20417 + i * 131} NW` }), parked(0, DECK.floor + 0.012, s));
  stage.piece("Netted pallet", (b) => nettedPallet(b, 2, 1.45), parked(0.12, DECK.floor + 0.02, 12.6));
  const loader = FREIGHTER.loader;
  stage.piece("Container loader", (b) => containerLoader(b, { bridge: DECK.floor - 0.05, platform: DECK.floor - 0.05 }), loader, -Math.PI / 2);
  stage.piece("Pallet on the loader", (b) => nettedPallet(b, 5, 1.4), [loader[0] + 1.9, DECK.floor + 0.05, loader[2]]);
  for (let i = 0; i < 3; i++)
    stage.piece(`Pallet dolly ${i + 1}`, (b) => {
      for (const x of [-0.8, 0.8]) b.at(x, 0, 0, 0, () => uldDolly(b));
      if (i !== 1) b.at(0, 0.49, 0, 0, () => (i ? mainDeckContainer(b, { code: "AAY 21188 NW" }) : nettedPallet(b, 9, 1.5)));
    }, [loader[0] + 8.6 + i * 0.2, 0, loader[2] + 1.5 - i * 4.2]);
  const tug = await model("baggage-tractor", 2);
  stage.put(tug.clone(), [loader[0] + 8.6, 0, loader[2] + 6.4], 0, "Cargo tug");
  stage.piece("Ground power unit", (b) => groundPower(b), [STAND.x - 4.4, 0, -26.4], -0.5);
  const fuel = await fuelTruck(stage);
  fuel.position.set(-7.9, 0, -41);
  fuel.rotation.y = -0.8;
  stage.piece("Chocks", (b) => {
    for (const [x, z] of [[2.86, 19.6], [-2.86, 19.6], [0, 4]] as const)
      for (const s of [-1, 1]) {
        const p = parked(x, 0, z + s * (z < 5 ? 0.42 : 0.66));
        b.at(p[0], 0, p[2], Math.PI / 2, () => chock(b));
      }
  });
  stage.piece("Cones", (b) => {
    for (const [x, z] of [[0, -1.6], [6.4, 11.6], [-6.4, 12.4], [18.2, 23], [-18.2, 23], [0, 40.6]] as const) {
      const p = parked(x, 0, z);
      b.at(p[0], 0, p[2], x, () => cone(b));
    }
  });
  await plant(stage, renderer, treeLine(-880, 880, -470, 420, 77));
  return stage.finish(renderer, FREIGHTER_SPEC, opts);
}
