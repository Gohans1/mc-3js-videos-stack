import { createServiceBell } from "film-props/office";
import * as THREE from "three";

import { asset } from "../assets";
import { fuse, lathe, mesh, pane, place, prop, rod, sign, slab } from "../kit";
import { DESK, HALL } from "../layout";
import type { Materials } from "../materials";
import { bench } from "./furniture";
import { liveBoard } from "./signs";

export const BRAND = "THE GRAND FEAST";

export function ropeLine(m: Materials, points: [number, number][], name = "Rope line") {
  const g = new THREE.Group();
  g.name = name;
  const still = new THREE.Group();
  for (const [x, z] of points) {
    still.add(lathe([[0, 0], [0.16, 0], [0.165, 0.012], [0.13, 0.03], [0.03, 0.045], [0.022, 0.07], [0.022, 0.9], [0.034, 0.92], [0.036, 0.95], [0.02, 0.975], [0, 0.98]], m.brass, 32));
    still.children.at(-1)!.position.set(x, 0, z);
  }
  for (let i = 0; i + 1 < points.length; i++) {
    const [a, b] = [points[i]!, points[i + 1]!];
    const run: THREE.Vector3[] = [];
    for (let k = 0; k <= 16; k++) {
      const u = k / 16;
      run.push(new THREE.Vector3(a[0] + (b[0] - a[0]) * u, 0.88 - 0.22 * (1 - (2 * u - 1) ** 2), a[1] + (b[1] - a[1]) * u));
    }
    mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(run), 32, 0.017, 10), m.rope, [0, 0, 0], still);
  }
  g.add(fuse(still, name));
  return g;
}

const ENTRANCE_PLANT = () => prop("models/plants/tropical.glb", { keep: (n) => n.startsWith("SM_MZRa_Banana_B091"), tall: 1.7 });
export { ENTRANCE_PLANT };

export async function frontDesk(m: Materials) {
  const [pos, vase] = await Promise.all([prop("models/kitchen/pos.glb", { tall: 0.34 }), prop("models/potted_plant_04/potted_plant_04_1k.gltf", { tall: 0.24 })]);
  const desk = new THREE.Group();
  desk.name = "Front desk";
  desk.position.set(DESK.x, 0, DESK.z);
  const body = new THREE.Group();
  const [d, w, h] = [0.72, DESK.w, 1.06];
  slab(d - 0.1, 0.1, w - 0.1, m.blackMatte, [0.02, 0, 0], body);
  slab(d - 0.08, 0.012, w - 0.08, m.warmGlow, [0.01, 0.1, 0], body, 0.003);
  slab(0.3, h - 0.16, w - 0.06, m.green, [-0.17, 0.112, 0], body, 0.01);
  for (let z = -w / 2 + 0.05; z < w / 2 - 0.02; z += 0.062) rod([-0.325, 0.12, z], [-0.325, h - 0.05, z], 0.024, m.walnut, body, 10);
  for (const s of [-1, 1]) slab(d - 0.04, h - 0.16, 0.05, m.walnut, [0.02, 0.112, s * (w / 2 - 0.025)], body, 0.006);
  slab(0.42, 0.05, w + 0.08, m.marble, [-0.17, h - 0.05, 0], body, 0.012);
  slab(0.5, 0.04, w - 0.1, m.walnut, [0.19, 0.84, 0], body, 0.006);
  for (const z of [-0.75, 0, 0.75]) {
    slab(0.4, 0.2, 0.7, m.walnut, [0.17, 0.62, z], body, 0.006);
    rod([0.385, 0.72, z - 0.1], [0.385, 0.72, z + 0.1], 0.008, m.brass, body);
  }
  mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.012, 24).rotateZ(Math.PI / 2), m.brass, [-0.38, 0.55, 0], body);
  slab(0.12, 0.07, 0.17, m.blackMatte, [0.22, 0.88, -0.36], body, 0.01);
  slab(0.002, 0.09, 0.075, m.linen, [0.22, 0.94, -0.36], body, 0.0005);
  slab(0.085, 0.028, 0.17, m.black, [-0.2, h, -0.12], body, 0.01);
  slab(0.07, 0.002, 0.065, m.panel, [-0.2, h + 0.028, -0.165], body, 0.0008);
  slab(0.2, 0.012, 0.3, m.walnut, [-0.18, h, 0.72], body, 0.004);
  for (let i = 0; i < 7; i++) slab(0.15, 0.004, 0.22, i % 2 ? m.green : m.blackMatte, [-0.18, h + 0.012 + i * 0.004, 0.72], body, 0.001);
  desk.add(fuse(body, "Front desk"));
  const till = place(pos, desk, [0.12, 0.88, 0.02], Math.PI / 2);
  till.name = "Till";
  const bell = createServiceBell();
  bell.group.position.set(-0.2, h, 0.3);
  desk.add(bell.group);
  place(vase, desk, [-0.16, h, -0.95]);
  return desk;
}

