import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { presetTables } from "./presets";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("every preset table of a package is listed once, a table nobody has named included", async () => {
  const src = mkdtempSync(join(tmpdir(), "presets-"));
  dirs.push(src);
  writeFileSync(
    join(src, "glass.ts"),
    `export const FROSTED_GLASS_PRESETS = { rain: { title: "Rain on glass" } } as const;\n` +
      `export const FROSTED_GLASS_PRESET_IDS = ["rain", "clear"] as const;\n` +
      `export const SUBTITLE_PRESETS = [{ id: "default" }] as const;\n` +
      `export const SUBTITLE_PRESET_IDS = ["default"] as const;\n`,
  );
  writeFileSync(join(src, "index.ts"), `export { FROSTED_GLASS_PRESETS } from "./glass";\n`);

  const { rows } = await presetTables(src, new Set(["SUBTITLE_PRESETS"]));

  expect(rows.map((row) => [row.uid, row.group, row.title, row.from])).toEqual([
    ["frosted-glass:rain", "Frosted glass", "Rain on glass", "glass FROSTED_GLASS_PRESETS"],
    ["frosted-glass:clear", "Frosted glass", "Clear", "glass FROSTED_GLASS_PRESETS"],
  ]);
});
