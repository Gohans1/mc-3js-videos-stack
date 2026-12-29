import { wgslLibrary } from "./wgsl-library";

export const common = wgslLibrary(
  `
fn fsMod(x: f32, y: f32) -> f32 {
  return x - y * floor(x / y);
}

fn fsRot2(a: f32) -> mat2x2f {
  let cs = normalize(vec2f(cos(a), sin(a)));
  return mat2x2f(cs.x, cs.y, -cs.y, cs.x);
}

fn fsRemap(x: f32, a: f32, b: f32, c: f32, d: f32) -> f32 {
  return c + (d - c) * (x - a) / (b - a);
}

fn fsLinearstep(a: f32, b: f32, x: f32) -> f32 {
  return clamp((x - a) / (b - a), 0.0, 1.0);
}

fn fsCubicPulse(c: f32, w: f32, at: f32) -> f32 {
  let away = abs(at - c);
  if (away > w) { return 0.0; }
  let x = away / w;
  return 1.0 - x * x * (3.0 - 2.0 * x);
}

fn fsExpImpulse(x: f32, k: f32) -> f32 {
  let h = k * x;
  return h * exp(1.0 - h);
}

fn fsGain(x: f32, k: f32) -> f32 {
  let cx = clamp(x, 1e-5, 1.0 - 1e-5);
  let a = 0.5 * pow(2.0 * (select(1.0 - cx, cx, (cx < 0.5))), k);
  return select(1.0 - a, a, (cx < 0.5));
}

fn fsParabola(x: f32, k: f32) -> f32 {
  return pow(max(4.0 * x * (1.0 - x), 1e-5), k);
}
`,
);

export const floored = wgslLibrary(`
fn floorMod(a: f32, b: f32) -> f32 { return a - b * floor(a / b); }
fn floorMod2d(a: vec2f, b: vec2f) -> vec2f { return a - b * floor(a / b); }
fn floorMod3d(a: vec3f, b: vec3f) -> vec3f { return a - b * floor(a / b); }
`);

export const hash = wgslLibrary(
  `
fn fsPcg1d(v: u32) -> u32 {
  let state = v * 747796405u + 2891336453u;
  let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

fn fsPcg2d(vIn: vec2u) -> vec2u {
  var v = vIn;
  v = v * 1664525u + 1013904223u;
  v.x += v.y * 1664525u;
  v.y += v.x * 1664525u;
  v ^= v >> vec2u(16u);
  v.x += v.y * 1664525u;
  v.y += v.x * 1664525u;
  v ^= v >> vec2u(16u);
  return v;
}

fn fsPcg3d(vIn: vec3u) -> vec3u {
  var v = vIn;
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  return v;
}

fn fsHash12(p: vec2f) -> f32 {
  let q = vec2u(vec2i(floor(p)));
  return f32(fsPcg1d(q.x + fsPcg1d(q.y)) >> 8u) * (1.0 / 16777216.0);
}

fn fsHash13(p: vec3f) -> f32 {
  let q = vec3u(vec3i(floor(p)));
  return f32(fsPcg1d(q.x + fsPcg1d(q.y + fsPcg1d(q.z))) >> 8u) * (1.0 / 16777216.0);
}

fn fsHash22(p: vec2f) -> vec2f {
  let q = vec2u(vec2i(floor(p)));
  return vec2f(fsPcg3d(vec3u(q, 0x2545u)).xy >> vec2u(8u)) * (1.0 / 16777216.0);
}

fn fsHash32(p: vec2f) -> vec3f {
  let q = vec2u(vec2i(floor(p)));
  return vec3f(fsPcg3d(vec3u(q, 0x9E37u)) >> vec3u(8u)) * (1.0 / 16777216.0);
}

fn fsHash33(p: vec3f) -> vec3f {
  let q = vec3u(vec3i(floor(p)));
  return vec3f(fsPcg3d(q) >> vec3u(8u)) * (1.0 / 16777216.0);
}
`,
);

