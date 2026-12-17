import * as THREE from "three";

import jerlovWaterTable from "../../../skill-data/pbr-tables/jerlov-water.json";
import physicallyBasedTable from "../../../skill-data/pbr-tables/physically-based-materials.json";

interface RawColorEntry {
  colorSpace: string;
  color: readonly number[];
}

interface RawSpecularEntry {
  format?: readonly string[];
  color?: readonly RawColorEntry[];
}

interface RawVolumeCoefficients {
  absorption?: readonly RawColorEntry[];
  scattering?: readonly RawColorEntry[];
  anisotropy?: readonly RawColorEntry[];
}

interface RawComplexIorEntry {
  colorSpace: string;
  n: readonly number[];
  k: readonly number[];
}

interface RawPhysicalMaterial {
  name: string;
  color?: readonly RawColorEntry[];
  metalness?: number;
  specularColor?: readonly RawSpecularEntry[];
  roughness?: number;
  ior?: number;
  complexIor?: readonly RawComplexIorEntry[];
  transmission?: number;
  transmissionDepth?: number;
  transmissionDispersion?: number;
  diffuseRoughness?: number;
  thinFilmThickness?: readonly number[];
  thinFilmIor?: number;
  subsurfaceRadius?: readonly number[];
  volumeCoefficients?: RawVolumeCoefficients;
  density?: readonly number[];
  category?: readonly string[];
  group?: string;
  tags?: readonly string[];
  description?: string;
}

export type RgbTuple = readonly [number, number, number];

export interface PhysicalMaterialData {
  readonly name: string;
  readonly colorLinear: RgbTuple;
  readonly colorSrgb: RgbTuple;
  readonly f0Linear: RgbTuple | null;
  readonly metalness: number;
  readonly roughness: number;
  readonly ior: number;
  readonly transmission: number;
  readonly transmissionDepth: number | null;
  readonly abbeNumber: number | null;
  readonly dispersion: number;
  readonly diffuseRoughness: number;
  readonly thinFilmThicknessRange: readonly [number, number] | null;
  readonly thinFilmIor: number | null;
  readonly attenuationColorLinear: RgbTuple | null;
  readonly attenuationDistance: number | null;
  readonly subsurfaceRadius: RgbTuple | null;
  readonly complexIor: { readonly n: RgbTuple; readonly k: RgbTuple } | null;
  readonly category: readonly string[];
  readonly group: string | null;
  readonly tags: readonly string[];
}

function linearChannelToSrgb(c: number): number {
  const v = Math.max(0, Math.min(1, c));
  return v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
}

function toRgbTuple(arr: readonly number[] | undefined, fallback: RgbTuple): RgbTuple {
  if (!arr || arr.length < 3) return fallback;
  return [arr[0] ?? fallback[0], arr[1] ?? fallback[1], arr[2] ?? fallback[2]];
}

function pickLinearSrgbColor(entries: readonly RawColorEntry[] | undefined): RgbTuple | null {
  if (!entries || entries.length === 0) return null;
  const linear = entries.find((e) => e.colorSpace === "srgb-linear") ?? entries[0];
  return linear ? toRgbTuple(linear.color, [1, 1, 1]) : null;
}

function normalizeLookupKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

