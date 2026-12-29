import { canvas, config, done, log, post } from "live-studio/lab";
import * as THREE from "three";

import { AREAS, type AreaName } from "../src/korea-border/areas";
import { packForBake, skyFile } from "../src/korea-border/bake-export";
import { loadOutside } from "../src/korea-border/light";
import { SKY_YAW, type SkyHour } from "../src/korea-border/lighting";
import { setupLookdev } from "film-stage/lookdev";

const { lab = {} } = (await config()) as { lab?: Record<string, string> };
const look = setupLookdev({ canvas: canvas(), width: 64, height: 64, scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera() });
for (const name of lab.area!.split(",") as AreaName[]) {
  const { build, spec } = AREAS[name];
  const area = await build(look.renderer, { light: "none" });
  const data = packForBake(area);
  await post(`/still/bake_${name}.bin.gz`, await new Response(data.stream().pipeThrough(new CompressionStream("gzip"))).blob());
  const states = [];
  for (const [hour, light] of Object.entries(spec.outside) as [SkyHour, (typeof spec.outside)["day"]][]) {
    const sky = await loadOutside({ ...area, baked: true, daylight: hour });
    await post(`/still/sky_${name}_${hour}.hdr`, skyFile(sky!, SKY_YAW[name]![hour]));
    states.push({ hour, ...light, screens: 1, wash: Array(3).fill(light!.rooms!.lamps) });
  }
  const { centre, radius } = spec.live!;
  const near = radius * 0.4;
  const room = { min: [centre[0] - near, -10, centre[2] - near], max: [centre[0] + near, 20, centre[2] + near] };
  await post(`/still/bake_${name}.json`, new Blob([JSON.stringify({ states, room })]));
  await log(`${name}: ${(data.size / 1e6).toFixed(1)} MB, ${area.fixed.filter((m) => m.name.includes("@")).reduce((n, m) => n + m.geometry.index!.count / 3, 0)} triangles to light, ${area.rooms.length} rooms`);
  area.dispose();
}
await done();
