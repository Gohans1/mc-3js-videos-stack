import { bakeSceneProbe } from "film-stage/lights";
import { applyBoxProjectedIBL } from "film-stage/shaders";
import * as THREE from "three";
import type { LightProbeGridWebGL } from "three/addons/lighting/LightProbeGridWebGL.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";

import { type Area, lampsAtFullPower } from "./area";
import { AIR, breatheAir } from "./atmosphere";
import { DISC, SKY_YAW } from "./lighting";
import { worldUrl } from "./url";

export interface AreaLight {
  activate: (scene: THREE.Scene) => void;
  dress: (scene: THREE.Scene) => void;
  deactivate: (scene: THREE.Scene) => void;
  dispose: () => void;
}

const decodedSkies = new Map<string, Promise<THREE.DataTexture>>();

function decodeSky(file: string) {
  let sky = decodedSkies.get(file);
  if (!sky) {
    sky = new HDRLoader().loadAsync(worldUrl(file));
    decodedSkies.set(file, sky);
  }
  return sky;
}

export async function loadOutside(area: Area): Promise<THREE.DataTexture | null> {
  const { sky, haze, sun } = area.outside[area.daylight] ?? {};
  if (!sky) return null;
  const raw = await decodeSky(sky.file);
  const { data, width, height } = raw.image as unknown as { data: Uint16Array; width: number; height: number };
  const texture = new THREE.DataTexture(new Uint16Array(data), width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  Object.assign(texture, {
    colorSpace: THREE.LinearSRGBColorSpace,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
    flipY: true,
    mapping: THREE.EquirectangularReflectionMapping,
  });
  if (haze) mistTheHorizon(texture, new THREE.Color(haze.colour).multiplyScalar(1 / sky.strength));
  if (area.baked && sun && area.daylight !== "night") moveSkySun(texture, DISC[area.daylight].el, THREE.MathUtils.radToDeg(Math.asin(sun.to[1])));
  texture.needsUpdate = true;
  return texture;
}

function moveSkySun(texture: THREE.DataTexture, from: number, to: number) {
  if (Math.abs(from - to) < 0.5) return;
  const { data, width, height } = texture.image as unknown as { data: Uint16Array; width: number; height: number };
  const seen = data.slice();
  const { fromHalfFloat, toHalfFloat } = THREE.DataUtils;
  const bend = Math.log(from / 90) / Math.log(to / 90);
  for (let j = 0; j < height / 2; j++) {
    const up = 90 - ((j + 0.5) / height) * 180;
    const row = Math.max(0, ((90 - 90 * (up / 90) ** bend) / 180) * height - 0.5);
    const [low, part] = [Math.floor(row), row % 1];
    for (let i = 0; i < width * 4; i++) data[j * width * 4 + i] = toHalfFloat(fromHalfFloat(seen[low * width * 4 + i]!) * (1 - part) + fromHalfFloat(seen[(low + 1) * width * 4 + i]!) * part);
  }
}

function mistTheHorizon(texture: THREE.DataTexture, haze: THREE.Color) {
  const { data, width, height } = texture.image as unknown as { data: Uint16Array; width: number; height: number };
  const { fromHalfFloat, toHalfFloat } = THREE.DataUtils;
  for (let j = 0; j < height; j++) {
    const up = 90 - ((j + 0.5) / height) * 180;
    if (up > 9) continue;
    const [veil, under] = [1 - THREE.MathUtils.smoothstep(up, 0, 9), 1 - THREE.MathUtils.smoothstep(up, -1, 0)];
    for (let i = j * width; i < (j + 1) * width; i++)
      for (const [c, far] of haze.toArray().entries()) {
        const seen = fromHalfFloat(data[i * 4 + c]!);
        const lifted = seen + (Math.max(seen, far) - seen) * veil;
        data[i * 4 + c] = toHalfFloat(lifted + (far - lifted) * under);
      }
  }
  texture.needsUpdate = true;
}

const SHADOW_MARGIN = 1.15;

function sunbox({ live, room }: Area) {
  if (live) return { middle: new THREE.Vector3(...live.centre), radius: live.radius * SHADOW_MARGIN };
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
    light.shadow.camera.updateProjectionMatrix();
    const size = radius > 35 ? 8192 : 4096;
    setShadow(light, size, Math.min(0.08, Math.max(0.004, (3.6 * radius) / size)));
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
      setShadow(light, size, Math.min(area.baked ? 0.06 : 0.03, (3.6 * Math.tan(s.angle) * reach) / size));
    }
    out.push(light);
  }
  return out;
}

