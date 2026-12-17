import {
  type FillLightState,
  type GoboPresetId,
  type KeyLightState,
  kelvinToHex,
  type PracticalInput,
  type RimLightState,
  type Vec3,
  type WorldLightState,
} from "./lights-meta";

export type UpstagePattern =
  | "upstage"
  | "rembrandt"
  | "loop"
  | "split"
  | "butterfly"
  | "silhouette";

export type ContrastRatio = 2 | 3 | 4 | 8 | 16 | "2:1" | "3:1" | "4:1" | "8:1" | "16:1";

export type KelvinPairId =
  | "sun-sky"
  | "tungsten-moon"
  | "sodium-moon-urban"
  | "office-cool-warm"
  | "candle-twilight"
  | "amber-teal"
  | "clinical-neutral";

export interface KelvinPair {
  id: KelvinPairId;
  label: string;
  keyK: number;
  fillK: number;
  rimK: number;
  keyHex: string;
  fillHex: string;
  rimHex: string;
  fogHex: string;
  note: string;
}

export const KELVIN_PAIRS: Readonly<Record<KelvinPairId, KelvinPair>> = {
  "sun-sky": {
    id: "sun-sky",
    label: "Warm Sun + Cool Sky Shadow",
    keyK: 5400,
    fillK: 7500,
    rimK: 6500,
    keyHex: "#fff2df",
    fillHex: "#cde0ff",
    rimHex: "#e6f0ff",
    fogHex: "#c4d4e4",
    note: "Natural outdoor warm key with cool sky bounce.",
  },
  "tungsten-moon": {
    id: "tungsten-moon",
    label: "Warm Tungsten + Cool Moonlight",
    keyK: 2800,
    fillK: 6500,
    rimK: 6800,
    keyHex: "#ffb974",
    fillHex: "#cddfff",
    rimHex: "#dbeaff",
    fogHex: "#0d1522",
    note: "Interior/night contrast without cyan moonlight wash.",
  },
  "sodium-moon-urban": {
    id: "sodium-moon-urban",
    label: "Sodium Streetlamp + Silver Night Sky",
    keyK: 2500,
    fillK: 6400,
    rimK: 5600,
    keyHex: "#ffb468",
    fillHex: "#d8e6ff",
    rimHex: "#eef5ff",
    fogHex: "#0b111c",
    note: "Urban night pool hopping with silvery ambient floor.",
  },
  "office-cool-warm": {
    id: "office-cool-warm",
    label: "Clean Office Daylight + Warm Desk Accent",
    keyK: 4800,
    fillK: 3400,
    rimK: 5800,
    keyHex: "#f4f6fa",
    fillHex: "#ffd6a8",
    rimHex: "#e8f0ff",
    fogHex: "#d4dce4",
    note: "Luxury bright office with warm secondary accents.",
  },
  "candle-twilight": {
    id: "candle-twilight",
    label: "Candle / Firelight + Blue Hour Twilight",
    keyK: 2000,
    fillK: 8500,
    rimK: 8000,
    keyHex: "#ff9044",
    fillHex: "#9ec2ff",
    rimHex: "#b8d4ff",
    fogHex: "#162038",
    note: "High-drama warm practical against deep blue dusk.",
  },
  "amber-teal": {
    id: "amber-teal",
    label: "Golden Amber + Cool Slate Depth",
    keyK: 3200,
    fillK: 7200,
    rimK: 6600,
    keyHex: "#ffc88e",
    fillHex: "#b7d4e8",
    rimHex: "#cfe4f2",
    fogHex: "#1a2834",
    note: "Cinema warm-cool polarity with grounded saturation.",
  },
  "clinical-neutral": {
    id: "clinical-neutral",
    label: "Neutral Daylight Reference",
    keyK: 5600,
    fillK: 5800,
    rimK: 6000,
    keyHex: "#fff7ee",
    fillHex: "#edf2fa",
    rimHex: "#f2f6ff",
    fogHex: "#d0d8e0",
    note: "Clean neutral palette for product/documentary accuracy.",
  },
};

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

const wrap180 = (deg: number): number => {
  const w = ((((deg + 180) % 360) + 360) % 360) - 180;
  return Object.is(w, -0) ? 0 : w;
};

export function stopsToExposure(stops: number, base = 1): number {
  const safeBase = Number.isFinite(base) ? clamp(base, 0, 16) : 1;
  if (!Number.isFinite(stops)) return safeBase;
  return clamp(safeBase * Math.pow(2, stops), 0, 16);
}

