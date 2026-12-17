import * as THREE from "three";

export function bc3ByteLength(width: number, height: number): number {
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) {
    throw new RangeError("Expected positive integer texture dimensions");
  }
  return Math.ceil(width / 4) * Math.ceil(height / 4) * 16;
}

const px = new Float32Array(48);
const alphas = new Uint8Array(16);
const counts = new Uint8Array(16);
const alphaPalette = new Float32Array(8);
const palette = new Float32Array(12);
const scratch = new Uint8Array(8);
const share = [1, 0, 2 / 3, 1 / 3] as const;

let alphaLow = 0;
let alphaHigh = 0;
let chosen = 0;
let orderedC0 = 0;
let orderedC1 = 0;

const clamp255 = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : v);

const pack565 = (r: number, g: number, b: number): number =>
  (Math.round((clamp255(r) * 31) / 255) << 11) |
  (Math.round((clamp255(g) * 63) / 255) << 5) |
  Math.round((clamp255(b) * 31) / 255);

const r5 = (c: number): number => {
  const v = (c >> 11) & 31;
  return (v << 3) | (v >> 2);
};

const g6 = (c: number): number => {
  const v = (c >> 5) & 63;
  return (v << 2) | (v >> 4);
};

const b5 = (c: number): number => {
  const v = c & 31;
  return (v << 3) | (v >> 2);
};

function alphaFit(a0: number, a1: number): number {
  alphaPalette[0] = a0;
  alphaPalette[1] = a1;
  if (a0 > a1) {
    for (let i = 1; i <= 6; i++) {
      alphaPalette[i + 1] = Math.floor(((7 - i) * a0 + i * a1) / 7);
    }
  } else {
    for (let i = 1; i <= 4; i++) {
      alphaPalette[i + 1] = Math.floor(((5 - i) * a0 + i * a1) / 5);
    }
    alphaPalette[6] = 0;
    alphaPalette[7] = 255;
  }
  let low = 0;
  let high = 0;
  let error = 0;
  for (let n = 0; n < 16; n++) {
    let best = 0;
    let least = Infinity;
    for (let e = 0; e < 8; e++) {
      const d = Math.abs(alphas[n]! - alphaPalette[e]!);
      if (d < least) {
        least = d;
        best = e;
      }
    }
    error += least * least;
    if (n < 8) low |= best << (n * 3);
    else high |= best << ((n - 8) * 3);
  }
  alphaLow = low;
  alphaHigh = high;
  return error;
}

function encodeAlpha(out: Uint8Array, o: number): void {
  let lo = 255;
  let hi = 0;
  let partLo = 255;
  let partHi = 0;
  for (let n = 0; n < 16; n++) {
    const a = alphas[n]!;
    if (a < lo) lo = a;
    if (a > hi) hi = a;
    if (a > 0 && a < 255) {
      if (a < partLo) partLo = a;
      if (a > partHi) partHi = a;
    }
  }
  out[o] = hi;
  out[o + 1] = lo;
  if (hi === lo) return;
  const error = alphaFit(hi, lo);
  let low = alphaLow;
  let high = alphaHigh;
  if ((lo === 0 || hi === 255) && partLo <= partHi && (partLo !== lo || partHi !== hi)) {
    const pHi = partHi === partLo ? Math.min(255, partLo + 1) : partHi;
    const six = alphaFit(partLo, pHi);
    if (six < error) {
      low = alphaLow;
      high = alphaHigh;
      out[o] = partLo;
      out[o + 1] = pHi;
    }
  }
  out[o + 2] = low & 255;
  out[o + 3] = (low >> 8) & 255;
  out[o + 4] = (low >> 16) & 255;
  out[o + 5] = high & 255;
  out[o + 6] = (high >> 8) & 255;
  out[o + 7] = (high >> 16) & 255;
}

function indexed(c0: number, c1: number): number {
  if (c0 < c1) {
    const t = c0;
    c0 = c1;
    c1 = t;
  }
  orderedC0 = c0;
  orderedC1 = c1;
  palette[0] = r5(c0);
  palette[1] = g6(c0);
  palette[2] = b5(c0);
  palette[3] = r5(c1);
  palette[4] = g6(c1);
  palette[5] = b5(c1);
  for (let k = 0; k < 3; k++) {
    palette[6 + k] = (2 * palette[k]! + palette[3 + k]!) / 3;
    palette[9 + k] = (palette[k]! + 2 * palette[3 + k]!) / 3;
  }
  let bits = 0;
  let error = 0;
  for (let n = 0; n < 16; n++) {
    const r = px[n * 3]!;
    const g = px[n * 3 + 1]!;
    const b = px[n * 3 + 2]!;
    let best = 0;
    let least = Infinity;
    for (let e = 0; e < 4; e++) {
      const dr = r - palette[e * 3]!;
      const dg = g - palette[e * 3 + 1]!;
      const db = b - palette[e * 3 + 2]!;
      const d = dr * dr + dg * dg + db * db;
      if (d < least) {
        least = d;
        best = e;
      }
    }
    bits |= best << (n * 2);
    error += least;
  }
  chosen = bits;
  return error;
}

