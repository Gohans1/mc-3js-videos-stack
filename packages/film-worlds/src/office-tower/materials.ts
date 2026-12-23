import { metreUv } from "film-stage/assets";
import * as THREE from "three";

import { clearGlass } from "./glass";
import { plain } from "./kit";
import { loadRealSurface } from "./load";
import { satinParquet, woolRug } from "./sets/building";
import { acousticCeiling, carpetTiles, drapery, limewash, linenPaper, oak, paintedOak, repaint, stone, walnut } from "./sets/finishes";
import { loadFurniture } from "./sets/furniture";
import { STAFF } from "./sets/tower";

const furnitureMaterial = async (key: "darkWood" | "deskVeneer" | "leather") => (await loadFurniture({ kit: {} as never }, [key]))[key];

const ceilingTiles = async () => {
  const over = await acousticCeiling();
  return over(0, 1, 0, 1, 0, [0, 0], new THREE.Group()).material as THREE.Material;
};

const prisonBlock = async (color: string, contrast: number, name: string) => {
  const material = repaint(await loadRealSurface("textures/whitewashed_brick/", { breakTiling: false }), color, contrast, name);
  material.normalScale.setScalar(0.7);
  return material;
};

export const MATERIALS: Record<string, { label: string; load: () => Promise<THREE.Material> }> = {
  "limewash-blue": { label: "blue limewash plaster wall paint of the office floor", load: () => limewash("#a3c2d8") },
  "limewash-clara": { label: "violet limewash wall paint of Clara's room", load: () => limewash(STAFF[0].wall) },
  "limewash-derek": { label: "blue limewash wall paint of Derek's room", load: () => limewash(STAFF[1].wall) },
  "limewash-yuna": { label: "sand limewash wall paint of Yuna's room", load: () => limewash(STAFF[2].wall) },
  "limewash-leo": { label: "green limewash wall paint of Leo's room", load: () => limewash(STAFF[3].wall) },
  "limewash-owen": { label: "pale blue limewash wall paint of Owen's tower room", load: () => limewash(STAFF[4].wall) },
  "linen-wallpaper": { label: "cream linen wallpaper of the corridor and boss room", load: () => linenPaper("#d9cfbd") },
  "linen-wallpaper-tower": { label: "cream linen wallpaper of the tower rooms", load: () => linenPaper("#d8cdbb") },
  "acoustic-ceiling-tiles": { label: "suspended acoustic ceiling tile", load: ceilingTiles },
  "herringbone-parquet": { label: "satin herringbone parquet floor of the boss room", load: satinParquet },
  "laminate-floor": { label: "laminate plank floor of the offices", load: () => loadRealSurface("textures/laminate_floor_02/", { breakTiling: false }) },
  "carpet-tiles": { label: "grey carpet tiles of the corridor", load: () => carpetTiles() },
  "walnut-veneer": { label: "walnut veneer wood", load: () => walnut() },
  "walnut-veneer-dark": { label: "dark walnut veneer of the bookcases", load: () => walnut("#5f4434") },
  "oak-veneer": { label: "oak veneer wood", load: () => oak() },
  "oak-veneer-bookcase": { label: "oak veneer of the bookcases and console tables", load: () => oak("#a98f72") },
  "painted-oak-door": { label: "blue-grey painted oak of the closed doors", load: () => paintedOak() },
  "desk-dark-wood": { label: "dark wood of the staff desks", load: () => furnitureMaterial("darkWood") },
  "desk-veneer": { label: "dark walnut top of the boss desk", load: () => furnitureMaterial("deskVeneer") },
  "black-leather": { label: "black leather desk mat", load: () => furnitureMaterial("leather") },
  "wool-rug": { label: "beige wool rug", load: woolRug },
  "drapery-linen": { label: "grey linen curtain fabric", load: () => drapery("#8a8479") },
  "precast-stone": { label: "precast stone of the tower facade", load: () => stone("#b5a792") },
  "prison-ceiling-concrete": { label: "grey concrete of the cell ceiling", load: () => stone("#a9a79f") },
  "prison-floor-concrete": {
    label: "concrete panel floor of the cell",
    load: async () => Object.assign(await loadRealSurface("textures/concrete_panels/", { breakTiling: false }), { roughness: 0.62 }),
  },
  "prison-block-upper": { label: "painted brick block, upper half of the cell wall", load: () => prisonBlock("#c8c6b9", 0.55, "Painted block, upper") },
  "prison-block-lower": { label: "green painted brick block, dado of the cell wall", load: () => prisonBlock("#4f6158", 0.45, "Painted block, lower") },
  "black-aluminium": { label: "black aluminium window and partition frame", load: async () => plain("#23272c", 0.38, 0.55, "Black aluminium") },
  "brushed-brass": { label: "brushed brass trim", load: async () => plain("#9a8260", 0.38, 0.9, "Brushed brass") },
  steel: { label: "steel of the door handles", load: async () => plain("#c3c6c9", 0.25, 0.95, "Steel") },
  "partition-glass": {
    label: "clear glass of the office partitions",
    load: async () => Object.assign(clearGlass("Partition glass", { color: "#4d5f5d", face: 0.02, edge: 0.4, lamps: false }), { roughness: 0.05, envMapIntensity: 0.35 }),
  },
  "window-glass": {
    label: "clear window glass",
    load: async () => Object.assign(clearGlass("Window glass", { color: "#7d9694", face: 0.03, edge: 0.25, lamps: false }), { roughness: 0.04, envMapIntensity: 0.8 }),
  },
};

export async function swatch(id: string) {
  const material = await MATERIALS[id]!.load();
  const group = new THREE.Group();
  group.name = `Material ${id}`;
  const panel = new THREE.Mesh(metreUv(new THREE.PlaneGeometry(1, 1)), material);
  panel.position.y = 0.5;
  const ball = new THREE.SphereGeometry(0.22, 48, 32);
  const uv = ball.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2 * Math.PI * 0.22, uv.getY(i) * Math.PI * 0.22);
  const sphere = new THREE.Mesh(ball, material);
  sphere.position.set(0.78, 0.22, 0.25);
  group.add(panel, sphere);
  return group;
}