export function exposureToStops(exposure: number, base = 1): number {
  if (!Number.isFinite(exposure) || exposure <= 0) return -Infinity;
  const safeBase = Number.isFinite(base) && base > 0 ? base : 1;
  return Math.log2(exposure / safeBase);
}

export function relativeKeyAngleDeg(camPos: Vec3, target: Vec3, keyAzimuth: number): number {
  const camAz = (Math.atan2(camPos[0] - target[0], camPos[2] - target[2]) * 180) / Math.PI;
  return wrap180(keyAzimuth - camAz);
}

function parseContrastRatio(ratio: ContrastRatio | undefined): number {
  if (typeof ratio === "number" && Number.isFinite(ratio)) return Math.max(1.5, ratio);
  if (typeof ratio === "string") {
    const parsed = Number.parseFloat(ratio.split(":")[0] ?? "4");
    if (Number.isFinite(parsed)) return Math.max(1.5, parsed);
  }
  return 4;
}

const PATTERN_SPEC: Record<UpstagePattern, { offsetDeg: number; elevation: number }> = {
  upstage: { offsetDeg: 115, elevation: 32 },
  rembrandt: { offsetDeg: 55, elevation: 40 },
  loop: { offsetDeg: 38, elevation: 30 },
  split: { offsetDeg: 90, elevation: 18 },
  butterfly: { offsetDeg: 0, elevation: 50 },
  silhouette: { offsetDeg: 162, elevation: 22 },
};

export interface UpstageRigOptions {
  camPos: Vec3;
  target?: Vec3;
  side?: "left" | "right";
  pattern?: UpstagePattern;
  ratio?: ContrastRatio;
  keyIntensity?: number;
  pair?: KelvinPairId;
  keyKelvin?: number;
  fillKelvin?: number;
  rimKelvin?: number;
  rim?: boolean;
  keyElevation?: number;
  warmEdge?: boolean;
  indoor?: boolean;
}

export interface UpstageRigResult {
  key: Partial<KeyLightState>;
  fill: Partial<FillLightState>;
  rim: Partial<RimLightState>;
  world: Partial<WorldLightState>;
  deltaAz: number;
  ratio: number;
}

export interface WarmEdgeOptions {
  offsetDeg?: number;
  intensityScale?: number;
  warmHex?: string;
}

export function warmEdgeLight(
  key: Partial<KeyLightState>,
  opts: WarmEdgeOptions = {},
): Partial<KeyLightState> & { negativeFill?: boolean } {
  const baseAz = Number.isFinite(key.azimuth) ? key.azimuth! : 45;
  const baseEl = Number.isFinite(key.elevation) ? key.elevation! : 35;
  const baseInt = Number.isFinite(key.intensity) ? Math.max(0, key.intensity!) : 3;
  const offset = Number.isFinite(opts.offsetDeg) ? opts.offsetDeg! : 22;
  const scale = Number.isFinite(opts.intensityScale) ? clamp(opts.intensityScale!, 0.1, 0.7) : 0.35;
  return {
    enabled: true,
    color: opts.warmHex ?? kelvinToHex(3600),
    intensity: +(baseInt * scale).toFixed(3),
    azimuth: +wrap180(baseAz + offset).toFixed(2),
    elevation: +clamp(baseEl - 8, 8, 75).toFixed(2),
    castShadow: false,
    negativeFill: false,
  };
}

