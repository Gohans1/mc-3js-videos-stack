import { disposeCache } from "block-model-renderer";
import { unzipSync } from "fflate";
import { droppedItem } from "film-kit/mcmotion";
import { createOutlineHighlight } from "film-stage/highlight";
import { loadViewArms, loadWornArmor, registerArmorArchive } from "mc-actor/equipment";
import { loadMob } from "mc-actor/mob";
import { loadRig, makePlayer } from "mc-actor/player";
import { createExperienceOrb, createLightning } from "mc-assets/entity-effects";
import { createMinecraftLava, createMinecraftWater } from "mc-assets/environment";
import { createFirstPersonHands } from "mc-assets/first-person";
import { breakPlan, createBlockCracks, miningTags } from "mc-assets/mining";
import { blockModel, itemModel } from "mc-assets/model";
import { createMinecraftParticles } from "mc-assets/particles";
import { createScreenEffects, FLUID_FOV_SCALE } from "mc-assets/screen-effects";
import { createMinecraftSky } from "mc-assets/sky";
import { createMinecraftWeather } from "mc-assets/weather";
import { createMinecraftSet } from "mc-assets/world";
import * as THREE from "three";

import { buildWorld } from "../src/world";
import { disposeSceneResources, floor, type LabSize, loadMinecraft, makeStage } from "./stage";

function alexSkin(jar: Uint8Array, build: "wide" | "slim") {
  const path = `assets/minecraft/textures/entity/player/${build}/alex.png`;
  const png = unzipSync(jar, { filter: (file) => file.name === path })[path];
  if (!png) throw new Error(`The Java archive is missing ${path}`);
  return URL.createObjectURL(new Blob([new Uint8Array(png)], { type: "image/png" }));
}

function throwIfRejected(results: readonly PromiseSettledResult<unknown>[]): void {
  const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
  if (failed) throw failed.reason;
}

export async function environment(size: LabSize) {
  const { sources } = await loadMinecraft();
  const stage = makeStage(size, "#899dec");
  let world: Awaited<ReturnType<typeof buildWorld>> | null = null;
  let rain: Awaited<ReturnType<typeof createMinecraftWeather>> | null = null;
  let snow: Awaited<ReturnType<typeof createMinecraftWeather>> | null = null;
  let set: Awaited<ReturnType<typeof createMinecraftSet>> | null = null;
  let bolt: ReturnType<typeof createLightning> | null = null;
  try {
    const { scene, camera } = stage;
    camera.position.set(4.5, 2.4, 9.5);
    world = await buildWorld(sources, { vanillaFog: true });
    const { sky } = world;
    const weatherResults = await Promise.allSettled(
      ["plains", "snowy_plains"].map((biome) =>
        createMinecraftWeather(sources, { sky, biome, radius: 8, height: () => 0 }),
      ),
    );
    rain = weatherResults[0]?.status === "fulfilled" ? weatherResults[0].value : null;
    snow = weatherResults[1]?.status === "fulfilled" ? weatherResults[1].value : null;
    throwIfRejected(weatherResults);
    if (!rain || !snow) throw new Error("Could not create weather effects");
    const marker = await fetch("demo/weather-marker.nbt");
    if (!marker.ok) throw new Error(`Could not read the structure: ${marker.status}`);
    set = await createMinecraftSet(sources, await marker.blob());
    if (!set) throw new Error("The weather marker structure is empty");
    set.group.position.set(2.5, 0.06, 2.3);
    bolt = createLightning([3.4, 48, -6], [3.4, 0.06, -6], {
      at: 1.25,
      flashes: [0],
      width: 0.32,
      sky,
    });
    scene.fog = sky.fog;
    scene.add(
      world.group,
      sky.group,
      world.clouds.mesh,
      set.group,
      rain.group,
      snow.group,
      bolt.mesh,
    );
    for (const [name, t, time, wet, snowing] of [
      ["dawn", 0.1, 23000, 0, false],
      ["storm", 1.28, 4800, 0.9, false],
      ["night", 2.25, 15000, 0, false],
      ["snow", 3.25, 6100, 0.85, true],
    ] as const) {
      const flash = bolt.update(t);
      sky.set({ time, rain: wet, thunder: name === "storm" ? 0.75 : 0, flash });
      if (name === "dawn" || name === "night") {
        const angle = name === "dawn" ? sky.state.sunAngle : sky.state.moonAngle;
        camera.lookAt(
          camera.position.x - 36 * Math.sin(angle),
          camera.position.y + 36 * (Math.cos(angle) - 0.3),
          camera.position.z,
        );
      } else {
        camera.lookAt(3.5, 2.65, -2);
      }
      world.clouds.setColor(sky.state.cloud);
      stage.key.intensity = name === "night" ? 0.19 : name === "storm" && !flash ? 0.65 : 2.2;
      stage.fill.intensity = name === "night" ? 0.55 : 1.35;
      rain.group.visible = wet > 0 && !snowing;
      snow.group.visible = snowing;
      rain.update(t, camera);
      snow.update(t, camera);
      set.draw(t);
      world.draw(t, camera);
      stage.picture();
      await stage.still(`weather-${name}.png`);
    }
  } finally {
    bolt?.dispose();
    rain?.dispose();
    snow?.dispose();
    world?.dispose();
    set?.dispose();
    stage.dispose();
    disposeCache(sources);
  }
}

