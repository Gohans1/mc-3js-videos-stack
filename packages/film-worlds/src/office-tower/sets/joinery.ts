import { box } from "film-stage/set-kit";
import * as THREE from "three";

import { plain, type V3 } from "../kit";
import { uprightGrain } from "./finishes";

export const DOOR = { w: 0.92, h: 2.1 };

export interface JoineryFinish {
  leaf: THREE.Material;
  trim: THREE.Material;
  steel: THREE.Material;
}

function bead(length: number, leaf: THREE.Material) {
  const slope = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(0.02, 0), new THREE.Vector2(0, 0.0165)]);
  const bar = new THREE.ExtrudeGeometry(slope, { depth: length, bevelEnabled: false });
  bar.applyMatrix4(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0)));
  bar.translate(-length / 2, 0, 0);
  const uv = bar.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i), uv.getX(i));
  const m = new THREE.Mesh(bar, leaf);
  m.castShadow = m.receiveShadow = true;
  return m;
}

export function closedDoor({ leaf, trim, steel }: JoineryFinish) {
  const { w, h } = DOOR;
  const g = new THREE.Group();
  g.name = "Closed door";
  const gap = plain("#0f1113", 0.9, 0, "Door gap");
  box(w, h, 0.004, gap, [-w / 2, 0, 0], g);
  box(w - 0.008, h - 0.014, 0.021, leaf, [-w / 2 + 0.004, 0.01, 0.002], g);
  const stile = 0.115;
  const panels: [number, number][] = [
    [0.2, 0.74],
    [1.02, h - 1.02 - 0.12],
  ];
  const bar = (bw: number, bh: number, x: number, y: number, upright: boolean) => {
    const b = box(bw, bh, 0.037, leaf, [x, y, 0.004], g);
    if (upright) uprightGrain(b);
  };
  const [l, r] = [-w / 2 + 0.004, w / 2 - 0.004];
  bar(stile, h - 0.014, l, 0.01, true);
  bar(stile, h - 0.014, r - stile, 0.01, true);
  const inner = r - l - 2 * stile;
  bar(inner, 0.19, l + stile, 0.01, false);
  bar(inner, 0.08, l + stile, 0.94, false);
  bar(inner, 0.116, l + stile, h - 0.12, false);
  for (const [y, ph] of panels) {
    uprightGrain(box(inner, ph, 0.02, leaf, [l + stile, y, 0.004], g));
    const [cx, cy] = [(l + r) / 2, y + ph / 2];
    for (const [length, away, turn] of [[inner, ph / 2, 0], [inner, ph / 2, Math.PI], [ph, inner / 2, Math.PI / 2], [ph, inner / 2, -Math.PI / 2]] as const) {
      const b = bead(length, leaf);
      b.rotation.z = turn;
      b.position.set(cx + Math.sin(turn) * away, cy - Math.cos(turn) * away, 0.024);
      g.add(b);
    }
  }
  for (const [bw, bh, at] of [
    [0.08, h + 0.08, [-w / 2 - 0.08, 0, 0]],
    [0.08, h + 0.08, [w / 2, 0, 0]],
    [w, 0.08, [-w / 2, h, 0]],
  ] as [number, number, V3][])
    box(bw, bh, 0.045, trim, at, g);
  const hx = w / 2 - 0.07;
  const rose = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.01, 32).rotateX(Math.PI / 2), steel);
  rose.position.set(hx, 1.02, 0.046);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.05, 20).rotateX(Math.PI / 2), steel);
  neck.position.set(hx, 1.02, 0.069);
  const lever = new THREE.Mesh(new THREE.CapsuleGeometry(0.0095, 0.115, 6, 16).rotateZ(Math.PI / 2), steel);
  lever.position.set(hx - 0.055, 1.02, 0.094);
  lever.name = "Door lever";
  for (const m of [rose, neck, lever]) m.castShadow = m.receiveShadow = true;
  g.add(rose, neck, lever);
  const hinge = plain("#85888b", 0.55, 0.7, "Door hinge");
  for (const y of [0.22, 1.82]) box(0.008, 0.1, 0.043, hinge, [l - 0.006, y, 0.002], g);
  return g;
}

export function skirtingBoard(length: number, trim: THREE.Material) {
  const g = new THREE.Group();
  g.name = "Skirting";
  box(length, 0.078, 0.016, trim, [0, 0, 0], g);
  box(length, 0.012, 0.01, trim, [0, 0.078, 0], g);
  return g;
}
