import { OUTSIDE, type SkyLight } from "./area";

export type SkyHour = "day" | "sunset" | "night";

export interface Atmosphere {
  exposure: Record<SkyHour, number>;
  outside: Record<SkyHour, SkyLight>;
}

// Where the sun disc sits in each Poly Haven sky, in degrees: azimuth from +x towards +z, elevation above the horizon.
// The directional sun always aims at the disc, and the sky is turned by SKY_YAW so the disc lands where the area wants it.
const DISC = {
  day: { az: -139.3, el: 48.6 },
  sunset: { az: -88.5, el: 9.4 },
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

// World axes: +x east, -x west, +z south (China at Yalu, Tumen and the checkpoint; the south fence at the DMZ and JSA), -z north.
// Sunsets stay in the western half of the sky: az -150 is a summer sunset in the north-west, az +150 a winter sunset in the south-west;
// day suns are morning/afternoon in the east or south-east, and the dawn suns at the DMZ and Tumen rise in the east-north-east (az -38 / -40).
// "day" is the hero look each area renders by default; "sunset" is the deeper evening variant.
const LOOKS = {
  // DMZ: golden dawn mist raking across no-man's land from the east, summer sunset in the north-west, moonlit night.
  dmz: {
    day: { sky: "sunset", strength: 0.56, exposure: 0.92, sun: { az: -38, irradiance: 3.6, colour: [1, 0.62, 0.36] }, haze: { colour: "#c9a88f", density: 0.002 } },
    sunset: { sky: "sunset", strength: 0.44, exposure: 0.98, sun: { az: -150, irradiance: 3.2, colour: [1, 0.46, 0.22] }, haze: { colour: "#b98a6e", density: 0.0016 } },
    night: { sky: "night", strength: 0.022, exposure: 2.4, haze: { colour: "#2a3238", density: 0.0016 } },
  },
  // JSA: soft clear day with the sun over the camera's right shoulder lighting the blue huts, summer sunset low in the north-west behind Panmungak.
  jsa: {
    day: { sky: "day", strength: 1.05, exposure: 0.78, sun: { az: 38, irradiance: 3.2, colour: [1, 0.95, 0.86] }, haze: { colour: "#c3ccd2", density: 0.0008 } },
    sunset: { sky: "sunset", strength: 0.46, exposure: 0.98, sun: { az: -150, irradiance: 3.2, colour: [1, 0.52, 0.28] }, haze: { colour: "#bd917a", density: 0.0012 } },
    night: { sky: "night", strength: 0.02, exposure: 2.3, haze: { colour: "#2a3238", density: 0.001 } },
  },
  // Yalu: the evening sun low in the north-west over the North Korean bank (day = golden hour, sunset = deep orange river haze), city lights at night.
  yalu: {
    day: { sky: "sunset", strength: 0.52, exposure: 0.86, sun: { az: -155, irradiance: 3.8, colour: [1, 0.64, 0.38] }, haze: { colour: "#c6a68e", density: 0.0014 } },
    sunset: { sky: "sunset", strength: 0.46, exposure: 1, sun: { az: -150, irradiance: 3.3, colour: [1, 0.46, 0.22] }, haze: { colour: "#b47f66", density: 0.0018 } },
    night: { sky: "night", strength: 0.022, exposure: 2.5, haze: { colour: "#2a3238", density: 0.0012 } },
  },
  // Tumen: river-valley dawn mist from the east-north-east, summer sunset in the north-west, moonlit night.
  tumen: {
    day: { sky: "sunset", strength: 0.56, exposure: 0.92, sun: { az: -40, irradiance: 3.5, colour: [1, 0.6, 0.34] }, haze: { colour: "#c7a992", density: 0.0022 } },
    sunset: { sky: "sunset", strength: 0.44, exposure: 0.98, sun: { az: -150, irradiance: 3.2, colour: [1, 0.48, 0.24] }, haze: { colour: "#b98a70", density: 0.0018 } },
    night: { sky: "night", strength: 0.022, exposure: 2.5, haze: { colour: "#2a3238", density: 0.0018 } },
  },
  // Checkpoint: crisp clear day, winter sunset in the south-west, night with the booth and gate lamps.
  checkpoint: {
    day: { sky: "day", strength: 1, exposure: 0.78, sun: { az: 52, irradiance: 4, colour: [1, 0.95, 0.88] }, haze: { colour: "#bfc9cf", density: 0.0008 } },
    sunset: { sky: "sunset", strength: 0.44, exposure: 0.98, sun: { az: 150, irradiance: 3.2, colour: [1, 0.5, 0.26] }, haze: { colour: "#b98c74", density: 0.0013 } },
    night: { sky: "night", strength: 0.02, exposure: 2.4, haze: { colour: "#2a3238", density: 0.0014 } },
  },
} satisfies Record<string, Record<SkyHour, Look>>;

function skyOf(look: Look): SkyLight {
  const base = OUTSIDE[look.sky];
  const light: SkyLight = { sky: { file: base.sky!.file, strength: look.strength }, haze: look.haze };
  if (look.sun && look.sky !== "night") {
    const az = rad(look.sun.az);
    const el = rad(DISC[look.sky].el);
    light.sun = { irradiance: look.sun.irradiance, colour: look.sun.colour, to: [Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)] };
  }
  return light;
}

// Yaw (radians about +y) that turns the sky so its sun disc sits at the azimuth the look asks for.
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