function parseRawMaterial(raw: RawPhysicalMaterial): PhysicalMaterialData {
  const colorLinear = pickLinearSrgbColor(raw.color) ?? ([0.5, 0.5, 0.5] as const);
  const colorSrgb: RgbTuple = [
    linearChannelToSrgb(colorLinear[0]),
    linearChannelToSrgb(colorLinear[1]),
    linearChannelToSrgb(colorLinear[2]),
  ];

  let f0Linear: RgbTuple | null = null;
  if (raw.specularColor && raw.specularColor.length > 0) {
    const f82 = raw.specularColor.find((s) => s.format?.includes("F82"));
    const preferred = f82 ?? raw.specularColor[0];
    f0Linear = pickLinearSrgbColor(preferred?.color);
  }

  const metalness = THREE.MathUtils.clamp(raw.metalness ?? 0, 0, 1);
  const roughness = THREE.MathUtils.clamp(raw.roughness ?? 0.5, 0, 1);
  const ior = raw.ior ?? 1.5;
  const transmission = THREE.MathUtils.clamp(raw.transmission ?? 0, 0, 1);
  const transmissionDepth = raw.transmissionDepth ?? null;
  const abbeNumber =
    typeof raw.transmissionDispersion === "number" && raw.transmissionDispersion > 0
      ? raw.transmissionDispersion
      : null;
  const dispersion = abbeNumber !== null ? 20 / abbeNumber : 0;
  const diffuseRoughness = THREE.MathUtils.clamp(raw.diffuseRoughness ?? 0, 0, 1);

  let thinFilmThicknessRange: readonly [number, number] | null = null;
  if (raw.thinFilmThickness && raw.thinFilmThickness.length >= 2) {
    const minT = raw.thinFilmThickness[0] ?? 100;
    const maxT = raw.thinFilmThickness[1] ?? minT;
    thinFilmThicknessRange = [Math.min(minT, maxT), Math.max(minT, maxT)];
  }
  const thinFilmIor = typeof raw.thinFilmIor === "number" ? raw.thinFilmIor : null;

  let attenuationColorLinear: RgbTuple | null = null;
  let attenuationDistance: number | null = null;
  const absorption = pickLinearSrgbColor(raw.volumeCoefficients?.absorption);
  if (absorption) {
    attenuationDistance = transmissionDepth && transmissionDepth > 0 ? transmissionDepth : 1;
    attenuationColorLinear = [
      Math.exp(-Math.max(absorption[0], 0) * attenuationDistance),
      Math.exp(-Math.max(absorption[1], 0) * attenuationDistance),
      Math.exp(-Math.max(absorption[2], 0) * attenuationDistance),
    ];
  } else if (transmission > 0 && transmissionDepth && transmissionDepth > 0) {
    attenuationDistance = transmissionDepth;
    attenuationColorLinear = colorLinear;
  }

  const subsurfaceRadius =
    raw.subsurfaceRadius && raw.subsurfaceRadius.length >= 3
      ? toRgbTuple(raw.subsurfaceRadius, [0, 0, 0])
      : null;

  let complexIor: { readonly n: RgbTuple; readonly k: RgbTuple } | null = null;
  if (raw.complexIor && raw.complexIor.length > 0) {
    const entry = raw.complexIor.find((e) => e.colorSpace === "srgb-linear") ?? raw.complexIor[0];
    if (entry) {
      complexIor = Object.freeze({
        n: toRgbTuple(entry.n, [1, 1, 1]),
        k: toRgbTuple(entry.k, [0, 0, 0]),
      });
    }
  }

  return Object.freeze({
    name: raw.name,
    colorLinear,
    colorSrgb,
    f0Linear,
    metalness,
    roughness,
    ior,
    transmission,
    transmissionDepth,
    abbeNumber,
    dispersion,
    diffuseRoughness,
    thinFilmThicknessRange,
    thinFilmIor,
    attenuationColorLinear,
    attenuationDistance,
    subsurfaceRadius,
    complexIor,
    category: Object.freeze([...(raw.category ?? [])]),
    group: raw.group ?? null,
    tags: Object.freeze([...(raw.tags ?? [])]),
  });
}

const MATERIAL_DATA_LIST: readonly PhysicalMaterialData[] = Object.freeze(
  (physicallyBasedTable.data as readonly RawPhysicalMaterial[]).map(parseRawMaterial),
);

const MATERIAL_BY_KEY = new Map<string, PhysicalMaterialData>();
for (const entry of MATERIAL_DATA_LIST) {
  MATERIAL_BY_KEY.set(normalizeLookupKey(entry.name), entry);
}

export function listPhysicalMaterialNames(): readonly string[] {
  return MATERIAL_DATA_LIST.map((m) => m.name);
}

export function getPhysicalMaterialData(name: string): PhysicalMaterialData {
  const key = normalizeLookupKey(name);
  const exact = MATERIAL_BY_KEY.get(key);
  if (exact) return exact;

  const byTag = MATERIAL_DATA_LIST.find((m) =>
    m.tags.some((t) => normalizeLookupKey(t) === key),
  );
  if (byTag) return byTag;

  throw new Error(
    `Unknown physical material "${name}". Use listPhysicalMaterialNames() to inspect the ${MATERIAL_DATA_LIST.length} calibrated entries.`,
  );
}

export type CalibratedMaterialOverrides = THREE.MeshPhysicalMaterialParameters;

export function createCalibratedMaterial(
  name: string,
  overrides: CalibratedMaterialOverrides = {},
): THREE.MeshPhysicalMaterial {
  const data = getPhysicalMaterialData(name);
  const color = new THREE.Color().setRGB(
    data.colorLinear[0],
    data.colorLinear[1],
    data.colorLinear[2],
  );

  const params: THREE.MeshPhysicalMaterialParameters = {
    name: data.name,
    color,
    metalness: data.metalness,
    roughness: data.roughness,
    ior: data.ior,
    transmission: data.transmission,
    dispersion: data.dispersion,
    diffuseRoughness: data.diffuseRoughness,
  };

  if (data.transmission > 0) {
    params.thickness = data.transmissionDepth ?? 0.2;
    if (data.attenuationColorLinear) {
      params.attenuationColor = new THREE.Color().setRGB(
        data.attenuationColorLinear[0],
        data.attenuationColorLinear[1],
        data.attenuationColorLinear[2],
      );
    }
    if (data.attenuationDistance !== null) {
      params.attenuationDistance = data.attenuationDistance;
    }
  }

  if (data.thinFilmThicknessRange) {
    params.iridescence = 1.0;
    params.iridescenceIOR = data.thinFilmIor ?? 1.3;
    params.iridescenceThicknessMinimum = data.thinFilmThicknessRange[0];
    params.iridescenceThicknessMaximum = data.thinFilmThicknessRange[1];
  }

  if (data.f0Linear && data.metalness < 0.5) {
    params.specularColor = new THREE.Color().setRGB(
      data.f0Linear[0],
      data.f0Linear[1],
      data.f0Linear[2],
    );
  }

  return new THREE.MeshPhysicalMaterial({
    ...params,
    ...overrides,
  });
}

