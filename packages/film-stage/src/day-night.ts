import * as THREE from "three/webgpu";

import type { EnvironmentHandle } from "./lights";
import { kelvinToHex, type Vec3 } from "./lights-meta";

export type DayNightPhase =
  | "day"
  | "golden"
  | "civil-twilight"
  | "nautical-twilight"
  | "astronomical-twilight"
  | "night";

export interface DayNightCycleOptions {
  latitudeDeg?: number;
  longitudeDeg?: number;
  dayOfYear?: number;
  northAzimuthDeg?: number;
  moonPhaseOffset?: number;
  sunBaseIntensity?: number;
  moonBaseIntensity?: number;
  baseExposure?: number;
  nightExposureBoost?: number;
}

export interface DayNightSample {
  hourOfDay: number;
  dayOfYear: number;
  latitudeDeg: number;
  phase: DayNightPhase;
  sunElevationDeg: number;
  sunAzimuthDeg: number;
  sunDir: THREE.Vector3;
  sunKelvin: number;
  sunColor: THREE.Color;
  sunIlluminance: number;
  sunIntensity: number;
  moonElevationDeg: number;
  moonAzimuthDeg: number;
  moonDir: THREE.Vector3;
  moonAboveHorizon: boolean;
  lunarPhase: number;
  moonIllumination: number;
  moonColor: THREE.Color;
  moonIlluminance: number;
  moonIntensity: number;
  moonToSunRatio: number;
  dayFactor: number;
  goldenFactor: number;
  civilTwilight: number;
  nauticalTwilight: number;
  astronomicalTwilight: number;
  uNight: number;
  purkinjeFactor: number;
  purkinjeExposure: number;
  purkinjeBlueShift: THREE.Color;
  skyZenithColor: THREE.Color;
  skyHorizonColor: THREE.Color;
  groundBounceColor: THREE.Color;
  fogColor: THREE.Color;
  dominantLight: "sun" | "moon";
  dominantDir: THREE.Vector3;
  dominantColor: THREE.Color;
  dominantIntensity: number;
}

export interface DayNightCycle {
  at: (hourOfDay: number, dayOfYear?: number, latitudeDeg?: number) => DayNightSample;
}

export interface SkyProbeCacheOptions {
  elevationStepDeg?: number;
  azimuthStepDeg?: number;
  maxEntries?: number;
}

export type SkyProbeBakeFn = (
  renderer: THREE.WebGPURenderer,
  quantizedElevationDeg: number,
  quantizedAzimuthDeg: number,
) => EnvironmentHandle;

export interface SkyProbeCache {
  get: (sunElevationDeg: number, sunAzimuthDeg?: number) => EnvironmentHandle;
  has: (sunElevationDeg: number, sunAzimuthDeg?: number) => boolean;
  size: () => number;
  clear: () => void;
  dispose: () => void;
}

export interface StormLightningOptions {
  seed?: number;
  avgInterval?: number;
  strikeChance?: number;
  center?: Vec3 | THREE.Vector3;
  radius?: number;
  cloudHeight?: number;
  groundY?: number;
  trunkWidth?: number;
  haloScale?: number;
  branchDepth?: number;
  branchChance?: number;
  maxSegments?: number;
  color?: THREE.ColorRepresentation;
  coreColor?: THREE.ColorRepresentation;
  cloudLightIntensity?: number;
  directionalLightIntensity?: number;
  cloudLightDistance?: number;
  listenerPosition?: Vec3 | THREE.Vector3;
  speedOfSound?: number;
}

export interface LightningStrikeEvent {
  id: string;
  index: number;
  seed: number;
  startTime: number;
  age: number;
  duration: number;
  intensity: number;
  flashFactor: number;
  origin: THREE.Vector3;
  impact: THREE.Vector3;
  distance: number;
  thunderDelaySec: number;
}

export interface StormLightningFrame {
  active: boolean;
  flashIntensity: number;
  cloudLightIntensity: number;
  directionalLightIntensity: number;
  activeStrike: LightningStrikeEvent | null;
  strikes: LightningStrikeEvent[];
}

