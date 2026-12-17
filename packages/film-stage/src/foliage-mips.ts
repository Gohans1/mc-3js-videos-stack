import * as THREE from "three";

const DEFAULT_CUTOFF = 0.43;

const linearLut = Float32Array.from({ length: 256 }, (_, i) => {
  const x = i / 255;
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
});

const srgbLut = Uint8Array.from({ length: 4097 }, (_, i) => {
  const x = i / 4096;
  return Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055));
});

function isPowerOfTwo(n: number): boolean {
  return Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;
}

function filterMip(src: Uint8Array, n: number): Uint8Array {
  const out = new Uint8Array(n * n * 4);
  const stride = 8 * n;
  for (let y = 0, k = 0; y < n; y++) {
    for (let x = 0; x < n; x++, k += 4) {
      const i = y * stride * 2 + x * 8;
      const j = i + stride;
      const a = src[i + 3]!;
      const b = src[i + 7]!;
      const c = src[j + 3]!;
      const d = src[j + 7]!;
      const weight = a + b + c + d;
      for (let ch = 0; ch < 3; ch++) {
        const u = i + ch;
        const v = j + ch;
        if (!weight) {
          out[k + ch] = (src[u]! + src[u + 4]! + src[v]! + src[v + 4]! + 2) >> 2;
        } else {
          const sum =
            linearLut[src[u]!]! * a +
            linearLut[src[u + 4]!]! * b +
            linearLut[src[v]!]! * c +
            linearLut[src[v + 4]!]! * d;
          const idx = Math.max(0, Math.min(4096, Math.round((sum * 4096) / weight)));
          out[k + ch] = srgbLut[idx]!;
        }
      }
      out[k + 3] = (weight + 2) >> 2;
    }
  }
  return out;
}

function preserveRegion(
  data: Uint8Array,
  n: number,
  start: number,
  side: number,
  coverage: number,
  cutoffByte: number,
): void {
  const histogram = new Uint32Array(256);
  for (let y = 0; y < side; y++) {
    const row = start + 4 * y * n;
    for (let i = row; i < row + side * 4; i += 4) {
      histogram[data[i]!]!++;
    }
  }
  const target = Math.round(coverage * side * side);
  if (!target) return;
  let total = 0;
  let threshold = cutoffByte;
  for (let i = 255; i > 0; i--) {
    const count = histogram[i]!;
    total += count;
    if (total >= target) {
      threshold = total - target > target - (total - count) ? i + 1 : i;
      break;
    }
  }
  const scale = Math.min(2.6, cutoffByte / Math.min(cutoffByte, Math.max(1, threshold)));
  if (scale === 1) return;
  for (let y = 0; y < side; y++) {
    const row = start + 4 * y * n;
    for (let i = row; i < row + side * 4; i += 4) {
      data[i] = Math.min(255, Math.round(data[i]! * scale));
    }
  }
}

function retainCrownQuadrants(mips: Uint8Array[], coverage: number[], cutoffByte: number): void {
  const one = mips.at(-1);
  const two = mips.at(-2);
  const four = mips.at(-3);
  if (!one || !two || !four || one[3]! >= cutoffByte) return;
  const targetPeak = Math.round(cutoffByte / 0.7);
  const lift = (alpha: number): number => Math.min(cutoffByte + 12, Math.round(5.2 * alpha));
  const starts = [3, 11, 35, 43] as const;
  for (let tile = 0; tile < starts.length; tile++) {
    if (!coverage[tile]) continue;
    const start = starts[tile]!;
    const index = tile * 4 + 3;
    if (two[index]! < cutoffByte) two[index] = lift(two[index]!);
    const samples = [start, start + 4, start + 16, start + 20] as const;
    let peak = 0;
    for (const s of samples) {
      if (four[s]! > peak) peak = four[s]!;
    }
    if (peak === 0 || peak >= targetPeak) continue;
    const gain = Math.min(1.6, targetPeak / peak);
    for (const s of samples) {
      four[s] = Math.min(255, Math.round(four[s]! * gain));
    }
  }
  one[3] = lift(one[3]!);
}

