import { writeFileSync } from "node:fs";
import { stripVTControlCharacters } from "node:util";

import { runPageBuild } from "./page.mjs";

const build = async (config) => {
  const warned = new Set(Array.isArray(config.warned) ? config.warned : []);
  try {
    const result = await runPageBuild({ ...config, warned });
    return result.needsFullBuild
      ? { needsFullBuild: true, warned: [...warned] }
      : { ok: true, html: result.html, watchFiles: result.watchFiles, warned: [...warned] };
  } catch (err) {
    const rawFirst = err?.errors?.[0];
    const first = rawFirst
      ? {
          ...(typeof rawFirst.message === "string" ? { message: rawFirst.message } : {}),
          ...(typeof rawFirst.id === "string" ? { id: rawFirst.id } : {}),
        }
      : null;
    return {
      ok: false,
      message: stripVTControlCharacters(err?.message ?? String(err)),
      first,
      warned: [...warned],
    };
  }
};

if (process.argv[2] === "--serve") {
  process.on("disconnect", () => process.exit(0));
  process.on("message", async ({ config }) => {
    const result = await build(config);
    process.send({ ...result, rss: process.memoryUsage().rss });
  });
  await import("vite");
} else {
  const resultFile = process.argv[2];
  if (!resultFile) {
    console.error("Missing result output path");
    process.exit(1);
  }
  let text = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) text += chunk;
  writeFileSync(resultFile, JSON.stringify(await build(JSON.parse(text))));
  process.exit(0);
}
