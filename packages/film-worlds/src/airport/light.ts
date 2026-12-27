import { bakeBounceLight } from "film-stage/bounce";
import { bakeSceneProbe } from "film-stage/lights";
import { applyBoxProjectedIBL } from "film-stage/shaders";
import * as THREE from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { Reflector } from "three/addons/objects/Reflector.js";

import { breathe, fillAir } from "./air";
import { type Area, lampsAtFullPower, lightByProbes } from "./area";
import { type ContactShade, makeContactShade } from "./contact";
import { PCSS_LIGHT } from "./lookdev";
import { SHINE } from "./shine";
import { worldUrl } from "./url";

export interface AreaLight {
  activate: (scene: THREE.Scene) => void;
  dress: (scene: THREE.Scene) => void;
  follow: (camera: THREE.PerspectiveCamera) => void;
  deactivate: (scene: THREE.Scene) => void;
  dispose: () => void;
}

export async function loadOutside(area: Area): Promise<THREE.DataTexture | null> {
  const { sky, haze } = area.outside[area.daylight] ?? {};
  if (!sky) return null;
  const texture = await new HDRLoader().loadAsync(worldUrl(sky.file));
  texture.mapping = THREE.EquirectangularReflectionMapping;
  if (haze) mistTheHorizon(texture, haze.up, new THREE.Color(haze.colour).multiplyScalar(1 / (sky.strength * (sky.strength < 0.2 ? Math.max(1, area.exposure) : 1))));
  return texture;
}

function mistTheHorizon(texture: THREE.DataTexture, top = 9, haze: THREE.Color) {
  const { data, width, height } = texture.image as unknown as { data: Uint16Array; width: number; height: number };
  const { fromHalfFloat, toHalfFloat } = THREE.DataUtils;
  for (let j = 0; j < height; j++) {
    const up = 90 - ((j + 0.5) / height) * 180;
    if (up > top) continue;
    const [veil, under] = [1 - THREE.MathUtils.smoothstep(up, 0, top), 1 - THREE.MathUtils.smoothstep(up, -1, 0)];
    for (let i = j * width; i < (j + 1) * width; i++)
      for (const [c, far] of haze.toArray().entries()) {
        const seen = fromHalfFloat(data[i * 4 + c]!);
        const lifted = seen + ((top > 9 ? far : Math.max(seen, far)) - seen) * veil;
        data[i * 4 + c] = toHalfFloat(lifted + (far - lifted) * under);
      }
  }
  texture.needsUpdate = true;
}

function sunbox({ live, room }: Area) {
  if (live) return { middle: new THREE.Vector3(...live.centre), radius: live.radius };
  const box = new THREE.Box3(new THREE.Vector3(...room.min), new THREE.Vector3(...room.max));
  return { middle: box.getCenter(new THREE.Vector3()), radius: box.getSize(new THREE.Vector3()).length() / 2 + 1 };
}

function liveLights(area: Area): (THREE.DirectionalLight | THREE.SpotLight)[] {
  const { sun, spots = [] } = area.outside[area.daylight] ?? {};
  const out: (THREE.DirectionalLight | THREE.SpotLight)[] = [];
  const setShadow = (light: THREE.DirectionalLight | THREE.SpotLight, size: number, bias: number) => {
    light.castShadow = true;
    light.shadow.mapSize.set(size, size);
    light.shadow.normalBias = bias;
  };
  if (sun) {
    const { middle, radius } = sunbox(area);
    middle.add(area.group.position);
    const light = new THREE.DirectionalLight(new THREE.Color(...sun.colour), sun.irradiance);
    light.target.position.copy(middle);
    const away = Math.max(160, radius * 2);
    light.position.copy(new THREE.Vector3(...sun.to).normalize().multiplyScalar(away).add(middle));
    Object.assign(light.shadow.camera, { left: -radius, right: radius, top: radius, bottom: -radius, near: away / 8, far: away * 2 });
    const size = radius > 35 ? 8192 : 4096;
    setShadow(light, size, Math.max(0.004, (3.6 * radius) / size));
    /** The sun is 0.53 degrees wide: its shadows blur by 9 mm for every metre to what throws them. */
    light.shadow.radius = (0.467 * away * 1.875 * 0.0093) / (2 * radius) / PCSS_LIGHT;
    out.push(light);
  }
  for (const s of spots) {
    const light = new THREE.SpotLight(new THREE.Color(...s.colour), s.candela, 0, s.angle, 0.6, 2);
    light.position.set(...s.at).add(area.group.position);
    light.target.position.set(...s.to).add(area.group.position);
    if (s.shadow !== false) {
      Object.assign(light.shadow.camera, { near: 1, far: 140 });
      const size = s.angle < 0.4 ? 4096 : 2048;
      const reach = light.position.distanceTo(light.target.position);
      setShadow(light, size, Math.min(0.03, (3.6 * Math.tan(s.angle) * reach) / size));
      light.shadow.radius = (s.soft ?? 0.25) / Math.tan(s.angle) / PCSS_LIGHT;
    }
    out.push(light);
  }
  return out;
}