function fitColour(out: Uint8Array, o: number, masked: boolean): number {
  let mr = 0;
  let mg = 0;
  let mb = 0;
  let fitted = 0;
  for (let n = 0; n < 16; n++) {
    if (masked && !counts[n]) continue;
    mr += px[n * 3]!;
    mg += px[n * 3 + 1]!;
    mb += px[n * 3 + 2]!;
    fitted++;
  }
  mr /= fitted;
  mg /= fitted;
  mb /= fitted;
  let rr = 0;
  let rg = 0;
  let rb = 0;
  let gg = 0;
  let gb = 0;
  let bb = 0;
  for (let n = 0; n < 16; n++) {
    if (masked && !counts[n]) continue;
    const r = px[n * 3]! - mr;
    const g = px[n * 3 + 1]! - mg;
    const b = px[n * 3 + 2]! - mb;
    rr += r * r;
    rg += r * g;
    rb += r * b;
    gg += g * g;
    gb += g * b;
    bb += b * b;
  }
  let ar = 1;
  let ag = 1;
  let ab = 1;
  for (let k = 0; k < 4; k++) {
    const nr = rr * ar + rg * ag + rb * ab;
    const ng = rg * ar + gg * ag + gb * ab;
    const nb = rb * ar + gb * ag + bb * ab;
    const len = Math.max(Math.abs(nr), Math.abs(ng), Math.abs(nb));
    if (len < 1e-6) {
      ar = 0;
      ag = 0;
      ab = 0;
      break;
    }
    ar = nr / len;
    ag = ng / len;
    ab = nb / len;
  }
  let lo = 0;
  let hi = 0;
  const axisLength = ar * ar + ag * ag + ab * ab;
  if (axisLength > 0) {
    lo = Infinity;
    hi = -Infinity;
    for (let n = 0; n < 16; n++) {
      if (masked && !counts[n]) continue;
      const t =
        ((px[n * 3]! - mr) * ar + (px[n * 3 + 1]! - mg) * ag + (px[n * 3 + 2]! - mb) * ab) /
        axisLength;
      if (t < lo) lo = t;
      if (t > hi) hi = t;
    }
    const inset = (hi - lo) / 16;
    lo += inset;
    hi -= inset;
  }
  const c0 = pack565(mr + ar * hi, mg + ag * hi, mb + ab * hi);
  let c1 = pack565(mr + ar * lo, mg + ag * lo, mb + ab * lo);
  if (masked && c0 === c1 && c0) c1 = 0;
  let error = indexed(c0, c1);
  const initialBits = chosen;
  let a = 0;
  let b = 0;
  let c = 0;
  let xr = 0;
  let xg = 0;
  let xb = 0;
  let yr = 0;
  let yg = 0;
  let yb = 0;
  for (let n = 0; n < 16; n++) {
    if (masked && !counts[n]) continue;
    const w = share[(initialBits >>> (n * 2)) & 3]!;
    const v = 1 - w;
    a += w * w;
    b += w * v;
    c += v * v;
    xr += w * px[n * 3]!;
    xg += w * px[n * 3 + 1]!;
    xb += w * px[n * 3 + 2]!;
    yr += v * px[n * 3]!;
    yg += v * px[n * 3 + 1]!;
    yb += v * px[n * 3 + 2]!;
  }
  const det = a * c - b * b;
  if (det > 1e-6) {
    const f0 = pack565((c * xr - b * yr) / det, (c * xg - b * yg) / det, (c * xb - b * yb) / det);
    const f1 = pack565((a * yr - b * xr) / det, (a * yg - b * xg) / det, (a * yb - b * xb) / det);
    if (f0 !== c1 || f1 !== c0) {
      const refined = indexed(f0, f1);
      if (refined < error) error = refined;
      else indexed(c0, c1);
    }
  }
  out[o] = orderedC0 & 255;
  out[o + 1] = orderedC0 >> 8;
  out[o + 2] = orderedC1 & 255;
  out[o + 3] = orderedC1 >> 8;
  out[o + 4] = chosen & 255;
  out[o + 5] = (chosen >>> 8) & 255;
  out[o + 6] = (chosen >>> 16) & 255;
  out[o + 7] = chosen >>> 24;
  return error;
}

