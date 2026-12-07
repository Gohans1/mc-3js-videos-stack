import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { createActivity } from "../src/activity.mjs";
import { createApi } from "../src/api.mjs";
import { openEditProtection, warnProtectedEdits } from "../src/edit-protection.mjs";
import { filmVersion, filmVersionAsync } from "../src/film-version.mjs";
import { openFilm } from "../src/film.mjs";
import { markDone, sendChange } from "../src/note-cli.mjs";
import { noteDetailFormat } from "../src/note-detail.mjs";
import { createNotes } from "../src/notes.mjs";

const NOTES_SCRIPT = join(import.meta.dirname, "../notes.mjs");
const COLLAB = join(import.meta.dirname, "../collab.mjs");

const makeDir = (t, prefix = "npc-") => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  return dir;
};

const captureWarnings = (project) => {
  const lines = [];
  const orig = console.error;
  console.error = (...args) => lines.push(args.join(" "));
  try {
    warnProtectedEdits(project);
  } finally {
    console.error = orig;
  }
  return lines;
};

const runCollab = async (args, { cwd, stdin } = {}) => {
  const proc = Bun.spawn([process.execPath, COLLAB, ...args], {
    cwd,
    stdin: stdin === undefined ? "ignore" : new Response(stdin),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [status, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return { status, stdout, stderr };
};

test("filmVersion returns git describe for tracked films and deterministic local-<8hex> for untracked/gitignored/non-git films", async (t) => {
  const repo = makeDir(t, "fv-repo-");
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  const wr = (p, v) => writeFileSync(p, v);
  const mkFilm = (root, name, scene = "export const v = 1;\n") => {
    mkdirSync(join(root, "src/timeline"), { recursive: true });
    wr(join(root, "package.json"), JSON.stringify({ name }));
    wr(join(root, "src/scene.ts"), scene);
  };
  git("init", "-q");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  wr(join(repo, ".gitignore"), "films/\n");

  const trackedFilm = join(repo, "tracked-film"),
    isLocal = (v) => /^local-[0-9a-f]{8}$/.test(v),
    eqBoth = async (d, e) => assert.ok(filmVersion(d) === e && (await filmVersionAsync(d)) === e);
  mkFilm(trackedFilm, "tracked-film");
  git("add", ".gitignore", "tracked-film");
  git("commit", "-q", "-m", "init");

  const commitHash = git("rev-parse", "--short", "HEAD");
  await eqBoth(trackedFilm, commitHash);
  wr(join(trackedFilm, "src/scene.ts"), "export const v = 2;\n");
  await eqBoth(trackedFilm, `${commitHash}-dirty`);

  const ignoredFilm = join(repo, "films/local-one");
  mkFilm(ignoredFilm, "local-one", "export const x = 1;\n");
  wr(join(ignoredFilm, "src/timeline/cam.json"), "[]\n");
  const v1 = filmVersion(ignoredFilm);
  assert.ok(isLocal(v1) && !v1.includes(commitHash));
  assert.equal(await filmVersionAsync(ignoredFilm), v1);

  mkdirSync(join(ignoredFilm, "renders/live"), { recursive: true });
  mkdirSync(join(ignoredFilm, "notes"), { recursive: true });
  wr(join(ignoredFilm, "renders/draft.mp4"), "fake-video");
  wr(join(ignoredFilm, "notes/notes.jsonl"), '{"id":"n1"}\n');
  assert.equal(filmVersion(ignoredFilm), v1);

  wr(join(ignoredFilm, "src/timeline/cam.json"), '[{"t":0}]\n');
  const v2 = filmVersion(ignoredFilm);
  assert.ok(isLocal(v2) && v2 !== v1);
  wr(join(ignoredFilm, "package.json"), JSON.stringify({ name: "local-one-v2" }));
  const v3 = filmVersion(ignoredFilm);
  assert.ok(isLocal(v3) && v3 !== v2);

  const untrackedFilm = join(repo, "untracked/film-a");
  mkFilm(untrackedFilm, "film-a", "export const a = 1;\n");
  assert.ok(isLocal(filmVersion(untrackedFilm)));

  const outsideFilm = makeDir(t, "fv-outside-");
  mkFilm(outsideFilm, "outside", "export const a = 1;\n");
  const outV = filmVersion(outsideFilm);
  assert.ok(isLocal(outV));
  assert.equal(await filmVersionAsync(outsideFilm), outV);

  const externalSecret = join(makeDir(t, "fv-ext-"), "secret.txt");
  wr(externalSecret, "outside-content");
  try {
    symlinkSync(externalSecret, join(outsideFilm, "src/escape.ts"));
    assert.equal(filmVersion(outsideFilm), outV);
  } catch {}
});

test("POST /api/notes persists staleBuild:true with local-<8hex> version, and note-detail + notes.mjs render timestamp, staleBuild warning, and version mismatch", async (t) => {
  const dir = makeDir(t, "note-prov-");
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "prov-film" }));
  writeFileSync(join(dir, "src/scene.ts"), "export const rev = 1;\n");
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ voice: { lines: [] }, beats: {} }));

  const v1 = filmVersion(dir);
  assert.match(v1, /^local-[0-9a-f]{8}$/);

  const activity = createActivity(() => {});
  const film = openFilm(dir, { send: () => {}, activity });
  const app = createApi(film, {
    page: { dir, html: () => "<!doctype html><head></head>", error: () => null },
    events: new Set(),
    send: () => {},
    activity,
  });
  const postNote = (id, at, tSec, frame, text, staleBuild) =>
    app.request("/api/notes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        note: { id, at, t: tSec, time: `00:0${tSec}.000`, frame, shot: 0, text, staleBuild },
      }),
    });

  try {
    assert.equal(
      (await postNote("st1", "2026-11-19T18:22:10.452Z", 4.5, 135, "hand clips desk", true)).status,
      200,
    );
    assert.equal(
      (await postNote("cl1", "2026-11-19T18:25:00.000Z", 5, 150, "camera too tight", false)).status,
      200,
    );

    const saved = createNotes(dir).read();
    assert.ok(saved.length === 2 && saved[0].version === v1 && saved[0].staleBuild === true);
    assert.ok(saved[1].version === v1 && !("staleBuild" in saved[1]));

    const fmt = noteDetailFormat({ root: dir, dir: join(dir, "no-lessons"), currentVersion: v1 });
    const sameOut = fmt({ ...saved[0], n: 1 }, false, undefined).join("\n");
    assert.ok(
      sameOut.includes(`said about version: ${v1}`) && sameOut.includes("2026-11-19T18:22:10Z"),
    );
    assert.ok(
      !sameOut.includes("differs from current") &&
        sameOut.includes("⚠ captured on an older Studio build"),
    );

    const cleanOut = fmt({ ...saved[1], n: 2 }, false, undefined).join("\n");
    assert.ok(!cleanOut.includes("older Studio") && cleanOut.includes("2026-11-19T18:25:00Z"));
    const baseN = { n: 3, id: "nv1", t: 1, time: "00:01.000", shot: 0, text: "no version" };
    const tAt = fmt({ ...baseN, at: "2026-11-19T19:00:05.999Z" }, false, undefined).join("\n");
    assert.ok(tAt.includes("written at 2026-11-19T19:00:05Z"));
    const badAt = fmt({ ...baseN, at: 1e20, text: "bad date" }, false, undefined).join("\n");
    assert.ok(badAt.includes("NOTE: bad date") && !badAt.includes("written at"));

    writeFileSync(join(dir, "src/scene.ts"), "export const rev = 2;\n");
    const v2 = filmVersion(dir);
    assert.notEqual(v2, v1);

    const env = { ...process.env, MC_LESSONS: join(dir, "no-lessons") };
    const runNotes = (...args) =>
      execFileSync(process.execPath, [NOTES_SCRIPT, ...args], { cwd: dir, encoding: "utf8", env });
    const listOut = runNotes();
    assert.ok(listOut.includes(`Film now: ${v2}.`) && listOut.includes("[older build]"));
    const detailOut = runNotes("st1");
    assert.ok(detailOut.includes(`said about version: ${v1} (differs from current ${v2})`));
    assert.ok(detailOut.includes("2026-11-19T18:22:10Z"));
    assert.ok(detailOut.includes("⚠ captured on an older Studio build before reload"));

    await sendChange(dir, "cl1", { claim: true });
    await markDone(dir, "cl1", "widened shot", { rating: 8, noAfterReason: "unit test" });
    const cl1 = createNotes(dir)
      .read()
      .find((n) => n.id === "cl1");
    assert.equal(cl1.fixes[0].checkpoint, v2);
  } finally {
    film.stop?.();
  }
});

