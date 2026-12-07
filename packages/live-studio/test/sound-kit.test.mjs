import { Database } from "bun:sqlite";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { run as findRun } from "../../../scripts/find.ts";
import { runSoundKitCli } from "../../../scripts/sound-kit.ts";
import { createApi } from "../src/api.mjs";
import { favoriteLists, openFavorites } from "../src/favorites.mjs";
import {
  classifyPopularSound,
  findSimilarSounds,
  recommendCoreSounds,
} from "../src/sound-kit-similar.mjs";
import { collectAllKitTags, openSoundKit, summarizeSoundKit } from "../src/sound-kit.mjs";

const withTempKit = async (fn) => {
  const dir = mkdtempSync(join(tmpdir(), "sound-kit-"));
  const file = join(dir, "kit", "core.json");
  const kit = openSoundKit(file);
  try {
    await fn({ dir, file, kit });
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 15, retryDelay: 50 });
    } catch {}
  }
};

const encodeVec = (values) => {
  const len = Math.hypot(...values) || 1;
  const bytes = new Uint8Array(values.length * 4);
  const view = new DataView(bytes.buffer);
  values.forEach((v, i) => view.setFloat32(i * 4, v / len, true));
  return bytes;
};

const makeSemanticDb = (dir, entries, { wal = false, errors = [] } = {}) => {
  const dbPath = join(dir, "asset-search.sqlite");
  const db = new Database(dbPath, { create: true });
  if (wal) db.run("PRAGMA journal_mode=WAL;");
  db.run(
    "CREATE TABLE meta(space TEXT NOT NULL); CREATE TABLE assets(key TEXT PRIMARY KEY, inputHash TEXT NOT NULL, definition TEXT NOT NULL); CREATE TABLE jobs(asset TEXT, part INTEGER, fingerprint TEXT NOT NULL, spec TEXT NOT NULL, state TEXT NOT NULL, error TEXT, PRIMARY KEY(asset,part)); CREATE TABLE cache(key TEXT, fingerprint TEXT, vector BLOB NOT NULL, usage TEXT NOT NULL, PRIMARY KEY(key,fingerprint)); CREATE TABLE asset_errors(key TEXT PRIMARY KEY, error TEXT NOT NULL);",
  );
  for (const { key, vector } of entries) {
    db.query("INSERT INTO assets VALUES (?,?,?)").run(key, "h1", JSON.stringify({ key }));
    db.query("INSERT INTO jobs VALUES (?,0,'fp1','{}','done',NULL)").run(key);
    db.query("INSERT INTO cache VALUES (?,'fp1',?,'{}')").run(key, encodeVec(vector));
  }
  for (const key of errors) db.query("INSERT INTO asset_errors VALUES (?,?)").run(key, "broken");
  db.close();
  return dbPath;
};

const sfx = (name, category, title, seconds, source, family) => ({
  name,
  kind: "sfx",
  category,
  title,
  seconds,
  source,
  ...(family ? { family } : {}),
});
const bgm = (name, category, title, seconds) => ({
  name,
  kind: "bgm",
  category,
  title,
  seconds,
  source: "openfilm",
});
const LIB = [
  bgm("bgm-tense-pulse", "tense", "Tense Synth Pulse", 90),
  bgm("bgm-playful-pluck", "playful", "Playful Pluck", 75),
  sfx("whoosh-fast-air", "transitions", "Fast Air Whoosh", 0.45, "mixkit", "whoosh-air"),
  sfx("whoosh-fast-air-2", "transitions", "Fast Air Whoosh 2", 0.48, "mixkit", "whoosh-air"),
  sfx("whoosh-soft-air", "transitions", "Soft Air Whoosh", 0.5, "mixkit", "whoosh-soft"),
  sfx("whoosh-soft-air-2", "transitions", "Soft Air Whoosh 2", 0.52, "mixkit", "whoosh-soft"),
  sfx("whoosh-heavy-spin", "transitions", "Heavy Spin Whoosh", 1.1, "sonniss", "whoosh-spin"),
  sfx("pop-crisp-ui", "clicks", "Crisp Bubble Pop", 0.18, "mixkit"),
  sfx("chime-sparkle-bell", "musical", "Magic Bell Sparkle", 0.9, "mixkit"),
  sfx("impact-sub-thud", "impacts", "Deep Sub Bass Thud", 0.8, "openfilm"),
  sfx("riser-reverse-swell", "transitions", "Reverse Tension Riser Swell", 2.4, "mixkit"),
  sfx("amb-soft-rain-bed", "ambience", "Soft Rain Room Ambience", 18, "openfilm"),
  sfx("foley-footstep-wood", "foley", "Wood Footstep Walk", 0.35, "sonniss"),
  sfx("foley-crunch-bite", "foley", "Crispy Cookie Bite Crunch", 0.4, "mixkit"),
  sfx("comedy-boing-spring", "comedy", "Cartoon Spring Boing", 0.55, "mixkit"),
  sfx("glitch-digital-zap", "sci-fi", "Digital Glitch Electric Zap", 0.4, "openfilm"),
  sfx("scifi-alien-laser", "sci-fi", "Alien Plasma Laser Beam", 1.3, "kenney"),
];
const k = (s) => JSON.stringify(s);
const wItem = (id, status, extra = {}) => ({ id, category: "whoosh", status, ...extra });

