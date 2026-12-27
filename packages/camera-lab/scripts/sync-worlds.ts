import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import type { WorldItem, WorldMeta, WorldsManifest } from "../src/worlds/types";

const CAMERA_LAB_ROOT = resolve(import.meta.dir, "..");
const WORLDS_SRC = resolve(CAMERA_LAB_ROOT, "../film-worlds/src");
const PUBLIC_DIR = resolve(CAMERA_LAB_ROOT, "public");
const OUTPUT_JSON_PATH = resolve(PUBLIC_DIR, "worlds.json");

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

const WORLD_META: Record<string, { label: string; about: string }> = {
  airport: {
    label: "Airport",
    about: "Halven International: every place, machine, vehicle, aircraft and person of an airport, in three sizes.",
  },
  "korea-border": {
    label: "Korea Border",
    about: "The two edges of North Korea: the DMZ and JSA facing South Korea, and the Yalu and Tumen rivers facing China. Areas, corners and single things with real-world proportions, Rocketbox people and cinematic light.",
  },
};

const round = (n: number, digits = 2): number => Number(n.toFixed(digits));

const main = (): void => {
  const checkOnly = process.argv.includes("--check");
  const worlds: WorldMeta[] = [];
  let copied = 0;

  for (const dir of readdirSync(WORLDS_SRC, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const world = dir.name;
    const areasFile = resolve(WORLDS_SRC, world, "areas.json");
    const partsFile = resolve(WORLDS_SRC, world, "parts.json");
    if (!existsSync(areasFile) && !existsSync(partsFile)) continue;
    const meta = WORLD_META[world] ?? { label: world.replaceAll("-", " "), about: "" };
    const areas = existsSync(areasFile) ? (JSON.parse(readFileSync(areasFile, "utf8")) as Record<string, RawArea>) : {};
    const parts = existsSync(partsFile) ? (JSON.parse(readFileSync(partsFile, "utf8")) as Record<string, RawPart>) : {};
    const stillsSrc = resolve(WORLDS_SRC, world, "stills");
    const stillsOut = resolve(PUBLIC_DIR, "worlds", world);

    const areaItems: WorldItem[] = Object.entries(areas).map(([id, a]) => ({
      id,
      kind: "area",
      label: a.label,
      about: a.about,
      size: a.size,
      mb: round(a.mb ?? 0),
      files: a.files?.length ?? 0,
      still: a.still ? `worlds/${world}/${a.still.replace(/^stills\//, "")}` : null,
      command: `bun run new-film myfilm --world ${world} --area ${id}`,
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
        still: p.still ? `worlds/${world}/${p.still.replace(/^stills\//, "")}` : null,
        command: `bun run real-asset pack install ${world} --part ${id} --film films/myfilm`,
      };
      (item.kind === "corner" ? cornerItems : objectItems).push(item);
    }

    worlds.push({ id: world, label: meta.label, about: meta.about, items: [...areaItems, ...cornerItems, ...objectItems] });

    if (!checkOnly) {
      mkdirSync(stillsOut, { recursive: true });
      if (existsSync(stillsSrc)) {
        for (const file of readdirSync(stillsSrc)) {
          if (!file.endsWith(".webp")) continue;
          copyFileSync(resolve(stillsSrc, file), resolve(stillsOut, file));
          copied++;
        }
      }
    }
  }

  const manifest: WorldsManifest = { worlds };
  const nextJson = `${JSON.stringify(manifest, null, 2)}\n`;
  if (checkOnly) {
    const current = existsSync(OUTPUT_JSON_PATH) ? readFileSync(OUTPUT_JSON_PATH, "utf8") : "";
    if (current !== nextJson) {
      console.error("public/worlds.json is out of sync with the film worlds. Run bun run sync:worlds.");
      process.exit(1);
    }
  } else {
    writeFileSync(OUTPUT_JSON_PATH, nextJson, "utf8");
    console.log(`[sync-worlds] wrote ${OUTPUT_JSON_PATH}: ${worlds.length} worlds, ${worlds.reduce((n, w) => n + w.items.length, 0)} items; ${copied} stills copied.`);
  }
};

main();
