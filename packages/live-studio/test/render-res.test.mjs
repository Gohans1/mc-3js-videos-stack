import assert from "node:assert/strict";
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
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { STUDIO } from "../src/film.mjs";

const RENDER = fileURLToPath(new URL("../render.mjs", import.meta.url));
const VAULT_CHROME = resolve(
  STUDIO,
  "../../vault/tools/chrome-headless-shell/chrome-headless-shell.exe",
);

const cleanDir = (dir) => {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 15, retryDelay: 150 });
  } catch (error) {
    if (error?.code !== "EBUSY") throw error;
  }
};

const makeFilm = (t, { conf = {}, browser = VAULT_CHROME } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "render-res-"));
  t.after(() => cleanDir(dir));
  cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "node_modules"));
  symlinkSync(
    resolve(STUDIO, "../film-stage"),
    join(dir, "node_modules/film-stage"),
    process.platform === "win32" ? "junction" : "dir",
  );
  const scene = join(dir, "src/scene.ts");
  writeFileSync(scene, readFileSync(scene, "utf8").replace("const END = 16;", "const END = 1;"));
  const edit = JSON.parse(readFileSync(join(dir, "src/edit.json"), "utf8"));
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ ...edit, end: 1 }));
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      "live-studio": {
        chrome: browser === process.execPath ? process.execPath : relative(dir, browser),
        ...conf,
      },
    }),
  );
  const render = (what, flags = []) =>
    spawnSync("bun", [RENDER, what, ...flags], {
      cwd: dir,
      encoding: "utf8",
      timeout: 60000,
      env: { ...process.env, LIVE_CHROME_SWIFTSHADER: "1", LIVE_PROJECT: dir },
    });
  return { dir, render };
};

const moovHasElst = (mp4Path) => {
  const buf = readFileSync(mp4Path);
  const walk = (slice, inside) => {
    let at = 0;
    while (at + 8 <= slice.length) {
      let size = slice.readUInt32BE(at);
      const kind = slice.subarray(at + 4, at + 8).toString("latin1");
      let head = 8;
      if (size === 1) {
        if (at + 16 > slice.length) return false;
        size = Number(slice.readBigUInt64BE(at + 8));
        head = 16;
      } else if (size === 0) {
        size = slice.length - at;
      }
      if (size < head || at + size > slice.length) return false;
      const body = slice.subarray(at + head, at + size);
      if (kind === "elst") return true;
      if (
        (inside === "root" && kind === "moov") ||
        (inside === "moov" && kind === "trak") ||
        (inside === "trak" && kind === "edts")
      ) {
        if (walk(body, kind)) return true;
      }
      at += size;
    }
    return false;
  };
  return walk(buf, "root");
};

const pngSize = (pngPath) => {
  const buf = readFileSync(pngPath);
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
};

const mp4Size = (mp4Path) => {
  const out = spawnSync(
    "ffprobe",
    ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "json", mp4Path],
    { encoding: "utf8" },
  );
  assert.equal(out.status, 0, out.stderr);
  const { width, height } = JSON.parse(out.stdout).streams[0];
  return [width, height];
};

test(
  "9:16 Shorts default to 1440p, honor live-studio.renderRes and CLI --res precedence, and reject invalid renderRes or prototype keys",
  { timeout: 90_000 },
  (t) => {
    const badFilm = makeFilm(t, { conf: { renderRes: 720 }, browser: process.execPath });
    const bad = badFilm.render("poster", ["--at", "1"]);
    assert.equal(bad.status, 2, bad.stdout + bad.stderr);
    assert.match(bad.stderr, /live-studio\.renderRes must be 1080, 1440 or 2160/);

    const protoFilm = makeFilm(t, { browser: process.execPath });
    const protoRes = protoFilm.render("poster", ["--at", "1", "--res", "toString"]);
    assert.equal(protoRes.status, 2, protoRes.stdout + protoRes.stderr);
    assert.match(protoRes.stderr, /--res is 1440 \(the default\), 2160 or 1080/);

    if (!existsSync(VAULT_CHROME)) return t.skip("no headless Chrome in the vault");

    const shorts = makeFilm(t, { conf: { ratio: "9:16" } });
    const defPoster = shorts.render("poster", ["--at", "1", "--samples", "2"]);
    assert.equal(defPoster.status, 0, defPoster.stdout + defPoster.stderr);
    assert.match(defPoster.stdout, /wrote renders\/poster_1s\.png \(1440x2560, 2 sub-frames\)/);
    assert.deepEqual(pngSize(join(shorts.dir, "renders/poster_1s.png")), [1440, 2560]);

    const shorts1080 = makeFilm(t, { conf: { ratio: "9:16", renderRes: 1080 } });
    const cfgPoster = shorts1080.render("poster", ["--at", "1", "--samples", "1"]);
    assert.equal(cfgPoster.status, 0, cfgPoster.stdout + cfgPoster.stderr);
    assert.match(cfgPoster.stdout, /wrote renders\/poster_1s\.png \(1080x1920, 1 sub-frames\)/);
    assert.deepEqual(pngSize(join(shorts1080.dir, "renders/poster_1s.png")), [1080, 1920]);

    const cliOverride = shorts1080.render("poster", ["--at", "1", "--res", "1440", "--samples", "1"]);
    assert.equal(cliOverride.status, 0, cliOverride.stdout + cliOverride.stderr);
    assert.match(cliOverride.stdout, /wrote renders\/poster_1s\.png \(1440x2560, 1 sub-frames\)/);
    assert.deepEqual(pngSize(join(shorts1080.dir, "renders/poster_1s.png")), [1440, 2560]);

    const fin = shorts1080.render("final", ["--samples", "2"]);
    assert.equal(fin.status, 0, fin.stdout + fin.stderr);
    assert.match(fin.stdout, /joined renders\/final_video\.mp4 \(1080x1920, 2 sub-frames a frame\)/);
    const finPath = join(shorts1080.dir, "renders/final_video.mp4");
    assert.deepEqual(mp4Size(finPath), [1080, 1920]);
    assert.equal(moovHasElst(finPath), false);
  },
);
