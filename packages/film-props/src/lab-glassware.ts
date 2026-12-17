import { clearGlass } from "film-stage/surfaces";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import { pbrWood } from "./materials";
import { disposeObject3D } from "./shared";

type Slot = "glass" | "amber" | "liquid" | "plastic" | "paper";

interface Part {
  slot: Slot;
  geometry: THREE.BufferGeometry;
  color: THREE.Color;
}

interface Piece {
  parts: Part[];
  radius: number;
}

export interface BenchGlasswareOptions {
  bays?: number;
  stride?: number;
  seed?: number;
  topRange?: readonly [number, number];
}

export interface BenchGlasswareHandle {
  group: THREE.Group;
  count: number;
  dispose: () => void;
}

export interface LabGlasswareClusterOptions {
  width?: number;
  depth?: number;
  seed?: number;
  withTray?: boolean;
}

export interface LabGlasswareClusterHandle {
  group: THREE.Group;
  dispose: () => void;
}

const BENCHES: readonly (readonly [readonly [number, number], readonly [number, number]])[] = [
  [[-3.2, -2.62], [-2.45, 2.55]],
  [[-0.62, -0.14], [-1.95, 2.15]],
  [[0.22, 0.72], [-1.95, 2.15]],
  [[-2.82, -1.3], [3.74, 4.52]],
];

const DEFAULT_TOP: readonly [number, number] = [0.95, 1.1];

const LIQUIDS: readonly string[] = [
  "#1fae5a",
  "#1d6fd8",
  "#e2b417",
  "#c81f3a",
  "#7a2fc4",
  "#18b8b0",
  "#ef7a12",
  "#9fd422",
  "#e8e2c8",
];

const CAPS: readonly string[] = [
  "#1f4fa8",
  "#c4262e",
  "#1b1b1d",
  "#f2f2f0",
  "#e4b21c",
  "#2f8a3e",
];

function createLabRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function lathe(profile: readonly (readonly [number, number])[], segments = 20): THREE.LatheGeometry {
  return new THREE.LatheGeometry(
    profile.map(([r, y]) => new THREE.Vector2(r, y)),
    segments,
  );
}

function liquidIn(profile: readonly (readonly [number, number])[], fill: number, color: string): Part {
  const top = profile[profile.length - 1]![1] * fill;
  const inner: [number, number][] = [[0, 0.003]];
  for (const [r, y] of profile) {
    if (y > 0.002 && y < top) inner.push([Math.max(0.001, r * 0.9), y]);
  }
  const below = profile.filter(([, y]) => y <= top).pop() ?? profile[0]!;
  inner.push([Math.max(0.001, below[0] * 0.9), top], [0, top]);
  return { slot: "liquid", geometry: lathe(inner), color: new THREE.Color(color) };
}

function bottle(next: () => number, amber: boolean): Piece {
  const r = 0.03 + next() * 0.03;
  const h = r * (2.6 + next() * 1.2);
  const neck = r * 0.42;
  const body: [number, number][] = [
    [0, 0],
    [r * 0.96, 0],
    [r, 0.006],
    [r, h * 0.72],
    [r * 0.7, h * 0.86],
    [neck, h * 0.92],
    [neck, h],
  ];
  const parts: Part[] = [
    { slot: amber ? "amber" : "glass", geometry: lathe(body), color: new THREE.Color("#ffffff") },
  ];
  if (!amber || next() < 0.5) {
    parts.push(liquidIn(body, 0.3 + next() * 0.5, LIQUIDS[Math.floor(next() * LIQUIDS.length)]!));
  }
  parts.push({
    slot: "plastic",
    geometry: new THREE.CylinderGeometry(neck * 1.25, neck * 1.25, h * 0.12, 16).translate(0, h + h * 0.06, 0),
    color: new THREE.Color(CAPS[Math.floor(next() * CAPS.length)]!),
  });
  parts.push({
    slot: "paper",
    geometry: new THREE.CylinderGeometry(r * 1.012, r * 1.012, h * 0.34, 20, 1, true, -0.9, 1.8).translate(
      0,
      h * 0.38,
      0,
    ),
    color: new THREE.Color().setHSL(0.12, 0.15, 0.9 + next() * 0.08),
  });
  return { parts, radius: r };
}