export async function effects(size: LabSize) {
  const { sources } = await loadMinecraft();
  const stage = makeStage(size);
  let ore: THREE.Object3D | null = null;
  let wet: THREE.Object3D | null = null;
  let campfire: THREE.Object3D | null = null;
  let item: THREE.Object3D | null = null;
  let orb: Awaited<ReturnType<typeof createExperienceOrb>> | null = null;
  let cracks: Awaited<ReturnType<typeof createBlockCracks>> | null = null;
  let crack: ReturnType<Awaited<ReturnType<typeof createBlockCracks>>["attach"]> | null = null;
  let lava: Awaited<ReturnType<typeof createMinecraftLava>> | null = null;
  let water: Awaited<ReturnType<typeof createMinecraftWater>> | null = null;
  let fx: ReturnType<typeof createMinecraftParticles> | null = null;
  try {
    const { scene, camera } = stage;
    floor(scene, "#556a69");
    camera.position.set(2.1, 2.6, 5);
    camera.lookAt(0, 0.55, 0);
    const settled = await Promise.allSettled([
      blockModel(sources, "diamond_ore"),
      blockModel(sources, "oak_slab", { type: "bottom", waterlogged: true }),
      blockModel(sources, "campfire", { lit: true }),
      itemModel(sources, "diamond", 0.42, { lighting: "item", display: "ground" }),
      createExperienceOrb(sources, 7),
      createBlockCracks(sources),
      miningTags(sources),
      createMinecraftLava(sources, { size: 0.9, y: 0.02 }),
      createMinecraftWater(sources, { size: 0.9, y: 0.02 }),
    ]);
    const [oreR, wetR, campfireR, itemR, orbR, cracksR, tagsR, lavaR, waterR] = settled;
    if (oreR.status === "fulfilled") ore = oreR.value;
    if (wetR.status === "fulfilled") wet = wetR.value;
    if (campfireR.status === "fulfilled") campfire = campfireR.value;
    if (itemR.status === "fulfilled") item = itemR.value;
    if (orbR.status === "fulfilled") orb = orbR.value;
    if (cracksR.status === "fulfilled") cracks = cracksR.value;
    if (lavaR.status === "fulfilled") lava = lavaR.value;
    if (waterR.status === "fulfilled") water = waterR.value;
    throwIfRejected(settled);
    const tags = (tagsR as PromiseFulfilledResult<Awaited<ReturnType<typeof miningTags>>>).value;
    const start = 0.25;
    const plan = breakPlan("diamond_ore", tags, { tool: "iron_pickaxe" });
    const impact = start + plan.seconds;
    crack = cracks!.attach(ore!);
    ore!.position.set(-0.65, 0.5, 0);
    wet!.position.set(0.65, 0.5, -0.75);
    campfire!.position.set(1.05, 0.5, 0.65);
    lava!.mesh.position.set(-1.1, 0.03, 1.23);
    water!.mesh.position.set(0.04, 0.03, 1.23);
    fx = createMinecraftParticles(sources, { ground: 0 });
    fx.blockBreak(impact, "minecraft:diamond_ore", [-1.15, 0, -0.5]);
    fx.campfire(0, impact + 1.6, [1.05, 0.45, 0.65]);
    fx.add("splash", impact, [0.04, 0.08, 1.23], [0.02, 0.14, 0]);
    await fx.ready();
    const drop = droppedItem([-0.65, 0.58, 0], [0.06, 0.12, 0.025], {
      at: impact,
      ground: () => 0,
      minY: -0.1,
      pickup: { at: impact + 0.65, target: () => [0.45, 1.3, 0] },
    });
    scene.add(ore!, wet!, campfire!, item!, orb!.group, lava!.mesh, water!.mesh, fx.group);
    for (const [name, t] of [
      ["cracks", impact - 0.08],
      ["break", impact + 0.13],
      ["pickup", impact + 0.72],
    ] as const) {
      const state = drop(t);
      ore!.visible = t < impact;
      crack.set(plan.stageAt((t - start) * 20));
      item!.visible = state.visible;
      item!.position.set(...state.p);
      item!.rotation.y = state.yaw;
      orb!.group.visible = state.visible;
      orb!.group.position.set(state.p[0] + 0.22, Math.max(0, state.p[1] - 0.15), state.p[2] - 0.15);
      orb!.update(Math.max(0, t - impact));
      water!.update(t);
      lava!.update(t);
      fx.update(t, camera);
      stage.picture();
      await stage.still(`effects-${name}.png`);
    }
  } finally {
    crack?.dispose();
    cracks?.dispose();
    fx?.dispose();
    orb?.dispose();
    water?.dispose();
    lava?.dispose();
    for (const obj of [ore, wet, campfire, item]) {
      if (obj && !obj.parent) disposeSceneResources(obj);
    }
    stage.dispose();
    disposeCache(sources);
  }
}

