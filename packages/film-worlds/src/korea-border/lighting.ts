import type { SkyLight } from "./area";

export type SkyHour = "day" | "sunset" | "night";

export interface Atmosphere {
  exposure: Record<SkyHour, number>;
  outside: Record<SkyHour, SkyLight>;
}

export const DISC = {
  day: { az: -139.3, el: 48.6 },
  sunset: { az: -88.5, el: 9.4 },
  night: { az: 0, el: 38 },
} as const;

type SkyName = keyof typeof DISC;

interface Look {
  sky: SkyName;
  strength: number;
  exposure: number;
  haze: { colour: string; density: number };
  sun?: { az: number; el?: number; irradiance: number; colour: [number, number, number] };
}

type Vec3 = [number, number, number];
type Lamp = readonly [at: Vec3, to: Vec3, candela: number, angle: number, shadow?: boolean, colour?: Vec3];

const BOOTH = 3;
const SODIUM: Vec3 = [1, 0.7, 0.4];
const WARM: Vec3 = [1, 0.82, 0.6];
const COOL: Vec3 = [0.92, 0.97, 1];
const globes = (...at: [number, number][]): Lamp[] => at.map(([x, z]) => [[x, 3.1, z], [x, 0, z], 26, 1.3, false, WARM]);

const LAMPS = {
  dmz: [
    ...([[-44, 7.5], [-16, 6.6], [10, 6.7], [38, 6.5]] as const).map(([x, y]): Lamp => [[x, y, 17.9], [x, 0, 9], 170, 1, x === -16 || x === 10, SODIUM]),
    [[15, 17, -98], [-4, -4, -24], 9000, 0.1, true, COOL],
  ],
  jsa: [
    ...([[36, 22.6], [-36, 22.6], [36, -22.6], [-36, -22.6]] as const).map(([x, z]): Lamp => [[x, 9.4, z], [x * 0.35, 0, z * 0.4], 700, 0.85, z > 0, COOL]),
    ...globes([-15.8, 9.6], [-5, 9.6], [5, 9.6], [15.4, 9.6], [-11, -21], [11, -21]),
  ],
  yalu: [
    ...globes([-24, 12.4], [-12, 12.4], [0, 12.4], [12, 12.4], [24, 12.4]),
    ...[-38, 0, 38].map((x): Lamp => [[x, 9.6, 18], [x, 0, 24], 330, 1.05, x === 0, SODIUM]),
    [[8, -2, -14], [34, 13, -70], 9000, 0.75, false, [1, 0.66, 0.3]],
    [[-8, -2, -14], [-34, 13, -70], 9000, 0.75, false, [0.7, 0.85, 1]],
  ],
  tumen: [
    ...([[-66, 23.3], [5, 24.7], [51, 25.8]] as const).map(([x, z]): Lamp => [[x, 5.8, z - 0.5], [x, 0, z - 4], 190, 1.05, x === 5, WARM]),
    [[38, 6.8, -49], [7, -1, -17], 8000, 0.11, true, COOL],
  ],
  checkpoint: [
    ...([[-12.6, 22], [12.4, 20], [-12.4, -9], [12, -26]] as const).map(([x, z]): Lamp => [[x, 9, z], [x * 0.3, 0, z * 0.6], 250, 0.95, z > 0, COOL]),
    ...[-5, 0, 5].map((x): Lamp => [[x, 5.7, BOOTH], [x, 0, BOOTH], 90, 1.25, false, WARM]),
  ],
} satisfies Record<string, readonly Lamp[]>;

export const BAKED_HOURS: Record<string, readonly SkyHour[]> = { jsa: ["day", "night"], tumen: ["day"], checkpoint: ["day"] };

const MIST = { day: 0.00025, sunset: 0.0014, night: 0.002 };
const ROOMS = { day: { lamps: 1.5, exposure: 3.1 }, sunset: { lamps: 3, exposure: 2.2 }, night: { lamps: 4.5, exposure: 1 } };

const rad = (deg: number) => (deg * Math.PI) / 180;

