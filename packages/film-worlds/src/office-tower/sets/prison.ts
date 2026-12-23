import { metreUv } from "film-stage/assets";
import { createCanvasTexture } from "film-stage/canvas";
import { box } from "film-stage/set-kit";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import { plain, tag } from "../kit";
import { PRISON_X } from "../layout";
import { loadRealSurface } from "../load";
import { loadProp, sized } from "../props";
import { repaint, stone } from "./finishes";

export const CELL = { w: 2.5, d: 3.0, h: 2.7, walk: 2.3, bar: 0.0125, pitch: 0.125, gap: 0.19, grip: 1.52 } as const;
export const GRIP_BARS = [-(CELL.gap / 2 + CELL.pitch), CELL.gap / 2 + CELL.pitch] as const;

const random = (n: number) => (((Math.sin(n * 91.7 + 3.1) * 43758.5453) % 1) + 1) % 1;

function barPaint() {
  const map = createCanvasTexture(0.08, 2.4, (c, w, h) => {
    c.fillStyle = "#3f4a46";
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 260; i++) {
      const y = random(i) * h;
      const r = (0.6 + 2.6 * random(i + 7) ** 3) * (w / 40);
      c.fillStyle = random(i + 3) > 0.5 ? "rgba(32,30,28,0.9)" : "rgba(92,84,74,0.75)";
      c.beginPath();
      c.ellipse(random(i + 11) * w, y, r * 1.6, r, 0, 0, 7);
      c.fill();
    }
    const grip = c.createLinearGradient(0, h * (1 - 1.62 / 2.4), 0, h * (1 - 1.24 / 2.4));
    grip.addColorStop(0, "rgba(140,140,134,0)");
    grip.addColorStop(0.5, "rgba(140,140,134,0.55)");
    grip.addColorStop(1, "rgba(140,140,134,0)");
    c.fillStyle = grip;
    c.fillRect(0, 0, w, h);
  }, { pxPerM: 400 });
  return new THREE.MeshStandardMaterial({ name: "Cell bar enamel", map, roughness: 0.42, metalness: 0.55 });
}

export const wallBunk = async () => {
  const bed = sized(await loadProp("models/prison/prison_wall_bed.glb", "Prison wall bed"), 0.5, [0, 0, 0]);
  bed.name = "Wall bunk";
  return tag(bed, "prison-wall-bunk");
};

export const steelToilet = async () => {
  const fixture = sized(await loadProp("models/prison/prison_toilet.glb", "Steel toilet and basin"), 1.1, [0, 0, 0], -Math.PI / 2);
  fixture.name = "Steel toilet and basin";
  fixture.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const steel = o.material as THREE.MeshStandardMaterial;
    steel.roughness = 0.42;
    steel.metalness = 0.6;
  });
  return tag(fixture, "prison-toilet");
};

const strapSteel = () => plain("#3d4844", 0.45, 0.6, "Bar straps");

export function cellBars() {
  const group = tag(new THREE.Group(), "cell-bars");
  group.name = "Cell front";
  const { w } = CELL;
  const paint = barPaint();
  const rods: THREE.BufferGeometry[] = [];
  for (let n = 0; CELL.gap / 2 + n * CELL.pitch < w / 2 - 0.05; n++) {
    for (const s of [-1, 1]) {
      const x = s * (CELL.gap / 2 + n * CELL.pitch);
      rods.push(new THREE.CylinderGeometry(CELL.bar, CELL.bar, 2.4, 14, 1).translate(x, 1.2, 0));
    }
  }
  const bars = new THREE.Mesh(mergeGeometries(rods)!, paint);
  bars.name = "Cell bars";
  group.add(bars);
  const strap = strapSteel();
  for (const y of [0.1, 1.02, 2.28]) box(w - 0.1, 0.055, 0.016, strap, [-w / 2 + 0.05, y, -0.008], group);
  box(w, 0.16, 0.1, strap, [-w / 2, 2.4, -0.05], group).name = "Bar header";
  const lock = box(0.14, 0.24, 0.07, strap, [0.62, 0.95, -0.035], group);
  lock.name = "Cell lock";
  box(0.03, 0.06, 0.012, plain("#151515", 0.4, 0.3), [0.675, 1.04, 0.035], group).name = "Keyhole";
  group.traverse((o) => {
    if (o instanceof THREE.Mesh) o.receiveShadow = true;
  });
  bars.castShadow = true;
  return group;
}

export function cellWindow() {
  const group = tag(new THREE.Group(), "cell-window");
  group.name = "Cell window";
  const sky = new THREE.Mesh(
    new THREE.PlaneGeometry(0.62, 0.36),
    new THREE.MeshStandardMaterial({ name: "Frosted high window", color: "#1a1d20", emissive: "#dfe8f2", emissiveIntensity: 2.2, roughness: 0.4 }),
  );
  sky.position.set(0.05, 2.18, 0.005);
  group.add(sky);
  const strap = strapSteel();
  for (let i = 1; i < 5; i++) box(0.016, 0.36, 0.03, strap, [0.05 - 0.31 + i * 0.124 - 0.008, 2.0, 0.01], group);
  box(0.7, 0.04, 0.1, plain("#b9b7ad", 0.8), [0.05 - 0.35, 1.96, 0], group).name = "Window sill";
  group.traverse((o) => {
    if (o instanceof THREE.Mesh && o !== sky) o.receiveShadow = true;
  });
  return group;
}

