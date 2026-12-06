import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";

import { readZipCatalog, readZipMembers } from "../../packages/mc-assets/src/catalog";
import { type BiomeEnvironment, biomeEnvironment } from "../../packages/mc-assets/src/environment";
import {
  PARTICLE_EVENTS,
  PARTICLE_TYPES,
  type ParticleType,
} from "../../packages/mc-assets/src/particles";
import type { Entry } from "../find";

const particleOptions: Partial<Record<ParticleType, { args: string; about: string }>> = {
  block: {
    args: ', [0.05, 0.1, 0], { sprite: "block/stone" }',
    about: "Single textured block chip or mining debris.",
  },
  item: {
    args: ', [0.05, 0.1, 0], { sprite: "item/apple" }',
    about: "Single textured item crumb, such as a bite of food.",
  },
  dust: {
    args: ", [0, 0, 0], { color: [1, 0, 0], value: 1 }",
    about: "Redstone dust with an RGB color and size multiplier.",
  },
  note: {
    args: ", [0, 0, 0], { value: 6 / 24 }",
    about: "A colored musical note. Use the note block's note divided by 24 for its hue.",
  },
  enchant: {
    args: ", [-1, 1, 0]",
    about:
      "Enchanting table glyph. Position is its destination and the vector is its starting offset.",
  },
  portal: {
    args: ", [0.2, 0.1, 0]",
    about: "Purple Nether portal spark that travels toward its origin.",
  },
  entity_effect: {
    args: ", [0, 0, 0], { color: [0.5, 0.25, 1], value: 0.8 }",
    about: "Potion or status spiral with RGB color and opacity.",
  },
  tinted_leaves: {
    args: ", [0, 0, 0], { color: [0.36, 0.65, 0.26] }",
    about: "Falling leaves tinted by the authored foliage color.",
  },
  sonic_boom: { args: "", about: "Warden sonic attack shockwave." },
};

const particleDescriptions: Partial<Record<ParticleType, string>> = {
  poof: "Small white puff used in mob disappearance and death.",
  smoke: "Dark smoke puff from combustion, torches and furnaces.",
  large_smoke: "A larger dark smoke puff for heavy combustion.",
  white_smoke: "Light smoke rising where hot lava meets water.",
  cloud: "Soft expanding white cloud or vapor puff.",
  sneeze: "Pale green spray from a panda sneeze.",
  explosion: "A single expanding explosion sprite.",
  explosion_emitter: "Invisible timed emitter that spawns a cluster of explosion sprites.",
  flame: "Orange torch flame that brightens as it ages.",
  small_flame: "Small orange candle flame.",
  soul_fire_flame: "Blue flame from soul fire and soul torches.",
  copper_fire_flame: "Green flame from copper fire and copper torches.",
  lava: "Bright orange ember rising out of lava before it falls back.",
  heart: "Red heart drifting up from an animal or mob.",
  angry_villager: "Gray anger symbol above a villager after rejection or a hit.",
  happy_villager: "Green sparkle from villager approval or using bone meal.",
  composter: "Green composting fleck.",
  crit: "Star-shaped critical hit fleck.",
  enchanted_hit: "Cool-colored enchanted critical hit fleck.",
  damage_indicator: "Dark heart indicating a damaging melee strike.",
  sweep_attack: "Brief white sword swipe arc.",
  splash: "Water splash droplet.",
  rain: "Blue droplet for rain hitting the ground.",
  bubble: "Small underwater bubble rising to the surface.",
  bubble_pop: "A bubble opening at the surface.",
  effect: "Generic spell and potion swirl.",
  instant_effect: "Bright swirl from an instant potion effect.",
  witch: "Purple witch magic swirl.",
  totem_of_undying: "Green and gold spark from a Totem of Undying.",
  end_rod: "Glowing white spark from an end rod.",
  firework: "One glowing spark with a short falling trail motion.",
  flash: "Short translucent burst at a firework's center.",
  snowflake: "A drifting flake used in snowy or powder-snow effects.",
  campfire_cosy_smoke: "Tall diffuse smoke puff from a campfire.",
  campfire_signal_smoke: "Higher-rising campfire smoke for a signal fire.",
  cherry_leaves: "Falling pink petal from cherry foliage.",
  pale_oak_leaves: "Falling pale oak leaf.",
  dripping_water: "Water droplet hanging under a block before release.",
  falling_water: "Released water droplet falling away from a ceiling.",
  dripping_lava: "Molten droplet hanging under a block before release.",
  falling_lava: "Released lava droplet that can leave a landing spot.",
  landing_lava: "Brief orange lava spot where a droplet lands.",
  dripping_dripstone_water: "Water hanging from pointed dripstone.",
  falling_dripstone_water: "Released dripstone water droplet.",
  dripping_dripstone_lava: "Lava hanging from pointed dripstone.",
  falling_dripstone_lava: "Released dripstone lava droplet.",
  dripping_honey: "Slow amber honey drop hanging under a bee nest or hive.",
  falling_honey: "Sticky amber drop descending from a bee nest or hive.",
  landing_honey: "Amber spot where a honey drop lands.",
  dripping_obsidian_tear: "Glowing purple tear gathering under crying obsidian.",
  falling_obsidian_tear: "Glowing purple tear released from crying obsidian.",
  landing_obsidian_tear: "Purple spot at the impact of a crying obsidian tear.",
  falling_nectar: "Small pale nectar drop from a bee.",
  falling_spore_blossom: "Spore drifting down directly beneath a spore blossom.",
  underwater: "Ambient suspended speck for underwater shots.",
  crimson_spore: "Ambient red spore from the Crimson Forest.",
  warped_spore: "Ambient cyan spore from the Warped Forest.",
  spore_blossom_air: "Ambient spore floating around a spore blossom.",
  ash: "Floating gray ash from the Basalt Deltas.",
  white_ash: "Pale ash drifting through a Soul Sand Valley.",
  squid_ink: "Dark ink puff released by a squid.",
  glow_squid_ink: "Luminous ink puff released by a glow squid.",
  dragon_breath: "Purple cloud for Ender Dragon breath.",
  glow: "Small green-white sparkle around a glow squid.",
  electric_spark: "Bright electric spark from a lightning rod or copper.",
  scrape: "Pale green fleck from scraping oxidation off copper.",
  wax_on: "Warm spark from waxing a copper block.",
  wax_off: "Pale spark from scraping wax off copper.",
};