test("setItem/batchSet reject prototype keys, handle Object.prototype names, strip BOM, preserve status, and skipExisting", async () => {
  await withTempKit(({ file, kit }) => {
    for (const bad of ["__proto__", "constructor", "prototype", ".", "..", "-leading-dash"]) {
      assert.throws(() => kit.setItem(wItem(bad, "core")));
    }
    const res = kit.batchSet([wItem("toString", "inbox", { addedBy: "ai" })], {
      skipExisting: true,
    });
    assert.ok(res.added === 1 && res.skipped === 0 && Object.hasOwn(res.state.items, "toString"));
    writeFileSync(file, `\uFEFF${readFileSync(file, "utf8")}`, "utf8");
    assert.equal(kit.read().items.toString.status, "inbox");

    kit.setItem(wItem("whoosh-fast-air", "core", { note: "v1" }));
    kit.setItem(wItem("whoosh-heavy-spin", "ban"));
    const a1 = kit.setItem({ id: "whoosh-fast-air", category: "whoosh", note: "v2" }).items[
      "whoosh-fast-air"
    ];
    assert.ok(a1.status === "core" && a1.note === "v2");

    const b1 = kit.batchSet([
      { id: "whoosh-heavy-spin", category: "whoosh", note: "too noisy" },
      { id: "whoosh-soft-air", category: "whoosh" },
    ]);
    assert.ok(
      b1.state.items["whoosh-heavy-spin"].status === "ban" &&
        b1.state.items["whoosh-soft-air"].status === "inbox",
    );

    const sk = kit.batchSet(
      [
        wItem("whoosh-fast-air", "inbox"),
        wItem("whoosh-heavy-spin", "inbox"),
        wItem("whoosh-soft-air-2", "inbox", { addedBy: "ai" }),
      ],
      { skipExisting: true },
    );
    assert.ok(sk.added === 1 && sk.skipped === 2);
    assert.ok(
      sk.state.items["whoosh-fast-air"].status === "core" &&
        sk.state.items["whoosh-heavy-spin"].status === "ban",
    );
    assert.equal(sk.state.items["whoosh-soft-air-2"].status, "inbox");
  });
});

test("recordUse is a pure no-op when untracked, promotes inbox to core, bumps rejected updatedAt, and A/B resolve updates Elo", async () => {
  await withTempKit(({ file, kit }) => {
    assert.deepEqual(kit.recordUse({ id: "untracked-sound" }).items, {});
    assert.equal(existsSync(file), false);

    kit.setItem(wItem("whoosh-fast-air", "inbox"));
    const before = readFileSync(file, "utf8");
    assert.ok(!Object.hasOwn(kit.recordUse({ id: "untracked-sound" }).items, "untracked-sound"));
    assert.equal(readFileSync(file, "utf8"), before);

    kit.setItem(wItem("whoosh-soft-air", "inbox"));
    const seeded = JSON.parse(readFileSync(file, "utf8")),
      oldAt = "2020-01-01T00:00:00.000Z";
    seeded.items["whoosh-soft-air"].updatedAt = oldAt;
    writeFileSync(file, JSON.stringify(seeded));
    const promo = kit.recordUse({
      id: "whoosh-fast-air",
      category: "ambience",
      rejected: ["whoosh-soft-air"],
    });
    assert.ok(
      promo.items["whoosh-fast-air"].status === "core" &&
        promo.items["whoosh-fast-air"].category === "whoosh",
    );
    assert.ok(
      promo.items["whoosh-soft-air"].updatedAt > oldAt &&
        promo.items["whoosh-soft-air"].updatedAt === promo.items["whoosh-fast-air"].updatedAt,
    );
  });

  await withTempKit(({ kit }) => {
    kit.setAb([
      "whoosh-fast-air",
      "whoosh-soft-air",
      "whoosh-fast-air",
      "whoosh-heavy-spin",
      "pop-crisp-ui",
      "impact-sub-thud",
    ]);
    assert.equal(kit.read().abSlots.length, 4);
    const ab = kit.resolveAb({
      winner: "whoosh-fast-air",
      rejected: ["whoosh-soft-air", "whoosh-heavy-spin"],
      category: "whoosh",
      reason: "tighter tail",
      banRejected: true,
    });
    assert.ok(ab.items["whoosh-fast-air"].elo > 1500 && ab.items["whoosh-soft-air"].elo < 1500);
    assert.ok(
      ab.items["whoosh-fast-air"].wins === 1 &&
        ab.items["whoosh-soft-air"].status === "ban" &&
        ab.items["whoosh-soft-air"].losses === 1,
    );
    const afterUse = kit.recordUse({
      id: "whoosh-fast-air",
      category: "whoosh",
      rejected: ["whoosh-soft-air"],
      context: "scene 2 whip",
    });
    assert.ok(
      afterUse.items["whoosh-fast-air"].picks === 1 &&
        afterUse.items["whoosh-fast-air"].lastUsedAt &&
        afterUse.decisions.length === 2,
    );
  });
});