export const noise = wgslLibrary(
  `
fn fsQuinticFade2(f: vec2f) -> vec2f { return f * f * f * (f * (f * 6.0 - 15.0) + 10.0); }
fn fsQuinticFade3(f: vec3f) -> vec3f { return f * f * f * (f * (f * 6.0 - 15.0) + 10.0); }
fn fsQuinticFadeDeriv2(f: vec2f) -> vec2f { return 30.0 * f * f * (f * (f - 2.0) + 1.0); }
fn fsQuinticFadeDeriv3(f: vec3f) -> vec3f { return 30.0 * f * f * (f * (f - 2.0) + 1.0); }

fn fsValueNoiseD2(p: vec2f) -> vec3f {
  let i = floor(p); let f = fract(p);
  let u = fsQuinticFade2(f); let du = fsQuinticFadeDeriv2(f);
  let a = fsHash12(i);
  let b = fsHash12(i + vec2f(1.0, 0.0));
  let c = fsHash12(i + vec2f(0.0, 1.0));
  let d = fsHash12(i + vec2f(1.0, 1.0));
  let k1 = b - a; let k2 = c - a; let k3 = a - b - c + d;
  return vec3f(
    a + k1 * u.x + k2 * u.y + k3 * u.x * u.y,
    du * vec2f(k1 + k3 * u.y, k2 + k3 * u.x)
  );
}

fn fsValueNoise2(p: vec2f) -> f32 { return fsValueNoiseD2(p).x; }

fn fsValueNoise3(p: vec3f) -> f32 {
  let i = floor(p); let f = fract(p);
  let u = fsQuinticFade3(f);
  return mix(
    mix(
      mix(fsHash13(i + vec3f(0.0, 0.0, 0.0)), fsHash13(i + vec3f(1.0, 0.0, 0.0)), u.x),
      mix(fsHash13(i + vec3f(0.0, 1.0, 0.0)), fsHash13(i + vec3f(1.0, 1.0, 0.0)), u.x),
      u.y
    ),
    mix(
      mix(fsHash13(i + vec3f(0.0, 0.0, 1.0)), fsHash13(i + vec3f(1.0, 0.0, 1.0)), u.x),
      mix(fsHash13(i + vec3f(0.0, 1.0, 1.0)), fsHash13(i + vec3f(1.0, 1.0, 1.0)), u.x),
      u.y
    ),
    u.z
  );
}

fn fsLatticeGradient(cell: vec2f) -> vec2f {
  let a = 6.283185307179586 * fsHash12(cell);
  return vec2f(cos(a), sin(a));
}

fn fsGradientNoiseD2(p: vec2f) -> vec3f {
  let i = floor(p); let f = fract(p);
  let u = fsQuinticFade2(f); let du = fsQuinticFadeDeriv2(f);
  let ga = fsLatticeGradient(i);
  let gb = fsLatticeGradient(i + vec2f(1.0, 0.0));
  let gc = fsLatticeGradient(i + vec2f(0.0, 1.0));
  let gd = fsLatticeGradient(i + vec2f(1.0, 1.0));
  let va = dot(ga, f);
  let vb = dot(gb, f - vec2f(1.0, 0.0));
  let vc = dot(gc, f - vec2f(0.0, 1.0));
  let vd = dot(gd, f - vec2f(1.0, 1.0));
  let k = va - vb - vc + vd;
  let value = va + u.x * (vb - va) + u.y * (vc - va) + u.x * u.y * k;
  let deriv = ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * (ga - gb - gc + gd)
    + du * (vec2f(vb - va, vc - va) + u.yx * k);
  return vec3f(value, deriv);
}

fn fsGradientNoise2(p: vec2f) -> f32 { return fsGradientNoiseD2(p).x; }

fn fsGradientNoiseD3(p: vec3f) -> vec4f {
  let i = floor(p); let f = fract(p);
  let u = fsQuinticFade3(f); let du = fsQuinticFadeDeriv3(f);
  let g000 = fsHash33(i) * 2.0 - 1.0;
  let g100 = fsHash33(i + vec3f(1.0, 0.0, 0.0)) * 2.0 - 1.0;
  let g010 = fsHash33(i + vec3f(0.0, 1.0, 0.0)) * 2.0 - 1.0;
  let g110 = fsHash33(i + vec3f(1.0, 1.0, 0.0)) * 2.0 - 1.0;
  let g001 = fsHash33(i + vec3f(0.0, 0.0, 1.0)) * 2.0 - 1.0;
  let g101 = fsHash33(i + vec3f(1.0, 0.0, 1.0)) * 2.0 - 1.0;
  let g011 = fsHash33(i + vec3f(0.0, 1.0, 1.0)) * 2.0 - 1.0;
  let g111 = fsHash33(i + vec3f(1.0, 1.0, 1.0)) * 2.0 - 1.0;
  let v000 = dot(g000, f);
  let v100 = dot(g100, f - vec3f(1.0, 0.0, 0.0));
  let v010 = dot(g010, f - vec3f(0.0, 1.0, 0.0));
  let v110 = dot(g110, f - vec3f(1.0, 1.0, 0.0));
  let v001 = dot(g001, f - vec3f(0.0, 0.0, 1.0));
  let v101 = dot(g101, f - vec3f(1.0, 0.0, 1.0));
  let v011 = dot(g011, f - vec3f(0.0, 1.0, 1.0));
  let v111 = dot(g111, f - vec3f(1.0, 1.0, 1.0));
  let kx = v100 - v000; let ky = v010 - v000; let kz = v001 - v000;
  let kxy = v000 - v100 - v010 + v110;
  let kyz = v000 - v010 - v001 + v011;
  let kzx = v000 - v100 - v001 + v101;
  let kxyz = -v000 + v100 + v010 - v110 + v001 - v101 - v011 + v111;
  let value = v000 + kx * u.x + ky * u.y + kz * u.z
    + kxy * u.x * u.y + kyz * u.y * u.z + kzx * u.z * u.x + kxyz * u.x * u.y * u.z;
  let grad = g000 + (g100 - g000) * u.x + (g010 - g000) * u.y + (g001 - g000) * u.z
    + (g000 - g100 - g010 + g110) * u.x * u.y
    + (g000 - g010 - g001 + g011) * u.y * u.z
    + (g000 - g100 - g001 + g101) * u.z * u.x
    + (-g000 + g100 + g010 - g110 + g001 - g101 - g011 + g111) * u.x * u.y * u.z
    + du * vec3f(
      kx + kxy * u.y + kzx * u.z + kxyz * u.y * u.z,
      ky + kxy * u.x + kyz * u.z + kxyz * u.x * u.z,
      kz + kyz * u.y + kzx * u.x + kxyz * u.x * u.y
    );
  return vec4f(value, grad);
}

fn fsGradientNoise3(p: vec3f) -> f32 { return fsGradientNoiseD3(p).x; }

const FS_FBM_MAX_OCTAVES = 12;

fn fsFbmOf2(pIn: vec2f, octaves: i32, lacunarity: f32, persistence: f32) -> f32 {
  var p = pIn;
  const octaveRotation = mat2x2f(0.8, 0.6, -0.6, 0.8);
  var sum: f32 = 0.0; var amp: f32 = 1.0; var norm: f32 = 0.0;
  for (var i: i32 = 0; i < FS_FBM_MAX_OCTAVES; i++) {
    if (i >= octaves) { break; }
    sum += amp * fsGradientNoise2(p);
    norm += amp;
    amp *= persistence;
    p = lacunarity * (octaveRotation * p) + vec2f(17.13, -3.71);
  }
  return 1.4 * sum / max(norm, 1e-8);
}

fn fsFbm2(p: vec2f, octaves: i32) -> f32 { return fsFbmOf2(p, octaves, 2.01, 0.5); }

fn fsFbmLod(pIn: vec2f, octaves: i32, footprint: f32) -> f32 {
  var p = pIn;
  let count = clamp(octaves, 0, FS_FBM_MAX_OCTAVES);
  if (count == 0) { return 0.0; }
  var width: f32 = max(footprint, 0.0);
  var sum: f32 = 0.0; var amplitude: f32 = 1.0;
  const rotation = mat2x2f(0.8, 0.6, -0.6, 0.8);
  for (var i: i32 = 0; i < FS_FBM_MAX_OCTAVES; i++) {
    if (i >= count || width >= 0.5) { break; }
    let keep = 1.0 - smoothstep(0.25, 0.5, width);
    sum += amplitude * keep * fsGradientNoise2(p);
    p = 2.01 * (rotation * p) + vec2f(17.13, -3.71);
    amplitude *= 0.5;
    width *= 2.01;
  }
  return 1.4 * sum / (2.0 * (1.0 - exp2(-f32(count))));
}

fn fsFbmOf3(pIn: vec3f, octaves: i32, lacunarity: f32, persistence: f32) -> f32 {
  var p = pIn;
  const octaveRotation = mat3x3f(
    0.00, 0.80, 0.60,
    -0.80, 0.36, -0.48,
    -0.60, -0.48, 0.64
  );
  var sum: f32 = 0.0; var amp: f32 = 1.0; var norm: f32 = 0.0;
  for (var i: i32 = 0; i < FS_FBM_MAX_OCTAVES; i++) {
    if (i >= octaves) { break; }
    sum += amp * fsGradientNoise3(p);
    norm += amp;
    amp *= persistence;
    p = lacunarity * (octaveRotation * p) + vec3f(17.13, -3.71, 5.29);
  }
  return sum / max(norm, 1e-8);
}

fn fsFbm3(p: vec3f, octaves: i32) -> f32 { return fsFbmOf3(p, octaves, 2.02, 0.5); }

fn fsFbmLod3(pIn: vec3f, octaves: i32, footprint: f32) -> f32 {
  var p = pIn;
  const rotation = mat3x3f(
    0.00, 0.80, 0.60,
    -0.80, 0.36, -0.48,
    -0.60, -0.48, 0.64
  );
  let count = clamp(octaves, 1, 6);
  var width = max(footprint, 0.0);
  var sum = 0.0;
  var amp = 1.0;
  for (var i = 0; i < count; i++) {
    if (width >= 0.5) { break; }
    sum += amp * (1.0 - smoothstep(0.25, 0.5, width)) * fsGradientNoise3(p);
    p = 2.02 * (rotation * p) + vec3f(17.13, -3.71, 5.29);
    amp *= 0.5;
    width *= 2.02;
  }
  return sum / (2.0 * (1.0 - exp2(-f32(count))));
}

fn fsRidgedFbm(pIn: vec2f, octaves: i32) -> f32 {
  var p = pIn;
  const octaveRotation = mat2x2f(0.8, 0.6, -0.6, 0.8);
  var sum: f32 = 0.0; var amp: f32 = 0.5; var weight: f32 = 1.0; var norm: f32 = 0.0;
  for (var i: i32 = 0; i < FS_FBM_MAX_OCTAVES; i++) {
    if (i >= octaves) { break; }
    var n: f32 = 1.0 - abs(fsGradientNoise2(p) * 1.4);
    n *= n;
    sum += amp * n * weight;
    norm += amp;
    weight = clamp(n * 2.0, 0.0, 1.0);
    amp *= 0.5;
    p = 2.01 * (octaveRotation * p) + vec2f(17.13, -3.71);
  }
  return sum / max(norm, 1e-8);
}

fn fsWarpedFbm(p: vec2f, strength: f32, octaves: i32) -> f32 {
  let q = vec2f(fsFbm2(p, octaves), fsFbm2(p + vec2f(3.1, 7.4), octaves));
  let r = vec2f(
    fsFbm2(p + strength * q + vec2f(9.7, 2.6), octaves),
    fsFbm2(p + strength * q + vec2f(6.3, 1.9), octaves)
  );
  return fsFbm2(p + strength * r, octaves);
}

fn fsVoronoiBorder(p: vec2f, jitter: f32) -> vec3f {
  let ip = floor(p); let fp = fract(p);
  var mg: vec2f = vec2f(0.0); var mr: vec2f = vec2f(0.0);
  var md: f32 = 8.0;
  for (var j: i32 = -1; j <= 1; j++) { for (var i: i32 = -1; i <= 1; i++) {
    var g: vec2f = vec2f(f32(i), f32(j));
    var r: vec2f = g + jitter * fsHash22(ip + g) - fp;
    let d = dot(r, r);
    if (d < md) { md = d; mr = r; mg = g; }
  } }
  md = 8.0;
  for (var j: i32 = -2; j <= 2; j++) { for (var i: i32 = -2; i <= 2; i++) {
    var g: vec2f = mg + vec2f(f32(i), f32(j));
    var r: vec2f = g + jitter * fsHash22(ip + g) - fp;
    let diff = mr - r;
    if (dot(diff, diff) > 1e-5) {
      md = min(md, dot(0.5 * (mr + r), normalize(r - mr)));
    }
  } }
  return vec3f(md, mr);
}

fn fsCurlNoise2(p: vec2f) -> vec2f {
  let n = fsGradientNoiseD2(p);
  return vec2f(n.z, -n.y);
}

fn fsCurlNoise3(p: vec3f) -> vec3f {
  let a = fsGradientNoiseD3(p).yzw;
  let b = fsGradientNoiseD3(p + vec3f(31.416, -47.853, 12.793)).yzw;
  let c = fsGradientNoiseD3(p + vec3f(-23.719, 18.274, -56.183)).yzw;
  return vec3f(c.y - b.z, a.z - c.x, b.x - a.y);
}
`,
  hash,
);

