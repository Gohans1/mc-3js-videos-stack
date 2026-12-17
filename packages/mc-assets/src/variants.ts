// @ts-nocheck
import * as THREE from "three";

import { disposeModelGroup } from "./model";

export async function buildVariants(list, sources, place, rangesOf, renderer) {
  const { createScene, loadModel, parseBlockstate, prepareAssets, resolveModelData } =
    renderer ?? (await import("block-model-renderer"));
  const assets = await prepareAssets(sources);
  const variantResults = await Promise.allSettled(
    list.map(async (v) => {
      const pivot = v.loose ? new THREE.Group() : null;
      if (pivot) pivot.position.set(...v.loose.pivot);
      const handles = [];
      const parts = [];
      const cleanup = () => {
        for (const s of handles) {
          s.dispose?.();
          s.group?.removeFromParent?.();
        }
        for (const part of parts) disposeModelGroup(part);
        pivot?.removeFromParent();
      };
      const one = async (id) => {
        const s = await createScene(
          assets,
          [{ id: `${v.ns ?? "gohans"}:${id}`, pos: v.pos, properties: v.properties }],
          { lighting: "scene", animate: false },
        );
        handles.push(s);
        place(s.group);
        return s;
      };
      const cubes = async (id) => {
        const block = new THREE.Group();
        const g = new THREE.Group();
        g.add(block);
        parts.push(g);
        for (const m of await parseBlockstate(assets, `${v.ns ?? "gohans"}:${id}`, {
          data: v.properties ?? {},
          pos: v.pos,
        }))
          await loadModel(block, assets, await resolveModelData(assets, m), {
            display: {},
            animate: false,
            lighting: "scene",
            mergeElements: false,
          });
        block.position.set(v.pos[0] * 16, v.pos[1] * 16, v.pos[2] * 16);
        place(g);
        g.traverse((o) => {
          if (o.isMesh) o.castShadow = o.receiveShadow = true;
        });
        return g;
      };
      const optionResults = await Promise.allSettled(
        v.options.map(async (o) => {
          const s = await one(o.id);
          const g = s.group;
          if (!pivot) return g;
          const part = await cubes(o.id + v.loose.suffix);
          if (!pivot.parent) {
            part.parent.add(pivot);
            pivot.updateMatrixWorld();
          }
          pivot.attach(part);
          return {
            set visible(b) {
              g.visible = part.visible = b;
            },
          };
        }),
      );
      const failedOption = optionResults.find((r) => r.status === "rejected");
      if (failedOption) {
        cleanup();
        throw failedOption.reason;
      }
      const looks = optionResults.map((r) => r.value);
      const box = new THREE.Box3(
        new THREE.Vector3(...v.pos),
        new THREE.Vector3(v.pos[0] + 1, v.pos[1] + 1, v.pos[2] + 1),
      );
      return Object.assign(asVariant({ off: true, ...v }, looks, box, rangesOf(box), cleanup), {
        loose: pivot,
      }); // assign, not spread: keeps the getters live
    }),
  );
  const failedVariant = variantResults.find((r) => r.status === "rejected");
  if (failedVariant) {
    for (const r of variantResults) {
      if (r.status === "fulfilled") r.value.dispose();
    }
    throw failedVariant.reason;
  }
  return variantResults.map((r) => r.value);
}

export function asVariant(v, looks, box, ranges, onDispose) {
  let pick = 0;
  let disposed = false;
  const set = (id) => {
    const off = v.off && id === "off",
      i = off ? -1 : v.options.findIndex((o) => o.id === id);
    if (i < 0 && !off) return;
    pick = i;
    looks.forEach((g, j) => {
      g.visible = j === i;
    });
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (onDispose) {
      onDispose();
      return;
    }
    for (const g of looks) {
      if (g?.isObject3D) disposeModelGroup(g);
      else if (typeof g?.dispose === "function") g.dispose();
    }
  };
  set(v.options[0].id);
  return {
    id: v.id,
    title: v.title,
    options: v.options,
    box,
    set,
    dispose,
    get pick() {
      return v.options[pick] ?? { id: "off", title: "off" };
    },
    get ranges() {
      return ranges();
    },
    off: !!v.off,
  };
}