export const JERLOV_WATER_TYPES = [
  "I",
  "IA",
  "IB",
  "II",
  "III",
  "1C",
  "3C",
  "5C",
  "7C",
  "9C",
] as const;

export type JerlovWaterType = (typeof JERLOV_WATER_TYPES)[number];
export type JerlovWaterModel = "solonenko2015" | "williamson2022";
export type JerlovWaterRange = "linear_srgb_2m" | "linear_srgb_5m" | "acescg_10m";

interface RawJerlovBand {
  distance_range_m?: readonly number[];
  sigmaA?: readonly number[];
  sigmaS?: readonly number[];
  sigmaT?: readonly number[];
  albedo?: readonly number[];
  error?: string;
}

interface RawJerlovType {
  type: string;
  category: "oceanic" | "coastal";
  kd_jerlov1976_rgb_per_m: readonly number[];
  nearest_petzold_station: string;
  henyey_greenstein_g: number;
  solonenko2015?: Partial<Record<JerlovWaterRange, RawJerlovBand>>;
  williamson2022?: Partial<Record<JerlovWaterRange, RawJerlovBand>>;
}

export interface JerlovWaterData {
  readonly type: JerlovWaterType;
  readonly category: "oceanic" | "coastal";
  readonly model: JerlovWaterModel;
  readonly range: JerlovWaterRange;
  readonly sigmaA: RgbTuple;
  readonly sigmaS: RgbTuple;
  readonly sigmaT: RgbTuple;
  readonly albedo: RgbTuple;
  readonly g: number;
  readonly kd: RgbTuple;
  readonly distanceRangeM: readonly [number, number];
}

export interface JerlovWaterLookupOptions {
  model?: JerlovWaterModel;
  range?: JerlovWaterRange;
}

const JERLOV_FALLBACK_ORDER: readonly (readonly [JerlovWaterModel, JerlovWaterRange])[] = [
  ["solonenko2015", "linear_srgb_5m"],
  ["williamson2022", "linear_srgb_5m"],
  ["solonenko2015", "linear_srgb_2m"],
  ["solonenko2015", "acescg_10m"],
  ["williamson2022", "acescg_10m"],
];

function isValidJerlovBand(band: RawJerlovBand | undefined): band is Required<
  Pick<RawJerlovBand, "sigmaA" | "sigmaS" | "sigmaT" | "albedo" | "distance_range_m">
> {
  return Boolean(
    band &&
      !band.error &&
      band.sigmaA &&
      band.sigmaS &&
      band.sigmaT &&
      band.albedo &&
      band.distance_range_m,
  );
}

export function listJerlovWaterTypes(): readonly JerlovWaterType[] {
  return JERLOV_WATER_TYPES;
}

export function getJerlovWaterData(
  type: JerlovWaterType,
  opts: JerlovWaterLookupOptions = {},
): JerlovWaterData {
  const typesMap = jerlovWaterTable.types as Record<string, RawJerlovType>;
  if (!Object.hasOwn(typesMap, type)) {
    throw new Error(
      `Unknown Jerlov water type "${String(type)}". Expected one of: ${JERLOV_WATER_TYPES.join(", ")}`,
    );
  }
  const entry = typesMap[type]!;

  let chosenModel: JerlovWaterModel | null = null;
  let chosenRange: JerlovWaterRange | null = null;
  let chosenBand: RawJerlovBand | undefined;

  if (opts.model || opts.range) {
    const models: JerlovWaterModel[] = opts.model
      ? [opts.model]
      : ["solonenko2015", "williamson2022"];
    const ranges: JerlovWaterRange[] = opts.range
      ? [opts.range]
      : ["linear_srgb_5m", "linear_srgb_2m", "acescg_10m"];
    for (const m of models) {
      for (const r of ranges) {
        const candidate = entry[m]?.[r];
        if (isValidJerlovBand(candidate)) {
          chosenModel = m;
          chosenRange = r;
          chosenBand = candidate;
          break;
        }
      }
      if (chosenBand) break;
    }
    if (!chosenBand) {
      const explicitErr = opts.model && opts.range ? entry[opts.model]?.[opts.range]?.error : null;
      throw new Error(
        `Jerlov water type "${type}" has no valid data for model=${opts.model ?? "any"} range=${opts.range ?? "any"}${explicitErr ? `: ${explicitErr}` : ""}`,
      );
    }
  } else {
    for (const [m, r] of JERLOV_FALLBACK_ORDER) {
      const candidate = entry[m]?.[r];
      if (isValidJerlovBand(candidate)) {
        chosenModel = m;
        chosenRange = r;
        chosenBand = candidate;
        break;
      }
    }
  }

  if (!chosenBand || !chosenModel || !chosenRange || !isValidJerlovBand(chosenBand)) {
    throw new Error(`Jerlov water type "${type}" contains no usable optical coefficients`);
  }

  const rawKd = entry.kd_jerlov1976_rgb_per_m;
  const kd: RgbTuple =
    rawKd && rawKd.length >= 3
      ? [
          Number.isFinite(rawKd[2]) ? rawKd[2]! : 0,
          Number.isFinite(rawKd[1]) ? rawKd[1]! : 0,
          Number.isFinite(rawKd[0]) ? rawKd[0]! : 0,
        ]
      : [0, 0, 0];

  return Object.freeze({
    type,
    category: entry.category,
    model: chosenModel,
    range: chosenRange,
    sigmaA: toRgbTuple(chosenBand.sigmaA, [0, 0, 0]),
    sigmaS: toRgbTuple(chosenBand.sigmaS, [0, 0, 0]),
    sigmaT: toRgbTuple(chosenBand.sigmaT, [0, 0, 0]),
    albedo: toRgbTuple(chosenBand.albedo, [0, 0, 0]),
    g: entry.henyey_greenstein_g,
    kd,
    distanceRangeM: [
      chosenBand.distance_range_m[0] ?? 0.5,
      chosenBand.distance_range_m[1] ?? 5.0,
    ] as const,
  });
}

