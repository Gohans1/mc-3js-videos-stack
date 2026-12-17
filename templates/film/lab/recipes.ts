import { disposeCache } from "block-model-renderer";
import { makeTitles } from "film-stage/titles";
import { blockModel } from "mc-assets/model";
import { createRecipeInsert } from "mc-assets/recipes";

import type * as THREE from "three";

import { disposeSceneResources, type LabSize, loadMinecraft, makeStage } from "./stage";

export async function recipes(size: LabSize) {
  const { sources } = await loadMinecraft();
  const stage = makeStage(size, "#183330");
  let craft: Awaited<ReturnType<typeof createRecipeInsert>> | null = null;
  let smelt: Awaited<ReturnType<typeof createRecipeInsert>> | null = null;
  let table: THREE.Object3D | null = null;
  let hot: THREE.Object3D | null = null;
  let cool: THREE.Object3D | null = null;
  let titles: ReturnType<typeof makeTitles> | null = null;
  try {
    const { scene, camera, renderer } = stage;
    camera.position.set(0, 0, 7.2);
    camera.lookAt(0, 0, 0);
    camera.fov = 65;
    camera.updateProjectionMatrix();
    const revealAt = 1.5;
    const settled = await Promise.allSettled([
      createRecipeInsert(sources, "wooden_pickaxe", {
        revealAt,
        size: 0.5,
        spacing: 0.68,
        choose: (_cell, items) => items.find((id) => id === "minecraft:oak_planks") ?? items[0]!,
      }),
      createRecipeInsert(sources, "iron_ingot_from_smelting_raw_iron", { revealAt, spacing: 0.7 }),
      blockModel(sources, "crafting_table", {}, { lighting: "item" }),
      blockModel(sources, "furnace", { facing: "south", lit: true }, { lighting: "item" }),
      blockModel(sources, "furnace", { facing: "south", lit: false }, { lighting: "item" }),
    ]);
    const [craftR, smeltR, tableR, hotR, coolR] = settled;
    if (craftR.status === "fulfilled") craft = craftR.value;
    if (smeltR.status === "fulfilled") smelt = smeltR.value;
    if (tableR.status === "fulfilled") table = tableR.value;
    if (hotR.status === "fulfilled") hot = hotR.value;
    if (coolR.status === "fulfilled") cool = coolR.value;
    const failed = settled.find((r): r is PromiseRejectedResult => r.status === "rejected");
    if (failed) throw failed.reason;
    for (const station of [table!, hot!, cool!]) {
      station.position.set(0, -0.25, -0.42);
      station.rotation.set(0.2, 0.32, 0);
      station.scale.setScalar(0.53);
    }
    scene.add(craft!.group, smelt!.group, table!, hot!, cool!);
    const labels = (title: string, input: string, result: string, base?: string) => [
      { kind: "text", text: title, x: 0.5, y: 0.18, size: 58, from: 0, to: 3 },
      { kind: "text", text: input, x: 0.5, y: 0.69, size: 43, from: 0, to: 3 },
      { kind: "text", text: result, x: 0.5, y: 0.76, size: 43, from: revealAt, to: 3 },
      ...(base ? [{ kind: "text", text: base, x: 0.5, y: 0.84, size: 30, from: 0, to: 3 }] : []),
    ];
    const craftText = labels(
      "CRAFT A WOODEN PICKAXE",
      "3 OAK PLANKS + 2 STICKS",
      `${craft!.recipe.result.count} WOODEN PICKAXE`,
    );
    const smeltText = labels(
      "SMELT RAW IRON",
      "RAW IRON",
      `${smelt!.recipe.result.count} IRON INGOT`,
      `${smelt!.recipe.cookingTicks} BASE TICKS`,
    );
    titles = makeTitles(renderer, size.W, size.H, { items: [...craftText, ...smeltText] });
    await titles.ready;
    for (const [name, insert, items] of [
      ["craft", craft!, craftText],
      ["smelt", smelt!, smeltText],
    ] as const) {
      const cooking = insert === smelt;
      craft!.group.visible = table!.visible = !cooking;
      smelt!.group.visible = cooking;
      for (const [phase, t] of [
        ["input", 0.7],
        ["result", 1.7],
      ] as const) {
        hot!.visible = cooking && t < revealAt;
        cool!.visible = cooking && !hot!.visible;
        insert.draw(t);
        stage.picture();
        titles(items, t, camera, undefined, undefined);
        await stage.still(`recipes-${name}-${phase}.png`);
      }
    }
  } finally {
    titles?.disposeTitles();
    craft?.dispose();
    smelt?.dispose();
    for (const station of [table, hot, cool]) {
      if (station && !station.parent) disposeSceneResources(station);
    }
    stage.dispose();
    disposeCache(sources);
  }
}
