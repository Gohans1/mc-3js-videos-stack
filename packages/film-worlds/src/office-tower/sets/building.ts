import { metreUv, standModel } from "film-stage/assets";
import { box, shadowed } from "film-stage/set-kit";
import { createCanvasTexture } from "film-stage/canvas";
import * as THREE from "three";

import { grounded } from "../floor-shade";
import { clearGlass, safetyDots } from "../glass";
import { HANGING, LAMPS } from "../hook-plan";
import { asWritten, frameRect, plain, type Say, tag, textPlane, type V3 } from "../kit";
import {
  type Area,
  BOSS_DOOR,
  BOSS_ROOM,
  CEILING,
  CORRIDOR,
  PARTITION_TOP,
  ROOMS,
  SILL,
  WINDOW_TOP,
  WINDOW_Z,
} from "../layout";
import { loadRealSurface } from "../load";
import { worldUrl } from "../url";
import { loadProp } from "../props";
import { type Dressing, dressOffice, framed, type Print } from "./dressing";
import { createCurtain } from "../curtain";
import { acousticCeiling, battenFront, battens, carpetTiles, drapery, grainAlongZ, limewash, linenPaper, oak as oakVeneer, paintedOak, repaint, uprightGrain, walnut as walnutVeneer, wallUv } from "./finishes";
import { createElevator, ELEVATOR } from "./elevator";
import { closedDoor } from "./joinery";

const WALL = 0.12;

export const CEILING_PANELS = {
  owen: LAMPS,
  left: [[-4.6, -2.2]],
  right: [[3.4, -2.2]],
  corridor: [
    [-7.3, 1.15],
    [-4.9, 1.15],
    [-2.5, 1.15],
    [-0.1, 1.15],
    [2.3, 1.15],
  ],
  boss: [
    [6.6, -1.4],
    [9, -1.4],
    [6.6, 1.6],
    [9, 1.6],
  ],
} as const;

export function panelTexture() {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 512;
  const x = c.getContext("2d")!;
  x.fillStyle = "#8f8f8d";
  x.fillRect(0, 0, 256, 512);
  for (const cx of [72, 184]) {
    const g = x.createLinearGradient(cx - 52, 0, cx + 52, 0);
    g.addColorStop(0, "#a5a5a2");
    g.addColorStop(0.28, "#f4f3ee");
    g.addColorStop(0.72, "#f4f3ee");
    g.addColorStop(1, "#a5a5a2");
    x.fillStyle = g;
    x.fillRect(cx - 52, 10, 104, 492);
  }
  x.strokeStyle = "rgba(70,70,70,0.35)";
  x.lineWidth = 2;
  for (let y = 26; y < 512; y += 24) {
    x.beginPath();
    x.moveTo(8, y);
    x.lineTo(248, y);
    x.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function ceilingPanel(map: THREE.Texture, w = 0.56, l = 1.16) {
  const g = new THREE.Group();
  g.name = "Ceiling panel";
  const brass = plain("#9a8260", 0.38, 0.9, "Brushed brass");
  const rim = frameRect(w + 0.07, l + 0.07, 0.035, 0.05, brass);
  rim.position.y = -0.02;
  rim.rotation.x = Math.PI / 2;
  rim.position.z = -(l + 0.07) / 2;
  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(w, l),
    new THREE.MeshStandardMaterial({
      name: "Panel diffuser",
      map,
      emissive: "#fffaf3",
      emissiveMap: map,
      emissiveIntensity: 3.6,
      roughness: 0.5,
    }),
  );
  face.rotation.x = Math.PI / 2;
  face.position.y = -0.012;
  g.add(rim, face);
  return g;
}

const DOTS_AT = 1.02;
export const DOOR_LEAF = { w: 1.054, h: PARTITION_TOP - 0.082, stile: 0.06, rail: 0.1 };

export function cityBackdrop(map: THREE.Texture, at: V3, brightness = 2.6, toward = Math.PI) {
  const arc = THREE.MathUtils.degToRad(88);
  const radius = 160;
  const height = (radius * arc * 9) / 16;
  const city = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius, height, 64, 1, true, toward - arc / 2, arc),
    new THREE.MeshBasicMaterial({ name: "City backdrop", map, color: new THREE.Color().setScalar(brightness), side: THREE.BackSide, fog: false }),
  );
  city.name = "City outside";
  city.position.set(...at);
  return city;
}

