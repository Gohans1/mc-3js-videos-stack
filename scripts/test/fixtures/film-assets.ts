import { spawnSync } from "node:child_process";

import { MC } from "../mc";

type Row = { file: string; title?: string; why?: string; mustCredit?: boolean };

const realAsset = (args: string[], vault?: string) => {
  const run = spawnSync(MC, ["real-asset", ...args, "--json"], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 60_000,
    env: { ...process.env, ...(vault && { MC_VAULT_ROOT: vault }) },
  });
  if (run.status !== 0) throw new Error(run.stderr);
  return {
    out: JSON.parse(run.stdout) as unknown,
    warnings: run.stderr.split(/\r?\n/).filter((line) => line.startsWith("warn: ")),
  };
};

export const findUnusedFilmAssets = (film: string) =>
  realAsset(["unused", "--film", film]).out as { unused: Row[]; unsure: Row[]; warnings: string[] };

/** `rows` are the credits of what the film loads, `maybe` of what it could load. */
export const usedCredits = (film: string, vault?: string) => {
  const { out, warnings } = realAsset(["credits", "--used", "--film", film], vault);
  const all = out as Row[];
  const rows = all.filter((row) => !row.why);
  return {
    rows,
    must: rows.filter((row) => row.mustCredit),
    maybe: all.filter((row) => row.why),
    warnings,
  };
};