export const surfNoise = wgslLibrary(
  `
fn surfHash(p: vec2f) -> f32 {
  let q = vec2i(floor(p));
  let h = fsPcg1d(u32(q.x) + fsPcg1d(u32(q.y) + 1013904223u));
  return f32(h >> 8u) * (1.0 / 16777216.0);
}
fn surfValue(p: vec2f) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(surfHash(i), surfHash(i + vec2f(1.0, 0.0)), f.x),
    mix(surfHash(i + vec2f(0.0, 1.0)), surfHash(i + vec2f(1.0, 1.0)), f.x),
    f.y
  );
}
fn surfFbm(p_in: vec2f) -> f32 {
  var p = p_in;
  var s = 0.0;
  var a = 0.5;
  for (var i = 0; i < 4; i++) {
    s += a * surfValue(p);
    p = mat2x2f(1.6, -1.2, 1.2, 1.6) * p + 7.7;
    a *= 0.5;
  }
  return s;
}
`,
  hash,
);

export const water = wgslLibrary(
  `
fn fsWaterDispersion(kIn: f32, depth: f32, gravity: f32) -> f32 {
  var k = kIn;
  k = max(k, 0.0);
  let e = exp(-2.0 * k * max(depth, 0.0));
  return sqrt(max(gravity, 0.0) * k * (1.0 - e) / (1.0 + e));
}

fn fsWaterWaveD(xz: vec2f, time: f32, direction: vec2f, wavelength: f32, amplitude: f32, depth: f32, footprint: f32) -> vec4f {
  let dl = length(direction);
  let dir = select(vec2f(1.0, 0.0), direction / dl, dl > 0.000001);
  let lengthM = max(wavelength, 0.0001);
  let k = 6.283185307179586 / lengthM;
  let keep = smoothstep(2.0, 6.0, lengthM / max(footprint, 0.000001));
  let phase = k * dot(dir, xz) - fsWaterDispersion(k, depth, 9.81) * time;
  let h = amplitude * keep * sin(phase);
  return vec4f(h, amplitude * keep * k * cos(phase) * dir, -k * k * h);
}

fn fsFresnelDielectric(cosIncident: f32, etaIncident: f32, etaTransmitted: f32) -> f32 {
  let ci = clamp(abs(cosIncident), 0.0, 1.0);
  let ei = max(etaIncident, 0.000001); let et = max(etaTransmitted, 0.000001);
  if (abs(ei - et) < 0.0000001) { return 0.0; }
  let sinT2 = (ei * ei) / (et * et) * max(0.0, 1.0 - ci * ci);
  if (sinT2 >= 1.0) { return 1.0; }
  let ct = sqrt(max(0.0, 1.0 - sinT2));
  let rs = (ei * ci - et * ct) / max(ei * ci + et * ct, 0.000001);
  let rp = (et * ci - ei * ct) / max(et * ci + ei * ct, 0.000001);
  return clamp(0.5 * (rs * rs + rp * rp), 0.0, 1.0);
}

fn fsBeerTransmittance(extinction: vec3f, pathLength: f32) -> vec3f {
  return exp(-max(extinction, vec3f(0.0)) * max(pathLength, 0.0));
}

fn fsCurrentBend(heightFraction: f32, amplitude: f32, phase: f32) -> f32 {
  let h = clamp(heightFraction, 0.0, 1.0);
  return amplitude * h * h * (0.72 * sin(phase - 2.4 * h) + 0.28 * sin(1.7 * phase + 3.1 * h));
}

fn fsCausticLace(p: vec2f, time: f32, footprint: f32) -> f32 {
  let q = p + 0.22 * vec2f(sin(1.7 * p.y + time), cos(1.3 * p.x - 0.7 * time));
  let f = sin(2.9 * q.x + q.y) + 0.80 * sin(2.6 * q.y - 1.2 * q.x);
  let width = clamp(2.0 * footprint, 0.015, 0.30);
  let line = 1.0 - smoothstep(0.055, 0.055 + width, abs(f));
  return mix(line, 0.085, smoothstep(0.08, 0.32, footprint));
}

struct FsWaterWaveDeriv {
  slope: vec2f,
  bend: vec3f,
}

fn fsWaterLensAt(p: vec2f, time: f32, depth: f32, footprint: f32, rippleStrength: f32) -> FsWaterWaveDeriv {
  let q = p + 0.35 * sin(p.yx * vec2f(0.9, 1.1) + 1.3 * sin(p * 0.5));
  var slope: vec2f = vec2f(0.0);
  var bend: vec3f = vec3f(0.0);
  let pxPerM = 1.0 / max(footprint, 1e-4);
  let slopeAmp = rippleStrength * sqrt(2.0 / 8.0) * smoothstep(0.0, 0.25, depth);
  for (var i: i32 = 0; i < 8; i++) {
    let wl = 0.14 * pow(18.0, (f32(i) + 0.5) / 8.0);
    let k = 6.28318530718 / wl;
    let turn = (fract(f32(i) * 0.6180339887) - 0.5) * 2.8;
    let d = vec2f(cos(turn) * 0.8 - sin(turn) * 0.6, sin(turn) * 0.8 + cos(turn) * 0.6);
    let phase = k * dot(d, q) - sqrt(9.81 * k + 7.3e-5 * k * k * k) * time + f32(i) * 2.4;
    let seen = smoothstep(3.0, 9.0, wl * pxPerM);
    slope += d * (slopeAmp * cos(phase) * seen);
    bend -= vec3f(d * d, d.x * d.y) * (slopeAmp * k * sin(phase) * seen);
  }
  return FsWaterWaveDeriv(slope, bend);
}

fn fsAnalyticCaustic(bedXZ: vec2f, depth: f32, sunDir: vec3f, time: f32, footprint: f32, rippleStrength: f32) -> f32 {
  let across = sunDir.xz / 1.333;
  let above = bedXZ + across * inverseSqrt(max(1.0 - dot(across, across), 0.05)) * depth;
  let reach = min(depth, 1.5) * 0.25;
  let w0 = fsWaterLensAt(above, time, depth, footprint, rippleStrength);
  let w1 = fsWaterLensAt(above - w0.slope * reach, time, depth, footprint, rippleStrength);
  let squeeze = vec2f(1.0) + w1.bend.xy * reach;
  let crossT = w1.bend.z * reach;
  return min(1.0 / max(abs(squeeze.x * squeeze.y - crossT * crossT), 0.1), 6.0);
}
`,
);