const SATIN = 2.8;
export const satinParquet = async () => {
  const parquet = await loadRealSurface("textures/herringbone_parquet/", { breakTiling: false });
  parquet.roughness = SATIN;
  parquet.normalScale.setScalar(0.55);
  return parquet;
};
export const woolRug = () => loadRealSurface("textures/Carpet016/", {}).then((m) => repaint(m, "#a9a193", 0.6, "Wool rug"));
export const loadSkyline = async () => {
  const skyline = await new THREE.TextureLoader().loadAsync(worldUrl("textures/agy/city_day.jpg"));
  skyline.colorSpace = THREE.SRGBColorSpace;
  skyline.anisotropy = 8;
  return skyline;
};

const LIBRARY = {
  blue: () => limewash("#a3c2d8"),
  cream: () => linenPaper("#d9cfbd"),
  ceilingOver: () => acousticCeiling(),
  parquet: satinParquet,
  plank: () => loadRealSurface("textures/laminate_floor_02/", { breakTiling: false }),
  carpet: () => carpetTiles(),
  walnut: () => walnutVeneer(),
  oak: () => oakVeneer(),
  rugWool: woolRug,
  plantTall: () => loadProp("models/potted_plant_01/potted_plant_01_1k.gltf", "Tall plant"),
  plantWide: () => loadProp("models/potted_plant_02/potted_plant_02_1k.gltf", "Terracotta plant"),
  linen: () => drapery("#8a8479"),
  skyline: loadSkyline,
  doorGrey: () => paintedOak(),
};
type Need = keyof typeof LIBRARY;
type Library = { [K in Need]: Awaited<ReturnType<(typeof LIBRARY)[K]>> };

export interface BuildingOptions {
  areas?: readonly Area[];
  parts?: readonly string[];
  say?: Say;
}

export type Building = Awaited<ReturnType<typeof buildBuilding>>;
export const doorSteel = () => plain("#c3c6c9", 0.25, 0.95, "Steel");

export function doorSign(name: string, x: number, parent: THREE.Object3D, say: Say = asWritten) {
  const plate = textPlane(say(name), 0.72, 0.095);
  plate.position.set(x, 1.66, 0.006);
  const role = textPlane(say("Product Engineering"), 0.4, 0.036, { font: "400" });
  role.position.set(x, 1.565, 0.006);
  for (const o of [plate, role]) {
    o.renderOrder = 3;
    tag(o, "door-sign");
  }
  parent.add(plate, role);
  return parent;
}

export function doorPull(x: number, parent: THREE.Object3D, steel: THREE.Material) {
  const handle = tag(box(0.03, 0.42, 0.03, steel, [x, 0.9, 0.07], parent), "door-pull");
  handle.name = "Door pull";
  for (const y of [0.95, 1.25]) tag(box(0.02, 0.02, 0.07, steel, [x + 0.005, y, 0], parent), "door-pull");
  return parent;
}