test("multi-process concurrent writes preserve every update under 6x15 Windows lock contention", async () => {
  await withTempKit(async ({ dir, file, kit }) => {
    const modUrl = pathToFileURL(resolve(import.meta.dir, "../src/sound-kit.mjs")).href;
    const workerPath = join(dir, "worker.mjs");
    writeFileSync(
      workerPath,
      `import { openSoundKit } from ${JSON.stringify(modUrl)};\nconst [file, p] = process.argv.slice(2), k = openSoundKit(file);\nfor (let i = 0; i < 15; i++) k.setItem({ id: p + "_" + i, category: "whoosh", status: "inbox", addedBy: "ai" });\n`,
    );
    const results = await Promise.all(
      [1, 2, 3, 4, 5, 6].map(async (n) => {
        const p = Bun.spawn([process.execPath, workerPath, file, `w${n}`], {
          stdout: "pipe",
          stderr: "pipe",
        });
        return { code: await p.exited, err: await new Response(p.stderr).text() };
      }),
    );
    for (const r of results) assert.equal(r.code, 0, r.err);
    assert.equal(Object.keys(kit.read().items).length, 90);
  });
});

test("corrupt sound-kit file/schema degrades safely, refuses overwrite, and rejects mismatched key/id", async () => {
  await withTempKit(({ file, kit }) => {
    kit.setItem(wItem("whoosh-fast-air", "core"));
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    parsed.items["other-key"] = parsed.items["whoosh-fast-air"];
    writeFileSync(file, JSON.stringify(parsed));
    assert.throws(() => kit.read(), /mismatched/);

    writeFileSync(file, "{ broken json");
    const { state, warning } = kit.shownWithWarning();
    assert.ok(
      Object.keys(state.items).length === 0 && warning && warning.includes("doesn't parse"),
    );
    assert.throws(() => kit.setItem({ id: "pop-crisp-ui", category: "pop-ui", status: "core" }));
    assert.equal(readFileSync(file, "utf8"), "{ broken json");
  });
});

test("watch() fires on external changes and stays silent on own writes without eagerly creating dir", async () => {
  await withTempKit(async ({ file, kit }) => {
    let externalEvents = 0,
      resolveExt;
    const extSeen = new Promise((r) => (resolveExt = r));
    const stop = kit.watch(() => ((externalEvents += 1), resolveExt()));
    try {
      kit.setItem(wItem("whoosh-fast-air", "core"));
      await new Promise((r) => setTimeout(r, 150));
      assert.equal(externalEvents, 0);
      openSoundKit(file).setItem(wItem("whoosh-soft-air", "inbox"));
      await Promise.race([
        extSeen,
        new Promise((_, rej) => setTimeout(() => rej(new Error("watch timeout")), 1500)),
      ]);
      assert.ok(externalEvents >= 1);
    } finally {
      stop();
    }
  });
});

