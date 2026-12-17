import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import type { FortniteDanceDefinition } from "../src/fortnite-dances";

const dancesDir = resolve(import.meta.dir, "../src/fortnite-dances/dances");

function availableDanceSlugs(): string[] {
  if (!existsSync(dancesDir)) return [];
  return readdirSync(dancesDir)
    .filter((f) => f.endsWith(".ts") && !f.endsWith("-data.ts"))
    .map((f) => f.slice(0, -3))
    .sort();
}

async function loadDanceDefinition(slug: string): Promise<FortniteDanceDefinition> {
  const filePath = resolve(dancesDir, `${slug}.ts`);
  if (!existsSync(filePath)) {
    throw new Error(
      `Dance file not found: ${filePath}. Available dance modules: ${availableDanceSlugs().join(", ")}`,
    );
  }
  const mod = (await import(pathToFileURL(filePath).href)) as Record<string, unknown>;
  const candidate =
    (mod.default as FortniteDanceDefinition | undefined) ??
    (Object.values(mod).find(
      (v) =>
        typeof v === "object" &&
        v !== null &&
        "id" in v &&
        "data" in v &&
        (v as { id: unknown }).id === slug,
    ) as FortniteDanceDefinition | undefined);
  if (!candidate) {
    throw new Error(
      `Dance module "${slug}.ts" must export a FortniteDanceDefinition as default export`,
    );
  }
  return candidate;
}

async function main() {
  const slug = process.argv[2];
  if (!slug || slug === "--help" || slug === "-h") {
    console.log("Usage: bun run use-dance <slug> [rate] [yaw]");
    console.log(`Available dance modules: ${availableDanceSlugs().join(", ")}`);
    process.exit(slug ? 0 : 2);
  }
  if (!/^[a-z0-9-]+$/.test(slug)) {
    throw new Error(`Invalid dance slug "${slug}"`);
  }

  const rate = process.argv[3] ? Number(process.argv[3]) : 1;
  const yaw = process.argv[4] ? Number(process.argv[4]) : 0;
  const def = await loadDanceDefinition(slug);
  const duration = Math.round((def.data.duration / rate) * 1000) / 1000;

  const filmRoot = resolve(import.meta.dir, "../../../films/fortnite-dances-preview");
  const activeJsonPath = resolve(filmRoot, "src/active-dance.json");
  const activeDefPath = resolve(filmRoot, "src/active-dance-def.ts");
  const editPath = resolve(filmRoot, "src/edit.json");
  const camPath = resolve(filmRoot, "src/timeline/cam.json");
  const shotsPath = resolve(filmRoot, "src/timeline/shots.json");

  writeFileSync(activeJsonPath, `${JSON.stringify({ id: def.id, rate, yaw }, null, 2)}\n`, "utf8");
  writeFileSync(
    activeDefPath,
    `export { default as ACTIVE_DANCE_DEF } from "../../../packages/real-actor/src/fortnite-dances/dances/${slug}";\n`,
    "utf8",
  );

  const edit = JSON.parse(readFileSync(editPath, "utf8")) as Record<string, unknown>;
  edit.end = duration;
  writeFileSync(editPath, `${JSON.stringify(edit, null, 1)}\n`, "utf8");

  const cam = JSON.parse(readFileSync(camPath, "utf8")) as { t: number }[];
  if (cam.length >= 2) {
    cam[cam.length - 1]!.t = duration;
    writeFileSync(camPath, `${JSON.stringify(cam, null, 1)}\n`, "utf8");
  }

  const shots = JSON.parse(readFileSync(shotsPath, "utf8")) as {
    name?: string;
    what?: string;
  }[];
  if (shots[0]) {
    shots[0].name = def.name;
    shots[0].what = `Male_Adult_06 performing Fortnite ${def.id}`;
    writeFileSync(shotsPath, `${JSON.stringify(shots, null, 1)}\n`, "utf8");
  }

  console.log(`Active preview dance set to "${def.id}" (${def.name}, ${duration}s @ rate=${rate})`);
}

if (import.meta.main) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