export interface StormLightningHandle {
  group: THREE.Group;
  coreMesh: THREE.Mesh;
  haloMesh: THREE.Mesh;
  cloudLight: THREE.PointLight;
  flashLight: THREE.DirectionalLight;
  strikesAt: (t: number) => LightningStrikeEvent[];
  strikesInRange: (tStart: number, tEnd: number) => LightningStrikeEvent[];
  at: (t: number) => StormLightningFrame;
  dispose: () => void;
}

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const SYNODIC_MONTH_DAYS = 29.53058867;
const SIDEREAL_MONTH_DAYS = 27.321661;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const clamp01 = (v: number): number => clamp(v, 0, 1);
const finiteOr = (v: number | undefined, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;

function smoothstep(e0: number, e1: number, x: number): number {
  if (e0 === e1) return x < e0 ? 0 : 1;
  const u = clamp01((x - e0) / (e1 - e0));
  return u * u * (3 - 2 * u);
}

function pcgUint(v: number): number {
  let state = (Math.imul(v | 0, 747796405) + 2891336453) >>> 0;
  let word = Math.imul(((state >>> ((state >>> 28) + 4)) ^ state) >>> 0, 277803737) >>> 0;
  return ((word >>> 22) ^ word) >>> 0;
}

function hashFloat(a: number, b: number, c = 0): number {
  const h = pcgUint((a | 0) ^ pcgUint((b | 0) ^ pcgUint(c | 0)));
  return (h >>> 8) / 16777216;
}

function readVec3(out: THREE.Vector3, v: Vec3 | THREE.Vector3): THREE.Vector3 {
  if (v instanceof THREE.Vector3) {
    return out.set(finiteOr(v.x, 0), finiteOr(v.y, 0), finiteOr(v.z, 0));
  }
  return out.set(finiteOr(v[0], 0), finiteOr(v[1], 0), finiteOr(v[2], 0));
}

function sphericalToWorldDir(
  elevationDeg: number,
  azimuthDeg: number,
  northAzimuthDeg: number,
): THREE.Vector3 {
  const el = elevationDeg * DEG2RAD;
  const az = (azimuthDeg + northAzimuthDeg) * DEG2RAD;
  const cosEl = Math.cos(el);
  return new THREE.Vector3(cosEl * Math.sin(az), Math.sin(el), -cosEl * Math.cos(az)).normalize();
}

function computeSolarAltitudeAzimuth(
  hour: number,
  doy: number,
  latRad: number,
  longitudeDeg: number,
): { elevationDeg: number; azimuthDeg: number; hourAngleRad: number } {
  const gamma = ((2 * Math.PI) / 365) * (doy - 1 + (hour - 12) / 24);
  const eqtime =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));
  const decl =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);

  const trueSolarMin = (((hour * 60 + eqtime + 4 * longitudeDeg) % 1440) + 1440) % 1440;
  const haDeg = trueSolarMin / 4 - 180;
  const haRad = haDeg * DEG2RAD;

  const sinLat = Math.sin(latRad);
  const cosLat = Math.cos(latRad);
  const sinDecl = Math.sin(decl);
  const cosDecl = Math.cos(decl);

  const cosZenith = clamp(sinLat * sinDecl + cosLat * cosDecl * Math.cos(haRad), -1, 1);
  const zenithRad = Math.acos(cosZenith);
  const elevationDeg = 90 - zenithRad * RAD2DEG;

  const azRad = Math.atan2(
    Math.sin(haRad),
    Math.cos(haRad) * sinLat - Math.tan(decl) * cosLat,
  );
  const azimuthDeg = (azRad * RAD2DEG + 180 + 360) % 360;

  return { elevationDeg, azimuthDeg, hourAngleRad: haRad };
}

function classifyPhase(sunElevationDeg: number): DayNightPhase {
  if (sunElevationDeg > 6) return "day";
  if (sunElevationDeg > 0) return "golden";
  if (sunElevationDeg > -6) return "civil-twilight";
  if (sunElevationDeg > -12) return "nautical-twilight";
  if (sunElevationDeg > -18) return "astronomical-twilight";
  return "night";
}

function solarKelvinFromElevation(elevationDeg: number): number {
  if (elevationDeg <= -6) return 1900;
  const low = smoothstep(-2, 8, elevationDeg);
  const mid = smoothstep(6, 32, elevationDeg);
  const high = smoothstep(30, 70, elevationDeg);
  return 1900 + low * 1700 + mid * 1800 + high * 450;
}

function atmosphericTransmittance(elevationDeg: number): number {
  if (elevationDeg <= -2) return 0;
  const horizonFade = smoothstep(-1.2, 2.5, elevationDeg);
  const clampedEl = Math.max(0.5, elevationDeg);
  const sinEl = Math.sin(clampedEl * DEG2RAD);
  const airMass = 1 / (sinEl + 0.50572 * Math.pow(clampedEl + 6.07995, -1.6364));
  const extinct = Math.exp(-0.14 * airMass);
  return horizonFade * clamp01(extinct * 1.15);
}

