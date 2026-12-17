import { type AssetsInput, createAnimator, createScene, getBiomeTint } from "block-model-renderer";
import { biomeEnvironment, createMinecraftClouds } from "mc-assets/environment";
import { texture } from "mc-assets/model";
import { createMinecraftSky, useVanillaFog } from "mc-assets/sky";
import * as THREE from "three";

export const SET_TARGET = [3.65, 0.95, 3.7] as const;

export async function buildWorld(sources: AssetsInput, { vanillaFog = false } = {}) {
  const biome = await biomeEnvironment(sources, "plains");
  const [skyRes, cloudsRes, grassMapRes, colorRes] = await Promise.allSettled([
    createMinecraftSky(sources, { biome, time: 3500, horizon: 0, renderDistance: 12 }),
    createMinecraftClouds(sources, { altitude: 29, daytime: 3500 }),
    texture(sources, "block/grass_block_top"),
    getBiomeTint(sources, "grass", biome.tint.grass),
  ]);
  if (
    skyRes.status !== "fulfilled" ||
    cloudsRes.status !== "fulfilled" ||
    grassMapRes.status !== "fulfilled" ||
    colorRes.status !== "fulfilled"
  ) {
    if (skyRes.status === "fulfilled") skyRes.value.dispose();
    if (cloudsRes.status === "fulfilled") cloudsRes.value.dispose();
    if (grassMapRes.status === "fulfilled") grassMapRes.value.dispose();
    const failed = [skyRes, cloudsRes, grassMapRes, colorRes].find(
      (r): r is PromiseRejectedResult => r.status === "rejected",
    );
    throw failed?.reason ?? new Error("buildWorld failed");
  }
  const sky = skyRes.value;
  const clouds = cloudsRes.value;
  const grassMap = grassMapRes.value;
  const color = colorRes.value;

  let grass: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial> | null = null;
  let set: Awaited<ReturnType<typeof createScene>> = null;
  try {
    grassMap.wrapS = grassMap.wrapT = THREE.RepeatWrapping;
    grassMap.repeat.set(96, 96);
    grass = new THREE.Mesh(
      new THREE.PlaneGeometry(96, 96).rotateX(-Math.PI / 2),
      new THREE.MeshLambertMaterial({ color, map: grassMap }),
    );
    grass.position.y = -0.025;
    grass.receiveShadow = true;

    const blocks: { id: string; pos: [number, number, number] }[] = [];
    for (let x = 1; x < 7; x++)
      for (let z = 1; z < 7; z++)
        blocks.push({
          id: x === 1 || x === 6 || z === 1 || z === 6 ? "polished_andesite" : "smooth_stone",
          pos: [x, -1, z],
        });
    for (const [x, z, height] of [
      [-2, -1, 4],
      [8, -1, 5],
      [4, -8, 5],
      [-8, -6, 4],
      [10, -10, 4],
    ] as const) {
      for (let y = 0; y < height; y++) blocks.push({ id: "oak_log", pos: [x, y, z] });
      for (let y = height - 2; y <= height; y++) {
        const radius = y < height ? 2 : 1;
        for (let dx = -radius; dx <= radius; dx++)
          for (let dz = -radius; dz <= radius; dz++) {
            if (Math.abs(dx) + Math.abs(dz) > radius + 1 || (!dx && !dz && y < height)) continue;
            blocks.push({ id: "oak_leaves", pos: [x + dx, y, z + dz] });
          }
      }
    }
    set = await createScene(sources, blocks, {
      biome: biome.tint.foliage,
      lighting: "scene",
      animate: false,
    });
    if (!set) throw new Error("The meadow block set could not be built");
    const terrain = set.group;
    terrain.scale.setScalar(1 / 16);
    terrain.position.set(0.5, 0.5, 0.5);
    terrain.traverse((object) => {
      if ((object as THREE.Mesh).isMesh) object.castShadow = object.receiveShadow = true;
    });
    const group = new THREE.Group().add(terrain, grass);
    group.name = "Meadow";
    if (vanillaFog) useVanillaFog(group, sky);
    const textures = createAnimator(terrain);
    let disposed = false;
    const liveSet = set;
    const liveGrass = grass;
    return {
      group,
      sky,
      clouds,
      draw(t: number, camera: THREE.Camera) {
        textures.update(t * 1000);
        sky.follow(camera);
        clouds.follow(camera);
        clouds.update(t);
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        liveSet.dispose();
        grassMap.dispose();
        liveGrass.geometry.dispose();
        liveGrass.material.dispose();
        sky.dispose();
        clouds.dispose();
        group.removeFromParent();
      },
    };
  } catch (err) {
    set?.dispose();
    grassMap.dispose();
    grass?.geometry.dispose();
    grass?.material.dispose();
    sky.dispose();
    clouds.dispose();
    throw err;
  }
}
