import * as THREE from "three";

import { loadMob } from "../../../../mc-actor/src/mob";
import { angleDirection, Stage } from "../../../viewer/src/stage";
import { settled } from "./settle";

let stage: Stage | null = null;

export async function drawMob(host: HTMLElement, name: string): Promise<string> {
  if (!stage) {
    const layer = document.createElement("div");
    layer.style.cssText = "position:absolute;inset:0";
    host.append(layer);
    stage = new Stage(layer, { lost: () => {}, restored: () => {} });
  }
  stage.reset();
  const mob = await loadMob(name, { root: new URL("mcasset/1.21.11", location.href).href });
  const root = mob.g as THREE.Object3D;
  const turned = new THREE.Group().add(root);
  turned.rotation.y = Math.PI;
  stage.content.add(turned);
  await settled();
  turned.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(turned, true);
  if (box.isEmpty()) throw new Error(`the mob ${name} has nothing to draw`);
  stage.frameBox(box, angleDirection("three-quarter"));
  const { dataUrl } = stage.capture();
  stage.content.clear();
  mob.dispose?.();
  return dataUrl;
}
