import { readFile } from "node:fs/promises";

import { readZipCatalog, zipJsonReader } from "../../packages/mc-assets/src/catalog";
import { type MinecraftRecipe, parseRecipe } from "../../packages/mc-assets/src/recipes";
import type { Entry } from "../find";

const RECIPE_PATH = /^data\/minecraft\/recipe\/(.+)\.json$/;
const bare = (id: string) => id.replace("minecraft:", "");
const label = (id: string) => bare(id).replaceAll("_", " ");

export async function recipeEntries(file: string): Promise<Entry[]> {
  const buffer = await readFile(file);
  const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const zip = readZipCatalog(bytes);
  const json = zipJsonReader(bytes, zip);
  const entries: Entry[] = [];
  for (const path of zip.keys()) {
    const sourceId = RECIPE_PATH.exec(path)?.[1];
    if (!sourceId) continue;
    const recipe = parseRecipe(sourceId, json(path));
    if (!recipe) continue;
    const inputs = [...new Set(recipe.cells.flatMap((slot) => slot.choices))];
    entries.push({
      kind: "recipe",
      cat: recipe.type,
      id: `recipe/${sourceId}`,
      src: "minecraft",
      title: label(recipe.id),
      about: `${recipe.result.count} × ${label(recipe.result.id)} from ${inputs.map(label).join(", ")}`,
      data: { recipe },
    });
  }
  return entries.sort((a, b) => a.id.localeCompare(b.id));
}

export function recipeDetails(recipe: MinecraftRecipe): string[] {
  const rows = Array.from({ length: recipe.height }, () => Array<string>(recipe.width).fill("·"));
  for (const { x, y, choices } of recipe.cells) rows[y]![x] = choices.join(" or ");
  return [
    `${recipe.type}: ${recipe.result.count} × ${recipe.result.id}`,
    ...(recipe.result.components
      ? [`result components: ${JSON.stringify(recipe.result.components)}`]
      : []),
    ...rows.map((row) => `  ${row.join("  |  ")}`),
    ...(recipe.cookingTicks !== undefined
      ? [`base cooking time: ${recipe.cookingTicks} ticks; experience: ${recipe.experience}`]
      : []),
    'setup: import { createRecipeInsert } from "mc-assets/recipes";',
    `use: const insert = await createRecipeInsert(sources, ${JSON.stringify(recipe.id)}, { revealAt: 1.5 });`,
    "load: scene.add(insert.group); draw: insert.draw(t) with scene seconds; unload: insert.dispose().",
    "Set the camera, station props, and labels in the shot. See bun run skills get core --ref film.",
  ];
}
