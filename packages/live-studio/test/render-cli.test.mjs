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
import { stripVTControlCharacters } from "node:util";

import { STUDIO } from "../src/film.mjs";

const RENDER = fileURLToPath(new URL("../render.mjs", import.meta.url));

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

const findBrowser = () =>
  [
    process.env.CHROME,
    resolve(STUDIO, "../../vault/tools/chrome-headless-shell/chrome-headless-shell.exe"),
    String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`,
    String.raw`C:\Program Files (x86)\Google\Chrome\Application\chrome.exe`,
  ]
    .filter(Boolean)
    .find((p) => existsSync(p)) ?? null;

const vaultChrome = () =>
  resolve(STUDIO, "../../vault/tools/chrome-headless-shell/chrome-headless-shell.exe");

const demoFilm = (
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

const sampleRgb = (imagePath, { center = false } = {}) => {
  let w = 0,
    h = 0,
    crop = "crop=1:1:0:0";
  if (center) {
    const probe = spawnSync(
      "ffprobe",
      ["-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", imagePath],
      { encoding: "utf8", timeout: 10000 },
    );
    assert.equal(probe.status, 0, probe.stderr);
    [w, h] = probe.stdout.trim().split(",").map(Number);
    crop = `crop=1:1:${Math.floor(w / 2)}:${Math.floor((h - 40) / 2)}`;
  }
  const px = spawnSync(
    "ffmpeg",
    ["-v", "error", "-i", imagePath, "-vf", `format=rgb24,${crop}`, "-f", "rawvideo", "-"],
    { timeout: 10000 },
  );
  assert.equal(px.status, 0, px.stderr?.toString());
  return { w, h, rgb: [px.stdout[0], px.stdout[1], px.stdout[2]] };
};

test("render CLI validates --at, --check, --span, --crop, --compare, --entry, --list, --res, --ref, repeatable flags, and outside-film before building", (t) => {
  const empty = mkdtempSync(join(tmpdir(), "render-empty-"));
  t.after(() => rmSync(empty, { recursive: true, force: true }));
  const outside = spawnSync("bun", [RENDER, "stills"], {
    cwd: empty,
    encoding: "utf8",
    timeout: 20000,
    env: { ...process.env, LIVE_PROJECT: empty },
  });
  assert.equal(outside.status, 2, outside.stdout + outside.stderr);
  assert.match(outside.stderr, /cd films\/<name> first/);

  const film = demoFilm(t, { end: 10, browser: process.execPath });
  mkdirSync(join(film.dir, "lab"));
  writeFileSync(join(film.dir, "lab/page.ts"), "");
  mkdirSync(join(film.dir, "references"));
  writeFileSync(join(film.dir, "references/ref.mp4"), "");

  const refused = (what, flags, pattern, checkNoBuild = false) => {
    const out = film.render(what, flags, {}, 20000);
    assert.equal(out.status, 2, out.stdout + out.stderr);
    assert.match(out.stderr, pattern);
    if (checkNoBuild) assert.doesNotMatch(out.stdout + out.stderr, /build/i);
    return out;
  };

  for (const [what, flags, pat, noBuild] of [
    ["stills", ["--at", "4,99"], /--at 99 is past the film's end: it runs 0-10\.00 s heard/, true],
    ["stills", ["--at", "10.06"], /--at 10\.06 is past the film's end/],
    ["clip", ["--chunks", "3"], /--chunks 3 is past the film's end: it has chunks 0-0/],
    [
      "stills",
      ["--at", "4", "--check", "motion:cam,6,5"],
      /--check motion:cam,6,5: from 6 must come before to 5/,
    ],
    [
      "stills",
      ["--at", "4", "--check", "motion:cam,-1,2"],
      /--check motion:cam,-1,2: from -1 is before the film starts \(0\)/,
    ],
    ["stills", ["--at", "0:04", "--check", "motion:cam,0:06,0:05"], /from 6 must come before to 5/],
    [
      "stills",
      ["--at", "4", "--check", "motion:cam,1,2,3"],
      /--check motion:cam,1,2,3: motion takes 3 values, <target>,<from s>,<to s>; got 4/,
    ],
    ["stills", ["--check", "order:10.01,10.04"], /order.*starts at or after the film's end/],
    ["stills", ["--span", "1,2"], /--span is for render clip/],
    [
      "clip",
      ["--span", "1,2", "--chunks", "0"],
      /--span and --chunks each pick what to draw: one at a time/,
    ],
    ["clip", ["--span", "4,2"], /--span takes two heard seconds, the first before the second/],
    [
      "clip",
      ["--span", "9.99,10.04"],
      /--span 9\.99,10\.04 starts after the film's last frame \(9\.97 s\)/,
      true,
    ],
    ["final", ["--span", "9.99,10.04"], /starts after the film's last frame/, true],
    ["clip", ["--check", "motion:cam,1,2"], /--check goes with render stills/],
    ["clip", ["--check-pops"], /--check-pops is for render final/],
    ["captions", ["--at", "4"], /--at does nothing for render captions/],
    ["captions", ["--samples", "8"], /--samples does nothing for render captions/],
    ["final", ["--check", "motion:cam,1,2"], /--check goes with render stills/],
    [
      "stills",
      ["--check", "motion:cam,1,2", "--samples", "8"],
      /--samples blurs stills, and a --check run without --at draws none/,
    ],
    ["final", ["--entry", "lab/page.ts"], /render final uses the film's scene/],
    [
      "stills",
      ["--entry", "lab/page.ts", "--at", "1", "--samples", "8"],
      /an --entry page draws its own pictures/,
    ],
    ["poster", [], /poster takes --at <s>, the heard second to draw/],
    ["poster", ["--at", "1", "--list"], /--list draws over drafts only/],
    ["poster", ["--at", "1", "--res", "720"], /--res is 1440 \(the default\), 2160 or 1080/],
    ["stills", ["--crop", "0.8,0,0.5,0.5"], /--crop:.*0\.\.1/],
    ["clip", ["--crop", "0.25,0.25,0.5,0.5"], /--crop is for render stills or poster/],
    ["--compare", ["clip"], /--compare is for render stills or poster/],
    ["stills", ["--entry", "lab"], /--entry lab is no file in the film/],
    [
      "stills",
      ["--ref", "references/missing.mp4"],
      /--ref references\/missing\.mp4 is no file in the film/,
    ],
    ["clip", ["--ref", "references/ref.mp4"], /--ref goes with stills or poster/],
    [
      "stills",
      ["--ref", "references/ref.mp4", "--crop", "0,0,1,1"],
      /--ref and --crop draw another picture/,
    ],
    ["stills", ["--ref", "references/ref.mp4", "--list"], /--ref and --list draw another picture/],
    ["stills", ["--ref-region", "0,0,0.5,0.5"], /--ref-region goes with --ref <reference video>/],
    ["poster", ["--at", "1", "--keep"], /--keep is for render stills/],
    ["clip", ["--keep"], /--keep is for render stills/],
    ["stills", ["--inspect", "0,1,2,0,0,0,50,0.1,99"], /--inspect takes 7 or 8 numbers/],
    ["stills", ["--check", "probe:a,,2"], /probe filter cannot be empty/],
    ["stills", ["--no-bake", "--check", "text; lighting:0,1"], /--no-bake .*--check lighting/],
    ["stills", ["--no-bake", "--check", "text"], /--no-bake .*--check text/],
    ["stills", ["--no-bake", "--false-color"], /--no-bake .*--false-color/],
  ]) {
    refused(what, flags, pat, Boolean(noBuild));
  }

  const alone = film.render("captions", [], {}, 20000);
  assert.equal(alone.status, 0, alone.stdout + alone.stderr);
  assert.match(alone.stdout.trim().split(/\r?\n/).at(-1), /^next: /);

  const deadChrome = film.render("stills", ["--at", "1"], {}, 20000);
  assert.equal(deadChrome.status, 1, deadChrome.stdout + deadChrome.stderr);
  assert.match(deadChrome.stderr, /ERROR Chrome exited/);
  assert.match(deadChrome.stdout.trim().split(/\r?\n/).at(-1), /^next: /);

  const badCheck = refused(
    "stills",
    ["--at", "1", "--at", "2", "--check", "probe:a,b,1", "--check", "motion:cam,bad,2"],
    /--check motion:cam,bad,2/,
  );
  assert.doesNotMatch(badCheck.stderr, /given twice/);
  const viewsAndRef = refused(
    "stills",
    [
      "--views",
      "a:0,1,2,0,0,0,50,0.1",
      "--views",
      "b:1,1,2,0,0,0,50",
      "--ref",
      "references/ref.mp4",
      "--crop",
      "0,0,1,1",
    ],
    /--ref and --crop/,
  );
  assert.doesNotMatch(viewsAndRef.stderr, /--views is given twice/);
  const inspectAndRef = refused(
    "stills",
    ["--inspect", "0,1,2,0,0,0,50,0.2", "--ref", "references/ref.mp4", "--list"],
    /--ref and --list/,
  );
  assert.doesNotMatch(inspectAndRef.stderr, /--ref and --inspect/);
});

test("build error is named by file and line without colour codes, leaving existing renders intact", (t) => {
  const film = demoFilm(t, { chrome: true });
  if (!film) return t.skip("no headless Chrome in the vault (bun run setup:vault)");
  const scene = join(film.dir, "src/scene.ts");
  writeFileSync(scene, `${readFileSync(scene, "utf8")}\nconst twice = 1;\nconst twice = 2;\n`);
  mkdirSync(join(film.dir, "renders"), { recursive: true });
  writeFileSync(join(film.dir, "renders/still_1s.jpg"), "previous-still");
  writeFileSync(join(film.dir, "renders/vs_still_1s.jpg"), "previous-vs-still");
  const out = film.render("stills", ["--at", "1"], {}, 60000);
  const said = out.stdout + out.stderr;
  assert.equal(out.status, 1, said);
  assert.match(out.stderr, /src\/scene\.ts:\d+:\d+: Identifier `twice` has already been declared/);
  assert.match(out.stderr, /the film's code does not build: fix it, then bun run render again/);
  assert.equal(stripVTControlCharacters(said), said);
  assert.doesNotMatch(said, /node_modules|rolldown/);
  assert.equal(readFileSync(join(film.dir, "renders/still_1s.jpg"), "utf8"), "previous-still");
  assert.equal(
    readFileSync(join(film.dir, "renders/vs_still_1s.jpg"), "utf8"),
    "previous-vs-still",
  );
});

test("render clip reports the chunk and frame range when encoding fails", (t) => {
  const film = demoFilm(t, { chrome: true });
  if (!film) return t.skip("no headless Chrome in the vault (bun run setup:vault)");
  writeFileSync(
    join(film.dir, "src/scene.ts"),
    `export const DURATION = 1, SHOTS_OUT = [{ t: 0 }];
VideoEncoder.prototype.encode = () => { throw new Error("test encoder fault"); };
export function buildScene(canvas, width, height) { const ctx = canvas.getContext("2d"); return () => ctx.fillRect(0, 0, width, height); }`,
  );
  writeFileSync(join(film.dir, "src/edit.json"), '{"end":1}');
  const out = film.render("clip", ["--chunks", "0", "--fresh-cache"], {}, 25000);
  assert.equal(out.status, 1, out.stdout + out.stderr);
  assert.match(out.stderr, /ERROR chunk 0 \(frames 0-\d+, 0\.00s-/);
  assert.match(out.stderr, /test encoder fault/);
  assert.match(out.stderr, /src\/scene\.ts:2:\d+/);
});

test("stills check finding keeps failure exit and deadline stops unresponsive scenes cleanly", (t) => {
  const film = demoFilm(t, { chrome: true });
  if (!film) return t.skip("no headless Chrome in the vault (bun run setup:vault)");
  writeFileSync(join(film.dir, "src/edit.json"), '{"end":3}');
  writeFileSync(
    join(film.dir, "src/scene.ts"),
    `export const DURATION = 3, SHOTS_OUT = [{ t: 0 }];
export function buildScene(canvas, width, height) {
  const ctx = canvas.getContext("2d"), draw = () => ctx.fillRect(0, 0, width, height);
  draw.checks = { fault: () => ["ERROR fault: fixture diagnostic finding"], later: () => ["the second check ran"] };
  return draw;
}`,
  );
  const stills = film.render(
    "stills",
    ["--at", "1,2", "--check", "fault", "--check", "later"],
    {},
    20000,
  );
  assert.equal(stills.status, 1, stills.stdout + stills.stderr);
  assert.match(stills.stderr, /ERROR fault: fixture diagnostic finding/);
  assert.match(stills.stdout, /the second check ran/);
  for (const s of [1, 2])
    assert.deepEqual(
      [...readFileSync(join(film.dir, `renders/still_${s}s.jpg`)).subarray(0, 2)],
      [0xff, 0xd8],
    );

  writeFileSync(join(film.dir, "src/edit.json"), '{"end":1}');
  writeFileSync(
    join(film.dir, "src/scene.ts"),
    "export const DURATION = 1, SHOTS_OUT = [{ t: 0 }]; export const buildScene = () => new Promise(() => {});",
  );
  mkdirSync(join(film.dir, "renders"), { recursive: true });
  const draft = join(film.dir, "renders/draft_video.mp4");
  writeFileSync(draft, "previous draft");
  const timedOut = film.render("clip", ["--minutes", "0.05"], {}, 25000);
  assert.equal(timedOut.status, 1, timedOut.stdout + timedOut.stderr);
  assert.match(timedOut.stderr, /render reached the --minutes 0\.05 deadline/);
  assert.equal(readFileSync(draft, "utf8"), "previous draft");
});

test(
  "render final checks pops only when explicitly requested and honors --accept-pops",
  { timeout: 340_000 },
  (t) => {
    const film = demoFilm(t, { chrome: true });
    if (!film) return t.skip("no headless Chrome in the vault (bun run setup:vault)");
    writeFileSync(join(film.dir, "src/edit.json"), '{"end":1}');
    const sceneFile = join(film.dir, "src/scene.ts");
    const sceneSource = `import * as THREE from "three";
export const DURATION = 1, SHOTS_OUT = [{ t: 0 }];
VideoEncoder.prototype.encode = () => { throw new Error("test final reached encoder"); };
export function buildScene(canvas, width, height, draft) {
  const ctx = canvas.getContext("2d"), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(60, width / height, 0.1, 100);
  camera.position.z = 5;
  const actor = new THREE.Group();
  actor.name = "steve";
  actor.soleNow = (_, out) => out.copy(actor.position);
  scene.add(actor);
  const draw = (t) => { actor.rotation.y = !draft && t >= 0.5 ? Math.PI : 0; ctx.fillRect(0, 0, width, height); };
  draw.tools = { scene, camera };
  draw.checks = { pops: () => ["film-defined check would incorrectly bypass final preflight"] };
  return draw;
}`;
    writeFileSync(sceneFile, sceneSource);
    const runFinal = (...flags) =>
      film.render(
        "final",
        ["--chunks", "0", "--samples", "1", "--res", "1080", "--fresh-cache", ...flags],
        {},
        160000,
      );
    const normal = runFinal();
    assert.match(normal.stderr, /test final reached encoder/);
    assert.doesNotMatch(normal.stdout + normal.stderr, /checking the whole film|POP 0\.50/);
    assert.equal(existsSync(join(film.dir, "renders/pops.json")), false);

    const out = runFinal("--check-pops");
    const log = out.stdout + out.stderr;
    assert.equal(out.status, 1, log || out.error?.message);
    assert.match(log, /POP 0\.50 steve: root rotation 180°/);
    assert.doesNotMatch(
      log,
      /test final reached encoder|film-defined check would incorrectly bypass/,
    );
    assert.equal(existsSync(join(film.dir, "renders/final_video.mp4")), false);

    const accepted = runFinal("--accept-pops");
    assert.match(accepted.stdout, /ACCEPTED pops/);
    assert.match(accepted.stderr, /test final reached encoder/);

    writeFileSync(join(film.dir, "src/edit.json"), '{"end":1.02}');
    writeFileSync(
      sceneFile,
      sceneSource
        .replace("DURATION = 1,", "DURATION = 1.02,")
        .replace("!draft && t >= 0.5", "t >= 1"),
    );
    const clean = runFinal("--check-pops");
    assert.match(clean.stdout, /no pops, no planted sole sliding/);
    assert.match(clean.stderr, /test final reached encoder/);
  },
);

test("render poster draws PNG at requested size, keeps draft stills, and render final names captions for upload", (t) => {
  const film = demoFilm(t, { chrome: true, end: 1, replaceSceneEnd: true });
  if (!film) return t.skip("no headless Chrome in the vault (bun run setup:vault)");
  mkdirSync(join(film.dir, "renders"));
  writeFileSync(join(film.dir, "renders/still_4s.jpg"), "");
  const poster = film.render("poster", ["--at", "1", "--res", "1080", "--samples", "2"]);
  assert.equal(poster.status, 0, poster.stdout + poster.stderr);
  assert.match(poster.stdout, /wrote renders\/poster_1s\.png \(1920x1080, 2 sub-frames\)/);
  const probe = spawnSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "stream=codec_name,width,height",
      "-of",
      "csv=p=0",
      join(film.dir, "renders/poster_1s.png"),
    ],
    { encoding: "utf8" },
  );
  assert.equal(probe.stdout.trim(), "png,1920,1080");
  assert.ok(existsSync(join(film.dir, "renders/still_4s.jpg")));

  const fin = film.render("final", ["--res", "1080", "--samples", "1"]);
  assert.equal(fin.status, 0, fin.stdout + fin.stderr);
  assert.ok(existsSync(join(film.dir, "renders/final_video.srt")), fin.stdout);
  assert.ok(!existsSync(join(film.dir, "renders/draft_video.srt")));
});

test("a clip caches chunks only while used public assets and OpenFilm resources stay unchanged", async (t) => {
  const film = demoFilm(t, { chrome: true, end: 0.1, replaceSceneEnd: true });
  if (!film) return t.skip("no headless Chrome in the vault (bun run setup:vault)");
  const assets = join(film.dir, "assets/public");
  mkdirSync(assets, { recursive: true });
  writeFileSync(join(assets, "picked.zip"), "#ff0000");
  writeFileSync(
    join(film.dir, "src/scene.ts"),
    `export const DURATION = 0.1, SHOTS_OUT = [];
export async function buildScene(canvas) {
  const color = await (await fetch('/picked.zip')).text();
  const ctx = canvas.getContext('2d');
  return () => { ctx.fillStyle = color; ctx.fillRect(0, 0, canvas.width, canvas.height); };
}`,
  );
  assert.match(film.render("clip").stdout, /chunk 0: \d+ frames/);
  writeFileSync(join(assets, "unused.png"), "not drawn");
  assert.match(film.render("clip").stdout, /chunk 0: unchanged since rendered, kept/);

  const { staleVideo } = await import("../src/stale.mjs");
  writeFileSync(join(assets, "picked.zip"), "#0000ff");
  assert.equal(staleVideo(film.dir, "renders/draft_video.mp4")?.file, "assets/public/picked.zip");
  assert.match(film.render("clip").stdout, /chunk 0: \d+ frames/);
  assert.equal(staleVideo(film.dir, "renders/draft_video.mp4"), null);

  const env = { MC_VAULT_ROOT: join(film.dir, "vault") };
  const resource = join(env.MC_VAULT_ROOT, "openfilm/library/color.json");
  mkdirSync(join(env.MC_VAULT_ROOT, "openfilm/library"), { recursive: true });
  writeFileSync(resource, '"#ff0000"');
  writeFileSync(
    join(film.dir, "src/scene.ts"),
    `export const DURATION = 0.1, SHOTS_OUT = [];
export async function buildScene(canvas) {
  const color = await (await fetch('/_openfilm/library/color.json')).json();
  const ctx = canvas.getContext('2d');
  return () => { ctx.fillStyle = color; ctx.fillRect(0, 0, canvas.width, canvas.height); };
}`,
  );
  assert.equal(film.render("clip", [], env).status, 0);
  writeFileSync(resource, '"#0000ff"');
  const stale = spawnSync(
    "bun",
    [
      fileURLToPath(new URL("../src/stale.mjs", import.meta.url)),
      "renders/draft_video.mp4",
      "--json",
    ],
    {
      cwd: film.dir,
      env: { ...process.env, ...env, LIVE_PROJECT: film.dir },
      encoding: "utf8",
      timeout: 5000,
    },
  );
  assert.equal(stale.status, 0, stale.stdout + stale.stderr);
  assert.equal(JSON.parse(stale.stdout).stale?.file, "vault/openfilm/library/color.json");
  assert.match(film.render("clip", [], env).stdout, /chunk 0: \d+ frames/);
});

test(
  "a --chunks run that joins a chunk drawn before a narration move still says the video is stale",
  { timeout: 120000 },
  async (t) => {
    const film = demoFilm(t, {
      chrome: true,
      end: 31,
      replaceSceneEnd: true,
      conf: { soundTimeline: "src/timeline/audio.json" },
    });
    if (!film) return t.skip("no headless Chrome in the vault (bun run setup:vault)");
    writeFileSync(
      join(film.dir, "src/scene.ts"),
      `import * as THREE from "three";
import sound from "./timeline/audio.json";
globalThis.filmSound = sound;
export const DURATION = 31, SHOTS_OUT = [];
export const buildScene = (canvas: HTMLCanvasElement, W: number, H: number) => {
  const renderer = new THREE.WebGLRenderer({ canvas });
  renderer.setSize(W, H, false);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 100);
  return () => renderer.render(scene, camera);
};`,
    );
    mkdirSync(join(film.dir, "src/timeline"));
    const audio = (at) =>
      writeFileSync(
        join(film.dir, "src/timeline/audio.json"),
        JSON.stringify({ narration: "voice", sfx: [{ name: "voice", at, start: 0, length: 2 }] }),
      );
    const { staleVideo } = await import("../src/stale.mjs");
    audio(1);
    const span = film.render("clip", ["--span", "0.12,0.8", "--json"]);
    assert.equal(span.status, 0, span.stdout + span.stderr);
    const file = "renders/span_0.13-0.8.mp4";
    assert.deepEqual(JSON.parse(span.stdout), { path: file, span: [4 / 30, 0.8] });
    assert.ok(span.stderr.includes(`bun run sheet ${file} overview`));
    assert.equal(staleVideo(film.dir, file), null);
    audio(1.4);
    assert.match(staleVideo(film.dir, file)?.message, /narration clips moved/);
    audio(1);
    assert.equal(film.render("clip").status, 0);
    const { renderCuts } = await import("../src/video.mjs");
    assert.equal(renderCuts(film.dir, "renders/draft_video.mp4").status, "bound");
    audio(30.2);
    const part = film.render("clip", ["--chunks", "0"]);
    assert.equal(part.status, 0, part.stdout + part.stderr);
    assert.match(part.stdout, /chunk 1 was drawn before the film's last change/);
    assert.equal(renderCuts(film.dir, "renders/draft_video.mp4").status, "bound");
    assert.match(
      staleVideo(film.dir, join(film.dir, "renders/draft_video.mp4"))?.message ?? "fresh",
      /narration clips moved/,
    );
  },
);

test("--check motion:cam, seen/touch hooks, and Freeze FOV snap attribution", (t) => {
  const film = demoFilm(t, { chrome: true, end: 1, replaceSceneEnd: true });
  if (!film) return t.skip("no headless Chrome in the vault (bun run setup:vault)");
  const scene = join(film.dir, "src/scene.ts");
  writeFileSync(
    scene,
    `import * as THREE from "three";