const ZENITH_DAY = new THREE.Color(0x2d68b8);
const ZENITH_GOLDEN = new THREE.Color(0x3a5488);
const ZENITH_TWILIGHT = new THREE.Color(0x162246);
const ZENITH_NIGHT = new THREE.Color(0x050914);

const HORIZON_DAY = new THREE.Color(0xcde2f2);
const HORIZON_GOLDEN = new THREE.Color(0xf29f64);
const HORIZON_TWILIGHT = new THREE.Color(0x52456e);
const HORIZON_NIGHT = new THREE.Color(0x111a2e);

const GROUND_DAY = new THREE.Color(0x5a574d);
const GROUND_GOLDEN = new THREE.Color(0x4f3829);
const GROUND_NIGHT = new THREE.Color(0x0a0d16);

const PURKINJE_WHITE = new THREE.Color(0xffffff);
const PURKINJE_BLUE = new THREE.Color(0x7ca6dc);

export function createDayNightCycle(opts: DayNightCycleOptions = {}): DayNightCycle {
  const defaultLat = clamp(finiteOr(opts.latitudeDeg, 40), -89.5, 89.5);
  const longitudeDeg = clamp(finiteOr(opts.longitudeDeg, 0), -180, 180);
  const defaultDoy = clamp(Math.round(finiteOr(opts.dayOfYear, 105)), 1, 365);
  const northAzimuthDeg = finiteOr(opts.northAzimuthDeg, 0);
  const moonPhaseOffset = ((finiteOr(opts.moonPhaseOffset, 0.5) % 1) + 1) % 1;
  const sunBaseIntensity = Math.max(0, finiteOr(opts.sunBaseIntensity, 3.2));
  const moonBaseIntensity = Math.max(0, finiteOr(opts.moonBaseIntensity, 0.48));
  const baseExposure = Math.max(0.05, finiteOr(opts.baseExposure, 1));
  const nightExposureBoost = clamp(finiteOr(opts.nightExposureBoost, 0.35), 0, 2);

  return {
    at(hourOfDay: number, dayOfYear = defaultDoy, latitudeDeg = defaultLat): DayNightSample {
      const safeHour = Number.isFinite(hourOfDay) ? ((hourOfDay % 24) + 24) % 24 : 12;
      const safeDoy =
        ((((Math.floor(Number.isFinite(dayOfYear) ? dayOfYear : defaultDoy) - 1) % 365) + 365) %
          365) +
        1;
      const safeLat = clamp(Number.isFinite(latitudeDeg) ? latitudeDeg : defaultLat, -89.5, 89.5);
      const latRad = safeLat * DEG2RAD;

      const solar = computeSolarAltitudeAzimuth(safeHour, safeDoy, latRad, longitudeDeg);
      const sunEl = solar.elevationDeg;
      const sunAz = solar.azimuthDeg;
      const sunDir = sphericalToWorldDir(sunEl, sunAz, northAzimuthDeg);

      const totalDays = safeDoy + safeHour / 24;
      const lunarPhase = (((totalDays / SYNODIC_MONTH_DAYS + moonPhaseOffset) % 1) + 1) % 1;
      const moonIllumination = 0.5 * (1 - Math.cos(2 * Math.PI * lunarPhase));

      const moonDecl =
        23.44 * DEG2RAD * Math.sin((2 * Math.PI * totalDays) / SIDEREAL_MONTH_DAYS);
      const moonHa = solar.hourAngleRad - 2 * Math.PI * lunarPhase;
      const sinLat = Math.sin(latRad);
      const cosLat = Math.cos(latRad);
      const cosMoonZenith = clamp(
        sinLat * Math.sin(moonDecl) + cosLat * Math.cos(moonDecl) * Math.cos(moonHa),
        -1,
        1,
      );
      const moonEl = 90 - Math.acos(cosMoonZenith) * RAD2DEG;
      const moonAzRad = Math.atan2(
        Math.sin(moonHa),
        Math.cos(moonHa) * sinLat - Math.tan(moonDecl) * cosLat,
      );
      const moonAz = (moonAzRad * RAD2DEG + 180 + 360) % 360;
      const moonDir = sphericalToWorldDir(moonEl, moonAz, northAzimuthDeg);
      const moonAboveHorizon = moonEl > 0;

      const phase = classifyPhase(sunEl);
      const dayFactor = smoothstep(-2, 12, sunEl);
      const goldenFactor = smoothstep(-4, 2, sunEl) * (1 - smoothstep(5, 16, sunEl));
      const civilTwilight = smoothstep(-6, 0, sunEl);
      const nauticalTwilight = smoothstep(-12, -6, sunEl);
      const astronomicalTwilight = smoothstep(-18, -12, sunEl);
      const uNight = 1 - smoothstep(-6, 4, sunEl);

      const sunKelvin = solarKelvinFromElevation(sunEl);
      const sunColor = new THREE.Color(kelvinToHex(sunKelvin));
      const sunTrans = atmosphericTransmittance(sunEl);
      const sunIlluminance = 100000 * sunTrans * Math.max(0, Math.sin(Math.max(0, sunEl) * DEG2RAD));
      const sunIntensity = sunBaseIntensity * sunTrans;

      const moonTrans = atmosphericTransmittance(moonEl);
      const moonColor = new THREE.Color(kelvinToHex(4600 + smoothstep(0, 25, moonEl) * 2600));
      const moonIlluminance =
        0.27 * moonIllumination * moonTrans * Math.max(0, Math.sin(Math.max(0, moonEl) * DEG2RAD));
      const moonIntensity = moonBaseIntensity * moonIllumination * moonTrans * (0.25 + 0.75 * uNight);
      const moonToSunRatio =
        sunIlluminance > 1e-3 ? moonIlluminance / sunIlluminance : moonIlluminance > 0 ? 1 : 0;

      const purkinjeFactor = smoothstep(0.3, 0.95, uNight);
      const purkinjeExposure = baseExposure * (1 + nightExposureBoost * purkinjeFactor);
      const purkinjeBlueShift = PURKINJE_WHITE.clone().lerp(PURKINJE_BLUE, purkinjeFactor * 0.65);

      const skyZenithColor = ZENITH_NIGHT.clone()
        .lerp(ZENITH_TWILIGHT, astronomicalTwilight)
        .lerp(ZENITH_GOLDEN, goldenFactor)
        .lerp(ZENITH_DAY, dayFactor);
      const skyHorizonColor = HORIZON_NIGHT.clone()
        .lerp(HORIZON_TWILIGHT, nauticalTwilight)
        .lerp(HORIZON_GOLDEN, goldenFactor)
        .lerp(HORIZON_DAY, dayFactor);
      const groundBounceColor = GROUND_NIGHT.clone()
        .lerp(GROUND_GOLDEN, goldenFactor * 0.8 + civilTwilight * 0.2)
        .lerp(GROUND_DAY, dayFactor);
      const fogColor = skyHorizonColor.clone().lerp(skyZenithColor, 0.22);

      const useSun = sunIntensity >= moonIntensity * 0.75 && sunEl > -2;
      const dominantLight: "sun" | "moon" = useSun ? "sun" : "moon";
      const dominantDir = (useSun ? sunDir : moonDir).clone();
      const dominantColor = (useSun ? sunColor : moonColor).clone();
      const dominantIntensity = useSun ? sunIntensity : moonIntensity;

      return {
        hourOfDay: safeHour,
        dayOfYear: safeDoy,
        latitudeDeg: safeLat,
        phase,
        sunElevationDeg: sunEl,
        sunAzimuthDeg: sunAz,
        sunDir,
        sunKelvin,
        sunColor,
        sunIlluminance,
        sunIntensity,
        moonElevationDeg: moonEl,
        moonAzimuthDeg: moonAz,
        moonDir,
        moonAboveHorizon,
        lunarPhase,
        moonIllumination,
        moonColor,
        moonIlluminance,
        moonIntensity,
        moonToSunRatio,
        dayFactor,
        goldenFactor,
        civilTwilight,
        nauticalTwilight,
        astronomicalTwilight,
        uNight,
        purkinjeFactor,
        purkinjeExposure,
        purkinjeBlueShift,
        skyZenithColor,
        skyHorizonColor,
        groundBounceColor,
        fogColor,
        dominantLight,
        dominantDir,
        dominantColor,
        dominantIntensity,
      };
    },
  };
}

