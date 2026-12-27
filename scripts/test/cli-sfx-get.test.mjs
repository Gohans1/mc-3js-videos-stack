import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const REPO = path.resolve(import.meta.dirname, "../..");
const SOUND = path.join(REPO, "dist/bin/sound.exe");

function runCli(args, { cwd = REPO, env = {} } = {}) {
  return spawnSync(SOUND, ["get", ...args], { cwd, env: { ...process.env, ...env }, encoding: "utf8" });
}

function runCliAsync(args, { cwd = REPO, env = {} } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(SOUND, ["get", ...args], { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (c) => (stdout += c));
    child.stderr.on("data", (c) => (stderr += c));
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

function makeTempFilm(t, files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cli-sfx-get-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.writeFileSync(path.join(dir, "src", "scene.ts"), "export {};\n");
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, "utf8");
  }
  return dir;
}

function makeMp3Buffer(dir, filename, filterOrInputArgs) {
  const out = path.join(dir, filename);
  const res = spawnSync("ffmpeg", ["-v", "error", "-y", ...filterOrInputArgs, "-c:a", "libmp3lame", "-b:a", "128k", out], { encoding: "utf8" });
  assert.equal(res.status, 0, res.stderr);
  return fs.readFileSync(out);
}

function readWavInfo(wavPath) {
  const buf = fs.readFileSync(wavPath);
  let offset = 12, channels = 0, sampleRate = 0, bitsPerSample = 0, dataSize = 0;
  while (offset + 8 <= buf.length) {
    const id = buf.subarray(offset, offset + 4).toString("ascii");
    const size = buf.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === "fmt ") {
      channels = buf.readUInt16LE(body + 2);
      sampleRate = buf.readUInt32LE(body + 4);
      bitsPerSample = buf.readUInt16LE(body + 14);
    } else if (id === "data") {
      dataSize = Math.min(size, Math.max(0, buf.length - body));
      break;
    }
    offset = body + size + (size & 1);
  }
  return { channels, sampleRate, frames: Math.floor(dataSize / ((bitsPerSample / 8) * channels)) };
}

async function startMockFreesound(t, handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => (server.closeAllConnections?.(), server.close(resolve))));
  return `http://127.0.0.1:${server.address().port}`;
}

test("sfx:get validates sfx_list schema, filename/live-studio.sfx confinement, junctions, and file collisions", async (t) => {
  const base = await startMockFreesound(t, (_req, res) => (res.writeHead(404), res.end()));
  for (const badJson of ["{bad json", JSON.stringify({ "../evil": { id: 123, for: "x" } }), JSON.stringify({ con: { id: 123, for: "x" } })]) {
    const dir = makeTempFilm(t, { "sound/sfx_list.json": badJson });
    assert.equal(runCli([], { cwd: dir }).status, 1);
  }

  for (const badSfx of ["/outside", "C:outside", ".", "sound/.."]) {
    const dir = makeTempFilm(t, {
      "package.json": JSON.stringify({ "live-studio": { sfx: badSfx } }),
      "sound/sfx_list.json": JSON.stringify({ tap: { id: 1, for: "tap" } }),
    });
    const r = await runCliAsync([], { cwd: dir, env: { FREESOUND_BASE: base } });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /must be relative|escapes|film root/i);
  }

  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "cli-sfx-out-"));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  const jDir = makeTempFilm(t, { "sound/sfx_list.json": JSON.stringify({ tap: { id: 101, for: "click" } }) });
  fs.mkdirSync(path.join(jDir, "sound"), { recursive: true });
  fs.symlinkSync(outside, path.join(jDir, "sound/sfx"), process.platform === "win32" ? "junction" : "dir");
  assert.match((await runCliAsync([], { cwd: jDir, env: { FREESOUND_BASE: base } })).stderr, /symlink|junction|escapes/i);

  const fileSlot = makeTempFilm(t, { "sound/sfx_list.json": JSON.stringify({ tap: { id: 1, for: "tap" } }), "sound/sfx": "not a dir" });
  assert.match((await runCliAsync([], { cwd: fileSlot, env: { FREESOUND_BASE: base } })).stderr, /must be a directory/i);
});