export function gel(w: number, h: number, hold: number) {
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: "#000000", opacity: hold, transparent: true, depthWrite: false }));
  sheet.visible = hold > 0;
  sheet.renderOrder = 4;
  sheet.name = "Window gel";
  Object.assign(sheet.userData, { offProbes: true, noBake: true, noShadow: true });
  return sheet;
}

export function lightArea(renderer: THREE.WebGLRenderer, scene: THREE.Scene, area: Area, outside: THREE.Texture | null, hide: readonly THREE.Object3D[] = []): AreaLight {
  const { min, max } = area.room;
  const at = (p: readonly number[]) => new THREE.Vector3(...(p as [number, number, number])).add(area.group.position);
  const boxMin = at(min);
  const boxMax = at(max);
  const eye = at(area.eye);
  const far = Math.max(400, area.far ?? 0);
  const skyLit = (o: THREE.Object3D | null) => {
    for (let p = o; p; p = p.parent) if (p.userData.skyLit) return true;
    return false;
  };
  area.group.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    for (const m of [o.material].flat()) {
      if (!(m instanceof THREE.MeshStandardMaterial)) continue;
      if (skyLit(o)) {
        if (outside) {
          m.envMap = outside;
          m.envMapIntensity = area.outside[area.daylight]?.sky?.strength ?? 1;
          m.needsUpdate = true;
        }
        continue;
      }
      applyBoxProjectedIBL(m, { boxMin, boxMax, probePos: eye });
      if (area.air) breathe(m);
      m.shadowSide = THREE.DoubleSide;
    }
  });
  area.loose.traverse((o) => {
    if (o instanceof THREE.Mesh) o.castShadow = !o.userData.noShadow && ![o.material].flat().some((m: THREE.Material) => m.transparent);
  });
  lightByProbes(area.group, area.mean);
  const restore = lampsAtFullPower(area.group);
  const mirrors: THREE.Object3D[] = [];
  area.group.traverse((o) => void ((o instanceof Reflector || o.userData.offProbes) && mirrors.push(o)));
  const glows: THREE.Points[] = [];
  area.group.traverse((o) => void (o instanceof THREE.Points && glows.push(o)));
  const hidden = [...hide, ...mirrors, ...glows].filter((o) => o.visible);
  for (const o of hidden) o.visible = false;
  SHINE.value = 0;
  const { sky, haze } = area.outside[area.daylight] ?? {};
  const suns = liveLights(area);
  const lights = suns.flatMap((l) => [l, l.target]);
  const moving = () => area.loose.children.filter((thing) => !(area.still as THREE.Object3D[]).includes(thing));
  let contact: ContactShade | undefined;
  let clearAir = () => {};
  const dropShadows = () => {
    clearAir();
    contact?.dispose();
    contact = undefined;
    for (const { shadow } of suns) {
      shadow.dispose();
      shadow.map = null;
    }
  };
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
    const dress = (target: THREE.Scene) => {
      showSky(target, sky?.seen);
      target.environment = env.texture;
      target.environmentIntensity = 1;
      target.environmentRotation.set(0, 0, 0);
    };
    return {
      dress,
      follow: (camera) => contact?.follow(camera),
      activate(target) {
        dress(target);
        target.add(grid.grid, ...lights);
        contact = makeContactShade(renderer, moving);
        if (area.air) clearAir = fillAir(area.air, new THREE.Box3(boxMin, boxMax), area.mean ?? 0, suns.find((l) => l instanceof THREE.DirectionalLight));
      },
      deactivate(target) {
        target.remove(grid.grid, ...lights);
        dropShadows();
        target.fog = null;
      },
      dispose() {
        dropShadows();
        grid.dispose();
        env.dispose();
      },
    };
  } finally {
    restore();
    for (const o of hidden) o.visible = true;
    SHINE.value = 1;
    scene.environment = null;
  }
}