export const sdf = wgslLibrary(
  `
fn fsSmin(a: f32, b: f32, k: f32) -> f32 {
  let h = clamp(0.5 + 0.5 * (b - a) / max(k, 1e-6), 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

fn fsSmax(a: f32, b: f32, k: f32) -> f32 {
  return -fsSmin(-a, -b, k);
}

fn fsSdBox(p: vec3f, b: vec3f) -> f32 {
  let q = abs(p) - b;
  return length(max(q, vec3f(0.0))) + min(max(q.x, max(q.y, q.z)), 0.0);
}

fn fsSdRoundBox(p: vec3f, b: vec3f, r: f32) -> f32 {
  let q = abs(p) - b + r;
  return length(max(q, vec3f(0.0))) + min(max(q.x, max(q.y, q.z)), 0.0) - r;
}

fn fsSdCapsule(p: vec3f, a: vec3f, b: vec3f, r: f32) -> f32 {
  let pa = p - a; let ba = b - a;
  let h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0);
  return length(pa - ba * h) - r;
}
`,
);

export const atmosphere = wgslLibrary(
  `
fn fsHgPhase(mu: f32, g: f32) -> f32 {
  let g2 = g * g;
  return (1.0 - g2) / (12.566370614359172 * pow(max(1.0 + g2 - 2.0 * g * mu, 1e-6), 1.5));
}

fn fsDualLobePhase(mu: f32, gF: f32, gB: f32, w: f32) -> f32 {
  return mix(fsHgPhase(mu, gB), fsHgPhase(mu, gF), w);
}

fn fsBeerPowder(d: f32) -> f32 {
  return 2.0 * exp(-d) * (1.0 - exp(-2.0 * d));
}

fn fsRaySphere(ro: vec3f, rd: vec3f, center: vec3f, radius: f32) -> vec2f {
  let oc = ro - center;
  let b = dot(oc, rd);
  let q = oc - b * rd;
  let h = radius * radius - dot(q, q);
  if (h < 0.0) { return vec2f(-1.0); }
  return vec2f(-b - sqrt(h), -b + sqrt(h));
}

fn fsStepShare(tau: vec3f) -> vec3f {
  let x = min(tau, vec3f(0.05));
  let thin = 1.0 + x * (x * (1.0 / 6.0 - x / 24.0) - 0.5);
  return mix(thin, (1.0 - exp(-tau)) / max(tau, vec3f(0.05)), step(vec3f(0.05), tau));
}

fn fsHeightFogOpticalDepth(ro: vec3f, rd: vec3f, t: f32, baseY: f32, density: f32, heightFalloff: f32) -> f32 {
  if (density <= 0.0 || t <= 0.0) { return 0.0; }
  let k = max(heightFalloff, 0.0);
  let y0 = ro.y - baseY;
  let rise = k * t * rd.y;
  let x = abs(rise);
  let mean = select((1.0 - exp(-x)) / x, 1.0 - x * (0.5 - x * (1.0 / 6.0)), x < 1e-4);
  let peak = density * exp(-clamp(k * y0 + min(rise, 0.0), -60.0, 60.0));
  return peak * t * mean;
}
`,
);