function flask(next: () => number): Piece {
  const r = 0.04 + next() * 0.035;
  const h = r * 2.3;
  const neck = r * 0.3;
  const body: [number, number][] = [
    [0, 0],
    [r * 0.95, 0],
    [r, 0.008],
    [neck * 1.05, h * 0.72],
    [neck, h * 0.78],
    [neck, h],
    [neck * 1.25, h + 0.004],
  ];
  return {
    parts: [
      { slot: "glass", geometry: lathe(body), color: new THREE.Color("#ffffff") },
      liquidIn(body, 0.2 + next() * 0.3, LIQUIDS[Math.floor(next() * LIQUIDS.length)]!),
    ],
    radius: r,
  };
}

function beaker(next: () => number): Piece {
  const r = 0.03 + next() * 0.035;
  const h = r * (1.3 + next() * 0.5);
  const body: [number, number][] = [
    [0, 0],
    [r * 0.95, 0],
    [r, 0.006],
    [r, h],
    [r * 1.06, h + 0.003],
  ];
  const parts: Part[] = [{ slot: "glass", geometry: lathe(body), color: new THREE.Color("#ffffff") }];
  if (next() < 0.8) {
    parts.push(liquidIn(body, 0.25 + next() * 0.55, LIQUIDS[Math.floor(next() * LIQUIDS.length)]!));
  }
  return { parts, radius: r * 1.06 };
}

function jar(next: () => number): Piece {
  const r = 0.045 + next() * 0.03;
  const h = r * (1.4 + next() * 0.6);
  const body: [number, number][] = [
    [0, 0],
    [r * 0.95, 0],
    [r, 0.008],
    [r, h * 0.9],
    [r * 0.86, h],
  ];
  const color = LIQUIDS[Math.floor(next() * LIQUIDS.length)]!;
  return {
    parts: [
      { slot: "glass", geometry: lathe(body), color: new THREE.Color("#ffffff") },
      liquidIn(body, 0.55 + next() * 0.35, color),
      {
        slot: "plastic",
        geometry: new THREE.CylinderGeometry(r * 0.92, r * 0.92, 0.02, 20).translate(0, h + 0.01, 0),
        color: new THREE.Color(next() < 0.5 ? "#f2f2f0" : "#1b1b1d"),
      },
    ],
    radius: r,
  };
}

function washBottle(next: () => number): Piece {
  const r = 0.04;
  const h = 0.17;
  const body: [number, number][] = [
    [0, 0],
    [r, 0],
    [r, h * 0.75],
    [r * 0.55, h * 0.88],
    [r * 0.3, h],
  ];
  const nozzle = new THREE.CylinderGeometry(0.004, 0.006, 0.12, 8).rotateZ(-0.9).translate(0.04, h + 0.035, 0);
  const tint = new THREE.Color(next() < 0.6 ? "#f4f4ef" : "#e9e2c4");
  return {
    parts: [
      { slot: "plastic", geometry: lathe(body), color: tint },
      { slot: "plastic", geometry: nozzle, color: tint },
      {
        slot: "plastic",
        geometry: new THREE.CylinderGeometry(r * 0.4, r * 0.4, 0.02, 12).translate(0, h + 0.005, 0),
        color: new THREE.Color(CAPS[Math.floor(next() * CAPS.length)]!),
      },
    ],
    radius: r,
  };
}

function tubeRack(next: () => number): Piece {
  const parts: Part[] = [];
  const white = new THREE.Color("#ecedef");
  const w = 0.22;
  const d = 0.07;
  parts.push({ slot: "plastic", geometry: new THREE.BoxGeometry(w, 0.008, d).translate(0, 0.004, 0), color: white });
  parts.push({ slot: "plastic", geometry: new THREE.BoxGeometry(w, 0.008, d).translate(0, 0.07, 0), color: white });
  for (const x of [-w / 2 + 0.006, w / 2 - 0.006]) {
    parts.push({
      slot: "plastic",
      geometry: new THREE.BoxGeometry(0.008, 0.075, d).translate(x, 0.037, 0),
      color: white,
    });
  }
  for (let i = 0; i < 6; i++) {
    if (next() < 0.2) continue;
    const x = -w / 2 + 0.025 + i * 0.034;
    const tube: [number, number][] = [
      [0, 0.012],
      [0.006, 0.014],
      [0.008, 0.025],
      [0.008, 0.14],
    ];
    const glass = lathe(tube, 10).translate(x, 0, 0);
    const liquid = liquidIn(tube, 0.3 + next() * 0.5, LIQUIDS[Math.floor(next() * LIQUIDS.length)]!);
    liquid.geometry.translate(x, 0, 0);
    parts.push({ slot: "glass", geometry: glass, color: new THREE.Color("#ffffff") }, liquid);
  }
  return { parts, radius: w / 2 };
}

