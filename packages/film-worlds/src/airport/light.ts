import { bakeBounceLight } from "film-stage/bounce";
import { bakeSceneProbe } from "film-stage/lights";
import { applyBoxProjectedIBL } from "film-stage/shaders";
import * as THREE from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { Reflector } from "three/addons/objects/Reflector.js";

import { type Area, lampsAtFullPower, lightByProbes } from "./area";
import { worldUrl } from "./url";

export interface AreaLight {
  activate: (scene: THREE.Scene) => void;
  dress: (scene: THREE.Scene) => void;
  deactivate: (scene: THREE.Scene) => void;
  dispose: () => void;
}

export async function loadOutside(area: Area): Promise<THREE.DataTexture | null> {
  const sky = area.outside[area.daylight]?.sky;
  if (!sky) return null;
  const texture = await new HDRLoader().loadAsync(worldUrl(sky.file));
  texture.mapping = THREE.EquirectangularReflectionMapping;
  return texture;
}

function liveLights(area: Area): THREE.Object3D[] {
  if (!area.live) return [];
  const { sun, spots = [] } = area.outside[area.daylight] ?? {};
  const { centre, radius } = area.live;
  const middle = new THREE.Vector3(...centre).add(area.group.position);
  const out: THREE.Object3D[] = [];
  const setShadow = (light: THREE.DirectionalLight | THREE.SpotLight, size: number, bias: number) => {
    light.castShadow = true;
    light.shadow.mapSize.set(size, size);
    light.shadow.bias = -0.00003;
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

function floorShade(area: Area): THREE.Object3D[] {
  if (area.live) return [];
  for (const mesh of area.fixed) mesh.castShadow = false;
  area.loose.traverse((o) => {
    if (o instanceof THREE.Mesh) o.castShadow = !o.userData.noShadow && ![o.material].flat().some((m: THREE.Material) => m.transparent);
  });
  for (const thing of area.still) for (const o of thing.children) o.castShadow = false;
  const { min, max } = area.room;
  const [w, d] = [max[0] - min[0], max[2] - min[2]];
  const line = area.ramp ?? [[min[2], 0], [max[2], 0]];
  const [from, to] = line.slice(1).map((p, i) => [line[i]!, p] as const).reduce((a, b) => (b[1][0] - b[0][0] > a[1][0] - a[0][0] ? b : a));
  const rise = (to[1] - from[1]) / (to[0] - from[0]);
  const z = (min[2] + max[2]) / 2;
  const middle = new THREE.Vector3((min[0] + max[0]) / 2, from[1] + (z - from[0]) * rise, z).add(area.group.position);
  const reach = 0.7;
  const light = new THREE.DirectionalLight(0xffffff, 1e-4);
  light.position.set(0, 1, -rise).normalize().multiplyScalar(reach).add(middle);
  light.target.position.copy(middle);
  Object.assign(light.shadow.camera, { left: -w / 2, right: w / 2, top: d / 2, bottom: -d / 2, near: 0.01, far: reach + (area.ramp ? 0.6 : 0.1) });
  light.castShadow = true;
  light.shadow.mapSize.set(2048, 2048);
  light.shadow.radius = Math.min(20, (0.1 * 2048) / Math.max(w, d));
  light.shadow.bias = -0.002;
  const floor = new THREE.PlaneGeometry(w, 1, 1, line.length - 1).rotateX(-Math.PI / 2);
  for (const [i, [at, y]] of line.entries()) for (const side of [0, 1]) floor.getAttribute("position").setXYZ(i * 2 + side, side ? max[0] : min[0], y, at);
  floor.computeVertexNormals();
  const sheet = new THREE.Mesh(floor, new THREE.ShadowMaterial({ color: "#0a0908", opacity: 0.75, depthWrite: false }));
  sheet.name = "floor shade";
  sheet.position.copy(area.group.position).y += area.ramp ? 0.007 : 0.004;
  sheet.receiveShadow = true;
  sheet.renderOrder = 1;
  return [light, light.target, sheet];
}

export function gel(w: number, h: number, hold: number) {
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: "#000000", opacity: hold, transparent: true, depthWrite: false }));
  sheet.visible = hold > 0;
  sheet.renderOrder = 4;
  sheet.name = "Window gel";
  Object.assign(sheet.userData, { gel: true, noBake: true, noShadow: true });
  return sheet;
}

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
  lightByProbes(area.group, area.mean);
  const restore = lampsAtFullPower(area.group);
  const mirrors: THREE.Object3D[] = [];
  area.group.traverse((o) => void ((o instanceof Reflector || o.userData.gel) && mirrors.push(o)));
  const hidden = [...hide, ...mirrors].filter((o) => o.visible);
  for (const o of hidden) o.visible = false;
  const { sky, haze } = area.outside[area.daylight] ?? {};
  const lights = liveLights(area);
  const showSky = (target: THREE.Scene, gel = 1) => {
    target.background = outside;
    target.backgroundIntensity = (sky?.strength ?? 1) * gel;
    target.fog = haze ? new THREE.FogExp2(haze.colour, haze.density) : null;
  };
  showSky(scene);
  if (lights.length) scene.add(...lights);
  scene.environment = null;
  scene.updateMatrixWorld(true);
  try {
    const first = bakeSceneProbe(renderer, scene, { position: eye, near: 0.05, far, size: 256, sigma: 0 });
    scene.environment = first.texture;
    scene.environmentIntensity = 1;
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
    scene.add(grid.grid);
    const env = bakeSceneProbe(renderer, scene, { position: eye, near: 0.05, far, size: 512, sigma: 0 });
    first.dispose();
    scene.remove(grid.grid);
    const shade = floorShade(area);
    const dress = (target: THREE.Scene) => {
      showSky(target, sky?.seen);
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