test("classifyPopularSound maps all 8 popular categories, underscore IDs, and ignores Sonniss boilerplate", () => {
  const mk = (name, title, extra = {}) => ({ name, title, kind: "sfx", ...extra });
  const cases = [
    [LIB[0], "bgm"],
    [LIB[2], "whoosh"],
    [{ name: "sfx_whoosh_fast", kind: "sfx" }, "whoosh"],
    [{ name: "ui_pop_01", kind: "sfx" }, "pop-ui"],
    [LIB[7], "pop-ui"],
    [LIB[8], "pop-ui"],
    [LIB[9], "impact"],
    [LIB[10], "riser"],
    [LIB[11], "ambience"],
    [LIB[12], "foley-core"],
    [LIB[14], "comedy-glitch"],
    [LIB[15], "comedy-glitch"],
    [LIB[16], null],
    [
      mk("amb-dark-drone-bed", "Dark Suspense Drone Room Tone", {
        category: "ambience",
        seconds: 24,
      }),
      "ambience",
    ],
    [
      mk("son-15-seq1-15-whoosh-1-96-hk1", "Seq1.15 whoosh #1 96", {
        for: "a whoosh, riser or transition",
        category: "transitions",
      }),
      "whoosh",
    ],
    [
      mk(
        "son-16-eating-apple-bite-enjoying-chewing-breath-semi-close-take-1",
        "Eating apple, bite, enjoying, chewing, breath, semi close",
        { for: "a human voice: shout, scream or breath", category: "voices" },
      ),
      "foley-core",
    ],
    [
      mk("of-sfx-rising-cork-pops-570fa4", "Rising cork pops", {
        for: "ui; uplifting; pop; trailer; riser; bubble-pop",
        category: "clicks",
      }),
      "pop-ui",
    ],
    [
      mk("son-19-ceramic-bowl-clink-take-2", "Ceramic bowl clink take 2", {
        for: "a musical hit, note or tension tone",
        category: "musical",
      }),
      "foley-core",
    ],
  ];
  for (const [item, want] of cases) assert.equal(classifyPopularSound(item), want, item.name);
});

test("findSimilarSounds refreshes on WAL updates, excludes asset_errors & duplicate families, and guards NaN limit", async () => {
  await withTempKit(({ dir }) => {
    const dbPath = makeSemanticDb(
      dir,
      [
        { key: k(["sfx", "mixkit", "whoosh-fast-air"]), vector: [1, 0, 0, 0] },
        { key: k(["sfx", "mixkit", "whoosh-soft-air"]), vector: [0.95, 0.3, 0, 0] },
        { key: k(["sfx", "mixkit", "whoosh-soft-air-2"]), vector: [0.96, 0.28, 0, 0] },
        { key: k(["sfx", "sonniss", "whoosh-heavy-spin"]), vector: [0.9, 0.4, 0, 0] },
      ],
      { wal: true, errors: [k(["sfx", "sonniss", "whoosh-heavy-spin"])] },
    );
    const first = findSimilarSounds("whoosh-fast-air", LIB, {
      semanticDb: dbPath,
      limit: Number("abc"),
    });
    assert.equal(first.mode, "vector");
    assert.equal(first.hits.length, 1);
    assert.ok(
      !first.hits.some((h) => h.name === "whoosh-heavy-spin" || h.name === "whoosh-fast-air-2"),
    );

    const db = new Database(dbPath);
    let afterWal;
    try {
      const keyPop = k(["sfx", "mixkit", "pop-crisp-ui"]);
      db.query("INSERT INTO assets VALUES (?,?,?)").run(
        keyPop,
        "h1",
        JSON.stringify({ key: keyPop }),
      );
      db.query("INSERT INTO jobs VALUES (?,0,'fp1','{}','done',NULL)").run(keyPop);
      db.query("INSERT INTO cache VALUES (?,'fp1',?,'{}')").run(
        keyPop,
        encodeVec([0.7, 0.7, 0, 0]),
      );
      afterWal = findSimilarSounds("whoosh-fast-air", LIB, { semanticDb: dbPath, limit: 5 });
    } finally {
      db.close();
    }
    assert.equal(afterWal.mode, "vector");
    assert.ok(afterWal.hits.some((h) => h.name === "pop-crisp-ui"));

    const bgmRes = findSimilarSounds("bgm-tense-pulse", LIB, { semanticDb: dbPath, limit: 5 });
    assert.equal(bgmRes.mode, "metadata");
    assert.ok(bgmRes.hits.every((h) => h.kind === "bgm"));
  });
});

