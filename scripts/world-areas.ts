import { existsSync } from "node:fs";
import { join } from "node:path";

import type { WorldAreaRecord } from "../packages/film-worlds/src/types";
import { jsonFile } from "../packages/live-studio/src/cli.mjs";
import { ROOT } from "./vault.mjs";

const WORLDS_DIR = join(ROOT, "packages/film-worlds/src");

export function worldAreas(world: string, names: readonly string[], worldsDir = WORLDS_DIR): WorldAreaRecord[] {
  const file = join(worldsDir, world, "areas.json");
  if (!existsSync(file)) throw new Error(`"${world}" is one single place: --area is for worlds with an areas.json`);
  const areas = jsonFile(file, ROOT) as Record<string, WorldAreaRecord>;
  return names.map((name) => {
    if (!Object.hasOwn(areas, name)) {
      throw new Error(`"${world}" has no area "${name}" (${Object.keys(areas).join(", ")})`);
    }
    if (!areas[name]!.files.length) {
      throw new Error(`"${world}" does not know yet which files area "${name}" loads; without --area the whole place is installed`);
    }
    return areas[name]!;
  });
}
