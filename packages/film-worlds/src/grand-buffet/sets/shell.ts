import { createCeilingSpeaker, createDomeCamera, createExitSign, createSprinkler } from "film-props/office";
import { addMaterialHook } from "film-stage/material-hooks";
import { wall, type WallHole } from "film-stage/set-kit";
import * as THREE from "three";

import { box, dice, fuse, mesh, pane, panels, rod, sign, slab } from "../kit";
import { DOOR, HALL, SLATS, type V3, WOOD_FLOOR_LEFT, WOOD_FLOOR_RIGHT } from "../layout";
import type { Materials } from "../materials";

export const WINDOW = { sill: 0.42, top: 3.35 };
export const FRONT_WINDOWS: [number, number][] = [
  [-13.4, -10.5],
  [-9.9, -7.0],
  [-6.4, -3.5],
  [-2.9, 0.0],
  [0.6, 3.7],
  [8.7, 11.1],
  [11.6, 13.5],
];
export const DOOR_BAY: [number, number] = [4.3, 8.1];
export const SIDE_WINDOWS: [number, number][] = [
  [-4.4, -1.5],
  [-0.9, 2.0],
  [2.6, 5.5],
  [6.1, 9.0],
  [9.6, 12.5],
];
export const PASS = { x0: -5, x1: 11.8, low: 1.05, high: 2.7 };
export const KITCHEN_DOOR: [number, number] = [12.3, 13.3];
export const REST_ROOM_DOOR: [number, number] = [-3.9, -2.9];

export function windowUnit(m: Materials, width: number, y0: number, y1: number, bays: number, transom = y1 - 0.75) {
  const g = new THREE.Group();
  const h = y1 - y0;
  const bar = 0.05;
  for (const [w, t, x, y] of [
    [width, bar, 0, y0],
    [width, bar, 0, y1 - bar],
    [width, 0.04, 0, transom],
  ] as const)
    slab(w, t, 0.07, m.black, [x, y, 0], g, 0.004);
  for (let i = 0; i <= bays; i++) {
    const x = -width / 2 + (i * width) / bays;
    slab(i === 0 || i === bays ? bar : 0.035, h, 0.07, m.black, [THREE.MathUtils.clamp(x, -width / 2 + bar / 2, width / 2 - bar / 2), y0, 0], g, 0.004);
  }
  pane(width, h, m.streetGlass, [0, y0 + h / 2, 0], [0, 0, 0], g, { back: m.windowGlass });
  return g;
}

export function glazedDoor(m: Materials, width: number, height: number, hinge: -1 | 1) {
  const g = new THREE.Group();
  const x = (-hinge * width) / 2;
  const s = 0.075;
  for (const [w, h, px, py] of [
    [s, height, x - width / 2 + s / 2, 0],
    [s, height, x + width / 2 - s / 2, 0],
    [width, 0.2, x, 0.0],
    [width, s, x, height - s],
  ] as const)
    slab(w, h, 0.05, m.black, [px, py, 0], g, 0.006);
  pane(width - s, height - s, m.streetGlass, [x, height / 2, 0], [0, 0, 0], g, { back: m.windowGlass });
  const hx = x - hinge * -1 * (width / 2 - 0.12) * -1;
  for (const z of [0.055, -0.055]) rod([hx, 0.8, z], [hx, 1.6, z], 0.012, m.brass, g);
  return g;
}

