import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { isPidAlive } from "../../src/gpu-lock.mjs";

const MARK = ".render-bench-home";
const CLAIM = "_rb.pid";

export const assertBenchHome = (home) => {
  const dir = resolve(home);
  for (let at = dir; ; at = dirname(at)) {
    if (existsSync(join(at, ".git")))
      throw new Error(
        `the bench home ${dir} is in a git checkout (${at}): the bench deletes files in its home, so pick a folder outside every checkout (--home)`,
      );
    if (at === dirname(at)) break;
  }
  if (existsSync(join(dir, "packages")))
    throw new Error(`the bench home ${dir} has packages/, like a checkout: pick an empty folder (--home)`);
  if (existsSync(join(dir, MARK))) return dir;
  if (existsSync(dir) && readdirSync(dir).length)
    throw new Error(`the bench home ${dir} holds other files and no ${MARK}: pick an empty folder (--home)`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, MARK), "render-bench deletes files in this folder\n");
  return dir;
};

export const claimFolder = (dir) => {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, CLAIM);
  const release = () => {
    process.off("exit", release);
    rmSync(file, { force: true });
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(file, String(process.pid), { flag: "wx" });
      process.on("exit", release);
      return release;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const owner = Number(readFileSync(file, "utf8"));
      if (isPidAlive(owner)) break;
      rmSync(file, { force: true });
    }
  }
  throw new Error(`another render-bench is using ${dir} (see ${file}): wait for it to end`);
};
