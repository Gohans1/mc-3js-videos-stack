import * as THREE from "three";

import { loadSky } from "../../src/assets";

const SIZE = 64;
const renderer = new THREE.WebGLRenderer({ preserveDrawingBuffer: true, antialias: false });
renderer.setPixelRatio(1);
renderer.setSize(SIZE, SIZE, false);
const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 10);
camera.position.set(0, 0, 3.5);
const ball = new THREE.Mesh(
  new THREE.SphereGeometry(1, 64, 32),
  new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 }),
);

const pixelAt = (pixels: Uint8Array, x: number, yFromTop: number) => {
  const i = ((SIZE - 1 - yFromTop) * SIZE + x) * 4;
  return [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!];
};

Object.assign(window, {
  skySun: async (url: string) => {
    const sky = await loadSky(renderer, url, { backdrop: "none", sun: "key" });
    sky.dispose();
    return sky.sun;
  },
  litBall: async (sun: "sky" | "key") => {
    const scene = new THREE.Scene().add(ball);
    const sky = await loadSky(renderer, "/sky.hdr", { backdrop: "none", sun });
    sky.apply(scene);
    renderer.render(scene, camera);
    const gl = renderer.getContext();
    const pixels = new Uint8Array(SIZE * SIZE * 4);
    gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    sky.dispose();
    return { top: pixelAt(pixels, SIZE / 2, 16), bottom: pixelAt(pixels, SIZE / 2, SIZE - 17) };
  },
});