const entity = 'mob("zombie", [0.5, 0, 0.5])';
const fireworks = '[{ shape: "large_ball", colors: [FIREWORK_COLORS.red], trail: true }]';
const eventExamples = {
  blockBreak: [
    'fx.blockBreak(1, "minecraft:stone", [0, 0, 0])',
    "Block destruction debris from the block's own sprite.",
  ],
  blockCrack: [
    'fx.blockCrack(1, 1.6, "minecraft:stone", [0, 0, 0], "north")',
    "Chips emitted repeatedly from a mined face. Use mc-assets/mining for the crack overlay.",
  ],
  mobDeath: [`fx.mobDeath(1, ${entity})`, "Death smoke from an entity's bounding box.", "mob"],
  explosion: [
    "fx.explosion(1, [0.5, 1, 0.5], { radius: 4 })",
    "TNT explosion cloud, flash and debris. Use radius 3 for a creeper.",
  ],
  hearts: [`fx.hearts(1, ${entity})`, "Hearts around a mob for breeding or taming.", "mob"],
  villager: [
    'fx.villager(1, mob("villager", [0.5, 0, 0.5]), "happy")',
    "Happy or angry villager reaction.",
    "mob",
  ],
  crit: [
    `fx.crit(1, ${entity})`,
    "Melee critical-hit burst. Set magic: true for an enchanted hit.",
    "mob",
  ],
  damage: [
    `fx.damage(1, ${entity}, 6)`,
    "Damage indicator hearts for a hit that took health.",
    "mob",
  ],
  totem: [`fx.totem(1, ${entity})`, "Totem of Undying activation burst.", "mob"],
  waterSplash: [
    `fx.waterSplash(1, { ...${entity}, velocity: [0, -0.3, 0] }, 0.9)`,
    "Surface splashes on water entry. Give the actor's velocity and surface height.",
    "mob",
  ],
  firework: [
    `fx.firework(1, [0.5, 4, 0.5], ${fireworks})`,
    "Firework explosion at a scripted point. Choose shape, colors, trail and twinkle.",
    "FIREWORK_COLORS",
  ],
  rocket: [
    `fx.rocket(1, [0.5, 0, 0.5], ${fireworks}, { flight: 1 })`,
    "A firework launches, leaves a trail and bursts after its flight time.",
    "FIREWORK_COLORS",
  ],
  torch: [
    "fx.torch(1, 8, [0, 0, 0])",
    "Ongoing flame and smoke. For a wall torch, pass its facing.",
  ],
  campfire: [
    "fx.campfire(1, 8, [0, 0, 0], { signal: true })",
    "Ongoing campfire embers and smoke. Signal smoke rises higher.",
  ],
  lavaPool: [
    "fx.lavaPool(1, 8, [[0, 0, 0], [1, 0, 0]])",
    "Occasional embers above a list of lava block origins.",
  ],
} satisfies Record<keyof typeof PARTICLE_EVENTS, readonly [string, string, string?]>;

