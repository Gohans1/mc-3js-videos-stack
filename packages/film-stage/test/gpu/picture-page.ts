import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import * as THREE from "three/webgpu";

import type { CameraOptics } from "../../src/animate-meta";
import { getModelTextureLoader, loadModel } from "../../src/assets";
import { createPhotoSnapshot, createSoftSnapshot } from "../../src/canvas";
import { renderCheckViews } from "../../src/check-page";
import { bakeContactShade, createSoftSpots } from "../../src/contact";
import { makeVelocity, VELOCITY_EFFECTS, type VelocityFrame } from "../../src/velocity";
import { bed, empty, orthographic, readRgb } from "./bed";

const STILL: CameraOptics = {
  blur: 0,
  exposure: 0,
  fringe: 0,
  bulge: 0,
  sweep: 0,
  sweepPos: 0.5,
  smearX: 0,
  smearY: 0,
};
const card = (size: THREE.Vector2Tuple, color: THREE.ColorRepresentation, at: THREE.Vector3Tuple) => {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(...size),
    new THREE.MeshBasicMaterial({ color }),
  );
  mesh.position.set(...at);
  return mesh;
};
const front = orthographic(1, [0, 0, 5], [0, 0, 0], 0.1, 10);

const striped = new THREE.Scene();
striped.add(
  card([0.4, 1.2], 0xffffff, [0, 0, 0]),
  card([0.3, 0.3], 0xff4020, [-1, 0.5, 0]),
  card([0.3, 0.3], 0x2060ff, [1, -0.5, 0]),
);

async function onBed(paint: (scene: THREE.Scene) => void, camera: THREE.Camera = front) {
  const renderer = await bed;
  const scene = new THREE.Scene();
  paint(scene);
  renderer.beginFrame(0);
  renderer.picture.clear(0x000000);
  renderer.picture.over(scene, camera);
  return readRgb(renderer);
}

const orientation = (from: THREE.Texture, size: THREE.Vector2Tuple) =>
  onBed((scene) => {
    const print = card(size, 0xffffff, [0, 0, 0]);
    print.material.map = from;
    scene.add(print);
  });

const twoTone = (scene: THREE.Scene) => {
  scene.background = new THREE.Color(0x000000);
  scene.add(
    card([1.2, 0.5], 0xff0000, [0, 0.35, 0]),
    card([1.2, 0.5], 0x0000ff, [0, -0.35, 0]),
    card([0.3, 1.2], 0x00ff00, [0.75, 0, 0]),
  );
  const camera = new THREE.PerspectiveCamera(40, 1.5, 0.1, 20);
  camera.position.z = 2;
  return camera;
};