test("warnProtectedEdits resolves /@<uuid>/p and /@<uuid> to human-readable short IDs and (t=<sec>s)", (t) => {
  const project = makeDir(t, "warn-ptr-");
  mkdirSync(join(project, "src/timeline"), { recursive: true });
  const uuid1 = "550e8400-e29b-41d4-a716-446655440000",
    uuid2 = "a1b2c3d4-1111-2222-3333-444455556666";
  const initial = [
    { id: uuid1, t: 13.7, p: [0, 2, 5], l: [0, 1, 0], fov: 45 },
    { id: uuid2, t: 0, p: [1, 2, 3], l: [0, 0, 0], fov: 50 },
  ];
  const human = [
    { id: uuid1, t: 13.7, p: [2, 3, 6], l: [0, 1, 0], fov: 45 },
    { id: uuid2, t: 0, p: [1, 2, 3], l: [0, 0, 0], fov: 60 },
  ];
  const runProt = (rel, init, next) => {
    writeFileSync(join(project, rel), JSON.stringify(next));
    const p = openEditProtection(project, rel, { orderedRows: true });
    p.remember("v1", init);
    p.protect(init, next, "person");
    p.remember("v2", next);
    p.reconcile(init, () => []);
  };
  runProt("src/timeline/cam.json", initial, human);
  const warnings = captureWarnings(project);
  assert.ok(warnings.length === 1 && warnings[0].includes("/@550e8400/p (t=13.7s)"));
  assert.ok(warnings[0].includes("/@a1b2c3d4/fov (t=0s)") && !warnings[0].includes(uuid1));

  const row0 = { id: "s0", t: 0, name: "open" };
  const row1 = { id: "deadbeef-0000-1111-2222-333344445555", t: 8.25, name: "cut" };
  runProt("src/timeline/shots.json", [row0, row1], [row0]);
  const sWarn = captureWarnings(project).find((w) => w.includes("src/timeline/shots.json"));
  assert.ok(sWarn && sWarn.includes("/@deadbeef (t=8.25s)"), sWarn);
});