function paperSheet(next: () => number): Piece {
  const w = 0.21;
  const d = 0.297;
  const geometry = new THREE.BoxGeometry(w, 0.002 + next() * 0.008, d).translate(0, 0.003, 0);
  return {
    parts: [{ slot: "paper", geometry, color: new THREE.Color().setHSL(0.12, 0.1, 0.92 + next() * 0.06) }],
    radius: 0.13,
  };
}

const MAKERS: readonly [number, (next: () => number) => Piece][] = [
  [3, (n) => bottle(n, false)],
  [2.2, (n) => bottle(n, true)],
  [2, flask],
  [2.4, beaker],
  [1.6, jar],
  [0.7, washBottle],
  [0.6, tubeRack],
  [0.8, paperSheet],
];

const WEIGHT = MAKERS.reduce((s, [w]) => s + w, 0);

function pickMaker(next: () => number): (next: () => number) => Piece {
  let roll = next() * WEIGHT;
  for (const [w, make] of MAKERS) {
    if ((roll -= w) <= 0) return make;
  }
  return MAKERS[0]![1];
}

function appendPieceToSlots(
  piece: Piece,
  matrix: THREE.Matrix4,
  slots: Map<Slot, THREE.BufferGeometry[]>,
): void {
  for (const part of piece.parts) {
    const g = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry;
    if (g !== part.geometry) part.geometry.dispose();
    g.deleteAttribute("uv");
    g.applyMatrix4(matrix);
    const colors = new Float32Array(g.getAttribute("position").count * 3);
    for (let i = 0; i < colors.length; i += 3) part.color.toArray(colors, i);
    g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    const list = slots.get(part.slot) ?? [];
    list.push(g);
    slots.set(part.slot, list);
  }
}

function buildMergedGlasswareGroup(
  slots: Map<Slot, THREE.BufferGeometry[]>,
  name: string,
): THREE.Group {
  const materials: Record<Slot, THREE.Material> = {
    glass: clearGlass({ name: "Glassware" }),
    amber: new THREE.MeshPhysicalMaterial({
      name: "Amber bottle glass",
      color: "#6b3208",
      roughness: 0.05,
      transparent: true,
      opacity: 0.86,
      clearcoat: 1,
      depthWrite: false,
    }),
    liquid: new THREE.MeshPhysicalMaterial({
      name: "Reagent liquid",
      vertexColors: true,
      roughness: 0.04,
      clearcoat: 1,
      transparent: true,
      opacity: 0.88,
    }),
    plastic: new THREE.MeshStandardMaterial({
      name: "Lab plastic",
      vertexColors: true,
      roughness: 0.42,
    }),
    paper: new THREE.MeshStandardMaterial({
      name: "Labels and paper",
      vertexColors: true,
      roughness: 0.85,
    }),
  };
  const order: Record<Slot, number> = { liquid: 1, amber: 2, glass: 3, plastic: 0, paper: 0 };
  const group = new THREE.Group();
  group.name = name;
  const usedSlots = new Set<Slot>();
  for (const [slot, list] of slots) {
    if (list.length === 0) continue;
    const merged = mergeGeometries(list);
    for (const g of list) g.dispose();
    if (!merged) continue;
    usedSlots.add(slot);
    const mesh = new THREE.Mesh(merged, materials[slot]);
    mesh.name = `Glassware ${slot}`;
    mesh.renderOrder = order[slot];
    mesh.castShadow = slot !== "glass";
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  for (const slot of Object.keys(materials) as Slot[]) {
    if (!usedSlots.has(slot)) materials[slot].dispose();
  }
  return group;
}

export function createBenchGlassware(
  root: THREE.Object3D,
  opts: BenchGlasswareOptions = {},
): BenchGlasswareHandle {
  const bays = Math.max(1, Math.round(opts.bays ?? 3));
  const stride = opts.stride ?? 6.51;
  const seed = opts.seed ?? 907;
  const top = opts.topRange ?? DEFAULT_TOP;

  root.updateMatrixWorld(true);
  const next = createLabRng(seed);
  const ray = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);
  const from = new THREE.Vector3();
  const height = (x: number, z: number): number => {
    ray.set(from.set(x, 2.6, z), down);
    const hit = ray.intersectObject(root, true).find((h) => h.object.visible);
    return hit ? hit.point.y : -1;
  };

  const taken: [number, number, number][] = [];
  const slots = new Map<Slot, THREE.BufferGeometry[]>();
  const matrix = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const spin = new THREE.Quaternion();
  const one = new THREE.Vector3(1, 1, 1);

  const benches = Array.from({ length: bays }, (_, i) =>
    (i ? BENCHES.slice(1) : BENCHES).map(
      ([[ax, bx], z]) => [[ax + i * stride, bx + i * stride], z] as const,
    ),
  ).flat();

  for (const [[ax, bx], [az, bz]] of benches) {
    for (let z = az; z < bz; z += 0.11) {
      for (let x = ax; x < bx; x += 0.11) {
        if (next() < 0.42) continue;
        const piece = pickMaker(next)(next);
        const px = x + (next() - 0.5) * 0.08;
        const pz = z + (next() - 0.5) * 0.08;
        const r = piece.radius + 0.008;
        if (taken.some(([tx, tz, tr]) => Math.hypot(tx - px, tz - pz) < tr + r)) {
          for (const part of piece.parts) part.geometry.dispose();
          continue;
        }
        const y = height(px, pz);
        if (
          y < top[0] ||
          y > top[1] ||
          [
            [r, 0],
            [-r, 0],
            [0, r],
            [0, -r],
          ].some(([dx, dz]) => Math.abs(height(px + dx!, pz + dz!) - y) > 0.006)
        ) {
          for (const part of piece.parts) part.geometry.dispose();
          continue;
        }
        taken.push([px, pz, r]);
        matrix.compose(
          pos.set(px, y, pz),
          spin.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, next() * Math.PI * 2),
          one,
        );
        appendPieceToSlots(piece, matrix, slots);
      }
    }
  }

  const group = buildMergedGlasswareGroup(slots, "Bench glassware");
  return {
    group,
    count: taken.length,
    dispose: () => disposeObject3D(group),
  };
}