export function createSkyProbeCache(
  renderer: THREE.WebGPURenderer,
  bakeFn: SkyProbeBakeFn,
  opts: SkyProbeCacheOptions = {},
): SkyProbeCache {
  const elStep = Math.max(0.25, finiteOr(opts.elevationStepDeg, 2));
  const azStep = Math.max(0, finiteOr(opts.azimuthStepDeg, 0));
  const maxEntries = clamp(Math.round(finiteOr(opts.maxEntries, 24)), 2, 128);
  const entries = new Map<string, EnvironmentHandle>();

  const quantize = (elDeg: number, azDeg = 0) => {
    const qEl = Math.round(clamp(finiteOr(elDeg, 0), -90, 90) / elStep) * elStep;
    const qAz =
      azStep > 0
        ? (Math.round((((finiteOr(azDeg, 0) % 360) + 360) % 360) / azStep) * azStep) % 360
        : 0;
    const key = `${qEl.toFixed(3)}:${qAz.toFixed(3)}`;
    return { key, qEl, qAz };
  };

  const get = (sunElevationDeg: number, sunAzimuthDeg = 0): EnvironmentHandle => {
    const { key, qEl, qAz } = quantize(sunElevationDeg, sunAzimuthDeg);
    const existing = entries.get(key);
    if (existing) {
      entries.delete(key);
      entries.set(key, existing);
      return existing;
    }
    const handle = bakeFn(renderer, qEl, qAz);
    entries.set(key, handle);
    while (entries.size > maxEntries) {
      const oldest = entries.entries().next().value as [string, EnvironmentHandle] | undefined;
      if (!oldest) break;
      entries.delete(oldest[0]);
      oldest[1].dispose();
    }
    return handle;
  };

  const has = (sunElevationDeg: number, sunAzimuthDeg = 0): boolean => {
    const { key } = quantize(sunElevationDeg, sunAzimuthDeg);
    return entries.has(key);
  };

  const clear = () => {
    for (const handle of entries.values()) {
      handle.dispose();
    }
    entries.clear();
  };

  return {
    get,
    has,
    size: () => entries.size,
    clear,
    dispose: clear,
  };
}

