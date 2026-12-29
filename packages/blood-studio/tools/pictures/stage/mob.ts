import * as THREE from "three";

import { loadMob } from "../../../../mc-actor/src/mob";
import { angleDirection, Stage } from "../../../viewer/src/stage";
import { settled } from "./settle";

const GAME_SKINS: Readonly<Record<string, string>> = {
  copper_golem_running: "copper_golem/copper_golem",
  copper_golem_sitting: "copper_golem/copper_golem",
  copper_golem_star: "copper_golem/copper_golem",
  happy_ghast_harness: "equipment/happy_ghast_body/white_harness",
  happy_ghast_baby_harness: "equipment/happy_ghast_body/white_harness",
  horse_armor: "equipment/horse_body/iron",
  horse_armor_baby: "equipment/horse_body/iron",
  undead_horse_armor: "equipment/horse_body/iron",
  undead_horse_baby_armor: "equipment/horse_body/iron",
  nautilus_armor: "equipment/nautilus_body/iron",
  zombie_nautilus_coral: "nautilus/zombie_nautilus_coral",
  player: "player/wide/steve",
  player_slim: "player/slim/alex",
  shield: "shield_base_nopattern",
  wolf_armor: "equipment/wolf_body/armadillo_scute",
  wolf_baby_armor: "equipment/wolf_body/armadillo_scute",
};

let stage: Stage | null = null;

export async function drawMob(host: HTMLElement, name: string): Promise<string> {
  if (!stage) {
    const layer = document.createElement("div");
    layer.style.cssText = "position:absolute;inset:0";
    host.append(layer);
    stage = new Stage(layer, { lost: () => {}, restored: () => {} });
  }
  stage.reset();
  const mob = await loadMob(name, {
    root: new URL("mcasset/1.21.11", location.href).href,
    texture: GAME_SKINS[name] && `minecraft:${GAME_SKINS[name]}`,
  });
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