export const DURATION = 1, SHOTS_OUT = [];
export const buildScene = (canvas: HTMLCanvasElement, W: number, H: number) => {
  const renderer = new THREE.WebGLRenderer({ canvas });
  renderer.setSize(W, H, false);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 100);
  camera.position.set(0, 1, 3);
  return Object.assign((t: number) => { camera.position.x = t; renderer.render(scene, camera); }, { tools: { scene, camera } });
};`,
  );
  assert.equal(film.render("stills", ["--check", "motion:cam,0,0.4"]).status, 0);

  writeFileSync(
    scene,
    `import * as THREE from "three";
export const DURATION = 1, SHOTS_OUT = [];
export const buildScene = (canvas: HTMLCanvasElement, W: number, H: number) => {
  const renderer = new THREE.WebGLRenderer({ canvas });
  renderer.setSize(W, H, false);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 100);
  return () => renderer.render(scene, camera);
};`,
  );
  for (const kind of ["seen", "touch"]) {
    const out = film.render("stills", ["--check", `${kind}:hero,0,0.4`]);
    assert.equal(out.status, 1);
    assert.match(
      out.stderr,
      new RegExp(`ERROR --check ${kind} requires draw\\.tools\\.scene and draw\\.tools\\.camera`),
    );
    assert.doesNotMatch(out.stderr, /TypeError/);
  }
});

test("--check motion:cam attributes the active camera FOV snap during Freeze to the output-clock key", (t) => {
  const film = demoFilm(t, {
    chrome: true,
    end: 4,
    replaceSceneEnd: true,
    conf: { camTimeline: "src/cam.json", timingTimeline: "src/timing.json" },
  });
  if (!film) return t.skip("no headless Chrome in the vault (bun run setup:vault)");
  writeFileSync(
    join(film.dir, "src/timing.json"),
    JSON.stringify({ freezes: [{ at: 0.5, duration: 2 }] }),
  );
  writeFileSync(
    join(film.dir, "src/cam.json"),
    JSON.stringify([0, 0.75, 1.25, 2.25, 4].map((t) => ({ t, p: [0, 1, 3], l: [0, 1, 0] }))),
  );
  writeFileSync(
    join(film.dir, "src/scene.ts"),
    `import * as THREE from "three";
