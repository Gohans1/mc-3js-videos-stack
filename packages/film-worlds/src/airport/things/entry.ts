import * as THREE from "three";

import { type Kit, polygon } from "../kit";
import { DOORS, halfWidthAt, onSkin } from "./aircraft";
import { CABIN, curtain, flightDeckFrame, flightDeckLeaf, mainCabin, partition } from "./cabin";
import { crewStation, galleyWall } from "./galley";
import { triple } from "./seat";

const [FRONT, GALLEY, CLASS, HEAD] = [3.75, 4.2, 5.95, 1.98] as const;

function bulkhead(k: Kit, x0: number, x1: number, s: number, floor: number) {
  const clip = (x: number, y: number) => Math.sign(x) * Math.min(Math.abs(x), halfWidthAt(s, y) - 0.06);
  const up = Array.from({ length: 13 }, (_, i) => floor + (HEAD * i) / 12);
  k.extrude("laminate#cfcdc6", polygon([...up.map((y) => [clip(x1, y), y] as const), ...up.reverse().map((y) => [clip(x0, y), y] as const)]), 0.035, { bevel: 0.003, matrix: new THREE.Matrix4().setPosition(0, 0, s) });
}

export function entrySeen(k: Kit, rows = 0) {
  const d = DOORS.l1;
  const y = d.y0;
  const lining = "laminate#dfddd6";
  const wall = [[FRONT, y], [CLASS, y], [CLASS, y + HEAD], [FRONT, y + HEAD]] as const;
  const hole = [[d.s0 - 0.01, y], [d.s1 + 0.01, y], [d.s1 + 0.01, d.y1 + 0.01], [d.s0 - 0.01, d.y1 + 0.01]] as const;
  onSkin(k, lining, wall, 1, -0.1, { inside: true });
  onSkin(k, lining, wall, -1, -0.1, { inside: true, holes: [hole.map(([s, h]) => [s, Math.max(h, y + 0.002)] as const)] });
  onSkin(k, "laminate#c9c8c1", [[4.4, y + 0.03], [5.14, y + 0.03], [5.14, y + 1.65], [4.4, y + 1.65]], 1, -0.13, { inside: true });
  onSkin(k, "gloss#5f7282", [[4.68, y + 1.24], [4.88, y + 1.24], [4.88, y + 1.5], [4.68, y + 1.5]], 1, -0.135, { inside: true });
  const handle = halfWidthAt(4.77, y + 0.9) - 0.17;
  k.box("steel#b7babc", 0.03, 0.04, 0.3, handle, y + 0.9, 4.77, { bevel: 0.008 });
  k.box("laminate#bcbdb8", 0.16, 0.44, 0.66, handle - 0.02, y + 0.08, 4.77, { bevel: 0.04 });
  k.box("mat#565b60", 3.06, 0.03, CLASS - FRONT, 0, y - 0.03, (FRONT + CLASS) / 2, { bevel: 0 });
  k.box(lining, 1.74, 0.02, CLASS - FRONT, 0, y + HEAD, (FRONT + CLASS) / 2, { bevel: 0 });
  for (const x of [-0.5, 0, 0.5]) k.cyl("glow60#fff2df", 0.045, 0.004, x, y + HEAD - 0.005, 4.75, { sides: 20 });
  k.at(0, y, FRONT + 0.02, 0, () => {
    flightDeckFrame(k);
    k.at(0, 0, -0.02, 0, () => flightDeckLeaf(k));
    for (const s of [-1, 1]) k.box("laminate#cfcdc6", 0.24, HEAD, 0.03, s * 0.44, 0, 0, { bevel: 0.002 });
    k.box("laminate#cfcdc6", 0.66, 0.07, 0.03, 0, HEAD - 0.07, 0, { bevel: 0.002 });
    for (const s of [-1, 1]) k.box("laminate#cfcdc6", 0.035, HEAD, GALLEY - FRONT, s * 0.54, 0, (GALLEY - FRONT) / 2, { bevel: 0.002 });
  });
  bulkhead(k, -1.7, -0.53, GALLEY, y);
  bulkhead(k, 0.53, 1.7, GALLEY, y);
  k.with(new THREE.Matrix4().makeScale(0.85, 0.9, 1).setPosition(-0.93, y, GALLEY + 0.02), () => crewStation(k));
  k.with(new THREE.Matrix4().makeScale(1, 0.95, 1).setPosition(0.79, y, 5.27), () => k.at(0, 0, 0, Math.PI, () => galleyWall(k, 2)));
  k.with(new THREE.Matrix4().makeScale(0.93, 0.94, 1).setPosition(0, y, 0), () => {
    partition(k, 0.42, 1.76, CLASS);
    partition(k, -1.76, -0.46, CLASS);
    curtain(k, -0.36, CLASS, 0.26);
    if (!rows) return void k.box("rubber#232527", 0.9, 2.1, 0.02, 0, 0, CLASS + 0.6, { bevel: 0 });
    const end = CABIN.row1 + rows * CABIN.pitch + 0.1;
    mainCabin(k, end);
    for (let r = 0; r < rows; r++) for (const s of [-1, 1]) k.at(s * 1.015, 0, CABIN.row1 + r * CABIN.pitch, 0, () => triple(k, r * 2 + (s > 0 ? 4 : 3)));
    partition(k, -1.76, 1.76, end, { mat: "laminate#b9b7b0" });
  });
}