export function computeUpstageRig(opts: UpstageRigOptions): UpstageRigResult {
  const target: Vec3 = opts.target ?? [0, 1, 0];
  const sideSign = opts.side === "left" ? -1 : 1;
  const pattern = opts.pattern ?? "upstage";
  const spec = PATTERN_SPEC[pattern];
  const ratio = parseContrastRatio(opts.ratio);
  const keyIntensity = Number.isFinite(opts.keyIntensity) ? Math.max(0.1, opts.keyIntensity!) : 3;
  const camAz = (Math.atan2(opts.camPos[0] - target[0], opts.camPos[2] - target[2]) * 180) / Math.PI;
  const deltaAz = wrap180(sideSign * spec.offsetDeg);
  const keyAz = wrap180(camAz + deltaAz);
  const keyEl = Number.isFinite(opts.keyElevation)
    ? clamp(opts.keyElevation!, 5, 85)
    : spec.elevation;

  const pair = opts.pair ? KELVIN_PAIRS[opts.pair] : undefined;
  const keyHex =
    opts.keyKelvin !== undefined
      ? kelvinToHex(opts.keyKelvin)
      : (pair?.keyHex ?? kelvinToHex(5400));
  const fillHex =
    opts.fillKelvin !== undefined
      ? kelvinToHex(opts.fillKelvin)
      : (pair?.fillHex ?? kelvinToHex(7200));
  const rimHex =
    opts.rimKelvin !== undefined
      ? kelvinToHex(opts.rimKelvin)
      : (pair?.rimHex ?? kelvinToHex(6400));

  const targetEnv = keyIntensity / Math.max(0.5, ratio - 1);
  const envIntensity = opts.indoor
    ? +clamp(targetEnv * 0.25, 0.06, 0.18).toFixed(3)
    : +clamp(targetEnv, 0.12, 1.35).toFixed(3);
  const negativeFill = ratio >= 8;

  const key: Partial<KeyLightState> = {
    enabled: true,
    color: keyHex,
    intensity: +keyIntensity.toFixed(3),
    azimuth: +keyAz.toFixed(2),
    elevation: +keyEl.toFixed(2),
    castShadow: true,
  };

  const edge = opts.warmEdge ? warmEdgeLight(key, { offsetDeg: sideSign * 22 }) : undefined;
  const fill: Partial<FillLightState> = edge
    ? {
        enabled: true,
        color: edge.color,
        intensity: edge.intensity,
        azimuth: edge.azimuth,
        elevation: edge.elevation,
        negativeFill: false,
      }
    : {
        enabled: false,
        color: fillHex,
        intensity: 0,
        azimuth: +wrap180(camAz - sideSign * 50).toFixed(2),
        elevation: 22,
        negativeFill,
      };

  const rim: Partial<RimLightState> = {
    enabled: opts.rim === true,
    color: rimHex,
    intensity: opts.rim === true ? +(keyIntensity * 0.42).toFixed(3) : 0,
    azimuth: +wrap180(camAz - sideSign * 145).toFixed(2),
    elevation: 28,
  };

  const world: Partial<WorldLightState> = {
    skyColor: fillHex,
    ambientIntensity: 0,
    environmentIntensity: envIntensity,
  };

  return { key, fill, rim, world, deltaAz: +deltaAz.toFixed(2), ratio };
}

export type MotivatedFixtureKind =
  | "ceiling-panel"
  | "table-lamp"
  | "street-lamp"
  | "window-portal"
  | "neon-sign"
  | "screen"
  | "flashlight";

export interface MotivatedPracticalOptions {
  id: string;
  name?: string;
  kind: MotivatedFixtureKind;
  at: Vec3;
  subjectPos?: Vec3;
  target?: Vec3;
  kelvin?: number;
  color?: string;
  intensity?: number;
  width?: number;
  height?: number;
  distance?: number;
  gobo?: GoboPresetId;
  castShadow?: boolean;
}