function pcgStep(state: number): number {
  const s = (Math.imul(state >>> 0, 747796405) + 2891336453) >>> 0;
  const word = Math.imul(((s >>> ((s >>> 28) + 4)) ^ s) >>> 0, 277803737) >>> 0;
  return ((word >>> 22) ^ word) >>> 0;
}

function createPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x9e3779b9) >>> 0;
    return (pcgStep(state) >>> 8) / 16777216;
  };
}

function createTiledDataTexture(
  data: Uint8Array,
  size: number,
  srgb: boolean,
  repeat: number,
): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function normalMapFromHeightField(
  heights: Float32Array,
  size: number,
  strength: number,
): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (heights[y * size + xp]! - heights[y * size + xm]!) * strength;
      const dy = (heights[yp * size + x]! - heights[ym * size + x]!) * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      const idx = (y * size + x) * 4;
      out[idx] = Math.round(THREE.MathUtils.clamp(nx * invLen * 0.5 + 0.5, 0, 1) * 255);
      out[idx + 1] = Math.round(THREE.MathUtils.clamp(ny * invLen * 0.5 + 0.5, 0, 1) * 255);
      out[idx + 2] = Math.round(THREE.MathUtils.clamp(nz * invLen * 0.5 + 0.5, 0, 1) * 255);
      out[idx + 3] = 255;
    }
  }
  return out;
}

interface PresetTextureLease {
  tex: THREE.DataTexture;
  retain: () => PresetTextureLease;
  release: () => void;
}

interface PresetTextureCacheEntry {
  tex: THREE.DataTexture;
  refs: number;
  baseDispose: () => void;
}

const pbrPresetTextureCache = new Map<string, PresetTextureCacheEntry>();

function makePresetLease(
  key: string,
  entry: PresetTextureCacheEntry,
): PresetTextureLease {
  let released = false;
  return {
    tex: entry.tex,
    retain: () => {
      const wasZero = entry.refs === 0;
      entry.refs++;
      if (wasZero) {
        if (!pbrPresetTextureCache.has(key)) {
          pbrPresetTextureCache.set(key, entry);
        }
        entry.tex.needsUpdate = true;
      }
      return makePresetLease(key, entry);
    },
    release: () => {
      if (released) return;
      released = true;
      entry.refs = Math.max(0, entry.refs - 1);
      if (entry.refs === 0) {
        if (pbrPresetTextureCache.get(key) === entry) pbrPresetTextureCache.delete(key);
        entry.baseDispose();
      }
    },
  };
}

function acquirePresetTexture(key: string, build: () => THREE.DataTexture): PresetTextureLease {
  let cached = pbrPresetTextureCache.get(key);
  if (cached) {
    cached.refs++;
  } else {
    const tex = build();
    const baseDispose = tex.dispose.bind(tex);
    cached = { tex, refs: 1, baseDispose };
    tex.dispose = () => {
      if (cached!.refs <= 0) baseDispose();
    };
    pbrPresetTextureCache.set(key, cached);
  }
  return makePresetLease(key, cached);
}