test("sfx:get caches raw mp3 across re-trims, enforces CC0, handles quiet fallback, sweeteners, and corrupt recovery", async (t) => {
  const fixDir = fs.mkdtempSync(path.join(os.tmpdir(), "cli-sfx-fix-"));
  t.after(() => fs.rmSync(fixDir, { recursive: true, force: true }));
  const toneMp3 = makeMp3Buffer(fixDir, "tone.mp3", ["-f", "lavfi", "-i", "sine=frequency=440:duration=1"]);
  const quietMp3 = makeMp3Buffer(fixDir, "quiet.mp3", ["-f", "lavfi", "-i", "sine=frequency=440:duration=0.8", "-af", "volume=0.0018"]);

  let downloads = 0;
  let baseUrl = "";
  baseUrl = await startMockFreesound(t, (req, res) => {
    if (req.url.startsWith("/search/")) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<div class="bw-player" data-sound-id="101" data-title="Cat &amp; Meow" data-duration="1.5" data-num-downloads="42"></div>`);
      return;
    }
    const pageMatch = /^\/s\/(\d+)\/$/.exec(req.url);
    if (pageMatch) {
      const id = pageMatch[1];
      const lic = id === "202" ? "https://creativecommons.org/licenses/by/4.0/" : "http://creativecommons.org/publicdomain/zero/1.0/";
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<meta property="og:audio:artist" content="Tester"><div class="bw-player" data-title="Sound ${id}" data-mp3="${baseUrl}/previews/${id}-lq.mp3"></div><a href="${lic}">License</a>`);
      return;
    }
    if (req.url === "/previews/301-hq.mp3") {
      res.writeHead(200, { "Content-Type": "audio/mpeg" }).end(quietMp3);
      return;
    }
    if (req.url.startsWith("/previews/")) {
      downloads += 1;
      res.writeHead(200, { "Content-Type": "audio/mpeg" }).end(toneMp3);
      return;
    }
    res.writeHead(404).end();
  });

  const findRes = await runCliAsync(["find", "cat", "5"], { cwd: fixDir, env: { FREESOUND_BASE: baseUrl } });
  assert.equal(findRes.status, 0);
  assert.match(findRes.stdout, /101 \| Cat & Meow/);

  const missRes = await runCliAsync(["find", "zzznomatch", "5"], {
    cwd: fixDir,
    env: {
      FREESOUND_BASE: await startMockFreesound(t, (_req, res) =>
        res.writeHead(200, { "Content-Type": "text/html" }).end("<div>none</div>"),
      ),
    },
  });
  assert.equal(missRes.status, 0);
  assert.match(missRes.stderr, /no CC0 sound/i);

  const tmplList = fs.readFileSync(path.join(REPO, "templates/real-film/sound/sfx_list.json"), "utf8");
  const tmplFilm = makeTempFilm(t, { "sound/sfx_list.json": tmplList });
  const tmplRes = await runCliAsync([], { cwd: tmplFilm, env: { FREESOUND_BASE: baseUrl } });
  assert.equal(tmplRes.status, 0);
  assert.match(tmplRes.stdout, /0 sounds/);

  const dir = makeTempFilm(t, {
    "sound/sfx_list.json": JSON.stringify({
      good_hit: { id: 101, keep: 0.4, for: "hit" },
      quiet_tap: { id: 301, for: "quiet" },
      theme_bgm: { id: 101, music: true, for: "score" },
      room_tone: { id: 101, bed: true, for: "ambience" },
    }),
  });
  assert.equal((await runCliAsync([], { cwd: dir, env: { FREESOUND_BASE: baseUrl } })).status, 0);
  assert.ok(Math.abs(readWavInfo(path.join(dir, "sound/sfx/good_hit.wav")).frames / 48000 - 0.4) < 0.01);
  assert.ok(readWavInfo(path.join(dir, "sound/sfx/quiet_tap.wav")).frames > 1000);
  assert.equal(readWavInfo(path.join(dir, "sound/sfx/theme_bgm.wav")).channels, 2);
  assert.equal(readWavInfo(path.join(dir, "sound/sfx/room_tone.wav")).channels, 2);
  assert.equal(readWavInfo(path.join(dir, "sound/sfx/good_hit.wav")).channels, 1);

  fs.writeFileSync(path.join(dir, "sound/sfx_list.json"), JSON.stringify({ good_hit: { id: 101, keep: 0.6, for: "hit" } }));
  const prevDownloads = downloads;
  assert.equal((await runCliAsync([], { cwd: dir, env: { FREESOUND_BASE: baseUrl } })).status, 0);
  assert.equal(downloads, prevDownloads);

  fs.writeFileSync(path.join(dir, "sound/sfx_list.json"), JSON.stringify({ bad_ccby: { id: 202, for: "cc-by" } }));
  const ccByRes = await runCliAsync([], { cwd: dir, env: { FREESOUND_BASE: baseUrl } });
  assert.equal(ccByRes.status, 1);
  assert.match(ccByRes.stderr, /not CC0/i);

  const sweetDir = makeTempFilm(t);
  assert.equal((await runCliAsync(["sweeteners"], { cwd: sweetDir, env: { FREESOUND_BASE: baseUrl } })).status, 0);
  const sweetSources = JSON.parse(fs.readFileSync(path.join(sweetDir, "sound/sfx/SOURCES.json"), "utf8"));
  assert.equal(sweetSources.sweet_riser.role, "riser");

  const healDir = makeTempFilm(t, { "sound/sfx_list.json": JSON.stringify({ tap: { id: 505, for: "tap" } }), "sound/sfx/SOURCES.json": JSON.stringify({ tap: { id: true, title: "Bool", by: "X", url: "u", license: "CC0 1.0", for: "tap" } }) });
  fs.writeFileSync(path.join(healDir, "sound/sfx/tap.wav"), Buffer.alloc(44));
  assert.equal((await runCliAsync([], { cwd: healDir, env: { FREESOUND_BASE: baseUrl } })).status, 0);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(healDir, "sound/sfx/SOURCES.json"), "utf8")).tap.id, 505);
});

