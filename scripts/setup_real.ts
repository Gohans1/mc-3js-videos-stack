import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { cliArgs } from "../packages/live-studio/src/cli.mjs";
import { EXTERNAL, LOCAL, ROOT } from "./vault.mjs";

const LISTS = join(ROOT, "scripts", "real-asset", "stock");
const STEPS = {
  chrome: {
    what: "Chrome for Testing chrome-headless-shell into vault/tools/chrome-headless-shell (about 270 MB)",
    argv: ["bun", "scripts/setup_chrome.ts"],
    hours: 1,
    needsExternal: false,
  },
  optics: {
    what: "MIT/CC0 gobos, IES profiles, spectral film LUTs, lens dirt, and GLSL studies index (about 32 MB)",
    argv: ["bun", "scripts/setup_optics.ts"],
    hours: 1,
    needsExternal: false,
  },
  mpfb: {
    what: "MPFB in Blender plus 35 MakeHuman packs (about 2 GB) for bun run real-cast recipe people",
    argv: ["dist/bin/mc.exe", "real-cast", "--setup"],
    hours: 1,
    needsExternal: false,
  },
  files: {
    what: "Unity VFX flipbooks and misc files (about 120 MB)",
    argv: ["dist/bin/mc.exe", "real-asset", "stock", join(LISTS, "files.json")],
    hours: 1,
    needsExternal: true,
  },
  shelf: {
    what: "the Poly Haven, ambientCG and Sketchfab assets in shelf.json (~12-24 GB with Rocketbox/Fab; Sketchfab needs SKETCHFAB_API_TOKEN in .env.local)",
    argv: ["dist/bin/mc.exe", "real-asset", "stock", join(LISTS, "shelf.json")],
    hours: 4,
    needsExternal: true,
  },
} as const;
type Step = keyof typeof STEPS;

const LOGGED_IN = {
  fab: "the free Megascans in fab.json, onto the shelf (about 1.7 GB)",
  mixamo: "the Mixamo clips in mixamo.json, into vault/motion/mixamo (about 1 GB)",
};
const listLength = (kind: string) =>
  JSON.parse(readFileSync(join(LISTS, `${kind}.json`), "utf8").trimStart()).length;
const loggedInSteps = () =>
  Object.entries(LOGGED_IN)
    .map(
      ([kind, what]) =>
        `  ${kind.padEnd(7)} ${listLength(kind)} items: ${what}\n          bun run real-asset stock scripts/real-asset/stock/${kind}.json`,
    )
    .join("\n");

const HELP = `Sets up everything realistic films need on a new machine, from the repo root.
Every step resumes: files already in place at the right size are kept, so rerun after a failure or a stop.
  bun run setup:real                 all steps below, in order
  bun run setup:real --only chrome,optics
  bun run setup:real --only shelf

Steps:
${Object.entries(STEPS)
  .map(([name, s]) => `  ${name.padEnd(7)} ${s.what}`)
  .join("\n")}

Where things land: the shared shelf ${join(EXTERNAL, "real")} (vault.json "externalRoot" or MC_VAULT_EXTERNAL),
${join(LOCAL, "motion", "mixamo")}, ${join(LOCAL, "tools", "chrome-headless-shell")} and ${join(LOCAL, "tools", "mpfb")}. Rocketbox people download on first use (bun run real-cast rocketbox:<Name>).
Fastest move: copy the old machine's <externalRoot>/real, vault/motion/mixamo and vault/tools/mpfb folders over first (or restore bun run pack:vault --part real); this command then only fills the gaps.
Each step stops after its time limit (shelf 4 h, others 1 h); rerun to continue.

Not run here, because they go through a logged-in fab.com or mixamo.com account; the end of every run reminds you
of them, to run yourself when a film needs them (copying vault/motion/mixamo from the old machine skips Mixamo):
${loggedInSteps()}
They use the Chrome profile REAL_BROWSER_PROFILE (default ~/.agent-browser/profiles/assets): the first run opens
Chrome there, so log in once in that window and rerun.

--only <steps>  Comma-separated step names.`;

const ensureExternalRoot = (dir: string): { ok: boolean; error?: string } => {
  if (existsSync(dir)) return { ok: true };
  if (process.platform === "win32") {
    const match = /^([A-Za-z]:)[\\/]?/.exec(resolve(dir));
    const driveRoot = match ? `${match[1]}\\` : dirname(resolve(dir));
    if (!existsSync(driveRoot)) {
      return {
        ok: false,
        error: `External vault drive ${driveRoot} for ${dir} does not exist. Set MC_VAULT_EXTERNAL=<existing-drive-path> in .env.local (e.g. MC_VAULT_EXTERNAL=C:/mc_vault) and rerun.`,
      };
    }
  }
  try {
    mkdirSync(dir, { recursive: true });
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: `Cannot create external vault directory ${dir} (${err instanceof Error ? err.message : String(err)}). Set MC_VAULT_EXTERNAL=<writable-path> in .env.local and rerun.`,
    };
  }
};

const { values } = parseArgs({
  args: cliArgs(HELP, ["--only STEPS"], 0),
  options: { only: { type: "string" } },
});
const picked = (values.only?.split(",") ?? Object.keys(STEPS)).map((s) => s.trim()).filter(Boolean);
const unknown = picked.filter((s) => !Object.hasOwn(STEPS, s));
if (unknown.length || !picked.length) {
  const bad = unknown.length ? unknown.join(", ") : JSON.stringify(values.only ?? "");
  console.error(`no step ${bad}: ${Object.keys(STEPS).join(", ")}`);
  process.exit(2);
}

const needsExternal = (picked as Step[]).some((name) => STEPS[name].needsExternal);
if (needsExternal) {
  const extCheck = ensureExternalRoot(EXTERNAL);
  if (!extCheck.ok) {
    console.error(extCheck.error);
    process.exit(1);
  }
}

const failed: Step[] = [];
for (const name of picked as Step[]) {
  const step = STEPS[name];
  console.log(`\n== ${name}: ${step.what}`);
  const run = spawnSync(step.argv[0], step.argv.slice(1), {
    cwd: ROOT,
    stdio: "inherit",
    windowsHide: true,
    timeout: step.hours * 3_600_000,
  });
  if (run.error || run.status !== 0) failed.push(name);
}
if (failed.length) {
  console.log(
    `\nNot finished: ${failed.join(", ")}. Fix what each one says above (a token, a drive, Blender), then\nnext: bun run setup:real --only ${failed.join(",")}\nCheck full machine readiness: bun run setup:check --profile real-film\nThrough a logged-in account, when a film needs them:\n${loggedInSteps()}`,
  );
  process.exit(1);
}
console.log(
  `\n${values.only ? `Done: ${picked.join(", ")}.` : "Done."}\nVerify machine readiness: bun run setup:check --profile real-film\nThrough a logged-in account, when a film needs them:\n${loggedInSteps()}\nnext: bun run new-film <name> --template real-film`,
);