export const DURATION = 4, SHOTS_OUT = [{ t: 0, cameraClock: "output" }];
export function buildScene(canvas, W, H) {
  const renderer = new THREE.WebGLRenderer({ canvas });
  renderer.setSize(W, H, false);
  const scene = new THREE.Scene(), start = new THREE.PerspectiveCamera(70, W / H, 0.1, 100), shot = new THREE.PerspectiveCamera(60, W / H, 0.1, 100);
  let camera = start;
  shot.position.set(0, 1, 3);
  return Object.assign((world, clocks) => {
    camera = clocks.camera >= 1 ? shot : start;
    if (camera === shot) camera.fov = clocks.camera >= 1.5 ? 30 : 60;
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  }, { tools: { scene, get camera() { return camera; } } });
}`,
  );
  const result = film.render("stills", ["--check", "motion:cam,2,2.4"], {}, 30000);
  const output = result.stdout + result.stderr;
  assert.equal(result.status, 0, output);
  assert.match(output, /POP 2\.25: field of view jumps 30\.0.*cam keys \[2->3\] row 2/);
  assert.ok(existsSync(join(film.dir, "renders/motion_cam_2-2.4_turn.jpg")));
}, 30000);

test("--check order awaits custom frames, writes evidence for state leaks and leaves the film's video alone", (t) => {
  const film = demoFilm(t, { chrome: true, end: 1, replaceSceneEnd: true });
  assert.ok(film, "headless Chrome is required for order verification");
  const scene = join(film.dir, "src/scene.ts");
  const source = (
    stateful,
  ) => `export const DURATION = 1, SHOTS_OUT = [{t:0},{t:0.5,transition:{fx:'of:transitions/dissolve',len:0.2}}];
