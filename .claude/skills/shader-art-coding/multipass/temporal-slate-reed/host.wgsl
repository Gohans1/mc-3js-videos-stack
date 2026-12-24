// Camera and clock from the preview's path, in place of the built-in strafe.
struct Rig {
    mat: mat3x3f,
    prevMat: mat3x3f,
    ro: vec3f,
    focal: f32,
    prevRo: vec3f,
    prevFocal: f32,
    cut: f32,
    animTime: f32,
    prevAnimTime: f32,
    frameSeed: i32,
}
@group(0) @binding(10) var<uniform> rig: Rig;

fn getTemporalCam() -> TemporalCam {
    return TemporalCam(rig.ro, rig.mat, rig.focal, rig.prevRo, rig.prevMat, rig.prevFocal,
                       rig.cut, rig.animTime, rig.prevAnimTime, rig.frameSeed);
}
