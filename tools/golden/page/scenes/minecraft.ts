import { configure } from "block-model-renderer";
import { loadViewArms, loadWornArmor } from "mc-actor/equipment";
import { loadMob } from "mc-actor/mob";
import { FACES, GESTURES, idlePose, loadRig, makePlayer, MOODS, walkPose } from "mc-actor/player";
import { arms, belt, jacket, legs, tie, torso } from "mc-actor/skin-paint";
import { drawToonFace, drawToonMarks, EXPRESSIONS, feel, FEELINGS, REF_ALEX, resolveFace, talk, TOON, wearToonFace } from "mc-actor/toon-face";
import { createExperienceOrb, createLightning } from "mc-assets/entity-effects";
import { createMinecraftClouds, createMinecraftLava, createMinecraftWater } from "mc-assets/environment";
import { createFirstPersonHands } from "mc-assets/first-person";
import { loadFont } from "mc-assets/gamefont";
import { printProps } from "mc-assets/ink";
import { createBlockCracks } from "mc-assets/mining";
import { animatedTexture, blockModel, itemModel, texture } from "mc-assets/model";
import { props } from "mc-assets/pack";
import { createMinecraftParticles, MOB_SIZES, mob as mobBox, PARTICLE_TYPES, type ParticleType } from "mc-assets/particles";
import { makePlaced } from "mc-assets/placed";
import { createRecipeInsert } from "mc-assets/recipes";
import { buildScreen } from "mc-assets/screen";
import { createScreenEffects } from "mc-assets/screen-effects";
import { createMinecraftSky, useVanillaFog } from "mc-assets/sky";
import { buildVariants } from "mc-assets/variants";
import { createMinecraftWeather } from "mc-assets/weather";
import { createMinecraftSet } from "mc-assets/world";
import * as THREE from "three";

import { area, boundsOf, each, eachTime, frameOn, look, mesh, pinned, plain, shadowed, v, type V3 } from "../kit";
import type { Scene, Stage } from "../stage";

const TEXTURES = "mcasset/1.21.11/assets/minecraft/textures";
const RIG = "repo/packages/mc-actor/assets/player.glb";
const skinOf = (name: string) => `${TEXTURES}/entity/player/wide/${name}.png`;
const actor = (module: string) => area("mc-actor", module);
const game = (module: string) => area("mc-assets", module);

let kept: Promise<never[]> | undefined;
/** The game's own files under the films' prop pack. */
const sources = () =>
  (kept ??= (async () => {
    configure({ THREE, assetsUrl: "vendor/bmr_assets.zip" });
    const { unzipSync } = await import("fflate");
    const jar = await fetch("mc/client_assets.zip");
    if (!jar.ok) throw new Error("no mc/client_assets.zip on any shelf");
    return [props, unzipSync(new Uint8Array(await jar.arrayBuffer()))] as never[];
  })());

/** A plain meadow under a bright sun: the light the Minecraft films use. */
function meadow({ scene }: Stage, ground = true) {
  scene.background = new THREE.Color(0x7fb8f5);
  const sun = new THREE.DirectionalLight(0xffffff, 3.2);
  sun.position.set(2.5, 5, 6);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(2048);
  Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, far: 25 });
  sun.shadow.bias = -0.0004;
  scene.add(new THREE.HemisphereLight(0xd6ebff, 0x5f8f35, 0.9), sun);
  if (ground) {
    const grass = mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshStandardMaterial({ color: 0x62b840, roughness: 1 }));
    grass.rotation.x = -Math.PI / 2;
    scene.add(grass);
  }
}

type Player = Awaited<ReturnType<typeof makePlayer>>;
type Act = (t: number) => void;

const player = (view: "body" | "face", change: (who: Player, stage: Stage) => void | Act | Promise<void | Act>, { skin = "alex", ...opts }: { skin?: string; face?: string } = {}): Scene["build"] => async (stage) => {
  meadow(stage);
  const who = await makePlayer(await loadRig(RIG), skinOf(skin), opts);
  stage.scene.add(who.g);
  who.setPose(idlePose(0, 1));
  const act = await change(who, stage);
  if (view === "face") look(stage.camera, [0.25, 1.68, 1.75], [0, 1.6, 0], 30);
  else look(stage.camera, [1.1, 1.5, 4.4], [0, 0.98, 0], 32);
  return eachTime(stage, (t) => {
    act?.(t);
    who.g.updateMatrixWorld(true);
  });
};

