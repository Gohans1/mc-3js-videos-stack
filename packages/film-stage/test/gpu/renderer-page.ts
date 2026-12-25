import {
  float,
  Fn,
  instancedArray,
  instanceIndex,
  sRGBTransferOETF,
  texture as sampleOf,
  uniform,
  vec3,
  vec4,
  wgslFn,
} from "three/tsl";
import * as THREE from "three/webgpu";

import { Picture } from "../../src/picture.ts";
import { createFilmRenderer, type FilmRenderer } from "../../src/renderer.ts";

const W = 320;
const H = 180;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x203040);
const camera = new THREE.PerspectiveCamera(40, W / H, 0.1, 50);
camera.position.set(0, 1.5, 6);
camera.lookAt(0, 0.5, 0);
const sun = new THREE.DirectionalLight(0xffffff, 3);
sun.position.set(3, 5, 4);
sun.castShadow = true;
scene.add(sun, new THREE.HemisphereLight(0xffffff, 0x332211, 0.8));
const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(12, 12).rotateX(-Math.PI / 2),
  new THREE.MeshStandardMaterial({ color: 0x888888, roughness: 0.8 }),
);
floor.receiveShadow = true;
const ball = new THREE.Mesh(
  new THREE.SphereGeometry(0.7, 48, 32),
  new THREE.MeshPhysicalMaterial({ color: 0xc04020, roughness: 0.3, clearcoat: 1 }),
);
ball.castShadow = true;
scene.add(floor, ball);

const linear = new THREE.RenderTarget(W, H, { type: THREE.HalfFloatType, samples: 4 });
const exposure = uniform(1);
const develop = new THREE.NodeMaterial();
develop.fragmentNode = vec4(
  sRGBTransferOETF(sampleOf(linear.texture).rgb.mul(exposure).clamp(0, 1)),
  1,
);
const developQuad = new THREE.QuadMesh(develop);

const overlay = new THREE.Scene();
const overlayCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const veil = new THREE.Mesh(
  new THREE.PlaneGeometry(1, 2).translate(-0.5, 0, 0),
  new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.5 }),
);
veil.visible = false;
overlay.add(veil);

function draw(renderer: FilmRenderer, t: number) {
  renderer.beginFrame(t);
  ball.position.set(Math.sin(t * 2), 0.7 + Math.abs(Math.sin(t * 3)), Math.cos(t));
  renderer.setRenderTarget(linear);
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  renderer.picture.pass(developQuad);
  renderer.picture.over(overlay, overlayCamera);
  renderer.picture.present();
}

const said = (work: Promise<unknown>) =>
  work.then(
    () => "no error",
    (e: Error) => `${e.name}: ${e.message}`,
  );
const small = () => createFilmRenderer(document.createElement("canvas"), 8, 8);

function quadOf(code: string) {
  const material = new THREE.NodeMaterial();
  material.name = "glass of milk";
  material.fragmentNode = wgslFn(`fn paint() -> vec4f { return ${code}; }`)() as THREE.Node;
  return new THREE.QuadMesh(material);
}

const canvas = document.createElement("canvas");
document.body.append(canvas);
const ready = createFilmRenderer(canvas, W, H);

const hash = async (bytes: Uint8Array) =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource)).slice(0, 8),
  )
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

const canvasBytes = () => {
  const copy = new OffscreenCanvas(W, H);
  const ink = copy.getContext("2d")!;
  ink.drawImage(canvas, 0, 0);
  return new Uint8Array(ink.getImageData(0, 0, W, H).data.buffer);
};