test("recommendCoreSounds ranks core items with vector cosine MMR, distinct-family diversity, Rocchio ban repulsion, and filters", async () => {
  await withTempKit(({ dir, kit }) => {
    const missingDb = join(dir, "missing.sqlite");
    assert.equal(
      recommendCoreSounds(kit.read(), LIB, { category: "whoosh", semanticDb: missingDb }).mode,
      "empty",
    );

    const lib = [
      { name: "w-anchor", kind: "sfx", category: "transitions", seconds: 0.5, family: "fam-a" },
      { name: "w-clone", kind: "sfx", category: "transitions", seconds: 0.5, family: "fam-b" },
      { name: "w-diverse", kind: "sfx", category: "transitions", seconds: 0.5, family: "fam-c" },
      { name: "w-banned", kind: "sfx", category: "transitions", seconds: 0.5, family: "fam-d" },
    ];
    const mmrDb = makeSemanticDb(dir, [
      { key: k(["sfx", "mixkit", "w-anchor"]), vector: [1, 0, 0, 0] },
      { key: k(["sfx", "mixkit", "w-clone"]), vector: [0.99, 0.05, 0, 0] },
      { key: k(["sfx", "mixkit", "w-diverse"]), vector: [0.7, 0.7, 0, 0] },
      { key: k(["sfx", "mixkit", "w-banned"]), vector: [0, 0, 1, 0] },
    ]);
    kit.setItem(wItem("w-anchor", "core"));
    kit.setItem(wItem("w-clone", "core"));
    kit.setItem(wItem("w-diverse", "core"));
    kit.setItem(wItem("w-banned", "ban"));
    assert.deepEqual(
      recommendCoreSounds(kit.read(), lib, {
        category: "whoosh",
        topN: 2,
        semanticDb: mmrDb,
        favoriteIds: new Set(["w-anchor"]),
      }).picks.map((p) => p.id),
      ["w-anchor", "w-diverse"],
    );
  });

  await withTempKit(({ dir, kit }) => {
    const missingDb = join(dir, "missing.sqlite");
    const dbPath = makeSemanticDb(dir, [
      { key: k(["sfx", "mixkit", "whoosh-fast-air"]), vector: [1, 0, 0, 0] },
      { key: k(["sfx", "mixkit", "whoosh-soft-air"]), vector: [0.4, 0.9, 0, 0] },
      { key: k(["sfx", "sonniss", "whoosh-heavy-spin"]), vector: [0, 0, 1, 0] },
      { key: k(["sfx", "custom", "unlisted-anchor"]), vector: [0, 0, 1, 0] },
    ]);
    kit.setItem(wItem("whoosh-fast-air", "core", { tags: ["short", "air", "soft-hit"] }));
    kit.setItem(wItem("whoosh-soft-air", "core", { tags: ["soft", "air"] }));
    kit.setItem(wItem("whoosh-heavy-spin", "ban", { tags: ["heavy"] }));
    kit.setItem({
      id: "amb-soft-rain-bed",
      category: "ambience",
      status: "core",
      tags: ["room-tone"],
    });
    kit.setItem(wItem("ghost-sound-not-in-lib", "core"));

    const recPicks = (opts, db = missingDb) =>
      recommendCoreSounds(kit.read(), LIB, { category: "whoosh", semanticDb: db, ...opts });
    const rec = recPicks(
      { query: "short air", topN: 2, favoriteIds: new Set(["whoosh-fast-air"]) },
      dbPath,
    );
    assert.equal(rec.mode, "hybrid-vector-mmr");
    assert.deepEqual(
      rec.picks.map((p) => p.id),
      ["whoosh-fast-air", "whoosh-soft-air"],
    );
    assert.equal(recPicks({ durMin: null, durMax: "" }).picks.length, 3);
    assert.deepEqual(
      recPicks({ durMin: 0.49, durMax: 0.51 }).picks.map((p) => p.id),
      ["whoosh-soft-air"],
    );
    assert.deepEqual(recPicks({ durMin: 1.0, durMax: 2.0 }).picks, []);

    kit.setItem(wItem("whoosh-heavy-spin", "core", { tags: ["heavy"] }));
    const cooled = recPicks({ recentIds: ["whoosh-fast-air"] });
    assert.ok(
      cooled.picks.some((p) => p.id === "whoosh-fast-air" && p.why.includes("recently used (-)")),
    );
    assert.equal(
      recPicks({ refSound: "unlisted-anchor" }, dbPath).picks[0].id,
      "whoosh-heavy-spin",
    );
    const amb = recPicks({ category: "ambience", query: "room-tone" });
    assert.ok(amb.picks[0].why.some((w) => w.startsWith("tag match")));
  });
});

const makeTestApi = ({ dir, kit, sent }) => {
  const fav = openFavorites(join(dir, "favorites.json"));
  const fakeFilm = {
    NAME: "test-film",
    PROJECT: dir,
    WORK: dir,
    PUBLIC: dir,
    ratio: () => "9:16",
    readChoices: () => ({}),
    shotComments: () => ({}),
    contract: () => ({}),
    pageSays: () => {},
    sound: { read: () => ({ version: 1, data: { beds: [], sfx: [] } }), library: () => LIB },
    liveLanes: () => true,
  };
  return createApi(fakeFilm, {
    page: () => "",
    events: new Set(),
    send: (ev, data) => sent.push([ev, data]),
    favorites: fav,
    soundKit: kit,
    soundKitSemanticDb: join(dir, "missing.sqlite"),
  });
};

