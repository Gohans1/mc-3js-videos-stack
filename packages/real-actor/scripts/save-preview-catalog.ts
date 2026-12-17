import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const filmRoot = resolve(import.meta.dir, "../../../films/fortnite-dances-preview");
const activeJsonPath = resolve(filmRoot, "src/active-dance.json");
const rendersDir = resolve(filmRoot, "renders");

function readActiveSlug(): string {
  const parsed = JSON.parse(readFileSync(activeJsonPath, "utf8")) as { id?: string };
  if (!parsed.id) throw new Error("src/active-dance.json is missing id");
  return parsed.id;
}

const arg = process.argv[2];
if (arg === "--help" || arg === "-h") {
  console.log("Usage: bun run save-catalog [slug]");
  console.log(
    "Copies latest render artifacts (draft_video.mp4, draft.mp4, pops.json, lighting.json, stills, sheets) into renders/catalog/<slug>/.",
  );
  process.exit(0);
}

const slug = arg ?? readActiveSlug();
if (!/^[a-z0-9-]+$/.test(slug)) {
  console.error(`Invalid slug "${slug}"`);
  process.exit(2);
}

const destDir = resolve(rendersDir, "catalog", slug);
mkdirSync(destDir, { recursive: true });

const copied: string[] = [];
if (existsSync(rendersDir)) {
  const entries = readdirSync(rendersDir);
  const fixedNames = new Set([
    "draft_video.mp4",
    "draft.mp4",
    "final_video.mp4",
    "final.mp4",
    "pops.json",
    "lighting.json",
    "review_sheet_4fps.jpg",
  ]);
  for (const name of entries) {
    if (
      fixedNames.has(name) ||
      /^(still|view|vs|sheet)_.*\.(jpg|png|mp4)$/i.test(name) ||
      /^span_.*\.mp4$/i.test(name)
    ) {
      copyFileSync(resolve(rendersDir, name), resolve(destDir, name));
      copied.push(name);
    }
  }
}

console.log(`Archived ${copied.length} render artifact(s) to renders/catalog/${slug}/: ${copied.join(", ") || "(none yet)"}`);