/** A drawn face on a blank Alex head, flat. */
function flatFace(face: ReturnType<typeof resolveFace>): Scene["build"] {
  return () => {
    const sheet = document.createElement("canvas");
    [sheet.width, sheet.height] = [720, 450];
    const pen = sheet.getContext("2d")!;
    pen.fillStyle = "#1d1e22";
    pen.fillRect(0, 0, 720, 450);
    const pixel = 330 / 8;
    pen.setTransform(pixel, 0, 0, pixel, 195, 60);
    pen.fillStyle = REF_ALEX.skin.tones.skin;
    pen.fillRect(0, 0, 8, 8);
    pen.fillStyle = REF_ALEX.skin.tones.hair;
    for (const [y, wide] of [[0, 8], [1, 8], [2, 3], [3, 2]] as const) pen.fillRect(0, y, wide, 1);
    drawToonFace(pen, face, TOON);
    drawToonMarks(pen, face, TOON);
    return () => sheet;
  };
}

const MOBS = [
  "creeper", "zombie", "skeleton", "spider", "enderman", "cow", "pig", "sheep", "chicken", "wolf", "cat", "fox", "horse", "villager", "iron_golem",
  "bee", "axolotl", "blaze", "ghast", "slime", "phantom", "warden", "ender_dragon", "squid", "turtle", "camel", "allay", "sniffer", "breeze", "strider",
];
const BLOCKS = ["grass_block", "oak_log", "oak_leaves", "stone", "glass", "chest", "furnace", "torch", "lantern", "oak_stairs", "oak_door", "campfire", "redstone_wire", "bookshelf", "tnt"];
const ITEMS = ["diamond_sword", "bow", "apple", "bucket", "compass", "shield", "oak_planks", "potion"];
const PACK = (props.list("assets/gohans/blockstates") as string[]).map((file) => file.replace(".json", ""));
const SKY_TIMES = { noon: 6000, sunset: 12_600, midnight: 18_000 } as const;

const alone = (make: () => Promise<THREE.Object3D>, from: V3 = [0.7, 0.5, 0.9]): Scene["build"] => async (stage) => {
  meadow(stage, false);
  const object = shadowed(await make());
  stage.scene.add(object);
  frameOn(stage.camera, object, 1.1, from);
};

const flat = (material: THREE.Material, y = 0) => {
  const made = mesh(new THREE.PlaneGeometry(40, 40), material, [0, y, 0]);
  made.rotation.x = -Math.PI / 2;
  return made;
};

