import { makeAccumulator } from "../render/accum";

const W = 64,
  H = 4;
const picture = document.createElement("canvas");
picture.width = W;
picture.height = H;
const paint = picture.getContext("2d")!;
const film = document.createElement("canvas");
film.width = W;
film.height = H;
const gl = film.getContext("webgl2", { antialias: false })!;
const read = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
read.canvas.width = W;
read.canvas.height = H;
const accumulators = {
  own: makeAccumulator(W, H),
  shared: makeAccumulator(W, H, gl, () => {}),
};
const grey = (p: number | "ramp", x: number) => (p === "ramp" ? x * 4 : p);

const runAcc = (
  acc: ReturnType<typeof makeAccumulator>,
  pictures: (number | "ramp")[],
  mode: "own" | "shared",
) => {
  acc.reset();
  for (const p of pictures) {
    if (mode === "own") {
      for (let x = 0; x < W; x++) {
        paint.fillStyle = `rgb(${grey(p, x)},${grey(p, x)},${grey(p, x)})`;
        paint.fillRect(x, 0, 1, H);
      }
      acc.add(picture);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.enable(gl.SCISSOR_TEST);
      for (let x = 0; x < W; x++) {
        gl.scissor(x, 0, 1, H);
        gl.clearColor(grey(p, x) / 255, grey(p, x) / 255, grey(p, x) / 255, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }
      gl.disable(gl.SCISSOR_TEST);
      acc.add();
    }
  }
  read.drawImage(acc.resolve(), 0, 0);
  const px = read.getImageData(0, 0, W, H).data;
  return Array.from({ length: W }, (_, x) => px[(W + x) * 4]);
};

Object.assign(window, {
  average: (pictures: (number | "ramp")[], mode: "own" | "shared") =>
    runAcc(accumulators[mode], pictures, mode),
  accumInfo: (mode: "own" | "shared") => ({
    mode: accumulators[mode].mode,
    targetCount: accumulators[mode].targetCount,
    hasFloatBlend: Boolean(gl.getExtension("EXT_float_blend")),
  }),
  compareFloatBlendVsPingPong: (pictures: (number | "ramp")[]) => {
    const origGetExt = gl.getExtension.bind(gl);
    const blendAcc = makeAccumulator(W, H, gl, () => {});
    const blendOut = runAcc(blendAcc, pictures, "shared");
    const blendMeta = { mode: blendAcc.mode, targetCount: blendAcc.targetCount };
    blendAcc.dispose();

    (gl as { getExtension: typeof gl.getExtension }).getExtension = (name: string) =>
      name === "EXT_float_blend" ? null : origGetExt(name);
    let pingPongOut: number[];
    let pingPongMeta: { mode: string; targetCount: number };
    try {
      const ppAcc = makeAccumulator(W, H, gl, () => {});
      pingPongOut = runAcc(ppAcc, pictures, "shared");
      pingPongMeta = { mode: ppAcc.mode, targetCount: ppAcc.targetCount };
      ppAcc.dispose();
    } finally {
      (gl as { getExtension: typeof gl.getExtension }).getExtension = origGetExt;
    }
    return { blendOut, blendMeta, pingPongOut, pingPongMeta };
  },
});