export function buildScene(canvas, W, H) {
  canvas.width=W; canvas.height=H; const ctx=canvas.getContext('2d'); let n=0;
  return Object.assign(() => { throw Error('sync draw must not replace renderFrame'); }, {
    async renderFrame(t) { await new Promise(r=>setTimeout(r,1)); ctx.fillStyle='rgb('+(${stateful ? "++n * 7" : "Math.round(t * 200)"})+',0,0)'; ctx.fillRect(0,0,W,H); }
  });
}`;
  writeFileSync(scene, source(false));
  const pass = film.render("stills", ["--check", "order:0:00,0:00.8"]);
  assert.equal(pass.status, 0, pass.stdout + pass.stderr);
  const file = join(film.dir, "renders/order.json");
  const report = JSON.parse(readFileSync(file, "utf8"));
  assert.ok(
    report.times.includes(0.5) &&
      report.failures.length === 0 &&
      report.times.every((s) => s >= 0 && s < 0.8),
  );
  assert.ok(!existsSync(join(film.dir, "renders/draft_video.mp4")));

  writeFileSync(scene, source(true));
  const fail = film.render("stills", ["--check", "order:0,0.8"]);
  assert.equal(fail.status, 1, fail.stdout + fail.stderr);
  assert.match(fail.stderr, /ERROR order:.*depend on draw order/);
  const bad = JSON.parse(readFileSync(file, "utf8"));
  assert.ok(bad.failures.length > 0);
  for (const image of bad.evidence) assert.ok(existsSync(join(film.dir, image)));
  assert.match(fail.stdout.trim().split(/\r?\n/).at(-1), /^next: /);
}, 60000);

test("--samples shutter motion blur vs instant still, and native async renderFrame clocks through Speed/Freeze", (t) => {
  const film = demoFilm(t, { chrome: true, end: 2, replaceSceneEnd: true });
  if (!film) return t.skip("no headless Chrome in the vault (bun run setup:vault)");
  writeFileSync(
    join(film.dir, "src/scene.ts"),
    `export const DURATION=2, SHOTS_OUT=[];
