import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { strToU8, zipSync } from "fflate";

import { fetchSoundRaw } from "../fetch_sound_raw.mjs";
import { readTorrent, torrentPaths } from "../torrent.mjs";

const sha256 = (b) => createHash("sha256").update(b).digest("hex");

const benc = (v) =>
  typeof v === "number"
    ? Buffer.from(`i${v}e`)
    : Array.isArray(v)
      ? Buffer.concat([Buffer.from("l"), ...v.map(benc), Buffer.from("e")])
      : typeof v === "object" && !Buffer.isBuffer(v)
        ? Buffer.concat([
            Buffer.from("d"),
            ...Object.keys(v).sort().flatMap((k) => [benc(k), benc(v[k])]),
            Buffer.from("e"),
          ])
        : Buffer.concat([Buffer.from(`${Buffer.byteLength(v)}:`), Buffer.from(v)]);

const torrentOf = (files) => {
  const info = {
    name: "Sonniss.com - GDC 2016",
    "piece length": 16384,
    pieces: "x".repeat(20),
    files: files.map((path) => ({ length: 1, path })),
  };
  return {
    bytes: benc({ announce: "udp://t", info }),
    btih: createHash("sha1").update(benc(info)).digest("hex"),
  };
};

async function zipFixture(t, zips, packs) {
  const root = mkdtempSync(join(tmpdir(), "sound-raw-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const requested = [];
  const server = createServer((req, res) => {
    requested.push(req.url.slice(1));
    const zip = zips[req.url.slice(1)];
    if (!zip) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.end(zip);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => server.close(done)));
  const base = `http://127.0.0.1:${server.address().port}/`;
  mkdirSync(join(root, "scripts"));
  mkdirSync(join(root, "downloads"));
  writeFileSync(
    join(root, "scripts/sound-raw.json"),
    JSON.stringify({ sources: { kenney: { licence: "CC0 1.0", packs: packs.map((p) => (p.file ? { ...p, file: base + p.file } : p)) } } }),
  );
  const external = join(root, "ext");
  return {
    external,
    raw: join(external, "sound-raw"),
    requested: () => [...requested],
    fetch: () => fetchSoundRaw({ root, external, downloads: join(root, "downloads"), log: () => {} }),
  };
}

test("fetchSoundRaw unpacks verified zips, strips __MACOSX, caches runs, and rejects bad sha256 or path traversal", async (t) => {
  const goodZip = zipSync({ "Audio/click.ogg": strToU8("ogg"), "__MACOSX/Audio/._click.ogg": strToU8("mac") });
  const badShaZip = zipSync({ "a.ogg": strToU8("x") });
  const escapeZip = zipSync({ "../../escape.ogg": strToU8("x") });
  const f = await zipFixture(
    t,
    { "ui.zip": goodZip, "badsha.zip": badShaZip, "escape.zip": escapeZip },
    [
      { id: "ui", title: "UI", file: "ui.zip", sha256: sha256(goodZip) },
      { id: "badsha", title: "BadSha", file: "badsha.zip", sha256: "0".repeat(64) },
      { id: "escape", title: "Escape", file: "escape.zip", sha256: sha256(escapeZip) },
    ],
  );
  const first = await f.fetch();
  assert.deepEqual([...first.failed].sort((a, b) => a.localeCompare(b)), ["badsha", "escape"]);
  assert.equal(readFileSync(join(f.raw, "kenney/ui/Audio/click.ogg"), "utf8"), "ogg");
  assert.equal(existsSync(join(f.raw, "kenney/ui/__MACOSX")), false);
  assert.equal(existsSync(join(f.raw, "escape.ogg")), false);
  assert.equal(existsSync(join(f.external, "escape.ogg")), false);

  const reqBefore = f.requested().length;
  await f.fetch();
  const retried = f.requested().slice(reqBefore);
  assert.equal(retried.includes("ui.zip"), false);
  assert.ok(retried.length < reqBefore);
});

test("readTorrent, torrentPaths Windows sanitization, and torrent fetch validation", async (t) => {
  const long = `${"Crowd,Military,Army,Squad,Medium Distant,".repeat(6)}end.wav`;
  const tor = torrentOf([
    ["1964 Mercury ", "drive_03.wav"],
    ["Lib", long],
    ["Lib", "a:b.wav"],
    ["Lib", "a?b.wav"],
    ["Lib", "con.wav"],
    ["..", "escape.wav"],
  ]);
  const read = readTorrent(tor.bytes);
  assert.equal(read.btih, tor.btih);
  const paths = torrentPaths(read, 200);
  assert.equal(paths[0].path, "1964 Mercury/drive_03.wav");
  assert.ok(paths[1].path.length <= 200 && paths[1].path.endsWith(".wav"));
  assert.deepEqual(paths.slice(2).map((p) => p.path), ["Lib/a_b.wav", "Lib/a_b (2).wav", "Lib/_con.wav", "_/escape.wav"]);

  const root = mkdtempSync(join(tmpdir(), "sound-raw-torrent-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const external = join(root, "ext");
  const downloads = join(root, "downloads");
  mkdirSync(join(root, "scripts"), { recursive: true });
  mkdirSync(downloads);
  const packTor = torrentOf([["Lib ", "hit.wav"]]);
  writeFileSync(
    join(root, "scripts/sound-raw.json"),
    JSON.stringify({
      sources: { sonniss: { licence: "Sonniss", packs: [{ id: "gdc-2016", title: "GDC", torrent: "GDC.torrent", btih: packTor.btih }] } },
    }),
  );
  let runs = 0;
  const runFetch = () =>
    fetchSoundRaw({
      root,
      external,
      downloads,
      log: () => {},
      torrentClient: async () => {
        runs++;
        const d = join(external, "sound-raw/sonniss/gdc-2016/Lib");
        mkdirSync(d, { recursive: true });
        writeFileSync(join(d, "hit.wav"), "x");
        return 0;
      },
    });
  assert.match((await runFetch()).waiting[0], /GDC\.torrent/);
  writeFileSync(join(downloads, "GDC.torrent"), torrentOf([["other", "y.wav"]]).bytes);
  assert.deepEqual((await runFetch()).failed, ["gdc-2016"]);
  assert.equal(runs, 0);
  writeFileSync(join(downloads, "GDC.torrent"), packTor.bytes);
  assert.deepEqual((await runFetch()).unpacked, ["gdc-2016"]);
  await runFetch();
  assert.equal(runs, 1);
});

const lavfi = (file, expr, seconds) => {
  mkdirSync(join(file, ".."), { recursive: true });
  const r = spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `aevalsrc=${expr}:s=44100:d=${seconds}`, "-c:a", "libvorbis", file], {
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
};
const tone = (file, db, hz = 660, seconds = 0.2) => lavfi(file, `${10 ** (db / 20)}*sin(2*PI*${hz}*t)`, seconds);

test("buildSoundVault applies sort rules, -1 dBFS leveling, takes:false, titleDrop, silence splitting, maxSeconds, and removals", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "sound-raw-build-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const local = join(root, "vault");
  const external = join(root, "ext");
  const pack = join(external, "sound-raw/kenney/ui");
  mkdirSync(join(root, "scripts"), { recursive: true });
  writeFileSync(join(root, "scripts/sfx-catalogue.json"), JSON.stringify({ sounds: [] }));

  const rules = [
    { match: "/click_", category: "clicks", for: "a UI click" },
    { match: "/error_", category: "notifications", title: "{name} beep", for: "a UI error" },
    { match: "/round_", category: "voices", takes: false, for: "an announcer" },
    { match: "(?i:rope)", category: "foley", for: "a rope" },
    { match: "/shots_", category: "weapons", for: "a shot" },
    { match: "/drone_", category: "sci-fi", for: "a drone" },
  ];
  const writeCfg = (sortRules) =>
    writeFileSync(
      join(root, "scripts/sound-raw.json"),
      JSON.stringify({
        sources: {
          kenney: {
            licence: "CC0 1.0",
            prefix: "ken",
            skip: "(^|/)Preview[^/]*$",
            titleDrop: "(?i:(?<![a-z])(efx|int)(?![a-z]))",
            maxSeconds: 1,
            packs: [{ id: "ui", key: "ui", title: "UI", page: "https://kenney.nl/ui", sort: sortRules }],
          },
        },
      }),
    );

  writeCfg(rules);
  tone(join(pack, "Audio/click_001.ogg"), -3);
  tone(join(pack, "Audio/click_002.ogg"), -30, 880);
  tone(join(pack, "Audio/error_001.ogg"), -3, 220);
  tone(join(pack, "Audio/round_1.ogg"), -3);
  tone(join(pack, "Audio/round_2.ogg"), -3);
  tone(join(pack, "Audio/drone_001.ogg"), -3, 110, 2.5);
  tone(join(pack, "Lib/EFX INT Rope,creak,taut 03.M.ogg"), -3);
  lavfi(
    join(pack, "Lib/shots_01.ogg"),
    "sin(2*PI*440*t)*(0.3*lt(mod(t\\,0.9)\\,0.3)*lt(t\\,1.5)+0.003*between(t\\,2.0\\,2.1))",
    2.3,
  );
  tone(join(pack, "Preview.ogg"), -3);
  writeFileSync(join(pack, ".pack.json"), "{}");

  const { buildSoundVault } = await import("../build_sound_vault.mjs");
  const { wavPeaks } = await import("../../packages/live-studio/src/sound.mjs");
  await buildSoundVault({ root, local, external, skipBgm: true, skipEarshot: true, skipFreesound: true, log: () => {} });

  const s = JSON.parse(readFileSync(join(local, "sound/SOURCES.json"), "utf8"));
  assert.equal(s["ken-ui-click-002"].family, "ken-ui-click");
  const quiet = Math.max(...wavPeaks(join(local, "sound/sfx/clicks/ken-ui-click-002.wav")).peaks);
  assert.ok(quiet > 0.8 && quiet < 0.92);
  assert.equal(s["ken-ui-round-1"].family, undefined);
  assert.equal(s["ken-ui-efx-int-rope-creak-taut-03"].title, "Rope, creak, taut");
  assert.equal(s["ken-ui-drone-001"], undefined);
  assert.ok(s["ken-ui-shots-01-take-1"] && s["ken-ui-shots-01-take-2"]);

  writeCfg(rules.slice(0, 1));
  await buildSoundVault({ root, local, external, skipBgm: true, skipEarshot: true, skipFreesound: true, log: () => {} });
  const after = JSON.parse(readFileSync(join(local, "sound/SOURCES.json"), "utf8"));
  assert.equal(after["ken-ui-error-001"], undefined);
  assert.equal(existsSync(join(local, "sound/sfx/notifications/ken-ui-error-001.wav")), false);
});
