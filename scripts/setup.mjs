// Only node: built-ins and repo files here: this runs before bun install has fetched any package
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

import { cliArgs } from "../packages/live-studio/src/cli.mjs";
import { config, EXTERNAL, LOCAL, ROOT } from "./vault.mjs";

const PROFILES = new Set(["real-film", "minecraft", "full"]);

const HELP = `Sets up a new machine in one go, from the repo root.
  bun run setup --profile real-film                           realistic films only: bun install, Python deps, setup:chrome, setup:optics, setup:real, optional setup:baku, setup:check
  bun run setup --profile real-film --real-zip <real.zip>     restores a pack:vault --part real archive first, then fills any gaps
  bun run setup --profile full                                realistic films plus legacy Minecraft vault and links
  bun run setup                                               legacy Minecraft vault flow: bun install, setup:vault, link
  bun run setup --vault-zip <core.zip> --vault-zip <heavy.zip> restores private vault archives from bun run pack:vault first
  bun run setup --sound-zip <zip-or-link>                     restores a legacy sound zip from bun run pack:sound
Options:
  --profile <real-film|minecraft|full>                        setup profile (real-film skips legacy Minecraft vault requirements)
  --real-zip <FILE>                                           real-film archive (pack:vault --part real) or Drive share link (repeatable)
  --vault-zip <FILE>                                          private vault archive or Drive share link (repeatable)
  --sound-zip <FILE>                                          legacy sound archive or Drive share link
Drive share links ("anyone with the link") work for --real-zip / --vault-zip / --sound-zip; private links explain how to download in a browser.
Optional local tools (earshot, Rhubarb, bun run media setup) are installed separately on the new machine (never copied from vault/tools/).
externalRoot (or MC_VAULT_EXTERNAL) is only for raw downloads and backups, never runtime asset junctions.
A failed step stops it; rerun after fixing it.
The dependency install has a 5-minute limit; vault downloads/builds take longer and reuse completed files on rerun.
next: bun run setup:check and bun run new-film <name> --template real-film after setup succeeds.`;