export function buildScene(canvas,W,H){canvas.width=W;canvas.height=H;const g=canvas.getContext('2d');return (t)=>{g.fillStyle='rgb('+Math.min(255,Math.max(0,Math.round(128+(t-1)*3000)))+',0,0)';g.fillRect(0,0,W,H);};}`,
  );
  const sharp = film.render("stills", ["--at", "1"]);
  assert.equal(sharp.status, 0, sharp.stdout + sharp.stderr);
  assert.doesNotMatch(sharp.stdout, /sub-frames/);
  assert.ok(Math.abs(sampleRgb(join(film.dir, "renders/still_1s.jpg")).rgb[0] - 128) <= 3);
  const blurred = film.render("stills", ["--at", "1", "--samples", "8"]);
  assert.equal(blurred.status, 0, blurred.stdout + blurred.stderr);
  assert.match(blurred.stdout, /wrote renders\/still_1s\.jpg \(stills: 8 sub-frames\)/);
  assert.ok(Math.abs(sampleRgb(join(film.dir, "renders/still_1s.jpg")).rgb[0] - 153) <= 4);

  const f2 = demoFilm(t, {
    chrome: true,
    end: 2,
    replaceSceneEnd: true,
    conf: { timingTimeline: "src/timing.json" },
  });
  assert.ok(f2, "headless Chrome is required for async timing verification");
  writeFileSync(
    join(f2.dir, "src/timing.json"),
    JSON.stringify({ speeds: [{ from: 0, to: 2, rate: 2 }], freezes: [{ at: 1, duration: 0.5 }] }),
  );
  writeFileSync(
    join(f2.dir, "src/scene.ts"),
    `export const DURATION=2, SHOTS_OUT=[];
