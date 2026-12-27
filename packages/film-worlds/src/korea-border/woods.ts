import { loadModel } from "film-stage/assets";
import { buildImpostorForest, type ImpostorAtlas, type ImpostorSubject } from "film-stage/forest";
import { createGrassField } from "film-stage/grass";
import { addMaterialHook } from "film-stage/material-hooks";
import { applyLeafLighting } from "film-stage/nature";
import { mulberry32, noise2 } from "film-stage/random";
import * as THREE from "three";

import type { SkyLight, Stage } from "./area";
import type { Height, LandShade } from "./land";
import { worldUrl } from "./url";

const TREES = {
  alder: { row: 0, tall: [4.2, 7.5], file: "tree_small_02", part: 0 },
  oak: { row: 1, tall: [4.8, 9], file: "island_tree_01", part: 0 },
  zelkova: { row: 2, tall: [9, 15], file: "jacaranda_tree", part: 0 },
  fir: { row: 3, tall: [12, 21], file: "fir_tree_01", part: 0 },
  firYoung: { row: 4, tall: [6, 14], file: "fir_tree_01", part: 1 },
  firThin: { row: 5, tall: [7, 15], file: "fir_tree_01", part: 2 },
  pine: { row: 6, tall: [12, 19], file: "pine_tree_01", part: 0 },
  pineBroad: { row: 7, tall: [8, 14], file: "pine_tree_01", part: 1 },
  pineTall: { row: 8, tall: [10, 17], file: "pine_tree_01", part: 2 },
  ash: { row: 9, tall: [8, 14] },
  locust: { row: 10, tall: [7, 12] },
  thicket: { row: 11, tall: [1.8, 4] },
  scrub: { row: 11, tall: [0.6, 1.7] },
} as const satisfies Record<string, { row: number; tall: readonly [number, number]; file?: string; part?: number }>;
export type Tree = keyof typeof TREES;
export type Mix = Partial<Record<Tree, number>>;

interface AtlasNotes { cell: number; around: number; tilts: number[]; trees: { name: string; height: number; width: number }[] }
let photos: Promise<{ atlas: ImpostorAtlas; subjects: ImpostorSubject[] }> | undefined;
function treePhotos() {
  return (photos ??= (async () => {
    const notes = (await (await fetch(worldUrl("trees/atlas.json"))).json()) as AtlasNotes;
    const [colour, normal] = await Promise.all(
      ["colour", "normal"].map(async (kind) => {
        const t = await new THREE.TextureLoader().loadAsync(worldUrl(`trees/${kind}.webp`));
        Object.assign(t, { flipY: false, colorSpace: THREE.NoColorSpace, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 4 });
        t.needsUpdate = true;
        return t;
      }),
    );
    return {
      atlas: { colour: colour!, normal: normal!, rows: notes.trees.length * notes.tilts.length, around: notes.around, tilts: notes.tilts, cellSize: notes.cell, dispose: () => {} },
      subjects: notes.trees.map((t) => ({ ...t, parts: [] })),
    };
  })());
}

function leafy(material: THREE.MeshStandardMaterial, through = 1.4) {
  if (material.name.startsWith("jacaranda")) material.color.setRGB(0.6, 0.86, 0.45);
  material.side = THREE.DoubleSide;
  material.shadowSide = THREE.DoubleSide;
  material.transparent = false;
  material.depthWrite = true;
  material.alphaTest = 0.35;
  material.roughness = 0.78;
  material.metalness = 0;
  if (material.map) material.map.anisotropy = 4;
  applyLeafLighting(material, { transmission: through, undersideMix: 0.1 });
  addMaterialHook(material, {
    id: "korea-leaf",
    key: "korea-leaf",
    uniforms: {},
    onBeforeCompile(shader) {
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <normal_fragment_begin>", THREE.ShaderChunk.normal_fragment_begin.replace(/#ifdef DOUBLE_SIDED\s+normal \*= faceDirection;\s+#endif/, ""))
        .replace("#include <aomap_fragment>", "#include <aomap_fragment>\nreflectedLight.indirectSpecular *= 0.25; reflectedLight.directSpecular *= 0.4;")
        .replace("#include <map_fragment>", `#include <map_fragment>
{ vec2 texel = fwidth(vMapUv) * vec2(textureSize(map, 0)); diffuseColor.a *= 1.0 + 0.28 * max(0.0, 0.5 * log2(max(dot(texel, texel), 1e-6))); }`);
    },
  });
}