test("sfx:get find takes several comma-separated searches and -n caps each one's hits", async (t) => {
  const base = await startMockFreesound(t, (req, res) => {
    const q = new URL(req.url, "http://x").searchParams.get("q");
    const hits = [1, 2, 3].map((i) => `<div class="bw-player" data-sound-id="${i}" data-title="${q} ${i}" data-duration="1" data-num-downloads="9"></div>`);
    res.writeHead(200, { "Content-Type": "text/html" }).end(hits.join(""));
  });
  const run = (args) => runCliAsync(["find", ...args], { env: { FREESOUND_BASE: base } });

  const res = await run(["cat meow,", "door slam", "-n", "2"]);
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(res.stdout.match(/^\d \| [a-z ]+ \d/gm), [
    "1 | cat meow 1",
    "2 | cat meow 2",
    "1 | door slam 1",
    "2 | door slam 2",
  ]);
  assert.equal((await run(["cat", "-n", "0"])).status, 2);
});

test("sfx:get find saves each hit's preview, ranks them in next:, and pinning reuses the saved file", async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "cli-sfx-pre-"));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const tone = makeMp3Buffer(work, "tone.mp3", ["-f", "lavfi", "-i", "sine=frequency=440:duration=1"]);
  const tools = path.dirname(spawnSync(process.platform === "win32" ? "where" : "which", ["ffmpeg"], { encoding: "utf8" }).stdout.split(/\r?\n/)[0]);
  const curl = path.dirname(spawnSync(process.platform === "win32" ? "where" : "which", ["curl"], { encoding: "utf8" }).stdout.split(/\r?\n/)[0]);
  const ears = path.join(work, "ears");
  fs.mkdirSync(ears);
  fs.writeFileSync(path.join(ears, process.platform === "win32" ? "earshot.cmd" : "earshot"), "", { mode: 0o755 });

  const served = {};
  let base = "";
  base = await startMockFreesound(t, (req, res) => {
    if (req.url.startsWith("/search/")) {
      const hits = [1, 2, 3].map((i) => `<div class="bw-player" data-sound-id="${i}" data-title="Hit ${i}" data-duration="1" data-num-downloads="9" data-mp3="${base}/previews/${i}_7-lq.mp3"></div>`);
      return void res.writeHead(200, { "Content-Type": "text/html" }).end(hits.join(""));
    }
    if (req.url === "/s/1/") {
      return void res.writeHead(200, { "Content-Type": "text/html" }).end(`<meta property="og:audio:artist" content="Tester"><div class="bw-player" data-title="Hit 1" data-mp3="${base}/previews/1_7-lq.mp3"></div><a href="http://creativecommons.org/publicdomain/zero/1.0/">License</a>`);
    }
    served[req.url] = (served[req.url] ?? 0) + 1;
    if (req.url === "/previews/2_7-hq.mp3") return void res.writeHead(500).end();
    res.writeHead(200, { "Content-Type": "audio/mpeg" }).end(tone);
  });
  const cache = path.join(work, "tmp");
  fs.mkdirSync(cache);
  const dir = makeTempFilm(t);
  const sfx = (args, pathDirs) =>
    new Promise((resolve) => {
      const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== "PATH"));
      const child = spawn(SOUND, ["get", ...args], { cwd: dir, env: { ...env, PATH: pathDirs.join(path.delimiter), TMPDIR: cache, TEMP: cache, TMP: cache, FREESOUND_BASE: base } });
      let stdout = "", stderr = "";
      child.stdout.setEncoding("utf8").on("data", (c) => (stdout += c));
      child.stderr.setEncoding("utf8").on("data", (c) => (stderr += c));
      child.on("close", (status) => resolve({ status, stdout, stderr }));
    });

  const found = await sfx(["find", "cat meow"], [ears, tools, curl]);
  assert.equal(found.status, 0, found.stderr);
  const last = found.stdout.split(/\r?\n/).filter((l) => /^\d \| /.test(l)).map((l) => l.split(" | ").at(-1));
  assert.equal(last[1], "no preview");
  assert.deepEqual(fs.readFileSync(last[0]), tone);
  assert.deepEqual(fs.readFileSync(last[2]), tone);
  assert.ok(found.stdout.includes(`earshot rank "cat meow" ${last[0]} ${last[2]} --top 3`), found.stdout);

  const deaf = await sfx(["find", "cat meow"], [tools, curl]);
  assert.equal(deaf.status, 0, deaf.stderr);
  assert.doesNotMatch(deaf.stdout, /earshot rank/);
  assert.ok(deaf.stdout.includes(`ffplay -autoexit -nodisp ${last[0]}`), deaf.stdout);
  assert.equal(served["/previews/1_7-hq.mp3"], 1);

  fs.mkdirSync(path.join(dir, "sound"), { recursive: true });
  fs.writeFileSync(path.join(dir, "sound/sfx_list.json"), JSON.stringify({ meow: { id: 1, for: "cat" } }));
  fs.writeFileSync(last[0], "not an mp3");
  const broken = await sfx([], [tools, curl]);
  assert.equal(broken.status, 1, broken.stdout);
  assert.equal(fs.existsSync(last[0]), false);
  assert.equal(fs.existsSync(path.join(dir, "sound/sfx/raw/1.mp3")), false);
  const noSamples = Buffer.from("RIFF$\0\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0D\xac\0\0\x88X\x01\0\x02\0\x10\0data\0\0\0\0", "latin1");
  fs.writeFileSync(last[0], noSamples);
  const empty = await sfx([], [tools, curl]);
  assert.equal(empty.status, 1, empty.stdout);
  assert.match(empty.stderr, /decoded 0 audio frames/);
  assert.equal(fs.existsSync(last[0]), false);
  assert.equal(fs.existsSync(path.join(dir, "sound/sfx/raw/1.mp3")), false);
  const pinned = await sfx([], [tools, curl]);
  assert.equal(pinned.status, 0, pinned.stderr);
  assert.ok(readWavInfo(path.join(dir, "sound/sfx/meow.wav")).frames > 1000);
  assert.equal(served["/previews/1_7-hq.mp3"], 2);
});

