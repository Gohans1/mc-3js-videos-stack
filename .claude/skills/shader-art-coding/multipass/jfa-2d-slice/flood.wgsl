// 2D Jump Flooding Algorithm (JFA+1) solver on a 256 x 256 RGBA32F nearest-filtered ping-pong target.
// Frame 0 detects boundary seed pixels via 4-neighbor sign changes of the 2D slice SDF.
// Frames 1..8 flood with jump steps 128, 64, 32, 16, 8, 4, 2, 1; frame 9 performs the +1 refinement pass.

fn mainImage(fragCoord: vec2f) -> vec4f {
    let px = vec2i(fragCoord);
    let size = vec2i(frame.resolution);
    let fSize = vec2f(size);
    let center = vec2f(px) + 0.5;

    if (frame.index == 0) {
        let d0 = exactSlice2D(slicePixelToWorld(center, fSize), SLICE_Z);
        let s0 = select(1.0, -1.0, d0 < 0.0);
        let dl = exactSlice2D(slicePixelToWorld(center + vec2f(-1.0, 0.0), fSize), SLICE_Z);
        let dr = exactSlice2D(slicePixelToWorld(center + vec2f(1.0, 0.0), fSize), SLICE_Z);
        let db = exactSlice2D(slicePixelToWorld(center + vec2f(0.0, -1.0), fSize), SLICE_Z);
        let dt = exactSlice2D(slicePixelToWorld(center + vec2f(0.0, 1.0), fSize), SLICE_Z);
        let isSeed = ((dl < 0.0) != (d0 < 0.0))
                   || ((dr < 0.0) != (d0 < 0.0))
                   || ((db < 0.0) != (d0 < 0.0))
                   || ((dt < 0.0) != (d0 < 0.0));
        return select(vec4f(0.0, 0.0, 0.0, s0), vec4f(center, 1.0, s0), isSeed);
    }

    let passIdx = frame.index - 1;
    let jump = select(1, 128 >> u32(passIdx), passIdx < 8);
    if (frame.index > 9) {
        return textureLoad(iChannel0, px, 0);
    }
    return jfaStep2D(iChannel0, px, size, max(jump, 1));
}