const SUN_IN_HAZE = 0.012;

function mirrorRooms(renderer: THREE.WebGLRenderer, scene: THREE.Scene, area: Area) {
  return area.rooms.filter((r) => r.hero).map(({ tag, box }) => {
    const eye = box.getCenter(new THREE.Vector3());
    eye.y = Math.min(box.min.y + 1.5, box.max.y - 0.3);
    const seen = bakeSceneProbe(renderer, scene, { position: eye, near: 0.05, far: 400, size: 256, sigma: 0 });
    for (const { name, material } of area.fixed)
      if (name.endsWith(`@${tag}`) && material instanceof THREE.MeshStandardMaterial) {
        material.envMap = seen.texture;
        applyBoxProjectedIBL(material, { boxMin: box.min, boxMax: box.max, probePos: eye });
        material.needsUpdate = true;
      }
    return seen;
  });
}

export function lightArea(renderer: THREE.WebGLRenderer, scene: THREE.Scene, area: Area, outside: THREE.Texture | null, grids: readonly LightProbeGridWebGL[], hide: readonly THREE.Object3D[] = []): AreaLight {
  const eye = new THREE.Vector3(...area.eye).add(area.group.position);
  area.group.traverse((o) => {
    if (o instanceof THREE.Mesh) for (const m of [o.material].flat()) if (m instanceof THREE.MeshStandardMaterial) m.shadowSide = THREE.DoubleSide;
  });
  area.loose.traverse((o) => {
    if (o instanceof THREE.Mesh) o.castShadow = !o.userData.noShadow && ![o.material].flat().some((m: THREE.Material) => m.transparent);
  });
  if (area.baked) breatheAir(area.group);
  const restore = lampsAtFullPower(area.group);
  const filmLamps = scene.children.filter((o) => o instanceof THREE.Light);
  const hidden = [...hide, ...filmLamps].filter((o) => o.visible);
  for (const o of hidden) o.visible = false;
  const { sky, haze, sun } = area.outside[area.daylight] ?? {};
  const yaw = SKY_YAW[area.name]?.[area.daylight] ?? 0;
  const suns = liveLights(area);
  const lights = suns.flatMap((l) => [l, l.target]);
  const fog = haze ? new THREE.FogExp2(haze.colour, haze.density) : null;
  const dropShadows = () => {
    for (const { shadow } of suns) {
      shadow.dispose();
      shadow.map = null;
    }
  };
  const shadowBox = suns.find((l) => l instanceof THREE.DirectionalLight)?.shadow.camera as THREE.OrthographicCamera | undefined;
  const showSky = (target: THREE.Scene, seen = 1) => {
    AIR.uAirMist.value = area.baked ? (haze?.mist ?? 0) : 0;
    AIR.uAirGridMin.value.set(...area.probes.min);
    AIR.uAirGridMax.value.set(...area.probes.max);
    if (sun) {
      AIR.uAirSun.value.set(...sun.to).normalize();
      AIR.uAirSunGlow.value.setRGB(...sun.colour).multiplyScalar(area.baked ? sun.irradiance * SUN_IN_HAZE : 0);
    }
    if (shadowBox) AIR.uAirShadow.value.y = 1 / (shadowBox.far - shadowBox.near);
    target.background = outside;
    target.backgroundIntensity = (sky?.strength ?? 1) * seen;
    target.backgroundRotation.set(0, yaw, 0);
    target.fog = fog;
  };
  showSky(scene);
  if (lights.length) scene.add(...lights);
  scene.environment = null;
  scene.updateMatrixWorld(true);
  try {
    const night = area.daylight === "night";
    area.group.visible = !night;
    const env = bakeSceneProbe(renderer, scene, { position: eye, near: 0.05, far: Math.max(400, area.far ?? 0), size: 512, sigma: 0 });
    area.group.visible = true;
    scene.environment = env.texture;
    scene.environmentIntensity = 1;
    if (grids.length) scene.add(...grids);
    const mirrors = area.baked ? mirrorRooms(renderer, scene, area) : [];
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
        target.add(...grids, ...lights);
      },
      deactivate(target) {
        target.remove(...grids, ...lights);
        dropShadows();
        target.fog = null;
      },
      dispose() {
        dropShadows();
        env.dispose();
        for (const g of grids) g.texture?.dispose();
        for (const m of mirrors) m.dispose();
      },
    };
  } finally {
    area.group.visible = true;
    restore();
    for (const o of hidden) o.visible = true;
    scene.environment = null;
  }
}