test("sfx:get leaves a bed an older run folded to mono as it is and says how to get it in stereo", async (t) => {
  const fixDir = fs.mkdtempSync(path.join(os.tmpdir(), "cli-sfx-fix-"));
  t.after(() => fs.rmSync(fixDir, { recursive: true, force: true }));
  const mp3 = makeMp3Buffer(fixDir, "wind.mp3", ["-f", "lavfi", "-i", "sine=frequency=440:duration=1"]);
  let baseUrl = "";
  baseUrl = await startMockFreesound(t, (req, res) => {
    if (req.url.startsWith("/previews/")) return res.writeHead(200).end(mp3);
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(`<meta property="og:audio:artist" content="Tester"><div data-title="Wind" data-mp3="${baseUrl}/previews/7-lq.mp3"></div><a href="http://creativecommons.org/publicdomain/zero/1.0/">CC0</a>`);
  });
  const dir = makeTempFilm(t, { "sound/sfx_list.json": JSON.stringify({ wind: { id: 7, bed: true, for: "air" } }) });
  const wav = path.join(dir, "sound/sfx/wind.wav");
  const sfxGet = () => runCliAsync([], { cwd: dir, env: { FREESOUND_BASE: baseUrl } });
  const first = await sfxGet();
  assert.equal(first.status, 0, first.stderr);
  assert.equal(readWavInfo(wav).channels, 2);
  assert.doesNotMatch(first.stdout, /aside/);

  const mono = path.join(fixDir, "mono.wav");
  assert.equal(spawnSync("ffmpeg", ["-v", "error", "-y", "-i", wav, "-ac", "1", mono]).status, 0);
  fs.copyFileSync(mono, wav);
  const again = await sfxGet();
  assert.equal(again.status, 0, again.stderr);
  assert.deepEqual(fs.readFileSync(wav), fs.readFileSync(mono));
  assert.match(again.stdout, /move sound\/sfx\/wind\.wav aside/);
});
