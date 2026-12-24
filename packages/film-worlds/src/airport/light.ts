import { bakeBounceLight } from "film-stage/bounce";
import { bakeSceneProbe } from "film-stage/lights";
import { applyBoxProjectedIBL } from "film-stage/shaders";
import * as THREE from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";

import { type Area, lampsAtFullPower, lightByProbes } from "./area";
import { worldUrl } from "./url";

export interface AreaLight {
  /** Makes this area's probes and reflections the ones the scene uses. */
  activate: (scene: THREE.Scene) => void;
  deactivate: (scene: THREE.Scene) => void;
  dispose: () => void;
}

/** The sky seen through windows and over the apron, or null for a closed room. */
export async function loadOutside(area: Area): Promise<THREE.DataTexture | null> {
  const sky = area.outside[area.daylight]?.sky;
  if (!sky) return null;
  const texture = await new HDRLoader().loadAsync(worldUrl(sky.file));
  texture.mapping = THREE.EquirectangularReflectionMapping;
  return texture;
}

/** Takes the light of a baked room for everything that is not in its light map: reflections and a grid of light probes. */
export function lightArea(renderer: THREE.WebGLRenderer, scene: THREE.Scene, area: Area, outside: THREE.Texture | null, hide: readonly THREE.Object3D[] = []): AreaLight {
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
  const strength = area.outside[area.daylight]?.sky?.strength ?? 1;
  const showSky = (target: THREE.Scene) => {
    target.background = outside;
    target.backgroundIntensity = strength;
  };
  showSky(scene);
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
        showSky(target);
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