function encodeColour(out: Uint8Array, o: number): void {
  let covered = 0;
  for (let n = 0; n < 16; n++) {
    if (counts[n]) covered++;
  }
  if (covered === 16 || covered === 0) {
    fitColour(out, o, false);
    return;
  }
  const own = fitColour(scratch, 0, true);
  if (fitColour(out, o, false) > own) {
    out.set(scratch, o);
  }
}

export function encodeBC3Rows(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  rowFrom: number,
  rowTo: number,
  firstRow = 0,
  premultiplied = true,
): Uint8Array {
  bc3ByteLength(width, height);
  if (
    !(rgba instanceof Uint8Array || rgba instanceof Uint8ClampedArray) ||
    ![rowFrom, rowTo, firstRow].every(Number.isSafeInteger) ||
    rowFrom < 0 ||
    rowTo < rowFrom ||
    rowTo > Math.ceil(height / 4) ||
    firstRow < 0 ||
    firstRow > rowFrom * 4 ||
    rgba.length < (Math.min(rowTo * 4, height) - firstRow) * width * 4
  ) {
    throw new RangeError("Invalid BC3 block rows or missing pixel rows");
  }
  const across = Math.ceil(width / 4);
  const out = new Uint8Array((rowTo - rowFrom) * across * 16);
  let o = 0;
  for (let by = rowFrom; by < rowTo; by++) {
    for (let bx = 0; bx < across; bx++, o += 16) {
      let empty = true;
      for (let j = 0; j < 4; j++) {
        const y = Math.min(by * 4 + j, height - 1) - firstRow;
        for (let i = 0; i < 4; i++) {
          const x = Math.min(bx * 4 + i, width - 1);
          const s = (y * width + x) * 4;
          const n = j * 4 + i;
          const r = rgba[s]!;
          const g = rgba[s + 1]!;
          const b = rgba[s + 2]!;
          const a = rgba[s + 3]!;
          px[n * 3] = r;
          px[n * 3 + 1] = g;
          px[n * 3 + 2] = b;
          alphas[n] = a;
          counts[n] = premultiplied ? a : 1;
          if (r | g | b | a) empty = false;
        }
      }
      if (empty) continue;
      encodeAlpha(out, o);
      encodeColour(out, o + 8);
    }
  }
  return out;
}

export function encodeBC3(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  opts: { premultiplied?: boolean } = {},
): Uint8Array {
  const expected = width * height * 4;
  if (!(rgba instanceof Uint8Array || rgba instanceof Uint8ClampedArray) || rgba.length !== expected) {
    throw new RangeError("Expected RGBA8 pixel buffer matching width * height * 4");
  }
  bc3ByteLength(width, height);
  return encodeBC3Rows(rgba, width, height, 0, Math.ceil(height / 4), 0, opts.premultiplied ?? true);
}

export function decodeBC3(blocks: Uint8Array, width: number, height: number): Uint8Array {
  const expected = bc3ByteLength(width, height);
  if (!(blocks instanceof Uint8Array) || blocks.byteLength !== expected) {
    throw new RangeError("Expected BC3 buffer matching bc3ByteLength(width, height)");
  }
  const out = new Uint8Array(width * height * 4);
  const across = Math.ceil(width / 4);
  const down = Math.ceil(height / 4);
  const aLut = new Uint8Array(8);
  const cLut = new Uint8Array(12);
  let o = 0;
  for (let by = 0; by < down; by++) {
    for (let bx = 0; bx < across; bx++, o += 16) {
      const a0 = blocks[o]!;
      const a1 = blocks[o + 1]!;
      aLut[0] = a0;
      aLut[1] = a1;
      if (a0 > a1) {
        for (let i = 1; i <= 6; i++) {
          aLut[i + 1] = Math.floor(((7 - i) * a0 + i * a1) / 7);
        }
      } else {
        for (let i = 1; i <= 4; i++) {
          aLut[i + 1] = Math.floor(((5 - i) * a0 + i * a1) / 5);
        }
        aLut[6] = 0;
        aLut[7] = 255;
      }
      const loA = blocks[o + 2]! | (blocks[o + 3]! << 8) | (blocks[o + 4]! << 16);
      const hiA = blocks[o + 5]! | (blocks[o + 6]! << 8) | (blocks[o + 7]! << 16);
      const c0 = blocks[o + 8]! | (blocks[o + 9]! << 8);
      const c1 = blocks[o + 10]! | (blocks[o + 11]! << 8);
      cLut[0] = r5(c0);
      cLut[1] = g6(c0);
      cLut[2] = b5(c0);
      cLut[3] = r5(c1);
      cLut[4] = g6(c1);
      cLut[5] = b5(c1);
      for (let k = 0; k < 3; k++) {
        cLut[6 + k] = Math.round((2 * cLut[k]! + cLut[3 + k]!) / 3);
        cLut[9 + k] = Math.round((cLut[k]! + 2 * cLut[3 + k]!) / 3);
      }
      const cBits =
        (blocks[o + 12]! | (blocks[o + 13]! << 8) | (blocks[o + 14]! << 16) | (blocks[o + 15]! << 24)) >>>
        0;
      for (let j = 0; j < 4; j++) {
        const y = by * 4 + j;
        if (y >= height) continue;
        for (let i = 0; i < 4; i++) {
          const x = bx * 4 + i;
          if (x >= width) continue;
          const n = j * 4 + i;
          const ai = n < 8 ? (loA >>> (n * 3)) & 7 : (hiA >>> ((n - 8) * 3)) & 7;
          const ci = (cBits >>> (n * 2)) & 3;
          const dst = (y * width + x) * 4;
          out[dst] = cLut[ci * 3]!;
          out[dst + 1] = cLut[ci * 3 + 1]!;
          out[dst + 2] = cLut[ci * 3 + 2]!;
          out[dst + 3] = aLut[ai]!;
        }
      }
    }
  }
  return out;
}