export function brandWall(m: Materials, still: THREE.Object3D, group: THREE.Object3D) {
  const wallX = 11.15;
  const [bz0, bz1] = [8.55, 11.75];
  const mid = (bz0 + bz1) / 2;
  slab(0.16, 2.95, bz1 - bz0, m.walnut, [wallX, 0, mid], still, 0.01);
  slab(0.03, 2.95, bz1 - bz0 - 0.5, m.green, [wallX - 0.085, 0, mid], still, 0.004);
  for (let i = 0; i < 24; i++) {
    const z = bz0 + 0.02 + (i * (bz1 - bz0 - 0.04)) / 23;
    if (z < bz0 + 0.55 || z > bz1 - 0.55) slab(0.05, 2.95, 0.035, m.oak, [wallX - 0.1, 0, z], still, 0.004);
  }
  slab(0.2, 0.04, bz1 - bz0 + 0.04, m.brass, [wallX, 2.95, mid], still, 0.004);
  slab(0.02, 0.02, bz1 - bz0 - 1.2, m.warmGlow, [wallX - 0.11, 2.86, mid], still, 0.004);
  slab(0.34, 0.06, bz1 - bz0 - 0.6, m.walnut, [wallX - 0.26, 0.86, mid], still, 0.006);
  slab(0.32, 0.78, bz1 - bz0 - 0.7, m.walnut, [wallX - 0.25, 0.08, mid], still, 0.006);
  const name = sign(1.9, 0.3, { clear: true, pxPerM: 1100, lines: [{ text: BRAND, size: 0.62, y: 0.55, ink: "#e2b56e", weight: "700" }] });
  name.position.set(wallX - 0.108, 2.62, mid);
  name.rotation.y = -Math.PI / 2;
  const tag = sign(1.5, 0.1, { clear: true, pxPerM: 1600, lines: [{ text: "ALL YOU CAN EAT  ·  SINCE 1987", size: 0.62, y: 0.55, ink: "#efe2cb", weight: "400", font: "Arial" }] });
  tag.position.set(wallX - 0.108, 2.4, mid);
  tag.rotation.y = -Math.PI / 2;
  group.add(name, tag);
  const price = liveBoard(1.5, 1.0);
  price.mesh.name = "Price board";
  price.mesh.position.set(wallX - 0.135, 1.72, mid);
  price.mesh.rotation.y = -Math.PI / 2;
  slab(0.03, 1.06, 1.56, m.black, [wallX - 0.117, 1.19, mid], still, 0.008);
  group.add(price.mesh);
  return price;
}