interface BoltSegment {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  width: number;
  brightness: number;
}

function evaluateStrikeEnvelope(age: number, duration: number, seed: number): number {
  if (age < 0 || age > duration || !(duration > 0)) return 0;
  const u = age / duration;
  const subCount = 2 + Math.floor(hashFloat(seed, 91, 1) * 3);
  let env = 0;
  for (let i = 0; i < subCount; i++) {
    const peakT =
      i === 0
        ? 0.08 + hashFloat(seed, 101, i) * 0.06
        : 0.22 + (i / subCount) * 0.56 + hashFloat(seed, 107, i) * 0.08;
    const amp = i === 0 ? 1.0 : 0.42 + hashFloat(seed, 113, i) * 0.45;
    const width = i === 0 ? 0.075 : 0.055;
    const dt = u - peakT;
    const pulse =
      dt < 0
        ? Math.exp(-Math.pow(dt / (width * 0.42), 2))
        : Math.exp(-dt / (width * 1.45));
    env = Math.max(env, amp * pulse);
  }
  const fadeOut = 1 - smoothstep(0.78, 1.0, u);
  return clamp01(env * fadeOut);
}

function generateBoltSegments(
  origin: THREE.Vector3,
  impact: THREE.Vector3,
  seed: number,
  trunkWidth: number,
  branchDepth: number,
  branchChance: number,
  maxSegments: number,
): BoltSegment[] {
  const out: BoltSegment[] = [];

  const subdivide = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    depth: number,
    width: number,
    brightness: number,
    nodeId: number,
  ) => {
    if (out.length >= maxSegments) return;
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    if (depth <= 0 || len < 0.35 || out.length >= maxSegments - 1) {
      out.push({ ax, ay, az, bx, by, bz, width, brightness });
      return;
    }

    const jitter = len * 0.22;
    const mx = (ax + bx) * 0.5 + (hashFloat(seed, nodeId, 1) * 2 - 1) * jitter;
    const my = (ay + by) * 0.5 + (hashFloat(seed, nodeId, 2) * 2 - 1) * jitter * 0.35;
    const mz = (az + bz) * 0.5 + (hashFloat(seed, nodeId, 3) * 2 - 1) * jitter;

    subdivide(ax, ay, az, mx, my, mz, depth - 1, width, brightness, nodeId * 3 + 1);
    subdivide(mx, my, mz, bx, by, bz, depth - 1, width * 0.94, brightness, nodeId * 3 + 2);

    if (depth >= 2 && out.length < maxSegments - 2 && hashFloat(seed, nodeId, 7) < branchChance) {
      const bScale = 0.38 + hashFloat(seed, nodeId, 9) * 0.32;
      const spreadX = (hashFloat(seed, nodeId, 11) * 2 - 1) * len * 0.65;
      const spreadZ = (hashFloat(seed, nodeId, 13) * 2 - 1) * len * 0.65;
      const endX = mx + dx * bScale + spreadX;
      const endY = my + dy * bScale - len * 0.12;
      const endZ = mz + dz * bScale + spreadZ;
      subdivide(
        mx,
        my,
        mz,
        endX,
        endY,
        endZ,
        Math.max(1, depth - 2),
        width * 0.55,
        brightness * 0.65,
        nodeId * 3 + 3,
      );
    }
  };

  subdivide(
    origin.x,
    origin.y,
    origin.z,
    impact.x,
    impact.y,
    impact.z,
    branchDepth,
    trunkWidth,
    1.0,
    1,
  );
  return out;
}

