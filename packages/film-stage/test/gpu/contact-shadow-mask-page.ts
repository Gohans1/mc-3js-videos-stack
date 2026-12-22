import * as THREE from "three";

import { createFilmRenderer, createPostPipeline } from "../../src/post";

const W = 320;
const H = 180;
const canvas = document.body.appendChild(document.createElement("canvas"));
const renderer = createFilmRenderer(canvas, W, H, { pixelRatio: 1 });
const gl = renderer.getContext();

function luma(passes: boolean, smoke: boolean): number[] {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x8899aa);
  const grey = new THREE.MeshStandardMaterial({ color: 0xbbbbbb, roughness: 0.9 });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), grey);
  floor.rotation.x = -Math.PI / 2;
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.9, 0.8), grey);
  box.position.y = 0.45;
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.position.set(3, 4, -1);
  scene.add(floor, box, sun, new THREE.HemisphereLight(0xffffff, 0x444444, 1));
  if (smoke) {
    const card = new THREE.Mesh(
      new THREE.PlaneGeometry(3, 1.8),
      new THREE.MeshBasicMaterial({ color: 0xd0d0d0, transparent: true, opacity: 0.9, depthWrite: false }),
    );
    card.position.set(0, 0.8, 0.9);
    scene.add(card);
  }
  const cam = new THREE.PerspectiveCamera(40, W / H, 0.1, 50);
  cam.position.set(0.8, 1.7, 3.4);
  cam.lookAt(0, 0.35, 0);
  cam.updateMatrixWorld();
  const pipe = createPostPipeline(renderer, scene, cam, {
    profile: "photoreal",
    ao: { transparencyAware: true },
  });
  pipe.setContactShadowSun(sun);
  if (!passes) {
    pipe.ao!.enabled = false;
    pipe.contactShadow!.intensity = 0;
  }
  pipe.render(cam);
  const rgba = new Uint8Array(W * H * 4);
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
  pipe.dispose();
  return Array.from({ length: W * H }, (_, i) => (rgba[i * 4]! + rgba[i * 4 + 1]! + rgba[i * 4 + 2]!) / 3);
}

Object.assign(window, {
  darkened(smoke: boolean): number {
    const clean = luma(false, smoke);
    return luma(true, smoke).filter((v, i) => clean[i]! - v > 8).length;
  },
});