export function waitingCorner(m: Materials, still: THREE.Object3D, group: THREE.Object3D, plant: THREE.Object3D) {
  const waiting = bench(m, 2.2, m.tan, 0.95);
  waiting.position.set(11.6, 0, 10.1);
  waiting.rotation.y = Math.PI / 2;
  still.add(waiting);
  const podX = 12.9;
  mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.03, 48), m.marble, [podX, 0.43, 10.1], still);
  mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.43, 16), m.brass, [podX, 0.215, 10.1], still);
  mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.02, 36), m.brass, [podX, 0.01, 10.1], still);
  for (const z of [8.3, 12.1] as const) {
    still.add(lathe([[0, 0], [0.19, 0], [0.22, 0.4], [0.2, 0.4], [0.19, 0.36], [0, 0.36]], m.blackChina, 36));
    still.children.at(-1)!.position.set(12.05, 0, z);
    place(plant, group, [12.05, 0.34, z], z, 0.85);
  }
  slab(0.04, 0.05, 1.3, m.walnut, [HALL.x1 - 0.02, 1.75, 11.0 - 0.9], still, 0.004);
}

export async function buildEntrance(m: Materials) {
  const group = new THREE.Group();
  group.name = "Entrance";
  const still = new THREE.Group();
  const [plant, desk] = await Promise.all([ENTRANCE_PLANT(), frontDesk(m)]);
  group.add(desk);

  const price = brandWall(m, still, group);

  waitingCorner(m, still, group, plant);
  group.add(ropeLine(m, [[7.45, 11.7], [7.45, 10.3], [7.45, 8.9]], "Queue rope"));
  group.add(fuse(still, "Entrance"));
  const spots = {
    cashier: [DESK.x + 0.82, DESK.z] as [number, number],
    paying: [DESK.x - 0.78, DESK.z] as [number, number],
    waiting: [
      [11.95, 9.5],
      [11.95, 10.6],
    ] as [number, number][],
  };
  return { group, desk, price, spots };
}

const PORTRAITS = 6;