interface Piece { geometry: THREE.BufferGeometry; material: THREE.Material; at: THREE.Matrix4 }
interface Variant { name: string; pieces: Piece[]; height: number; foot: number }
const models = new Map<string, Promise<Variant[]>>();

function variants(file: string, kind: "tree" | "plant" | "solid"): Promise<Variant[]> {
  let made = models.get(file);
  if (!made) {
    made = (async () => {
      const root = await loadModel(worldUrl(file), file);
      root.updateMatrixWorld(true);
      const done = new Set<THREE.Material>();
      let top: THREE.Object3D = root;
      while (top.children.length === 1 && !(top.children[0] instanceof THREE.Mesh)) top = top.children[0]!;
      const meshes = top.children.filter((o) => o instanceof THREE.Mesh);
      const onePlant = meshes.length === top.children.length && new Set(meshes.map((o) => o.material)).size === meshes.length;
      const made = (onePlant ? [top] : top.children).map((variant) => {
        const box = new THREE.Box3().setFromObject(variant, true);
        const middle = box.getCenter(new THREE.Vector3());
        const home = kind === "tree" ? new THREE.Matrix4() : new THREE.Matrix4().makeTranslation(-middle.x, -box.min.y, -middle.z);
        const pieces: Piece[] = [];
        let foot = Infinity;
        variant.traverse((o) => {
          if (!(o instanceof THREE.Mesh)) return;
          const m = o.material as THREE.MeshStandardMaterial;
          if (!done.has(m)) {
            done.add(m);
            if (kind === "plant" || m.alphaTest > 0 || m.transparent) leafy(m, kind === "tree" ? 1.7 : 1.2);
            else if (kind === "tree") m.color.setScalar(1.35);
          }
          if (m.alphaTest === 0) foot = Math.min(foot, new THREE.Box3().setFromObject(o, true).min.y);
          pieces.push({ geometry: o.geometry, material: m, at: home.clone().multiply(o.matrixWorld) });
        });
        return { name: variant.name, pieces, height: box.max.y - (kind === "tree" ? Math.max(0, foot) : box.min.y), foot: Math.max(0, foot) };
      });
      const tallest = Math.max(...made.map((v) => v.height));
      return kind === "tree" ? made : made.map((v) => ({ ...v, height: tallest }));
    })();
    models.set(file, made);
  }
  return made;
}

export interface Placed { x: number; y: number; z: number; turn: number;  tall: number; lean?: number; wide?: number }

function instance(stage: Stage, name: string, variant: Variant, list: readonly Placed[], shadow = true) {
  if (!list.length) return;
  const [m, q, e, v, s] = [new THREE.Matrix4(), new THREE.Quaternion(), new THREE.Euler(), new THREE.Vector3(), new THREE.Vector3()];
  for (const { geometry, material, at } of variant.pieces) {
    const mesh = new THREE.InstancedMesh(geometry, material, list.length);
    for (const [i, t] of list.entries()) {
      const size = t.tall / variant.height;
      q.setFromEuler(e.set((t.lean ?? 0) * Math.cos(t.turn * 3), t.turn, (t.lean ?? 0) * Math.sin(t.turn * 3)));
      mesh.setMatrixAt(i, m.compose(v.set(t.x, t.y, t.z), q, s.set(size * (t.wide ?? 1), size, size * (t.wide ?? 1))).multiply(at));
    }
    mesh.name = name;
    mesh.receiveShadow = true;
    if (!shadow) mesh.userData.noShadow = true;
    stage.add(mesh);
  }
}

export interface WoodsOptions {
  heightAt: Height;
  shade: LandShade;
  densityAt: (x: number, z: number) => number;
  mixAt: (x: number, z: number) => Mix;
  extent: readonly [x0: number, x1: number, z0: number, z1: number];
  focus: readonly (readonly [x: number, z: number])[];
  near?: number;
  most?: number;
  gap?: number;
  reach?: number;
  tallness?: number;
  outside: SkyLight | undefined;
  live: { centre: readonly [number, number, number]; radius: number };
  tint?: readonly [number, number, number];
  seed?: number;
}

