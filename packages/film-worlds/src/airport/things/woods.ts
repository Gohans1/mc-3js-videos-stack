import { buildImpostorForest, type ImpostorSubject } from "film-stage/forest";
import { createGrassField, createProceduralTree } from "film-stage/grass";
import { addMaterialHook } from "film-stage/material-hooks";
import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import type { Stage } from "../area";

export type Spot = readonly [x: number, y: number, z: number, h: number];

export function treeLine(x0: number, x1: number, z: number, n: number, seed: number, deep = 60): Spot[] {
  const random = mulberry32(seed);
  const groves = Array.from({ length: Math.ceil(n / 14) }, () => ({ at: random(), wide: 0.004 + random() ** 2 * 0.05, tall: 6 + random() * 9, back: random() }));
  return Array.from({ length: n }, (_, i) => {
    const g = groves[i % groves.length]!;
    const alone = random() < 0.12;
    const u = alone ? random() : g.at + (random() + random() - 1) * g.wide;
    return [x0 + Math.min(1, Math.max(0, u)) * (x1 - x0), 0, z - (alone ? random() : g.back * 0.7 + random() * 0.3) * deep, random() < 0.2 ? 2 + random() * 2.5 : g.tall * (0.65 + random() * 0.6)] as const;
  });
}

let grown: Promise<ImpostorSubject[]> | undefined;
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

export function lawn(stage: Stage, options: NonNullable<Parameters<typeof createGrassField>[0]>, blend = false) {
  const { center = [0, 0], farRadius = 36, maskAt = () => 1 } = options;
  const fade = (x: number, z: number) => 1 - THREE.MathUtils.smoothstep(Math.hypot(x - center[0], z - center[1]), farRadius * 0.3, farRadius);
  const field = createGrassField(blend ? { ...options, maskAt: (x, z) => maskAt(x, z) * fade(x, z) } : options);
  if (blend) addMaterialHook(field.material, {
    id: "airport-lawn",
    key: "airport-lawn",
    uniforms: {},
    onBeforeCompile(shader) {
      shader.fragmentShader = shader.fragmentShader.replace("#include <normal_fragment_begin>", "#include <normal_fragment_begin>\nnormal = normalize(mix(normal, viewMatrix[1].xyz, 0.85));");
    },
  });
  field.group.traverse((o) => (o.userData.noBake = true));
  stage.add(field.group);
  stage.tick((t) => field.update(t));
}
