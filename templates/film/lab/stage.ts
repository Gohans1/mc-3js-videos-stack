import { configure, prepareAssets } from "block-model-renderer";
import { canvas, still } from "live-studio/lab";
import { props } from "mc-assets/pack";
import { readMinecraftArchives } from "mc-assets/scene-assets";
import * as THREE from "three";

import { setupLookdev } from "../src/lookdev";
import { disposeSceneResources } from "./dispose";

export { disposeSceneResources };

export type LabSize = { W: number; H: number };

export function makeStage({ W, H }: LabSize, background = "#243849") {
  const element = canvas();
  if (!(element instanceof HTMLCanvasElement)) throw new Error("The lab has no render canvas");
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(background);
  const camera = new THREE.PerspectiveCamera(42, W / H, 0.05, 300);
  camera.position.set(1.35, 2.2, 6.7);
  camera.lookAt(0, 0.65, 0);
  scene.add(camera);
  const lookdev = setupLookdev({
    canvas: element,
    width: W,
    height: H,
    scene,
    camera,
    draft: true,
    profile: "explainer-clean",
    environment: { preset: "studio" },
  });
  const fill = new THREE.HemisphereLight(0xe4f4ff, 0x9e8274, 1.7);
  scene.add(fill);
  const key = new THREE.DirectionalLight(0xffe8d1, 2.6);
  key.position.set(-3, 5, 4);
  scene.add(key);
  return {
    scene,
    camera,
    key,
    fill,
    ...lookdev,
    dispose: () => {
      disposeSceneResources(scene);
      lookdev.dispose();
    },
    picture: () => lookdev.post.render(camera),
    still: (file: string) => still(file, element),
  };
}

export async function loadMinecraft() {
  configure({ THREE, assetsUrl: "vendor/bmr_assets.zip" });
  const { jar, picked } = await readMinecraftArchives();
  return { jar, sources: await prepareAssets([props, picked, jar], { cache: true }) };
}

export function floor(scene: THREE.Scene, color = "#5b737f") {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(24, 24),
    new THREE.MeshStandardMaterial({ color, roughness: 0.82 }),
  );
  mesh.rotation.x = -Math.PI / 2;
  scene.add(mesh);
  return mesh;
}