const LOOKS = {
  dmz: {
    day: { sky: "day", strength: 1, exposure: 1.3, sun: { az: 5, el: 36, irradiance: 11, colour: [1, 0.93, 0.83] }, haze: { colour: "#a6b1ba", density: 0.0008 } },
    sunset: { sky: "sunset", strength: 0.44, exposure: 1.45, sun: { az: -150, irradiance: 5, colour: [1, 0.46, 0.22] }, haze: { colour: "#b98a6e", density: 0.00061 } },
    night: { sky: "night", strength: 0.022, exposure: 2.4, sun: { az: 150, el: 38, irradiance: 0.42, colour: [0.55, 0.72, 1] }, haze: { colour: "#18212b", density: 0.0016 } },
  },
  jsa: {
    day: { sky: "day", strength: 1, exposure: 1.3, sun: { az: 150, el: 36, irradiance: 11, colour: [1, 0.93, 0.83] }, haze: { colour: "#a6b1ba", density: 0.0008 } },
    sunset: { sky: "sunset", strength: 0.46, exposure: 1.45, sun: { az: -150, irradiance: 5, colour: [1, 0.52, 0.28] }, haze: { colour: "#bd917a", density: 0.00046 } },
    night: { sky: "night", strength: 0.02, exposure: 2.3, sun: { az: 150, el: 38, irradiance: 0.42, colour: [0.55, 0.72, 1] }, haze: { colour: "#18212b", density: 0.001 } },
  },
  yalu: {
    day: { sky: "day", strength: 1, exposure: 1.3, sun: { az: -32, el: 36, irradiance: 11, colour: [1, 0.93, 0.83] }, haze: { colour: "#a6b2bd", density: 0.0006 } },
    sunset: { sky: "sunset", strength: 0.46, exposure: 1.45, sun: { az: -150, irradiance: 5, colour: [1, 0.46, 0.22] }, haze: { colour: "#b47f66", density: 0.00068 } },
    night: { sky: "night", strength: 0.022, exposure: 2.5, sun: { az: -32, el: 38, irradiance: 0.42, colour: [0.55, 0.72, 1] }, haze: { colour: "#18212b", density: 0.0012 } },
  },
  tumen: {
    day: { sky: "day", strength: 1, exposure: 1.3, sun: { az: -28, el: 36, irradiance: 11, colour: [1, 0.93, 0.83] }, haze: { colour: "#a6b2bb", density: 0.00075 } },
    sunset: { sky: "sunset", strength: 0.44, exposure: 1.45, sun: { az: -150, irradiance: 5, colour: [1, 0.48, 0.24] }, haze: { colour: "#b98a70", density: 0.00068 } },
    night: { sky: "night", strength: 0.022, exposure: 2.5, sun: { az: -28, el: 38, irradiance: 0.42, colour: [0.55, 0.72, 1] }, haze: { colour: "#18212b", density: 0.0018 } },
  },
  checkpoint: {
    day: { sky: "day", strength: 1, exposure: 1.3, sun: { az: 28, el: 36, irradiance: 11, colour: [1, 0.93, 0.83] }, haze: { colour: "#a3afb9", density: 0.0008 } },
    sunset: { sky: "sunset", strength: 0.44, exposure: 1.45, sun: { az: 150, irradiance: 5, colour: [1, 0.5, 0.26] }, haze: { colour: "#b98c74", density: 0.00049 } },
    night: { sky: "night", strength: 0.02, exposure: 2.4, sun: { az: 28, el: 38, irradiance: 0.42, colour: [0.55, 0.72, 1] }, haze: { colour: "#18212b", density: 0.0014 } },
  },
} satisfies Record<string, Record<SkyHour, Look>>;

function skyOf(look: Look): SkyLight {
  const light: SkyLight = { sky: { file: `sky/${look.sky}.hdr`, strength: look.strength }, haze: { ...look.haze, mist: MIST[look.sky] }, rooms: ROOMS[look.sky] };
  if (look.sun) {
    const az = rad(look.sun.az);
    const el = rad(look.sun.el ?? DISC[look.sky].el);
    light.sun = { irradiance: look.sun.irradiance, colour: look.sun.colour, to: [Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)] };
  }
  return light;
}

function yawOf(look: Look): number {
  return look.sun && look.sky !== "night" ? rad(DISC[look.sky].az - look.sun.az) : 0;
}

export type AreaKey = keyof typeof LOOKS;

export const ATMOSPHERE: Record<AreaKey, Atmosphere> = Object.fromEntries(
  Object.entries(LOOKS).map(([name, hours]) => [
    name,
    {
      exposure: { day: hours.day.exposure, sunset: hours.sunset.exposure, night: hours.night.exposure },
      outside: { day: skyOf(hours.day), sunset: skyOf(hours.sunset), night: { ...skyOf(hours.night), spots: LAMPS[name as AreaKey].map(([at, to, candela, angle, shadow, colour = WARM]) => ({ at, to, candela, angle, colour, shadow: shadow ? undefined : false })) } },
    },
  ]),
) as Record<AreaKey, Atmosphere>;

export const SKY_YAW: Record<string, Record<SkyHour, number>> = Object.fromEntries(
  Object.entries(LOOKS).map(([name, hours]) => [name, { day: yawOf(hours.day), sunset: yawOf(hours.sunset), night: yawOf(hours.night) }]),
);