Object.assign(window, {
  async velocity() {
    const renderer = await bed;
    const { picture } = renderer;
    const draw = async (run: () => void) => {
      renderer.beginFrame(0);
      picture.clear(0x101418);
      picture.over(striped, front);
      const shown = picture.texture;
      run();
      return { passed: picture.texture !== shown, rgb: await readRgb(renderer) };
    };
    const velocity = makeVelocity(renderer);
    const beat = (effect: string, over: Partial<VelocityFrame> = {}) =>
      ({ effect, amount: 0.7, phase: 0.25, ...over }) as VelocityFrame;
    const plain = await draw(() => {});
    const { memory } = renderer.info;
    const held = [memory.textures];
    const idle = await draw(() => velocity(null, STILL));
    held.push(memory.textures);
    const smear = await draw(() => velocity(null, { ...STILL, smearX: 0.75, smearY: -0.25 }));
    await draw(() => velocity(beat("blurShake"), null));
    const working = memory.textures;
    const beats: Record<string, { rgb: string; again: string }> = {};
    for (const effect of VELOCITY_EFFECTS) {
      const { rgb } = await draw(() => velocity(beat(effect), null));
      beats[effect] = { rgb, again: (await draw(() => velocity(beat(effect), null))).rgb };
    }
    const unknown = await draw(() => velocity(beat("customStrobe"), null));
    velocity.release();
    held.push(memory.textures);
    const afterRelease = await draw(() => velocity(beat(VELOCITY_EFFECTS[0]!), null));
    const wanted = await draw(() => velocity(null, { ...STILL, exposure: 0.4, fringe: 0.2 }));
    velocity.disposeVelocity();
    const custom = makeVelocity(renderer, {
      customStrobe: ({ amount, phase }) => ({
        exposure: amount * (1 - phase),
        fringe: 0.4 * amount,
      }),
    });
    const strobe = beat("customStrobe", { amount: 0.5, phase: 0.2, beatIndex: 2 });
    const patched = await draw(() => custom(strobe, null));
    custom.disposeVelocity();
    return { held, working, plain, idle, smear, beats, unknown, afterRelease, wanted, patched };
  },

  async contactShade() {
    const renderer = await bed;
    const above = new THREE.OrthographicCamera(-1.6, 1.6, 0.9, -0.9, 0.1, 20);
    above.position.set(0, 5, 0);
    above.lookAt(0, 0, 0);
    above.rotation.z = 0;
    above.updateMatrixWorld();
    const scene = new THREE.Scene();
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(4, 4).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
    );
    const block = (x: number, z: number, name = "Oak") => {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.4, 0.4, 0.4),
        new THREE.MeshBasicMaterial({ color: 0xffffff, name }),
      );
      mesh.position.set(x, 0.25, z);
      return mesh;
    };
    const boxes = [block(-0.9, -0.45), block(0.9, 0.45, "Window glass")];
    scene.add(floor, ...boxes);
    const target = renderer.getRenderTarget();
    const shade = bakeContactShade(renderer, scene, [
      { name: "floor", parent: scene, at: [0, 0, 0], w: 3.2, d: 1.8, reach: 0.6, px: 256 },
    ]);
    const kept = {
      target: renderer.getRenderTarget() === target,
      override: scene.overrideMaterial === null,
      visible: boxes.every((box) => box.visible),
      films: shade.films.length,
    };
    const shoot = async () => {
      for (const box of boxes) box.visible = false;
      renderer.beginFrame(0);
      renderer.picture.clear(0);
      renderer.picture.over(scene, above);
      return readRgb(renderer);
    };
    const shaded = await shoot();
    shade.dispose();
    const clean = await shoot();
    const spots = createSoftSpots(2);
    spots.set(0, [0.9, 0.01, -0.45], 0.8, 0.8, 0, 0.8);
    scene.add(spots.mesh);
    const spotted = await shoot();
    spots.dispose();
    empty(scene);
    return { shaded, clean, spotted, kept };
  },

  async snapshots() {
    const renderer = await bed;
    const target = new THREE.RenderTarget(16, 16);
    renderer.setRenderTarget(target);
    let seen = true;
    const build = (scene: THREE.Scene) => {
      seen &&= renderer.getRenderTarget() === target;
      return twoTone(scene);
    };
    const photo = await createPhotoSnapshot(renderer, 120, 80, build);
    const soft = await createSoftSnapshot(renderer, 120, 80, 4, build);
    const { memory } = renderer.info;
    const before = memory.textures;
    const again = await createPhotoSnapshot(renderer, 120, 80, build);
    const held = [memory.textures - before];
    again.dispose();
    held.push(memory.textures - before);
    const kept = {
      seen,
      held,
      target: renderer.getRenderTarget() === target,
      shadows: renderer.shadowMap.enabled,
      srgb: photo.texture.colorSpace === THREE.SRGBColorSpace,
      size: [photo.texture, soft.texture].map(({ image }) => {
        const { width, height } = image as { width: number; height: number };
        return [width, height];
      }),
    };
    renderer.setRenderTarget(null);
    const shots = {
      photo: await orientation(photo.texture, [2.4, 1.6]),
      soft: await orientation(soft.texture, [2.4, 1.6]),
    };
    photo.dispose();
    photo.dispose();
    soft.dispose();
    target.dispose();
    return { ...shots, kept };
  },

  async checkViews() {
    const model = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(1, 2, 0.5),
      new THREE.MeshStandardMaterial({ color: 0xc02010, roughness: 0.5, name: "Body" }),
    );
    body.position.y = 1;
    model.add(body);
    const glb = (await new GLTFExporter().parseAsync(model, { binary: true })) as ArrayBuffer;
    const url = URL.createObjectURL(new Blob([glb], { type: "model/gltf-binary" }));

    const devices: GPUDevice[] = [];
    const { requestDevice } = GPUAdapter.prototype;
    GPUAdapter.prototype.requestDevice = async function (...args) {
      const device = await requestDevice.apply(this, args);
      devices.push(device);
      return device;
    };
    let loadersFreed = 0;
    const { dispose } = KTX2Loader.prototype;
    KTX2Loader.prototype.dispose = function () {
      loadersFreed++;
      return dispose.call(this);
    };
    const { error } = console;
    try {
      const shared = await loadModel(url);
      let sharedFreed = 0;
      shared.traverse((object) => {
        const { geometry } = object as THREE.Mesh;
        geometry?.addEventListener("dispose", () => sharedFreed++);
      });
      const good = await renderCheckViews(url);
      const bad = await renderCheckViews("/nowhere/missing.fbx");
      const lost = await Promise.all(devices.map(async (device) => (await device.lost).reason));
      return {
        good,
        bad,
        lost,
        loadersFreed,
        sharedFreed,
        consoleKept: console.error === error,
        loaderCleared: getModelTextureLoader() === null,
      };
    } finally {
      GPUAdapter.prototype.requestDevice = requestDevice;
      KTX2Loader.prototype.dispose = dispose;
      URL.revokeObjectURL(url);
    }
  },
});
