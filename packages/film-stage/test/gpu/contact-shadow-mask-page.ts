import * as THREE from "three";

import { createFlipbook } from "../../src/flipbook";
import { createFilmRenderer, createPostPipeline } from "../../src/post";

const W = 320;
const H = 180;
const canvas = document.body.appendChild(document.createElement("canvas"));
const renderer = createFilmRenderer(canvas, W, H, { pixelRatio: 1 });
const gl = renderer.getContext();

interface Stage {
  ao?: { transparencyAware: boolean };
  smoke?: "across" | "left";
  decal?: boolean;
  fx?: "shown" | "hidden";
}

const clear = (color: number, opacity: number) =>
  new THREE.MeshBasicMaterial({ color, opacity, transparent: true, depthWrite: false });

function luma(passes: boolean, stage: Stage): number[] {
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
  if (stage.smoke) {
    const card = new THREE.Mesh(new THREE.PlaneGeometry(3, 1.8), clear(0xd0d0d0, 0.9));
    card.position.set(stage.smoke === "left" ? -1.6 : 0, 0.8, 0.9);
    card.userData.cannotReceiveAO = true;
    scene.add(card);
  }
  if (stage.decal) {
    const decal = new THREE.Mesh(new THREE.PlaneGeometry(5, 5), clear(0xbbbbbb, 1));
    decal.rotation.x = -Math.PI / 2;
    decal.position.y = 0.02;
    const label = new THREE.Mesh(new THREE.BoxGeometry(0.806, 0.906, 0.806), decal.material);
    label.position.copy(box.position);
    scene.add(decal, label);
  }
  if (stage.fx) {
    const texture = new THREE.DataTexture(new Uint8Array(16).fill(255), 2, 2);
    texture.needsUpdate = true;
    const fx = createFlipbook({ texture, cols: 1, rows: 1 });
    fx.sprite.position.set(-1.4, 1.4, 0);
    fx.sprite.scale.setScalar(0.3);
    fx.seek(stage.fx === "shown" ? 0.5 : 2);
    scene.add(fx.sprite);
  }
  const cam = new THREE.PerspectiveCamera(40, W / H, 0.1, 50);
  cam.position.set(0.8, 1.7, 3.4);
  cam.lookAt(0, 0.35, 0);
  cam.updateMatrixWorld();
  const pipe = createPostPipeline(renderer, scene, cam, {
    profile: "photoreal",
    ao: { ...stage.ao },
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
  darkened(stage: Stage, fromColumn = 0): number {
    const clean = luma(false, stage);
    return luma(true, stage).filter((v, i) => i % W >= fromColumn && clean[i]! - v > 8).length;
  },
});