const tests = {
  async describe() {
    const renderer = await ready;
    return {
      webgpu: (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend,
      shadow: renderer.shadowMap.enabled && renderer.shadowMap.type === THREE.PCFShadowMap,
      toneMapping: renderer.toneMapping === THREE.NoToneMapping,
      size: [canvas.width, canvas.height],
      picture: [renderer.picture.width, renderer.picture.height],
    };
  },
  async jump() {
    const renderer = await ready;
    const at: Record<string, string[]> = {};
    for (const t of [1, 7.25, 1, 0, 7.25, 1]) {
      draw(renderer, t);
      const shown = canvasBytes();
      const read = await renderer.picture.read();
      await renderer.settled();
      const differ = shown.reduce((n, v, i) => n + Number(v !== read[i]), 0);
      (at[t] ??= []).push(`${await hash(read)} canvas differs by ${differ}`);
    }
    return at;
  },
  async veil() {
    const renderer = await ready;
    const middle = async () => {
      draw(renderer, 1);
      const px = await renderer.picture.read();
      const at = (x: number, y: number) => [...px.subarray((y * W + x) * 4, (y * W + x) * 4 + 3)];
      return { left: at(20, 20), right: at(300, 20), leftFloor: at(20, 170) };
    };
    veil.visible = false;
    const before = await middle();
    veil.visible = true;
    const after = await middle();
    veil.visible = false;
    await renderer.settled();
    return { before, after };
  },
  async drawInto() {
    const renderer = await ready;
    const other = new Picture(renderer, W, H);
    draw(renderer, 1);
    const main = await hash(await renderer.picture.read());
    renderer.drawInto(other, () => draw(renderer, 7.25));
    const result = {
      kept: main === (await hash(await renderer.picture.read())),
      differs: main !== (await hash(await other.read())),
    };
    other.dispose();
    return result;
  },
  async compute() {
    const renderer = await ready;
    const count = 6;
    const seconds = uniform(0);
    const spots = instancedArray(count, "vec3");
    const place = Fn(() => {
      const row = float(instanceIndex);
      spots.element(instanceIndex).assign(vec3(row.sub(2.5), seconds.mul(row), 0));
    })().compute(count);
    const read = async (t: number) => {
      seconds.value = t;
      renderer.beginFrame(t);
      renderer.compute(place);
      const bytes = await renderer.getArrayBufferAsync(spots.value as never);
      return [...new Float32Array(bytes)];
    };
    const at = [await read(0.5), await read(2), await read(0.5)];
    await renderer.settled();
    return at;
  },
  async badShader() {
    const renderer = await ready;
    renderer.device.createShaderModule({ code: "not wgsl" });
    return said(renderer.settled());
  },
  async brokenMaterial() {
    const [first, second, healthy] = [await small(), await small(), await small()];
    for (const renderer of [first, second]) {
      renderer.beginFrame(0);
      renderer.picture.pass(quadOf("notThere"));
    }
    healthy.beginFrame(0);
    healthy.picture.pass(quadOf("vec4f(1.0)"));
    const read = await said(first.picture.read());
    await second.device.queue.onSubmittedWorkDone();
    const nextFrame = await said((async () => second.beginFrame(1))());
    const other = await said(healthy.picture.read());
    const white = [...(await healthy.picture.read())].every((v) => v === 255);
    for (const renderer of [first, second, healthy]) await renderer.dispose();
    return { read, nextFrame, other, white };
  },
  async lost() {
    const renderer = await small();
    draw(renderer, 0);
    await renderer.settled();
    renderer.device.destroy();
    await renderer.device.lost;
    return {
      draw: await said((async () => draw(renderer, 0))()),
      read: await said(renderer.settled()),
    };
  },
  async outOfMemory() {
    const renderer = await small();
    draw(renderer, 0);
    renderer.device.dispatchEvent(
      new GPUUncapturedErrorEvent("uncapturederror", {
        error: new GPUOutOfMemoryError("no room for the picture"),
      }),
    );
    const read = await said(renderer.picture.read());
    await renderer.dispose();
    return read;
  },
  async readsInFlight() {
    const renderer = await ready;
    const { device, picture } = renderer;
    const seconds = [1, 7.25, 0];
    const alone: string[] = [];
    for (const t of seconds) {
      draw(renderer, t);
      alone.push(await hash(await picture.read()));
    }
    const create = device.createBuffer.bind(device);
    let made = 0;
    device.createBuffer = (descriptor) => {
      made += Number(descriptor.label === "picture read-back");
      return create(descriptor);
    };
    const round = async () => {
      const reads = seconds.map((t) => {
        draw(renderer, t);
        return picture.read();
      });
      return Promise.all((await Promise.all(reads)).map(hash));
    };
    const together = await round();
    const first = made;
    const again = await round();
    device.createBuffer = create;
    await renderer.settled();
    return { alone, together, again, first, later: made - first };
  },
  async nothingDrawn() {
    const renderer = await ready;
    const blank = new Picture(renderer, 8, 8);
    const read = await said(blank.read());
    blank.dispose();
    return read;
  },
  async noGpu() {
    const real = navigator.gpu;
    const results: string[] = [];
    for (const gpu of [undefined, { requestAdapter: async () => null }]) {
      Object.defineProperty(navigator, "gpu", { value: gpu, configurable: true });
      results.push(await said(small()));
    }
    Object.defineProperty(navigator, "gpu", { value: real, configurable: true });
    return results;
  },
  async png() {
    const renderer = await ready;
    draw(renderer, 1);
    return canvas.toDataURL("image/png");
  },
};
Object.assign(globalThis, tests);
