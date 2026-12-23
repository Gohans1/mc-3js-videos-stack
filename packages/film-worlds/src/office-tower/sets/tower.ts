import { createCanvasTexture } from "film-stage/canvas";
import { box } from "film-stage/set-kit";
import * as THREE from "three";

import { clearGlass } from "../glass";
import { asWritten, plain, type Say, tag } from "../kit";
import { OWEN_SEAT, FLOOR_PITCH, LAPTOP_AT, STAFF_ROOM, TOWER_X } from "../layout";
import { loadRealSurface } from "../load";
import { paintCard, PAPER_WHITE } from "../screens";
import { SCENE } from "../story-plan";
import { type Dressing, dressStaffRoom } from "./dressing";
import { ceilingPanel, panelTexture } from "./building";
import { acousticCeiling, limewash, linenPaper, paintedOak, stone } from "./finishes";
import { employeeDesk, type Furniture, makeLaptop, seatChair } from "./furniture";
import { closedDoor, skirtingBoard } from "./joinery";

export const STAFF = [
  { name: "CLARA VOSS", wall: "#a69bc9" },
  { name: "DEREK HALE", wall: "#93b7d3" },
  { name: "YUNA PARK", wall: "#dcc7a8" },
  { name: "LEO BRANDT", wall: "#a4bf98" },
  { name: "OWEN HARTLEY", wall: "#a9c6da" },
] as const;

export const floorY = (i: number) => (STAFF.length - 1 - i) * FLOOR_PITCH;
export const CARD_TIMES = [22.25, 22.8, 23.6, 24.25, 24.7];

function paintGlimpse(c: CanvasRenderingContext2D, w: number, h: number, drop: number, seed: number) {
  c.fillStyle = "#10151a";
  c.fillRect(0, 0, w, h);
  c.fillStyle = "#c9b48a";
  for (let i = 0; i < 3; i++) c.fillRect(w * (0.12 + 0.3 * ((i + seed) % 3)), h * (0.2 + i * 0.035), w * (0.2 - i * 0.04), h * 0.01);
  c.fillStyle = "#1d252c";
  c.fillRect(0, h * 0.74, w, h * 0.26);
  c.fillStyle = "#8d938f";
  c.fillRect(0, 0, w, h * drop);
  c.fillStyle = "rgba(40,46,50,0.55)";
  for (let y = 0; y < h * drop; y += h / 70) c.fillRect(0, y, w, h / 260);
}

const random = (n: number) => (((Math.sin(n * 91.17) * 43758.5453) % 1) + 1) % 1;

export function skyMirrors() {
  return [0.18, 0.42, 0.66, 0.3].map((drop, i) => {
    const glow = createCanvasTexture(1.6, 2.75, (c, cw, ch) => paintGlimpse(c, cw, ch, drop, i), { pxPerM: 220 });
    return new THREE.MeshPhysicalMaterial({
      name: "Sky-coated glass",
      color: "#7d95a6",
      metalness: 0.95,
      roughness: 0.03,
      envMapIntensity: 1,
      emissive: "#ffffff",
      emissiveMap: glow,
      emissiveIntensity: 0.42,
    });
  });
}

export function mirrorPane(mirrors: readonly THREE.Material[], width: number, seed: number) {
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(width, STAFF_ROOM.h), mirrors[Math.floor(random(seed) * mirrors.length)]);
  glass.rotation.set((random(seed + 3) - 0.5) * 0.02, Math.PI + (random(seed + 5) - 0.5) * 0.02, 0);
  return tag(glass, "sky-coated-window");
}

