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
  /** Sky, haze and reflections again, for a film whose light timeline also writes them every frame. */
  dress: (scene: THREE.Scene) => void;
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

/** The sun and floodlights of an outdoor area as real lights with shadows. */
function liveLights(area: Area): THREE.Object3D[] {
  if (!area.live) return [];
  const { sun, spots = [] } = area.outside[area.daylight] ?? {};
  const { centre, radius } = area.live;
  const middle = new THREE.Vector3(...centre).add(area.group.position);
  const out: THREE.Object3D[] = [];
  const setShadow = (light: THREE.DirectionalLight | THREE.SpotLight, size: number, bias: number) => {
    light.castShadow = true;
    light.shadow.mapSize.set(size, size);
    light.shadow.bias = -0.00003; // about 1 cm of the sun's 300 m range
    light.shadow.normalBias = bias;
  };
  if (sun) {
    const light = new THREE.DirectionalLight(new THREE.Color(...sun.colour), sun.irradiance);
    light.target.position.copy(middle);
    const away = Math.max(160, radius * 2);
    light.position.copy(new THREE.Vector3(...sun.to).normalize().multiplyScalar(away).add(middle));
    Object.assign(light.shadow.camera, { left: -radius, right: radius, top: radius, bottom: -radius, near: away / 8, far: away * 2 });
    setShadow(light, 8192, (0.02 * away) / 160);
    out.push(light, light.target);
  }
  for (const s of spots) {
    const light = new THREE.SpotLight(new THREE.Color(...s.colour), s.candela, 0, s.angle, 0.6, 2);
    light.position.set(...s.at).add(area.group.position);
    light.target.position.set(...s.to).add(area.group.position);
    Object.assign(light.shadow.camera, { near: 1, far: 140 });
    setShadow(light, 2048, 0.03);
    out.push(light, light.target);
  }
  return out;
}

/**
 * Loose things and people are not in the light map, so nothing would tie them to the floor. A lamp too weak to light anything looks
 * straight down from under the ceiling, and its blurred shadow darkens a clear sheet lying on the floor.
 */
function floorShade(area: Area): THREE.Object3D[] {
  if (area.live) return [];
  for (const mesh of area.fixed) mesh.castShadow = false;
  area.loose.traverse((o) => {
    if (o instanceof THREE.Mesh) o.castShadow = !o.userData.noShadow && ![o.material].flat().some((m: THREE.Material) => m.transparent);
  });
  for (const thing of area.still) for (const o of thing.children) o.castShadow = false;
  const { min, max } = area.room;
  const [w, d] = [max[0] - min[0], max[2] - min[2]];
  const middle = new THREE.Vector3((min[0] + max[0]) / 2, 0, (min[2] + max[2]) / 2).add(area.group.position);
  const reach = Math.min(2.2, max[1] - 0.1);
  const light = new THREE.DirectionalLight(0xffffff, 1e-4);
  light.position.copy(middle).y += reach;
  light.target.position.copy(middle);
  Object.assign(light.shadow.camera, { left: -w / 2, right: w / 2, top: d / 2, bottom: -d / 2, near: 0.01, far: reach + 0.1 });
  light.castShadow = true;
  light.shadow.mapSize.set(2048, 2048);
  light.shadow.radius = Math.min(14, (0.14 * 2048) / Math.max(w, d));
  light.shadow.bias = -0.002;
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ color: "#0a0908", opacity: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  sheet.name = "floor shade";
  sheet.position.copy(middle).y += 0.004;
  sheet.receiveShadow = true;
  sheet.renderOrder = 1;
  return [light, light.target, sheet];
}

/** Takes the light of a baked room for everything that is not in its light map: reflections and a grid of light probes. */
export function lightArea(renderer: THREE.WebGLRenderer, scene: THREE.Scene, area: Area, outside: THREE.Texture | null, hide: readonly THREE.Object3D[] = []): AreaLight {
  const { min, max } = area.room;
  const at = (p: readonly number[]) => new THREE.Vector3(...(p as [number, number, number])).add(area.group.position);
  const boxMin = at(min);
  const boxMax = at(max);
  const eye = at(area.eye);
  const far = Math.max(400, area.far ?? 0);
  area.group.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    for (const m of [o.material].flat()) if (m instanceof THREE.MeshStandardMaterial) applyBoxProjectedIBL(m, { boxMin, boxMax, probePos: eye });
  });
  lightByProbes(area.group);
  const restore = lampsAtFullPower(area.group);
  const hidden = hide.filter((o) => o.visible);
  for (const o of hidden) o.visible = false;
  const { sky, haze } = area.outside[area.daylight] ?? {};
  const lights = liveLights(area);
  const showSky = (target: THREE.Scene) => {
    target.background = outside;
    target.backgroundIntensity = sky?.strength ?? 1;
    target.fog = haze ? new THREE.FogExp2(haze.colour, haze.density) : null;
  };
  showSky(scene);
  if (lights.length) scene.add(...lights);
  scene.environment = null;
  scene.updateMatrixWorld(true);
  try {
    // Two rounds: metal is black in the first picture because it has nothing to reflect yet.
    const first = bakeSceneProbe(renderer, scene, { position: eye, near: 0.05, far, size: 256, sigma: 0 });
    scene.environment = first.texture;
    scene.environmentIntensity = 1;
    const env = bakeSceneProbe(renderer, scene, { position: eye, near: 0.05, far, size: 512, sigma: 0 });
    scene.environment = env.texture;
    first.dispose();
    const gridMin = at((area.probes ?? area.room).min);
    const gridMax = at((area.probes ?? area.room).max);
    const grid = bakeBounceLight(renderer, scene, {
      center: gridMin.clone().add(gridMax).multiplyScalar(0.5).toArray(),
      size: gridMax.sub(gridMin).toArray(),
      spacing: area.spacing ?? 1.6,
      bounces: 0,
      cubemapSize: 16,
      far: Math.max(200, far / 2),
    });
    scene.remove(grid.grid);
    const shade = floorShade(area);
    const dress = (target: THREE.Scene) => {
      showSky(target);
      target.environment = env.texture;
      target.environmentIntensity = 1;
      target.environmentRotation.set(0, 0, 0);
    };
    return {
      dress,
      activate(target) {
        dress(target);
        target.add(grid.grid, ...lights, ...shade);
      },
      deactivate(target) {
        target.remove(grid.grid, ...lights, ...shade);
        target.fog = null;
      },
      dispose() {
        for (const l of [...lights, ...shade]) if (l instanceof THREE.Light) l.dispose();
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
