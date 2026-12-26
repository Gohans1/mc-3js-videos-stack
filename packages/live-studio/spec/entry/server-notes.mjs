// Preloaded into a server that runs on Bun: writes a line for every folder it watches and every program it starts, to
// SPEC_ENTRY_NOTES. Only the original needs it; a program that is not Bun is seen from outside by measure.mjs.
import { readFileSync } from "node:fs";
import { extname } from "node:path";
import { plugin } from "bun";

const here = import.meta.dir.replaceAll("\\", "/");
plugin({
  name: "server-notes",
  setup(build) {
    build.onLoad({ filter: /[\\/]packages[\\/]live-studio[\\/]src[\\/].*\.(mjs|ts)$/ }, ({ path }) => ({
      loader: extname(path) === ".ts" ? "ts" : "js",
      contents: readFileSync(path, "utf8")
        .replace(/from "node:fs"/g, `from "${here}/noted-fs.mjs"`)
        .replace(/from "node:child_process"/g, `from "${here}/noted-programs.mjs"`),
    }));
  },
});