export function createMotivatedPractical(opts: MotivatedPracticalOptions): PracticalInput[] {
  const aim = opts.subjectPos ?? opts.target;
  const label = opts.name ?? opts.id;
  const [x, y, z] = opts.at;
  const resolveColor = (defaultK: number) =>
    opts.color ?? kelvinToHex(opts.kelvin ?? defaultK);

  switch (opts.kind) {
    case "ceiling-panel":
      return [
        {
          id: opts.id,
          name: label,
          kind: "area",
          at: [x, y, z],
          target: aim ?? [x, y - 1, z],
          color: resolveColor(4300),
          intensity: clamp(opts.intensity ?? 4, 0.2, 12),
          width: Math.max(0.2, opts.width ?? 2.0),
          height: Math.max(0.2, opts.height ?? 1.0),
        },
      ];
    case "street-lamp":
      return [
        {
          id: opts.id,
          name: label,
          kind: "spot",
          at: [x, y, z],
          target: aim ?? [x, Math.max(0, y - 5), z],
          color: resolveColor(2500),
          intensity: Math.max(0.5, opts.intensity ?? 90),
          distance: Math.max(2, opts.distance ?? 16),
          decay: 2,
          angle: 58,
          penumbra: 0.72,
          castShadow: opts.castShadow ?? false,
          gobo: opts.gobo,
        },
      ];
    case "table-lamp": {
      const col = resolveColor(2700);
      const list: PracticalInput[] = [
        {
          id: opts.id,
          name: label,
          kind: "point",
          at: [x, y, z],
          color: col,
          intensity: Math.max(0.2, opts.intensity ?? 4.5),
          distance: Math.max(1.5, opts.distance ?? 4.5),
          decay: 2,
          castShadow: false,
        },
      ];
      if (aim) {
        list.push({
          id: `${opts.id}-carrier`,
          name: `${label} Carrier`,
          kind: "spot",
          at: [x, y + 0.15, z],
          target: aim,
          color: col,
          intensity: Math.max(1, (opts.intensity ?? 4.5) * 4),
          distance: Math.max(3, opts.distance ?? 8),
          decay: 2,
          angle: 42,
          penumbra: 0.75,
          castShadow: opts.castShadow ?? false,
          gobo: opts.gobo,
        });
      }
      return list;
    }
    case "window-portal": {
      const col = resolveColor(5800);
      const portalTarget: Vec3 = aim ?? [x, y - 0.5, z + 3];
      const list: PracticalInput[] = [
        {
          id: opts.id,
          name: label,
          kind: "area",
          at: [x, y, z],
          target: portalTarget,
          color: col,
          intensity: clamp(opts.intensity ?? 5.5, 0.2, 16),
          width: Math.max(0.3, opts.width ?? 1.8),
          height: Math.max(0.3, opts.height ?? 2.2),
        },
      ];
      if (opts.castShadow || opts.gobo) {
        list.push({
          id: `${opts.id}-shaft`,
          name: `${label} Shaft`,
          kind: "spot",
          at: [x, y + 0.4, z],
          target: portalTarget,
          color: resolveColor(5400),
          intensity: Math.max(2, (opts.intensity ?? 5.5) * 4),
          distance: Math.max(4, opts.distance ?? 14),
          decay: 2,
          angle: 48,
          penumbra: 0.5,
          castShadow: opts.castShadow ?? true,
          gobo: opts.gobo ?? "window",
        });
      }
      return list;
    }
    case "neon-sign":
      return [
        {
          id: opts.id,
          name: label,
          kind: "area",
          at: [x, y, z],
          target: aim ?? [x, y, z + 2],
          color: opts.color ?? "#ff4d94",
          intensity: clamp(opts.intensity ?? 6, 0.2, 18),
          width: Math.max(0.2, opts.width ?? 1.4),
          height: Math.max(0.15, opts.height ?? 0.6),
        },
      ];
    case "screen":
      return [
        {
          id: opts.id,
          name: label,
          kind: "area",
          at: [x, y, z],
          target: aim ?? [x, y, z + 1.5],
          color: resolveColor(6600),
          intensity: clamp(opts.intensity ?? 3.5, 0.2, 10),
          width: Math.max(0.15, opts.width ?? 0.7),
          height: Math.max(0.15, opts.height ?? 0.45),
        },
      ];
    case "flashlight":
      return [
        {
          id: opts.id,
          name: label,
          kind: "spot",
          at: [x, y, z],
          target: aim ?? [x, y, z - 5],
          color: resolveColor(5600),
          intensity: Math.max(2, opts.intensity ?? 45),
          distance: Math.max(4, opts.distance ?? 18),
          decay: 2,
          angle: 22,
          penumbra: 0.45,
          castShadow: opts.castShadow ?? true,
          gobo: opts.gobo ?? "soft-spot",
        },
      ];
  }
}

export interface SunArcOptions {
  northAzimuth?: number;
  maxElevation?: number;
  overcast?: boolean;
}

export type SunArcPhase = "night" | "dawn" | "day" | "golden" | "dusk";

export interface SunArcState {
  hour: number;
  phase: SunArcPhase;
  azimuth: number;
  elevation: number;
  kelvin: number;
  color: string;
  intensity: number;
  skyColor: string;
  groundColor: string;
  fogColor: string;
  environmentIntensity: number;
  exposure: number;
  key: Partial<KeyLightState>;
  world: Partial<WorldLightState>;
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * clamp(t, 0, 1);

const smoothstep01 = (e0: number, e1: number, x: number): number => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

const srgbChannelToLinear = (c: number): number => {
  const s = Math.max(0, c);
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
};

const linearChannelToSrgb = (c: number): number => {
  const l = clamp(c, 0, 1);
  return l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow(l, 1 / 2.4) - 0.055;
};

function parseHexLinearRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, "");
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean;
  const n = Number.parseInt(full, 16);
  if (!Number.isFinite(n)) return [0, 0, 0];
  return [
    srgbChannelToLinear(((n >> 16) & 255) / 255),
    srgbChannelToLinear(((n >> 8) & 255) / 255),
    srgbChannelToLinear((n & 255) / 255),
  ];
}

function linearSrgbToOklab(r: number, g: number, b: number): [number, number, number] {
  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
  const l_ = Math.cbrt(l);
  const m_ = Math.cbrt(m);
  const s_ = Math.cbrt(s);
  return [
    0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
    1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
    0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_,
  ];
}