export async function woods(stage: Stage, renderer: THREE.WebGLRenderer, o: WoodsOptions) {
  const random = mulberry32(o.seed ?? 5);
  const [gap, near, reach] = [o.gap ?? 4.2, o.near ?? 42, o.reach ?? 1500];
  const from = (x: number, z: number) => Math.min(...o.focus.map(([fx, fz]) => Math.hypot(x - fx, z - fz)));
  const spots: { x: number; y: number; z: number; kind: Tree; tall: number; turn: number; tone: number; away: number }[] = [];
  const rings = [[0, 190, 1], [190, 460, 1.55], [460, 950, 2.5], [950, reach, 3.9]] as const;
  for (const [a, b, spread] of rings) {
    const step = gap * spread;
    for (let gx = o.extent[0]; gx < o.extent[1]; gx += step)
      for (let gz = o.extent[2]; gz < o.extent[3]; gz += step) {
        const [x, z] = [gx + random() * step, gz + random() * step];
        const [pick, size, turn, tone] = [random(), random(), random() * Math.PI * 2, random()];
        const away = from(x, z);
        if (away < a || away >= b || random() > o.densityAt(x, z)) continue;
        const mix = Object.entries(o.mixAt(x, z)) as [Tree, number][];
        let left = pick * mix.reduce((s, [, w]) => s + w, 0);
        let kind = (mix.find(([, w]) => (left -= w) <= 0) ?? mix[0])?.[0];
        if (!kind) continue;
        if (away < near && !("file" in TREES[kind])) kind = (["alder", "oak", "alder", "pineBroad"] as const)[Math.floor(tone * 4)]!;
        const [lo, hi] = TREES[kind].tall;
        const stand = noise2(x / 38, z / 38, 7);
        const tall = (lo + (hi - lo) * (0.55 * size + 0.45 * stand)) * (size < 0.18 ? 0.55 : 1) * (o.tallness ?? 1) * (1 + (spread - 1) * 0.16);
        spots.push({ x, y: o.heightAt(x, z), z, kind, tall, turn, tone: THREE.MathUtils.clamp(0.5 * tone + 0.7 * noise2(x / 60 + 9, z / 60, 21) - 0.1, 0, 1), away });
      }
  }
  const real = spots.filter((s) => s.away < near && "file" in TREES[s.kind]).sort((a, b) => a.away - b.away).slice(0, o.most ?? 170);
  const close = new Set(real);
  const far = spots.filter((s) => !close.has(s));
  await Promise.all(
    [...new Set(real.map((s) => s.kind))].map(async (kind) => {
      const tree = TREES[kind] as { file: string; part: number };
      const all = await variants(`trees/${tree.file}.glb`, "tree");
      instance(stage, `Tree ${kind}`, all[tree.part]!, real.filter((s) => s.kind === kind).map((s) => ({ ...s, y: s.y - s.tall * (0.017 + all[tree.part]!.foot / all[tree.part]!.height), lean: (s.tone - 0.4) * 0.09, wide: 0.85 + s.tone * 0.45 })));
    }),
  );
  const { atlas, subjects } = await treePhotos();
  const forest = buildImpostorForest(renderer, subjects, far.map((s) => {
    const { row } = TREES[s.kind];
    return { x: s.x, y: s.y - s.tall * 0.02, z: s.z, turn: s.turn, size: s.tall / subjects[row]!.height, kind: row, tone: s.tone };
  }), { name: "Woods", fadeStart: 0, fadeEnd: 0.1, chunkSize: 500, atlas });
  const tint = o.tint ?? [1, 1, 1];
  addMaterialHook(forest.material, {
    id: "korea-woods",
    key: `korea-woods-${tint.join()}`,
    uniforms: {},
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nattribute float aSun;\nvarying float vSun;").replace("#include <project_vertex>", "vSun = aSun;\n#include <project_vertex>");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying float vSun;")
        .replace("#include <roughnessmap_fragment>", `diffuseColor.rgb *= vec3(${tint.map((v) => v.toFixed(3)).join(", ")});\n#include <roughnessmap_fragment>`)
        .replace("#include <opaque_fragment>", "outgoingLight -= (reflectedLight.directDiffuse + reflectedLight.directSpecular) * (1.0 - vSun);\n#include <opaque_fragment>");
    },
  });
  forest.group.traverse((mesh) => {
    mesh.userData.noShadow = true;
    if (!(mesh instanceof THREE.Mesh)) return;
    const at = mesh.geometry.getAttribute("aAt") as THREE.BufferAttribute;
    const lit = Float32Array.from({ length: at.count }, (_, i) => {
      const crowd = o.densityAt(at.getX(i), at.getZ(i));
      return o.shade.sunAt(at.getX(i), at.getZ(i)) * (1 - 0.25 * crowd);
    });
    mesh.geometry.setAttribute("aSun", new THREE.InstancedBufferAttribute(lit, 1));
  });
  stage.add(forest.group);
  stage.tick(forest.update);
  return { real: real.length, far: far.length };
}

