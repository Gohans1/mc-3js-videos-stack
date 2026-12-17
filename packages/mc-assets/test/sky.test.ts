import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { biomeEnvironment, createMinecraftClouds, timeline } from "../src/environment";
import {
  createMinecraftSky,
  fogColorFacing,
  javaRandom,
  lightmap,
  type SkyState,
  skyState,
  useVanillaFog,
  vanillaStars,
  waterVision,
} from "../src/sky";
import { fakeRenderer } from "./vanilla-data";

const hex = (c: readonly number[]) =>
  c
    .slice(0, 3)
    .map((v) =>
      Math.round(v * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");
const srgb = (c: THREE.Color) => c.getHexString(THREE.SRGBColorSpace);
const meshNamed = (root: THREE.Object3D, name: string) => root.getObjectByName(name) as THREE.Mesh;

async function stateAt(
  biome: string,
  cond: Parameters<typeof skyState>[2] = {},
): Promise<SkyState> {
  const renderer = fakeRenderer();
  const env = await biomeEnvironment([], biome, { renderer });
  const lines = await Promise.all(env.timelines.map((id) => timeline([], id, { renderer })));
  return skyState(env, lines, cond);
}
const p = (cond: Parameters<typeof skyState>[2] = {}) => stateAt("plains", cond);

describe("javaRandom & vanillaStars", () => {
  test("javaRandom matches java.util.Random floats, doubles, ints, and gaussians", () => {
    const r = javaRandom(10842);
    expect([r.nextFloat(), r.nextFloat(), r.nextFloat(), r.nextFloat()]).toEqual(
      [0.12987703, 0.037620723, 0.8834354, 0.9509856].map(Math.fround),
    );
    expect(r.nextDouble()).toBeCloseTo(0.3331155735128949, 15);
    const r2 = javaRandom(-123456789);
    expect([r2.nextInt(21), r2.nextInt(16)]).toEqual([13, 12]);
    expect(r2.nextFloat()).toBeCloseTo(0.96539897, 7);
    expect(r2.nextDouble()).toBe(0.7006048333539494);
    expect(r2.nextGaussian()).toBeCloseTo(-1.1141722510011245, 14);
    expect(r2.nextGaussian()).toBeCloseTo(1.857741067928237, 14);
    expect(r2.nextInt(1000000007)).toBe(722141591);
  });

  test("vanillaStars keeps 780 quads at radius 100 from seed 10842 facing the eye", () => {
    const stars = vanillaStars();
    expect(stars.length).toBe(780 * 4 * 3);
    const v = (i: number) => new THREE.Vector3(stars[i * 3], stars[i * 3 + 1], stars[i * 3 + 2]);
    const [a, b, c, d] = [0, 1, 2, 3].map(v) as THREE.Vector3[];
    const ctr = a.clone().add(b).add(c).add(d).multiplyScalar(0.25);
    const exp = new THREE.Vector3(-0.33376896, 0.43831766, 0.29899096).normalize();
    expect(ctr.clone().normalize().distanceTo(exp)).toBeLessThan(1e-5);
    expect(ctr.length()).toBeCloseTo(100, 3);
    expect(a.distanceTo(b)).toBeCloseTo(2 * 0.15018426, 5);
    expect(a.clone().sub(b).dot(ctr)).toBeCloseTo(0, 3);
    expect(a.clone().sub(d).dot(ctr)).toBeCloseTo(0, 3);
  });
});

describe("skyState", () => {
  test("tracks noon, midnight, dusk glow, and 8-day moon phase cycle", async () => {
    const noon = await p({ time: 6000 });
    expect([hex(noon.sky), hex(noon.fog), noon.starBrightness, noon.sunrise[3]]).toEqual([
      "78a7ff",
      "c0d8ff",
      0,
      0,
    ]);
    expect([noon.moonPhase, noon.skybox]).toEqual(["full_moon", "overworld"]);
    expect(noon.sunAngle).toBeCloseTo(0);
    expect(noon.moonAngle).toBeCloseTo(Math.PI);

    const night = await p({ time: 18000 });
    expect(hex(night.sky)).toBe("000000");
    expect(hex(night.fog)).toBe(
      hex([0xc0 * 0x0f, 0xd8 * 0x0f, 0xff * 0x16].map((x) => x / 255 / 255)),
    );
    expect(night.starBrightness).toBeCloseTo(0.5);
    expect(night.sunAngle).toBeCloseTo(Math.PI);

    const dusk = await p({ time: 12841 });
    expect(hex(dusk.sunrise)).toBe("d75c33");
    expect(dusk.sunrise[3]).toBeCloseTo(0xfe / 255, 5);
    expect((await p({ time: 18000 + 24000 })).moonPhase).toBe("waning_gibbous");
    expect((await p({ time: 18000 + 4 * 24000 })).moonPhase).toBe("new_moon");
    expect((await p({ time: 18000 + 8 * 24000 })).moonPhase).toBe("full_moon");
  });

  test("handles rain/storm dimming, roofed sky-light haze, and dimension fog distances", async () => {
    const clear = await p({ time: 6000 });
    const rain = await p({ time: 6000, rain: 1 });
    expect(rain.sky[2]).toBeLessThan(clear.sky[2]);
    expect(Math.abs(rain.sky[0] - rain.sky[2])).toBeLessThan(Math.abs(clear.sky[0] - clear.sky[2]));
    expect([hex(rain.fog), rain.rainBrightness]).toEqual(["606c99", 0]);
    expect((await p({ time: 18000, rain: 0.5 })).starBrightness).toBeCloseTo(0.25);
    expect((await p({ time: 6000, rain: 1, thunder: 1 })).sky[2]).toBeLessThan(rain.sky[2]);

    const roof = await p({ renderDistance: 32, rain: 1, eyeSkyLight: 8 });
    const half = await p({ renderDistance: 32, rain: 1, eyeSkyLight: 11.5 });
    expect(roof.distances.environmentalStart).toBe(0);
    expect(half.distances.environmentalStart).toBeCloseTo(-80, 6);
    expect((await p({ renderDistance: 12 })).distances).toEqual({
      environmentalStart: 0,
      environmentalEnd: 1024,
      renderDistanceStart: 192 - 19.2,
      renderDistanceEnd: 192,
      skyEnd: 192,
      cloudEnd: 2048,
    });
    const rd = (await p({ renderDistance: 32, rain: 1 })).distances;
    expect([rd.environmentalStart, rd.environmentalEnd, rd.skyEnd]).toEqual([-160, 768, 512]);
    const nether = await stateAt("nether_wastes");
    expect([
      nether.skybox,
      nether.distances.environmentalStart,
      nether.distances.environmentalEnd,
    ]).toEqual(["none", 10, 96]);
  });
});

describe("lightmap", () => {
  test("maps daylight, midnight, torch warmth, rain/storm dimming, and lightning flash", async () => {
    const noon = await p({ time: 6000 });
    expect([noon.skyLightFactor, hex(noon.skyLightColor), hex(noon.ambientLight)]).toEqual([
      1,
      "ffffff",
      "0a0a0a",
    ]);
    expect([noon.skyLightLevel, hex(lightmap(noon, 15, 0))]).toEqual([15, "ffffff"]);

    const night = await p({ time: 18000 });
    expect(night.skyLightFactor).toBeCloseTo(0.24, 6);
    expect(hex(night.skyLightColor)).toBe("7a7aff");
    expect(night.skyLightLevel).toBeCloseTo(4, 5);
    expect(lightmap(night, 15, 0).map((x) => +x.toFixed(4))).toEqual([0.2784, 0.2784, 0.5047]);
    expect(lightmap(night, 0, 0, { gamma: 0 })).toEqual([10 / 255, 10 / 255, 10 / 255]);

    expect(hex(night.blockLightTint)).toBe("ffd88c");
    const [tr, tg, tb] = lightmap(night, 0, 7, { gamma: 0 });
    const [tr15, tg15, tb15] = lightmap(night, 0, 15, { gamma: 0 });
    expect(tr > tg && tg > tb && tb15 / tr15 > tb / tr && tg15 > tg).toBe(true);

    const rain = await p({ time: 6000, rain: 1 });
    expect(rain.skyLightLevel).toBeCloseTo(11.5625, 4);
    expect((await p({ time: 6000, rain: 1, thunder: 1 })).skyLightFactor).toBeLessThan(
      rain.skyLightFactor,
    );

    const flash = await p({ time: 18000, flash: true });
    expect([hex(flash.sky), flash.skyLightFactor, hex(flash.fog)]).toEqual([
      "2d2d38",
      1,
      hex(night.fog),
    ]);
    expect(lightmap(flash, 15, 0)[0]).toBeGreaterThan(lightmap(night, 15, 0)[0]);
  });

  test("keeps Nether's dim light without weather (Level.canHaveWeather)", async () => {
    const n = await stateAt("nether_wastes", { rain: 1, thunder: 1 });
    expect([n.rain, n.thunder, n.skyLightFactor, n.skyLightLevel]).toEqual([0, 0, 0, 4]);
    expect([hex(lightmap(n, 15, 0, { gamma: 0 })), n.distances.environmentalStart]).toEqual([
      "302821",
      10,
    ]);
  });
});

describe("fogColorFacing & fluids", () => {
  test("warms toward sunset, blends to sky at short renderDistance, and darkens in void", async () => {
    const dusk = await p({ time: 12841, renderDistance: 32 });
    const west = fogColorFacing(dusk, [-1, 0, 0]);
    const east = fogColorFacing(dusk, [1, 0, 0]);
    expect(hex(east)).toBe(hex(dusk.fog));
    expect(west[0]).toBeGreaterThan(east[0]);

    const noon = await p({ time: 6000, renderDistance: 32 });
    const nearFog = fogColorFacing(await p({ time: 6000, renderDistance: 2 }), [0, 0, -1]);
    expect(nearFog[0] < noon.fog[0] && nearFog[0] > noon.sky[0]).toBe(true);
    expect(hex(fogColorFacing(noon, [0, 0, -1], { y: -32 }))).toBe("c0d8ff");
    const midVoid = fogColorFacing(noon, [0, 0, -1], { y: -48 });
    expect(midVoid[2] > 0 && midVoid[2] < noon.fog[2] * 0.5).toBe(true);
    expect(hex(fogColorFacing(noon, [0, 0, -1], { y: -64 }))).toBe("000000");
  });

  test("computes waterVision ramp, fluid fog distances/colors, and sky pass visibility", async () => {
    expect([waterVision(0), waterVision(600), waterVision(900)]).toEqual([0, 1, 1]);
    expect(waterVision(100)).toBeCloseTo(0.6, 5);
    expect(waterVision(350)).toBeGreaterThan(0.75);

    const clearWater = await p({ time: 6000, submerged: "water" });
    expect(clearWater.distances).toMatchObject({
      environmentalStart: -8,
      environmentalEnd: 96,
      skyEnd: 96,
      cloudEnd: 96,
      renderDistanceEnd: 192,
    });
    const duskWater = { time: 12841, renderDistance: 32, submerged: "water" } as const;
    const adjusted = await p(duskWater);
    expect(hex(fogColorFacing(adjusted, [-1, 0, 0]))).toBe("1919ff");
    expect(hex(fogColorFacing(adjusted, [1, 0, 0]))).toBe("1919ff");
    expect(hex(fogColorFacing(adjusted, [1, 0, 0], { y: -64 }))).toBe("000000");
    const fresh = await p({ ...duskWater, waterVision: 0 });
    expect([fresh.distances.environmentalEnd, hex(fogColorFacing(fresh, [1, 0, 0]))]).toEqual([
      24,
      "050533",
    ]);

    const lava = await p({ submerged: "lava" });
    expect(lava.distances).toMatchObject({
      environmentalStart: 0.25,
      environmentalEnd: 1,
      skyEnd: 1,
    });
    expect(hex(fogColorFacing(lava, [0, 0, 1], { y: -64 }))).toBe("991a00");
    expect((await p({ submerged: "lava", fireResistance: true })).distances).toMatchObject({
      environmentalStart: 0,
      environmentalEnd: 5,
    });

    const snow = await p({ submerged: "powder_snow" });
    expect(snow.distances).toMatchObject({
      environmentalStart: 0,
      environmentalEnd: 2,
      cloudEnd: 2,
    });
    expect(hex(fogColorFacing(snow, [0, 0, 1]))).toBe("9fbbcc");
  });
});

describe("createMinecraftSky, clouds, & useVanillaFog", () => {
  test("draws ordered sky pieces, updates sun/moon/light, follows camera, and switches dimensions", async () => {
    const read: string[] = [];
    const sky = await createMinecraftSky([], {
      biome: "plains",
      time: 18000,
      renderer: fakeRenderer(read),
    });
    const meshes = ["clear", "disc", "sunrise", "sun", "moon", "stars", "dark-disc"].map((n) =>
      meshNamed(sky.group, `sky-${n}`),
    );
    expect(meshes.every(Boolean)).toBe(true);
    const orders = meshes.map((m) => m.renderOrder);
    expect([...orders].sort((a, b) => a - b)).toEqual(orders);
    for (const m of meshes)
      expect([m.frustumCulled, (m.material as THREE.Material).depthWrite]).toEqual([false, false]);
    expect(meshNamed(sky.group, "sky-stars").visible).toBe(true);
    expect(srgb(sky.light)).toBe(hex(lightmap(sky.state, 15, 0)));

    sky.set({ time: 6000 + 4 * 24000, renderDistance: 32 });
    expect(read).toContain("assets/minecraft/textures/environment/celestial/sun.png");
    expect(read).toContain("assets/minecraft/textures/environment/celestial/moon/new_moon.png");
    expect(meshNamed(sky.group, "sky-stars").visible).toBe(false);
    const moon = meshNamed(sky.group, "sky-moon").material as THREE.ShaderMaterial;
    expect(moon.uniforms.map!.value.name).toBe("new_moon");

    sky.set({ time: 6000 });
    expect([moon.uniforms.map!.value.name, srgb(sky.light)]).toEqual(["full_moon", "ffffff"]);
    sky.set({ time: 12000 });
    sky.group.updateMatrixWorld(true);
    const a = sky.state.sunAngle;
    expect(
      meshNamed(sky.group, "sky-sun")
        .getWorldPosition(new THREE.Vector3())
        .distanceTo(new THREE.Vector3(-100 * Math.sin(a), 100 * Math.cos(a), 0)),
    ).toBeLessThan(1e-4);

    sky.set({ time: 6000 });
    const shown = (s: typeof sky) =>
      s.group.children
        .filter((c) => c.visible)
        .map((c) => c.name)
        .sort();
    const open = shown(sky);
    sky.set({ submerged: "lava" });
    expect(shown(sky)).toEqual(["sky-clear"]);
    sky.set({ submerged: "water" });
    expect(shown(sky)).toEqual(open);
    sky.set({ submerged: undefined });

    const camera = new THREE.PerspectiveCamera();
    camera.position.set(5, 80, -3);
    sky.follow(camera);
    expect(sky.group.position.toArray()).toEqual([5, 80, -3]);
    expect([srgb(sky.fogColor), srgb(sky.fog.color)]).toEqual(["c0d8ff", "c0d8ff"]);
    expect(sky.fog.near).toBeCloseTo(512 - 51.2);
    expect(sky.fog.far).toBe(512);
    expect(meshNamed(sky.group, "sky-dark-disc").visible).toBe(false);
    camera.position.y = 40;
    sky.follow(camera);
    expect(meshNamed(sky.group, "sky-dark-disc").visible).toBe(true);
    sky.dispose();

    const endRead: string[] = [];
    const nether = await createMinecraftSky([], {
      biome: "nether_wastes",
      renderer: fakeRenderer(),
    });
    const end = await createMinecraftSky([], { biome: "the_end", renderer: fakeRenderer(endRead) });
    expect(shown(nether)).toEqual(["sky-clear"]);
    expect(shown(end)).toEqual(["sky-clear", "sky-end"]);
    expect(endRead).toContain("assets/minecraft/textures/environment/end_sky.png");
    nether.dispose();
    end.dispose();
  });

  test("clouds reflect storm tint and useVanillaFog patches materials once", async () => {
    const storm = await p({ time: 6000, rain: 1, thunder: 1 });
    const clouds = await createMinecraftClouds([], {
      image: { width: 1, height: 1, data: [255, 255, 255, 255] },
    });
    clouds.setColor(storm.cloud);
    expect(srgb(clouds.material.color)).toBe(hex(storm.cloud));
    expect(clouds.material.opacity).toBeCloseTo(storm.cloud[3]);
    expect(storm.cloud[3]).toBeCloseTo(0xcc / 255);
    expect(hex(storm.cloud)).not.toBe("ffffff");
    clouds.dispose();

    const sky = await createMinecraftSky([], { biome: "plains", renderer: fakeRenderer() });
    const own = new THREE.MeshLambertMaterial();
    let ownPatched = 0;
    own.onBeforeCompile = () => void ownPatched++;
    const root = new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(), own));
    useVanillaFog(root, sky);
    useVanillaFog(root, sky);
    const shader = {
      uniforms: {} as Record<string, THREE.IUniform>,
      vertexShader: THREE.ShaderLib.lambert.vertexShader,
      fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    own.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    expect([
      ownPatched,
      shader.fragmentShader.includes("#include <fog_fragment>"),
      shader.fragmentShader.includes("mcFog"),
    ]).toEqual([1, false, true]);
    expect([
      shader.vertexShader.includes("vMcFogPos = transpose(mat3(viewMatrix)) * mvPosition.xyz;"),
      shader.fragmentShader.includes("mcLinearFog(mcFogSpherical, mcFog.x, mcFog.y)"),
      shader.uniforms.mcFog === sky.fogUniforms.mcFog,
      own.customProgramCacheKey().includes("mc-vanilla-fog"),
    ]).toEqual([true, true, true, true]);
    sky.dispose();
  });
});
