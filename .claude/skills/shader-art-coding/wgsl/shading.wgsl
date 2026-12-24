//! shading: BRDF terms and practical lighting models. Vectors are unit length: n = normal, v = toward the viewer
//! (-rd), l = toward the light. Units are "artist units" with pi folded in: a light of color C lights a white
//! Lambert surface facing it to C. Every function here returns radiance per unit light color, already including NoL.
//! Physically based terms follow Filament (https://google.github.io/filament/Filament.md.html).

/// Schlick Fresnel. u is VoH for lights and NoV for environment reflections and rims.
/// f0 = 0.04 for dielectrics (plastic, skin, stone, water ~0.02); for metals f0 = base color.
/// @use reflections that strengthen at grazing angles, rim brightening, water and glass
fn fresnelSchlick(u: f32, f0: vec3f) -> vec3f {
    let m = saturate(1.0 - u);
    let m2 = m * m;
    return f0 + (1.0 - f0) * (m2 * m2 * m);
}

/// GGX / Trowbridge-Reitz normal distribution. alpha = roughness^2.
/// @use specular highlight shape (inside specularGGX)
fn distributionGGX(NoH: f32, alpha: f32) -> f32 {
    let a2 = alpha * alpha;
    let d = NoH * NoH * (a2 - 1.0) + 1.0;
    return a2 / (PI * d * d);
}

/// Height-correlated Smith visibility. Already contains the 1 / (4 NoL NoV) term.
/// @use specular shadowing-masking (inside specularGGX)
fn visibilitySmithGGX(NoV: f32, NoL: f32, alpha: f32) -> f32 {
    let a2 = alpha * alpha;
    let gv = NoL * sqrt(NoV * NoV * (1.0 - a2) + a2);
    let gl = NoV * sqrt(NoL * NoL * (1.0 - a2) + a2);
    return 0.5 / max(gv + gl, 1e-6);
}

/// Microfacet specular for one light: pi * D * V * F * NoL (artist units). roughness is perceptual, in [0,1].
/// @use glossy plastic, metal, wet surfaces, car paint, ceramics
fn specularGGX(n: vec3f, v: vec3f, l: vec3f, roughness: f32, f0: vec3f) -> vec3f {
    let h = normalize(v + l);
    let NoL = saturate(dot(n, l));
    let NoV = max(dot(n, v), 1e-4);
    let NoH = saturate(dot(n, h));
    let VoH = saturate(dot(v, h));
    var alpha = max(roughness, 0.045);
    alpha *= alpha;
    return PI * distributionGGX(NoH, alpha) * visibilitySmithGGX(NoV, NoL, alpha) * fresnelSchlick(VoH, f0) * NoL;
}

/// Complete metallic-roughness shading for one light (diffuse + specular, NoL included, artist units).
/// Multiply by light color and shadow. Keep albedo around 0.05-0.7 (linear); brighten lights, not albedo.
/// @use hero objects, product renders, anything that needs believable materials
fn shadePBR(n: vec3f, v: vec3f, l: vec3f, albedo: vec3f, roughness: f32, metallic: f32) -> vec3f {
    let f0 = mix(vec3f(0.04), albedo, metallic);
    let NoL = saturate(dot(n, l));
    let F = fresnelSchlick(max(dot(n, v), 0.0), f0);
    let diffuse = albedo * (1.0 - metallic) * (1.0 - F) * NoL;
    return diffuse + specularGGX(n, v, l, roughness, f0);
}

/// Split-sum environment specular without a lookup texture (Karis 2014, after Lazarov).
/// Multiply by the sky or environment color in the reflection direction.
/// @use sky reflections on glossy surfaces, ambient specular
fn envBRDFApprox(f0: vec3f, NoV: f32, roughness: f32) -> vec3f {
    let r = roughness * vec4f(-1.0, -0.0275, -0.572, 0.022) + vec4f(1.0, 0.0425, 1.04, -0.04);
    let a = min(r.x * r.x, exp2(-9.28 * NoV)) * r.x + r.y;
    let ab = vec2f(-1.04, 1.04) * a + r.zw;
    return f0 * ab.x + ab.y;
}

/// Energy-conserving wrap diffuse: light wraps past the terminator by w (0 = Lambert, 0.5 = soft).
/// @use skin, foliage, cloth, soft stylized shading, fur
/// @see https://blog.selfshadow.com/2011/12/31/righting-wrap-part-1/
fn wrapDiffuse(n: vec3f, l: vec3f, w: f32) -> f32 {
    return max((dot(n, l) + w) / ((1.0 + w) * (1.0 + w)), 0.0);
}

/// Hemisphere light: sky color from above blended to ground color from below.
/// @use ambient fill, outdoor sky light, studio fill
fn hemisphereLight(n: vec3f, skyColor: vec3f, groundColor: vec3f) -> vec3f {
    return mix(groundColor, skyColor, 0.5 + 0.5 * n.y);
}

/// Fast translucency (Barre-Brisebois and Bouchard 2011): light passing through thin parts, seen from the back.
/// distortion bends the light along the normal (0.2-0.5). thickness is 0 (thin) .. 1 (thick); see sdfThickness.
/// @use leaves, ears, wax, jade, marble, backlit petals, jellyfish
fn translucency(n: vec3f, v: vec3f, l: vec3f, distortion: f32, power: f32, thickness: f32) -> f32 {
    let h = normalize(l + n * distortion);
    return pow(saturate(dot(v, -h)), power) * (1.0 - thickness);
}

/// Rim light from the viewing angle: strongest at silhouettes.
/// @use character separation from background, fresnel-like glow, stylized outlines
fn rimLight(n: vec3f, v: vec3f, power: f32) -> f32 {
    return pow(saturate(1.0 - dot(n, v)), power);
}

/// Approximate diffuse form factor from a small, oriented patch to a surface point.
/// Both normals point out of their surfaces. Area is in squared world units. The finite area softens near-field error.
/// @use room color bleeding, emissive wall tiles, diffuse bounce from a coarse surface cache
/// @see Classical diffuse radiosity, cosine form factor with an area-regularized denominator.
fn diffusePatchWeight(point: vec3f, normal: vec3f, center: vec3f, patchNormal: vec3f, area: f32) -> f32 {
    let delta = center - point;
    let distance2 = dot(delta, delta);
    let direction = delta * inverseSqrt(max(distance2, 1e-10));
    let coupling = max(dot(normal, direction), 0.0) * max(dot(patchNormal, -direction), 0.0);
    return coupling * max(area, 0.0) / max(PI * distance2 + max(area, 0.0), 1e-10);
}
