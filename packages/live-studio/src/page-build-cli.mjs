import { writeFileSync } from "node:fs";
import { stripVTControlCharacters } from "node:util";

import { runPageBuild } from "./page.mjs";

const resultFile = process.argv[2];
if (!resultFile) {
  console.error("Missing result output path");
  process.exit(1);
}

const readStdin = () =>
  new Promise((done, fail) => {
    let text = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      text += chunk;
    });
    process.stdin.on("end", () => done(text));
    process.stdin.on("error", fail);
  });

const config = JSON.parse(await readStdin());
const warned = new Set(Array.isArray(config.warned) ? config.warned : []);

try {
  const result = await runPageBuild({ ...config, warned });
  writeFileSync(
    resultFile,
    JSON.stringify({
      ok: true,
      html: result.html,
      watchFiles: result.watchFiles,
      warned: [...warned],
    }),
  );
  process.exit(0);
} catch (err) {
  const rawFirst = err?.errors?.[0];
  const first = rawFirst
    ? {
        ...(typeof rawFirst.message === "string" ? { message: rawFirst.message } : {}),
        ...(typeof rawFirst.id === "string" ? { id: rawFirst.id } : {}),
      }
    : null;
  const message = stripVTControlCharacters(err?.message ?? String(err));
  writeFileSync(
    resultFile,
    JSON.stringify({
      ok: false,
      message,
      first,
      warned: [...warned],
    }),
  );
  process.exit(0);
}
