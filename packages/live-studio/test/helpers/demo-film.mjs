import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { STUDIO } from "../../src/film.mjs";

export const RENDER = fileURLToPath(new URL("../../render.mjs", import.meta.url));

const copyDemo = (dir) => {
  cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "node_modules"));
  symlinkSync(
    resolve(STUDIO, "../film-stage"),
    join(dir, "node_modules/film-stage"),
    process.platform === "win32" ? "junction" : "dir",
  );
};

const cleanDir = (dir) => {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 15, retryDelay: 150 });
  } catch (error) {
    if (error?.code !== "EBUSY") throw error;
  }
};

const vaultChrome = () =>
  resolve(STUDIO, "../../vault/tools/chrome-headless-shell/chrome-headless-shell.exe");

export const demoFilm = (
  t,
  {
    chrome = false,
    browser = null,
    end = null,
    conf = {},
    replaceSceneEnd = false,
    prefix = "render-cli-",
  } = {},
) => {
  const chromeBin = browser ?? (chrome ? vaultChrome() : null);
  if (chrome && (!chromeBin || !existsSync(chromeBin))) return null;
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => cleanDir(dir));
  copyDemo(dir);
  if (end != null) {
    if (replaceSceneEnd) {
      const scene = join(dir, "src/scene.ts");
      writeFileSync(
        scene,
        readFileSync(scene, "utf8").replace("const END = 16;", `const END = ${end};`),
      );
    }
    const edit = JSON.parse(readFileSync(join(dir, "src/edit.json"), "utf8"));
    writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ ...edit, end }));
  }
  const liveCfg = {
    ...(chromeBin
      ? { chrome: chromeBin === process.execPath ? process.execPath : relative(dir, chromeBin) }
      : {}),
    ...conf,
  };
  writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": liveCfg }));
  const render = (what, flags = [], env = {}, timeout = 180000) =>
    spawnSync("bun", [RENDER, what, ...flags], {
      cwd: dir,
      encoding: "utf8",
      timeout,
      env: { ...process.env, LIVE_CHROME_SWIFTSHADER: "1", ...env, LIVE_PROJECT: dir },
    });
  return { dir, render };
};
