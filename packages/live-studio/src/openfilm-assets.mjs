import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { safePath } from "../../../scripts/openfilm/catalog.mjs";
import { LOCAL } from "../../../scripts/vault.mjs";

export const STUDIO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const OPENFILM_FILE = "src/timeline/openfilm.json";

const LIBRARY_PREFIX = "/_openfilm/library/";

export const openFilmAssetFile = (path) =>
  path.startsWith(LIBRARY_PREFIX)
    ? safePath(
        join(LOCAL, "openfilm/library"),
        decodeURIComponent(path.slice(LIBRARY_PREFIX.length)),
      )
    : null;
