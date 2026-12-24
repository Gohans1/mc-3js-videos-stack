import * as THREE from "three/webgpu";

import { createFlipbook } from "../../src/flipbook";
import { createPostPipeline } from "../../src/post";
import { bed, empty, perspective, W } from "./bed";

interface Stage {
  ao?: { transparencyAware: boolean };
  smoke?: "across" | "left";
  decal?: boolean;
  fx?: "shown" | "hidden";
}

const clear = (color: number, opacity: number) =>
  new THREE.MeshBasicMaterial({ color, opacity, transparent: true, depthWrite: false });

async function luma(passes: boolean, stage: Stage): Promise<number[]> {
  const renderer = await bed;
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
  const camera = perspective(40, [0.8, 1.7, 3.4], [0, 0.35, 0]);
  const pipeline = await createPostPipeline(renderer, scene, camera, {
    profile: "photoreal",
    ao: { ...stage.ao },
  });
  pipeline.setContactShadowSun(sun);
  if (!passes) {
    pipeline.ao!.enabled = false;
    pipeline.contactShadow!.intensity = 0;
  }
  renderer.beginFrame(0);
  pipeline.render(camera);
  const rgba = await renderer.picture.read();
  await renderer.settled();
  pipeline.dispose();
  empty(scene);
  return Array.from(
    { length: rgba.length / 4 },
    (_, i) => (rgba[i * 4]! + rgba[i * 4 + 1]! + rgba[i * 4 + 2]!) / 3,
  );
}

Object.assign(window, {
  async darkened(stage: Stage, fromColumn = 0): Promise<number> {
    const clean = await luma(false, stage);
    const shaded = await luma(true, stage);
    return shaded.filter((v, i) => i % W >= fromColumn && clean[i]! - v > 8).length;
  },
});
