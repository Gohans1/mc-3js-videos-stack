import type { AssetsInput } from "block-model-renderer";
import { Group, type Mesh } from "three";

import {
  assetJson,
  itemModel,
  type ItemModelOptions,
  loadBmr,
  type ModelRendererApi,
} from "./model";

const CRAFTING = ["crafting_shaped", "crafting_shapeless"] as const;
const COOKING = ["smelting", "blasting", "smoking", "campfire_cooking"] as const;

export type RecipeType = (typeof CRAFTING)[number] | (typeof COOKING)[number];
export interface RecipeCell {
  x: number;
  y: number;
  choices: string[];
}
export interface MinecraftRecipe {
  id: string;
  type: RecipeType;
  width: number;
  height: number;
  cells: RecipeCell[];
  result: { id: string; count: number; components?: ItemModelOptions["components"] };
  cookingTicks?: number;
  experience?: number;
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

function resourceId(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  const id = value.includes(":") ? value : `minecraft:${value}`;
  const [namespace, path, extra] = id.split(":");
  if (
    extra !== undefined ||
    !namespace ||
    !/^[a-z0-9_.-]+$/.test(namespace) ||
    namespace === "." ||
    namespace === ".." ||
    !path ||
    !path.split("/").every((part) => /^[a-z0-9_.-]+$/.test(part) && part !== "." && part !== "..")
  )
    return;
  return id;
}

function dataPath(id: string, directory: string): string {
  const colon = id.indexOf(":");
  return `data/${id.slice(0, colon)}/${directory}/${id.slice(colon + 1)}.json`;
}

function choiceId(value: unknown): string | undefined {
  const entry = record(value);
  const text =
    typeof value === "string"
      ? value
      : typeof entry?.tag === "string"
        ? `#${entry.tag}`
        : entry?.item;
  if (typeof text !== "string") return;
  const tag = text.startsWith("#");
  const id = resourceId(tag ? text.slice(1) : text);
  if (id) return tag ? `#${id}` : id;
}

function cell(x: number, y: number, ingredient: unknown): RecipeCell | undefined {
  const choices: string[] = [];
  for (const raw of Array.isArray(ingredient) ? ingredient : [ingredient]) {
    const id = choiceId(raw);
    if (!id) return;
    choices.push(id);
  }
  if (choices.length) return { x, y, choices };
}

export function parseRecipe(rawId: string, value: unknown): MinecraftRecipe | undefined {
  const id = resourceId(rawId);
  const json = record(value);
  const type = resourceId(json?.type)?.replace(/^minecraft:/, "");
  if (!id || !json || !type) return;

  const output = record(json.result);
  const outputId = resourceId(output?.id ?? output?.item ?? json.result);
  const count = output?.count ?? 1;
  if (!outputId || typeof count !== "number" || !Number.isSafeInteger(count) || count < 1) return;
  const components = record(output?.components);
  const result = { id: outputId, count, ...(components && { components }) };

  const cells: RecipeCell[] = [];
  if (type === "crafting_shaped") {
    const { key, pattern } = json;
    const symbols = record(key);
    if (!symbols || !Array.isArray(pattern) || !pattern.length || pattern.length > 3) return;
    const width = typeof pattern[0] === "string" ? pattern[0].length : 0;
    if (!width || width > 3) return;
    for (const [y, row] of pattern.entries()) {
      if (typeof row !== "string" || row.length !== width) return;
      for (let x = 0; x < width; x++) {
        if (row[x] === " ") continue;
        const input = cell(x, y, symbols[row[x]!]);
        if (!input) return;
        cells.push(input);
      }
    }
    if (cells.length) return { id, type, width, height: pattern.length, cells, result };
  } else if (type === "crafting_shapeless") {
    const { ingredients } = json;
    if (!Array.isArray(ingredients) || !ingredients.length || ingredients.length > 9) return;
    const width = Math.min(3, ingredients.length);
    for (const [i, raw] of ingredients.entries()) {
      const input = cell(i % width, Math.floor(i / width), raw);
      if (!input) return;
      cells.push(input);
    }
    return { id, type, width, height: Math.ceil(ingredients.length / width), cells, result };
  } else if (COOKING.some((cooking) => cooking === type)) {
    const input = cell(0, 0, json.ingredient);
    if (!input) return;
    const cookingTicks = json.cookingtime;
    const experience = json.experience ?? 0;
    if (typeof cookingTicks !== "number" || !Number.isSafeInteger(cookingTicks) || cookingTicks < 1)
      return;
    if (typeof experience !== "number" || !Number.isFinite(experience) || experience < 0) return;
    return {
      id,
      type: type as (typeof COOKING)[number],
      width: 1,
      height: 1,
      cells: [input],
      result,
      cookingTicks,
      experience,
    };
  }
}

export async function readRecipe(
  sources: AssetsInput,
  rawId: string,
  opts: { renderer?: Pick<ModelRendererApi, "readFile"> } = {},
): Promise<MinecraftRecipe> {
  const id = resourceId(rawId);
  if (!id) throw new Error(`Invalid recipe ID: ${rawId}`);
  const renderer = opts.renderer ?? (await loadBmr());
  const path = dataPath(id, "recipe");
  const result = parseRecipe(id, await assetJson(sources, path, renderer));
  if (!result)
    throw new Error(`Recipe ${id} is not a supported shaped, shapeless or cooking recipe`);
  return result;
}

export interface RecipeInsertOptions {
  revealAt?: number;
  spacing?: number;
  size?: number;
  choose?: (cell: RecipeCell, items: readonly string[]) => string;
  renderer?: ModelRendererApi;
}

export async function createRecipeInsert(
  sources: AssetsInput,
  input: string | MinecraftRecipe,
  opts: RecipeInsertOptions = {},
) {
  const { revealAt = 0, spacing = 0.8, size = 0.56 } = opts;
  if (!Number.isFinite(revealAt)) throw new Error("Recipe revealAt must be finite");
  if (!Number.isFinite(spacing) || spacing <= 0) throw new Error("Recipe spacing must be positive");
  if (!Number.isFinite(size) || size <= 0) throw new Error("Recipe size must be positive");
  const renderer = opts.renderer ?? (await loadBmr());
  const recipe = typeof input === "string" ? await readRecipe(sources, input, { renderer }) : input;
  const tags = new Map<string, Promise<unknown>>();
  async function* tagItems(choice: string, ancestors: ReadonlySet<string>): AsyncGenerator<string> {
    if (!choice.startsWith("#")) {
      yield choice;
      return;
    }
    if (ancestors.has(choice)) return;
    const path = dataPath(choice.slice(1), "tags/item");
    if (!tags.has(path)) tags.set(path, assetJson(sources, path, renderer, true));
    const values = record(await tags.get(path))?.values;
    if (!Array.isArray(values)) return;
    const next = new Set(ancestors).add(choice);
    for (const value of values) {
      const id = choiceId(record(value)?.id ?? value);
      if (id) yield* tagItems(id, next);
    }
  }
  const selected = await Promise.all(
    recipe.cells.map(async (slot) => {
      const unique = new Set<string>();
      for (const choice of slot.choices) {
        for await (const item of tagItems(choice, new Set())) unique.add(item);
      }
      const items = [...unique];
      if (!items.length)
        throw new Error(`No items for ${slot.choices.join(", ")} in recipe ${recipe.id}`);
      const chosen = opts.choose ? opts.choose(slot, items) : items[0]!;
      const item = resourceId(chosen);
      if (!item || !unique.has(item))
        throw new Error(`Item ${chosen} is not in recipe ${recipe.id} at (${slot.x}, ${slot.y})`);
      return { ...slot, item };
    }),
  );

  const group = new Group();
  group.name = recipe.id;
  const owned: Group[] = [];
  const models: ItemModelOptions = { renderer, display: "gui", lighting: "item", shadows: false };
  async function add(
    id: string,
    x: number,
    y: number,
    components?: ItemModelOptions["components"],
  ) {
    const model = await itemModel(sources, id, size, { ...models, components });
    model.position.set(x, y, 0);
    group.add(model);
    owned.push(model);
    return model;
  }
  function dispose() {
    const geometries = new Set<Mesh["geometry"]>();
    const materials = new Set<Exclude<Mesh["material"], unknown[]>>();
    for (const model of owned) {
      model.traverse((child) => {
        const mesh = child as Mesh;
        if (!mesh.isMesh) return;
        geometries.add(mesh.geometry);
        for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material])
          materials.add(material);
      });
      model.removeFromParent();
    }
    owned.length = 0;
    group.removeFromParent();
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
  }

  try {
    const ingredients = [];
    const offset = ((recipe.width + 3) * spacing) / 4;
    for (const slot of selected) {
      const x = (slot.x - (recipe.width - 1) / 2) * spacing - offset;
      const y = ((recipe.height - 1) / 2 - slot.y) * spacing;
      ingredients.push({ ...slot, model: await add(slot.item, x, y) });
    }
    const output = await add(recipe.result.id, offset, 0, recipe.result.components);
    const draw = (t: number) => {
      output.visible = t >= revealAt;
    };
    draw(0);
    return { recipe, group, ingredients, output, draw, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
