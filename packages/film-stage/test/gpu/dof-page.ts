import * as THREE from "three/webgpu";

import { createPostPipeline } from "../../src/post";
import { createFilmRenderer } from "../../src/renderer";
import { makeCanvas, readRgb } from "./bed";

const W = 640;
const H = 360;

const checker = (cells: number) => {
  const data = new Uint8Array(cells * cells * 4);
  for (let y = 0; y < cells; y++)
    for (let x = 0; x < cells; x++) {
      const v = (x + y) % 2 ? 235 : 18;
      data.set([v, v, v, 255], (y * cells + x) * 4);
    }
  const made = new THREE.DataTexture(data, cells, cells);
  made.colorSpace = THREE.SRGBColorSpace;
  made.magFilter = made.minFilter = THREE.NearestFilter;
  made.needsUpdate = true;
  return made;
};

const camera = new THREE.PerspectiveCamera(45, W / H, 0.1, 100);
camera.position.set(0, 0, 10);
camera.updateMatrixWorld();

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x050505);
const map = checker(36);
const plane = (size: THREE.Vector2Tuple, at: THREE.Vector3Tuple, material: THREE.Material) => {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(...size), material);
  mesh.position.set(...at);
  scene.add(mesh);
};
plane([2.2, 2.6], [-1.4, 0, 6], new THREE.MeshBasicMaterial({ map }));
plane([6.6, 7.8], [4.2, 0, -2], new THREE.MeshBasicMaterial({ map }));
const hot = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 4, 4) });
plane([0.6, 0.6], [0, -1.1, 5], hot);

const black = new THREE.Scene();
black.add(
  new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.MeshBasicMaterial({ color: 0, transparent: true, depthTest: false }),
  ),
);
const front = new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1);

const ready = createFilmRenderer(makeCanvas(W, H), W, H, { pixelRatio: 1 }).then(
  async (renderer) => ({
    renderer,
    pipeline: await createPostPipeline(renderer, scene, camera, {
      profile: "cinematic",
      multisampling: 4,
      smaa: true,
      ao: false,
      dof: true,
      dither: 0,
      bloom: { intensity: 0.4, luminanceThreshold: 0.85, mipmapBlur: true },
      vignette: { offset: 0.3, darkness: 0.45 },
    }),
  }),
);

Object.assign(window, {
  async renderShot(opts: {
    fstop?: number;
    focusDistance?: number;
    mm?: number;
    covered?: boolean;
    particles?: number;
    t?: number;
    clip?: [number, number];
  }) {
    const { renderer, pipeline } = await ready;
    [camera.near, camera.far] = opts.clip ?? [0.1, 100];
    camera.updateProjectionMatrix();
    const enabled = pipeline.dof!.update({
      fstop: opts.fstop ?? 0,
      focusDistance: opts.focusDistance ?? 4,
      mm: opts.mm ?? 85,
      widthPx: W,
    });
    const { particles, t = 0 } = opts;
    pipeline.adjust(0, particles ? { basic: { particles } } : {}, t);
    renderer.beginFrame(t);
    pipeline.render(camera);
    if (opts.covered) renderer.picture.over(black, front);
    return { enabled, w: W, h: H, rgb: await readRgb(renderer) };
  },
});
