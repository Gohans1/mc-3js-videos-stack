import * as THREE from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";

export interface Equirect {
  data: Float32Array;
  width: number;
  height: number;
}

export interface HdriSun {
  azimuth: number;
  elevation: number;
  share: number;
  hard: boolean;
  intensity: number;
  color: string;
  groundShadow: number;
}

const SUN_RADIUS_DEG = 10;

export interface SplitSunOptions {
  inPlace?: boolean;
  stripSun?: "auto" | "key" | "sky";
}

export function splitSun({ data, width, height }: Equirect, opts?: SplitSunOptions) {
  const channels = data.length / (width * height);
  const pixelSolidAngle = ((2 * Math.PI) / width) * (Math.PI / height);
  const elevationOf = (row: number) => (0.5 - (row + 0.5) / height) * Math.PI;
  const rowCos = Float64Array.from({ length: height }, (_, r) => Math.cos(elevationOf(r)));
  const rowSin = Float64Array.from({ length: height }, (_, r) => Math.sin(elevationOf(r)));
  const phiOf = (col: number) => ((col + 0.5) / width - 0.5) * 2 * Math.PI;
  const colCos = Float64Array.from({ length: width }, (_, c) => Math.cos(phiOf(c)));
  const colSin = Float64Array.from({ length: width }, (_, c) => Math.sin(phiOf(c)));
  const dirOf = (i: number, out = new THREE.Vector3()) => {
    const row = Math.floor(i / width);
    const col = i % width;
    return out.set(rowCos[row]! * colCos[col]!, rowSin[row]!, rowCos[row]! * colSin[col]!);
  };

  const lum = new Float32Array(width * height);
  let brightest = 0;
  for (let i = 0; i < lum.length; i++) {
    const at = i * channels;
    lum[i] = 0.2126 * data[at]! + 0.7152 * data[at + 1]! + 0.0722 * data[at + 2]!;
    if (lum[i]! > lum[brightest]!) brightest = i;
  }
  const peak = dirOf(brightest);
  const nearPeak = Math.cos(THREE.MathUtils.degToRad(SUN_RADIUS_DEG));
  const inSun = new Uint8Array(lum.length);
  const d = new THREE.Vector3();
  let cap = 0;
  for (let row = 0, i = 0; row < height; row++) {
    const c = rowCos[row]!;
    const up = rowSin[row]! * peak.y;
    for (let col = 0; col < width; col++, i++) {
      if (c * colCos[col]! * peak.x + up + c * colSin[col]! * peak.z >= nearPeak) inSun[i] = 1;
      else cap = Math.max(cap, lum[i]!);
    }
  }

  const taken = new THREE.Vector3();
  const rgb = [0, 0, 0];
  let total = 0;
  let totalOnGround = 0;
  let sunFlux = 0;
  let sunOnGround = 0;
  for (let row = 0, i = 0; row < height; row++) {
    const up = Math.max(0, rowSin[row]!);
    const dOmega = pixelSolidAngle * rowCos[row]!;
    for (let col = 0; col < width; col++, i++) {
      total += lum[i]! * dOmega;
      totalOnGround += lum[i]! * dOmega * up;
      if (!inSun[i] || !(lum[i]! > cap)) continue;
      const keep = cap / lum[i]!;
      for (let c = 0; c < 3; c++) {
        const v = data[i * channels + c]!;
        rgb[c] += v * (1 - keep) * dOmega;
      }
      const flux = (lum[i]! - cap) * dOmega;
      sunFlux += flux;
      sunOnGround += flux * up;
      taken.addScaledVector(dirOf(i, d), flux);
    }
  }

  const direction = sunFlux ? taken.normalize() : peak;
  const strongest = Math.max(...rgb);
  const share = total ? sunFlux / total : 0;
  const hard = share > 0.1;
  const stripMode = opts?.stripSun ?? "key";
  const shouldStrip = stripMode === "key" || (stripMode === "auto" && hard);
  const sky = opts?.inPlace ? data : data.slice();
  if (shouldStrip) {
    for (let i = 0; i < lum.length; i++) {
      if (!inSun[i] || !(lum[i]! > cap)) continue;
      const keep = cap / lum[i]!;
      const at = i * channels;
      sky[at] = data[at]! * keep;
      sky[at + 1] = data[at + 1]! * keep;
      sky[at + 2] = data[at + 2]! * keep;
    }
  }
  const sun: HdriSun = {
    azimuth: THREE.MathUtils.radToDeg(Math.atan2(direction.x, direction.z)),
    elevation: THREE.MathUtils.radToDeg(Math.asin(direction.y)),
    share,
    hard,
    intensity: sunFlux,
    color: strongest
      ? `#${new THREE.Color().setRGB(rgb[0]! / strongest, rgb[1]! / strongest, rgb[2]! / strongest, THREE.LinearSRGBColorSpace).getHexString()}`
      : "#ffffff",
    groundShadow: totalOnGround ? sunOnGround / totalOnGround : 0,
  };
  return { sun, sky };
}

export const hdriSun = (image: Equirect) =>
  splitSun(image, { inPlace: true, stripSun: "sky" }).sun;

export const unclippedHdr = () => new HDRLoader().setDataType(THREE.FloatType);

export const hdrSun = (hdr: ArrayBuffer) => hdriSun(unclippedHdr().parse(hdr) as Equirect);

const HALF_FLOAT_MAX = 65504;

const floatBits = (v: number) => new Uint32Array(Float32Array.of(v).buffer)[0]!;
const HALF_FLOAT_MAX_BITS = floatBits(HALF_FLOAT_MAX);
const SMALLEST_NORMAL_HALF_BITS = floatBits(2 ** -14);

export function halfFloats(data: Float32Array) {
  const half = new Uint16Array(data.length);
  const floats = data instanceof Float32Array ? data : Float32Array.from(data);
  const bits = new Uint32Array(floats.buffer, floats.byteOffset, floats.length);
  for (let i = 0; i < data.length; i++) {
    const b = bits[i]!;
    if (b >= SMALLEST_NORMAL_HALF_BITS && b <= HALF_FLOAT_MAX_BITS) half[i] = (b >>> 13) - 0x1c000;
    else if (b !== 0) half[i] = THREE.DataUtils.toHalfFloat(Math.min(data[i]!, HALF_FLOAT_MAX));
  }
  return half;
}

export const keyEdit = (keyId: string, key: Record<string, string | number | boolean>) =>
  `bun run film lights.edit id=${keyId} ${Object.entries(key)
    .map(([field, value]) => `key.${field}=${value}`)
    .join(" ")}`;