function retainCrownSingle(mips: Uint8Array[], cutoffByte: number): void {
  const one = mips.at(-1);
  if (!one || one[3]! >= cutoffByte) return;
  const two = mips.at(-2);
  const lift = (alpha: number): number => Math.min(cutoffByte + 12, Math.round(5.2 * alpha));
  if (two) {
    for (let i = 3; i < two.length; i += 4) {
      if (two[i]! > 0 && two[i]! < cutoffByte) two[i] = lift(two[i]!);
    }
  }
  one[3] = lift(one[3]!);
}

export interface PreservedFoliageMipsOptions {
  cutoff?: number;
  quadrants?: 1 | 4;
  retainCrown?: boolean;
  colorSpace?: THREE.ColorSpace;
  flipY?: boolean;
}

export function buildPreservedFoliageMips(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  opts: PreservedFoliageMipsOptions = {},
): THREE.DataTexture {
  if (!isPowerOfTwo(width) || width !== height || width < 8) {
    throw new RangeError(
      `buildPreservedFoliageMips requires square power-of-two dimensions >= 8, got ${width}x${height}`,
    );
  }
  const expected = width * height * 4;
  if (!(rgba instanceof Uint8Array || rgba instanceof Uint8ClampedArray) || rgba.length !== expected) {
    throw new RangeError("Expected RGBA8 pixel buffer matching width * height * 4");
  }
  const quadrants = opts.quadrants ?? 4;
  if (quadrants !== 1 && quadrants !== 4) {
    throw new RangeError(`Expected quadrants to be 1 or 4, got ${String(quadrants)}`);
  }
  const cutoff =
    typeof opts.cutoff === "number" && Number.isFinite(opts.cutoff)
      ? Math.min(0.99, Math.max(0.01, opts.cutoff))
      : DEFAULT_CUTOFF;
  const cutoffByte = Math.max(1, Math.min(254, Math.ceil(255 * cutoff)));
  const retainCrown = opts.retainCrown ?? false;

  const level0 = new Uint8Array(expected);
  level0.set(rgba);

  const coverage = quadrants === 4 ? [0, 0, 0, 0] : [0];
  const half = width / 2;
  for (let y = 0, i = 3; y < width; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      if (level0[i]! >= cutoffByte) {
        if (quadrants === 4) {
          const tile = (x >= half ? 1 : 0) + 2 * (y >= half ? 1 : 0);
          coverage[tile]!++;
        } else {
          coverage[0]!++;
        }
      }
    }
  }

  const mips: Uint8Array[] = [];
  let data: Uint8Array = level0;
  for (let n = width / 2; n >= 1; n /= 2) {
    const next = filterMip(data, n);
    if (mips.length > 0 && n >= 2) {
      const curSize = n * 2;
      if (quadrants === 4) {
        const side = curSize / 2;
        for (let tile = 0; tile < 4; tile++) {
          const start = ((tile % 2) + Math.floor(tile / 2) * curSize) * side * 4 + 3;
          preserveRegion(
            data,
            curSize,
            start,
            side,
            (4 * coverage[tile]!) / (width * width),
            cutoffByte,
          );
        }
      } else {
        preserveRegion(data, curSize, 3, curSize, coverage[0]! / (width * width), cutoffByte);
      }
    }
    mips.push(next);
    data = next;
  }

  if (retainCrown && coverage.some((c) => c > 0)) {
    if (quadrants === 4) retainCrownQuadrants(mips, coverage, cutoffByte);
    else retainCrownSingle(mips, cutoffByte);
  }

  const mipmaps: { data: Uint8Array; width: number; height: number }[] = [
    { data: level0, width, height },
  ];
  let dim = width / 2;
  for (const mip of mips) {
    mipmaps.push({ data: mip, width: dim, height: dim });
    dim = Math.max(1, dim / 2);
  }

  const tex = new THREE.DataTexture(level0, width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.mipmaps = mipmaps as unknown as THREE.DataTexture["mipmaps"];
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.colorSpace = opts.colorSpace ?? THREE.SRGBColorSpace;
  tex.flipY = opts.flipY ?? false;
  tex.needsUpdate = true;
  tex.userData = { ...tex.userData, preservedMips: true, owned: true };
  return tex;
}
