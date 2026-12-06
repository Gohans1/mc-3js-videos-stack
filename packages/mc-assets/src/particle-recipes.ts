import {
  ageOnly,
  animated,
  animatedTick,
  ashSmoke,
  clampAge,
  fromAge,
  glide,
  move,
  moving,
  ramp32,
  randomFrame,
  type Recipe,
  remember,
  setPower,
  setRgb,
  setSize,
  smokeTick,
  still,
} from "./particle-motion";
import type { Particle, ParticleType, Rgb, Rng, Vec3 } from "./particles";

export type ExtraParticleType =
  | "dripping_water"
  | "falling_water"
  | "dripping_lava"
  | "falling_lava"
  | "landing_lava"
  | "dripping_dripstone_water"
  | "falling_dripstone_water"
  | "dripping_dripstone_lava"
  | "falling_dripstone_lava"
  | "dripping_honey"
  | "falling_honey"
  | "landing_honey"
  | "dripping_obsidian_tear"
  | "falling_obsidian_tear"
  | "landing_obsidian_tear"
  | "falling_nectar"
  | "falling_spore_blossom"
  | "underwater"
  | "crimson_spore"
  | "warped_spore"
  | "spore_blossom_air"
  | "ash"
  | "white_ash"
  | "enchant"
  | "sonic_boom"
  | "squid_ink"
  | "glow_squid_ink"
  | "dragon_breath"
  | "glow"
  | "electric_spark"
  | "scrape"
  | "wax_on"
  | "wax_off";

type DripPhase =
  | { phase: "hang"; delay: number; release: ParticleType; cooling?: boolean }
  | { phase: "fall"; life: number; land?: ParticleType; minRoll?: number }
  | { phase: "land"; life: number };

function drip(
  set: ParticleType,
  color: Rgb,
  phase: DripPhase,
  gravity: number,
  fluid?: "fluid" | "lava",
  glow?: Recipe["glow"],
): Recipe {
  return {
    set,
    layer: "opaque",
    glow,
    blockEmission: glow !== undefined,
    init: (p, pos) => {
      still(p, pos);
      setSize(p, 0.01, 0.01);
      [p.r, p.g, p.b] = color;
      p.gravity = gravity;
      if (phase.phase === "hang") p.lifetime = phase.delay;
      else {
        const offset = phase.phase === "fall" ? (phase.minRoll ?? 0.2) : 0.2;
        p.lifetime = Math.trunc(phase.life / (p.rng.nextFloat() * 0.8 + offset));
      }
      randomFrame(p);
    },
    tick: (p, sim) => {
      remember(p);
      if (phase.phase === "hang" && phase.cooling) {
        p.g = 16 / (p.age + 16);
        p.b = 4 / (p.age + 8);
      }
      if (p.age++ >= p.lifetime) {
        p.removed = true;
        if (phase.phase === "hang") sim.spawn(phase.release, [p.x, p.y, p.z]);
        return;
      }
      p.yd -= p.gravity;
      move(p, p.xd, p.yd, p.zd, sim.world);
      if (phase.phase === "fall" && p.onGround) {
        p.removed = true;
        if (phase.land) sim.spawn(phase.land, [p.x, p.y, p.z]);
        return;
      }
      const friction = phase.phase === "hang" ? 0.02 * 0.98 : 0.98;
      p.xd *= friction;
      p.yd *= friction;
      p.zd *= friction;
      const y = Math.floor(p.y);
      const height = fluid ? (sim.world[fluid]?.(Math.floor(p.x), y, Math.floor(p.z)) ?? 0) : 0;
      if (p.y < y + height) p.removed = true;
    },
  };
}

const WATER_DRIP: Rgb = [0.2, 0.3, 1];
const WHITE_DRIP: Rgb = [1, 1, 1];
const LAVA_DRIP: Rgb = [1, 2 / 7, 1 / 12];
const OBSIDIAN_TEAR: Rgb = [0.51171875, 0.03125, 0.890625];
const SPORE_BLOSSOM: Rgb = [0.32, 0.5, 0.22];
const fullLight = () => 1;