export function stripLight() {
  const group = tag(new THREE.Group(), "strip-light");
  group.name = "Walkway strip light fitting";
  const tube = new THREE.Mesh(
    new THREE.BoxGeometry(1.25, 0.05, 0.14),
    new THREE.MeshStandardMaterial({ name: "Walkway strip light", color: "#2a2a2a", emissive: "#eef3ff", emissiveIntensity: 3 }),
  );
  tube.position.set(0, CELL.h - 0.03, 0.9);
  group.add(tube);
  box(1.3, 0.04, 0.18, plain("#c9cbcc", 0.5, 0.3, "Light housing"), [-0.65, CELL.h - 0.04, 0.81], group).receiveShadow = true;
  return group;
}

export async function buildPrison(only?: readonly string[]) {
  const group = new THREE.Group();
  group.name = "Prison";
  const X = PRISON_X;
  const wants = (part: string) => !only || only.includes(part);
  const [brickScan, floor, slab, bed, fixture] = await Promise.all([
    wants("cell-wall") ? loadRealSurface("textures/whitewashed_brick/", { breakTiling: false }) : undefined,
    wants("cell-floor") ? loadRealSurface("textures/concrete_panels/", { breakTiling: false }) : undefined,
    wants("cell-ceiling") ? stone("#a9a79f") : undefined,
    wants("prison-wall-bunk") ? wallBunk() : undefined,
    wants("prison-toilet") ? steelToilet() : undefined,
  ]);
  const { w, d, h, walk } = CELL;

  if (floor) {
    floor.roughness = 0.62;
    const floorMesh = new THREE.Mesh(metreUv(new THREE.PlaneGeometry(w + 2, d + walk)), floor);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.set(X, 0, (walk - d) / 2);
    floorMesh.receiveShadow = true;
    group.add(tag(floorMesh, "cell-floor"));
  }
  if (slab) tag(box(w + 2, 0.2, d + walk, slab, [X - w / 2 - 1, h, -d], group), "cell-ceiling").receiveShadow = true;

  if (brickScan) {
    const upper = repaint(brickScan, "#c8c6b9", 0.55, "Painted block, upper");
    const dado = repaint(brickScan, "#4f6158", 0.45, "Painted block, lower");
    for (const m of [upper, dado]) m.normalScale.setScalar(0.7);
    const DADO = 1.15;
    const wall = (len: number, at: [number, number, number], ry: number, name: string) => {
      const g = tag(new THREE.Group(), "cell-wall");
      g.name = name;
      for (const [mat, y0, y1] of [[dado, 0, DADO], [upper, DADO, h]] as const) {
        const m = new THREE.Mesh(metreUv(new THREE.PlaneGeometry(len, y1 - y0)), mat);
        m.position.set(0, (y0 + y1) / 2, 0);
        m.receiveShadow = true;
        g.add(m);
      }
      box(len, 0.035, 0.012, plain("#2f3a35", 0.5), [-len / 2, DADO - 0.0175, 0], g).receiveShadow = true;
      g.position.set(...at);
      g.rotation.y = ry;
      group.add(g);
      return g;
    };
    wall(w, [X, 0, -d], 0, "Cell back wall");
    wall(d, [X - w / 2, 0, -d / 2], Math.PI / 2, "Cell left wall");
    wall(d, [X + w / 2, 0, -d / 2], -Math.PI / 2, "Cell right wall");
    wall(w + 2, [X, 0, walk], Math.PI, "Walkway wall");
    for (const s of [-1, 1]) {
      const pier = tag(box(0.25, h, 0.3, upper, [X + s * (w / 2 + 0.125) - 0.125, 0, -0.15], group), "cell-wall");
      pier.name = "Cell pier";
      pier.receiveShadow = true;
    }
  }

  if (wants("cell-bars")) {
    const front = cellBars();
    front.position.x = X;
    group.add(front);
  }

  if (bed) {
    bed.position.add(new THREE.Vector3(X - w / 2 + 0.395, 0, -d + 1.02));
    group.add(bed);
  }
  if (fixture) {
    fixture.position.add(new THREE.Vector3(X + w / 2 - 0.42, 0, -d + 0.42));
    group.add(fixture);
  }
  for (const o of [bed, fixture])
    o?.traverse((m) => {
      if (m instanceof THREE.Mesh) m.receiveShadow = true;
    });

  if (wants("cell-window")) {
    const window = cellWindow();
    window.position.set(X, 0, -d);
    group.add(window);
  }
  if (wants("strip-light")) {
    const light = stripLight();
    light.position.x = X;
    group.add(light);
  }
  return { group };
}
