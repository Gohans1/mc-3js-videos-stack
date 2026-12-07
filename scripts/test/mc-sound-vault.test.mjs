import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";

import { strToU8, zipSync } from "fflate";

import { buildMcSoundVault, classifyMcSound, formatMcTitle } from "../build_mc_sound_vault.mjs";

const sha1 = (buf) => createHash("sha1").update(buf).digest("hex");

function makeOgg(dir, name, freq, durationSec) {
  const out = join(dir, name);
  const res = spawnSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=${freq}:sample_rate=44100:duration=${durationSec}`,
      "-af",
      "volume=12dB",
      "-c:a",
      "libvorbis",
      out,
    ],
    { encoding: "utf8" },
  );
  assert.equal(res.status, 0, res.stderr);
  return readFileSync(out);
}

function makeCachedVault(t, prefix) {
  const root = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tmpAudio = join(root, "tmp-audio");
  const cacheDir = join(root, "external/mc-sound/.cache");
  const external = join(root, "external");
  mkdirSync(tmpAudio, { recursive: true });
  mkdirSync(join(root, "scripts"), { recursive: true });
  mkdirSync(cacheDir, { recursive: true });
  mkdirSync(join(external, "packs"), { recursive: true });
  mkdirSync(join(external, "tools"), { recursive: true });
  writeFileSync(
    join(root, "scripts/vault-assets.json"),
    JSON.stringify({ minecraft: { version: "26.3", metadata: "http://127.0.0.1:1/unused" } }),
  );
  writeFileSync(join(cacheDir, "version-26.3.json"), JSON.stringify({ assetIndex: { id: "34" } }));
  writeFileSync(join(cacheDir, "asset-index-34.json"), JSON.stringify({ objects: {} }));
  const tone = makeOgg(tmpAudio, "tone.ogg", 440, 0.2);
  return { root, external, tone };
}

describe("formatMcTitle & classifyMcSound", () => {
  test("strips trailing singleton digits while keeping weapon model numbers and deduplicating segments", () => {
    assert.equal(formatMcTitle("step/stone"), "Stone · Step");
    assert.equal(formatMcTitle("dig/dig"), "Dig");
    assert.equal(formatMcTitle("mob/allay/item_thrown1", { stripSingleDigit: true }), "Allay · Item Thrown");
    assert.equal(formatMcTitle("item/cave_book/book_close_0", { stripSingleDigit: true }), "Cave Book · Close");
    assert.equal(formatMcTitle("gun/m4a1", { stripSingleDigit: true }), "Gun · M4a1");
  });

  test("classifies vanilla and modded sounds into vehicles, machines, horror, combat, and core categories", () => {
    const cases = [
      ["minecraft", "ambient/cave/cave1", "horror"],
      ["minecraft", "step/stone1", "footsteps"],
      ["minecraft", "mob/zombie/say1", "mobs"],
      ["minecraft", "random/orb", "magic"],
      ["minecraft", "random/fuse", "combat"],
      ["minecraft", "random/splash", "ambience"],
      ["minecraft", "item/spyglass/use", "items"],
      ["minecraft", "tile/piston/in", "blocks"],
      ["immersive-aircraft", "warship", "vehicles"],
      ["create-nuclear", "reactor/running", "machines"],
    ];
    assert.deepEqual(
      cases.map(([source, path]) => [source, path, classifyMcSound(source, path)]),
      cases,
    );
  });
});

test("buildMcSoundVault materializes packs + Mojang CDN, reuses local cache, keeps CC-BY credits, PEAKS, and distinct families", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "mc-sound-fresh-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tmpAudio = join(root, "tmp-audio");
  mkdirSync(tmpAudio, { recursive: true });
  const stone1 = makeOgg(tmpAudio, "stone1.ogg", 330, 0.22);
  const stone2 = makeOgg(tmpAudio, "stone2.ogg", 370, 0.25);
  const rain1 = makeOgg(tmpAudio, "rain1.ogg", 180, 0.5);
  const calm1 = makeOgg(tmpAudio, "calm1.ogg", 220, 1.0);

  const stone1Hash = sha1(stone1);
  const stone2Hash = sha1(stone2);
  const musicHash = sha1(calm1);
  const mcAssetsDir = join(root, "dot-minecraft/assets");
  mkdirSync(join(mcAssetsDir, "objects", stone1Hash.slice(0, 2)), { recursive: true });
  writeFileSync(join(mcAssetsDir, "objects", stone1Hash.slice(0, 2), stone1Hash), stone1);

  const pfJar = Buffer.from(
    zipSync({
      "assets/presencefootsteps/sounds/bluntwood/bluntwood_walk1.ogg": stone1,
      "assets/presencefootsteps/sounds/bluntwood/bluntwood_walk2.ogg": stone2,
      "assets/pf_extra/sounds/bluntwood/bluntwood_walk1.ogg": stone1,
      "assets/pf_extra/sounds/bluntwood/bluntwood_walk2.ogg": stone2,
    }),
  );
  const weatherZip = Buffer.from(
    zipSync({ "assets/minecraft/sounds/weather/gentle_rain_1.ogg": rain1 }),
  );
  const cdnObjects = new Map([
    [`/${stone2Hash.slice(0, 2)}/${stone2Hash}`, stone2],
    [`/${musicHash.slice(0, 2)}/${musicHash}`, calm1],
    ["/packs/presence-footsteps.jar", pfJar],
    ["/packs/gentler-weather-sounds.zip", weatherZip],
  ]);
  const fetchedPaths = [];
  const server = createServer((req, res) => {
    fetchedPaths.push(req.url);
    if (req.url === "/26.3.json") {
      res.end(JSON.stringify({ assetIndex: { id: "34", url: `http://127.0.0.1:${server.address().port}/34.json` } }));
      return;
    }
    if (req.url === "/34.json") {
      res.end(
        JSON.stringify({
          objects: {
            "minecraft/sounds/step/stone1.ogg": { hash: stone1Hash, size: stone1.length },
            "minecraft/sounds/step/stone2.ogg": { hash: stone2Hash, size: stone2.length },
            "minecraft/sounds/music/game/calm1.ogg": { hash: musicHash, size: calm1.length },
          },
        }),
      );
      return;
    }
    const obj = cdnObjects.get(req.url);
    if (obj) res.end(obj);
    else {
      res.statusCode = 404;
      res.end("not found");
    }
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => server.close(done)));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  mkdirSync(join(root, "scripts"), { recursive: true });
  writeFileSync(join(root, "scripts/vault-assets.json"), JSON.stringify({ minecraft: { version: "26.3", metadata: `${baseUrl}/26.3.json` } }));
  writeFileSync(
    join(root, "scripts/mc-sound-packs.json"),
    JSON.stringify({
      packs: [
        {
          file: "presence-footsteps.jar",
          source: "presence-footsteps",
          title: "Presence Footsteps",
          license: "Polyform-Shield-1.0",
          downloadUrl: `${baseUrl}/packs/presence-footsteps.jar`,
          sha1: sha1(pfJar),
        },
        {
          file: "gentler-weather-sounds.zip",
          source: "gentler-weather-sounds",
          title: "Gentler Weather Sounds",
          license: "Apache-2.0 / CC-BY-4.0",
          credits: "bone666138 (Freesound CC BY 4.0)",
          downloadUrl: `${baseUrl}/packs/gentler-weather-sounds.zip`,
          sha1: sha1(weatherZip),
        },
      ],
    }),
  );

  const external = join(root, "external");
  const summary = await buildMcSoundVault({ root, external, mcAssetsDir, resourcesBaseUrl: baseUrl });
  assert.equal(fetchedPaths.includes(`/${stone1Hash.slice(0, 2)}/${stone1Hash}`), false);
  assert.equal(fetchedPaths.includes(`/${stone2Hash.slice(0, 2)}/${stone2Hash}`), true);
  assert.equal(fetchedPaths.includes(`/${musicHash.slice(0, 2)}/${musicHash}`), false);
  assert.equal(summary.total, 7);

  const outDir = join(external, "mc-sound");
  const sources = JSON.parse(readFileSync(join(outDir, "SOURCES.json"), "utf8"));
  assert.equal(
    new Set(Object.values(sources).filter((s) => s.source === "presence-footsteps" && s.family).map((s) => s.family)).size,
    2,
  );
  const rain = sources["mc-gentler-weather-sounds-weather-gentle-rain-1"];
  assert.equal(rain.title, "Weather · Gentle Rain");
  assert.match(rain.for, /bone666138/);
  const peaks = JSON.parse(readFileSync(join(outDir, "PEAKS.json"), "utf8"));
  assert.ok(peaks["mc-step-stone-1"].peaks.some((p) => p > 0.2));
});

