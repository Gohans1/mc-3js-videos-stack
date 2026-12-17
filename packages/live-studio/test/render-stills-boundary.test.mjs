import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { STUDIO } from "../src/film.mjs";

const RENDER = fileURLToPath(new URL("../render.mjs", import.meta.url));
const VAULT_CHROME = resolve(
  STUDIO,
  "../../vault/tools/chrome-headless-shell/chrome-headless-shell.exe",
);

const makeFilm = (t, end) => {
  if (!existsSync(VAULT_CHROME)) return null;
  const dir = mkdtempSync(join(tmpdir(), "render-boundary-"));
  t.after(() => {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 15, retryDelay: 150 });
    } catch (error) {
      if (error?.code !== "EBUSY") throw error;
    }
  });
  cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "node_modules"));
  symlinkSync(
    resolve(STUDIO, "../film-stage"),
    join(dir, "node_modules/film-stage"),
    process.platform === "win32" ? "junction" : "dir",
  );
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end }));
  writeFileSync(
    join(dir, "src/scene.ts"),
    `export const DURATION = ${end}, SHOTS_OUT = [];
export function buildScene(canvas, W, H) {
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext("2d");
  return () => { g.fillStyle = "#2244aa"; g.fillRect(0, 0, W, H); };
}`,
  );
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ "live-studio": { chrome: relative(dir, VAULT_CHROME) } }),
  );
  const render = (what, flags = []) =>
    spawnSync("bun", [RENDER, what, ...flags], {
      cwd: dir,
      encoding: "utf8",
      timeout: 60_000,
      env: { ...process.env, LIVE_CHROME_SWIFTSHADER: "1", LIVE_PROJECT: dir },
    });
  return { dir, render };
};

test(
  "render stills accepts timestamps in the final half-frame and first render clip mentions mix in next",
  { timeout: 60_000 },
  (t) => {
    const film = makeFilm(t, 1.395);
    if (!film) return t.skip("no headless Chrome in the vault (bun run setup:vault)");

    const ok = film.render("stills", ["--at", "1.39"]);
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    assert.ok(existsSync(join(film.dir, "renders/still_1.39s.jpg")));

    const clamped = film.render("stills", ["--at", "1.4"]);
    assert.equal(clamped.status, 0, clamped.stdout + clamped.stderr);
    assert.ok(existsSync(join(film.dir, "renders/still_1.395s.jpg")));

    const past = film.render("stills", ["--at", "1.46"]);
    assert.equal(past.status, 2, past.stdout + past.stderr);
    assert.match(past.stderr, /--at 1\.46 is past the film's end/);

    const clip = film.render("clip");
    assert.equal(clip.status, 0, clip.stdout + clip.stderr);
    assert.match(clip.stdout, /next:.*bun run mix renders\/draft_video\.mp4/);
  },
);