export async function buildTower(
  furniture: Furniture | undefined,
  dressing: Dressing | undefined,
  opts: { floors?: readonly number[]; facade?: boolean; say?: Say } = {},
) {
  const { floors = [0, 1, 2, 3, 4], facade = true, say = asWritten } = opts;
  const group = new THREE.Group();
  group.name = "Office tower in the sun";
  const inside = floors.length > 0;
  const [plank, cream, precast, ceilingOver, doorPaint, ...paints] = await Promise.all([
    inside ? loadRealSurface("textures/laminate_floor_02/", { breakTiling: false }) : undefined,
    inside ? linenPaper("#d8cdbb") : undefined,
    facade ? stone("#b5a792") : undefined,
    inside ? acousticCeiling() : undefined,
    inside ? paintedOak() : undefined,
    ...STAFF.map((s, i) => (floors.includes(i) ? limewash(s.wall) : undefined)),
  ]);
  const { w, h, d } = STAFF_ROOM;
  const X = TOWER_X;
  const frame = plain("#1f262e", 0.35, 0.6, "Facade mullion");
  const mirrors = skyMirrors();
  const clear = clearGlass("Lit facade glass", { color: "#4d5f5d", face: 0.015, edge: 0.4, lamps: false });
  Object.assign(clear, { envMapIntensity: 0.8, side: THREE.FrontSide });
  const white = plain("#d7d7d3", 0.85, 0, "Staff ceiling");
  white.shadowSide = THREE.DoubleSide;
  if (precast) precast.vertexColors = true;
  const trim = plain("#d6d4ce", 0.5, 0, "Skirting");
  const joinery = { leaf: doorPaint!, trim, steel: plain("#c3c6c9", 0.25, 0.95, "Steel") };
  const strip = new THREE.MeshStandardMaterial({ color: "#d8d2c4", emissive: "#fff0d6", emissiveIntensity: 1.8 });
  const glassInside = clearGlass("Inner partition glass", { color: "#4d5f5d", face: 0.02, edge: 0.4, lamps: false });
  glassInside.envMapIntensity = 0.35;
  const cards: THREE.Mesh[] = [];
  const panelMap = panelTexture();
  const rooms = floors.map((i) => {
    const staff = STAFF[i]!;
    const f = furniture!;
    const room = tag(new THREE.Group(), `tower-floor-${staff.name.split(" ")[0]!.toLowerCase()}`);
    room.name = `${staff.name} floor`;
    room.position.set(X, floorY(i), 0);
    const paint = paints[i]!;
    const hw = w / 2;
    box(w, 0.15, d + 2, plank!, [-hw, -0.15, -d], room);
    box(w + 0.2, 0.12, d + 2, white, [-hw - 0.1, h, -d], room);
    ceilingOver!(-hw, hw, -d, 2, h - 0.004, [0.3, 0], room);
    for (const z of [-3.0, -1.2]) {
      const panel = tag(ceilingPanel(panelMap), "ceiling-light-panel");
      panel.position.set(0, h - 0.008, z);
      room.add(panel);
    }
    for (const x of [-hw - 0.1, hw]) box(0.1, h, d + 2, paint, [x, 0, -d], room);
    box(w, h, 0.1, cream!, [-hw, 0, 2], room);
    box(w, h - 2.28, 0.1, paint, [-hw, 2.28, -0.05], room);
    for (let k = 0; k <= 4; k++) box(0.07, 2.28, 0.1, frame, [-hw + ((w - 0.07) * k) / 4, 0, -0.05], room);
    for (const y of [0, 2.21]) box(w, 0.07, 0.1, frame, [-hw, y, -0.05], room);
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(w, 2.2), glassInside);
    pane.position.set(0, 1.12, 0);
    room.add(pane);
    const door = tag(closedDoor(joinery), "closed-door");
    door.position.set(-1.5, 0, 2);
    door.rotation.y = Math.PI;
    room.add(door);
    for (const [length, x, z, ry] of [[hw + 0.96, hw, 2, Math.PI], [d + 2, hw, -d, -Math.PI / 2], [d + 2, -hw, 2, Math.PI / 2]] as const) {
      const board = skirtingBoard(length, trim);
      board.position.set(x, 0, z);
      board.rotation.y = ry;
      room.add(board);
    }

    const front = new THREE.Mesh(new THREE.PlaneGeometry(w, h), clear);
    front.position.set(0, h / 2, -d);
    front.rotation.y = Math.PI;
    room.add(front);
    for (let k = 0; k <= 4; k++) box(0.06, h, 0.1, frame, [-hw + ((w - 0.06) * k) / 4, 0, -d - 0.06], room);
    for (const y of [0, h - 0.06]) box(w, 0.06, 0.1, frame, [-hw, y, -d - 0.06], room);
    const glow = box(w - 0.1, 0.03, 0.05, strip, [-hw + 0.05, h - 0.04, -d + 0.12], room);
    glow.castShadow = false;

    const desk = employeeDesk(f, staff.name, { simple: true, say }).group;
    room.add(desk);
    room.add(tag(seatChair(f.chair, 1.16, [OWEN_SEAT[0], 0, OWEN_SEAT[1] + 0.12], Math.PI, "Staff chair"), "office-chair"));
    const laptop = makeLaptop(f);
    laptop.group.position.set(...LAPTOP_AT);
    laptop.open(104);
    room.add(tag(laptop.group, "laptop"));
    room.add(dressStaffRoom(dressing!, i, 2));

    const card = new THREE.Mesh(
      new THREE.PlaneGeometry(1.95, 0.64),
      new THREE.MeshBasicMaterial({
        map: createCanvasTexture(1.95, 0.64, paintCard, { pxPerM: 500 }),
        color: new THREE.Color().setScalar(PAPER_WHITE),
        transparent: true,
        depthWrite: false,
      }),
    );
    card.name = `${staff.name} notification`;
    tag(card, "notification-card");
    card.position.set(0, 1.95, -d - 0.5);
    card.rotation.y = Math.PI;
    card.renderOrder = 5;
    room.add(card);
    cards[i] = card;
    group.add(room);
    return { room, laptop };
  });

  const reveal = 0.34;
  const pier = 0.46;
  const bay = 1.62;
  const perSide = 4;
  const face = -d;
  const mirror = (x: number, y: number, width: number, seed: number) => {
    const glass = mirrorPane(mirrors, width, seed);
    glass.position.set(x + width / 2, y + h / 2, face);
    group.add(glass);
  };
  const block = (x: number, y: number, z: number, bw: number, bh: number, bd: number, seed: number) => {
    const b = box(bw, bh, bd, precast!, [x, y, z], group);
    const uv = b.geometry.getAttribute("uv");
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) + random(seed) * 4, uv.getY(i) + random(seed + 1) * 4);
    const shade = 0.93 + 0.13 * random(seed + 9);
    const p = b.geometry.getAttribute("position");
    const colour = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) colour.fill(shade * (p.getY(i) > 0 ? 0.9 : 1), i * 3, i * 3 + 3);
    b.geometry.setAttribute("color", new THREE.BufferAttribute(colour, 3));
  };
  const JOINT = 0.014;
  const built = group.children.length;
  for (let i = -2; facade && i <= STAFF.length + 1; i++) {
    const y = floorY(i);
    const band = FLOOR_PITCH - h;
    const lit = i >= 0 && i < STAFF.length;
    box(2 * (pier + perSide * (bay + pier)) + w, band, 0.2, frame, [X - w / 2 - pier - perSide * (bay + pier), y + h, face + 0.02], group);
    const spandrel = (x: number, width: number, seed: number) => {
      block(x + JOINT, y + h + JOINT, face - 0.2, width - 2 * JOINT, band - 2 * JOINT, 0.2, seed);
      block(x, y + h + band - 0.07, face - 0.27, width, 0.07, 0.3, seed + 2);
    };
    for (let k = 0; k < 2; k++) spandrel(X - w / 2 + (k * w) / 2, w / 2, i * 40 + k);
    for (const s of [-1, 1])
      for (let k = 0; k < perSide; k++) {
        const x = s > 0 ? X + w / 2 + pier + k * (bay + pier) : X - w / 2 - pier - bay - k * (bay + pier);
        const seed = i * 40 + k * 7 + (s > 0 ? 20 : 0);
        spandrel(x, bay, seed);
        mirror(x, y, bay, seed);
        box(0.05, h, 0.1, frame, [x + bay / 2 - 0.025, y, face - 0.08], group);
        for (const fx of [x, x + bay - 0.05]) box(0.05, h, 0.1, frame, [fx, y, face - 0.08], group);
        for (const fy of [y, y + h - 0.05]) box(bay, 0.05, 0.1, frame, [x, fy, face - 0.08], group);
      }
    for (const s of [-1, 1])
      for (let k = 0; k <= perSide; k++) {
        const x = s > 0 ? X + w / 2 + k * (bay + pier) : X - w / 2 - pier - k * (bay + pier);
        for (let part = 0; part < 2; part++) block(x + JOINT, y + (part * FLOOR_PITCH) / 2 + JOINT, face - reveal, pier - 2 * JOINT, FLOOR_PITCH / 2 - 2 * JOINT, reveal, i * 60 + k * 3 + part + (s > 0 ? 30 : 0));
      }
    if (!lit) for (let k = 0; k < 4; k++) mirror(X - w / 2 + (k * w) / 4, y, w / 4, i * 17 + k);
  }
  for (const o of group.children.slice(built)) o.userData.part ??= "tower-facade";
  const showCards = (t: number) => {
    cards.forEach((card, i) => {
      const u = THREE.MathUtils.clamp((t - CARD_TIMES[i]!) / 0.3, 0, 1);
      const pop = u === 0 ? 0 : 1 + 2.7 * (u - 1) ** 3 + 1.7 * (u - 1) ** 2;
      card.visible = u > 0 && t < SCENE.staff;
      card.scale.setScalar(Math.max(0.001, pop));
    });
  };
  return { group, rooms, showCards, glazing: [...mirrors, clear] };
}
