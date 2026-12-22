import * as THREE from "three";

import { makeTransitions } from "../../src/transitions";

const renderer = new THREE.WebGLRenderer({ preserveDrawingBuffer: true, antialias: false });
renderer.setPixelRatio(1);
renderer.setSize(160, 90, false);
const SHOT_COLOURS = [0xd02020, 0x2040d0];
let fx = "dissolve";
let edgeBand = false;
const draw = makeTransitions(
  renderer,
  (_t, shot = 1) => {
    renderer.setRenderTarget(null);
    renderer.setClearColor(SHOT_COLOURS[shot]!);
    renderer.clear();
    if (edgeBand && shot === 1) {
      renderer.setScissor(0, 0, 5, 90);
      renderer.setScissorTest(true);
      renderer.setClearColor(0x00ff00);
      renderer.clear();
      renderer.setScissorTest(false);
    }
  },
  () => [{ t: 0 }, { t: 1, transition: { fx, len: 0.5, ease: "linear" } }],
  () => 2,
  { on: false },
);

Object.assign(window, {
  greenAtLeftEdge(id: string, t: number) {
    fx = id;
    edgeBand = true;
    draw(t);
    edgeBand = false;
    const gl = renderer.getContext(),
      px = new Uint8Array(4);
    gl.readPixels(0, 45, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return px[1]!;
  },
  frameAt(id: string, t: number) {
    fx = id;
    draw(t);
    const gl = renderer.getContext(),
      px = new Uint8Array(160 * 90 * 4);
    gl.readPixels(0, 0, 160, 90, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const broken = renderer.info.programs?.some((p) => p.diagnostics && !p.diagnostics.runnable);
    let r = 0,
      b = 0;
    for (let i = 0; i < px.length; i += 4) {
      r += px[i]!;
      b += px[i + 2]!;
    }
    return {
      compiled: !broken && gl.getError() === gl.NO_ERROR,
      r: r / (px.length / 4),
      b: b / (px.length / 4),
    };
  },
});
