import { expect, test } from "bun:test";

import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Texture } from "three";

import type { ModelRendererApi } from "../src/model";
import { createRecipeInsert, parseRecipe, readRecipe } from "../src/recipes";

const shaped = {
  type: "minecraft:crafting_shaped",
  pattern: ["PPP", " S ", " S "],
  key: { P: "#minecraft:planks", S: "minecraft:stick" },
  result: { id: "minecraft:wooden_pickaxe" },
};

test("keeps the recipe's grid, alternatives, stack count, and cooking ticks", () => {
  expect(parseRecipe("wooden_pickaxe", shaped)).toMatchObject({
    id: "minecraft:wooden_pickaxe",
    width: 3,
    height: 3,
    cells: [
      { x: 0, y: 0, choices: ["#minecraft:planks"] },
      { x: 1, y: 0, choices: ["#minecraft:planks"] },
      { x: 2, y: 0, choices: ["#minecraft:planks"] },
      { x: 1, y: 1, choices: ["minecraft:stick"] },
      { x: 1, y: 2, choices: ["minecraft:stick"] },
    ],
  });
  expect(
    parseRecipe("example:torch", {
      type: "minecraft:crafting_shapeless",
      ingredients: [["coal", "charcoal"], "stick"],
      result: {
        id: "torch",
        count: 4,
        components: { "minecraft:enchantment_glint_override": true },
      },
    }),
  ).toMatchObject({
    cells: [
      { choices: ["minecraft:coal", "minecraft:charcoal"] },
      { choices: ["minecraft:stick"] },
    ],
    result: {
      id: "minecraft:torch",
      count: 4,
      components: { "minecraft:enchantment_glint_override": true },
    },
  });
  expect(
    parseRecipe("iron_ingot_from_smelting_raw_iron", {
      type: "minecraft:smelting",
      ingredient: "minecraft:raw_iron",
      result: "minecraft:iron_ingot",
      cookingtime: 200,
      experience: 0.7,
    }),
  ).toMatchObject({
    cells: [{ x: 0, y: 0, choices: ["minecraft:raw_iron"] }],
    result: { id: "minecraft:iron_ingot", count: 1 },
    cookingTicks: 200,
    experience: 0.7,
  });
  expect(parseRecipe("wooden_pickaxe", { ...shaped, key: { S: "stick" } })).toBeUndefined();
  expect(parseRecipe("wooden_pickaxe", { ...shaped, pattern: ["PPP", "S"] })).toBeUndefined();
  expect(parseRecipe("special", { type: "minecraft:crafting_special_repairitem" })).toBeUndefined();
});

test("builds a seekable insert from local models and allows valid tag selections", async () => {
  const json: Record<string, unknown> = {
    "data/minecraft/recipe/wooden_pickaxe.json": shaped,
    "data/minecraft/tags/item/planks.json": { values: ["#minecraft:overworld_planks"] },
    "data/minecraft/tags/item/overworld_planks.json": {
      values: ["minecraft:oak_planks", "minecraft:birch_planks"],
    },
  };
  const texture = new Texture();
  texture.userData = { cached: true };
  const renderer: ModelRendererApi = {
    parseBlockstate: async () => [],
    parseItemDefinition: async (_assets, id) => [id],
    resolveModelData: async () => ({}),
    loadModel: async () =>
      new Group().add(new Mesh(new BoxGeometry(), new MeshBasicMaterial({ map: texture }))),
    readFile: async (path) => json[path] && new TextEncoder().encode(JSON.stringify(json[path])),
  };
  const choose = (cell: { y: number }, items: readonly string[]) =>
    cell.y === 0 ? "birch_planks" : items[0]!;
  expect(await readRecipe([], "../unsafe", { renderer }).catch(String)).toContain("Invalid recipe");
  const recipe = await readRecipe([], "wooden_pickaxe", { renderer });
  const insert = await createRecipeInsert([], recipe, { renderer, choose, revealAt: 1.5 });
  expect(insert.ingredients.map((cell) => cell.item)).toEqual([
    "minecraft:birch_planks",
    "minecraft:birch_planks",
    "minecraft:birch_planks",
    "minecraft:stick",
    "minecraft:stick",
  ]);
  expect(insert.ingredients[0]!.model.position.y).toBeGreaterThan(
    insert.ingredients[4]!.model.position.y,
  );
  expect(insert.output.name).toBe("minecraft:wooden_pickaxe");
  expect(insert.output.visible).toBe(false);
  insert.draw(1.5);
  expect(insert.output.visible).toBe(true);
  insert.draw(1);
  expect(insert.output.visible).toBe(false);

  const scene = new Group().add(insert.group);
  const mesh = insert.output.children[0]!.children[0]!.children[0] as Mesh;
  let disposed = 0;
  let disposedTexture = 0;
  mesh.geometry.addEventListener("dispose", () => disposed++);
  texture.addEventListener("dispose", () => disposedTexture++);
  insert.dispose();
  insert.dispose();
  expect(scene.children).toHaveLength(0);
  expect(disposed).toBe(1);
  expect(disposedTexture).toBe(0);
  expect(
    await createRecipeInsert([], recipe, { renderer, choose: () => "diamond" }).catch(String),
  ).toContain("Item diamond is not in recipe");
});