export function buildScene(canvas,W,H){canvas.width=W;canvas.height=H;const g=canvas.getContext('2d');return Object.assign(()=>{throw Error('use async hook')},{async renderFrame(t,clocks){if(!clocks)throw Error('missing layer clocks');await Promise.resolve();g.fillStyle='rgb('+Math.round(t*100)+',0,0)';g.fillRect(0,0,W,H);}});}`,
  );
  assert.equal(f2.render("stills", ["--at", "0.25,0.75"]).status, 0);
  for (const [heard, red] of [
    [0.25, 50],
    [0.75, 100],
  ]) {
    assert.ok(Math.abs(sampleRgb(join(f2.dir, `renders/still_${heard}s.jpg`)).rgb[0] - red) <= 3);
  }
}, 60000);

test("render --crop zooms quadrants/posters and --compare emits diff sheet and corrupt .prev error", (t) => {
  const chrome = findBrowser();
  if (!chrome) return t.skip("no Chrome binary available for live --crop/--compare verification");
  const film = demoFilm(t, { browser: chrome, end: 2, prefix: "render-crop-" });
  const sceneFile = join(film.dir, "src/scene.ts");
  const cameraModule = JSON.stringify(
    resolve(STUDIO, "../film-stage/src/camera.ts").replaceAll("\\", "/"),
  );
  const makeScene = (hex) => `import * as THREE from "three";
