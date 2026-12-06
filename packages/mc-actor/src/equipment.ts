import {
  ArchiveAssetSource,
  type ArmorSet,
  AssetLoader,
  Caching,
  isEntityObject,
  SkinObject,
  SkinPart,
} from "minerender";
import * as THREE from "three";

import { type makePlayer, PX } from "./player";

export function registerArmorArchive(archive: Blob) {
  AssetLoader.addSource("film-equipment", ArchiveAssetSource.blob(archive));
  Caching.clear();
}

const armorBones = {
  [SkinPart.HEAD]: "head",
  [SkinPart.BODY]: "chest",
  [SkinPart.LEFT_ARM]: "uaL",
  [SkinPart.RIGHT_ARM]: "uaR",
  [SkinPart.LEFT_LEG]: "ulL",
  [SkinPart.RIGHT_LEG]: "ulR",
};

export async function loadWornArmor(
  player: Pick<Awaited<ReturnType<typeof makePlayer>>, "bindAccessory">,
  armor: ArmorSet,
  { root = `${location.origin}/mcasset/1.21.11` } = {},
) {
  AssetLoader.ROOT = root;
  const equipment = new SkinObject();
  const mounts = new Map<string, THREE.Group>();
  const glints = new Map<THREE.ShaderMaterial, THREE.ShaderMaterial>();
  const dispose = () => {
    equipment.dispose();
    for (const glint of glints.values()) glint.dispose();
    glints.clear();
    for (const mount of mounts.values()) mount.removeFromParent();
    mounts.clear();
  };
  try {
    await equipment.init();
    await equipment.setArmor(armor);
    equipment.scale.setScalar(PX);
    equipment.updateMatrixWorld(true);
    for (const [part, bone] of Object.entries(armorBones)) {
      const pieces = equipment.getGroupByName(part)?.children.filter(isEntityObject) ?? [];
      if (!pieces.length) continue;
      const mount = new THREE.Group();
      mount.name = `armor:${part}`;
      mounts.set(part, mount);
      for (const piece of pieces) {
        piece.traverse((node) => {
          if (!node.userData.minerenderItemGlint || !(node instanceof THREE.Mesh)) return;
          const source = node.material;
          if (!(source instanceof THREE.ShaderMaterial) || !source.uniforms.glintOffset) return;
          let glint = glints.get(source);
          if (!glint) {
            glint = source.clone();
            glint.uniforms = { ...source.uniforms, glintOffset: { value: new THREE.Vector2() } };
            glints.set(source, glint);
          }
          node.material = glint;
        });
        mount.attach(piece);
      }
      player.bindAccessory(bone, mount);
    }
    return {
      mounts,
      draw(t: number) {
        const ms = Math.trunc(t * 4000);
        for (const glint of glints.values())
          glint.uniforms.glintOffset!.value.set(-(ms % 110000) / 110000, (ms % 30000) / 30000);
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

export async function loadViewArms(skin: string, opts: { slim?: boolean } = {}) {
  const player = new SkinObject(opts);
  try {
    await player.init();
    await player.setSkinTexture(skin);
    const place = (part: SkinPart) => {
      const arm = player.getGroupByName(part);
      if (!arm) throw new Error(`loadViewArms(): skin has no ${part}`);
      const model = new THREE.Group();
      model.position.y = 24 / 16;
      model.rotation.x = Math.PI;
      model.scale.setScalar(1 / 16);
      model.add(arm.clone());
      return model;
    };
    const right = place(SkinPart.RIGHT_ARM);
    const left = place(SkinPart.LEFT_ARM);
    return {
      right,
      left,
      dispose() {
        right.removeFromParent();
        left.removeFromParent();
        player.dispose();
      },
    };
  } catch (error) {
    player.dispose();
    throw error;
  }
}