test("Live Studio API covers item CRUD, batch, ab resolve, use no-op guard, similar, recommend, 400 validation, and corrupt 409 guards", async () => {
  await withTempKit(async ({ dir, file, kit }) => {
    const sent = [],
      api = makeTestApi({ dir, kit, sent });
    const post = (u, b) =>
      api.request(u, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(b),
      });
    const getJ = async (u) => (await api.request(u)).json();
    const postJ = async (u, b) => (await post(u, b)).json();

    assert.equal((await post("/api/sound-kit/ab", {})).status, 400);
    assert.equal(
      (await api.request("/api/sound-kit/item/never-existed", { method: "DELETE" })).status,
      200,
    );
    assert.equal((await post("/api/sound-kit/use", { id: "untracked-one" })).status, 200);
    assert.ok(sent.length === 0 && !existsSync(file));

    assert.equal((await getJ("/api/sound-kit")).categories.length, 8);
    assert.equal(
      (await postJ("/api/sound-kit/item", wItem("whoosh-fast-air", "core"))).items[
        "whoosh-fast-air"
      ].status,
      "core",
    );
    const p2 = await postJ("/api/sound-kit/item", {
      id: "whoosh-fast-air",
      category: "whoosh",
      note: "clean whip",
    });
    assert.ok(
      p2.items["whoosh-fast-air"].status === "core" &&
        p2.items["whoosh-fast-air"].note === "clean whip",
    );
    const delJ = await (
      await api.request("/api/sound-kit/item/whoosh-fast-air", { method: "DELETE" })
    ).json();
    assert.equal(Object.hasOwn(delJ.items, "whoosh-fast-air"), false);
    assert.equal(
      (await api.request("/api/sound-kit/item/__proto__", { method: "DELETE" })).status,
      400,
    );
    assert.ok(sent.some(([ev]) => ev === "sound-kit"));

    const b1 = await postJ("/api/sound-kit/batch", {
      items: [
        wItem("whoosh-fast-air", "core", { tags: ["short"] }),
        wItem("whoosh-soft-air", "inbox"),
      ],
      skipExisting: true,
    });
    assert.equal(b1.added, 2);
    const ab = await postJ("/api/sound-kit/ab", {
      slots: ["whoosh-fast-air", "whoosh-soft-air"],
      resolve: {
        winner: "whoosh-fast-air",
        rejected: ["whoosh-soft-air"],
        category: "whoosh",
        reason: "punchy",
        clearTray: true,
      },
    });
    assert.ok(ab.abSlots.length === 0 && ab.items["whoosh-fast-air"].wins === 1);
    const used = await postJ("/api/sound-kit/use", {
      id: "whoosh-fast-air",
      category: "whoosh",
      rejected: ["whoosh-soft-air"],
    });
    assert.equal(used.items["whoosh-fast-air"].picks, 1);

    const recU = "/api/sound-kit/recommend";
    const sim = await getJ("/api/sound-kit/similar?name=whoosh-soft-air&excludeCore=1&limit=");
    assert.ok(!sim.hits.some((h) => h.name === "whoosh-fast-air"));
    const rec = await getJ(
      `${recU}?category=whoosh&q=short&top=3&durMin=0.1&durMax=0.8&ref=whoosh-fast-air`,
    );
    assert.equal(rec.picks[0].id, "whoosh-fast-air");

    for (const u of [
      "/api/sound-kit/similar?name=__proto__",
      "/api/sound-kit/similar?name=whoosh-fast-air&limit=0",
      `${recU}?category=bogus`,
      `${recU}?ref=__proto__`,
      `${recU}?durMin=abc`,
      `${recU}?durMax=-1`,
      `${recU}?durMin=2&durMax=1`,
      `${recU}?top=0`,
    ]) {
      assert.equal((await api.request(u)).status, 400, u);
    }

    writeFileSync(file, "{ broken");
    const cg = await getJ("/api/sound-kit");
    assert.ok(cg.warning && cg.warning.includes("doesn't parse") && !cg.warning.includes(dir));
    assert.equal(
      (
        await post("/api/sound-kit/item", {
          id: "pop-crisp-ui",
          category: "pop-ui",
          status: "core",
        })
      ).status,
      409,
    );
    assert.equal(
      (await api.request("/api/sound-kit/item/whoosh-fast-air", { method: "DELETE" })).status,
      409,
    );
  });
});

