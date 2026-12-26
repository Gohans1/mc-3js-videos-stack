import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import type { WorldItem, WorldsManifest } from "../src/worlds/types";

const CAMERA_LAB_ROOT = resolve(import.meta.dir, "..");
const WORLD_SRC = resolve(CAMERA_LAB_ROOT, "../film-worlds/src/airport");
const PUBLIC_DIR = resolve(CAMERA_LAB_ROOT, "public");
const OUTPUT_JSON_PATH = resolve(PUBLIC_DIR, "worlds.json");
const STILLS_OUT = resolve(PUBLIC_DIR, "worlds/airport");

interface RawArea {
  label: string;
  about?: string;
  size: [number, number, number];
  still?: string;
  files?: string[];
  mb?: number;
}

interface RawPart {
  label: string;
  about?: string;
  area: string;
  size: [number, number, number];
  still?: string;
  files?: string[];
  mb?: number;
}

const round = (n: number, digits = 2): number => Number(n.toFixed(digits));

const main = (): void => {
  const checkOnly = process.argv.includes("--check");
  const areas = JSON.parse(readFileSync(resolve(WORLD_SRC, "areas.json"), "utf8")) as Record<string, RawArea>;
  const parts = JSON.parse(readFileSync(resolve(WORLD_SRC, "parts.json"), "utf8")) as Record<string, RawPart>;
  const stillsSrc = resolve(WORLD_SRC, "stills");

  const areaItems: WorldItem[] = Object.entries(areas).map(([id, a]) => ({
    id,
    kind: "area",
    label: a.label,
    about: a.about,
    size: a.size,
    mb: round(a.mb ?? 0),
    files: a.files?.length ?? 0,
    still: a.still ? `worlds/airport/${a.still.replace(/^stills\//, "")}` : null,
    command: `bun run new-film myfilm --world airport --area ${id}`,
  }));

  const cornerItems: WorldItem[] = [];
  const objectItems: WorldItem[] = [];
  for (const [id, p] of Object.entries(parts)) {
    const item: WorldItem = {
      id,
      kind: p.area === "corners" ? "corner" : "object",
      label: p.label,
      about: p.about,
      area: p.area,
      size: p.size,
      mb: round(p.mb ?? 0),
      files: p.files?.length ?? 0,
      still: p.still ? `worlds/airport/${p.still.replace(/^stills\//, "")}` : null,
      command: `bun run real-asset pack install airport --part ${id} --film films/myfilm`,
    };
    (item.kind === "corner" ? cornerItems : objectItems).push(item);
  }

  const manifest: WorldsManifest = {
    worlds: [
      {
        id: "airport",
        label: "Airport",
        about: "Halven International: every place, machine, vehicle, aircraft and person of an airport, in three sizes.",
        items: [...areaItems, ...cornerItems, ...objectItems],
      },
    ],
  };

  const nextJson = `${JSON.stringify(manifest, null, 2)}\n`;
  if (checkOnly) {
    const current = existsSync(OUTPUT_JSON_PATH) ? readFileSync(OUTPUT_JSON_PATH, "utf8") : "";
    if (current !== nextJson) {
      console.error("public/worlds.json is out of sync with the airport world. Run bun run sync:worlds.");
      process.exit(1);
    }
  } else {
    writeFileSync(OUTPUT_JSON_PATH, nextJson, "utf8");
    mkdirSync(STILLS_OUT, { recursive: true });
    let copied = 0;
    if (existsSync(stillsSrc)) {
      for (const file of readdirSync(stillsSrc)) {
        if (!file.endsWith(".webp")) continue;
        copyFileSync(resolve(stillsSrc, file), resolve(STILLS_OUT, file));
        copied++;
      }
    }
    console.log(`[sync-worlds] wrote ${OUTPUT_JSON_PATH}: ${areaItems.length} areas, ${cornerItems.length} corners, ${objectItems.length} objects; ${copied} stills copied.`);
  }
};

main();