export const scenes: Scene[] = [
  ...each(Object.keys(GESTURES), (id) =>
    actor("player")(`gesture/${id}`, ["GESTURES", "makePlayer", "loadRig", "arm", "leg", "squat"], player("body", (who) => (t) => void who.setPose((GESTURES as unknown as Record<string, (t: number) => object>)[id]!(t))), [0.3, 0.8]),
  ),
  actor("player")("walk", ["walkPose", "gaitOf", "makePlayer"], player("body", (who) => (t) => void who.setPose(walkPose(t * 4.3, 4.3))), [0.1, 0.35]),
  actor("player")("idle", ["idlePose", "makePlayer"], player("body", (who) => (t) => void who.setPose(idlePose(t, 2))), [0, 1.2]),
  actor("player")("reach-and-step", ["makePlayer", "blendPose"], player("body", (who) => {
    who.g.updateMatrixWorld(true);
    who.setPose({ ...idlePose(0, 1), ...who.armTo("R", v(-0.3, 1.5, 0.7), [-0.6, -1, -0.2]), head: who.headTo(v(1, 1.2, 2)) });
  })),
  ...each(Object.keys(MOODS), (id) => actor("player")(`mood/${id}`, ["MOODS", "makePlayer", "faceFrame"], player("face", (who) => void who.face((MOODS as Record<string, object>)[id]!, [0, 0, 0], 0, [0, 0])))),
  ...FACES.map(({ id }: { id: string }) => actor("player")(`face/${id}`, ["FACES", "makePlayer"], player("face", () => {}, { face: id }))),
  actor("player")("hurt", ["makePlayer", "skinShading"], player("body", (who) => void who.red(true))),
  actor("equipment")("armor", ["loadWornArmor", "registerArmorArchive"], player("body", async (who) => {
    const armor = await loadWornArmor(who, { helmet: "iron", chestplate: "iron", leggings: "iron", boots: "iron" } as never);
    return (t) => armor.draw(t);
  })),
  actor("equipment")("view-arms", ["loadViewArms", "mc-assets/first-person#createFirstPersonHands"], async (stage) => {
    meadow(stage);
    look(stage.camera, [0, 1.6, 4], [0, 1.2, 0]);
    const arms = await loadViewArms(skinOf("steve"));
    const hands = createFirstPersonHands();
    hands.scene.add(new THREE.HemisphereLight(0xffffff, 0x888888, 2.4));
    return (swing) => {
      stage.renderer.render(stage.scene, stage.camera);
      hands.update({ right: { model: arms.right, arm: true, swing } });
      hands.render(stage.renderer as never, stage.width / stage.height);
    };
  }, [0, 0.4]),
  game("first-person")("held-item", ["createFirstPersonHands"], async (stage) => {
    meadow(stage);
    look(stage.camera, [0, 1.6, 4], [0, 1.2, 0]);
    const model = await itemModel(await sources(), "diamond_sword", 1, { display: "firstperson_righthand" as never });
    const hands = createFirstPersonHands();
    hands.scene.add(new THREE.HemisphereLight(0xffffff, 0x888888, 2.4));
    return (swing) => {
      stage.renderer.render(stage.scene, stage.camera);
      hands.update({ right: { model, swing } });
      hands.render(stage.renderer as never, stage.width / stage.height);
    };
  }, [0, 0.4]),
  actor("skin-paint")("suit", ["paint", "torso", "arms", "legs", "jacket", "tie", "belt", "shade", "facesOf"], async (stage) => {
    const sheet = document.createElement("canvas");
    sheet.width = sheet.height = 64;
    const g = sheet.getContext("2d")!;
    const skin = { g, k: 1, tone: { skin: "#d9a27c" } };
    torso(skin, "#e8e8e4", belt(tie("#8f2d2d", "#d8b04a")) as never);
    arms(skin, "#e8e8e4", 9, "#d9a27c");
    legs(skin, { pants: "#2c3444", sole: "#111111", shoe: "#3a2618", knee: "#394359" });
    jacket(skin, { color: "#2c3444", badge: "#d8b04a" });
    const map = new THREE.CanvasTexture(sheet);
    map.magFilter = THREE.NearestFilter;
    map.colorSpace = THREE.SRGBColorSpace;
    pinned(stage, map);
  }),
  ...each(MOBS, (name) =>
    actor("mob")(name, ["loadMob"], async (stage) => {
      meadow(stage);
      const mob = await loadMob(name);
      const turned = new THREE.Group().add(mob.g);
      turned.rotation.y = Math.PI;
      stage.scene.add(turned);
      frameOn(stage.camera, turned, 1.05, [0.65, 0.3, 0.9]);
    }),
  ),

  ...each(Object.keys(EXPRESSIONS), (name) => actor("toon-face")(`expression/${name}`, ["EXPRESSIONS", "drawToonFace", "drawToonMarks", "resolveFace", "TOON"], flatFace(resolveFace(name)))),
  ...each(Object.keys(FEELINGS), (name) => actor("toon-face")(`feeling/${name}`, ["FEELINGS", "feel", "INTENSITY"], flatFace(feel(name, 1)))),
  ...each(Object.keys(TOON.marks), (name) => actor("toon-face")(`mark/${name}`, ["drawToonMarks", "TOON"], flatFace(resolveFace({ from: "neutral", extras: { [name]: 1 } } as never)))),
  actor("toon-face")("talking", ["talk", "mix", "withBlink", "blendFace"], flatFace(talk(resolveFace("smile"), [0.6, 0.7, 0.5, 0.4]))),
  ...(["smile", "angry", "shocked"] as const).map((name) =>
    actor("toon-face")(`worn/${name}`, ["wearToonFace", "prepareSkin", "colorsFromSkin", "REF_ALEX", "toonStyle"], player("face", (who) => {
      const wear = wearToonFace(who, REF_ALEX);
      wear.set(resolveFace(name));
    })),
  ),

  ...each(BLOCKS, (id) => game("model")(`block/${id}`, ["blockModel", "loadBmr", "blockTexture"], alone(async () => blockModel(await sources(), id)))),
  ...each(ITEMS, (id) => game("model")(`item/${id}`, ["itemModel"], alone(async () => itemModel(await sources(), id, 1), [0.3, 0.2, 1]))),
  ...each(PACK, (id) => game("pack")(`block/${id}`, ["props", "packOf", "mc-assets/model#blockModel"], alone(async () => blockModel(await sources(), `gohans:${id}`)))),
  game("model")("texture", ["texture", "texturePath"], async (stage) => pinned(stage, await texture(await sources(), "block/diamond_ore"))),
  game("model")("animated-texture", ["animatedTexture"], async (stage) => {
    const moving = await animatedTexture(await sources(), "block/magma");
    return (t) => {
      stage.scene.clear();
      pinned(stage, moving.frames[moving.frameAt(t)]!);
      stage.renderer.render(stage.scene, stage.camera);
    };
  }, [0, 1.6]),
  game("mining")("cracks", ["createBlockCracks", "decalUv", "DESTROY_STAGES"], async (stage) => {
    meadow(stage, false);
    const files = await sources();
    const cracks = await createBlockCracks(files);
    const row = new THREE.Group();
    for (const [i, crackStage] of [1, 4, 9].entries()) {
      const block = await blockModel(files, "stone");
      block.position.x = (i - 1) * 1.4;
      row.add(block);
      block.updateMatrixWorld(true);
      cracks.attach(block).set(crackStage);
    }
    stage.scene.add(row);
    frameOn(stage.camera, row, 1, [0.25, 0.35, 1]);
  }),
  game("recipes")("insert", ["createRecipeInsert", "readRecipe", "parseRecipe"], async (stage) => {
    const made = await createRecipeInsert(await sources(), "crafting_table", { revealAt: 0.5 });
    stage.scene.background = new THREE.Color(0x3b4252);
    stage.scene.add(made.group, new THREE.AmbientLight(0xffffff, 2));
    frameOn(stage.camera, made.group, 1.2, [0, 0, 1]);
    return eachTime(stage, (t) => made.draw(t));
  }, [0, 1]),

  game("environment")("water", ["createMinecraftWater", "biomeEnvironment"], async (stage) => {
    meadow(stage, false);
    const water = await createMinecraftWater(await sources(), { size: 30 });
    stage.scene.add(water.mesh, flat(plain(0x9c8a5a), -1.2));
    look(stage.camera, [0, 2.4, 6], [0, 0, 0], 50);
    return eachTime(stage, (t) => water.update(t));
  }, [0, 0.8]),
  game("environment")("lava", ["createMinecraftLava"], async (stage) => {
    meadow(stage, false);
    const lava = await createMinecraftLava(await sources(), { size: 30 });
    stage.scene.add(lava.mesh);
    look(stage.camera, [0, 2.4, 6], [0, 0, 0], 50);
    return eachTime(stage, (t) => lava.update(t));
  }, [0, 0.8]),
  game("environment")("clouds", ["createMinecraftClouds", "cloudImage", "dayTimeline", "timeline"], async (stage) => {
    meadow(stage);
    const clouds = await createMinecraftClouds(await sources(), { altitude: 40, daytime: 6000 });
    stage.scene.add(clouds.mesh);
    look(stage.camera, [0, 1.7, 0], [0, 12, -30], 60);
    stage.camera.far = 2000;
    return eachTime(stage, (t) => {
      clouds.follow(stage.camera);
      clouds.update(t);
    });
  }, [0, 20]),
  ...(Object.keys(SKY_TIMES) as (keyof typeof SKY_TIMES)[]).map((id) =>
    game("sky")(id, ["createMinecraftSky", "useVanillaFog", "skyState", "vanillaStars", "fogColorFacing", "lightmap", "MOON_PHASES"], async (stage) => {
      const sky = await createMinecraftSky(await sources(), { biome: "plains", time: SKY_TIMES[id], horizon: 0 });
      const ground = new THREE.Group().add(flat(plain(0x62b840)), mesh(new THREE.BoxGeometry(1, 1, 1), plain(0xb07a4a), [0, 0.5, -4]));
      useVanillaFog(ground, sky);
      stage.scene.add(sky.group, ground, new THREE.HemisphereLight(0xffffff, 0x445533, id === "midnight" ? 0.6 : 2));
      look(stage.camera, [0, 1.6, 0], id === "noon" ? [0, 8, -8] : id === "sunset" ? [-8, 2.6, 0] : [3, 9, -4], 70);
      stage.camera.far = 2000;
      return eachTime(stage, () => sky.follow(stage.camera));
    }),
  ),
  ...(["rain", "snow"] as const).map((kind) =>
    game("weather")(kind, ["createMinecraftWeather", "weatherColumns", "columnQuad", "precipitationAt"], async (stage) => {
      meadow(stage);
      stage.scene.background = new THREE.Color(0x5b6a78);
      const weather = await createMinecraftWeather(await sources(), { biome: kind === "rain" ? "plains" : "snowy_plains", height: 0, rain: 1 });
      stage.scene.add(weather.group);
      look(stage.camera, [0, 1.7, 5], [0, 1.6, 0], 60);
      return eachTime(stage, (t) => weather.update(t, stage.camera));
    }, [0.5, 1.2]),
  ),
  ...each(PARTICLE_TYPES, (type) =>
    game("particles")(`type/${type}`, ["createMinecraftParticles", "createParticleSimulation", "PARTICLE_TYPES"], particles((show) => {
      for (let i = 0; i < 14; i++) show.add(type as ParticleType, i * 0.03, [((i % 5) - 2) * 0.35, 0.5 + (i % 3) * 0.35, ((i % 4) - 1.5) * 0.3], [((i % 3) - 1) * 0.05, 0.08, 0], { sprite: "block/stone", color: [0.9, 0.35, 0.25], value: 0.5 });
    }), [0.45]),
  ),
  ...entriesOf<(show: Show) => void>({
    "block-break": (show) => show.blockBreak(0, "stone", [0, 0.5, 0]),
    explosion: (show) => show.explosion(0, [0, 1, 0], { radius: 2 }),
    hearts: (show) => show.hearts(0, mobBox("wolf", [0, 0, 0])),
    death: (show) => show.mobDeath(0, mobBox("zombie", [0, 0, 0])),
    crit: (show) => show.crit(0, mobBox("zombie", [0, 0, 0])),
    totem: (show) => show.totem(0, mobBox("player", [0, 0, 0])),
    firework: (show) => show.firework(0, [0, 1.4, 0], [{ shape: "large_ball", colors: [0xeb8844, 0x6689d3], trail: true, twinkle: false } as never]),
    campfire: (show) => show.campfire(0, 3, [0, 0, 0]),
    torch: (show) => show.torch(0, 3, [0, 0, 0]),
  }).map(([id, play]) => game("particles")(`event/${id}`, ["createMinecraftParticles", "PARTICLE_EVENTS", "FIREWORK_COLORS", "MOB_SIZES", "mob"], particles(play), id === "campfire" || id === "torch" ? [2.4] : [0.15, 0.5])),

  game("entity-effects")("experience-orb", ["createExperienceOrb"], async (stage) => {
    meadow(stage);
    const orb = await createExperienceOrb(await sources(), 73);
    orb.group.position.y = 0.5;
    stage.scene.add(orb.group);
    look(stage.camera, [0, 0.7, 1.6], [0, 0.5, 0]);
    return eachTime(stage, (t) => orb.update(t));
  }, [0, 0.4]),
  game("entity-effects")("lightning", ["createLightning"], (stage) => {
    meadow(stage);
    stage.scene.background = new THREE.Color(0x1b2430);
    const bolt = createLightning([0, 40, -20], [0, 0, -20], { width: 0.6, seed: 3 });
    stage.scene.add(bolt.mesh);
    look(stage.camera, [0, 2, 10], [0, 12, -20], 60);
    return eachTime(stage, (t) => void bolt.update(t));
  }),
  ...entriesOf({ water: { underwater: true }, fire: { onFire: true }, lava: { inLava: true }, block: { inBlock: "stone" } }).map(([id, state]) =>
    game("screen-effects")(id, ["createScreenEffects", "waterOverlay", "fireQuads", "placeOnCamera", "hudFov"], async (stage) => {
      meadow(stage);
      stage.scene.add(mesh(new THREE.BoxGeometry(1, 1, 1), plain(0xb07a4a), [0, 0.5, 0]));
      look(stage.camera, [1, 1.5, 3.4], [0, 0.6, 0], 60);
      const over = await createScreenEffects(await sources());
      await over.ready("stone");
      stage.scene.add(stage.camera, over.group);
      return eachTime(stage, (t) => {
        stage.camera.updateMatrixWorld();
        over.update(t, stage.camera, state);
      });
    }, [0.2]),
  ),

  game("placed")("blocks-and-mob", ["makePlaced", "poseAt", "clipAt", "travelled"], async (stage) => {
    meadow(stage);
    const at = (x: number, z: number) => [{ t: 0, at: [x, 0, z], yaw: 0, scale: 1 }];
    const placed = await makePlaced(stage.scene, await sources(), { placed: { chest: { what: "block:chest", keys: at(-1, 0) }, lamp: { what: "block:lantern", keys: at(0, 0.6) }, pig: { what: "mob:pig", keys: at(1.2, 0) } } });
    look(stage.camera, [1, 1.8, 4.4], [0, 0.5, 0]);
    return eachTime(stage, (t) => placed.draw(t));
  }, [0, 0.6]),
  game("variants")("computers", ["buildVariants", "asVariant"], async (stage) => {
    meadow(stage, false);
    const holder = new THREE.Group();
    const [desk] = await buildVariants([{ id: "computer", title: "Computer", pos: [0, 0, 0], options: [{ id: "computer_beige", title: "beige" }, { id: "computer_black", title: "black" }] }], await sources(), (object: THREE.Object3D) => holder.add(object), () => [], undefined);
    stage.scene.add(holder);
    frameOn(stage.camera, holder, 1.1);
    return eachTime(stage, (t) => desk.set(t ? "computer_black" : "computer_beige"));
  }, [0, 1]),
  game("gamefont")("print", ["loadFont"], async () => {
    const font = await loadFont();
    const sheet = document.createElement("canvas");
    [sheet.width, sheet.height] = [720, 450];
    const pen = sheet.getContext("2d")!;
    pen.fillStyle = "#20252b";
    pen.fillRect(0, 0, 720, 450);
    pen.imageSmoothingEnabled = false;
    font.print(pen, font.tinted("#ffd75e"), "Golden 0123", 40, 80, 8);
    font.print(pen, font.tinted("#8fd0ff"), "AaBbCc !?,.;:", 40, 240, 6);
    return () => sheet;
  }),
  game("ink")("sheets", ["printProps"], async (stage) => {
    meadow(stage);
    const paper = plain(0xf2eee2);
    const page = (x: number) => new THREE.Group().add(mesh(new THREE.BoxGeometry(0.6, 0.01, 0.8), paper, [x, 0.2, 0]));
    const sheets = [page(-0.7), page(0)];
    const scrap = page(0.7);
    stage.scene.add(...sheets, scrap);
    printProps(await loadFont(), { sheets, scrap, folders: [], pages: [{ title: "REPORT", lines: ["line one", "line two"] }, { title: "NOTES", lines: ["call at 9"] }], note: { lines: ["buy milk"] } });
    look(stage.camera, [0, 2, 1.1], [0, 0.2, 0]);
  }),
  ...(["blue", "green", "red", "amber"] as const).map((phosphor) =>
    game("screen")(phosphor, ["buildScreen"], async (stage) => {
      stage.scene.background = new THREE.Color(0x0c0f12);
      stage.scene.add(new THREE.HemisphereLight(0x8899aa, 0x222222, 0.8), flat(plain(0x555555)));
      const screen = buildScreen(await loadFont(), { at: [0, 0, 0], facing: "south", phosphor, power: () => 2, keys: () => ({ on: 0, lines: ["READY", "TIME {clock}", "> "], clock: { from: 300, at: 0 } }) });
      stage.scene.add(screen.glass, screen.glow);
      frameOn(stage.camera, screen.glass, 1.1, [0.15, 0.05, 1]);
      return eachTime(stage, (t) => screen.draw(t));
    }, [0.2]),
  ),
  game("world")("structure", ["createMinecraftSet"], async (stage) => {
    meadow(stage);
    const file = await fetch(`mcasset/1.21.11/data/minecraft/structure/village/plains/houses/plains_medium_house_1.nbt`);
    const set = await createMinecraftSet(await sources(), new Uint8Array(await file.arrayBuffer()) as never);
    if (!set) throw new Error("createMinecraftSet built nothing");
    stage.scene.add(shadowed(set.group));
    frameOn(stage.camera, set.group, 1.05, [0.8, 0.5, 0.9]);
    return eachTime(stage, (t) => void set.draw(t));
  }),
];

type Show = Awaited<ReturnType<typeof createMinecraftParticles>>;

function particles(play: (show: Show) => void): Scene["build"] {
  return async (stage) => {
    meadow(stage);
    stage.scene.background = new THREE.Color(0x45586b);
    const show = createMinecraftParticles(await sources(), { ground: 0, seed: 5 });
    play(show);
    stage.scene.add(show.group);
    look(stage.camera, [0, 1.5, 4], [0, 1, 0]);
    await show.ready;
    return eachTime(stage, (t) => {
      stage.camera.updateMatrixWorld();
      show.update(t, stage.camera);
    });
  };
}

function entriesOf<T>(table: Record<string, T>): [string, T][] {
  return Object.entries(table);
}