test("removeItems, ban pruning, pass status semantics, and atomic restoreSnapshot/API work end-to-end", async () => {
  await withTempKit(async ({ dir, file, kit }) => {
    kit.removeItem("never-existed");
    assert.equal(existsSync(file), false);

    kit.setItem(wItem("whoosh-fast-air", "core"));
    kit.setAb(["whoosh-fast-air", "whoosh-soft-air"]);
    const removed = kit.removeItem("whoosh-fast-air");
    assert.equal(Object.hasOwn(removed.items, "whoosh-fast-air"), false);
    assert.deepEqual(removed.abSlots, ["whoosh-soft-air"]);

    kit.setItem(wItem("whoosh-fast-air", "inbox"));
    kit.setAb(["whoosh-fast-air", "whoosh-soft-air"]);
    assert.deepEqual(kit.setItem(wItem("whoosh-fast-air", "ban")).abSlots, ["whoosh-soft-air"]);
    kit.setAb(["whoosh-soft-air", "whoosh-heavy-spin", "whoosh-gentle-swoosh"]);
    const afterRes = kit.resolveAb({
      winner: "whoosh-soft-air",
      rejected: ["whoosh-heavy-spin"],
      category: "whoosh",
      banRejected: true,
      clearTray: false,
    });
    assert.equal(afterRes.items["whoosh-heavy-spin"].status, "ban");
    assert.deepEqual(afterRes.abSlots, ["whoosh-soft-air", "whoosh-gentle-swoosh"]);
    const bSkip = kit.batchSet([wItem("whoosh-soft-air", "ban")], { skipExisting: true });
    assert.deepEqual(bSkip.state.abSlots, ["whoosh-soft-air", "whoosh-gentle-swoosh"]);
    const bb = kit.batchSet([
      wItem("whoosh-gentle-swoosh", "ban"),
      wItem("whoosh-soft-air", "ban"),
      wItem("whoosh-soft-air", "core"),
    ]);
    assert.equal(bb.state.items["whoosh-gentle-swoosh"].status, "ban");
    assert.equal(bb.state.items["whoosh-soft-air"].status, "core");
    assert.deepEqual(bb.state.abSlots, ["whoosh-soft-air"]);

    kit.setItem(wItem("whoosh-fast-air", "core"));
    kit.setItem(wItem("whoosh-soft-air", "pass"));
    kit.setAb(["whoosh-fast-air", "whoosh-soft-air"]);
    assert.deepEqual(summarizeSoundKit(kit.read()).byCategory.whoosh, {
      inbox: 0,
      core: 1,
      pass: 1,
      ban: 2,
      total: 4,
    });
    const sk = kit.batchSet([wItem("whoosh-soft-air", "inbox", { addedBy: "ai" })], {
      skipExisting: true,
    });
    assert.equal(sk.skipped, 1);
    const rec = recommendCoreSounds(kit.read(), LIB, {
      category: "whoosh",
      topN: 5,
      semanticDb: join(dir, "missing.sqlite"),
    });
    assert.deepEqual(
      rec.picks.map((p) => p.id),
      ["whoosh-fast-air"],
    );
    const api = makeTestApi({ dir, kit, sent: [] });
    const simRes = await (
      await api.request("/api/sound-kit/similar?name=whoosh-fast-air&limit=10")
    ).json();
    const simHits = simRes.hits.map((h) => h.name);
    assert.ok(simHits.includes("whoosh-soft-air") && !simHits.includes("whoosh-heavy-spin"));
    assert.equal(kit.recordUse({ id: "whoosh-soft-air" }).items["whoosh-soft-air"].status, "core");

    const prev = structuredClone(kit.read()),
      it = (k) => prev.items[k];
    const resolved = kit.resolveAb({
      winner: "whoosh-fast-air",
      rejected: ["whoosh-soft-air"],
      category: "whoosh",
      reason: "punchy",
    });
    assert.ok(resolved.items["whoosh-fast-air"].elo > 1500);
    const restoreReq = (body) =>
      api.request("/api/sound-kit/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    assert.equal(
      (await restoreReq({ items: { "whoosh-fast-air": resolved.items["whoosh-soft-air"] } }))
        .status,
      400,
    );
    const undoRes = await restoreReq({
      items: { "whoosh-fast-air": it("whoosh-fast-air"), "whoosh-soft-air": it("whoosh-soft-air") },
      abSlots: prev.abSlots,
      decisions: prev.decisions,
    });
    assert.equal(undoRes.status, 200);
    const undone = await undoRes.json(),
      uFast = undone.items["whoosh-fast-air"];
    assert.ok(uFast.elo === it("whoosh-fast-air").elo && uFast.wins === it("whoosh-fast-air").wins);
    assert.ok(
      undone.items["whoosh-soft-air"].losses === it("whoosh-soft-air").losses &&
        undone.decisions.length === prev.decisions.length,
    );
    kit.setAb(["whoosh-fast-air", "whoosh-soft-air"]);
    assert.deepEqual(
      kit.restoreSnapshot({ items: { "whoosh-fast-air": { ...uFast, status: "ban" } } }).abSlots,
      ["whoosh-soft-air"],
    );
  });
});

