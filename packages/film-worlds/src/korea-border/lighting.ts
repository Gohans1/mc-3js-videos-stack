import type { SkyLight } from "./area";

export type SkyHour = "day" | "sunset" | "night";

export interface Atmosphere {
  exposure: Record<SkyHour, number>;
  outside: Record<SkyHour, SkyLight>;
}

const DISC = {
  day: { az: -139.3, el: 48.6 },
  sunset: { az: -88.5, el: 9.4 },
  golden: { az: 38.5, el: 8 },
  morning: { az: 49.8, el: 12.5 },
} as const;

type SkyName = keyof typeof DISC | "night";

interface Look {
  sky: SkyName;
  strength: number;
  exposure: number;
  haze: { colour: string; density: number };
  sun?: { az: number; irradiance: number; colour: [number, number, number] };
}

const rad = (deg: number) => (deg * Math.PI) / 180;

const LOOKS = {
  dmz: {
    day: { sky: "morning", strength: 1.6, exposure: 1.65, sun: { az: 5, irradiance: 6.4, colour: [1, 0.84, 0.64] }, haze: { colour: "#a6b1ba", density: 0.0008 } },
    sunset: { sky: "sunset", strength: 0.44, exposure: 0.98, sun: { az: -150, irradiance: 3.2, colour: [1, 0.46, 0.22] }, haze: { colour: "#b98a6e", density: 0.0016 } },
    night: { sky: "night", strength: 0.022, exposure: 2.4, haze: { colour: "#2a3238", density: 0.0016 } },
  },
  jsa: {
    day: { sky: "morning", strength: 1.6, exposure: 1.6, sun: { az: 150, irradiance: 7, colour: [1, 0.88, 0.71] }, haze: { colour: "#a6b1ba", density: 0.0008 } },
    sunset: { sky: "sunset", strength: 0.46, exposure: 0.98, sun: { az: -150, irradiance: 3.2, colour: [1, 0.52, 0.28] }, haze: { colour: "#bd917a", density: 0.0012 } },
    night: { sky: "night", strength: 0.02, exposure: 2.3, haze: { colour: "#2a3238", density: 0.001 } },
  },
  yalu: {
    day: { sky: "sunset", strength: 0.52, exposure: 0.86, sun: { az: -155, irradiance: 3.8, colour: [1, 0.64, 0.38] }, haze: { colour: "#c6a68e", density: 0.0014 } },
    sunset: { sky: "sunset", strength: 0.46, exposure: 1, sun: { az: -150, irradiance: 3.3, colour: [1, 0.46, 0.22] }, haze: { colour: "#b47f66", density: 0.0018 } },
    night: { sky: "night", strength: 0.022, exposure: 2.5, haze: { colour: "#2a3238", density: 0.0012 } },
  },
  tumen: {
    day: { sky: "morning", strength: 1.6, exposure: 1.75, sun: { az: -28, irradiance: 7, colour: [1, 0.86, 0.68] }, haze: { colour: "#a6b2bb", density: 0.00075 } },
    sunset: { sky: "sunset", strength: 0.44, exposure: 0.98, sun: { az: -150, irradiance: 3.2, colour: [1, 0.48, 0.24] }, haze: { colour: "#b98a70", density: 0.0018 } },
    night: { sky: "night", strength: 0.022, exposure: 2.5, haze: { colour: "#2a3238", density: 0.0018 } },
  },
  checkpoint: {
    day: { sky: "morning", strength: 1.6, exposure: 1.65, sun: { az: 28, irradiance: 7, colour: [1, 0.87, 0.7] }, haze: { colour: "#a3afb9", density: 0.0008 } },
    sunset: { sky: "sunset", strength: 0.44, exposure: 0.98, sun: { az: 150, irradiance: 3.2, colour: [1, 0.5, 0.26] }, haze: { colour: "#b98c74", density: 0.0013 } },
    night: { sky: "night", strength: 0.02, exposure: 2.4, haze: { colour: "#2a3238", density: 0.0014 } },
  },
} satisfies Record<string, Record<SkyHour, Look>>;

function skyOf(look: Look): SkyLight {
  const light: SkyLight = { sky: { file: `sky/${look.sky}.hdr`, strength: look.strength }, haze: look.haze };
  if (look.sun && look.sky !== "night") {
    const az = rad(look.sun.az);
    const el = rad(DISC[look.sky].el);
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
      outside: { day: skyOf(hours.day), sunset: skyOf(hours.sunset), night: skyOf(hours.night) },
    },
  ]),
) as Record<AreaKey, Atmosphere>;

export const SKY_YAW: Record<string, Record<SkyHour, number>> = Object.fromEntries(
  Object.entries(LOOKS).map(([name, hours]) => [name, { day: yawOf(hours.day), sunset: yawOf(hours.sunset), night: yawOf(hours.night) }]),
);