export const volume = wgslLibrary(
  `
fn fsUnitBox(ro: vec3f, rd: vec3f) -> vec2f {
  let inv = 1.0 / select(rd, vec3f(1e-7), rd == vec3f(0.0));
  let a = (-0.5 - ro) * inv;
  let b = (0.5 - ro) * inv;
  let near = min(a, b);
  let far = max(a, b);
  return vec2f(max(max(max(near.x, near.y), near.z), 0.0), min(min(far.x, far.y), far.z));
}

fn fsInterleavedNoise(p: vec2f) -> f32 {
  return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715))));
}
`,
);

export const softDepth = wgslLibrary(
  `
fn fsViewDepth(depth: f32, near: f32, far: f32) -> f32 {
  return near * far / max(far - depth * (far - near), 1e-5);
}

fn fsSoftDepthFade(depthTex: texture_depth_2d, screenUv: vec2f, viewDepth: f32, near: f32, far: f32, softness: f32) -> f32 {
  let size = vec2f(textureDimensions(depthTex));
  let depth = textureLoad(depthTex, vec2i(clamp(screenUv, vec2f(0.001), vec2f(0.999)) * size), 0);
  return smoothstep(0.0, max(softness, 1e-4), fsViewDepth(depth, near, far) - viewDepth);
}
`,
);

export const color = wgslLibrary(
  `
fn fsLuminance(c: vec3f) -> f32 {
  return dot(c, vec3f(0.2126, 0.7152, 0.0722));
}

fn fsSaturation(c: vec3f, s: f32) -> vec3f {
  return mix(vec3f(fsLuminance(c)), c, s);
}

fn fsLinearSrgbToOklab(c: vec3f) -> vec3f {
  var lms: vec3f = c * mat3x3f(
    0.4122214708, 0.5363325363, 0.0514459929,
    0.2119034982, 0.6806995451, 0.1073969566,
    0.0883024619, 0.2817188376, 0.6299787005
  );
  lms = sign(lms) * pow(abs(lms), vec3f(1.0 / 3.0));
  return lms * mat3x3f(
    0.2104542553, 0.7936177850, -0.0040720468,
    1.9779984951, -2.4285922050, 0.4505937099,
    0.0259040371, 0.7827717662, -0.8086757660
  );
}

fn fsOklabToLinearSrgb(lab: vec3f) -> vec3f {
  var lms: vec3f = lab * mat3x3f(
    1.0, 0.3963377774, 0.2158037573,
    1.0, -0.1055613458, -0.0638541728,
    1.0, -0.0894841775, -1.2914855480
  );
  lms = lms * lms * lms;
  return lms * mat3x3f(
    4.0767416621, -3.3077115913, 0.2309699292,
    -1.2684380046, 2.6097574011, -0.3413193965,
    -0.0041960863, -0.7034186147, 1.7076147010
  );
}

fn fsMixOklab(a: vec3f, b: vec3f, t: f32) -> vec3f {
  return fsOklabToLinearSrgb(mix(fsLinearSrgbToOklab(a), fsLinearSrgbToOklab(b), t));
}

fn fsOklchToLinearSrgb(lch: vec3f) -> vec3f {
  return fsOklabToLinearSrgb(vec3f(lch.x, lch.y * cos(lch.z), lch.y * sin(lch.z)));
}

fn fsBlackbody(kelvin: f32) -> vec3f {
  let T = clamp(kelvin, 1000.0, 15000.0);
  let u = (0.860117757 + 1.54118254e-4 * T + 1.28641212e-7 * T * T)
    / (1.0 + 8.42420235e-4 * T + 7.08145163e-7 * T * T);
  let v = (0.317398726 + 4.22806245e-5 * T + 4.20481691e-8 * T * T)
    / (1.0 - 2.89741816e-5 * T + 1.61456053e-7 * T * T);
  let x = 3.0 * u / (2.0 * u - 8.0 * v + 4.0);
  let y = 2.0 * v / (2.0 * u - 8.0 * v + 4.0);
  let xyz = vec3f(x / y, 1.0, (1.0 - x - y) / y);
  var rgb: vec3f = xyz * mat3x3f(
    3.2406, -1.5372, -0.4986,
    -0.9689, 1.8758, 0.0415,
    0.0557, -0.2040, 1.0570
  );
  rgb = max(rgb, vec3f(0.0));
  return rgb / max(max(rgb.r, rgb.g), max(rgb.b, 1e-6));
}
`,
);

