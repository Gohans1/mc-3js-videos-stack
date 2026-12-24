import { bakeBounceLight } from "film-stage/bounce";
import { bakeSceneProbe } from "film-stage/lights";
import { applyBoxProjectedIBL } from "film-stage/shaders";
import * as THREE from "three";

import { type Area, lampsAtFullPower, lightByProbes } from "./area";

export interface AreaLight {
  /** Makes this area's probes and reflections the ones the scene uses. */
  activate: (scene: THREE.Scene) => void;
  deactivate: (scene: THREE.Scene) => void;
  dispose: () => void;
}

/** Takes the light of a baked room for everything that is not in its light map: reflections and a grid of light probes. */
export function lightArea(renderer: THREE.WebGLRenderer, scene: THREE.Scene, area: Area, hide: readonly THREE.Object3D[] = []): AreaLight {
  const { min, max } = area.room;
  const at = (p: readonly number[]) => new THREE.Vector3(...(p as [number, number, number])).add(area.group.position);
  const boxMin = at(min);
  const boxMax = at(max);
  const eye = at(area.eye);
  area.group.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    for (const m of [o.material].flat()) if (m instanceof THREE.MeshStandardMaterial) applyBoxProjectedIBL(m, { boxMin, boxMax, probePos: eye });
  });
  lightByProbes(area.group);
  const restore = lampsAtFullPower(area.group);
  const hidden = hide.filter((o) => o.visible);
  for (const o of hidden) o.visible = false;
  scene.environment = null;
  scene.updateMatrixWorld(true);
  try {
    // Two rounds: metal is black in the first picture because it has nothing to reflect yet.
    const first = bakeSceneProbe(renderer, scene, { position: eye, near: 0.05, far: 400, size: 256, sigma: 0 });
    scene.environment = first.texture;
    scene.environmentIntensity = 1;
    const env = bakeSceneProbe(renderer, scene, { position: eye, near: 0.05, far: 400, size: 512, sigma: 0 });
    scene.environment = env.texture;
    first.dispose();
    const size = boxMax.clone().sub(boxMin);
    const grid = bakeBounceLight(renderer, scene, {
      center: boxMin.clone().add(boxMax).multiplyScalar(0.5).toArray(),
      size: size.toArray(),
      spacing: area.spacing ?? 1.6,
      bounces: 0,
      cubemapSize: 16,
      far: 200,
    });
    scene.remove(grid.grid);
    return {
      activate(target) {
        target.environment = env.texture;
        target.environmentIntensity = 1;
        target.environmentRotation.set(0, 0, 0);
        target.add(grid.grid);
      },
      deactivate(target) {
        target.remove(grid.grid);
      },
      dispose() {
        grid.dispose();
        env.dispose();
      },
    };
  } finally {
    restore();
    for (const o of hidden) o.visible = true;
    scene.environment = null;
  }
}
