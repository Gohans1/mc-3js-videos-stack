// Shared by every shader of the forest: camera, terrain, sky, wind, the octahedral atlas, shading and tone.
struct View {
    viewProj: mat4x4f,
    rays: mat3x3f, // (clip x, clip y, 1) to a direction in the world
    prevViewProj: mat4x4f,
    camPos: vec3f,
    windStrength: f32,
    prevCamPos: vec3f,
    windPhase: f32,
    treeCenter: vec3f,
    treeRadius: f32,
    boxMin: vec3f,
    prevWindPhase: f32,
    boxMax: vec3f,
    hasHistory: f32,
    debugMode: f32,
}
@group(0) @binding(0) var<uniform> view: View;

// What each surface leaves for the later passes.
struct Surface {
    @location(0) hdrTree: vec4f, // light; no tree 0, wood 1, needles 2
    @location(1) normalDepth: vec4f,
    @location(2) prevWorldRep: vec4f,
}

// Pictures of this library start with their bottom row, so clip space goes in upside down.
// Pipelines count front faces clockwise for the same reason.
fn raster(clip: vec4f) -> vec4f { return vec4f(clip.x, -clip.y, clip.zw); }

struct Fill { @builtin(position) position: vec4f, @location(0) uv: vec2f }

@vertex
fn fillVertex(@builtin(vertex_index) i: u32) -> Fill {
    let p = vec2f(f32(i & 1u), f32(i >> 1u)) * 2.0;
    return Fill(raster(vec4f(2.0 * p - 1.0, 0.0, 1.0)), p);
}

// One tree of the forest.
struct Instance {
    @location(4) place: vec4f, // base and scale
    @location(5) look: vec4f,  // yaw, seed, tint
}

const PI: f32 = 3.14159265358979;
const TAU: f32 = 6.28318530717959;

// Representation IDs stored in G-buffer and displayed in DEBUG_MODE 3
const REP_SKY: f32 = 0.0;
const REP_TERRAIN: f32 = 1.0;
const REP_MESH: f32 = 2.0;
const REP_IMPOSTOR: f32 = 3.0;
const REP_CARD: f32 = 4.0;

// Atlas parameters (`FOREST` in renderer.js repeats them)
const ATLAS_GRID: i32 = 8;
const ATLAS_TILE: i32 = 128;
const IMPOSTOR_SHELL: f32 = 0.15;

// Low golden afternoon sun shining obliquely across the ridge (back-side rim illumination)
fn forestSunDir() -> vec3f {
    return normalize(vec3f(-0.56, 0.23, 0.79));
}

fn terrainHeight(xz: vec2f) -> f32 {
    let slope = 0.115 * xz.y;
    let undul = 1.15 * sin(0.085 * xz.x + 0.035 * xz.y)
                + 0.65 * cos(0.145 * xz.y - 0.065 * xz.x)
                + 0.28 * sin(0.28 * xz.x + 0.21 * xz.y);
    return slope + undul;
}

fn terrainNormal(xz: vec2f) -> vec3f {
    let e = 0.25;
    let hL = terrainHeight(xz - vec2f(e, 0.0));
    let hR = terrainHeight(xz + vec2f(e, 0.0));
    let hD = terrainHeight(xz - vec2f(0.0, e));
    let hU = terrainHeight(xz + vec2f(0.0, e));
    return normalize(vec3f(hL - hR, 2.0 * e, hD - hU));
}

fn srgbToLinear(c_in: vec3f) -> vec3f {
    let c = max(c_in, vec3f(0.0));
    return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3f(2.4)), step(vec3f(0.04045), c));
}

fn linearToSrgb(c_in: vec3f) -> vec3f {
    let c = max(c_in, vec3f(0.0));
    return mix(c * 12.92, 1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, step(vec3f(0.0031308), c));
}

fn luminance(c: vec3f) -> f32 {
    return dot(c, vec3f(0.2126, 0.7152, 0.0722));
}