export async function buildBuilding(d: Dressing | undefined, opts: BuildingOptions = {}) {
  const { say = asWritten } = opts;
  const group = new THREE.Group();
  group.name = "Office floor";
  const m = {} as Library;
  const sections: { part: string; areas: readonly Area[]; needs: readonly Need[]; make: () => void }[] = [];
  const add = (part: string, areas: readonly Area[], needs: readonly Need[], make: () => void) => {
    if (opts.parts && !opts.parts.includes(part)) return;
    if (opts.areas && !areas.some((a) => opts.areas!.includes(a))) return;
    sections.push({ part, areas, needs, make });
  };
  const ROOMS_ALL = ["left", "owen", "right", "corridor", "boss"] as const;

  let black!: THREE.MeshStandardMaterial;
  let sill!: THREE.MeshStandardMaterial;
  let skirting!: THREE.MeshStandardMaterial;
  let steel!: THREE.MeshStandardMaterial;
  let slabMat!: THREE.MeshStandardMaterial;
  let glass!: ReturnType<typeof clearGlass>;
  let windowGlass!: ReturnType<typeof clearGlass>;
  const slab = (x0: number, x1: number, z0: number, z1: number, y: number, mat: THREE.Material) => {
    const thick = 0.2;
    return box(x1 - x0, thick, z1 - z0, mat, [x0, y === 0 ? -thick : y, z0], group);
  };
  const { x0: cx0, x1: cx1, z0: cz0, z1: cz1 } = CORRIDOR;
  const { x0: bx0, x1: bx1, z0: bz0, z1: bz1 } = BOSS_ROOM;
  const across: Partial<Record<Area, readonly [number, number]>> = { ...ROOMS, corridor: [cx0, cx1], boss: [bx0, bx1] };
  const cut = (x0: number, x1: number): [number, number] => {
    const spans = (opts.areas ?? []).flatMap((a) => (across[a] ? [across[a]] : []));
    return spans.length ? [Math.max(x0, Math.min(...spans.map((s) => s[0]))), Math.min(x1, Math.max(...spans.map((s) => s[1])))] : [x0, x1];
  };
  add("plank-floor", ["left", "owen", "right"], ["plank"], () => slab(...cut(ROOMS.left[0], ROOMS.right[1]), WINDOW_Z, cz0, 0, m.plank));
  add("carpet-floor", ["corridor"], ["carpet"], () => slab(cx0, cx1, cz0, cz1, 0, m.carpet));
  add("parquet-floor", ["boss"], ["parquet"], () => slab(bx0, bx1, bz0, bz1, 0, m.parquet));
  add("concrete-ceiling-slab", ROOMS_ALL, [], () => slab(...cut(cx0 - 1, bx1 + 0.2), WINDOW_Z - 0.3, bz1 + 0.2, CEILING + 0.01, slabMat));
  const rooms: [number, number, number, number, keyof typeof CEILING_PANELS, number, number][] = [
    [ROOMS.left[0] + 0.06, ROOMS.left[1] - 0.06, WINDOW_Z, -0.05, "left", 0.3, 0.6],
    [ROOMS.owen[0] + 0.06, ROOMS.owen[1] - 0.06, WINDOW_Z, -0.05, "owen", 0.3, 0.6],
    [ROOMS.right[0] + 0.06, ROOMS.right[1], WINDOW_Z, -0.05, "right", 0.3, 0.6],
    [cx0, cx1, cz0 + 0.05, cz1, "corridor", 0.6, 0.3],
    [bx0 + WALL, bx1, bz0, bz1, "boss", 0.3, 0.6],
  ];
  for (const [x0, x1, z0, z1, key, dx, dz] of rooms) {
    const [px, pz] = CEILING_PANELS[key][0]!;
    add("suspended-ceiling", [key], ["ceilingOver"], () => void m.ceilingOver(x0, x1, z0, z1, CEILING, [px + dx, pz + dz], group));
  }

  const pane = (w: number, h: number, at: V3, ry: number, mat: THREE.Material) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    mesh.position.set(...at);
    mesh.rotation.y = ry;
    mesh.renderOrder = 2;
    group.add(mesh);
    return mesh;
  };

  const windowWall = (x0: number, x1: number, inside: THREE.Material, bays: number) => {
    const w = x1 - x0;
    wallUv(box(w, SILL, WALL, inside, [x0, 0, WINDOW_Z - WALL], group));
    box(w, 0.09, 0.014, skirting, [x0, 0, WINDOW_Z], group);
    wallUv(box(w, CEILING - WINDOW_TOP, WALL, inside, [x0, WINDOW_TOP, WINDOW_Z - WALL], group));
    box(w, 0.045, 0.2, sill, [x0, SILL - 0.01, WINDOW_Z - WALL], group);
    box(w, 0.06, 0.1, black, [x0, WINDOW_TOP - 0.06, WINDOW_Z - 0.1], group);
    for (let i = 0; i <= bays; i++)
      box(0.07, WINDOW_TOP - SILL, 0.11, black, [x0 + (w - 0.07) * (i / bays), SILL, WINDOW_Z - 0.11], group);
    pane(w, WINDOW_TOP - SILL, [(x0 + x1) / 2, (SILL + WINDOW_TOP) / 2, WINDOW_Z - 0.06], 0, windowGlass);
  };
  add("window-wall", ["left"], ["blue"], () => windowWall(ROOMS.left[0], ROOMS.left[1], m.blue, 4));
  add("window-wall", ["owen"], ["blue"], () => windowWall(ROOMS.owen[0], ROOMS.owen[1], m.blue, 4));
  add("window-wall", ["right"], ["blue"], () => windowWall(ROOMS.right[0], ROOMS.right[1], m.blue, 2));
  add("window-wall", ["boss"], ["blue"], () => windowWall(bx0, bx1, m.blue, 4));

  const crossWall = (x: number, z0: number, z1: number, mat: THREE.Material, thick = WALL) => {
    box(thick, CEILING, z1 - z0, mat, [x - thick / 2, 0, z0], group);
    for (const s of [-1, 1])
      box(0.014, 0.09, z1 - z0, skirting, [x + (s * thick) / 2 - (s < 0 ? 0.014 : 0), 0, z0], group);
  };
  for (const [x, between] of [[ROOMS.left[0], ["left"]], [ROOMS.owen[0], ["left", "owen"]], [ROOMS.owen[1], ["owen", "right"]]] as const)
    add("interior-wall", between, ["blue"], () => crossWall(x, WINDOW_Z, -0.06, m.blue));

  const partition = (x0: number, x1: number, bays: number, name: string, doorBay: number, swinging = false) => {
    const w = x1 - x0;
    box(w, CEILING - PARTITION_TOP, 0.1, m.blue, [x0, PARTITION_TOP, -0.05], group);
    box(w, 0.07, 0.12, black, [x0, PARTITION_TOP - 0.07, -0.06], group);
    const pitch = (w - 0.07) / bays;
    for (let i = 0; i <= bays; i++)
      box(0.07, PARTITION_TOP, 0.11, black, [x0 + pitch * i, 0, -0.055], group);
    const from = swinging ? x0 + pitch : x0;
    box(x1 - from, 0.1, 0.12, black, [from, 0, -0.06], group);
    pane(x1 - from, PARTITION_TOP - 0.17, [(from + x1) / 2, PARTITION_TOP / 2 + 0.02, 0], 0, glass);
    for (let i = swinging ? 1 : 0; i < bays; i++) {
      const row = safetyDots(pitch - 0.07);
      row.position.set(x0 + pitch * (i + 0.5) + 0.035, DOTS_AT, 0.004);
      group.add(row);
    }
    if (!swinging) {
      doorPull(x0 + pitch * doorBay + 0.16, group, steel);
      doorSign(name, x0 + pitch * (doorBay + 0.5) + 0.04, group, say);
      return undefined;
    }
    const { w: lw, h: lh, stile, rail } = DOOR_LEAF;
    const leaf = tag(new THREE.Group(), "glass-door");
    leaf.name = `${name} door`;
    leaf.position.set(x0 + pitch - 0.004, 0.008, 0);
    for (const x of [-lw, -stile]) box(stile, lh, 0.045, black, [x, 0, -0.0225], leaf);
    for (const [y, h] of [[0, rail], [lh - stile, stile]] as const) box(lw - 2 * stile, h, 0.045, black, [-lw + stile, y, -0.0225], leaf);
    doorPull(-lw + 0.012, leaf, steel);
    const whole = new THREE.Group();
    const sheet = new THREE.Mesh(new THREE.PlaneGeometry(lw - 2 * stile, lh - rail - stile), glass);
    sheet.position.set(-lw / 2, (rail + lh - stile) / 2, 0);
    sheet.renderOrder = 2;
    const row = safetyDots(lw - 2 * stile);
    row.position.set(-lw / 2, DOTS_AT, 0.004);
    whole.add(sheet, row);
    doorSign(name, -lw / 2, whole, say);
    leaf.add(whole);
    group.add(leaf);
    return { leaf, glass: whole };
  };
  let door: { leaf: THREE.Group; glass: THREE.Group } | undefined;
  add("glass-partition", ["left", "corridor"], ["blue"], () => void partition(ROOMS.left[0], ROOMS.left[1], 4, "CLARA VOSS", 2));
  add("glass-door", ["owen", "corridor"], ["blue"], () => (door = partition(ROOMS.owen[0], ROOMS.owen[1], 4, "OWEN HARTLEY", 0, true)));
  add("glass-partition", ["right", "corridor"], ["blue"], () => void partition(ROOMS.right[0], ROOMS.right[1], 2, "DEREK HALE", 0));

  const [ez0, ez1] = [ELEVATOR.door[1] - ELEVATOR.open / 2, ELEVATOR.door[1] + ELEVATOR.open / 2];
  add("corridor-wall", ["corridor"], ["cream"], () => {
    box(cx1 - cx0, CEILING, WALL, m.cream, [cx0, 0, cz1], group);
    box(cx1 - cx0, 0.1, 0.016, skirting, [cx0, 0, cz1 - 0.016], group);
    for (const [z0, z1] of [[cz0, ez0], [ez1, cz1]] as const) {
      box(WALL, CEILING, z1 - z0, m.cream, [cx0 - WALL, 0, z0], group);
      box(0.016, 0.1, z1 - z0, skirting, [cx0, 0, z0], group);
    }
    box(WALL, CEILING - ELEVATOR.high, ez1 - ez0, m.cream, [cx0 - WALL, ELEVATOR.high, ez0], group);
  });
  let elevator: ReturnType<typeof createElevator> | undefined;
  add("elevator", ["corridor"], [], () => {
    elevator = createElevator(say);
    group.add(elevator.group);
  });
  let curtain: ReturnType<typeof createCurtain> | undefined;
  add("curtain", ["owen"], ["linen"], () => {
    curtain = createCurtain(m.linen);
    group.add(curtain.group);
  });
  add("corridor-wall", ["corridor"], ["cream"], () => void box(ROOMS.left[0] - cx0, CEILING, WALL, m.cream, [cx0, 0, cz0 - WALL], group));

  add("closed-door", ["corridor"], ["doorGrey"], () => {
    for (const x of [-7.1, -3.95, -0.35, 2.55]) {
      const closed = closedDoor({ leaf: m.doorGrey, trim: skirting, steel });
      closed.position.set(x, 0, cz1);
      closed.rotation.y = Math.PI;
      group.add(closed);
    }
  });

  const art = (print: Print, w: number, h: number, at: V3, ry: number, wood: string, mat?: number) => {
    const f = framed(d!, print, w, h, wood, mat);
    f.position.set(...at);
    f.rotation.y = ry;
    group.add(f);
    return f;
  };
  const hallPrints: [number, Print | null][] = [[HANGING.hallPrint.at[0], null], [1.25, "print_e"], [-5.5, "print_f"]];
  for (const [x, print] of hallPrints) {
    add("hall-wood-panel", ["corridor"], ["oak"], () => {
      const width = 1.44;
      const panel = battens(width, CEILING, m.oak, { board: 0.16 });
      panel.position.set(x + width / 2, 0, cz1);
      panel.rotation.y = Math.PI;
      group.add(panel);
    });
    if (print && d)
      add(`framed-${print.replace("_", "-")}`, ["corridor"], [], () => void art(print, 0.6, 0.8, [x, HANGING.hallPrint.at[1], cz1 - battenFront() - 0.002], Math.PI, "#5a3c22"));
  }

  const doorWall = (z0: number, z1: number, y0: number) => {
    wallUv(box(WALL, CEILING - y0, z1 - z0, m.blue, [bx0, y0, z0], group));
    if (!y0) box(0.014, 0.09, z1 - z0, skirting, [bx0 + WALL, 0, z0], group);
  };
  add("boss-room-wall", ["right", "boss", "corridor"], ["blue"], () => {
    doorWall(bz0, BOSS_DOOR.z0, 0);
    doorWall(BOSS_DOOR.z1, bz1, 0);
    doorWall(BOSS_DOOR.z0, BOSS_DOOR.z1, BOSS_DOOR.h);
    for (const z of [BOSS_DOOR.z0 - 0.05, BOSS_DOOR.z1 - 0.02])
      box(WALL + 0.05, BOSS_DOOR.h + 0.07, 0.07, black, [bx0 - 0.025, 0, z], group);
    box(WALL + 0.05, 0.07, BOSS_DOOR.z1 - BOSS_DOOR.z0, black, [bx0 - 0.025, BOSS_DOOR.h, BOSS_DOOR.z0], group);
  });
  add("boss-room-wall", ["boss"], ["cream"], () => {
    box(bx1 - bx0, CEILING, WALL, m.cream, [bx0, 0, bz1], group);
    box(WALL, CEILING, bz1 - bz0, m.cream, [bx1, 0, bz0], group);
  });

  add("boss-door", ["boss", "corridor"], ["walnut"], () => {
    const leaf = new THREE.Group();
    leaf.name = "Boss's office door";
    const leafWidth = BOSS_DOOR.z1 - BOSS_DOOR.z0 - 0.08;
    uprightGrain(box(0.045, BOSS_DOOR.h - 0.02, leafWidth, m.walnut, [0, 0.01, 0], leaf));
    box(0.018, 0.018, 0.13, steel, [0.09, 1.03, leafWidth - 0.18], leaf).name = "Boss door lever";
    box(0.06, 0.018, 0.018, steel, [0.04, 1.03, leafWidth - 0.068], leaf);
    box(0.006, 0.16, 0.045, steel, [0.045, 0.95, leafWidth - 0.082], leaf);
    for (const y of [0.25, 1.1, 1.9]) box(0.03, 0.1, 0.02, steel, [0.02, y, -0.018], leaf);
    leaf.position.set(bx0 + WALL + 0.05, 0, BOSS_DOOR.z1 + 0.07);
    group.add(leaf);
  });
  add("light-switch", ["boss"], [], () => {
    box(0.012, 0.085, 0.085, skirting, [bx0 + WALL, 1.08, BOSS_DOOR.z0 - 0.22], group).name = "Light switch";
  });

  add("boss-bookshelves", ["boss"], ["walnut"], () => {
    const shelving = new THREE.Group();
    shelving.name = "Walnut wall unit";
    const depth = 0.42;
    const z0 = -4.0;
    const z1 = -1.15;
    box(0.03, 2.6, z1 - z0, m.walnut, [depth - 0.03, 0, z0], shelving);
    grainAlongZ(box(depth, 0.72, z1 - z0, m.walnut, [0, 0.02, z0], shelving));
    for (let i = 1; i < 4; i++)
      box(0.004, 0.66, 0.006, black, [-0.003, 0.05, z0 + ((z1 - z0) * i) / 4], shelving);
    for (const [i, z] of [z0, z1 - 0.05, (z0 + z1) / 2].entries()) {
      const uv = uprightGrain(box(depth, 2.6, 0.05, m.walnut, [0, 0, z], shelving)).geometry.getAttribute("uv");
      for (let k = 0; k < uv.count; k++) uv.setY(k, uv.getY(k) + 0.37 * i);
    }
    for (const y of [1.2, 1.68, 2.16, 2.58]) grainAlongZ(box(depth, 0.035, z1 - z0, m.walnut, [0, y, z0], shelving));
    const strip = new THREE.MeshStandardMaterial({ color: "#d8cbb4", emissive: "#ffcf94", emissiveIntensity: 1.8 });
    const glow = new THREE.MeshBasicMaterial({
      name: "Shelf light",
      color: "#ffb469",
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      map: createCanvasTexture(0.1, 0.34, (c, w, h) => {
        const fade = c.createLinearGradient(0, 0, 0, h);
        fade.addColorStop(0, "#8a8a8a");
        fade.addColorStop(0.35, "#3a3a3a");
        fade.addColorStop(1, "#000000");
        c.fillStyle = fade;
        c.fillRect(0, 0, w, h);
      }, { pxPerM: 400 }),
    });
    for (const y of [1.195, 1.675, 2.155]) {
      const led = box(0.012, 0.008, z1 - z0 - 0.12, strip, [0.05, y - 0.006, z0 + 0.06], shelving);
      led.castShadow = false;
      const wash = new THREE.Mesh(new THREE.PlaneGeometry(z1 - z0 - 0.1, 0.34), glow);
      wash.name = "Shelf light on the back panel";
      wash.rotation.y = -Math.PI / 2;
      wash.position.set(depth - 0.032, y - 0.17, (z0 + z1) / 2);
      shelving.add(wash);
    }
    shelving.position.x = bx1 - depth;
    group.add(shelving);
  });

  add("walnut-credenza", ["boss"], ["walnut", "oak"], () => {
    const credenza = new THREE.Group();
    credenza.name = "Walnut credenza";
    box(1.5, 0.04, 0.5, m.walnut, [0, 0.7, 0], credenza);
    box(1.46, 0.62, 0.46, m.oak, [0.02, 0.08, 0.02], credenza);
    for (const x of [0.5, 0.98]) box(0.006, 0.6, 0.004, black, [x, 0.09, 0.479], credenza);
    for (const x of [0.04, 1.4]) box(0.06, 0.08, 0.4, black, [x, 0, 0.05], credenza);
    credenza.position.set(5.85, 0, bz0 + 0.06);
    group.add(credenza);
  });

  add("slatted-walnut-wall", ["boss"], ["walnut"], () => {
    const feature = battens(bz1 + 1.15, CEILING, m.walnut, { board: 0.07, gap: 0.016, depth: 0.03, plinth: 0.04 });
    feature.position.set(bx1, 0, -1.15);
    feature.rotation.y = -Math.PI / 2;
    group.add(feature);
  });
  if (d) {
    add("boss-painting", ["boss"], [], () => void art("painting", 1.15, 1.5, [bx1 - battenFront(0.03) - 0.002, 1.62, 0.15], -Math.PI / 2, "#b59a63", 0));
    add("framed-print-g", ["boss"], [], () => void art("print_g", 0.75, 1.0, [bx0 + WALL + 0.002, 1.62, -1.6], Math.PI / 2, "#2a2a2c", 0.06));
  }

  add("wool-rug", ["boss"], ["rugWool"], () => {
    const rug = new THREE.Mesh(metreUv(new THREE.PlaneGeometry(2.6, 3.6)), m.rugWool);
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(9.1, 0.006, -0.9);
    rug.receiveShadow = true;
    group.add(rug);
  });

  const put = (model: THREE.Object3D, height: number, at: V3, ry = 0) => {
    const stood = standModel(shadowed(model.clone()), height);
    stood.position.set(...at);
    stood.rotation.y = ry;
    group.add(stood);
    return stood;
  };
  add("potted-plant-tall", ["boss"], ["plantTall"], () => (grounded(put(m.plantTall, 1.5, [5.1, 0, -3.1], 0.6)).name = "Boss plant"));
  add("potted-plant-tall", ["owen"], ["plantTall"], () => (grounded(put(m.plantTall, 1.45, [-1.75, 0, -3.5], 1.9)).name = "Owen plant"));
  add("potted-plant-terracotta", ["corridor"], ["plantWide"], () => void grounded(put(m.plantWide, 0.9, [3.4, 0, 2.0], 0.4)));
  add("potted-plant-terracotta", ["left"], ["plantWide"], () => void grounded(put(m.plantWide, 0.95, [-6.6, 0, -3.95], 2.2)));
  add("potted-plant-tall", ["right"], ["plantTall"], () => void grounded(put(m.plantTall, 1.35, [4.1, 0, -3.95], 2.6)));
  add("potted-plant-terracotta", ["boss"], ["plantWide"], () => void grounded(put(m.plantWide, 0.85, [10.15, 0, 2.85], 1.2)));

  let hung = {} as ReturnType<typeof dressOffice>["hung"];
  let bossLoose = {} as ReturnType<typeof dressOffice>["bossLoose"];
  if (d)
    add("office-dressing", ROOMS_ALL, [], () => {
      const dressed = dressOffice(d, { areas: opts.areas, say });
      ({ hung, bossLoose } = dressed);
      group.add(dressed.group);
    });

  const lamps: THREE.Object3D[] = [];
  let map: THREE.CanvasTexture | undefined;
  for (const [room, spots] of Object.entries(CEILING_PANELS) as [keyof typeof CEILING_PANELS, readonly (readonly [number, number])[]][])
    add("ceiling-light-panel", [room], [], () => {
      map ??= panelTexture();
      for (const [x, z] of spots) {
        const p = ceilingPanel(map);
        p.position.set(x, CEILING - 0.004, z);
        if (room === "corridor") p.rotation.y = Math.PI / 2;
        if (room === "owen") lamps.push(p);
        group.add(p);
      }
    });

  let city: ReturnType<typeof cityBackdrop> | undefined;
  add("city-backdrop", ["outside"], ["skyline"], () => {
    city = cityBackdrop(m.skyline, [2, 1.4, 0]);
    group.add(city);
  });

  const needs = [...new Set(sections.flatMap((s) => s.needs))];
  const loadInFilmDrawOrder = (wanted: Need[]) => Promise.all(wanted.map(async (need) => Object.assign(m, { [need]: await LIBRARY[need]() })));
  await loadInFilmDrawOrder(needs.filter((need) => need !== "doorGrey"));
  black = plain("#23272c", 0.38, 0.55, "Black aluminium");
  sill = plain("#2a2e33", 0.68, 0.1, "Powder-coated sill");
  skirting = plain("#d6d4ce", 0.5, 0, "Skirting");
  await loadInFilmDrawOrder(needs.filter((need) => need === "doorGrey"));
  steel = doorSteel();
  glass = clearGlass("Partition glass", { color: "#4d5f5d", face: 0.02, edge: 0.4, lamps: false });
  windowGlass = clearGlass("Window glass", { color: "#7d9694", face: 0.03, edge: 0.25, lamps: false });
  Object.assign(glass, { roughness: 0.05, envMapIntensity: 0.35 });
  Object.assign(windowGlass, { roughness: 0.04, envMapIntensity: 0.8 });
  slabMat = plain("#d9d9d6", 0.9, 0, "Concrete slab");
  slabMat.shadowSide = THREE.DoubleSide;
  for (const s of sections) {
    const from = group.children.length;
    s.make();
    for (const o of group.children.slice(from)) {
      if (s.part !== "office-dressing") o.userData.part ??= s.part;
      o.userData.areas ??= s.areas;
    }
  }

  return { group, door: door!, lamps, hung, bossLoose, city: city!, elevator: elevator!, curtain: curtain! };
}