function createMetallicFlakeNormalTexture(
  size: number,
  flakeCount: number,
  repeat: number,
  seed: number,
): PresetTextureLease {
  return acquirePresetTexture(`flake:${size}:${flakeCount}:${repeat}:${seed}`, () => {
    const rand = createPrng(seed);
    const data = new Uint8Array(size * size * 4);
    for (let i = 0; i < size * size; i++) {
      data[i * 4] = 128;
      data[i * 4 + 1] = 128;
      data[i * 4 + 2] = 255;
      data[i * 4 + 3] = 255;
    }

    for (let f = 0; f < flakeCount; f++) {
      const cx = rand() * size;
      const cy = rand() * size;
      const radius = 1.0 + rand() * 1.8;
      const r2 = radius * radius;
      let nx = rand() * 2 - 1;
      let ny = rand() * 2 - 1;
      let nz = 1.5;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      nz /= len;

      const encX = Math.round(THREE.MathUtils.clamp(nx * 0.5 + 0.5, 0, 1) * 255);
      const encY = Math.round(THREE.MathUtils.clamp(ny * 0.5 + 0.5, 0, 1) * 255);
      const encZ = Math.round(THREE.MathUtils.clamp(nz * 0.5 + 0.5, 0, 1) * 255);

      const minX = Math.floor(cx - radius);
      const maxX = Math.ceil(cx + radius);
      const minY = Math.floor(cy - radius);
      const maxY = Math.ceil(cy + radius);

      for (let py = minY; py <= maxY; py++) {
        const dy = py - cy;
        const wy = ((py % size) + size) % size;
        for (let px = minX; px <= maxX; px++) {
          const dx = px - cx;
          if (dx * dx + dy * dy > r2) continue;
          const wx = ((px % size) + size) % size;
          const idx = (wy * size + wx) * 4;
          data[idx] = encX;
          data[idx + 1] = encY;
          data[idx + 2] = encZ;
        }
      }
    }

    return createTiledDataTexture(data, size, false, repeat);
  });
}

export interface CarPaintMaterialOptions {
  color?: THREE.ColorRepresentation;
  metalness?: number;
  roughness?: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  flakeScale?: number;
  flakeNormalIntensity?: number;
  flakeTextureSize?: number;
  flakeCount?: number;
  sheen?: number;
  sheenColor?: THREE.ColorRepresentation;
  sheenRoughness?: number;
  iridescence?: number;
  iridescenceIOR?: number;
  iridescenceThicknessMinimum?: number;
  iridescenceThicknessMaximum?: number;
  seed?: number;
}

function bindOwnedTexturesDispose(
  mat: THREE.MeshPhysicalMaterial,
  owned: readonly (PresetTextureLease | null | undefined)[],
): THREE.MeshPhysicalMaterial {
  const leases = owned.filter((t): t is PresetTextureLease => Boolean(t));
  if (leases.length === 0) return mat;
  const baseDispose = mat.dispose.bind(mat);
  const baseClone = mat.clone;
  let texturesDisposed = false;
  mat.dispose = () => {
    if (!texturesDisposed) {
      texturesDisposed = true;
      for (let i = 0; i < leases.length; i++) leases[i]!.release();
    }
    baseDispose();
  };
  mat.clone = function cloneWithOwnedTextures(this: THREE.MeshPhysicalMaterial) {
    const cloned = baseClone.call(this);
    const retainedLeases = leases.map((lease) => lease.retain());
    return bindOwnedTexturesDispose(cloned, retainedLeases);
  };
  return mat;
}

function clampTexSize(raw: number | undefined, fallback: number): number {
  const n = typeof raw === "number" && Number.isFinite(raw) ? Math.round(raw) : fallback;
  return THREE.MathUtils.clamp(n, 16, 1024);
}

export function createCarPaintMaterial(
  opts: CarPaintMaterialOptions = {},
): THREE.MeshPhysicalMaterial {
  const size = clampTexSize(opts.flakeTextureSize, 256);
  const rawCount =
    typeof opts.flakeCount === "number" && Number.isFinite(opts.flakeCount)
      ? Math.round(opts.flakeCount)
      : Math.round((size * size) / 16);
  const flakeCount = THREE.MathUtils.clamp(rawCount, 1, size * size);
  const flakeScale = Math.max(opts.flakeScale ?? 10, 0.25);
  const flakeIntensity = THREE.MathUtils.clamp(opts.flakeNormalIntensity ?? 0.18, 0, 2);
  const flakeLease = createMetallicFlakeNormalTexture(size, flakeCount, flakeScale, opts.seed ?? 1337);

  const mat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(opts.color ?? "#b81d24"),
    metalness: THREE.MathUtils.clamp(opts.metalness ?? 0.85, 0, 1),
    roughness: THREE.MathUtils.clamp(opts.roughness ?? 0.26, 0.04, 1),
    clearcoat: THREE.MathUtils.clamp(opts.clearcoat ?? 1.0, 0, 1),
    clearcoatRoughness: THREE.MathUtils.clamp(opts.clearcoatRoughness ?? 0.045, 0.02, 1),
    normalMap: flakeLease.tex,
    normalScale: new THREE.Vector2(flakeIntensity, flakeIntensity),
    sheen: THREE.MathUtils.clamp(opts.sheen ?? 0.2, 0, 1),
    sheenColor: new THREE.Color(opts.sheenColor ?? "#ff8b7b"),
    sheenRoughness: THREE.MathUtils.clamp(opts.sheenRoughness ?? 0.45, 0.05, 1),
    iridescence: THREE.MathUtils.clamp(opts.iridescence ?? 0.22, 0, 1),
    iridescenceIOR: opts.iridescenceIOR ?? 1.38,
    iridescenceThicknessMinimum: opts.iridescenceThicknessMinimum ?? 180,
    iridescenceThicknessMaximum: opts.iridescenceThicknessMaximum ?? 420,
  });

  return bindOwnedTexturesDispose(mat, [flakeLease]);
}