const PLANTS = {
  bush: ["models/shrub_02/shrub_02_1k.gltf", [0.9, 2.4]],
  bramble: ["models/shrub_03/shrub_03_1k.gltf", [0.35, 0.95]],
  creeper: ["models/shrub_04/shrub_04_1k.gltf", [0.25, 0.7]],
  fern: ["models/fern_02/fern_02_1k.gltf", [0.35, 0.8]],
  tuft: ["models/grass_medium_01/grass_medium_01_1k.gltf", [0.3, 0.62], /tall|mid_[bc]|small/],
  straw: ["models/grass_medium_02/grass_medium_02_1k.gltf", [0.45, 0.95], /_[ace]$/],
  nettle: ["models/nettle_plant/nettle_plant_1k.gltf", [0.25, 0.55]],
  weed: ["models/weed_plant_02/weed_plant_02_1k.gltf", [0.12, 0.3]],
  branches: ["models/dry_branches_medium_01/dry_branches_medium_01_1k.gltf", [0.25, 0.5]],
  rock: ["models/rock_moss_set_01/rock_moss_set_01_1k.gltf", [0.25, 1.1]],
  log: ["models/dead_tree_trunk_02/dead_tree_trunk_02_1k.gltf", [0.6, 1]],
  stump: ["models/tree_stump_01/tree_stump_01_1k.gltf", [0.45, 0.95], /_[ace]$/],
} as const satisfies Record<string, readonly [string, readonly [number, number], RegExp?]>;
export type Plant = keyof typeof PLANTS;
const SOLID = new Set<Plant>(["branches", "rock", "log", "stump"]);

export interface ThicketOptions {
  heightAt: Height;
  focus: readonly (readonly [x: number, z: number])[];
  reach: number;
  gap: number;
  densityAt: (x: number, z: number) => number;
  mix: Partial<Record<Plant, number>>;
  size?: number;
  seed?: number;
}

export async function thicket(stage: Stage, o: ThicketOptions) {
  const random = mulberry32(o.seed ?? 9);
  const lists = new Map<Plant, Placed[]>();
  const kinds = Object.entries(o.mix) as [Plant, number][];
  const total = kinds.reduce((s, [, w]) => s + w, 0);
  const [xs, zs] = [o.focus.map((f) => f[0]), o.focus.map((f) => f[1])];
  for (let gx = Math.min(...xs) - o.reach; gx < Math.max(...xs) + o.reach; gx += o.gap)
    for (let gz = Math.min(...zs) - o.reach; gz < Math.max(...zs) + o.reach; gz += o.gap) {
      const [x, z] = [gx + random() * o.gap, gz + random() * o.gap];
      const [pick, size, turn, chance] = [random(), random(), random() * Math.PI * 2, random()];
      const away = Math.min(...o.focus.map((f) => Math.hypot(x - f[0], z - f[1])));
      if (away > o.reach || chance > o.densityAt(x, z) * (1 - 0.6 * (away / o.reach) ** 2)) continue;
      let left = pick * total;
      const kind = (kinds.find(([, w]) => (left -= w) <= 0) ?? kinds[0]!)[0];
      const [lo, hi] = PLANTS[kind][1];
      const tall = (lo + (hi - lo) * size * size) * (o.size ?? 1);
      (lists.get(kind) ?? lists.set(kind, []).get(kind)!).push({ x, y: o.heightAt(x, z) - (SOLID.has(kind) ? tall * 0.22 : 0.03), z, turn, tall, lean: (random() - 0.5) * 0.25, wide: 0.9 + random() * 0.5 });
    }
  await Promise.all(
    [...lists].map(async ([kind, list]) => {
      const [file, , pick] = PLANTS[kind] as readonly [string, readonly [number, number], RegExp?];
      const all = (await variants(file, SOLID.has(kind) ? "solid" : "plant")).filter((v) => !pick || pick.test(v.name));
      for (const [i, v] of all.entries()) instance(stage, `Thicket ${kind}`, v, list.filter((_, k) => k % all.length === i), kind !== "tuft" && kind !== "straw");
    }),
  );
}

