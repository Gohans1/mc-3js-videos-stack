import { createCanvasTexture } from "film-stage/canvas";
import { box } from "film-stage/set-kit";
import * as THREE from "three";

import { asWritten, plain, type Say } from "../kit";
import { CEILING, CORRIDOR } from "../layout";

export const ELEVATOR = {
  door: [CORRIDOR.x0, (CORRIDOR.z0 + CORRIDOR.z1) / 2] as const,
  wallThick: 0.12,
  open: 1.1,
  high: 2.15,
  carW: 1.6,
  carD: 1.45,
  carH: 2.32,
} as const;

const brushed = (color: string, roughness: number, name: string) =>
  new THREE.MeshPhysicalMaterial({ name, color, metalness: 1, roughness, anisotropy: 0.75, anisotropyRotation: Math.PI / 2 });

export function createElevator(say: Say = asWritten) {
  const group = new THREE.Group();
  group.name = "Elevator";
  const { wallThick, open, high, carW, carD, carH } = ELEVATOR;
  const [x, wall] = [0, 0];
  const steel = brushed("#c4c8cc", 0.3, "Brushed stainless");
  const darkSteel = brushed("#7d8288", 0.36, "Dark stainless");
  const back = wall + wallThick;

  const jamb = 0.075;
  for (const s of [-1, 1]) box(jamb, high + jamb, 0.035, steel, [x + s * (open / 2 + jamb / 2) - jamb / 2, 0, wall - 0.03], group);
  box(open + 2 * jamb, jamb, 0.035, steel, [x - open / 2 - jamb, high, wall - 0.03], group);
  box(open, 0.012, wallThick, darkSteel, [x - open / 2, 0, wall], group).name = "Door sill";

  const leafW = open / 2 + 0.02;
  const leaves = [-1, 1].map((s) => {
    const leaf = box(leafW, high, 0.028, steel, [0, 0, 0], group);
    leaf.name = s < 0 ? "Left lift door" : "Right lift door";
    leaf.castShadow = true;
    return { leaf, s };
  });

  const car = new THREE.Group();
  car.name = "Lift car";
  const panel = brushed("#b6bbc0", 0.42, "Car panels");
  const floor = plain("#2b2c2e", 0.55, 0, "Car floor");
  box(carW, 0.02, carD, floor, [x - carW / 2, 0, back], car);
  box(carW, 0.02, carD, plain("#e9e9e6", 0.7), [x - carW / 2, carH, back], car);
  box(carW, carH, 0.02, panel, [x - carW / 2, 0, back + carD], car);
  for (const s of [-1, 1]) box(0.02, carH, carD, panel, [x + s * (carW / 2) - (s > 0 ? 0.02 : 0), 0, back], car);
  for (const s of [-1, 1]) box((carW - open) / 2, carH, 0.02, panel, [s < 0 ? x - carW / 2 : x + open / 2, 0, back], car);
  box(open, carH - high, 0.02, panel, [x - open / 2, high, back], car);
  const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, carW - 0.2, 16).rotateZ(Math.PI / 2), steel);
  rail.position.set(x, 0.92, back + carD - 0.07);
  for (const s of [-1, 1]) box(0.02, 0.02, 0.06, steel, [x + s * (carW / 2 - 0.2), 0.91, back + carD - 0.065], car);
  car.add(rail);
  const light = new THREE.Mesh(
    new THREE.PlaneGeometry(carW - 0.3, carD - 0.3),
    new THREE.MeshStandardMaterial({ name: "Car ceiling light", color: "#202020", emissive: "#fff6ea", emissiveIntensity: 3.2 }),
  );
  light.rotation.x = Math.PI / 2;
  light.position.set(x, carH - 0.004, back + carD / 2);
  car.add(light);
  car.traverse((o) => {
    if (o instanceof THREE.Mesh) o.receiveShadow = true;
  });
  group.add(car);

  const plate = box(0.11, 0.26, 0.012, steel, [x - open / 2 - jamb - 0.27, 1.0, wall - 0.012], group);
  plate.name = "Call panel";
  for (const [dy, lit] of [[0.17, false], [0.08, true]] as const) {
    const button = new THREE.Mesh(
      new THREE.CylinderGeometry(0.017, 0.017, 0.008, 24).rotateX(Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: "#9ea3a8", metalness: 0.8, roughness: 0.3, emissive: lit ? "#ffd9a0" : "#000000", emissiveIntensity: lit ? 1.6 : 0 }),
    );
    button.position.set(x - open / 2 - jamb - 0.215, 1.0 + dy, wall - 0.016);
    group.add(button);
  }
  const indicator = new THREE.Mesh(
    new THREE.PlaneGeometry(0.34, 0.09),
    new THREE.MeshStandardMaterial({
      color: "#0b0b0c",
      roughness: 0.25,
      emissive: "#ffffff",
      emissiveIntensity: 1.4,
      emissiveMap: createCanvasTexture(0.34, 0.09, (c, w, h) => {
        c.fillStyle = "#050505";
        c.fillRect(0, 0, w, h);
        c.fillStyle = "#ffb257";
        c.font = `700 ${h * 0.7}px Arial`;
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText(say("▼ 12"), w / 2, h * 0.54);
      }, { pxPerM: 1600 }),
    }),
  );
  indicator.name = "Floor indicator";
  indicator.position.set(x, high + 0.2, wall - 0.004);
  indicator.rotation.y = Math.PI;
  group.add(indicator);
  box(open + 0.3, 0.012, 0.03, darkSteel, [x - open / 2 - 0.15, CEILING - 0.012, wall - 0.03], group);

  const setOpen = (u: number) => {
    const k = THREE.MathUtils.clamp(u, 0, 1);
    for (const { leaf, s } of leaves) leaf.position.set(x + s * (leafW / 2 - 0.002 + k * (leafW - 0.04)), high / 2, wall + 0.06);
  };
  setOpen(0);
  group.position.set(ELEVATOR.door[0], 0, ELEVATOR.door[1]);
  group.rotation.y = -Math.PI / 2;
  return { group, setOpen };
}
export type Elevator = ReturnType<typeof createElevator>;