function suspended(p: Particle, [x, y, z]: Vec3, color: Rgb, velocity?: Vec3) {
  if (velocity) moving(p, [x, y - 0.125, z], velocity);
  else still(p, [x, y - 0.125, z]);
  setSize(p, 0.01, 0.01);
  [p.r, p.g, p.b] = color;
  p.quadSize *= p.rng.nextFloat() * 0.6 + (velocity ? 0.6 : 0.2);
  p.lifetime = Math.trunc(16 / (p.rng.nextFloat() * 0.8 + 0.2));
  p.friction = 1;
  p.hasPhysics = false;
  randomFrame(p);
}

function glowParticle(p: Particle, pos: Vec3, vel: Vec3) {
  moving(p, pos, vel);
  p.friction = 0.96;
  p.speedUp = true;
  p.hasPhysics = false;
  p.quadSize *= 0.75;
}

function spark(
  set: ParticleType,
  color: Rgb | ((rng: Rng) => Rgb),
  speed: Vec3,
  minLife: number,
  lifeRange: number,
): Recipe {
  return {
    set,
    layer: "opaque",
    init: (p, pos, vel) => {
      glowParticle(p, pos, [0, 0, 0]);
      [p.r, p.g, p.b] = typeof color === "function" ? color(p.rng) : color;
      [p.xd, p.yd, p.zd] = [vel[0] * speed[0], vel[1] * speed[1], vel[2] * speed[2]];
      p.lifetime = minLife + p.rng.nextInt(lifeRange);
      fromAge(p);
    },
    tick: smokeTick,
    glow: clampAge,
    blockEmission: true,
  };
}

function ink(set: ParticleType, color: number): Recipe {
  return {
    set,
    layer: "translucent",
    init: (p, pos, vel) => {
      animated(p, pos, 0);
      setRgb(p, color);
      [p.xd, p.yd, p.zd] = vel;
      p.quadSize = 0.5;
      p.lifetime = Math.trunc(6 / (p.rng.nextFloat() * 0.8 + 0.2));
      p.friction = 0.92;
      p.hasPhysics = false;
      fromAge(p);
    },
    tick: (p, sim) => {
      animatedTick(p, sim);
      if (p.removed) return;
      const [x, y, z] = [Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)];
      const { ground, solid, fluid, lava } = sim.world;
      if (
        !(ground !== undefined && y < ground) &&
        !solid?.(x, y, z) &&
        !fluid?.(x, y, z) &&
        !lava?.(x, y, z)
      )
        p.yd -= 0.0074;
    },
    glow: fullLight,
  };
}

