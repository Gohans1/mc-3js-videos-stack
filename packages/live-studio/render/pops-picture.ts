// @ts-nocheck
import { sizeOf } from "../src/frame";
import { idPass, isUsableRenderer, TARGET, WIDE } from "./id-pass";
import { inside } from "./target";

const LONG_SIDE = 1920;

const notAnOccluder = (material, id) =>
  id !== TARGET &&
  (material.transparent ||
    material.transmission > 0 ||
    material.depthWrite === false ||
    material.colorWrite === false);

const canProveAbsent = (objects) => {
  let meshes = false;
  let other = false;
  for (const object of objects)
    object.traverse((o) => {
      meshes ||= Boolean(o.isMesh);
      other ||= Boolean(o.isSprite || o.isPoints || o.isLine);
    });
  return meshes && !other;
};

export const pictureTest = (tools, ratio) => {
  if (!isUsableRenderer(tools.renderer)) return null;
  const [width, height] = sizeOf(ratio, LONG_SIDE);
  const ids = idPass(width, height, notAnOccluder);
  const inPicture = (objects) => {
    const { camera } = tools;
    if (!camera.isPerspectiveCamera || camera.view?.enabled || !canProveAbsent(objects)) return true;
    const isTarget = (o) => objects.some((object) => inside(object, o));
    const culled = [];
    for (const object of objects)
      object.traverse((o) => {
        if (o.isMesh && o.frustumCulled) culled.push(o);
      });
    for (const mesh of culled) mesh.frustumCulled = false;
    let buffer;
    try {
      buffer = ids.passes(tools, isTarget, false).all;
    } finally {
      for (const mesh of culled) mesh.frustumCulled = true;
    }
    for (let y = (height - height / WIDE) / 2; y < (height + height / WIDE) / 2; y++)
      for (let x = (width - width / WIDE) / 2; x < (width + width / WIDE) / 2; x++) {
        const i = (y * width + x) * 4;
        if (buffer[i] === TARGET && buffer[i + 1] === 0) return true;
      }
    return false;
  };
  return Object.assign(inPicture, { dispose: ids.dispose });
};
