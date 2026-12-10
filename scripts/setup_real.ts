import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { cliArgs } from "../packages/live-studio/src/cli.mjs";
import { EXTERNAL, LOCAL, ROOT } from "./vault.mjs";

const LISTS = join(ROOT, "scripts", "real-asset", "stock");
const STEPS = {
  mpfb: {
    what: "MPFB in Blender plus 35 MakeHuman packs (about 2 GB) for bun run real-cast recipe people",
    argv: ["scripts/real-cast.ts", "--setup"],
    hours: 1,
  },
  files: {
    what: "Unity VFX flipbooks and misc files (about 120 MB)",
    argv: ["scripts/real-asset.ts", "stock", join(LISTS, "files.json")],
    hours: 1,
  },
  shelf: {
    what: "the Poly Haven, ambientCG and Sketchfab assets in shelf.json (about 9 GB; Sketchfab needs SKETCHFAB_API_TOKEN in .env.local)",
    argv: ["scripts/real-asset.ts", "stock", join(LISTS, "shelf.json")],
    hours: 4,
  },
} as const;
type Step = keyof typeof STEPS;

const LOGGED_IN = {
  fab: "the free Megascans in fab.json, onto the shelf (about 1.5 GB)",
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

const HELP = `Sets up everything realistic films need on a new machine, from the repo root, after bun run setup.
Every step resumes: files already in place at the right size are kept, so rerun after a failure or a stop.
  bun run setup:real                 all steps below, in order
  bun run setup:real --only shelf

Steps:
${Object.entries(STEPS)
  .map(([name, s]) => `  ${name.padEnd(7)} ${s.what}`)
  .join("\n")}

Where things land: the shared shelf ${join(EXTERNAL, "real")} (vault.json "externalRoot" or MC_VAULT_EXTERNAL),
${join(LOCAL, "motion", "mixamo")} and ${join(LOCAL, "tools", "mpfb")}. Rocketbox people download on first use (bun run real-cast rocketbox:<Name>).
Fastest move: copy the old machine's <externalRoot>/real, vault/motion/mixamo and vault/tools/mpfb folders over first (or plug the old drive in
and point externalRoot at it); this command then only fills the gaps.
Each step stops after its time limit (shelf 4 h, others 1 h); rerun to continue.

Not run here, because they go through a logged-in fab.com or mixamo.com account; the end of every run reminds you
of them, to run yourself when a film needs them (copying vault/motion/mixamo from the old machine skips Mixamo):
${loggedInSteps()}
They use the Chrome profile REAL_BROWSER_PROFILE (default ~/.agent-browser/profiles/assets): the first run opens
Chrome there, so log in once in that window and rerun.

--only <steps>  Comma-separated step names.`;

const { values } = parseArgs({
  args: cliArgs(HELP, ["--only STEPS"], 0),
  options: { only: { type: "string" } },
});
const picked = (values.only?.split(",") ?? Object.keys(STEPS)).map((s) => s.trim());
const unknown = picked.filter((s) => !Object.hasOwn(STEPS, s));
if (unknown.length) {
  console.error(`no step ${unknown.join(", ")}: ${Object.keys(STEPS).join(", ")}`);
  process.exit(2);
}

const failed: Step[] = [];
for (const name of picked as Step[]) {
  const step = STEPS[name];
  console.log(`\n== ${name}: ${step.what}`);
  const run = spawnSync(process.execPath, step.argv, {
    cwd: ROOT,
    stdio: "inherit",
    windowsHide: true,
    timeout: step.hours * 3_600_000,
  });
  if (run.error || run.status !== 0) failed.push(name);
}
if (failed.length) {
  console.log(
    `\nNot finished: ${failed.join(", ")}. Fix what each one says above (a token, a drive, Blender), then\nnext: bun run setup:real --only ${failed.join(",")}\nThrough a logged-in account, when a film needs them:\n${loggedInSteps()}`,
  );
  process.exit(1);
}
console.log(
  `\n${values.only ? `Done: ${picked.join(", ")}.` : "Done."}\nThrough a logged-in account, when a film needs them:\n${loggedInSteps()}\nnext: bun run new-film <name> --template real-film`,
);