export async function firstPerson(size: LabSize) {
  const { jar, sources } = await loadMinecraft();
  const stage = makeStage(size, "#8bb8cc");
  let pick: THREE.Object3D | null = null;
  let food: THREE.Object3D | null = null;
  let arms: Awaited<ReturnType<typeof loadViewArms>> | null = null;
  let eye: Awaited<ReturnType<typeof createScreenEffects>> | null = null;
  let block: THREE.Object3D | null = null;
  let sky: Awaited<ReturnType<typeof createMinecraftSky>> | null = null;
  try {
    const { scene, camera, renderer } = stage;
    floor(scene, "#517e72");
    const skin = alexSkin(jar, "slim");
    const options = { display: "firstperson_righthand", lighting: "item" } as const;
    let settled: [
      PromiseSettledResult<Awaited<ReturnType<typeof itemModel>>>,
      PromiseSettledResult<Awaited<ReturnType<typeof itemModel>>>,
      PromiseSettledResult<Awaited<ReturnType<typeof loadViewArms>>>,
      PromiseSettledResult<Awaited<ReturnType<typeof createScreenEffects>>>,
      PromiseSettledResult<Awaited<ReturnType<typeof blockModel>>>,
      PromiseSettledResult<Awaited<ReturnType<typeof createMinecraftSky>>>,
    ];
    try {
      settled = await Promise.allSettled([
        itemModel(sources, "iron_pickaxe", 1, options),
        itemModel(sources, "apple", 1, options),
        loadViewArms(skin, { slim: true }),
        createScreenEffects(sources),
        blockModel(sources, "gold_ore"),
        createMinecraftSky(sources, { time: 6000, horizon: 0 }),
      ]);
    } finally {
      URL.revokeObjectURL(skin);
    }
    const [pickR, foodR, armsR, eyeR, blockR, skyR] = settled;
    if (pickR.status === "fulfilled") pick = pickR.value;
    if (foodR.status === "fulfilled") food = foodR.value;
    if (armsR.status === "fulfilled") arms = armsR.value;
    if (eyeR.status === "fulfilled") eye = eyeR.value;
    if (blockR.status === "fulfilled") block = blockR.value;
    if (skyR.status === "fulfilled") sky = skyR.value;
    throwIfRejected(settled);
    camera.position.set(0, 1.57, 2.1);
    camera.lookAt(0, 0.69, 0);
    block!.position.y = 0.5;
    camera.add(eye!.group);
    scene.add(block!);
    const pov = createFirstPersonHands({ fov: size.W < size.H ? 86 : 70 });
    const air = scene.background;
    for (const [name, t] of [
      ["swing", 0.15],
      ["eat", 1.37],
      ["submerged", 2.2],
    ] as const) {
      const submerged = name === "submerged";
      camera.fov = 70 * (submerged ? FLUID_FOV_SCALE : 1);
      camera.updateProjectionMatrix();
      sky!.set({ submerged: submerged ? "water" : undefined, waterVision: 0.65 });
      scene.fog = submerged ? sky!.fog : null;
      scene.background = submerged ? sky!.fog.color : air;
      eye!.update(t, camera, { underwater: submerged });
      pov.update({
        left: { model: arms!.left, arm: true, swing: name === "swing" ? t * 2 : 0 },
        right:
          name === "eat"
            ? { model: food!, consume: { elapsed: 0.75, duration: 1.25 } }
            : { model: pick!, swing: name === "swing" ? t * 3 : 0 },
      });
      stage.picture();
      pov.render(renderer, size.W / size.H);
      await stage.still(`pov-${name}.png`);
    }
  } finally {
    eye?.dispose();
    arms?.dispose();
    sky?.dispose();
    if (pick) disposeSceneResources(pick);
    if (food) disposeSceneResources(food);
    if (block && !block.parent) disposeSceneResources(block);
    stage.dispose();
    disposeCache(sources);
  }
}

