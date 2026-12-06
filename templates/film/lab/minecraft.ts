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
import { floor, type LabSize, loadMinecraft, makeStage } from "./stage";

function alexSkin(jar: Uint8Array, build: "wide" | "slim") {
  const path = `assets/minecraft/textures/entity/player/${build}/alex.png`;
  const png = unzipSync(jar, { filter: (file) => file.name === path })[path];
  if (!png) throw new Error(`The Java archive is missing ${path}`);
  return URL.createObjectURL(new Blob([new Uint8Array(png)], { type: "image/png" }));
}

export async function environment(size: LabSize) {
  const { sources } = await loadMinecraft();
  const stage = makeStage(size, "#899dec");
  const { scene, camera } = stage;
  camera.position.set(4.5, 2.4, 9.5);
  const world = await buildWorld(sources, { vanillaFog: true });
  const { sky } = world;
  const [rain, snow] = await Promise.all(
    ["plains", "snowy_plains"].map((biome) =>
      createMinecraftWeather(sources, { sky, biome, radius: 8, height: () => 0 }),
    ),
  );
  const marker = await fetch("demo/weather-marker.nbt");
  if (!marker.ok) throw new Error(`Could not read the structure: ${marker.status}`);
  const set = await createMinecraftSet(sources, await marker.blob());
  if (!set) throw new Error("The weather marker structure is empty");
  set.group.position.set(2.5, 0.06, 2.3);
  const bolt = createLightning([3.4, 48, -6], [3.4, 0.06, -6], {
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
  try {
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
    bolt.dispose();
    rain.dispose();
    snow.dispose();
    world.clouds.dispose();
    sky.dispose();
    set.dispose();
    stage.dispose();
  }
}

export async function effects(size: LabSize) {
  const { sources } = await loadMinecraft();
  const stage = makeStage(size);
  const { scene, camera } = stage;
  floor(scene, "#556a69");
  camera.position.set(2.1, 2.6, 5);
  camera.lookAt(0, 0.55, 0);
  const [ore, wet, campfire, item, orb, cracks, tags, lava, water] = await Promise.all([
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
  const start = 0.25;
  const plan = breakPlan("diamond_ore", tags, { tool: "iron_pickaxe" });
  const impact = start + plan.seconds;
  const crack = cracks.attach(ore);
  ore.position.set(-0.65, 0.5, 0);
  wet.position.set(0.65, 0.5, -0.75);
  campfire.position.set(1.05, 0.5, 0.65);
  lava.mesh.position.set(-1.1, 0.03, 1.23);
  water.mesh.position.set(0.04, 0.03, 1.23);
  const fx = createMinecraftParticles(sources, { ground: 0 });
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
  scene.add(ore, wet, campfire, item, orb.group, lava.mesh, water.mesh, fx.group);
  try {
    for (const [name, t] of [
      ["cracks", impact - 0.08],
      ["break", impact + 0.13],
      ["pickup", impact + 0.72],
    ] as const) {
      const state = drop(t);
      ore.visible = t < impact;
      crack.set(plan.stageAt((t - start) * 20));
      item.visible = state.visible;
      item.position.set(...state.p);
      item.rotation.y = state.yaw;
      orb.group.visible = state.visible;
      orb.group.position.set(state.p[0] + 0.22, Math.max(0, state.p[1] - 0.15), state.p[2] - 0.15);
      orb.update(Math.max(0, t - impact));
      water.update(t);
      lava.update(t);
      fx.update(t, camera);
      stage.picture();
      await stage.still(`effects-${name}.png`);
    }
  } finally {
    crack.dispose();
    cracks.dispose();
    fx.dispose();
    orb.dispose();
    water.dispose();
    lava.dispose();
    stage.dispose();
  }
}

export async function firstPerson(size: LabSize) {
  const { jar, sources } = await loadMinecraft();
  const stage = makeStage(size, "#8bb8cc");
  const { scene, camera, renderer } = stage;
  floor(scene, "#517e72");
  const skin = alexSkin(jar, "slim");
  const options = { display: "firstperson_righthand", lighting: "item" } as const;
  const [pick, food, arms, eye, block, sky] = await Promise.all([
    itemModel(sources, "iron_pickaxe", 1, options),
    itemModel(sources, "apple", 1, options),
    loadViewArms(skin, { slim: true }).finally(() => URL.revokeObjectURL(skin)),
    createScreenEffects(sources),
    blockModel(sources, "gold_ore"),
    createMinecraftSky(sources, { time: 6000, horizon: 0 }),
  ]);
  camera.position.set(0, 1.57, 2.1);
  camera.lookAt(0, 0.69, 0);
  block.position.y = 0.5;
  camera.add(eye.group);
  scene.add(block);
  const pov = createFirstPersonHands({ fov: size.W < size.H ? 86 : 70 });
  const air = scene.background;
  try {
    for (const [name, t] of [
      ["swing", 0.15],
      ["eat", 1.37],
      ["submerged", 2.2],
    ] as const) {
      const submerged = name === "submerged";
      camera.fov = 70 * (submerged ? FLUID_FOV_SCALE : 1);
      camera.updateProjectionMatrix();
      sky.set({ submerged: submerged ? "water" : undefined, waterVision: 0.65 });
      scene.fog = submerged ? sky.fog : null;
      scene.background = submerged ? sky.fog.color : air;
      eye.update(t, camera, { underwater: submerged });
      pov.update({
        left: { model: arms.left, arm: true, swing: name === "swing" ? t * 2 : 0 },
        right:
          name === "eat"
            ? { model: food, consume: { elapsed: 0.75, duration: 1.25 } }
            : { model: pick, swing: name === "swing" ? t * 3 : 0 },
      });
      stage.picture();
      pov.render(renderer, size.W / size.H);
      await stage.still(`pov-${name}.png`);
    }
  } finally {
    eye.dispose();
    arms.dispose();
    sky.dispose();
    stage.dispose();
  }
}

export async function wardrobe(size: LabSize) {
  const { jar, sources } = await loadMinecraft();
  const stage = makeStage(size, "#3a5364");
  const { scene, camera } = stage;
  floor(scene, "#678478");
  camera.position.set(0.55, 1.6, 4.55);
  camera.lookAt(0.07, 0.95, 0);
  const skin = alexSkin(jar, "wide");
  const alex = await makePlayer(await loadRig("rig/player.glb"), skin).finally(() =>
    URL.revokeObjectURL(skin),
  );
  registerArmorArchive(new Blob([new Uint8Array(jar)]));
  const [gear, pig, lantern, pickaxe] = await Promise.all([
    loadWornArmor(alex, {
      head: { asset: "minecraft:iron", glint: true },
      chest: "minecraft:iron",
    }),
    loadMob("pig"),
    itemModel(sources, "lantern"),
    itemModel(sources, "iron_pickaxe"),
  ]);
  alex.g.position.set(-0.48, 0, 0);
  pig.g.position.set(0.77, 0, 0.35);
  pig.g.rotation.y = -0.28;
  const props = new THREE.Group().add(lantern, pickaxe);
  alex.holdProp("R", props, { pos: [0, -0.26, 0] });
  const reveal = createOutlineHighlight(alex.g, { mode: "rim", color: "#7de6ff" });
  const cue = [{ start: 1, end: 1.4, rampIn: 0.05, rampOut: 0.2 }];
  scene.add(alex.g, pig.g);
  try {
    for (const t of [0.3, 1.12, 1.58]) {
      lantern.visible = t < 0.93;
      pickaxe.visible = t >= 1;
      for (const mount of gear.mounts.values()) mount.visible = t >= 1;
      alex.setPose({ uaR: [t >= 1 ? -22 : -10, 0, -15], head: [-5, -10, 0] });
      gear.draw(t);
      reveal.apply(t, cue);
      pig.animate("walk", t);
      stage.picture();
      await stage.still(`wardrobe-${t}.png`);
    }
  } finally {
    reveal.dispose();
    gear.dispose();
    pig.dispose();
    stage.dispose();
  }
}