const SLAB = 1.2;
export function jointed(stone: THREE.Material) {
  addMaterialHook(stone, {
    id: "floor-joints",
    key: "floor-joints",
    onBeforeCompile: (shader) => {
      shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vSlab;").replace("#include <project_vertex>", `#include <project_vertex>\nvSlab = ((modelMatrix * vec4(transformed, 1.0)).xz - vec2(${HALL.x0.toFixed(1)}, ${HALL.z0.toFixed(1)})) / ${SLAB.toFixed(3)};`);
      shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec2 vSlab;").replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        {
          float strip = ${(0.0022 / SLAB).toFixed(5)};
          vec2 pixel = max(fwidth(vSlab), vec2(1e-5));
          vec2 drawn = clamp(vec2(strip), pixel * 0.5, vec2(0.5));
          vec2 away = abs(fract(vSlab - 0.5) - 0.5);
          vec2 line = (1.0 - smoothstep(drawn - pixel * 0.75, drawn + pixel * 0.75, away)) * clamp(strip / drawn, 0.0, 1.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.35, 0.262, 0.122), max(line.x, line.y));
        }`,
      );
    },
  });
}
export function stoneSlab(stone: THREE.Material, x: number, z: number, w: number, d: number, i: number, parent: THREE.Object3D) {
  const g = new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate(w / 2, 0, d / 2);
  const roll = dice(i + 400);
  const [du, dv, turn] = [roll() * 7, roll() * 7, (Math.floor(roll() * 4) * Math.PI) / 2];
  const uv = g.getAttribute("uv");
  const p = g.getAttribute("position");
  for (let k = 0; k < uv.count; k++) uv.setXY(k, p.getX(k) * Math.cos(turn) - p.getZ(k) * Math.sin(turn) + du, p.getX(k) * Math.sin(turn) + p.getZ(k) * Math.cos(turn) + dv);
  mesh(g, stone, [x, 0, z], parent).castShadow = false;
}

export function slattedCeiling(m: Materials, still: THREE.Object3D) {
  const s = SLATS;
  const { h } = HALL;
  box(s.x1 - s.x0, 0.02, s.z1 - s.z0, m.ceilingDark, [s.x0, h - 0.03, s.z0], still);
  const lip = 0.22;
  for (const [w, d, x, z] of [
    [s.x1 - s.x0 + 2 * lip, lip, s.x0 - lip, s.z0 - lip],
    [s.x1 - s.x0 + 2 * lip, lip, s.x0 - lip, s.z1],
    [lip, s.z1 - s.z0, s.x0 - lip, s.z0],
    [lip, s.z1 - s.z0, s.x1, s.z0],
  ] as const) {
    box(w, h - s.y + 0.02, d, m.plaster, [x, s.y - 0.02, z], still);
  }
  const ledge = (w: number, d: number, x: number, z: number) => box(w, 0.02, d, m.warmGlow, [x, h - 0.1, z], still);
  ledge(s.x1 - s.x0 + 2 * lip, 0.05, s.x0 - lip, s.z0 - lip - 0.07);
  ledge(s.x1 - s.x0 + 2 * lip, 0.05, s.x0 - lip, s.z1 + lip + 0.02);
  ledge(0.05, s.z1 - s.z0, s.x0 - lip - 0.07, s.z0);
  ledge(0.05, s.z1 - s.z0, s.x1 + lip + 0.02, s.z0);
  const pitch = 0.15;
  const count = Math.floor((s.x1 - s.x0) / pitch);
  for (let i = 0; i < count; i++) {
    const x = s.x0 + (i + 0.5) * pitch;
    const lit = i % 11 === 5;
    box(lit ? 0.06 : 0.045, lit ? 0.05 : 0.11, s.z1 - s.z0, lit ? m.led : m.oak, [x - 0.0225, lit ? s.y + 0.03 : s.y, s.z0], still);
  }
}

export const COLUMNS: [number, number][] = [
  [-5.35, 9.6],
  [-5.35, 1.2],
  [8.42, 6.9],
  [8.42, -0.9],
];
export function column(m: Materials, still: THREE.Object3D, x: number, z: number) {
  const { h } = HALL;
  const drums = 4;
  for (let i = 0; i < drums; i++) slab(0.5, h / drums - 0.004, 0.5, m.travertine, [x, (i * h) / drums, z], still, 0.006);
  box(0.48, h, 0.48, m.blackMatte, [x - 0.24, 0, z - 0.24], still);
  slab(0.54, 0.12, 0.54, m.black, [x, 0, z], still);
  slab(0.515, 0.02, 0.515, m.brass, [x, 2.5, z], still);
}

export function wainscot(m: Materials, still: THREE.Object3D) {
  const { x0, z1 } = HALL;
  panels(0.03, 1.15, z1 + 1.8, m.walnut, [x0 + 0.015, 0, (z1 - 1.8) / 2], still, 0.6);
  box(0.05, 0.05, z1 + 1.8, m.walnut, [x0, 1.15, -1.8], still);
  for (let z = -1.5; z < z1 - 0.4; z += 0.6) box(0.015, 1.02, 0.02, m.black, [x0 + 0.03, 0.08, z], still);
}

export function restRoomDoor(m: Materials, still: THREE.Object3D) {
  const { x0 } = HALL;
  const restDoor = slab(0.045, 2.13, 1.0, m.walnut, [x0 - 0.06, 0, (REST_ROOM_DOOR[0] + REST_ROOM_DOOR[1]) / 2], still);
  restDoor.name = "Rest room door";
  rod([x0 - 0.02, 1.0, -3.02], [x0 + 0.03, 1.0, -3.02], 0.012, m.brass, still);
  const rest = sign(0.42, 0.14, { bg: "#17181a", lines: [{ text: "RESTROOMS", size: 0.5, y: 0.53, font: "Arial", weight: "600" }] });
  rest.position.set(x0 + 0.012, 2.35, -3.4);
  rest.rotation.y = Math.PI / 2;
  still.add(rest);
}

export function passCounter(m: Materials, still: THREE.Object3D) {
  const { x0, x1, z0, h } = HALL;
  box(PASS.x0 - x0, h, 0.14, m.beigeTile, [x0, 0, z0 - 0.14], still);
  box(PASS.x1 - PASS.x0, PASS.low, 0.14, m.greenTile, [PASS.x0, 0, z0 - 0.14], still);
  slab(PASS.x1 - PASS.x0, 0.05, 0.42, m.granite, [(PASS.x0 + PASS.x1) / 2, PASS.low, z0 - 0.08], still);
  panels(x1 - PASS.x0, h - PASS.high, 0.14, m.walnut, [(PASS.x0 + x1) / 2, PASS.high, z0 - 0.07], still);
  box(PASS.x1 - PASS.x0, 0.06, 0.2, m.brass, [PASS.x0, PASS.high - 0.06, z0 - 0.17], still);
  box(KITCHEN_DOOR[0] - PASS.x1, PASS.high, 0.14, m.walnut, [PASS.x1, 0, z0 - 0.14], still);
  box(x1 - KITCHEN_DOOR[1], PASS.high, 0.14, m.walnut, [KITCHEN_DOOR[1], 0, z0 - 0.14], still);
  box(KITCHEN_DOOR[1] - KITCHEN_DOOR[0], PASS.high - 2.15, 0.14, m.walnut, [KITCHEN_DOOR[0], 2.15, z0 - 0.14], still);
  for (let x = PASS.x0; x <= PASS.x1 + 0.01; x += (PASS.x1 - PASS.x0) / 8) rod([x, PASS.low, z0 - 0.07], [x, PASS.high, z0 - 0.07], 0.018, m.brass, still);
  pane(PASS.x1 - PASS.x0, 0.75, m.guard, [(PASS.x0 + PASS.x1) / 2, PASS.low + 0.42, z0 - 0.07], [0, 0, 0], still, { edge: m.glassEdge });
}

export function swingDoor(m: Materials) {
  const kitchenDoor = new THREE.Group();
  kitchenDoor.name = "Kitchen door";
  const kw = KITCHEN_DOOR[1] - KITCHEN_DOOR[0];
  slab(kw - 0.01, 2.13, 0.045, m.steel, [kw / 2, 0.01, 0], kitchenDoor);
  mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.055, 32).rotateX(Math.PI / 2), m.glass, [kw / 2, 1.55, 0], kitchenDoor);
  mesh(new THREE.TorusGeometry(0.17, 0.014, 10, 36), m.chrome, [kw / 2, 1.55, 0.02], kitchenDoor);
  return kitchenDoor;
}

export function buildShell(m: Materials) {
  const group = new THREE.Group();
  group.name = "Hall";
  const still = new THREE.Group();
  still.name = "Hall shell";
  group.add(still);
  const { x0, x1, z0, z1, h } = HALL;
  const [W, D] = [x1 - x0, z1 - z0];

  box(W, 0.1, D, m.ceilingDark, [x0, -0.102, z0], still);
  for (let x = x0, i = 0; x < x1 - 0.01; x += SLAB) for (let z = z0; z < z1 - 0.01; z += SLAB) stoneSlab(m.terrazzo, x, z, Math.min(SLAB, x1 - x), Math.min(SLAB, z1 - z), i++, still);
  jointed(m.terrazzo);
  for (const r of [WOOD_FLOOR_LEFT, WOOD_FLOOR_RIGHT]) {
    box(r.x1 - r.x0, 0.004, r.z1 - r.z0, m.parquet, [r.x0, 0, r.z0], still);
    const inner = r === WOOD_FLOOR_LEFT ? r.x1 : r.x0;
    box(0.02, 0.006, r.z1 - r.z0, m.brass, [inner - 0.01, 0, r.z0], still);
    box(r.x1 - r.x0, 0.006, 0.02, m.brass, [r.x0, 0, r.z0 - 0.01], still);
  }

  box(W, 0.1, D, m.ceiling, [x0, h, z0], still);
  slattedCeiling(m, still);

  const holes = (list: [number, number][], from: number): WallHole[] =>
    list.map(([a, b]) => ({ u0: a - from, u1: b - from, v0: WINDOW.sill, v1: WINDOW.top }));
  const doorHole = { u0: DOOR_BAY[0] - x0, u1: DOOR_BAY[1] - x0, v0: 0, v1: WINDOW.top };
  const front = wall(W, h, 0.14, m.plaster, [...holes(FRONT_WINDOWS, x0), doorHole]);
  front.position.set(x0, 0, z1);
  const side = wall(D, h, 0.14, m.plaster, holes(SIDE_WINDOWS, z0));
  side.rotation.y = -Math.PI / 2;
  side.position.set(x1 + 0.14, 0, z0);
  still.add(front, side);
  for (const [a, b] of FRONT_WINDOWS) {
    const u = windowUnit(m, b - a, WINDOW.sill, WINDOW.top, b - a > 2.6 ? 3 : 2);
    u.position.set((a + b) / 2, 0, z1 + 0.16);
    slab(b - a + 0.06, 0.04, 0.3, m.travertine, [(a + b) / 2, WINDOW.sill - 0.04, z1 + 0.02], still);
    still.add(u);
  }
  for (const [a, b] of SIDE_WINDOWS) {
    const u = windowUnit(m, b - a, WINDOW.sill, WINDOW.top, 3);
    u.position.set(x1 + 0.16, 0, (a + b) / 2);
    u.rotation.y = Math.PI / 2;
    slab(0.3, 0.04, b - a + 0.06, m.travertine, [x1 + 0.02, WINDOW.sill - 0.04, (a + b) / 2], still);
    still.add(u);
  }
  const [bay0, bay1] = DOOR_BAY;
  for (const [a, b] of [
    [bay0, DOOR.x0],
    [DOOR.x1, bay1],
  ] as const) {
    const u = windowUnit(m, b - a, 0.02, WINDOW.top, 1, DOOR.h);
    u.position.set((a + b) / 2, 0, z1 + 0.16);
    still.add(u);
  }
  box(bay1 - bay0, 0.1, 0.36, m.granite, [bay0, -0.095, z1], still).name = "Door sill";
  const over = windowUnit(m, DOOR.x1 - DOOR.x0, DOOR.h, WINDOW.top, 2, DOOR.h);
  over.position.set((DOOR.x0 + DOOR.x1) / 2, 0, z1 + 0.16);
  still.add(over);
  const leaf = (DOOR.x1 - DOOR.x0) / 2;
  const doors = ([-1, 1] as const).map((hinge) => {
    const d = glazedDoor(m, leaf, DOOR.h, hinge);
    d.name = hinge < 0 ? "Front door left" : "Front door right";
    d.position.set(hinge < 0 ? DOOR.x0 : DOOR.x1, 0, z1 + 0.16);
    group.add(d);
    return d;
  });
  slab(2.6, 0.012, 1.6, m.rubber, [AISLE, 0, z1 - 1.0], still, 0.004);

  const left = wall(D, h, 0.14, m.plaster, [{ u0: REST_ROOM_DOOR[0] - z0, u1: REST_ROOM_DOOR[1] - z0, v0: 0, v1: 2.15 }]);
  left.rotation.y = -Math.PI / 2;
  left.position.set(x0, 0, z0);
  still.add(left);
  wainscot(m, still);
  restRoomDoor(m, still);

  passCounter(m, still);
  const kitchenDoor = swingDoor(m);
  kitchenDoor.position.set(KITCHEN_DOOR[0], 0, z0 - 0.07);
  group.add(kitchenDoor);

  for (const [x, z] of COLUMNS) column(m, still, x, z);

  const skirt = (w: number, d: number, x: number, z: number) => box(w, 0.12, d, m.black, [x, 0, z], still);
  skirt(PASS.x0 - x0, 0.012, x0, z0);
  for (const [a, b] of FRONT_WINDOWS) skirt(b - a + 0.6, 0.012, a - 0.3, z1 - 0.012);
  skirt(0.012, D, x1 - 0.012, z0);

  const fixtures = new THREE.Group();
  const put = (o: THREE.Object3D, at: V3, yaw = 0) => {
    o.position.set(...at);
    o.rotation.y = yaw;
    fixtures.add(o);
  };
  const sprinkler = createSprinkler();
  const speaker = createCeilingSpeaker();
  for (const [x, z] of [[-9.8, 2], [-9.8, 8], [11.2, 3], [11.2, 9]] as const) {
    put(sprinkler.clone(), [x, h, z]);
    put(speaker.clone(), [x + 0.9, h, z + 1.2]);
  }
  put(createDomeCamera(), [7.9, SLATS.y - 0.02, 11.6]);
  put(createDomeCamera(), [9.2, h, -3.8]);
  put(createExitSign(), [6.2, 2.95 + 0.6, z1 - 0.05], Math.PI);
  put(createExitSign(), [12.8, 2.45, z0 + 0.04]);
  still.add(fixtures);
  fuse(still);
  return { group, doors, kitchenDoor };
}
const AISLE = 6.2;
