// Atlas layout for GPU-baked curled-leaf SH irradiance transfer in iChannel0:
//   Texture dimensions: (16 * 32) x (2 * 32) = 512 x 64 RGBA16F (linear filtering)
//   Horizontal tiles shIdx = 0..15: real SH basis L=0..2 (0..8) and L=3 (9..15)
//   Vertical tiles side = 0 (front/adaxial), side = 1 (back/abaxial)
//   Channels: .rgb = colored indirect crease-bounce irradiance, .a = scalar direct self-shadowed irradiance.

const LEAF_TILE: f32 = 32.0;
const LEAF_ATLAS_RES = vec2f(512.0, 64.0);

fn fetchLeafTile4(shIdx: i32, side: i32, u: f32, v: f32) -> vec4f {
    let vn = saturate(v * 0.5 + 0.5);
    let uc = saturate(u);
    let localPx = vec2f(mix(0.5, LEAF_TILE - 0.5, uc), mix(0.5, LEAF_TILE - 0.5, vn));
    let origin = vec2f(f32(shIdx) * LEAF_TILE, f32(side) * LEAF_TILE);
    return textureSampleLevel(iChannel0, iChannel0Sampler, (origin + localPx) / LEAF_ATLAS_RES, 0.0);
}

fn fetchLeafTileCoarse8(shIdx: i32, side: i32, u: f32, v: f32) -> vec4f {
    // Mr.doob-style coarse 8x8 patch interpolation evaluated over the baked atlas
    let vn = saturate(v * 0.5 + 0.5);
    let uc = saturate(u);
    let fu = clamp(uc * 8.0 - 0.5, 0.0, 7.0);
    let fv = clamp(vn * 8.0 - 0.5, 0.0, 7.0);
    let u0 = floor(fu);
    let v0 = floor(fv);
    let u1 = min(u0 + 1.0, 7.0);
    let v1 = min(v0 + 1.0, 7.0);
    let f = vec2f(fu - u0, fv - v0);
    let su0 = (u0 + 0.5) / 8.0;
    let su1 = (u1 + 0.5) / 8.0;
    let sv0 = (v0 + 0.5) / 8.0 * 2.0 - 1.0;
    let sv1 = (v1 + 0.5) / 8.0 * 2.0 - 1.0;
    let c00 = fetchLeafTile4(shIdx, side, su0, sv0);
    let c10 = fetchLeafTile4(shIdx, side, su1, sv0);
    let c01 = fetchLeafTile4(shIdx, side, su0, sv1);
    let c11 = fetchLeafTile4(shIdx, side, su1, sv1);
    return mix(mix(c00, c10, f.x), mix(c01, c11, f.x), f.y);
}

// Returns vec4f(bounceIrradRGB, directIrradScalar) evaluated at L=0..2 with optional Hanning windowing
fn evalLeafAtlasSplitSH2(u: f32, v: f32, side: i32, lDir: vec3f, shWindow: f32) -> vec4f {
    let c0 = fetchLeafTile4(0, side, u, v);
    let c1 = fetchLeafTile4(1, side, u, v);
    let c2 = fetchLeafTile4(2, side, u, v);
    let c3 = fetchLeafTile4(3, side, u, v);
    let c4 = fetchLeafTile4(4, side, u, v);
    let c5 = fetchLeafTile4(5, side, u, v);
    let c6 = fetchLeafTile4(6, side, u, v);
    let c7 = fetchLeafTile4(7, side, u, v);
    let c8 = fetchLeafTile4(8, side, u, v);
    return vec4f(
        shEvalL2Windowed(lDir, vec4f(c0.r, c1.r, c2.r, c3.r), vec4f(c4.r, c5.r, c6.r, c7.r), c8.r, shWindow),
        shEvalL2Windowed(lDir, vec4f(c0.g, c1.g, c2.g, c3.g), vec4f(c4.g, c5.g, c6.g, c7.g), c8.g, shWindow),
        shEvalL2Windowed(lDir, vec4f(c0.b, c1.b, c2.b, c3.b), vec4f(c4.b, c5.b, c6.b, c7.b), c8.b, shWindow),
        shEvalL2Windowed(lDir, vec4f(c0.a, c1.a, c2.a, c3.a), vec4f(c4.a, c5.a, c6.a, c7.a), c8.a, shWindow)
    );
}

fn evalLeafAtlasSplitCoarse(u: f32, v: f32, side: i32, lDir: vec3f, shWindow: f32) -> vec4f {
    let c0 = fetchLeafTileCoarse8(0, side, u, v);
    let c1 = fetchLeafTileCoarse8(1, side, u, v);
    let c2 = fetchLeafTileCoarse8(2, side, u, v);
    let c3 = fetchLeafTileCoarse8(3, side, u, v);
    let c4 = fetchLeafTileCoarse8(4, side, u, v);
    let c5 = fetchLeafTileCoarse8(5, side, u, v);
    let c6 = fetchLeafTileCoarse8(6, side, u, v);
    let c7 = fetchLeafTileCoarse8(7, side, u, v);
    let c8 = fetchLeafTileCoarse8(8, side, u, v);
    return vec4f(
        shEvalL2Windowed(lDir, vec4f(c0.r, c1.r, c2.r, c3.r), vec4f(c4.r, c5.r, c6.r, c7.r), c8.r, shWindow),
        shEvalL2Windowed(lDir, vec4f(c0.g, c1.g, c2.g, c3.g), vec4f(c4.g, c5.g, c6.g, c7.g), c8.g, shWindow),
        shEvalL2Windowed(lDir, vec4f(c0.b, c1.b, c2.b, c3.b), vec4f(c4.b, c5.b, c6.b, c7.b), c8.b, shWindow),
        shEvalL2Windowed(lDir, vec4f(c0.a, c1.a, c2.a, c3.a), vec4f(c4.a, c5.a, c6.a, c7.a), c8.a, shWindow)
    );
}

fn evalLeafAtlasSplitSH3(u: f32, v: f32, side: i32, lDir: vec3f) -> vec4f {
    var c: array<vec4f, 16>;
    for (var k = 0; k < 16; k++) {
        c[k] = fetchLeafTile4(k, side, u, v);
    }
    return vec4f(
        shEvalL3(lDir, vec4f(c[0].r, c[1].r, c[2].r, c[3].r), vec4f(c[4].r, c[5].r, c[6].r, c[7].r), c[8].r,
                 vec4f(c[9].r, c[10].r, c[11].r, c[12].r), vec3f(c[13].r, c[14].r, c[15].r)),
        shEvalL3(lDir, vec4f(c[0].g, c[1].g, c[2].g, c[3].g), vec4f(c[4].g, c[5].g, c[6].g, c[7].g), c[8].g,
                 vec4f(c[9].g, c[10].g, c[11].g, c[12].g), vec3f(c[13].g, c[14].g, c[15].g)),
        shEvalL3(lDir, vec4f(c[0].b, c[1].b, c[2].b, c[3].b), vec4f(c[4].b, c[5].b, c[6].b, c[7].b), c[8].b,
                 vec4f(c[9].b, c[10].b, c[11].b, c[12].b), vec3f(c[13].b, c[14].b, c[15].b)),
        shEvalL3(lDir, vec4f(c[0].a, c[1].a, c[2].a, c[3].a), vec4f(c[4].a, c[5].a, c[6].a, c[7].a), c[8].a,
                 vec4f(c[9].a, c[10].a, c[11].a, c[12].a), vec3f(c[13].a, c[14].a, c[15].a))
    );
}
