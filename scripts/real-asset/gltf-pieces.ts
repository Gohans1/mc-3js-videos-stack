type GltfNode = {
  name?: string;
  mesh?: number;
  children?: number[];
  translation?: number[];
  extras?: { lod?: { index?: number } };
};
type GltfNodes = {
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes?: GltfNode[];
  skins?: unknown[];
  meshes?: { primitives?: { attributes?: { POSITION?: number } }[] }[];
  accessors?: { min?: number[]; max?: number[] }[];
};
export type GltfPieceLayout = {
  pieces: string[];
  rigged: boolean;
  overlappingVariants: boolean;
};

const threeNodeName = (name: string) => name.replace(/\s/g, "_").replace(/[[\].:/]/g, "");
const VAR_PIECE_NAME = /_Var[A-Z0-9]+/i;
const MEGASCAN_INDEXED_PIECE = /^(.+?)_LOD\d+_TIER\d+_\d+$/i;

const hasMeshNode = (nodes: GltfNode[], idx: number, seen = new Set<number>()): boolean => {
  if (seen.has(idx)) return false;
  seen.add(idx);
  const node = nodes[idx];
  if (!node || node.extras?.lod?.index) return false;
  if (node.mesh !== undefined) return true;
  return (node.children ?? []).some((child) => hasMeshNode(nodes, child, seen));
};

const meshNodeBounds = (doc: GltfNodes, idx: number) => {
  const nodes = doc.nodes ?? [];
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const visit = (ni: number, tx = 0, ty = 0, tz = 0, seen = new Set<number>()) => {
    if (seen.has(ni)) return;
    seen.add(ni);
    const node = nodes[ni];
    if (!node || node.extras?.lod?.index) return;
    const t = node.translation ?? [0, 0, 0];
    const x = tx + (t[0] ?? 0);
    const y = ty + (t[1] ?? 0);
    const z = tz + (t[2] ?? 0);
    if (node.mesh !== undefined) {
      for (const prim of doc.meshes?.[node.mesh]?.primitives ?? []) {
        const pos = prim.attributes?.POSITION;
        const acc = pos !== undefined ? doc.accessors?.[pos] : undefined;
        if (acc?.min?.length === 3 && acc?.max?.length === 3) {
          const off = [x, y, z];
          for (let a = 0; a < 3; a++) {
            min[a] = Math.min(min[a]!, acc.min[a]! + off[a]!);
            max[a] = Math.max(max[a]!, acc.max[a]! + off[a]!);
          }
        }
      }
    }
    for (const child of node.children ?? []) visit(child, x, y, z, seen);
  };
  visit(idx);
  return Number.isFinite(min[0]) ? { min, max } : null;
};

const hasStackedMegascanVariants = (doc: GltfNodes, indices: number[], names: string[]) => {
  if (indices.length < 3) return false;
  const stems = names.map((name) => MEGASCAN_INDEXED_PIECE.exec(name)?.[1]);
  if (!stems.every((stem) => stem && stem === stems[0])) return false;
  const bounds = indices.map((i) => meshNodeBounds(doc, i));
  if (bounds.some((b) => !b)) return false;
  const valid = bounds as { min: number[]; max: number[] }[];
  const centers = valid.map((b) => [
    (b.min[0]! + b.max[0]!) / 2,
    (b.min[1]! + b.max[1]!) / 2,
    (b.min[2]! + b.max[2]!) / 2,
  ]);
  const sizes = valid.map((b) => [
    b.max[0]! - b.min[0]!,
    b.max[1]! - b.min[1]!,
    b.max[2]! - b.min[2]!,
  ]);
  const closeAxes = [0, 1, 2].filter((axis) => {
    const axisCenters = centers.map((c) => c[axis]!);
    const span = Math.max(...axisCenters) - Math.min(...axisCenters);
    const sortedSizes = sizes.map((s) => s[axis]!).sort((a, b) => a - b);
    const median = sortedSizes[Math.floor(sortedSizes.length / 2)]!;
    return median > 0 && span <= median * 0.35;
  }).length;
  return closeAxes >= 2;
};

export function gltfPieceLayout(doc: GltfNodes): GltfPieceLayout {
  const { scene = 0, scenes, nodes = [] } = doc;
  const indices = (scenes?.[scene]?.nodes ?? []).filter((i) => {
    const node = nodes[i];
    return Boolean(node?.name && !node.extras?.lod?.index && hasMeshNode(nodes, i));
  });
  const pieces = indices.map((i) => threeNodeName(nodes[i]!.name!));
  const rigged = Boolean(doc.skins?.length);
  const overlappingVariants =
    !rigged &&
    pieces.length > 1 &&
    (pieces.filter((name) => VAR_PIECE_NAME.test(name)).length >= 2 ||
      hasStackedMegascanVariants(doc, indices, pieces));
  return { pieces, rigged, overlappingVariants };
}