export const shading = wgslLibrary(
  `
fn fsFresnelSchlick(u: f32, f0: vec3f) -> vec3f {
  let m = clamp(1.0 - u, 0.0, 1.0);
  let m2 = m * m;
  return f0 + (1.0 - f0) * (m2 * m2 * m);
}

fn fsWrapDiffuse(n: vec3f, l: vec3f, w: f32) -> f32 {
  return max((dot(n, l) + w) / ((1.0 + w) * (1.0 + w)), 0.0);
}

fn fsTranslucency(n: vec3f, v: vec3f, l: vec3f, distortion: f32, power: f32, thickness: f32) -> f32 {
  let hv = l + n * distortion;
  let hl = length(hv);
  let h = select(l, hv / hl, hl > 1e-5);
  return pow(max(clamp(dot(v, -h), 0.0, 1.0), 1e-5), power) * (1.0 - clamp(thickness, 0.0, 1.0));
}

fn fsLeafBeerTransmittance(baseTrans: vec3f, absorbRate: vec3f, thicknessMask: f32) -> vec3f {
  let m = max(thicknessMask, 0.0);
  return max(baseTrans, vec3f(0.0)) * exp(-m * max(absorbRate, vec3f(0.0)));
}

fn fsRimLight(n: vec3f, v: vec3f, power: f32) -> f32 {
  return pow(clamp(1.0 - dot(n, v), 0.0, 1.0), power);
}
`,
);

export const pattern = wgslLibrary(
  `
fn fsTriangleWave(x: vec2f) -> vec2f {
  return 1.0 - 2.0 * abs(fract(x * 0.5) - 0.5);
}

fn fsFilteredChecker(p: vec2f, footprint: vec2f) -> f32 {
  let w = max(footprint, vec2f(1e-4));
  let i = (fsTriangleWave(p + 0.5 * w) - fsTriangleWave(p - 0.5 * w)) / w;
  return 0.5 - 0.5 * i.x * i.y;
}

fn fsFilteredGrid(p: vec2f, footprint: vec2f, n: f32) -> f32 {
  let w = max(footprint, vec2f(1e-4));
  let a = p + 0.5 * w;
  let b = p - 0.5 * w;
  let i = (floor(a) + min(fract(a) * n, vec2f(1.0)) - floor(b) - min(fract(b) * n, vec2f(1.0))) / (n * w);
  return 1.0 - (1.0 - i.x) * (1.0 - i.y);
}

fn fsFilteredStripes(x: f32, footprint: f32) -> f32 {
  let w = max(footprint, 1e-4);
  let a = x + 0.5 * w; let b = x - 0.5 * w;
  let ia = floor(a) * 0.5 + max(fract(a) - 0.5, 0.0);
  let ib = floor(b) * 0.5 + max(fract(b) - 0.5, 0.0);
  return (ia - ib) / w;
}

fn fsFacadeWindowMask(uv: vec2f, size: vec2f, footprint: vec2f) -> f32 {
  let fill = clamp(size, vec2f(0.0), vec2f(1.0));
  let w = max(footprint, vec2f(0.0001));
  let a = uv + 0.5 * fill + 0.5 * w;
  let b = uv + 0.5 * fill - 0.5 * w;
  let ia = floor(a) * fill + min(fract(a), fill);
  let ib = floor(b) * fill + min(fract(b), fill);
  let coverage = clamp((ia - ib) / w, vec2f(0.0), vec2f(1.0));
  return coverage.x * coverage.y;
}

fn fsFillAA(d: f32) -> f32 {
  let w = length(vec2f(dpdx(d), -dpdy(d)));
  return clamp(0.5 - d / max(w, 1e-6), 0.0, 1.0);
}

fn fsFillAt(d: f32, px: f32) -> f32 {
  return clamp(0.5 - d / max(px, 1e-6), 0.0, 1.0);
}

fn fsStrokeAA(d: f32, hw: f32, px: f32) -> f32 {
  return fsFillAt(abs(d) - hw, px);
}
`,
);

export const debug = wgslLibrary(
  `
fn fsDebugNormal(n: vec3f) -> vec3f {
  return 0.5 + 0.5 * n;
}

fn fsDebugIdColor(id: f32) -> vec3f {
  return 0.55 + 0.45 * cos(6.283185307179586 * (0.618034 * id + vec3f(0.0, 0.33, 0.67)));
}

fn fsDebugHeat(value: f32) -> vec3f {
  let t = saturate(value);
  return saturate(vec3f(1.5 * t, 1.6 * t * t * t - 0.1, 0.9 * sin(3.141592653589793 * t) + 0.2 * t * t));
}
`,
);