export function particleEntries(): Entry[] {
  const spawns = PARTICLE_TYPES.map((type): Entry => {
    const options = particleOptions[type];
    return {
      kind: "particle",
      cat: "spawn",
      id: `particle/${type}`,
      src: "minecraft",
      title: type.replaceAll("_", " "),
      about: options?.about ?? particleDescriptions[type] ?? "",
      data: { example: `fx.add("${type}", 1, [0.5, 1, 0.5]${options?.args ?? ""})` },
    };
  });
  const events = Object.entries(eventExamples).map(([name, [example, about, helper]]): Entry => {
    const title = name.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);
    return {
      kind: "particle",
      cat: "event",
      id: `particle/event/${title.replaceAll(" ", "-")}`,
      src: "minecraft",
      title,
      about,
      data: { example, helper },
    };
  });
  return [...spawns, ...events];
}

export function particleDetails(entry: Entry): string[] {
  const helper = entry.data?.helper;
  const imports =
    typeof helper === "string" ? `createMinecraftParticles, ${helper}` : "createMinecraftParticles";
  return [
    `setup: import { ${imports} } from "mc-assets/particles"; const fx = createMinecraftParticles(sources);`,
    `use: ${entry.data?.example}`,
    "load: await fx.ready(); scene.add(fx.group);",
    "draw: fx.update(t, camera) each frame; t and event times are scene seconds.",
  ];
}

const BIOME_PATH = /^data\/minecraft\/worldgen\/biome\/([a-z0-9_]+)\.json$/;
const dimensionName = (id: string) =>
  ({ overworld: "Overworld", the_nether: "The Nether", the_end: "The End" })[id] ?? id;
const weatherName = (env: BiomeEnvironment) =>
  !env.weather
    ? "weather disabled"
    : env.precipitation === "none"
      ? "dry, no precipitation"
      : env.precipitation;

export async function biomeEntries(file: string): Promise<Entry[]> {
  if (!existsSync(file)) return [];
  const bytes = await readFile(file);
  const buf = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const zip = readZipCatalog(buf);
  const ids = [...zip.keys()].flatMap((path) => BIOME_PATH.exec(path)?.[1] ?? []).sort();
  const renderer = { readFile: async (path: string) => readZipMembers(buf, zip, [path]).get(path) };
  const environments = await Promise.all(ids.map((id) => biomeEnvironment([], id, { renderer })));
  return environments.map((env, i) => ({
    kind: "biome",
    cat: env.dimension,
    id: `biome/${ids[i]}`,
    src: "minecraft",
    title: ids[i]!.replaceAll("_", " "),
    about: `${dimensionName(env.dimension)}; ${weatherName(env)}; sky ${env.skyColor}; water ${env.waterColor}`,
    data: { biome: env },
  }));
}

export function biomeDetails(env: BiomeEnvironment): string[] {
  const grass = env.tint.grass;
  const colormap = `vanilla colormap (temperature ${env.temperature}, downfall ${env.downfall})`;
  const grassColor = grass.combine
    ? `${colormap} blended with ${grass.tint}`
    : String(grass.tint ?? colormap);
  return [
    `dimension: ${dimensionName(env.dimension)} (${env.dimension}); weather: ${weatherName(env)}`,
    `sky: ${env.skyColor}; fog: ${env.fogColor}; water: ${env.waterColor}; grass: ${grassColor}`,
    'setup: import { biomeEnvironment } from "mc-assets/environment";',
    `use: const biome = await biomeEnvironment(sources, ${JSON.stringify(env.id)});`,
    'sky: import { createMinecraftSky } from "mc-assets/sky"; const sky = await createMinecraftSky(sources, { biome, time: 6000 });',
    "load: scene.add(sky.group); scene.fog = sky.fog;",
    "draw: sky.follow(camera) each frame. See bun run skills get core --ref film for fog and weather.",
    'tint (browser scene): pass biome.tint.grass to block-model-renderer createScene for grass blocks, or read its color with await getBiomeTint(sources, "grass", biome.tint.grass). The standalone Bun/Node import needs native renderer bindings.',
  ];
}