export function supportsBC3(
  renderer: THREE.WebGLRenderer | null | undefined,
  srgb = false,
): boolean {
  if (!renderer) return false;
  if (srgb) {
    if (renderer.extensions?.has?.("WEBGL_compressed_texture_s3tc_srgb")) return true;
    const withBackend = renderer as unknown as {
      backend?: { hasFeature?: (feature: string) => boolean };
    };
    if (withBackend.backend?.hasFeature?.("texture-compression-bc")) return true;
    return false;
  }
  if (renderer.extensions?.has?.("WEBGL_compressed_texture_s3tc")) return true;
  const withBackend = renderer as unknown as {
    backend?: { hasFeature?: (feature: string) => boolean };
  };
  if (withBackend.backend?.hasFeature?.("texture-compression-bc")) return true;
  return false;
}

export interface CompressedOrFallbackTextureOptions {
  premultiplied?: boolean;
  colorSpace?: THREE.ColorSpace;
  flipY?: boolean;
  minFilter?: THREE.MinificationTextureFilter;
  magFilter?: THREE.MagnificationTextureFilter;
  wrapS?: THREE.Wrapping;
  wrapT?: THREE.Wrapping;
}

export function createCompressedOrFallbackTexture(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  renderer?: THREE.WebGLRenderer | null,
  opts: CompressedOrFallbackTextureOptions = {},
): THREE.CompressedTexture | THREE.DataTexture {
  bc3ByteLength(width, height);
  const expected = width * height * 4;
  if (!(rgba instanceof Uint8Array || rgba instanceof Uint8ClampedArray) || rgba.length !== expected) {
    throw new RangeError("Expected RGBA8 pixel buffer matching width * height * 4");
  }
  const needsSrgb = opts.colorSpace === THREE.SRGBColorSpace;
  const canUseBC3 =
    supportsBC3(renderer, needsSrgb) && width % 4 === 0 && height % 4 === 0;
  let tex: THREE.CompressedTexture | THREE.DataTexture;
  if (canUseBC3) {
    const encoded = encodeBC3(rgba, width, height, {
      premultiplied: opts.premultiplied ?? true,
    });
    tex = new THREE.CompressedTexture(
      [{ data: encoded as Uint8Array<ArrayBuffer>, width, height }],
      width,
      height,
      THREE.RGBA_S3TC_DXT5_Format,
    );
  } else {
    const copy = new Uint8Array(expected);
    copy.set(rgba);
    tex = new THREE.DataTexture(copy, width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
  }
  tex.minFilter = opts.minFilter ?? THREE.LinearFilter;
  tex.magFilter = opts.magFilter ?? THREE.LinearFilter;
  tex.wrapS = opts.wrapS ?? THREE.ClampToEdgeWrapping;
  tex.wrapT = opts.wrapT ?? THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.flipY = opts.flipY ?? false;
  if (opts.colorSpace !== undefined) tex.colorSpace = opts.colorSpace;
  tex.needsUpdate = true;
  tex.userData = { ...tex.userData, owned: true, bc3Compressed: canUseBC3 };
  return tex;
}