export const psrdnoise = wgslLibrary(
  `
fn fsPsrdMod3(x: vec3f, y: f32) -> vec3f { return x - y * floor(x / y); }
fn fsPsrdMod4(x: vec4f, y: f32) -> vec4f { return x - y * floor(x / y); }

fn fsPsrdPermute4(i: vec4f) -> vec4f {
  let im = fsPsrdMod4(i, 289.0);
  return fsPsrdMod4(((im * 34.0) + 10.0) * im, 289.0);
}

fn fsPsrdnoise2(x: vec2f, period: vec2f, alpha: f32) -> vec3f {
  let uv = vec2f(x.x + x.y * 0.5, x.y);
  let i0 = floor(uv); let f0 = fract(uv);
  let cmp = step(f0.y, f0.x);
  let o1 = vec2f(cmp, 1.0 - cmp);
  let i1 = i0 + o1; let i2 = i0 + 1.0;
  let v0 = vec2f(i0.x - i0.y * 0.5, i0.y);
  let v1 = vec2f(v0.x + o1.x - o1.y * 0.5, v0.y + o1.y);
  let v2 = vec2f(v0.x + 0.5, v0.y + 1.0);
  let x0 = x - v0; let x1 = x - v1; let x2 = x - v2;
  var iu: vec3f; var iv: vec3f; var xw: vec3f; var yw: vec3f;
  if (any(period > vec2f(0.0))) {
    xw = vec3f(v0.x, v1.x, v2.x);
    yw = vec3f(v0.y, v1.y, v2.y);
    if (period.x > 0.0) { xw = fsPsrdMod3(xw, period.x); }
    if (period.y > 0.0) { yw = fsPsrdMod3(yw, period.y); }
    iu = floor(xw + 0.5 * yw + 0.5);
    iv = floor(yw + 0.5);
  } else {
    iu = vec3f(i0.x, i1.x, i2.x);
    iv = vec3f(i0.y, i1.y, i2.y);
  }
  var hash: vec3f = fsPsrdMod3(iu, 289.0);
  hash = fsPsrdMod3((hash * 51.0 + 2.0) * hash + iv, 289.0);
  hash = fsPsrdMod3((hash * 34.0 + 10.0) * hash, 289.0);
  let psi = hash * 0.07482 + alpha;
  let gx = cos(psi); let gy = sin(psi);
  let g0 = vec2f(gx.x, gy.x); let g1 = vec2f(gx.y, gy.y); let g2 = vec2f(gx.z, gy.z);
  var w: vec3f = 0.8 - vec3f(dot(x0, x0), dot(x1, x1), dot(x2, x2));
  w = max(w, vec3f(0.0));
  let w2 = w * w; let w4 = w2 * w2;
  let gdotx = vec3f(dot(g0, x0), dot(g1, x1), dot(g2, x2));
  let n = dot(w4, gdotx);
  let w3 = w2 * w;
  let dw = -8.0 * w3 * gdotx;
  let dn0 = w4.x * g0 + dw.x * x0;
  let dn1 = w4.y * g1 + dw.y * x1;
  let dn2 = w4.z * g2 + dw.z * x2;
  return 10.9 * vec3f(n, dn0 + dn1 + dn2);
}

fn fsPsrdnoise3(x: vec3f, period: vec3f, alpha: f32) -> vec4f {
  const M = mat3x3f(
    0.0, 1.0, 1.0,
    1.0, 0.0, 1.0,
    1.0, 1.0, 0.0
  );
  const Mi = mat3x3f(
    -0.5, 0.5, 0.5,
    0.5, -0.5, 0.5,
    0.5, 0.5, -0.5
  );
  let uvw = M * x;
  var i0: vec3f = floor(uvw); let f0 = fract(uvw);
  let g_ = step(f0.xyx, f0.yzz); let l_ = 1.0 - g_;
  let g = vec3f(l_.z, g_.xy); let l = vec3f(l_.xy, g_.z);
  let o1 = min(g, l); let o2 = max(g, l);
  var i1: vec3f = i0 + o1; var i2: vec3f = i0 + o2; var i3: vec3f = i0 + vec3f(1.0);
  let v0 = Mi * i0; let v1 = Mi * i1; let v2 = Mi * i2; let v3 = Mi * i3;
  let x0 = x - v0; let x1 = x - v1; let x2 = x - v2; let x3 = x - v3;
  if (any(period > vec3f(0.0))) {
    var vx: vec4f = vec4f(v0.x, v1.x, v2.x, v3.x);
    var vy: vec4f = vec4f(v0.y, v1.y, v2.y, v3.y);
    var vz: vec4f = vec4f(v0.z, v1.z, v2.z, v3.z);
    if (period.x > 0.0) { vx = fsPsrdMod4(vx, period.x); }
    if (period.y > 0.0) { vy = fsPsrdMod4(vy, period.y); }
    if (period.z > 0.0) { vz = fsPsrdMod4(vz, period.z); }
    i0 = floor(M * vec3f(vx.x, vy.x, vz.x) + 0.5);
    i1 = floor(M * vec3f(vx.y, vy.y, vz.y) + 0.5);
    i2 = floor(M * vec3f(vx.z, vy.z, vz.z) + 0.5);
    i3 = floor(M * vec3f(vx.w, vy.w, vz.w) + 0.5);
  }
  let hash = fsPsrdPermute4(
    fsPsrdPermute4(
      fsPsrdPermute4(vec4f(i0.z, i1.z, i2.z, i3.z)) + vec4f(i0.y, i1.y, i2.y, i3.y)
    ) + vec4f(i0.x, i1.x, i2.x, i3.x)
  );
  let theta = hash * 3.883222077;
  let sz = hash * -0.006920415 + 0.996539792;
  let psi = hash * 0.108705628;
  let Ct = cos(theta); let St = sin(theta);
  let sz_prime = sqrt(max(1.0 - sz * sz, vec4f(0.0)));
  var gx: vec4f; var gy: vec4f; var gz: vec4f;
  if (alpha != 0.0) {
    let px = Ct * sz_prime; let py = St * sz_prime; let pz = sz;
    let Sp = sin(psi); let Cp = cos(psi); let Ctp = St * Sp - Ct * Cp;
    let qx = mix(Ctp * St, Sp, sz); let qy = mix(-Ctp * Ct, Cp, sz);
    let qz = -(py * Cp + px * Sp);
    let Sa = vec4f(sin(alpha)); let Ca = vec4f(cos(alpha));
    gx = Ca * px + Sa * qx;
    gy = Ca * py + Sa * qy;
    gz = Ca * pz + Sa * qz;
  } else {
    gx = Ct * sz_prime;
    gy = St * sz_prime;
    gz = sz;
  }
  let g0 = vec3f(gx.x, gy.x, gz.x); let g1 = vec3f(gx.y, gy.y, gz.y);
  let g2 = vec3f(gx.z, gy.z, gz.z); let g3 = vec3f(gx.w, gy.w, gz.w);
  var w: vec4f = 0.5 - vec4f(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3));
  w = max(w, vec4f(0.0));
  let w2 = w * w; let w3 = w2 * w;
  let gdotx = vec4f(dot(g0, x0), dot(g1, x1), dot(g2, x2), dot(g3, x3));
  let n = dot(w3, gdotx);
  let dw = -6.0 * w2 * gdotx;
  let dn0 = w3.x * g0 + dw.x * x0;
  let dn1 = w3.y * g1 + dw.y * x1;
  let dn2 = w3.z * g2 + dw.z * x2;
  let dn3 = w3.w * g3 + dw.w * x3;
  return 39.5 * vec4f(n, dn0 + dn1 + dn2 + dn3);
}
`,
);