const _segDir = new THREE.Vector3();
const _segSideA = new THREE.Vector3();
const _segSideB = new THREE.Vector3();
const _segUp = new THREE.Vector3(0, 1, 0);
const _segAlt = new THREE.Vector3(1, 0, 0);

function writeCrossedRibbonGeometry(
  geo: THREE.BufferGeometry,
  segments: readonly BoltSegment[],
  widthScale: number,
  color: THREE.Color,
): void {
  const posAttr = geo.getAttribute("position") as THREE.BufferAttribute;
  const colAttr = geo.getAttribute("color") as THREE.BufferAttribute;
  const pos = posAttr.array as Float32Array;
  const col = colAttr.array as Float32Array;
  const maxSegs = Math.floor(pos.length / (12 * 3));
  const count = Math.min(segments.length, maxSegs);

  let vOffset = 0;
  for (let i = 0; i < count; i++) {
    const s = segments[i]!;
    _segDir.set(s.bx - s.ax, s.by - s.ay, s.bz - s.az);
    const len = _segDir.length();
    if (!(len > 1e-5)) continue;
    _segDir.divideScalar(len);

    const ref = Math.abs(_segDir.dot(_segUp)) > 0.92 ? _segAlt : _segUp;
    _segSideA.crossVectors(_segDir, ref).normalize();
    _segSideB.crossVectors(_segDir, _segSideA).normalize();

    const halfW = s.width * widthScale * 0.5;
    const br = s.brightness;
    const cr = color.r * br;
    const cg = color.g * br;
    const cb = color.b * br;

    for (let plane = 0; plane < 2; plane++) {
      const side = plane === 0 ? _segSideA : _segSideB;
      const ox = side.x * halfW;
      const oy = side.y * halfW;
      const oz = side.z * halfW;

      const x0 = s.ax - ox;
      const y0 = s.ay - oy;
      const z0 = s.az - oz;
      const x1 = s.ax + ox;
      const y1 = s.ay + oy;
      const z1 = s.az + oz;
      const x2 = s.bx + ox;
      const y2 = s.by + oy;
      const z2 = s.bz + oz;
      const x3 = s.bx - ox;
      const y3 = s.by - oy;
      const z3 = s.bz - oz;

      const pts = [
        x0, y0, z0,
        x1, y1, z1,
        x2, y2, z2,
        x0, y0, z0,
        x2, y2, z2,
        x3, y3, z3,
      ];
      for (let k = 0; k < 18; k += 3) {
        pos[vOffset] = pts[k]!;
        pos[vOffset + 1] = pts[k + 1]!;
        pos[vOffset + 2] = pts[k + 2]!;
        col[vOffset] = cr;
        col[vOffset + 1] = cg;
        col[vOffset + 2] = cb;
        vOffset += 3;
      }
    }
  }

  if (vOffset < pos.length) {
    pos.fill(0, vOffset);
    col.fill(0, vOffset);
  }
  posAttr.needsUpdate = true;
  colAttr.needsUpdate = true;
  geo.setDrawRange(0, vOffset / 3);
  geo.computeBoundingSphere();
}

