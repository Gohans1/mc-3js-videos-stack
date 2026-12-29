import { canvas, config, done, log, post } from "live-studio/lab";
import * as THREE from "three";

import { AREAS, type AreaName } from "../src/airport/areas";
import { type AreaSpec, type Daylight, levelsOf, type SkyLight } from "../src/airport/area";
import { packForBake } from "../src/airport/bake-export";
import { setupLookdev } from "../src/airport/lookdev";

const { lab = {} } = (await config()) as { lab?: Record<string, string> };
const look = setupLookdev({ canvas: canvas(), width: 64, height: 64, scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera() });
for (const name of lab.area!.split(",") as AreaName[]) {
  const { build } = AREAS[name];
  const spec: AreaSpec = AREAS[name].spec;
  const area = await build(look.renderer, { baked: false });
  area.group.updateMatrixWorld(true);
  const data = packForBake(area.fixed, [area.loose]);
  await post(`/still/bake_${name}.bin.gz`, await new Response(data.stream().pipeThrough(new CompressionStream("gzip"))).blob());
  const states: ({ suffix: string; lampsOff?: boolean } & SkyLight)[] = Object.entries(spec.outside).map(([time, light]) => ({ suffix: time === "day" ? "" : `-${time}`, ...light, screens: levelsOf(spec, time as Daylight).screens }));
  if (spec.dark) states.push({ suffix: "-dark", ...spec.outside.night, spots: spec.darkSpots ?? spec.outside.night?.spots, screens: levelsOf(spec, "night", true).screens, lampsOff: true });
  await post(`/still/bake_${name}.json`, new Blob([JSON.stringify({ states, room: spec.room })]));
  await log(`${name}: ${(data.size / 1e6).toFixed(1)} MB, ${area.fixed.reduce((n, m) => n + m.geometry.index!.count / 3, 0)} triangles`);
  area.dispose();
}
await done();