export type MacroMaterialKind = "cloth" | "wood" | "metal" | "paper";

export interface MacroMaterialOptions {
  color?: THREE.ColorRepresentation;
  secondaryColor?: THREE.ColorRepresentation;
  repeat?: number;
  textureSize?: number;
  normalStrength?: number;
  roughness?: number;
  anisotropy?: number;
  anisotropyRotation?: number;
  seed?: number;
}

function hash2Periodic(ix: number, iy: number, period: number, seed: number): number {
  const px = ((ix % period) + period) % period;
  const py = ((iy % period) + period) % period;
  const h = pcgStep((px + pcgStep((py + seed) >>> 0)) >>> 0);
  return (h >>> 8) / 16777216;
}

function valueNoisePeriodic(x: number, y: number, period: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2Periodic(ix, iy, period, seed);
  const b = hash2Periodic(ix + 1, iy, period, seed);
  const c = hash2Periodic(ix, iy + 1, period, seed);
  const d = hash2Periodic(ix + 1, iy + 1, period, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function buildClothMaps(
  size: number,
  base: THREE.Color,
  secondary: THREE.Color,
  repeat: number,
  normalStrength: number,
  seed: number,
) {
  const heights = new Float32Array(size * size);
  const albedo = new Uint8Array(size * size * 4);
  const rough = new Uint8Array(size * size * 4);
  const threads = 16;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const ux = u * threads;
      const vy = v * threads;
      const cellX = Math.floor(ux);
      const cellY = Math.floor(vy);
      const fx = ux - cellX;
      const fy = vy - cellY;
      const over = ((cellX + cellY) & 1) === 0;
      const warp = Math.sin(fx * Math.PI);
      const weft = Math.sin(fy * Math.PI);
      const fuzz = valueNoisePeriodic(u * 32, v * 32, 32, seed) * 0.14;
      const h = (over ? warp * 0.85 + weft * 0.15 : weft * 0.85 + warp * 0.15) + fuzz;
      heights[y * size + x] = h;

      const mixT = THREE.MathUtils.clamp((over ? 0.25 : 0.72) + (fuzz - 0.07), 0, 1);
      const shade = 0.82 + 0.26 * Math.min(h, 1.1);
      const r = THREE.MathUtils.lerp(base.r, secondary.r, mixT) * shade;
      const g = THREE.MathUtils.lerp(base.g, secondary.g, mixT) * shade;
      const b = THREE.MathUtils.lerp(base.b, secondary.b, mixT) * shade;
      const idx = (y * size + x) * 4;
      albedo[idx] = Math.round(linearChannelToSrgb(r) * 255);
      albedo[idx + 1] = Math.round(linearChannelToSrgb(g) * 255);
      albedo[idx + 2] = Math.round(linearChannelToSrgb(b) * 255);
      albedo[idx + 3] = 255;

      const rVal = Math.round(THREE.MathUtils.clamp(0.84 + (1 - h) * 0.14, 0.55, 1) * 255);
      rough[idx] = rVal;
      rough[idx + 1] = rVal;
      rough[idx + 2] = rVal;
      rough[idx + 3] = 255;
    }
  }

  return {
    map: createTiledDataTexture(albedo, size, true, repeat),
    normalMap: createTiledDataTexture(
      normalMapFromHeightField(heights, size, normalStrength),
      size,
      false,
      repeat,
    ),
    roughnessMap: createTiledDataTexture(rough, size, false, repeat),
  };
}

function buildWoodMaps(
  size: number,
  base: THREE.Color,
  secondary: THREE.Color,
  repeat: number,
  normalStrength: number,
  seed: number,
) {
  const heights = new Float32Array(size * size);
  const albedo = new Uint8Array(size * size * 4);
  const rough = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const warp =
        valueNoisePeriodic(u * 4, v * 4, 4, seed) * 0.22 +
        valueNoisePeriodic(u * 8, v * 8, 8, seed + 17) * 0.08;
      const rings = 0.5 + 0.5 * Math.sin((u * 10 + warp * 8) * Math.PI * 2);
      const sharpRing = Math.pow(Math.max(rings, 0), 1.6);
      const fiber = valueNoisePeriodic(u * 64, v * 8, 64, seed + 31);
      const pore = valueNoisePeriodic(u * 32, v * 16, 32, seed + 73) < 0.08 ? -0.35 : 0;
      const h = sharpRing * 0.55 + fiber * 0.35 + pore;
      heights[y * size + x] = h;

      const mixT = THREE.MathUtils.clamp(sharpRing * 0.78 + fiber * 0.22, 0, 1);
      const r = THREE.MathUtils.lerp(secondary.r, base.r, mixT);
      const g = THREE.MathUtils.lerp(secondary.g, base.g, mixT);
      const b = THREE.MathUtils.lerp(secondary.b, base.b, mixT);
      const idx = (y * size + x) * 4;
      albedo[idx] = Math.round(linearChannelToSrgb(r) * 255);
      albedo[idx + 1] = Math.round(linearChannelToSrgb(g) * 255);
      albedo[idx + 2] = Math.round(linearChannelToSrgb(b) * 255);
      albedo[idx + 3] = 255;

      const rVal = Math.round(THREE.MathUtils.clamp(0.45 + (1 - sharpRing) * 0.35 - pore * 0.4, 0.2, 1) * 255);
      rough[idx] = rVal;
      rough[idx + 1] = rVal;
      rough[idx + 2] = rVal;
      rough[idx + 3] = 255;
    }
  }

  return {
    map: createTiledDataTexture(albedo, size, true, repeat),
    normalMap: createTiledDataTexture(
      normalMapFromHeightField(heights, size, normalStrength),
      size,
      false,
      repeat,
    ),
    roughnessMap: createTiledDataTexture(rough, size, false, repeat),
  };
}

