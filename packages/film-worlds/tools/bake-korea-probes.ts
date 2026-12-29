import { bakeBounceLight, bounceBake } from "film-stage/bounce";
import { setupLookdev } from "film-stage/lookdev";
import { canvas, config, done, log, post } from "live-studio/lab";
import * as THREE from "three";

import { type Daylight, lampsAtFullPower } from "../src/korea-border/area";
import { AREAS, type AreaName } from "../src/korea-border/areas";
import { lightArea, loadOutside } from "../src/korea-border/light";
import { packProbes, probeBoxes } from "../src/korea-border/probes";

const { lab = {} } = (await config()) as { lab?: Record<string, string> };
const name = lab.area as AreaName;
const daylight = lab.hour as Daylight;
const scene = new THREE.Scene();
const { renderer } = setupLookdev({ canvas: canvas(), width: 64, height: 64, scene, camera: new THREE.PerspectiveCamera() });
const area = await AREAS[name].build(renderer, { daylight, light: "baked" });
scene.add(area.group);
area.update(0);
lightArea(renderer, scene, area, await loadOutside(area), []).activate(scene);
lampsAtFullPower(area.group);
const grass: THREE.Object3D[] = [];
area.group.traverse((o) => void (o.name === "Meadow" && grass.push(o)));
const atlases: Float32Array[] = [];
bounceBake.store = { load: () => undefined, save: (_, atlas) => void atlases.push(atlas) };
bounceBake.onUnkept = (label, reason) => {
  throw new Error(`${label}: ${reason}`);
};
const grids = probeBoxes(area).map(({ box, spacing }) => {
  const { grid } = bakeBounceLight(renderer, scene, { center: box.getCenter(new THREE.Vector3()).toArray(), size: box.getSize(new THREE.Vector3()).toArray(), spacing, bounces: 1, cubemapSize: 16, far: 400, hide: grass });
  scene.remove(grid);
  return grid;
});
await post(`/still/${name}-${daylight}.probes`, packProbes(grids.map((grid, i) => ({ grid, atlas: atlases[i]! }))));
await log(`${name} ${daylight}: probes ${grids.map((g) => g.resolution.toArray().join("x")).join(", ")}`);
await done();