export async function buildGags(m: Materials, only?: ReadonlySet<string>) {
  const gags = {} as Record<string, THREE.Group>;
  const wanted = only && !only.has("Banned wall") ? 0 : PORTRAITS;
  const photos = await Promise.all(Array.from({ length: wanted }, (_, i) => new THREE.TextureLoader().loadAsync(asset(`textures/portraits/${i + 1}.jpg`))));
  for (const photo of photos) photo.colorSpace = THREE.SRGBColorSpace;
  const add = (name: string, build: (still: THREE.Group, group: THREE.Group) => void) => {
    const group = new THREE.Group();
    group.name = name;
    const still = new THREE.Group();
    build(still, group);
    group.add(fuse(still, name));
    gags[name] = group;
  };
  gags["Meat rope"] = ropeLine(m, [[-2.1, 0], [-0.7, 0], [0.7, 0], [2.1, 0]], "Meat rope");
  gags["Aisle rope"] = ropeLine(m, [[-0.9, 0], [0.9, 0]], "Aisle rope");
  add("Meat cage", (s, g) => {
    const [w, d, y0, h] = [4.3, 0.9, 0.9, 0.62];
    for (const x of [-w / 2, -w / 6, w / 6, w / 2]) for (const z of [-d / 2, d / 2]) rod([x, y0, z], [x, y0 + h, z], 0.014, m.black, s);
    for (const y of [y0, y0 + h]) {
      for (const z of [-d / 2, d / 2]) rod([-w / 2, y, z], [w / 2, y, z], 0.014, m.black, s);
      for (const x of [-w / 2, w / 2]) rod([x, y, -d / 2], [x, y, d / 2], 0.014, m.black, s);
    }
    pane(w, h, m.glass, [0, y0 + h / 2, d / 2], [0, 0, 0], g);
    pane(w, h, m.glass, [0, y0 + h / 2, -d / 2], [0, 0, 0], g);
    slab(0.075, 0.07, 0.03, m.brass, [0, y0 + 0.18, d / 2 + 0.035], s, 0.01);
    mesh(new THREE.TorusGeometry(0.026, 0.0065, 10, 24, Math.PI), m.chrome, [0, y0 + 0.25, d / 2 + 0.035], s);
    slab(0.14, 0.03, 0.02, m.chrome, [0, y0 + 0.255, d / 2 + 0.02], s, 0.004);
  });
  add("Meat trolley", (s) => {
    for (const y of [0.22, 0.86]) slab(1.1, 0.04, 0.6, y > 0.5 ? m.oak : m.steel, [0, y, 0], s, 0.01);
    for (const x of [-0.52, 0.52])
      for (const z of [-0.26, 0.26]) {
        rod([x, 0.1, z], [x, 0.88, z], 0.016, m.brass, s);
        mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.025, 24).rotateX(Math.PI / 2), m.rubber, [x, 0.055, z], s);
      }
    rod([0.64, 0.98, -0.26], [0.64, 0.98, 0.26], 0.014, m.brass, s);
    for (const z of [-0.26, 0.26]) rod([0.52, 0.86, z], [0.64, 0.98, z], 0.012, m.brass, s);
  });
  add("Weigh scale", (s, g) => {
    slab(0.6, 0.07, 0.6, m.steel, [0, 0, 0], s, 0.02);
    slab(0.56, 0.01, 0.56, m.rubber, [0, 0.07, 0], s, 0.004);
    rod([0, 0.05, -0.32], [0, 1.18, -0.32], 0.022, m.chrome, s);
    slab(0.34, 0.2, 0.06, m.blackMatte, [0, 1.16, -0.32], s, 0.02);
    g.userData.boardAt = [0, 1.26, -0.285];
  });
  add("Sign stand", (s) => {
    mesh(new THREE.CylinderGeometry(0.17, 0.18, 0.025, 36), m.brass, [0, 0.0125, 0], s);
    rod([0, 0.02, 0], [0, 1.12, 0], 0.013, m.brass, s);
    slab(0.5, 0.68, 0.025, m.brass, [0, 1.1, -0.005], s, 0.006);
  });
  add("Table timer", (s) => {
    slab(0.2, 0.1, 0.05, m.blackMatte, [0, 0, 0], s, 0.012);
  });
  add("Banned wall", (s, g) => {
    slab(1.62, 1.2, 0.02, m.walnut, [0, -0.05, -0.012], s, 0.006);
    for (let i = 0; i < PORTRAITS; i++) {
      const [x, y] = [-0.36 + (i % 3) * 0.36, i < 3 ? 0.42 : 0];
      slab(0.3, 0.38, 0.02, m.brass, [x, y, 0], s, 0.004);
      slab(0.27, 0.35, 0.02, m.linen, [x, y + 0.015, 0.004], s, 0.002);
    }
    const head = sign(1.1, 0.16, { bg: "#8f1c1a", pxPerM: 1400, lines: [{ text: "BANNED FOR LIFE", size: 0.66, y: 0.54, font: "Arial", weight: "800" }] });
    head.position.set(0, 0.93, 0.012);
    g.add(head);
    photos.forEach((map, i) => mesh(new THREE.PlaneGeometry(0.235, 0.305), new THREE.MeshStandardMaterial({ map, roughness: 0.45 }), [-0.36 + (i % 3) * 0.36, (i < 3 ? 0.42 : 0) + 0.19, 0.0265], g));
  });
  add("Sample tray", (s) => {
    mesh(new THREE.CylinderGeometry(0.2, 0.19, 0.012, 48), m.chrome, [0, 0.006, 0], s);
    mesh(new THREE.TorusGeometry(0.2, 0.006, 8, 48).rotateX(Math.PI / 2), m.chrome, [0, 0.012, 0], s);
    for (let i = 0; i < 9; i++) {
      const [a, r] = [i * 0.785, i === 8 ? 0 : 0.13];
      mesh(new THREE.CylinderGeometry(0.03, 0.02, 0.02, 18), m.white, [Math.cos(a) * r, 0.024, Math.sin(a) * r], s);
      mesh(new THREE.SphereGeometry(0.014, 10, 8), m.terracotta, [Math.cos(a) * r, 0.038, Math.sin(a) * r], s);
    }
  });
  for (const g of Object.values(gags)) g.visible = false;
  return gags;
}