function buildBrushedMetalMaps(
  size: number,
  repeat: number,
  normalStrength: number,
  seed: number,
) {
  const heights = new Float32Array(size * size);
  const rough = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const streak =
        valueNoisePeriodic(u * 4, v * 64, 64, seed) * 0.65 +
        valueNoisePeriodic(u * 8, v * 128, 128, seed + 19) * 0.35;
      heights[y * size + x] = streak;
      const idx = (y * size + x) * 4;
      const rVal = Math.round(THREE.MathUtils.clamp(0.2 + streak * 0.24, 0.08, 0.65) * 255);
      rough[idx] = rVal;
      rough[idx + 1] = rVal;
      rough[idx + 2] = rVal;
      rough[idx + 3] = 255;
    }
  }

  return {
    normalMap: createTiledDataTexture(
      normalMapFromHeightField(heights, size, normalStrength),
      size,
      false,
      repeat,
    ),
    roughnessMap: createTiledDataTexture(rough, size, false, repeat),
  };
}

function buildPaperMaps(
  size: number,
  base: THREE.Color,
  secondary: THREE.Color,
  repeat: number,
  normalStrength: number,
  seed: number,
) {
  const heights = new Float32Array(size * size);
  const albedo = new Uint8Array(size * size * 4);
  const rough = new Uint8Array(size * size * 4);
  const rand = createPrng(seed + 55);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      heights[y * size + x] =
        valueNoisePeriodic(u * 16, v * 16, 16, seed) * 0.45 +
        valueNoisePeriodic(u * 48, v * 48, 48, seed + 11) * 0.35;
    }
  }

  const fiberCount = Math.round(size * 1.5);
  for (let f = 0; f < fiberCount; f++) {
    const sx = rand() * size;
    const sy = rand() * size;
    const angle = rand() * Math.PI * 2;
    const len = 4 + rand() * 14;
    const amp = 0.08 + rand() * 0.14;
    const steps = Math.ceil(len);
    for (let s = 0; s <= steps; s++) {
      const px = ((Math.round(sx + Math.cos(angle) * s) % size) + size) % size;
      const py = ((Math.round(sy + Math.sin(angle) * s) % size) + size) % size;
      heights[py * size + px] = Math.min(1, heights[py * size + px]! + amp);
    }
  }

  for (let i = 0; i < size * size; i++) {
    const h = heights[i]!;
    const idx = i * 4;
    const r = THREE.MathUtils.lerp(secondary.r, base.r, THREE.MathUtils.clamp(h, 0, 1));
    const g = THREE.MathUtils.lerp(secondary.g, base.g, THREE.MathUtils.clamp(h, 0, 1));
    const b = THREE.MathUtils.lerp(secondary.b, base.b, THREE.MathUtils.clamp(h, 0, 1));
    albedo[idx] = Math.round(linearChannelToSrgb(r) * 255);
    albedo[idx + 1] = Math.round(linearChannelToSrgb(g) * 255);
    albedo[idx + 2] = Math.round(linearChannelToSrgb(b) * 255);
    albedo[idx + 3] = 255;

    const rVal = Math.round(THREE.MathUtils.clamp(0.86 + (1 - h) * 0.12, 0.7, 1) * 255);
    rough[idx] = rVal;
    rough[idx + 1] = rVal;
    rough[idx + 2] = rVal;
    rough[idx + 3] = 255;
  }

  return {
    map: createTiledDataTexture(albedo, size, true, repeat),
    normalMap: createTiledDataTexture(
      normalMapFromHeightField(heights, size, normalStrength),
      size,
      false,
      repeat,
    ),
    roughnessMap: createTiledDataTexture(rough, size, false, repeat),
  };
}