function oklabToLinearSrgb(L: number, a: number, b: number): [number, number, number] {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
}

export function mixOklabHex(a: string, b: string, t: number): string {
  const k = clamp(Number.isFinite(t) ? t : 0, 0, 1);
  const [ra, ga, ba] = parseHexLinearRgb(a);
  const [rb, gb, bb] = parseHexLinearRgb(b);
  const [La, aa, bba] = linearSrgbToOklab(ra, ga, ba);
  const [Lb, ab, bbb] = linearSrgbToOklab(rb, gb, bb);
  const [lr, lg, lb] = oklabToLinearSrgb(
    La + (Lb - La) * k,
    aa + (ab - aa) * k,
    bba + (bbb - bba) * k,
  );
  const r = Math.round(clamp(linearChannelToSrgb(lr), 0, 1) * 255);
  const g = Math.round(clamp(linearChannelToSrgb(lg), 0, 1) * 255);
  const bl = Math.round(clamp(linearChannelToSrgb(lb), 0, 1) * 255);
  return `#${((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1)}`;
}

export function sunStateAt(hour: number, opts: SunArcOptions = {}): SunArcState {
  const h = Number.isFinite(hour) ? ((hour % 24) + 24) % 24 : 12;
  const north = Number.isFinite(opts.northAzimuth) ? opts.northAzimuth! : 0;
  const maxEl = clamp(Number.isFinite(opts.maxElevation) ? opts.maxElevation! : 60, 20, 82);
  const overcast = opts.overcast === true;

  const sunRawSin = Math.sin(((h - 6) / 12) * Math.PI);
  const dayFactor = smoothstep01(-0.34, -0.02, sunRawSin);
  const highFactor = smoothstep01(0.08, 0.72, sunRawSin);

  const sunAz = wrap180(north + 90 - ((h - 6) / 12) * 180);
  const moonAz = wrap180(north + 60 - (h / 24) * 140);
  const sunEl = Math.max(5, sunRawSin * maxEl);
  const moonEl = 16 + 10 * Math.max(0, -sunRawSin);

  const azimuth = +wrap180(moonAz + wrap180(sunAz - moonAz) * dayFactor).toFixed(2);
  const elevation = +lerp(moonEl, sunEl, dayFactor).toFixed(2);

  const dayKelvin = overcast ? 6400 : lerp(3100, 5600, highFactor);
  const kelvin = Math.round(lerp(6500, dayKelvin, dayFactor));
  const color = kelvinToHex(kelvin);

  const peakInt = overcast ? 1.1 : 3.2;
  const dayInt = lerp(1.6, peakInt, highFactor);
  const intensity = +lerp(1.15, dayInt, dayFactor).toFixed(3);

  const envDay = overcast ? 1.05 : lerp(0.55, 1.0, highFactor);
  const environmentIntensity = +lerp(0.32, envDay, dayFactor).toFixed(3);
  const exposure = +lerp(0.95, 1.0, dayFactor).toFixed(3);

  const skyNight = "#1f2e45";
  const skyGolden = "#e8a878";
  const skyDay = overcast ? "#cad4de" : "#c6ddf7";
  const skyDayMix = mixOklabHex(skyGolden, skyDay, highFactor);
  const skyColor = mixOklabHex(skyNight, skyDayMix, dayFactor);

  const groundColor = mixOklabHex("#181c24", "#5c5348", dayFactor);
  const fogDay = mixOklabHex("#d8b094", overcast ? "#c4cdd6" : "#c8d6e4", highFactor);
  const fogColor = mixOklabHex("#0c1320", fogDay, dayFactor);

  let phase: SunArcPhase = "night";
  if (h >= 5.2 && h < 7.8) phase = "dawn";
  else if (h >= 7.8 && h < 16.5) phase = "day";
  else if (h >= 16.5 && h < 19.2) phase = "golden";
  else if (h >= 19.2 && h < 20.8) phase = "dusk";

  const key: Partial<KeyLightState> = {
    enabled: true,
    color,
    intensity,
    azimuth,
    elevation,
    castShadow: true,
    shadowRadius: overcast ? 3.5 : lerp(3.5, 2, highFactor),
  };
  const world: Partial<WorldLightState> = {
    skyColor,
    groundColor,
    ambientIntensity: 0,
    environmentIntensity,
  };

  return {
    hour: +h.toFixed(3),
    phase,
    azimuth,
    elevation,
    kelvin,
    color,
    intensity,
    skyColor,
    groundColor,
    fogColor,
    environmentIntensity,
    exposure,
    key,
    world,
  };
}