fn tonemapAgX(c_in: vec3f) -> vec3f {
    var c = c_in;
    const inset = mat3x3f(
        0.842479062253094, 0.0423282422610123, 0.0423756549057051,
        0.0784335999999992, 0.878468636469772, 0.0784336,
        0.0792237451477643, 0.0791661274605434, 0.879142973793104);
    const outset = mat3x3f(
        1.19687900512017, -0.0528968517574562, -0.0529716355144438,
        -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
        -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
    const minEv: f32 = -12.47393;
    const maxEv: f32 = 4.026069;
    c = inset * max(c, vec3f(0.0));
    c = saturate((log2(max(c, vec3f(1e-10))) - minEv) / (maxEv - minEv));
    let x2 = c * c;
    let x4 = x2 * x2;
    c = 15.5 * x4 * x2 - 40.14 * x4 * c + 31.96 * x4 - 6.868 * x2 * c + 0.4298 * x2 + 0.1191 * c - 0.00232;
    c = outset * c;
    return pow(max(c, vec3f(0.0)), vec3f(2.2));
}

fn forestSky(rd: vec3f, sunDir: vec3f, includeDisk: bool) -> vec3f {
    let y = clamp(rd.y, -0.25, 1.0);
    let zenith = vec3f(0.08, 0.21, 0.54);
    let midSky = vec3f(0.28, 0.46, 0.74);
    let horizon = vec3f(1.05, 0.68, 0.34);
    var col = mix(horizon, midSky, smoothstep(-0.02, 0.22, y));
    col = mix(col, zenith, smoothstep(0.16, 0.72, y));
    let mu = max(dot(rd, sunDir), 0.0);
    col += vec3f(1.30, 0.74, 0.28) * (0.34 * pow(mu, 4.0) + 1.15 * pow(mu, 28.0) + 3.2 * pow(mu, 200.0));
    if (includeDisk) {
        let ang = acos(clamp(dot(rd, sunDir), -1.0, 1.0));
        let disk = 1.0 - smoothstep(0.018, 0.026, ang);
        col += vec3f(15.0, 10.0, 4.8) * disk;
    }
    return col;
}

fn applyAerialFog(col: vec3f, rd: vec3f, dist: f32, sunDir: vec3f) -> vec3f {
    let fog = 1.0 - exp(-max(dist - 18.0, 0.0) * 0.0058);
    let fogCol = forestSky(normalize(vec3f(rd.x, max(rd.y, 0.02), rd.z)), sunDir, false);
    return mix(col, fogCol, clamp(fog, 0.0, 0.88));
}

// Root-anchored macro wind bend in canonical tree space (height y in [0, 1]).
// Shared identically by 3D mesh, upright cards, and parallax impostors.
fn treeMacroWindXZ(yNorm: f32, worldBase: vec3f, windStrength: f32, windPhase: f32, treeSeed: f32) -> vec2f {
    if (windStrength <= 0.0 || yNorm <= 0.0) { return vec2f(0.0); }
    let h = clamp(yNorm, 0.0, 1.25);
    let bendProfile = pow(h, 1.45);
    let gust = sin(windPhase * 0.92 + dot(worldBase.xz, vec2f(0.11, 0.07)));
    let sway = sin(windPhase * 1.45 + treeSeed * TAU);
    let crossSway = cos(windPhase * 1.08 + treeSeed * 4.71);
    let dir = vec2f(0.86, 0.51);
    let perp = vec2f(-dir.y, dir.x);
    let amp = windStrength * 0.082 * bendProfile;
    return dir * amp * (0.55 + 0.45 * gust + 0.28 * sway) + perp * amp * 0.24 * crossSway;
}

fn rotateYVec(v: vec3f, yaw: f32) -> vec3f {
    let c = cos(yaw);
    let s = sin(yaw);
    return vec3f(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}

// Full-sphere octahedral mapping (+Y at center (0.5, 0.5), horizon on |ex|+|ey|=1 diamond)
fn octEncode(n_in: vec3f) -> vec2f {
    var n = n_in;
    let l1 = abs(n.x) + abs(n.y) + abs(n.z);
    n /= max(l1, 1e-6);
    if (n.y < 0.0) {
        let signNotZero = vec2f(select(-1.0, 1.0, n.x >= 0.0), select(-1.0, 1.0, n.z >= 0.0));
        let lanes1 = (1.0 - abs(n.zx)) * signNotZero;
        n = vec3f(lanes1.x, n.y, lanes1.y);
    }
    return n.xz * 0.5 + 0.5;
}

fn octDecode(uv: vec2f) -> vec3f {
    let e = uv * 2.0 - 1.0;
    var n = vec3f(e.x, 1.0 - abs(e.x) - abs(e.y), e.y);
    if (n.y < 0.0) {
        let signNotZero = vec2f(select(-1.0, 1.0, n.x >= 0.0), select(-1.0, 1.0, n.z >= 0.0));
        let lanes1 = (1.0 - abs(n.zx)) * signNotZero;
        n = vec3f(lanes1.x, n.y, lanes1.y);
    }
    return normalize(n);
}

fn cellOrthoBasis(viewDir: vec3f, right: ptr<function, vec3f>, up: ptr<function, vec3f>) {
    let refUp = select(vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, -1.0), abs(viewDir.y) > 0.985);
    *right = normalize(cross(refUp, viewDir));
    *up = cross(viewDir, (*right));
}

// Unified surface shading for mesh trees, impostors, upright cards, and terrain
fn shadeForestSurface(worldPos: vec3f, n: vec3f, camPos: vec3f, albedo: vec3f, ao: f32, matId: f32, thickness: f32) -> vec3f {
    let sunDir = forestSunDir();
    let v = normalize(camPos - worldPos);
    let sunCol = vec3f(3.8, 2.35, 1.05);
    let skyFill = vec3f(0.20, 0.34, 0.58);
    let groundBounce = vec3f(0.06, 0.07, 0.04);

    let wrap = select(0.08, 0.30, matId > 0.5);
    let sunDiff = max((dot(n, sunDir) + wrap) / ((1.0 + wrap) * (1.0 + wrap)), 0.0);
    let shadowApprox = mix(0.14, 1.0, ao * ao);
    let direct = albedo * sunCol * sunDiff * shadowApprox;

    // Translucent golden backlit foliage glow strongest on thin outer shoots
    var trans = 0.0;
    if (matId > 0.5) {
        let h = normalize(sunDir + n * 0.32);
        trans = pow(saturate(dot(v, -h)), 2.4) * (1.0 - thickness) * (0.28 + 0.72 * ao);
    }
    let backGlow = albedo * vec3f(1.85, 1.32, 0.36) * sunCol * trans * 0.92;

    // Hemisphere ambient + crisp golden silhouette rim sheen
    let hemi = mix(groundBounce, skyFill, 0.5 + 0.5 * n.y);
    let ambient = albedo * hemi * (0.24 + 0.76 * ao);
    let rim = pow(saturate(1.0 - max(dot(n, v), 0.0)), 3.0);
    let backAlign = saturate(0.30 + 0.70 * dot(-v, sunDir));
    let sheen = vec3f(0.065) * sunCol * rim * backAlign * ao * select(0.22, 0.65, matId > 0.5);

    let lit = direct + backGlow + ambient + sheen;
    let dist = length(worldPos - camPos);
    let rd = (worldPos - camPos) / max(dist, 1e-5);
    return applyAerialFog(lit, rd, dist, sunDir);
}

fn debugHeat(t_in: f32) -> vec3f {
    let t = saturate(t_in);
    return saturate(vec3f(1.5 * t, 1.6 * t * t * t - 0.1, 0.9 * sin(PI * t) + 0.2 * t * t));
}

fn repColor(repId: f32) -> vec3f {
    if (repId < 0.5) { return vec3f(0.03, 0.04, 0.06); }          // Sky
    if (repId < 1.5) { return vec3f(0.14, 0.18, 0.15); }          // Terrain
    if (repId < 2.5) { return vec3f(0.10, 0.62, 0.88); }          // 3D Mesh (cyan-blue)
    if (repId < 3.5) { return vec3f(0.95, 0.48, 0.10); }          // Parallax Impostor (amber-orange)
    return vec3f(0.88, 0.18, 0.68);                           // Upright Card (magenta)
}
