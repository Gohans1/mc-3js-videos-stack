// Image: the leaf lit from the baked atlas.
// @knob SH_WINDOW 0.5 1 0.02 SH window
fn leafShade(h: LeafHit) -> vec3f {
    var directRefl = vec3f(0.0);
    var indirectAndTrans = vec3f(0.0);
    var leafCol = vec3f(0.0);
    // Split direct-shadow (.a) and colored indirect bounce (.rgb) SH reconstruction:
    // Clamping direct-shadow ringing separately prevents negative direct lobes from erasing
    // chlorophyll-green indirect bounce deep inside the shadowed fold under bright grazing light.
    let spF2 = evalLeafAtlasSplitSH2(h.u, h.v, 0, h.lDir, SH_WINDOW);
    let spB2 = evalLeafAtlasSplitSH2(h.u, h.v, 1, h.lDir, SH_WINDOW);
    let iFront2 = vec3f(max(spF2.a, 0.0)) + max(spF2.rgb, vec3f(0.0));
    let iBack2 = vec3f(max(spB2.a, 0.0)) + max(spB2.rgb, vec3f(0.0));
    let sh2Transfer = shThinLeafTransfer(
        h.rhoFront * iFront2 + h.tau * iBack2,
        h.rhoBack * iBack2 + h.tau * iFront2,
        h.isFront, 0.0
    );
    // Track raw direct+bounce before clamping for Mode 6 negative-lobe ringing inspection
    let sh2RawFront = h.rhoFront * (vec3f(spF2.a) + spF2.rgb) + h.tau * (vec3f(spB2.a) + spB2.rgb);
    let sh2RawBack = h.rhoBack * (vec3f(spB2.a) + spB2.rgb) + h.tau * (vec3f(spF2.a) + spF2.rgb);
    let sh2Raw = select(sh2RawBack, sh2RawFront, h.isFront);
    if (DEBUG_MODE == 0) {
        leafCol = sh2Transfer * h.lampCol + select(h.rhoBack, h.rhoFront, h.isFront) * h.skyFill + h.gloss;
    } else if (DEBUG_MODE == 1) {
        leafReferenceTransport(h.p, h.nFront, h.rhoFront, h.rhoBack, h.tau, h.isFront, h.lDir, h.seed, &directRefl, &indirectAndTrans);
        leafCol = directRefl * h.lampCol + h.gloss;
    } else if (DEBUG_MODE == 2) {
        leafReferenceTransport(h.p, h.nFront, h.rhoFront, h.rhoBack, h.tau, h.isFront, h.lDir, h.seed, &directRefl, &indirectAndTrans);
        leafCol = indirectAndTrans * h.lampCol;
    } else if (DEBUG_MODE == 3) {
        leafReferenceTransport(h.p, h.nFront, h.rhoFront, h.rhoBack, h.tau, h.isFront, h.lDir, h.seed, &directRefl, &indirectAndTrans);
        leafCol = (directRefl + indirectAndTrans) * h.lampCol + select(h.rhoBack, h.rhoFront, h.isFront) * h.skyFill + h.gloss;
    } else if (DEBUG_MODE == 4) {
        let spFC = evalLeafAtlasSplitCoarse(h.u, h.v, 0, h.lDir, SH_WINDOW);
        let spBC = evalLeafAtlasSplitCoarse(h.u, h.v, 1, h.lDir, SH_WINDOW);
        let iFrontC = vec3f(max(spFC.a, 0.0)) + max(spFC.rgb, vec3f(0.0));
        let iBackC = vec3f(max(spBC.a, 0.0)) + max(spBC.rgb, vec3f(0.0));
        let coarseTransfer = shThinLeafTransfer(h.rhoFront * iFrontC + h.tau * iBackC, h.rhoBack * iBackC + h.tau * iFrontC, h.isFront, 0.0);
        leafCol = coarseTransfer * h.lampCol + select(h.rhoBack, h.rhoFront, h.isFront) * h.skyFill + h.gloss;
    } else if (DEBUG_MODE == 5) {
        let spF3 = evalLeafAtlasSplitSH3(h.u, h.v, 0, h.lDir);
        let spB3 = evalLeafAtlasSplitSH3(h.u, h.v, 1, h.lDir);
        let iFront3 = vec3f(max(spF3.a, 0.0)) + max(spF3.rgb, vec3f(0.0));
        let iBack3 = vec3f(max(spB3.a, 0.0)) + max(spB3.rgb, vec3f(0.0));
        let sh3Transfer = shThinLeafTransfer(h.rhoFront * iFront3 + h.tau * iBack3, h.rhoBack * iBack3 + h.tau * iFront3, h.isFront, 0.0);
        leafCol = sh3Transfer * h.lampCol + select(h.rhoBack, h.rhoFront, h.isFront) * h.skyFill + h.gloss;
    } else if (DEBUG_MODE == 6) {
        leafReferenceTransport(h.p, h.nFront, h.rhoFront, h.rhoBack, h.tau, h.isFront, h.lDir, h.seed, &directRefl, &indirectAndTrans);
        let refTotal = directRefl + indirectAndTrans;
        let diff = abs(sh2Transfer - refTotal) * LAMP_POWER;
        let errMag = length(diff) * 4.5;
        let negLobe = max(-min(min(sh2Raw.r, sh2Raw.g), sh2Raw.b), 0.0) * LAMP_POWER * 12.0;
        leafCol = mix(vec3f(0.02, 0.08, 0.16), vec3f(1.0, 0.72, 0.12), saturate(errMag));
        leafCol = mix(leafCol, vec3f(1.0, 0.12, 0.65), saturate(negLobe));
    }
    return leafCol;
}
