// Camera and clock from the preview's path, in place of the built-in strafe.
fn getTemporalCam() -> TemporalCam {
    return TemporalCam(rig.ro, rig.mat, rig.focal, rig.prevRo, rig.prevMat, rig.prevFocal,
                       rig.cut, rig.animTime, rig.prevAnimTime, rig.frameSeed);
}
