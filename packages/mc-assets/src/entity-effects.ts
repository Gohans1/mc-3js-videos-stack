import type { AssetsInput } from "block-model-renderer";
import * as THREE from "three";

import { type ModelRendererApi, texture } from "./model";
import type { Vec3 } from "./particles";
import { javaRandom, lightmap, type MinecraftSky, type SkyState, useVanillaFog } from "./sky";

const ORB_VALUES = [3, 7, 17, 37, 73, 149, 307, 617, 1237, 2477];

export async function createExperienceOrb(
  sources: AssetsInput,
  value: number,
  opts: { renderer?: ModelRendererApi } = {},
) {
  const icon = ORB_VALUES.filter((threshold) => value >= threshold).length;
  const map = await texture(sources, "entity/experience/experience_orb", opts);
  map.repeat.set(0.25, 0.25);
  map.offset.set((icon % 4) / 4, 0.75 - Math.floor(icon / 4) / 4);
  const material = new THREE.SpriteMaterial({
    map,
    transparent: true,
    opacity: 128 / 255,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(material);
  sprite.name = "experience-orb";
  sprite.position.y = 0.1;
  sprite.center.set(0.5, 0.25);
  sprite.scale.setScalar(0.3);
  const group = new THREE.Group();
  group.add(sprite);
  const localLight = new THREE.Color();
  const update = (
    ageSeconds: number,
    light?: { sky: SkyState; skyLevel: number; blockLevel: number },
  ) => {
    const phase = ageSeconds * 10;
    material.color.setRGB(
      Math.trunc(255 * 0.5 * (1 + Math.sin(phase))) / 255,
      1,
      Math.trunc(255 * 0.1 * (1 + Math.sin(phase + (4 * Math.PI) / 3))) / 255,
      THREE.SRGBColorSpace,
    );
    if (light) {
      localLight.setRGB(
        ...lightmap(light.sky, light.skyLevel, light.blockLevel + 7),
        THREE.SRGBColorSpace,
      );
      material.color.multiply(localLight);
    }
  };
  update(0);
  return {
    group,
    sprite,
    update,
    dispose() {
      group.removeFromParent();
      material.dispose();
      map.dispose();
    },
  };
}

const LIGHTNING_STEP = 16;
const LIGHTNING_BANDS = 8;
const LIGHTNING_HEIGHT = LIGHTNING_STEP * LIGHTNING_BANDS;
const SHELL_CORNER = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
] as const;

function lightningPath(seed: number | bigint) {
  const trunk: Vec3[] = [[0, LIGHTNING_HEIGHT, 0]];
  const rng = javaRandom(seed);
  for (let i = LIGHTNING_BANDS; i > 0; i--) {
    const [x, y, z] = trunk.at(-1)!;
    trunk.push([x + rng.nextInt(11) - 5, y - LIGHTNING_STEP, z + rng.nextInt(11) - 5]);
  }
  const [groundX, , groundZ] = trunk.at(-1)!;
  const centered = trunk.map(([x, y, z]): Vec3 => [x - groundX, y, z - groundZ]);
  const paths = [centered];
  for (const joint of [1, 2]) {
    const branch = [centered[joint]!];
    for (let i = 0; i < 3; i++) {
      const [x, y, z] = branch.at(-1)!;
      branch.push([x + rng.nextInt(31) - 15, y - LIGHTNING_STEP, z + rng.nextInt(31) - 15]);
    }
    paths.push(branch);
  }
  return paths;
}

function lightningGeometry(seed: number | bigint, width: number) {
  const paths = lightningPath(seed);
  const positions: number[] = [];
  const appendRing = ([x, y, z]: Vec3, radius: number) =>
    SHELL_CORNER.map(([dx, dz]): Vec3 => [x + dx * radius, y, z + dz * radius]);

  for (let shell = 0; shell < 4; shell++) {
    for (const [index, path] of paths.entries()) {
      const radius = width + shell * 0.2;
      const rings = path.map((point, i) =>
        appendRing(point, radius * (index === 0 ? 1 + (LIGHTNING_BANDS - 1 - i) * 0.1 : 1)),
      );
      for (let i = 1; i < rings.length; i++) {
        const upper = rings[i - 1]!;
        const lower = rings[i]!;
        for (let corner = 0; corner < SHELL_CORNER.length; corner++) {
          const next = (corner + 1) % SHELL_CORNER.length;
          const a = lower[corner]!,
            b = upper[corner]!,
            c = upper[next]!,
            d = lower[next]!;
          positions.push(...a, ...b, ...c, ...a, ...c, ...d);
        }
      }
    }
  }
  return new THREE.BufferGeometry().setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
}

function lightningFlashOffsets(rng: ReturnType<typeof javaRandom>): number[] {
  const offsets = [0];
  const additional = 1 + rng.nextInt(3);
  let tick = 0;
  for (let i = 0; i < additional; i++) {
    let idle = 1;
    while (idle <= rng.nextInt(10)) idle++;
    tick += 1 + idle;
    offsets.push(tick / 20);
  }
  return offsets;
}

export function createLightning(
  from: Vec3,
  to: Vec3,
  {
    at = 0,
    flashes,
    width = 0.1,
    seed = 1,
    sky,
  }: {
    at?: number;
    flashes?: readonly number[];
    width?: number;
    seed?: number | bigint;
    sky?: Pick<MinecraftSky, "fogUniforms">;
  } = {},
) {
  const ground = new THREE.Vector3(...to);
  const axis = new THREE.Vector3(...from).sub(ground);
  const length = axis.length();
  if (!Number.isFinite(length) || length <= 0 || !Number.isFinite(width) || width <= 0)
    throw new Error("createLightning(): give distinct endpoints and a positive width");
  const rng = javaRandom(seed);
  const starts = [...(flashes ?? lightningFlashOffsets(rng))].sort((a, b) => a - b);
  const flashesAt = starts.map((offset, index) => ({
    t: at + offset,
    geometry: lightningGeometry(index === 0 ? seed : rng.nextInt(2 ** 30), width),
  }));
  const initial = flashesAt[0]?.geometry ?? new THREE.BufferGeometry();
  const material = new THREE.MeshBasicMaterial({
    color: new THREE.Color().setRGB(0.45, 0.45, 0.5, THREE.SRGBColorSpace),
    transparent: true,
    blending: THREE.AdditiveBlending,
    opacity: 0.3,
    toneMapped: false,
    fog: sky !== undefined,
  });
  const mesh = new THREE.Mesh(initial, material);
  if (sky) useVanillaFog(mesh, sky);
  mesh.name = "lightning";
  mesh.position.copy(ground);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.normalize());
  mesh.scale.setScalar(length / LIGHTNING_HEIGHT);
  mesh.visible = false;
  return {
    mesh,
    update(t: number) {
      const flash = flashesAt.findLast((frame) => t >= frame.t - 1e-9 && t < frame.t + 0.1 - 1e-9);
      mesh.visible = !!flash;
      if (flash) mesh.geometry = flash.geometry;
      return mesh.visible;
    },
    dispose() {
      mesh.removeFromParent();
      for (const flash of flashesAt) flash.geometry.dispose();
      if (!flashesAt.length) initial.dispose();
      material.dispose();
    },
  };
}
