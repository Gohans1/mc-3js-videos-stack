import type * as THREE from "three";

import { type Area, type AreaSpec, type Daylight, Stage } from "../area";
import { BAGS, lyingBag } from "../things/luggage";
import { cargoNet, forwardHold, HOLD, stowedBags } from "../things/hold";
import { airside, APRON_SPEC, parked, STAND, terminalFront } from "./apron";

const at = (x: number, y: number, s: number) => parked(x, y, s);
const [a, b] = [at(1.6, HOLD.floor, HOLD.s0), at(-1.6, HOLD.ceiling, HOLD.s1)];

/** The forward hold of the aircraft on stand 12, its door open on the apron. The group is lowered so that the hold floor is y = 0. */
export const HOLD_SPEC: AreaSpec = {
  name: "hold",
  room: { min: [a[0], HOLD.floor, b[2]], max: [b[0], HOLD.ceiling, a[2]] },
  eye: at(0, 1.95, 8.6),
  spacing: 0.7,
  near: 0.03,
  far: 2000,
  exposure: { day: 1.5, sunset: 1.7, night: 1.9 },
  live: { centre: [6, 0, -42], radius: 46 },
  outside: APRON_SPEC.outside,
};

/** The security camera over the forward bulkhead, in the area's own coordinates: position, target, vertical field of view. */
export const HOLD_CAMERA = {
  position: ((p) => [p[0], p[1] - HOLD.floor, p[2]])(at(-1.2, 2.36, 6.5)) as [number, number, number],
  target: ((p) => [p[0], p[1] - HOLD.floor, p[2]])(at(0.45, 1.5, 9.6)) as [number, number, number],
  fov: 68,
};

export async function hold(renderer: THREE.WebGLRenderer, opts: { baked?: boolean; daylight?: Daylight } = {}): Promise<Area> {
  const stage = new Stage();
  const k = stage.kit;
  terminalFront(k, false);
  await airside(stage, { forwardHold: false });
  k.at(STAND.x, 0, STAND.noseZ, Math.PI, () => {
    forwardHold(k);
    cargoNet(k, HOLD.net);
    stowedBags(k);
    for (const [x, z, ry, i] of [[0.2, 7.1, 0.2, 0], [-0.5, 7.75, -0.3, 8], [-0.45, 6.75, 0.1, 4]] as const) k.at(x, HOLD.floor, z, ry, () => lyingBag(k, { ...BAGS[i]!, seed: 741 + i }));
  });
  const area = await stage.finish(renderer, HOLD_SPEC, opts);
  area.group.position.y = -HOLD.floor;
  return area;
}