const setupCollabFilm = (t, prefix, { keyFiles, initDocs = true } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), `${prefix}-`));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "renders/live"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), "export {};\n");
  const pkgPath = join(dir, "package.json"),
    wr = (p, v) => writeFileSync(p, JSON.stringify(v));
  const writePkg = (kf) =>
    wr(pkgPath, {
      name: prefix,
      "live-studio": {
        camTimeline: "src/timeline/cam.json",
        shotsTimeline: "src/timeline/shots.json",
        ...(kf ? { keyFiles: kf } : {}),
      },
    });
  writePkg(keyFiles);
  const camFile = join(dir, "src/timeline/cam.json"),
    shotsFile = join(dir, "src/timeline/shots.json"),
    castFile = join(dir, "src/timeline/cast.json"),
    placedFile = join(dir, "src/timeline/placed.json");
  if (initDocs) {
    wr(camFile, [
      { id: "k0", t: 0, p: [0, 1, 5], l: [0, 1, 0], fov: 45 },
      { id: "k1", t: 4, cut: true, p: [1, 1, 5], l: [0, 1, 0], fov: 50 },
    ]);
    wr(shotsFile, [
      { id: "s0", t: 0, name: "open" },
      { id: "s1", t: 4, name: "cut" },
    ]);
    wr(castFile, { elon: [{ t: 0, x: 1, z: 2 }] });
    wr(placedFile, {});
  }
  const activity = createActivity(() => {}),
    film = openFilm(dir, { send: () => {}, activity }),
    app = createApi(film, { page: { dir, html: () => "" }, events: new Set(), activity }),
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.fetch });
  wr(join(dir, "renders/live/studio.json"), { project: dir, port: server.port });
  t.after(() => {
    server.stop(true);
    film.stop?.();
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  return { dir, pkgPath, writePkg, wr, camFile, shotsFile, castFile, placedFile, film, app };
};

test("collab CLI supports lean notices (--full), write --quiet, keyFiles edit names, and atomic write-many via /api/together", async (t) => {
  const { dir, wr, camFile, shotsFile, castFile, placedFile, film } = setupCollabFilm(
    t,
    "collab-ergo",
    {
      keyFiles: { "src/timeline/cast.json": "cast", "src/timeline/placed.json": "placed" },
      initDocs: false,
    },
  );
  const camUuid = "550e8400-e29b-41d4-a716-446655440000",
    k0 = { id: "k0", t: 0, p: [0, 1, 5], l: [0, 1, 0], fov: 45 },
    k1 = { id: camUuid, t: 13.7, cut: true, p: [2, 1, 5], l: [0, 1, 0], fov: 50 };
  wr(camFile, [k0, k1]);
  wr(shotsFile, [
    { id: "s0", t: 0, name: "open" },
    { id: "s1", t: 13.7, name: "cut" },
  ]);
  wr(castFile, { elon: [{ t: 0, x: 1, z: 2 }] });
  wr(placedFile, {});

  const cam0 = film.cam.read();
  film.cam.write(cam0.version, [k0, { ...k1, p: [3, 2, 6] }]);
  wr(camFile, [k0, k1]);
  film.cam.read();

  const cli = (args, stdin) =>
    runCollab(args, { cwd: dir, ...(stdin === undefined ? {} : { stdin: JSON.stringify(stdin) }) });
  const cliJson = async (args, stdin) => JSON.parse((await cli(args, stdin)).stdout);
  const readJ = (p) => JSON.parse(readFileSync(p, "utf8"));

  const leanJson = await cliJson(["read", "cam"]);
  assert.ok(leanJson.notices.length === 1 && !("incoming" in leanJson.notices[0]));
  assert.equal(leanJson.notices[0].kind, "retained");
  assert.deepEqual(leanJson.notices[0].retained, [`/@${camUuid}/p`]);
  assert.deepEqual(leanJson.notices[0].pathLabels, ["/@550e8400/p (t=13.7s)"]);

  const fullJson = await cliJson(["read", "cam", "--full"]);
  assert.deepEqual(fullJson.notices[0].incoming[1].p, [2, 1, 5]);
  const auditPath = join(dir, ".studio/collaboration/notices.jsonl");
  assert.deepEqual(
    JSON.parse(readFileSync(auditPath, "utf8").trim().split("\n")[0]).incoming[1].p,
    [2, 1, 5],
  );

  const quietOut = await cliJson(["write", "cam", "-", "--quiet"], {
    base: leanJson.version,
    data: [k0, { ...leanJson.data[1], fov: 55 }],
  });
  assert.ok(quietOut.ok && quietOut.doc === "cam" && !("data" in quietOut));
  assert.deepEqual(quietOut.retained, []);
  const staleQuiet = await cli(["write", "cam", "-", "--quiet"], {
    base: "stale-v0",
    data: [k0, k1],
  });
  assert.ok(staleQuiet.status === 1 && JSON.parse(staleQuiet.stdout).conflict);

  assert.deepEqual((await cliJson(["read", "cast"])).data, { elon: [{ t: 0, x: 1, z: 2 }] });
  const badName = await cli(["read", "nonexistent"]);
  assert.ok(badName.status === 2 && /unknown document/i.test(badName.stderr));
  for (const args of [
    ["read", "cam", "--quiet"],
    ["write", "cam", "-", "--full"],
    ["read", ""],
    ["read", "keys/00"],
  ]) {
    assert.equal((await cli(args)).status, 2);
  }

  const [curCam, curShots, curCast] = await Promise.all([
    cliJson(["read", "cam"]),
    cliJson(["read", "shots"]),
    cliJson(["read", "cast"]),
  ]);
  const camBefore = readFileSync(camFile, "utf8"),
    shotsBefore = readFileSync(shotsFile, "utf8");
  const staleMany = await cli(["write-many", "-"], {
    writes: {
      cam: { base: cam0.version, data: [curCam.data[0], { ...curCam.data[1], t: 15 }] },
      shots: { base: curShots.version, data: [curShots.data[0], { ...curShots.data[1], t: 15 }] },
    },
  });
  assert.ok(staleMany.status === 1 && JSON.parse(staleMany.stdout).conflict);
  assert.ok(
    readFileSync(camFile, "utf8") === camBefore && readFileSync(shotsFile, "utf8") === shotsBefore,
  );

  const ck = { base: curCast.version, data: curCast.data };
  for (const writes of [
    { cast: ck, "keys/0": ck },
    { "keys/0": ck, "keys/00": ck },
  ]) {
    assert.equal((await cli(["write-many", "-"], { writes })).status, 2);
  }

  const okMany = await runCollab(["write-many", "-", "--quiet"], {
    cwd: dir,
    stdin: `\uFEFF${JSON.stringify({
      writes: {
        cam: { base: curCam.version, data: [curCam.data[0], { ...curCam.data[1], t: 15.2 }] },
        shots: {
          base: curShots.version,
          data: [curShots.data[0], { ...curShots.data[1], t: 15.2 }],
        },
        cast: { base: curCast.version, data: { elon: [{ t: 0, x: 9, z: 9 }] } },
      },
    })}`,
  });
  assert.ok(okMany.status === 0 && !("files" in JSON.parse(okMany.stdout)), okMany.stderr);
  assert.ok(readJ(camFile)[1].t === 15.2 && readJ(shotsFile)[1].t === 15.2);
  assert.deepEqual(readJ(castFile), { elon: [{ t: 0, x: 9, z: 9 }] });
  const protN =
    film.shots.collaboration().protected.length + film.keyFiles[0].collaboration().protected.length;
  assert.equal(protN, 0);

  const [afterCam, afterCast] = await Promise.all([
    cliJson(["read", "cam"]),
    cliJson(["read", "cast"]),
  ]);
  const camNew = [afterCam.data[0], { ...afterCam.data[1], fov: 58 }];
  const castNew = { elon: [{ t: 0, x: 11, z: 12 }] };
  const nonQuiet = await cliJson(["write-many", "-"], {
    files: [
      { name: "cam", base: afterCam.version, data: camNew },
      { name: "cast", base: afterCast.version, data: castNew },
    ],
  });
  assert.equal(nonQuiet.files.cam[1].fov, 58);
});

test("collab sends edit names on the wire after keyFiles reorder, and /api/together handles aliases, aborts, guard clearing, and deleted-row labels", async (t) => {
  const { dir, writePkg, camFile, shotsFile, castFile, placedFile, film, app } = setupCollabFilm(
    t,
    "collab-wire",
    { keyFiles: { "src/timeline/cast.json": "cast", "src/timeline/placed.json": "placed" } },
  );
  const deletedUuid = "deadbeef-0000-1111-2222-333344445555";
  const k0 = { id: "k0", t: 0, p: [0, 1, 5], l: [0, 1, 0], fov: 45 };
  const k1 = { id: "k1", t: 4, cut: true, p: [1, 1, 5], l: [0, 1, 0], fov: 50 };
  const readJ = (p) => JSON.parse(readFileSync(p, "utf8"));
  const getCollab = async (doc) => (await app.request(`/api/collaboration/${doc}?full=0`)).json();
  const postTogether = (body) =>
    app.request("/api/together", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  const wr = (p, v) => writeFileSync(p, JSON.stringify(v));
  assert.deepEqual((await getCollab("cast")).data, { elon: [{ t: 0, x: 1, z: 2 }] });
  writePkg({ "src/timeline/placed.json": "placed", "src/timeline/cast.json": "cast" });
  const castRead = JSON.parse((await runCollab(["read", "cast"], { cwd: dir })).stdout);
  const wRes = await runCollab(["write", "cast", "-", "--quiet"], {
    cwd: dir,
    stdin: JSON.stringify({ base: castRead.version, data: { elon: [{ t: 0, x: 7 }] } }),
  });
  assert.equal(wRes.status, 0);
  assert.deepEqual(readJ(castFile), { elon: [{ t: 0, x: 7 }] });
  assert.deepEqual(readJ(placedFile), {});

  const curCast = film.keyFiles[0].read();
  const cData = { elon: [{ t: 0, x: 99 }] };
  const dupAlias = await postTogether({
    actor: "agent",
    files: [
      { name: "cast", base: curCast.version, data: cData },
      { name: "keys/0", base: curCast.version, data: cData },
    ],
  });
  assert.equal(dupAlias.status, 400);
  assert.deepEqual(readJ(castFile), { elon: [{ t: 0, x: 7 }] });

  const camNow = film.cam.read(),
    shotsNow = film.shots.read(),
    camBefore = readFileSync(camFile, "utf8"),
    shotsBefore = readFileSync(shotsFile, "utf8");
  const badAtomic = await postTogether({
    actor: "agent",
    files: [
      { name: "cam", base: camNow.version, data: [k0, { ...k1, t: 5 }] },
      {
        name: "shots",
        base: shotsNow.version,
        data: [
          { id: "s0", t: 0 },
          { id: "s1", t: 0 },
        ],
      },
    ],
  });
  assert.equal(badAtomic.status, 400);
  assert.equal(readFileSync(camFile, "utf8"), camBefore);
  assert.equal(readFileSync(shotsFile, "utf8"), shotsBefore);

  const h0 = film.cam.read();
  film.cam.write(h0.version, [k0, { ...k1, p: [9, 2, 6], fov: 65 }]);
  wr(camFile, [k0, k1]);
  film.cam.read();
  assert.equal(captureWarnings(dir).length, 1);

  const h1 = film.cam.read(),
    sh1 = film.shots.read();
  const clearWrites = {
    cam: { base: h1.version, data: [h1.data[0], { ...h1.data[1], fov: 72 }] },
    shots: { base: sh1.version, data: [sh1.data[0], { ...sh1.data[1], name: "updated" }] },
  };
  const clr = await runCollab(["write-many", "-", "--quiet"], {
    cwd: dir,
    stdin: JSON.stringify({ writes: clearWrites }),
  });
  assert.equal(clr.status, 0);
  assert.deepEqual(captureWarnings(dir), []);
  const afterSel = film.cam.read().data;
  wr(camFile, [afterSel[0], { ...afterSel[1], p: [0, 0, 0], fov: 33 }]);
  const rec = film.cam.read().data;
  assert.ok(rec[1].fov === 33 && rec[1].p[0] === 9 && rec[1].p[1] === 2 && rec[1].p[2] === 6);

  const ancCam = film.cam.read(),
    ancShots = film.shots.read();
  wr(camFile, [{ ...ancCam.data[0], fov: 48 }, ancCam.data[1]]);
  wr(shotsFile, [{ ...ancShots.data[0], name: "ext-open" }, ancShots.data[1]]);
  const pMerge = await postTogether({
    files: [
      { name: "cam", base: ancCam.version, data: [ancCam.data[0], { ...ancCam.data[1], t: 6 }] },
      {
        name: "shots",
        base: ancShots.version,
        data: [ancShots.data[0], { ...ancShots.data[1], t: 6 }],
      },
    ],
  });
  assert.equal(pMerge.status, 200);
  const merged = await pMerge.json();
  assert.ok(merged.files.cam[0].fov === 48 && merged.files.cam[1].t === 6);
  assert.ok(merged.files.shots[0].name === "ext-open" && merged.files.shots[1].t === 6);

  const shDel = film.shots.read();
  film.shots.write(shDel.version, [
    { id: "s0", t: 0, name: "human-open" },
    { id: deletedUuid, t: 8.25, name: "cut" },
  ]);
  film.shots.write(film.shots.read().version, [{ id: "s0", t: 0, name: "human-open" }]);
  const bc = await getCollab("shots");
  assert.ok(bc.notices.length === 0 && bc.protectedLabels.includes("/@deadbeef (t=8.25s)"));
  wr(shotsFile, [{ id: "s0", t: 0, name: "agent-open" }]);
  const n = (await getCollab("shots")).notices[0];
  assert.ok(!("incoming" in n) && Array.isArray(n.retained));
  assert.ok(
    n.retained.includes(`/@${deletedUuid}`) && n.pathLabels.includes("/@deadbeef (t=8.25s)"),
  );
});

test("collab rejects ambiguous duplicate keyFiles edit names cleanly with exit 2", async (t) => {
  const dir = makeDir(t, "collab-ambig-");
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), "export {};\n");
  const cfg = {
    name: "collab-ambig",
    "live-studio": { keyFiles: { "src/timeline/a.json": "dup", "src/timeline/b.json": "dup" } },
  };
  writeFileSync(join(dir, "package.json"), JSON.stringify(cfg));
  const res = await runCollab(["read", "dup"], { cwd: dir });
  assert.ok(res.status === 2 && /ambiguous.*keys\/0.*keys\/1/is.test(res.stderr));
});