export const periodicNoise = wgslLibrary(
  `
fn fsStGrad3(cell: vec3i, period: i32) -> vec3f {
  let p = max(period, 1);
  let wz = ((cell.z % p) + p) % p;
  let q = vec3u(u32(cell.x), u32(cell.y), u32(wz));
  let h = vec3f(fsPcg3d(q) >> vec3u(8u)) * (1.0 / 16777216.0);
  let g = h * 2.0 - 1.0;
  let len = length(g);
  return select(vec3f(0.0, 1.0, 0.0), g / len, len > 1e-5);
}

fn fsPeriodicNoise(p: vec3f, period: i32) -> f32 {
  let i = vec3i(floor(p));
  let f = fract(p);
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let n000 = dot(fsStGrad3(i + vec3i(0, 0, 0), period), f - vec3f(0.0, 0.0, 0.0));
  let n100 = dot(fsStGrad3(i + vec3i(1, 0, 0), period), f - vec3f(1.0, 0.0, 0.0));
  let n010 = dot(fsStGrad3(i + vec3i(0, 1, 0), period), f - vec3f(0.0, 1.0, 0.0));
  let n110 = dot(fsStGrad3(i + vec3i(1, 1, 0), period), f - vec3f(1.0, 1.0, 0.0));
  let n001 = dot(fsStGrad3(i + vec3i(0, 0, 1), period), f - vec3f(0.0, 0.0, 1.0));
  let n101 = dot(fsStGrad3(i + vec3i(1, 0, 1), period), f - vec3f(1.0, 0.0, 1.0));
  let n011 = dot(fsStGrad3(i + vec3i(0, 1, 1), period), f - vec3f(0.0, 1.0, 1.0));
  let n111 = dot(fsStGrad3(i + vec3i(1, 1, 1), period), f - vec3f(1.0, 1.0, 1.0));
  return mix(
    mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
    mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
    u.z
  );
}

fn fsPeriodicFbm(p: vec3f, period: i32, octaves: i32) -> f32 {
  var sum: f32 = 0.0; var amp: f32 = 0.5; var norm: f32 = 0.0;
  var curPeriod: i32 = max(period, 1);
  var curP: vec3f = p;
  for (var i: i32 = 0; i < 8; i++) {
    if (i >= octaves) { break; }
    sum += amp * fsPeriodicNoise(curP, curPeriod);
    norm += amp;
    curP *= 2.0;
    curPeriod *= 2;
    amp *= 0.5;
  }
  return sum / max(norm, 1e-6);
}
`,
  hash,
);

export const windNoise = wgslLibrary(
  `
fn fsWangHash(seedIn: u32) -> u32 {
  var seed = seedIn;
  seed = (seed ^ 61u) ^ (seed >> 16u);
  seed *= 9u;
  seed = seed ^ (seed >> 4u);
  seed *= 0x27d4eb2du;
  seed = seed ^ (seed >> 15u);
  return seed;
}

fn fsWangHashFloat(seed: u32) -> f32 {
  return f32(fsWangHash(seed) >> 8u) * (1.0 / 16777216.0);
}

fn fsWangHash3(c: vec3i) -> f32 {
  let h = fsWangHash(u32(c.x) ^ fsWangHash(u32(c.y) ^ fsWangHash(u32(c.z))));
  return f32(h >> 8u) * (1.0 / 16777216.0);
}

fn fsWangValueNoise3(p: vec3f) -> f32 {
  let i = vec3i(floor(p));
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(fsWangHash3(i + vec3i(0, 0, 0)), fsWangHash3(i + vec3i(1, 0, 0)), u.x),
      mix(fsWangHash3(i + vec3i(0, 1, 0)), fsWangHash3(i + vec3i(1, 1, 0)), u.x),
      u.y
    ),
    mix(
      mix(fsWangHash3(i + vec3i(0, 0, 1)), fsWangHash3(i + vec3i(1, 0, 1)), u.x),
      mix(fsWangHash3(i + vec3i(0, 1, 1)), fsWangHash3(i + vec3i(1, 1, 1)), u.x),
      u.y
    ),
    u.z
  );
}

fn fsWangWindTurbulence(worldPos: vec3f, time: f32, windDir: vec2f, gustScale: f32) -> vec3f {
  let dl = length(windDir);
  let dir = select(vec2f(1.0, 0.0), windDir / dl, dl > 1e-5);
  let perp = vec2f(-dir.y, dir.x);
  let advect = vec3f(dir.x, 0.15, dir.y) * time;
  let broad = fsWangValueNoise3(worldPos * gustScale - advect * 0.75) * 2.0 - 1.0;
  let eddy = fsWangValueNoise3(worldPos * (gustScale * 2.7) - advect * 1.9 + vec3f(13.7, -5.2, 9.1)) * 2.0 - 1.0;
  let flutter = fsWangValueNoise3(worldPos * (gustScale * 6.4) - advect * 4.2 + vec3f(-7.3, 11.4, -3.8)) * 2.0 - 1.0;
  let along = 0.55 * broad + 0.30 * eddy + 0.15 * flutter;
  let crossAmt = 0.35 * eddy + 0.25 * flutter;
  let lift = 0.20 * (broad * eddy) + 0.12 * flutter;
  let horiz = dir * along + perp * crossAmt;
  return vec3f(horiz.x, lift, horiz.y);
}
`,
);

export const bump = wgslLibrary(
  `
fn fsMikkelsenPerturbNormalGrad(surfPos: vec3f, surfNorm: vec3f, dHdxy: vec2f, faceDirection: f32) -> vec3f {
  let vSigmaX = dpdx(surfPos);
  let vSigmaY = -dpdy(surfPos);
  let vN = normalize(surfNorm);
  let r1 = cross(vSigmaY, vN);
  let r2 = cross(vN, vSigmaX);
  let fDet = dot(vSigmaX, r1) * faceDirection;
  let absDet = abs(fDet);
  if (absDet < 1e-7) { return vN; }
  var vGrad: vec3f = sign(fDet) * (dHdxy.x * r1 + dHdxy.y * r2);
  let maxGrad = absDet * 0.38;
  vGrad *= min(1.0, maxGrad / max(length(vGrad), 1e-20));
  return normalize(absDet * vN - vGrad);
}

fn fsMikkelsenPerturbNormal(surfPos: vec3f, surfNorm: vec3f, height: f32, bumpScale: f32, faceDirection: f32) -> vec3f {
  let dHdxy = vec2f(dpdx(height), -dpdy(height)) * bumpScale;
  return fsMikkelsenPerturbNormalGrad(surfPos, surfNorm, dHdxy, faceDirection);
}
`,
);

export const normalTransform = wgslLibrary(
  `
fn fsCofactorMat3(m: mat3x3f) -> mat3x3f {
  return mat3x3f(
    cross(m[1], m[2]),
    cross(m[2], m[0]),
    cross(m[0], m[1])
  );
}

fn fsAstraTransformNormal(m: mat3x3f, n: vec3f) -> vec3f {
  let transformed = fsCofactorMat3(m) * n;
  let len = length(transformed);
  if (len <= 1e-7) {
    let nLen = length(n);
    return select(vec3f(0.0, 1.0, 0.0), n / nLen, nLen > 1e-7);
  }
  let signDet = select(1.0, -1.0, determinant(m) < 0.0);
  return (transformed / len) * signDet;
}
`,
);