test("buildMcSoundVault excludes restricted packs, folds unnumbered takes, and indexes subtitles", async (t) => {
  const { root, external, tone } = makeCachedVault(t, "mc-sound-rules-");
  for (const bad of ["eerie-the-horror-soundpack.zip", "betterend.jar", "betternether.jar", "superb-warfare.jar"]) {
    writeFileSync(join(external, "packs", bad), zipSync({ "assets/bad/sounds/restricted.ogg": tone, "pack.mcmeta": strToU8("{}") }));
  }
  const clientJar = join(root, "client.jar");
  writeFileSync(
    clientJar,
    zipSync({
      "assets/minecraft/lang/en_us.json": strToU8(JSON.stringify({ "subtitles.entity.creeper.primed": "Creeper hisses" })),
    }),
  );
  writeFileSync(
    join(external, "packs/ambientsounds.jar"),
    zipSync({
      "assets/ambientsounds/sounds/animals/cricket/cricket.ogg": tone,
      "assets/ambientsounds/sounds/animals/cricket/cricket2.ogg": tone,
    }),
  );
  writeFileSync(
    join(external, "packs/spooky.jar"),
    zipSync({
      "assets/spooky/sounds/fuse.ogg": tone,
      "assets/spooky/sounds/bell.ogg": tone,
      "assets/spooky/sounds.json": strToU8(
        JSON.stringify({
          "creeper.fuse": { subtitle: "subtitles.entity.creeper.primed", sounds: ["fuse"] },
          "bell.toll": { subtitle: "subtitles.spooky.bell", sounds: ["bell", { name: "creeper.fuse", type: "event" }] },
        }),
      ),
      "assets/spooky/lang/en_us.json": strToU8(JSON.stringify({ "subtitles.spooky.bell": "Bell tolls" })),
    }),
  );
  writeFileSync(
    join(external, "tools/triage_result.json"),
    JSON.stringify({
      "eerie-the-horror-soundpack.zip": { verdict: "keep" },
      "betterend.jar": { verdict: "keep" },
      "betternether.jar": { verdict: "keep" },
      "superb-warfare.jar": { verdict: "keep" },
      "ambientsounds.jar": { verdict: "keep" },
      "spooky.jar": { verdict: "keep" },
    }),
  );
  writeFileSync(
    join(external, "packs_index.json"),
    JSON.stringify({
      "ambientsounds.jar": { slug: "ambientsounds", license: { id: "MIT" } },
      "spooky.jar": { slug: "spooky", license: { id: "MIT" } },
    }),
  );

  await buildMcSoundVault({ root, external, mcAssetsDir: join(root, "empty-mc-assets"), clientJar, skipPeaks: true });
  const sources = JSON.parse(readFileSync(join(external, "mc-sound/SOURCES.json"), "utf8"));
  assert.equal(Object.keys(sources).some((k) => k.includes("restricted")), false);
  const crickets = Object.values(sources).filter((s) => s.family === "mc-ambientsounds-animals-cricket").sort((a, b) => a.variant - b.variant);
  assert.deepEqual(crickets.map((c) => c.variant), [1, 2]);
  const textOf = (p) => Object.values(sources).find((s) => s.for.includes(`(${p})`))?.for ?? "";
  assert.match(textOf("spooky:fuse"), /Creeper hisses/);
  assert.doesNotMatch(textOf("spooky:bell"), /hisses/);
});
