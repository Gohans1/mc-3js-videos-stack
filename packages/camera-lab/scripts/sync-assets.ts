import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import {
  ASSET_BY_ID,
  ASSETS_CATALOG,
  serializeAssetsManifest,
} from "../src/assets/catalog";
import type { AssetSubpath } from "../src/assets/types";

const CAMERA_LAB_ROOT = resolve(import.meta.dir, "..");
const FILM_PROPS_SRC = resolve(CAMERA_LAB_ROOT, "../film-props/src");
const OUTPUT_JSON_PATH = resolve(CAMERA_LAB_ROOT, "public/assets.json");

const PROP_SUBPATHS: readonly AssetSubpath[] = [
  "office",
  "home",
  "food",
  "electronics",
  "street",
  "documents",
  "hardware",
  "cloth",
  "outdoor-kit",
  "coastal-kit",
  "swamp",
  "lab-glassware",
  "urban",
  "construction",
  "farm",
  "swarm",
];

const SET_SUBPATHS: readonly AssetSubpath[] = readdirSync(resolve(FILM_PROPS_SRC, "sets"))
  .filter((file) => file.endsWith(".ts") && file !== "index.ts" && file !== "types.ts")
  .map((file): AssetSubpath => `sets/${file.slice(0, -".ts".length)}`)
  .sort();

const SUBPATHS: readonly AssetSubpath[] = [...SET_SUBPATHS, ...PROP_SUBPATHS];

const EXPORT_CREATE_RE = /^export\s+(?:async\s+)?(?:function|const)\s+(create[A-Za-z0-9_]+)\b/gm;
const REEXPORT_STAR_RE = /^export\s+\*\s+from\s+["'](\.[^"']+)["']/gm;
const REEXPORT_NAMED_RE = /^export\s+\{([^}]+)\}\s+from\s+["'](\.[^"']+)["']/gm;

const resolveSubpathEntry = (subpath: AssetSubpath): string => {
  const direct = resolve(FILM_PROPS_SRC, `${subpath}.ts`);
  if (existsSync(direct)) return direct;
  const indexFile = resolve(FILM_PROPS_SRC, subpath, "index.ts");
  if (existsSync(indexFile)) return indexFile;
  throw new Error(`Missing film-props source for subpath "${subpath}"`);
};

const collectCreateExports = (filePath: string, visited = new Set<string>()): Set<string> => {
  const abs = resolve(filePath);
  if (visited.has(abs)) return new Set();
  visited.add(abs);

  const src = readFileSync(abs, "utf8");
  const found = new Set<string>();

  for (const match of src.matchAll(EXPORT_CREATE_RE)) {
    if (match[1]) found.add(match[1]);
  }

  const baseDir = dirname(abs);
  for (const match of src.matchAll(REEXPORT_STAR_RE)) {
    const rel = match[1];
    if (!rel) continue;
    const target = rel.endsWith(".ts") ? resolve(baseDir, rel) : resolve(baseDir, `${rel}.ts`);
    if (existsSync(target)) {
      for (const name of collectCreateExports(target, visited)) {
        found.add(name);
      }
    }
  }

  for (const match of src.matchAll(REEXPORT_NAMED_RE)) {
    const specList = match[1] ?? "";
    for (const raw of specList.split(",")) {
      const cleaned = raw.replace(/\btype\b/g, "").trim();
      if (!cleaned) continue;
      const parts = cleaned.split(/\s+as\s+/);
      const exportedName = (parts[1] ?? parts[0] ?? "").trim();
      if (exportedName.startsWith("create")) {
        found.add(exportedName);
      }
    }
  }

  return found;
};

const main = (): void => {
  const checkOnly = process.argv.includes("--check");
  const exportsBySubpath = new Map<AssetSubpath, Set<string>>();

  for (const subpath of SUBPATHS) {
    const entry = resolveSubpathEntry(subpath);
    exportsBySubpath.set(subpath, collectCreateExports(entry));
  }

  const errors: string[] = [];
  const seenIds = new Set<string>();
  const catalogedBySubpath = new Map<AssetSubpath, Set<string>>();

  for (const subpath of SUBPATHS) {
    catalogedBySubpath.set(subpath, new Set());
  }

  for (const asset of ASSETS_CATALOG) {
    if (seenIds.has(asset.id)) {
      errors.push(`Duplicate asset id "${asset.id}"`);
    }
    seenIds.add(asset.id);

    const subpathExports = exportsBySubpath.get(asset.subpath);
    if (!subpathExports || !subpathExports.has(asset.factory)) {
      errors.push(
        `Asset "${asset.id}" references missing export "${asset.factory}" in film-props/${asset.subpath}`,
      );
    } else {
      catalogedBySubpath.get(asset.subpath)!.add(asset.factory);
    }

    if (asset.includedItemIds) {
      for (const childId of asset.includedItemIds) {
        const target = ASSET_BY_ID[childId];
        if (!target) {
          errors.push(`Set "${asset.id}" references unknown includedItemId "${childId}"`);
        } else if (target.scale !== "prop") {
          errors.push(`Set "${asset.id}" includedItemId "${childId}" is not a prop`);
        }
      }
    }
  }

  if (errors.length > 0) {
    console.error("sync-assets failed with drift errors:");
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  const uncataloged: Array<{ subpath: AssetSubpath; factories: string[] }> = [];
  let uncatalogedCount = 0;
  for (const subpath of SUBPATHS) {
    const allExports = exportsBySubpath.get(subpath)!;
    const cataloged = catalogedBySubpath.get(subpath)!;
    const missing = [...allExports].filter((name) => !cataloged.has(name)).sort();
    if (missing.length > 0) {
      uncataloged.push({ subpath, factories: missing });
      uncatalogedCount += missing.length;
    }
  }

  const manifest = serializeAssetsManifest();
  const nextJson = `${JSON.stringify(manifest, null, 2)}\n`;

  if (checkOnly) {
    const current = existsSync(OUTPUT_JSON_PATH) ? readFileSync(OUTPUT_JSON_PATH, "utf8") : "";
    if (current !== nextJson) {
      console.error("public/assets.json is out of sync with src/assets/catalog.ts. Run bun run sync:assets.");
      process.exit(1);
    }
  } else {
    writeFileSync(OUTPUT_JSON_PATH, nextJson, "utf8");
  }

  console.log(
    `[sync-assets] verified ${manifest.count} assets (${manifest.setsCount} sets, ${manifest.propsCount} props) across ${SUBPATHS.length} film-props subpaths.`,
  );
  console.log(
    `[sync-assets] ${checkOnly ? "checked" : "wrote"} ${OUTPUT_JSON_PATH} (${Buffer.byteLength(nextJson, "utf8")} bytes).`,
  );
  if (uncatalogedCount > 0) {
    console.log(`[sync-assets] ${uncatalogedCount} additional create* exports available in film-props:`);
    for (const group of uncataloged) {
      console.log(`  - film-props/${group.subpath}: ${group.factories.join(", ")}`);
    }
  }
};

main();