const args = cliArgs(
  HELP,
  ["--profile NAME", "--real-zip FILE", "--vault-zip FILE", "--sound-zip FILE"],
  0,
);
let profile = null;
const vaultArgs = [];
const realZips = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--profile") {
    if (profile !== null) {
      console.error("--profile may only be given once (--help for everything)");
      process.exit(2);
    }
    profile = args[++i];
  } else if (args[i] === "--real-zip") {
    realZips.push(args[++i]);
  } else {
    vaultArgs.push(args[i]);
  }
}
if (profile !== null && !PROFILES.has(profile)) {
  console.error(
    `unknown --profile ${JSON.stringify(profile)}: expected real-film, minecraft, or full (--help for everything)`,
  );
  process.exit(2);
}
if (profile === "real-film" && vaultArgs.length > 0) {
  console.error(
    "--vault-zip/--sound-zip are for --profile minecraft or --profile full; use --real-zip with --profile real-film",
  );
  process.exit(2);
}
if ((profile === null || profile === "minecraft") && realZips.length > 0) {
  console.error(
    "--real-zip requires --profile real-film or --profile full; use --vault-zip/--sound-zip for legacy minecraft setup",
  );
  process.exit(2);
}
for (const value of realZips) {
  if (/^https?:\/\//i.test(value)) continue;
  const resolved = resolve(value);
  const st = statSync(resolved, { throwIfNoEntry: false });
  if (!st) {
    console.error(`No real-film archive at ${resolved}`);
    process.exit(2);
  }
  if (!st.isFile()) {
    console.error(`Real-film archive path is not a file: ${resolved}`);
    process.exit(2);
  }
}

const hasArchiveFlags = vaultArgs.length > 0 || realZips.length > 0;
const rerunHint = `bun run setup${profile ? ` --profile ${profile}` : ""}${hasArchiveFlags ? " with the same archive flags" : ""}`;
const step = (what, argv, timeout = 3_600_000) => {
  const r = spawnSync("bun", argv, {
    cwd: ROOT,
    stdio: "inherit",
    windowsHide: true,
    timeout,
  });
  if (r.error || r.status !== 0) {
    console.error(
      `${what} failed${r.error ? `: ${r.error.message}` : ""}: fix what it says above.\nnext: ${rerunHint}`,
    );
    process.exit(r.status || 1);
  }
};

const restoreRealZips = async () => {
  if (!realZips.length) return;
  try {
    const { driveDownloadUrl, fetchVaultZip, restoreRealAssets } = await import("./sound_zip.mjs");
    for (const value of realZips) {
      const isLink = /^https?:\/\//i.test(value);
      const urlHash = isLink
        ? createHash("sha256").update(driveDownloadUrl(value)).digest("hex").slice(0, 12)
        : null;
      const zip = isLink
        ? await fetchVaultZip(value, LOCAL, {
            name: `mc-films-real-${urlHash}.zip`,
            flag: "--real-zip",
          })
        : resolve(value);
      try {
        await restoreRealAssets({ zip, local: LOCAL, external: EXTERNAL });
      } finally {
        if (isLink) {
          try {
            rmSync(zip, { force: true, maxRetries: 6, retryDelay: 50 });
          } catch {}
        }
      }
    }
  } catch (err) {
    console.error(
      `--real-zip restore failed: ${err instanceof Error ? err.message : String(err)}\nnext: ${rerunHint}`,
    );
    process.exit(1);
  }
};

const hasWorkingCommand = (name) => {
  const found = typeof Bun !== "undefined" ? Bun.which(name) : null;
  if (!found) return false;
  if (
    name === "python" &&
    process.platform === "win32" &&
    /[\\/]microsoft[\\/]windowsapps[\\/]/i.test(found)
  ) {
    return false;
  }
  const probe = spawnSync(found, ["--version"], { windowsHide: true, timeout: 8_000 });
  return !probe.error && probe.status === 0;
};

const attemptPythonRequirements = () => {
  const reqPath = join(ROOT, "scripts", "requirements.txt");
  if (!existsSync(reqPath)) return;
  const hasUv = hasWorkingCommand("uv");
  const hasPy =
    hasWorkingCommand("python") || (process.platform !== "win32" && hasWorkingCommand("python3"));
  if (!hasUv || !hasPy) return;
  const res = spawnSync("uv", ["pip", "install", "--system", "-r", "scripts/requirements.txt"], {
    cwd: ROOT,
    stdio: "inherit",
    windowsHide: true,
    timeout: 600_000,
  });
  if (res.error || res.status !== 0) {
    console.error(
      `warning: uv pip install --system -r scripts/requirements.txt exited with ${res.status ?? 1}; setup:check will report any missing Python modules.`,
    );
  }
  const venvPy = join(
    ROOT,
    ".venv",
    process.platform === "win32" ? join("Scripts", "python.exe") : join("bin", "python"),
  );
  if (existsSync(venvPy)) {
    const venvRes = spawnSync(
      "uv",
      ["pip", "install", "--python", venvPy, "-r", "scripts/requirements.txt"],
      {
        cwd: ROOT,
        stdio: "inherit",
        windowsHide: true,
        timeout: 600_000,
      },
    );
    if (venvRes.error || venvRes.status !== 0) {
      console.error(
        `warning: uv pip install --python ${venvPy} -r scripts/requirements.txt exited with ${venvRes.status ?? 1}.`,
      );
    }
  }
};

const attemptBakuSetup = () => {
  const res = spawnSync(join(ROOT, "dist/bin/mc.exe"), ["setup:baku"], {
    cwd: ROOT,
    stdio: "inherit",
    windowsHide: true,
    timeout: 600_000,
  });
  if (res.error || res.status !== 0) {
    console.error(
      `warning: optional bun run setup:baku exited with ${res.status ?? 1}${res.error ? ` (${res.error.message})` : ""}; run bun run setup:baku later to finish Baku setup.`,
    );
  }
};

const runFinalCheck = (checkProfile) => {
  const r = spawnSync("bun", ["scripts/setup_check.ts", "--profile", checkProfile], {
    cwd: ROOT,
    stdio: "inherit",
    windowsHide: true,
    timeout: 120_000,
  });
  if (r.error) {
    console.error(`bun run setup:check failed: ${r.error.message}`);
    process.exit(1);
  }
  const status = r.status ?? 1;
  if (status === 1) {
    console.log(
      `Remaining setup items are listed above; complete them and re-run bun run setup:check --profile ${checkProfile}.`,
    );
    process.exit(1);
  }
  if (status !== 0) {
    process.exit(status);
  }
};

step("bun install", ["install"], 300_000);
await restoreRealZips();

if (profile === "real-film") {
  attemptPythonRequirements();
  step("bun run setup:chrome", ["scripts/setup_chrome.ts"], 900_000);
  step("bun run setup:optics", ["scripts/setup_optics.ts"], 900_000);
  step("bun run setup:real", ["scripts/setup_real.ts", "--only", "mpfb,files,shelf"], 14_400_000);
  attemptBakuSetup();
  runFinalCheck("real-film");
  console.log(
    "Setup complete for real-film.\nBaku status: run bun run baku doctor (or bun run setup:baku to repair).\nnext: bun run setup:check --profile real-film and bun run new-film <name> --template real-film",
  );
  process.exit(0);
}
if (profile === "full") {
  attemptPythonRequirements();
  step("bun run setup:chrome", ["scripts/setup_chrome.ts"], 900_000);
  step("bun run setup:optics", ["scripts/setup_optics.ts"], 900_000);
  step("bun run setup:real", ["scripts/setup_real.ts", "--only", "mpfb,files,shelf"], 14_400_000);
  attemptBakuSetup();
}
step("bun run setup:vault", ["scripts/setup_vault.mjs", ...vaultArgs]);
const missing = (config.requiredDirectories ?? []).filter((name) => !existsSync(join(LOCAL, name)));
if (missing.length) {
  const copy = missing.filter((name) => name !== "mc-sound");
  if (copy.length)
    console.log(
      `Waiting for you: restore ${copy.join(", ")} with bun run setup --vault-zip <core.zip> (from bun run pack:vault), or copy them from the old machine into ${LOCAL} as real directories`,
    );
  if (missing.includes("mc-sound"))
    console.log(`Waiting for you: bun run setup:mc-sound builds ${join(LOCAL, "mc-sound")}`);
  console.log("Setup incomplete.\nnext: restore the missing folders, then bun run link");
  process.exit(1);
}
step("bun run link", ["scripts/link.ts"]);
if (profile === "full") {
  runFinalCheck("full");
}
console.log(
  "Setup complete. Optional local tools (earshot, Rhubarb, bun run media setup) install separately; see INSTALL.md.\nnext: bun run setup:check and bun run new-film <name> --template real-film",
);