export interface GrassOptions {
  heightAt: Height;
  centre: readonly [x: number, z: number];
  reach: number;
  blades: number;
  tall: number;
  densityAt: (x: number, z: number) => number;
  dry: number;
  outside: SkyLight | undefined;
  seed?: number;
}

export function wildGrass(stage: Stage, o: GrassOptions) {
  const sun = o.outside?.sun;
  const [root, tip] = [new THREE.Color("#39431f").lerp(new THREE.Color("#6f5c39"), o.dry), new THREE.Color("#75854a").lerp(new THREE.Color("#b3a06f"), o.dry)];
  const seed = o.seed ?? 3;
  for (const [layer, share, tall, wide] of [[0, 0.62, 0.6, 0.011], [1, 0.38, 1, 0.014]] as const) {
    const field = createGrassField({
      center: [o.centre[0], o.centre[1]],
      nearRadius: o.reach * 0.42,
      farRadius: o.reach,
      nearCount: o.blades * share * 0.5,
      farCount: o.blades * share * 0.5,
      nearSegments: 4,
      farSegments: 2,
      bladeWidth: wide,
      bladeHeight: o.tall * tall,
      heightVariance: 0.75,
      baseColor: root,
      tipColor: layer ? tip.clone().lerp(new THREE.Color("#b59c66"), 0.35 + 0.4 * o.dry) : tip,
      translucencyColor: "#b9b35c",
      translucency: 0.35,
      windStrength: 0.3,
      windSpeed: 1.2,
      sunDir: sun ? [...sun.to] : [0.3, 0.8, 0.3],
      sunColor: new THREE.Color(...(sun?.colour ?? ([0.4, 0.45, 0.6] as const))),
      seed: seed + layer * 101,
      heightAt: (x, z) => o.heightAt(x, z) - 0.02,
      maskAt: (x, z) => {
        const tuft = THREE.MathUtils.smoothstep(noise2(x * 1.7, z * 1.7, seed + layer) * 0.6 + noise2(x * 0.4, z * 0.4, seed + 9) * 0.4, 0.34, 0.62);
        const away = Math.hypot(x - o.centre[0], z - o.centre[1]) / o.reach;
        return tuft * o.densityAt(x, z) * (1 - THREE.MathUtils.smoothstep(away, 0.6, 1));
      },
    });
    field.group.traverse((mesh) => void (mesh.userData.noShadow = true));
    addMaterialHook(field.material, {
      id: "korea-grass",
      key: "korea-grass",
      uniforms: {},
      onBeforeCompile(shader) {
        shader.fragmentShader = shader.fragmentShader
          .replace("#include <normal_fragment_begin>", "#include <normal_fragment_begin>\nnormal = normalize(mix(normal, viewMatrix[1].xyz, 0.72));")
          .replace("#include <aomap_fragment>", "{ float low = smoothstep(0.0, 0.55, vBladeT); reflectedLight.indirectDiffuse *= mix(0.4, 1.0, low); reflectedLight.directDiffuse *= mix(0.45, 1.0, low); reflectedLight.directSpecular *= 0.3; reflectedLight.indirectSpecular *= 0.3; }");
      },
    });
    stage.add(field.group);
    stage.tick((t) => field.update(t));
  }
}