test("Favorites boost recommendations, legacy tier removal preserves star, and 0-5 rating / displayName / tags / customViews / CLI / find work", async () => {
  await withTempKit(async ({ dir, file, kit }) => {
    kit.setItem({
      id: "whoosh-fast-air",
      category: "whoosh",
      status: "core",
      rating: 5,
      displayName: "Zack Hero Whip",
      tags: ["whip", "TAG-1"],
      note: "sig",
    });
    kit.setItem({ id: "whoosh-soft-air", category: "whoosh", status: "core", rating: 2 });
    kit.setItem({ id: "whoosh-heavy-spin", category: "whoosh", status: "inbox" });
    const api = makeTestApi({ dir, kit, sent: [] });
    assert.equal(
      (
        await api.request("/api/sound-kit/item", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            id: "whoosh-heavy-spin",
            category: "whoosh",
            status: "core",
            tier: 1,
          }),
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await api.request("/api/sound-kit/item", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id: "whoosh-fast-air", category: "whoosh", rating: 6 }),
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await api.request("/api/favorites", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind: "sounds", id: "whoosh-soft-air", on: true }),
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await api.request("/api/favorites", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind: "sounds", id: "whoosh-heavy-spin", on: true }),
        })
      ).status,
      200,
    );
    const rec = await (
      await api.request("/api/sound-kit/recommend?category=whoosh&minRating=4")
    ).json();
    assert.deepEqual(
      rec.picks.map((p) => p.id),
      ["whoosh-fast-air"],
    );
    assert.ok(rec.picks[0].why.some((w) => w.includes("5/5")));

    kit.setItem({ id: "whoosh-fast-air", category: "whoosh", displayName: "" });
    assert.equal(kit.read().items["whoosh-fast-air"].displayName, "");
    const v1 = kit.saveCustomView({
      name: "My Views",
      icon: "x",
      scope: "core",
      tags: ["Whip"],
      categories: ["whoosh"],
      minRating: 4,
      groupMode: "selected-vs-other",
      sortBy: "stars-desc",
    });
    assert.deepEqual(v1.customViews[0].tags, ["whip"]);
    assert.ok(collectAllKitTags(v1).includes("whip"));

    const pv = await api.request("/api/sound-kit/views", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Drops",
        icon: "d",
        scope: "core",
        tags: ["drop"],
        categories: ["impact"],
        minRating: 5,
        groupMode: "none",
        sortBy: "stars-desc",
      }),
    });
    assert.equal(pv.status, 200);
    assert.equal(
      (await api.request("/api/sound-kit/views/BAD ID!", { method: "DELETE" })).status,
      400,
    );
    assert.equal(
      (await api.request("/api/sound-kit/views/drops", { method: "DELETE" })).status,
      200,
    );

    await runSoundKitCli(
      [
        "keep",
        "whoosh-soft-air",
        "--category",
        "whoosh",
        "--name",
        "Soft Whip",
        "--tags",
        "breeze,soft",
      ],
      { kitFile: file, library: LIB },
    );
    await runSoundKitCli(["set", "whoosh-soft-air", "--rating", "4"], {
      kitFile: file,
      library: LIB,
    });
    assert.equal(kit.read().items["whoosh-soft-air"].rating, 4);
    const cliRec = JSON.parse(
      await runSoundKitCli(["recommend", "--category", "whoosh", "--min-rating", "4", "--json"], {
        kitFile: file,
        library: LIB,
        semanticDb: join(dir, "missing.sqlite"),
      }),
    );
    assert.deepEqual(
      cliRec.picks.map((p) => p.id),
      ["whoosh-fast-air", "whoosh-soft-air"],
    );

    const entries = [
      {
        kind: "sfx",
        id: "whoosh-soft-air",
        cat: "transitions",
        title: "Soft Air",
        about: "",
        src: "mixkit",
        secs: 0.5,
        data: { seconds: 0.5 },
      },
    ];
    const found = await findRun(
      ["Soft Whip", "--kind", "sfx"],
      entries,
      undefined,
      undefined,
      favoriteLists(join(dir, "no-favs")),
      undefined,
      kit,
    );
    assert.ok(
      found.includes("whoosh-soft-air") &&
        found.includes("Soft Whip (Soft Air)") &&
        found.includes("#breeze"),
    );

    const legacy = kit.setItem({ id: "old", category: "whoosh", status: "core" });
    legacy.items.old.tier = 1;
    writeFileSync(file, JSON.stringify(legacy));
    writeFileSync(join(dir, "favorites.json"), "{broken");
    assert.equal((await api.request("/api/sound-kit/item/old", { method: "DELETE" })).status, 500);
    writeFileSync(join(dir, "favorites.json"), "{}");
    assert.equal((await api.request("/api/sound-kit/item/old", { method: "DELETE" })).status, 200);
    assert.ok((await (await api.request("/api/favorites")).json()).sounds.includes("old"));
  });
});
