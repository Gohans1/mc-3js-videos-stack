import * as THREE from "three/webgpu";

import { type Grade, GradeStack, makeLayerAdjustments } from "../../src/grade";
import { LutEffect } from "../../src/lut";
import { createFilmRenderer } from "../../src/renderer";
import {
  EffectStep,
  OutputPass,
  runSteps,
  ScreenFrame,
  ScreenView,
  TargetPool,
} from "../../src/screen-effect";
import { makeCanvas, readRgb } from "./bed";

const W = 960,
  H = 540;
type Pixel = [number, number, number];
const square = (x: number, y: number, cx: number, cy: number, r: number) =>
  Math.abs(x - cx) <= r && Math.abs(y - cy) <= r;
const PICTURES: Record<string, (x: number, y: number) => Pixel> = {
  dark: () => [13, 13, 13],
  flat: () => [128, 128, 128],
  line: (x) => (Math.abs(x - 624) <= 1 ? [255, 255, 255] : [0, 0, 0]),
  dots: (x, y) =>
    square(x, y, 480, 270, 12) || square(x, y, 900, 40, 12) ? [255, 255, 255] : [0, 0, 0],
  glow: (x, y) => (square(x, y, 480, 270, 60) ? [220, 220, 220] : [13, 13, 13]),
  checker: (x, y) => ((Math.floor(x / 2) + Math.floor(y / 2)) % 2 ? [230, 230, 230] : [25, 25, 25]),
};

const FILM_DITHER = 50;
const ready = createFilmRenderer(makeCanvas(W, H), W, H, { pixelRatio: 1 });
const layers = ready.then((renderer) => makeLayerAdjustments(renderer));
const camera = new THREE.OrthographicCamera(-0.5, 0.5, 0.5, -0.5, 0, 1);
const material = new THREE.MeshBasicMaterial();
const scene = new THREE.Scene();
scene.add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material));

const view = new ScreenView();
const stack = new GradeStack(view);
const pool = new TargetPool();
const output = new OutputPass(view);

const ramp = () => {
  const data = new Float32Array(W * H * 4),
    c = new THREE.Color();
  for (let x = 0; x < W; x++) {
    const v = c
      .setRGB(1, 1, 1)
      .multiplyScalar((100 + (4 * x) / W) / 255)
      .convertSRGBToLinear().r;
    for (let y = 0; y < H; y++) data.set([v, v, v, 1], (y * W + x) * 4);
  }
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.FloatType);
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.needsUpdate = true;
  return t;
};

const texture = (name: string) => {
  if (name === "ramp") return ramp();
  const paint = PICTURES[name]!,
    data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = ((H - 1 - y) * W + x) * 4;
      data.set([...paint(x, y), 255], i);
    }
  const t = new THREE.DataTexture(data, W, H);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.needsUpdate = true;
  return t;
};

Object.assign(window, {
  async layerResizeTrial() {
    const renderer = await ready;
    const adjust = await layers;
    const frames = [];
    for (const ratio of [1, 0.5, 0.5, 1]) {
      renderer.setPixelRatio(ratio);
      renderer.beginFrame(0);
      const { picture } = renderer;
      picture.clear(0x925437);
      adjust([{ grade: { basic: { contrast: 25 } } }], 0);
      const bytes = await picture.read();
      const { width, height } = picture;
      const middle = ((height >> 1) * width + (width >> 1)) * 4;
      frames.push({ size: [width, height], pixel: [...bytes.subarray(middle, middle + 4)] });
    }
    await renderer.settled();
    return frames;
  },

  finishLutTrial(repeats = 2) {
    const adjust = (settings: Grade) => {
      stack.set(0, settings, 0);
      const effects = stack.steps.flatMap((step) => (step as EffectStep).effects);
      return effects.find((effect) => effect instanceof LutEffect)!.lut;
    };
    const basic = { contrast: 25 };
    const finishing = "sharpen clarity soften halation fringe fisheye vignette particles dither";
    const seen = new Set([adjust({ basic })]);
    for (const key of finishing.split(" "))
      for (let i = 0; i < repeats; i++) seen.add(adjust({ basic: { ...basic, [key]: 20 + i } }));
    const red: [number, number][] = [
      [0, 0],
      [0.5, 0.6],
      [1, 1],
    ];
    const edits: Grade[] = [
      { basic: { contrast: 26 } },
      { basic: { contrast: 25, fade: 20 } },
      { basic, hsl: { red: { saturation: 30 } } },
      { basic, curves: { red } },
      { basic, wheels: { offset: { rgb: [0.1, 0, 0] } } },
    ];
    const invalidates = edits.map((edit) => adjust({ basic }) !== adjust(edit));
    return { finishLuts: seen.size, invalidates };
  },

  async grade(
    picture: string,
    basic: Record<string, number>,
    film = false,
    opts: { t?: number; look?: string; layer?: boolean } = {},
  ) {
    const renderer = await ready;
    const { t = 0, look, layer } = opts;
    material.map?.dispose();
    material.map = texture(picture);
    material.needsUpdate = true;
    const settings = { ...(look ? { look } : {}), basic } as Grade;
    stack.set(0, layer ? {} : settings, t);

    renderer.beginFrame(t);
    const light = pool.take(W, H);
    renderer.setRenderTarget(light);
    renderer.render(scene, camera);
    const frame = new ScreenFrame(renderer, pool, view, scene, camera, W, H);
    const graded = runSteps(frame, stack.steps, light);
    renderer.setRenderTarget(null);
    output.draw(renderer.picture, graded.texture, stack.dither(film ? FILM_DITHER : 0));
    if (graded !== light) pool.give(graded);
    pool.give(light);
    pool.endFrame();
    if (layer) (await layers)([{ grade: settings }], t);
    return { w: W, h: H, rgb: await readRgb(renderer) };
  },
});
