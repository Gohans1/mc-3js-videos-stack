import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { resolveChrome } from "../../src/chrome-path.mjs";

export const CHROME = resolveChrome(resolve(import.meta.dirname, "../.."), undefined);
export const NO_CHROME = existsSync(CHROME)
  ? false
  : "skipped: no Chrome found; run bun run setup:chrome, or set CHROME to a Chrome executable";
if (NO_CHROME) console.warn(NO_CHROME);
