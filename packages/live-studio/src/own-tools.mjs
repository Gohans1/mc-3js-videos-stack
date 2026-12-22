import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const GAPS = fileURLToPath(new URL("../../../scripts/gaps.jsonl", import.meta.url));
const SCRIPT = /\.(?:py|sh|ps1|mjs|cjs|js|ts)$/i;
const TEMPLATE = (f) => f === "sound.py" || /\.config\.[cm]?[jt]s$/.test(f);
const isDir = (p) => statSync(p, { throwIfNoEntry: false })?.isDirectory() ?? false;

const hasScriptInside = (dir) => {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const e of entries) {
    if (e.name.startsWith(".") || e.name === "__pycache__" || e.name === "node_modules") continue;
    const p = join(dir, e.name);
    if (e.isFile() && SCRIPT.test(e.name)) return true;
    if (e.isDirectory() && hasScriptInside(p)) return true;
  }
  return false;
};

const isCameraBake = (project, tool) =>
  tool === "tools/camera.ts" &&
  /from ["']live-studio\/camera-bake["']/.test(readFileSync(join(project, tool), "utf8"));

const scriptsIn = (project) => [
  ...readdirSync(project).filter((f) => SCRIPT.test(f) && !TEMPLATE(f) && !isDir(join(project, f))),
  ...["tools", "scripts"].flatMap((dir) =>
    isDir(join(project, dir))
      ? readdirSync(join(project, dir), { withFileTypes: true })
          .filter((e) => {
            if (e.name.startsWith(".") || e.name === "__pycache__" || e.name === "node_modules") {
              return false;
            }
            if (e.isFile()) return SCRIPT.test(e.name);
            if (e.isDirectory()) return hasScriptInside(join(project, dir, e.name));
            return false;
          })
          .map((e) => `${dir}/${e.name}`)
      : [],
  ),
];

const ownTools = (project) =>
  scriptsIn(project).filter((tool) => !isCameraBake(project, tool));

const gapsFrom = (file, film) => {
  if (!existsSync(file)) return 0;
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => {
      try {
        return JSON.parse(line)?.film === film;
      } catch {
        return false;
      }
    }).length;
};

export const ownToolsWarning = (project, gapsFile = GAPS) => {
  const tools = ownTools(project);
  const logged = gapsFrom(gapsFile, basename(project));
  if (tools.length <= logged) return "";
  const shown =
    tools.slice(0, 6).join(", ") + (tools.length > 6 ? `, ${tools.length - 6} more` : "");
  const writesKeys = tools.some((tool) => {
    const file = join(project, tool);
    return !isDir(file) && readFileSync(file, "utf8").includes("cam.json");
  });
  const bake = writesKeys ? ". Camera keys need no tool of your own: live-studio/camera-bake (skills get core --ref camera)" : "";
  return `⚠ the film runs ${tools.length} tool${tools.length > 1 ? "s" : ""} of its own (${shown}) and bun run gap holds ${logged} from it: each is a command the repo lacked. Log what each does for you: bun run gap "<what you needed>" --did "<the tool>" --cmd <the command that lacked it>${bake}`;
};