export function createLabGlasswareCluster(
  opts: LabGlasswareClusterOptions = {},
): LabGlasswareClusterHandle {
  const width = Math.max(0.65, opts.width ?? 0.9);
  const depth = Math.max(0.38, opts.depth ?? 0.5);
  const seed = opts.seed ?? 907;
  const withTray = opts.withTray ?? true;
  const next = createLabRng(seed);

  const root = new THREE.Group();
  root.name = "LabGlasswareCluster";

  const trayTopY = withTray ? 0.028 : 0;
  if (withTray) {
    const resin = new THREE.MeshPhysicalMaterial({
      name: "Epoxy resin worktop",
      color: "#1b1d1f",
      roughness: 0.32,
      clearcoat: 0.5,
      clearcoatRoughness: 0.25,
    });
    const trimMat = pbrWood({ color: "#5e432e", roughness: 0.52, resolution: 128 });
    const slab = new THREE.Mesh(new THREE.BoxGeometry(width, 0.022, depth), resin);
    slab.position.y = 0.017;
    slab.castShadow = slab.receiveShadow = true;
    const base = new THREE.Mesh(new THREE.BoxGeometry(width - 0.02, 0.006, depth - 0.02), trimMat);
    base.position.y = 0.003;
    base.castShadow = base.receiveShadow = true;
    root.add(base, slab);
  }

  const slots = new Map<Slot, THREE.BufferGeometry[]>();
  const matrix = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const spin = new THREE.Quaternion();
  const one = new THREE.Vector3(1, 1, 1);

  const placements: readonly [number, number, number, (n: () => number) => Piece][] = [
    [-0.31, -0.09, 0.2, (n) => bottle(n, false)],
    [-0.19, -0.11, -0.5, (n) => bottle(n, true)],
    [-0.07, -0.04, 0.4, flask],
    [0.06, -0.1, 0.1, beaker],
    [0.19, -0.11, 0.9, jar],
    [0.32, -0.09, -0.7, washBottle],
    [-0.24, 0.11, 0.15, tubeRack],
    [0.04, 0.1, 0.08, paperSheet],
    [0.25, 0.11, -0.35, (n) => bottle(n, false)],
    [0.35, 0.09, 0.6, beaker],
  ];

  const sx = width / 0.9;
  const sz = depth / 0.5;
  for (const [px, pz, yaw, make] of placements) {
    const piece = make(next);
    matrix.compose(
      pos.set(px * sx, trayTopY, pz * sz),
      spin.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, yaw),
      one,
    );
    appendPieceToSlots(piece, matrix, slots);
  }

  root.add(buildMergedGlasswareGroup(slots, "Glassware cluster"));
  return {
    group: root,
    dispose: () => disposeObject3D(root),
  };
}