export function createStormLightning(
  scene: THREE.Scene,
  opts: StormLightningOptions = {},
): StormLightningHandle {
  const seed = Math.round(finiteOr(opts.seed, 104729));
  const avgInterval = Math.max(0.5, finiteOr(opts.avgInterval, 6));
  const strikeChance = clamp01(finiteOr(opts.strikeChance, 0.78));
  const center = opts.center ? readVec3(new THREE.Vector3(), opts.center) : new THREE.Vector3(0, 0, 0);
  const radius = Math.max(2, finiteOr(opts.radius, 45));
  const cloudHeight = Math.max(5, finiteOr(opts.cloudHeight, 38));
  const groundY = finiteOr(opts.groundY, 0);
  const trunkWidth = Math.max(0.04, finiteOr(opts.trunkWidth, 0.32));
  const haloScale = Math.max(1.5, finiteOr(opts.haloScale, 4.2));
  const branchDepth = clamp(Math.round(finiteOr(opts.branchDepth, 4)), 2, 6);
  const branchChance = clamp01(finiteOr(opts.branchChance, 0.55));
  const maxSegments = clamp(Math.round(finiteOr(opts.maxSegments, 96)), 16, 512);
  const haloColor = new THREE.Color(opts.color ?? 0x8ebcff);
  const coreColor = new THREE.Color(opts.coreColor ?? 0xf4f9ff);
  const baseCloudLightIntensity = Math.max(0, finiteOr(opts.cloudLightIntensity, 140));
  const baseDirLightIntensity = Math.max(0, finiteOr(opts.directionalLightIntensity, 5.5));
  const cloudLightDistance = Math.max(10, finiteOr(opts.cloudLightDistance, 140));
  const listenerPos = opts.listenerPosition
    ? readVec3(new THREE.Vector3(), opts.listenerPosition)
    : center.clone();
  const speedOfSound = Math.max(50, finiteOr(opts.speedOfSound, 343));

  const maxVertices = maxSegments * 12;
  const makeBoltGeo = () => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(maxVertices * 3), 3));
    geo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(maxVertices * 3), 3));
    geo.setDrawRange(0, 0);
    return geo;
  };

  const makeMaxBlendMat = () =>
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
      blending: THREE.CustomBlending,
      blendEquation: THREE.MaxEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
    });

  const coreGeo = makeBoltGeo();
  const haloGeo = makeBoltGeo();
  const coreMat = makeMaxBlendMat();
  const haloMat = makeMaxBlendMat();

  const coreMesh = new THREE.Mesh(coreGeo, coreMat);
  coreMesh.name = "StormLightningCore";
  coreMesh.frustumCulled = false;
  coreMesh.visible = false;

  const haloMesh = new THREE.Mesh(haloGeo, haloMat);
  haloMesh.name = "StormLightningHalo";
  haloMesh.frustumCulled = false;
  haloMesh.visible = false;

  const cloudLight = new THREE.PointLight(haloColor.clone(), 0, cloudLightDistance, 1.5);
  cloudLight.name = "StormLightningCloudFlash";

  const flashLight = new THREE.DirectionalLight(coreColor.clone(), 0);
  flashLight.name = "StormLightningDirFlash";

  const group = new THREE.Group();
  group.name = "StormLightning";
  group.add(haloMesh, coreMesh, cloudLight, flashLight, flashLight.target);
  scene.add(group);

  const strikeForWindow = (windowIndex: number): Omit<LightningStrikeEvent, "age" | "flashFactor"> | null => {
    if (windowIndex < 0) return null;
    const strikeSeed = pcgUint((windowIndex + 1) * 2654435761 ^ seed);
    if (hashFloat(strikeSeed, 1, 0) > strikeChance) return null;

    const startOffset = (0.12 + hashFloat(strikeSeed, 2, 0) * 0.72) * avgInterval;
    const startTime = windowIndex * avgInterval + startOffset;
    const duration = 0.28 + hashFloat(strikeSeed, 3, 0) * 0.34;
    const intensity = 0.65 + hashFloat(strikeSeed, 4, 0) * 0.55;

    const angle = hashFloat(strikeSeed, 5, 0) * Math.PI * 2;
    const distFromCenter = Math.sqrt(hashFloat(strikeSeed, 6, 0)) * radius;
    const ox = center.x + Math.cos(angle) * distFromCenter;
    const oz = center.z + Math.sin(angle) * distFromCenter;
    const oy = groundY + cloudHeight * (0.85 + hashFloat(strikeSeed, 7, 0) * 0.3);

    const driftX = (hashFloat(strikeSeed, 8, 0) * 2 - 1) * radius * 0.16;
    const driftZ = (hashFloat(strikeSeed, 9, 0) * 2 - 1) * radius * 0.16;
    const origin = new THREE.Vector3(ox, oy, oz);
    const impact = new THREE.Vector3(ox + driftX, groundY, oz + driftZ);
    const distance = impact.distanceTo(listenerPos);

    return {
      id: `strike-${windowIndex}`,
      index: windowIndex,
      seed: strikeSeed,
      startTime,
      duration,
      intensity,
      origin,
      impact,
      distance,
      thunderDelaySec: distance / speedOfSound,
    };
  };

  const strikesAt = (t: number): LightningStrikeEvent[] => {
    const safeT = Number.isFinite(t) ? t : 0;
    const baseWindow = Math.floor(safeT / avgInterval);
    const active: LightningStrikeEvent[] = [];
    for (let k = baseWindow - 1; k <= baseWindow + 1; k++) {
      const s = strikeForWindow(k);
      if (!s) continue;
      const age = safeT - s.startTime;
      if (age < 0 || age > s.duration) continue;
      const flashFactor = evaluateStrikeEnvelope(age, s.duration, s.seed) * s.intensity;
      if (flashFactor > 1e-4) {
        active.push({ ...s, age, flashFactor });
      }
    }
    return active;
  };

  const strikesInRange = (tStart: number, tEnd: number): LightningStrikeEvent[] => {
    const lo = Math.min(finiteOr(tStart, 0), finiteOr(tEnd, 0));
    const hi = Math.max(finiteOr(tStart, 0), finiteOr(tEnd, 0));
    const kMin = Math.max(0, Math.floor(lo / avgInterval) - 1);
    const kMax = Math.floor(hi / avgInterval) + 1;
    const list: LightningStrikeEvent[] = [];
    for (let k = kMin; k <= kMax; k++) {
      const s = strikeForWindow(k);
      if (!s) continue;
      if (s.startTime >= lo && s.startTime <= hi) {
        list.push({ ...s, age: 0, flashFactor: s.intensity });
      }
    }
    return list;
  };

  let builtStrikeIndex = -1;
  let disposed = false;

  const at = (t: number): StormLightningFrame => {
    if (disposed) {
      return {
        active: false,
        flashIntensity: 0,
        cloudLightIntensity: 0,
        directionalLightIntensity: 0,
        activeStrike: null,
        strikes: [],
      };
    }

    const strikes = strikesAt(t);
    if (strikes.length === 0) {
      coreMesh.visible = false;
      haloMesh.visible = false;
      coreMat.opacity = 0;
      haloMat.opacity = 0;
      cloudLight.intensity = 0;
      flashLight.intensity = 0;
      return {
        active: false,
        flashIntensity: 0,
        cloudLightIntensity: 0,
        directionalLightIntensity: 0,
        activeStrike: null,
        strikes,
      };
    }

    let primary = strikes[0]!;
    let combinedFlash = 0;
    for (const s of strikes) {
      combinedFlash = Math.max(combinedFlash, s.flashFactor);
      if (s.flashFactor > primary.flashFactor) primary = s;
    }

    if (builtStrikeIndex !== primary.index) {
      const segments = generateBoltSegments(
        primary.origin,
        primary.impact,
        primary.seed,
        trunkWidth,
        branchDepth,
        branchChance,
        maxSegments,
      );
      writeCrossedRibbonGeometry(coreGeo, segments, 1.0, coreColor);
      writeCrossedRibbonGeometry(haloGeo, segments, haloScale, haloColor);
      builtStrikeIndex = primary.index;
    }

    const flashIntensity = clamp(combinedFlash, 0, 1.5);
    coreMesh.visible = true;
    haloMesh.visible = true;
    coreMat.opacity = clamp01(flashIntensity * 1.1);
    haloMat.opacity = clamp01(flashIntensity * 0.68);

    cloudLight.position.copy(primary.origin);
    cloudLight.intensity = baseCloudLightIntensity * flashIntensity;

    flashLight.position.copy(primary.origin);
    flashLight.target.position.copy(center);
    flashLight.target.updateMatrixWorld();
    flashLight.intensity = baseDirLightIntensity * flashIntensity;

    return {
      active: true,
      flashIntensity,
      cloudLightIntensity: cloudLight.intensity,
      directionalLightIntensity: flashLight.intensity,
      activeStrike: primary,
      strikes,
    };
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    scene.remove(group);
    coreGeo.dispose();
    haloGeo.dispose();
    coreMat.dispose();
    haloMat.dispose();
    cloudLight.dispose();
    flashLight.dispose();
  };

  return {
    group,
    coreMesh,
    haloMesh,
    cloudLight,
    flashLight,
    strikesAt,
    strikesInRange,
    at,
    dispose,
  };
}