export async function wardrobe(size: LabSize) {
  const { jar, sources } = await loadMinecraft();
  const stage = makeStage(size, "#3a5364");
  let alex: Awaited<ReturnType<typeof makePlayer>> | null = null;
  let gear: Awaited<ReturnType<typeof loadWornArmor>> | null = null;
  let pig: Awaited<ReturnType<typeof loadMob>> | null = null;
  let lantern: THREE.Object3D | null = null;
  let pickaxe: THREE.Object3D | null = null;
  let props: THREE.Group | null = null;
  let reveal: ReturnType<typeof createOutlineHighlight> | null = null;
  try {
    const { scene, camera } = stage;
    floor(scene, "#678478");
    camera.position.set(0.55, 1.6, 4.55);
    camera.lookAt(0.07, 0.95, 0);
    const skin = alexSkin(jar, "wide");
    try {
      alex = await makePlayer(await loadRig("rig/player.glb"), skin);
    } finally {
      URL.revokeObjectURL(skin);
    }
    registerArmorArchive(new Blob([new Uint8Array(jar)]));
    const settled = await Promise.allSettled([
      loadWornArmor(alex, {
        head: { asset: "minecraft:iron", glint: true },
        chest: "minecraft:iron",
      }),
      loadMob("pig"),
      itemModel(sources, "lantern"),
      itemModel(sources, "iron_pickaxe"),
    ]);
    const [gearR, pigR, lanternR, pickaxeR] = settled;
    if (gearR.status === "fulfilled") gear = gearR.value;
    if (pigR.status === "fulfilled") pig = pigR.value;
    if (lanternR.status === "fulfilled") lantern = lanternR.value;
    if (pickaxeR.status === "fulfilled") pickaxe = pickaxeR.value;
    throwIfRejected(settled);
    alex.g.position.set(-0.48, 0, 0);
    pig!.g.position.set(0.77, 0, 0.35);
    pig!.g.rotation.y = -0.28;
    props = new THREE.Group().add(lantern!, pickaxe!);
    alex.holdProp("R", props, { pos: [0, -0.26, 0] });
    reveal = createOutlineHighlight(alex.g, { mode: "rim", color: "#7de6ff" });
    const cue = [{ start: 1, end: 1.4, rampIn: 0.05, rampOut: 0.2 }];
    scene.add(alex.g, pig!.g);
    for (const t of [0.3, 1.12, 1.58]) {
      lantern!.visible = t < 0.93;
      pickaxe!.visible = t >= 1;
      for (const mount of gear!.mounts.values()) mount.visible = t >= 1;
      alex.setPose({ uaR: [t >= 1 ? -22 : -10, 0, -15], head: [-5, -10, 0] });
      gear!.draw(t);
      reveal.apply(t, cue);
      pig!.animate("walk", t);
      stage.picture();
      await stage.still(`wardrobe-${t}.png`);
    }
  } finally {
    reveal?.dispose();
    gear?.dispose();
    pig?.dispose();
    if (props) {
      disposeSceneResources(props);
    } else {
      if (lantern) disposeSceneResources(lantern);
      if (pickaxe) disposeSceneResources(pickaxe);
    }
    alex?.dispose();
    stage.dispose();
    disposeCache(sources);
  }
}