export const EXTRA_PARTICLE_RECIPES: Record<ExtraParticleType, Recipe> = {
  dripping_water: drip(
    "dripping_water",
    WATER_DRIP,
    { phase: "hang", delay: 40, release: "falling_water" },
    0.0012,
    "fluid",
  ),
  falling_water: drip(
    "falling_water",
    WATER_DRIP,
    { phase: "fall", life: 64, land: "splash" },
    0.06,
    "fluid",
  ),
  dripping_lava: drip(
    "dripping_lava",
    WHITE_DRIP,
    { phase: "hang", delay: 40, release: "falling_lava", cooling: true },
    0.0012,
    "lava",
  ),
  falling_lava: drip(
    "falling_lava",
    LAVA_DRIP,
    { phase: "fall", life: 64, land: "landing_lava" },
    0.06,
    "lava",
  ),
  landing_lava: drip("landing_lava", LAVA_DRIP, { phase: "land", life: 16 }, 0.06, "lava"),
  dripping_dripstone_water: drip(
    "dripping_dripstone_water",
    WATER_DRIP,
    { phase: "hang", delay: 40, release: "falling_dripstone_water" },
    0.0012,
    "fluid",
  ),
  falling_dripstone_water: drip(
    "falling_dripstone_water",
    WATER_DRIP,
    { phase: "fall", life: 64, land: "splash" },
    0.06,
    "fluid",
  ),
  dripping_dripstone_lava: drip(
    "dripping_dripstone_lava",
    WHITE_DRIP,
    { phase: "hang", delay: 40, release: "falling_dripstone_lava", cooling: true },
    0.0012,
    "lava",
  ),
  falling_dripstone_lava: drip(
    "falling_dripstone_lava",
    LAVA_DRIP,
    { phase: "fall", life: 64, land: "landing_lava" },
    0.06,
    "lava",
  ),
  dripping_honey: drip(
    "dripping_honey",
    [0.622, 0.508, 0.082],
    { phase: "hang", delay: 100, release: "falling_honey" },
    0.000012,
  ),
  falling_honey: drip(
    "falling_honey",
    [0.582, 0.448, 0.082],
    { phase: "fall", life: 64, land: "landing_honey" },
    0.01,
  ),
  landing_honey: drip("landing_honey", [0.522, 0.408, 0.082], { phase: "land", life: 128 }, 0.06),
  dripping_obsidian_tear: drip(
    "dripping_obsidian_tear",
    OBSIDIAN_TEAR,
    { phase: "hang", delay: 100, release: "falling_obsidian_tear" },
    0.000012,
    undefined,
    fullLight,
  ),
  falling_obsidian_tear: drip(
    "falling_obsidian_tear",
    OBSIDIAN_TEAR,
    { phase: "fall", life: 64, land: "landing_obsidian_tear" },
    0.01,
    undefined,
    fullLight,
  ),
  landing_obsidian_tear: drip(
    "landing_obsidian_tear",
    OBSIDIAN_TEAR,
    { phase: "land", life: 28 },
    0.06,
    undefined,
    fullLight,
  ),
  falling_nectar: drip("falling_nectar", [0.92, 0.782, 0.72], { phase: "fall", life: 16 }, 0.007),
  falling_spore_blossom: drip(
    "falling_spore_blossom",
    SPORE_BLOSSOM,
    { phase: "fall", life: 64, minRoll: 0.1 },
    0.005,
  ),
  underwater: {
    set: "underwater",
    layer: "opaque",
    init: (p, pos) => suspended(p, pos, [0.4, 0.4, 0.7]),
  },
  crimson_spore: {
    set: "crimson_spore",
    layer: "opaque",
    init(p, pos) {
      const r = p.rng;
      suspended(
        p,
        pos,
        [0.9, 0.4, 0.5],
        [r.nextGaussian() * 1e-6, r.nextGaussian() * 1e-4, r.nextGaussian() * 1e-6],
      );
    },
  },
  warped_spore: {
    set: "warped_spore",
    layer: "opaque",
    init(p, pos) {
      suspended(p, pos, [0.1, 0.1, 0.3], [0, -0.19 * p.rng.nextFloat() * p.rng.nextFloat(), 0]);
      setSize(p, 0.001, 0.001);
    },
  },
  spore_blossom_air: {
    set: "spore_blossom_air",
    layer: "opaque",
    init(p, pos) {
      suspended(p, pos, SPORE_BLOSSOM, [0, -0.8, 0]);
      p.lifetime = 500 + p.rng.nextInt(501);
      p.gravity = 0.01;
    },
  },
  ash: {
    set: "ash",
    layer: "opaque",
    init: (p, pos) => ashSmoke(p, pos, [0, 0, 0], 0.1, 1, 0.5, 20, 0.1, false, -0.1),
    tick: smokeTick,
    size: ramp32,
  },
  white_ash: {
    set: "white_ash",
    layer: "opaque",
    init(p, pos) {
      const r = p.rng;
      const drift = (factor: number) => factor * r.nextFloat() * r.nextFloat();
      ashSmoke(
        p,
        pos,
        [drift(-0.19), drift(-0.25), drift(-0.19)],
        0.1,
        1,
        0,
        20,
        0.0125,
        false,
        -0.1,
      );
      setRgb(p, 12235202);
    },
    tick: smokeTick,
    size: ramp32,
  },
  enchant: {
    set: "enchant",
    layer: "opaque",
    init(p, [x, y, z], [dx, dy, dz]) {
      still(p, [x + dx, y + dy, z + dz]);
      [p.xd, p.yd, p.zd] = [dx, dy, dz];
      p.data = { x, y, z };
      p.quadSize = 0.1 * (p.rng.nextFloat() * 0.5 + 0.2);
      const c = p.rng.nextFloat() * 0.6 + 0.4;
      p.r = p.g = 0.9 * c;
      p.b = c;
      p.lifetime = 30 + p.rng.nextInt(10);
      randomFrame(p);
    },
    tick(p) {
      remember(p);
      if (p.age++ >= p.lifetime) {
        p.removed = true;
        return;
      }
      const progress = p.age / p.lifetime;
      const offset = 1 - progress;
      p.x = p.data.x! + p.xd * offset;
      p.y = p.data.y! + p.yd * offset - 1.2 * progress ** 4;
      p.z = p.data.z! + p.zd * offset;
    },
    glow: (p) => (p.age / p.lifetime) ** 4,
    blockEmission: true,
  },
  sonic_boom: {
    set: "sonic_boom",
    layer: "opaque",
    init(p, pos) {
      still(p, pos);
      p.lifetime = 16;
      p.quadSize = 1.5;
      p.r = p.g = p.b = p.rng.nextFloat() * 0.6 + 0.4;
      fromAge(p);
    },
    tick: ageOnly,
    glow: fullLight,
  },
  squid_ink: ink("squid_ink", 0),
  glow_squid_ink: ink("glow_squid_ink", 0x33cc99),
  dragon_breath: {
    set: "dragon_breath",
    layer: "opaque",
    init(p, pos, vel, o) {
      still(p, pos);
      [p.xd, p.yd, p.zd] = vel;
      setPower(p, o.value ?? 1);
      const r = p.rng;
      p.r = (183 + 40 * r.nextFloat()) / 255;
      p.g = 0;
      p.b = (210 + 39 * r.nextFloat()) / 255;
      p.quadSize *= 0.75;
      p.lifetime = Math.trunc(20 / (r.nextFloat() * 0.8 + 0.2));
      p.hasPhysics = false;
      p.friction = 0.96;
      fromAge(p);
    },
    tick(p, sim) {
      ageOnly(p);
      if (p.removed) return;
      glide(p, p.xd, p.yd, p.zd, sim.world);
      const friction = p.y === p.yo ? 1.1 * p.friction : p.friction;
      p.xd *= friction;
      p.zd *= friction;
    },
    size: ramp32,
  },
  glow: {
    set: "glow",
    layer: "opaque",
    init(p, pos, [dx, dy, dz]) {
      const r = p.rng;
      glowParticle(p, pos, [0.5 - r.nextDouble(), dy, 0.5 - r.nextDouble()]);
      [p.r, p.g, p.b] = r.nextBoolean() ? [0.6, 1, 0.8] : [0.08, 0.4, 0.4];
      p.yd *= 0.2;
      if (dx === 0 && dz === 0) {
        p.xd *= 0.1;
        p.zd *= 0.1;
      }
      p.lifetime = Math.trunc(8 / (r.nextDouble() * 0.8 + 0.2));
      fromAge(p);
    },
    tick: smokeTick,
    glow: clampAge,
    blockEmission: true,
  },
  electric_spark: spark("electric_spark", [1, 0.9, 1], [0.25, 0.25, 0.25], 2, 2),
  scrape: spark(
    "scrape",
    (r) => (r.nextBoolean() ? [0.29, 0.58, 0.51] : [0.43, 0.77, 0.62]),
    [0.01, 0.01, 0.01],
    10,
    30,
  ),
  wax_on: spark("wax_on", [0.91, 0.55, 0.08], [0.005, 0.01, 0.005], 10, 30),
  wax_off: spark("wax_off", [1, 0.9, 1], [0.005, 0.01, 0.005], 10, 30),
};
