import { buildImpostorForest, type ImpostorSubject } from "film-stage/forest";
import { createProceduralTree } from "film-stage/grass";
import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import type { Stage } from "../area";

/** Where one tree stands and how tall it is, in metres. */
export type Spot = readonly [x: number, y: number, z: number, h: number];

/** Ragged belt of trees along x, up to `deep` metres behind z. */
export function treeLine(x0: number, x1: number, z: number, n: number, seed: number, deep = 60): Spot[] {
  const random = mulberry32(seed);
  return Array.from({ length: n }, (_, i) => [x0 + ((i + random() * 1.6) / n) * (x1 - x0), 0, z - random() * deep, 7 + random() * 9] as const);
}

let grown: Promise<ImpostorSubject[]> | undefined;
/** Oak, ash and aspen from ez-tree, grown once a page. */
const kinds = () =>
  (grown ??= Promise.all(
    (["Oak Medium", "Ash Medium", "Aspen Medium"] as const).map(async (preset, i) => {
      const tree = await createProceduralTree({ preset, seed: 40 + i });
      tree.updateMatrixWorld(true);
      const parts: ImpostorSubject["parts"][number][] = [];
      tree.traverse((o) => {
        if (o instanceof THREE.Mesh) parts.push({ geometry: o.geometry.clone().applyMatrix4(o.matrixWorld), material: o.material as THREE.Material });
      });
      const size = new THREE.Box3().setFromObject(tree).getSize(new THREE.Vector3());
      return { name: preset, parts, height: size.y, width: Math.max(size.x, size.z) };
    }),
  ));

/** Trees as cards that always show the right side of a real one: for woods 40 m away and farther. Spots are in the area's own metres. */
export async function plant(stage: Stage, renderer: THREE.WebGLRenderer, spots: readonly Spot[]) {
  const subjects = await kinds();
  const random = mulberry32(spots.length);
  const forest = buildImpostorForest(renderer, subjects, spots.map(([x, y, z, h]) => {
    const kind = Math.min(2, Math.floor(random() * 3));
    return { x, y, z, kind, turn: random() * 6.283, size: h / subjects[kind]!.height, tone: random() };
  }), { name: "Woods", fadeStart: 0, fadeEnd: 0.1, cellSize: 192 });
  forest.group.traverse((o) => {
    o.userData.noBake = o.userData.noShadow = true;
  });
  forest.material.envMapIntensity = 1.4;
  stage.add(forest.group);
  stage.tick(forest.update);
}