import { orthographicCamera, projectCamera } from ${cameraModule};
export const DURATION = 2, SHOTS_OUT = [{ t: 0, what: "quadrants" }];
export function buildScene(canvas, W, H) {
  const renderer = new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true });
  renderer.setSize(W, H, false);
  const scene = new THREE.Scene(), perspective = new THREE.PerspectiveCamera(60, W / H, 0.1, 100), ortho = orthographicCamera(60, W / H);
  for (const camera of [perspective, ortho]) { camera.position.set(0, 0, 5); camera.lookAt(0, 0, 0); scene.add(camera); }
  let camera = perspective;
  for (const [x, y, c] of [[-6, 6, ${hex}], [6, 6, 0x11dd33], [-6, -6, 0x1144ee], [6, -6, 0xeedd11]]) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(12, 12), new THREE.MeshBasicMaterial({ color: c }));
    m.position.set(x, y, 0);
    scene.add(m);
  }
  return Object.assign((t) => { camera = t >= 1 ? ortho : perspective; projectCamera(camera, W, H); renderer.render(scene, camera); }, { tools: { scene, get camera() { return camera; } } });
}`;
  writeFileSync(sceneFile, makeScene("0xdd2222"));

  assert.equal(film.render("stills", ["--at", "1", "--crop", "0,0,0.5,0.5"]).status, 0);
  const tl = sampleRgb(join(film.dir, "renders/still_1s.jpg"), { center: true });
  assert.ok(tl.rgb[0] > 180 && tl.rgb[1] < 60 && tl.rgb[2] < 60);

  assert.equal(film.render("stills", ["--at", "1", "--crop", "0.5,0.5,0.5,0.5"]).status, 0);
  const br = sampleRgb(join(film.dir, "renders/still_1s.jpg"), { center: true });
  assert.ok(br.rgb[0] > 180 && br.rgb[1] > 180 && br.rgb[2] < 60);

  assert.equal(film.render("stills", ["--at", "1", "--crop", "0.5,0,0.25,0.5"]).status, 0);
  const tall = sampleRgb(join(film.dir, "renders/still_1s.jpg"), { center: true });
  assert.deepEqual([tall.w, tall.h], [640, 760]);
  assert.ok(tall.rgb[1] > 170 && tall.rgb[0] < 60);

  const poster = film.render("poster", [
    "--at",
    "1",
    "--res",
    "1080",
    "--samples",
    "1",
    "--crop",
    "0.5,0,0.25,0.5",
  ]);
  assert.equal(poster.status, 0, poster.stdout + poster.stderr);
  assert.match(poster.stdout, /wrote renders\/poster_1s\.png \(960x1080, 1 sub-frames\)/);

  writeFileSync(sceneFile, makeScene("0x11dddd"));
  const tlAfter = film.render("--compare", ["stills", "--at", "1", "--crop", "0,0,0.5,0.5"]);
  assert.equal(tlAfter.status, 0, tlAfter.stdout + tlAfter.stderr);
  assert.ok(
    existsSync(join(film.dir, "renders/.prev/still_1s.jpg")) &&
      existsSync(join(film.dir, "renders/compare_still_1s.png")),
  );
  assert.match(tlAfter.stdout, /compare renders\/still_1s\.jpg: .* changed/);

  writeFileSync(join(film.dir, "renders/still_1s.jpg"), "not-an-image");
  const corrupt = film.render("--compare", ["stills", "--at", "1", "--crop", "0,0,0.5,0.5"]);
  assert.equal(corrupt.status, 1);
  assert.match(corrupt.stderr, /compare renders\/still_1s\.jpg failed/);
});
