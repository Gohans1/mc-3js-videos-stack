import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { PRESETS_FILE, presetsText } from "../find-presets.ts";

test("find lists the TypeScript tables as they are now", () => {
  const now = presetsText();
  const kept = readFileSync(PRESETS_FILE, "utf8").replaceAll("\r\n", "\n");
  expect(kept === now, "run: bun scripts/find-presets.ts").toBe(true);
});