export function createMacroMaterial(
  kind: MacroMaterialKind,
  opts: MacroMaterialOptions = {},
): THREE.MeshPhysicalMaterial {
  const size = clampTexSize(opts.textureSize, 128);
  const repeat = Math.max(opts.repeat ?? 4, 0.1);
  const seed = opts.seed ?? 2026;

  if (kind === "cloth") {
    const base = new THREE.Color(opts.color ?? "#5e6a78");
    const secondary = new THREE.Color(opts.secondaryColor ?? "#47525e");
    const ns = opts.normalStrength ?? 1.8;
    const k = `cloth:${size}:${base.getHexString()}:${secondary.getHexString()}:${repeat}:${ns}:${seed}`;
    let built: ReturnType<typeof buildClothMaps> | null = null;
    const get = () => (built ??= buildClothMaps(size, base, secondary, repeat, ns, seed));
    const map = acquirePresetTexture(`${k}:map`, () => get().map);
    const normalMap = acquirePresetTexture(`${k}:normal`, () => get().normalMap);
    const roughnessMap = acquirePresetTexture(`${k}:rough`, () => get().roughnessMap);
    return bindOwnedTexturesDispose(
      new THREE.MeshPhysicalMaterial({
        name: "macro-cloth",
        map: map.tex,
        normalMap: normalMap.tex,
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughnessMap: roughnessMap.tex,
        roughness: opts.roughness ?? 0.92,
        metalness: 0,
        diffuseRoughness: 0.85,
        sheen: 0.78,
        sheenColor: base.clone().lerp(new THREE.Color(0xffffff), 0.35),
        sheenRoughness: 0.58,
      }),
      [map, normalMap, roughnessMap],
    );
  }

  if (kind === "wood") {
    const base = new THREE.Color(opts.color ?? "#8a5c38");
    const secondary = new THREE.Color(opts.secondaryColor ?? "#54331b");
    const ns = opts.normalStrength ?? 1.2;
    const k = `wood:${size}:${base.getHexString()}:${secondary.getHexString()}:${repeat}:${ns}:${seed}`;
    let built: ReturnType<typeof buildWoodMaps> | null = null;
    const get = () => (built ??= buildWoodMaps(size, base, secondary, repeat, ns, seed));
    const map = acquirePresetTexture(`${k}:map`, () => get().map);
    const normalMap = acquirePresetTexture(`${k}:normal`, () => get().normalMap);
    const roughnessMap = acquirePresetTexture(`${k}:rough`, () => get().roughnessMap);
    return bindOwnedTexturesDispose(
      new THREE.MeshPhysicalMaterial({
        name: "macro-wood",
        map: map.tex,
        normalMap: normalMap.tex,
        normalScale: new THREE.Vector2(0.55, 0.55),
        roughnessMap: roughnessMap.tex,
        roughness: opts.roughness ?? 0.72,
        metalness: 0,
        clearcoat: 0.18,
        clearcoatRoughness: 0.35,
      }),
      [map, normalMap, roughnessMap],
    );
  }

  if (kind === "metal") {
    const base = new THREE.Color(opts.color ?? "#c9ced4");
    const ns = opts.normalStrength ?? 1.4;
    const k = `metal:${size}:${repeat}:${ns}:${seed}`;
    let built: ReturnType<typeof buildBrushedMetalMaps> | null = null;
    const get = () => (built ??= buildBrushedMetalMaps(size, repeat, ns, seed));
    const normalMap = acquirePresetTexture(`${k}:normal`, () => get().normalMap);
    const roughnessMap = acquirePresetTexture(`${k}:rough`, () => get().roughnessMap);
    return bindOwnedTexturesDispose(
      new THREE.MeshPhysicalMaterial({
        name: "macro-metal",
        color: base,
        normalMap: normalMap.tex,
        normalScale: new THREE.Vector2(0.35, 0.35),
        roughnessMap: roughnessMap.tex,
        roughness: opts.roughness ?? 0.32,
        metalness: 1.0,
        anisotropy: THREE.MathUtils.clamp(opts.anisotropy ?? 0.75, 0, 1),
        anisotropyRotation: opts.anisotropyRotation ?? 0,
      }),
      [normalMap, roughnessMap],
    );
  }

  const base = new THREE.Color(opts.color ?? "#efe9dd");
  const secondary = new THREE.Color(opts.secondaryColor ?? "#dcd3c2");
  const ns = opts.normalStrength ?? 1.1;
  const k = `paper:${size}:${base.getHexString()}:${secondary.getHexString()}:${repeat}:${ns}:${seed}`;
  let built: ReturnType<typeof buildPaperMaps> | null = null;
  const get = () => (built ??= buildPaperMaps(size, base, secondary, repeat, ns, seed));
  const map = acquirePresetTexture(`${k}:map`, () => get().map);
  const normalMap = acquirePresetTexture(`${k}:normal`, () => get().normalMap);
  const roughnessMap = acquirePresetTexture(`${k}:rough`, () => get().roughnessMap);
  return bindOwnedTexturesDispose(
    new THREE.MeshPhysicalMaterial({
      name: "macro-paper",
      map: map.tex,
      normalMap: normalMap.tex,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: roughnessMap.tex,
      roughness: opts.roughness ?? 0.94,
      metalness: 0,
      diffuseRoughness: 0.9,
      sheen: 0.16,
      sheenColor: base,
      sheenRoughness: 0.85,
    }),
    [map, normalMap, roughnessMap],
  );
}
