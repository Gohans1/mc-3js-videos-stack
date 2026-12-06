import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import * as z from "zod";

import { createActivity } from "../src/activity.mjs";
import { createApi } from "../src/api.mjs";
import { nativeLane, placeTransition } from "../src/asset-timelines.mjs";
import { openAssets } from "../src/assets.mjs";
import { openFilm } from "../src/film.mjs";
import { openOpenFilm } from "../src/openfilm.mjs";
import { atomicWriteManySync, SchemaVersionTooNewError } from "../src/safe-fs.mjs";
import { openTimelineFile } from "../src/timeline_file.mjs";

const COLLAB = join(import.meta.dirname, "../collab.mjs");
const cleanup = [];

const makeFilm = () => {
  const dir = mkdtempSync(join(tmpdir(), "bridge-collab-test-"));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "renders/live"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), "export {};\n");
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 20 }));
  const conf = {
    camTimeline: "src/timeline/cam.json",
    shotsTimeline: "src/timeline/shots.json",
    soundTimeline: "src/timeline/audio.json",
    textTimeline: "src/timeline/text.json",
    adjustmentTimeline: "src/timeline/adjust.json",
    timingTimeline: "src/timeline/timing.json",
    sfx: "sound/sfx",
  };
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "bridge-test", "live-studio": conf }));
  writeFileSync(
    join(dir, conf.camTimeline),
    JSON.stringify([{ id: "k0", t: 0, p: [0, 1, 5], l: [0, 1, 0], fov: 45 }]),
  );
  writeFileSync(
    join(dir, conf.shotsTimeline),
    JSON.stringify([
      { id: "s0", t: 0, name: "One" },
      { id: "s1", t: 5, name: "Two" },
    ]),
  );
  writeFileSync(join(dir, conf.soundTimeline), JSON.stringify({ beds: [], sfx: [] }));
  writeFileSync(join(dir, conf.textTimeline), JSON.stringify({ items: [] }));
  writeFileSync(join(dir, conf.adjustmentTimeline), JSON.stringify({ items: [] }));
  writeFileSync(join(dir, conf.timingTimeline), JSON.stringify({}));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, conf };
};

afterEach(() => {
  while (cleanup.length) cleanup.pop()();
});

describe("edit-protection 128-version ring & schema guard", () => {
  test("human Confirm save still 3-way merges after 60 agent saves (beyond legacy 32 limit)", () => {
    const { dir } = makeFilm();
    const file = openTimelineFile(dir, "custom.json", z.looseObject({}));
    writeFileSync(join(dir, "custom.json"), JSON.stringify({ humanField: 1, agentCount: 0 }));
    const base = file.read();

    for (let i = 1; i <= 60; i++) {
      const cur = file.read();
      const saved = file.write(cur.version, { ...cur.data, agentCount: i }, { actor: "agent" });
      expect(saved.version).toBeTruthy();
    }

    const merged = file.write(base.version, { humanField: 99, agentCount: 0 });
    expect(merged.conflict).toBeUndefined();
    expect(merged.data).toEqual({ humanField: 99, agentCount: 60 });
  });

  test("openTimelineFile refuses unknown newer $schemaVersion instead of dropping fields", () => {
    const { dir } = makeFilm();
    writeFileSync(
      join(dir, "future.json"),
      JSON.stringify({ $schemaVersion: 99, futureFeature: true }),
    );
    const file = openTimelineFile(dir, "future.json", z.looseObject({}));
    expect(() => file.read()).toThrow(SchemaVersionTooNewError);
    expect(JSON.parse(readFileSync(join(dir, "future.json"), "utf8")).futureFeature).toBe(true);
  });

  test("HTTP collab, together, and bridge status surface structured 422/error for $schemaVersion TooNew", async () => {
    const { dir } = makeFilm();
    writeFileSync(
      join(dir, "src/timeline/markers.json"),
      JSON.stringify({ $schemaVersion: 99, items: [] }),
    );
    const activity = createActivity(() => {});
    const film = openFilm(dir, { send: () => {}, activity });
    cleanup.push(() => film.stop?.());
    const app = createApi(film, {
      page: { dir, html: () => "" },
      events: new Set(),
      send: () => {},
      activity,
      port: 4173,
    });

    const getRes = await app.request("/api/collaboration/markers");
    expect(getRes.status).toBe(422);
    expect(await getRes.json()).toMatchObject({
      code: "SCHEMA_VERSION_TOO_NEW",
      found: 99,
      supported: 1,
    });

    const postRes = await app.request("/api/collaboration/markers", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ base: "", data: { $schemaVersion: 99, items: [] } }),
    });
    expect(postRes.status).toBe(422);
    expect(await postRes.json()).toMatchObject({
      code: "SCHEMA_VERSION_TOO_NEW",
      found: 99,
      supported: 1,
    });

    const togetherRes = await app.request("/api/together", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        actor: "agent",
        files: [{ name: "markers", base: "", data: { $schemaVersion: 99, items: [] } }],
      }),
    });
    expect(togetherRes.status).toBe(422);
    expect(await togetherRes.json()).toMatchObject({
      code: "SCHEMA_VERSION_TOO_NEW",
      found: 99,
      supported: 1,
    });

    const statusRes = await app.request("/api/bridge/status");
    expect(statusRes.status).toBe(200);
    const statusJson = await statusRes.json();
    expect(statusJson.docs.markers).toMatchObject({
      exists: true,
      code: "SCHEMA_VERSION_TOO_NEW",
      found: 99,
      supported: 1,
    });
  });
});

describe("/api/together transactional rollback", () => {
  test("rolls back file #1 and leaves edit-protection clean when file #2 fails mid-rename", async () => {
    const { dir, conf } = makeFilm();
    const activity = createActivity(() => {});
    const film = openFilm(dir, { send: () => {}, activity });
    cleanup.push(() => film.stop?.());

    const failingWriteMany = (entries) => {
      let calls = 0;
      return atomicWriteManySync(entries, {
        _rename: (src, dest) => {
          calls++;
          if (calls === 2) {
            const err = new Error("simulated failure on second file");
            err.code = "EIO";
            throw err;
          }
          writeFileSync(dest, readFileSync(src));
          rmSync(src, { force: true });
        },
      });
    };

    const app = createApi(film, {
      page: { dir, html: () => "" },
      events: new Set(),
      send: () => {},
      activity,
      writeManyFiles: failingWriteMany,
    });

    const camBefore = film.cam.read();
    const shotsBefore = film.shots.read();
    const res = await app.request("/api/together", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        actor: "agent",
        files: [
          { name: "cam", base: camBefore.version, data: [{ ...camBefore.data[0], fov: 88 }] },
          {
            name: "shots",
            base: shotsBefore.version,
            data: [{ ...shotsBefore.data[0], name: "Changed" }, shotsBefore.data[1]],
          },
        ],
      }),
    });

    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.rolledBack).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, conf.camTimeline), "utf8"))[0].fov).toBe(45);
    expect(JSON.parse(readFileSync(join(dir, conf.shotsTimeline), "utf8"))[0].name).toBe("One");
    expect(film.cam.read().version).toBe(camBefore.version);
    expect(film.shots.read().version).toBe(shotsBefore.version);
  });
});

describe("bridge status, draft presence, SSE auto-clear & event journal", () => {
  test("tracks active drafts, exposes /api/bridge/status, clears on DELETE & SSE abort, and dedups events", async () => {
    const { dir } = makeFilm();
    const activity = createActivity(() => {});
    const film = openFilm(dir, { send: () => {}, activity });
    const eventsSet = new Set();
    const app = createApi(film, {
      page: { dir, html: () => "" },
      events: eventsSet,
      send: () => {},
      activity,
      port: 4173,
    });
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.fetch });
    cleanup.push(() => {
      server.stop(true);
      film.stop?.();
    });
    const base = `http://127.0.0.1:${server.port}`;

    const postDraft = await fetch(`${base}/api/collaboration/drafts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ clientId: "tab-a", docs: ["sound", "cam"] }),
    });
    expect(postDraft.status).toBe(200);

    const status1 = await (await fetch(`${base}/api/bridge/status`)).json();
    expect(status1.studioRunning).toBe(true);
    expect(status1.activeDrafts).toEqual(["cam", "sound"]);
    expect(status1.docs.sound.humanDraftActive).toBe(true);
    expect(status1.docs.shots.humanDraftActive).toBe(false);

    const del = await fetch(`${base}/api/collaboration/drafts/tab-a`, { method: "DELETE" });
    expect((await del.json()).activeDrafts).toEqual([]);

    const controller = new AbortController();
    const ssePromise = fetch(`${base}/api/events?clientId=tab-sse`, { signal: controller.signal });
    const sseRes = await ssePromise;
    const reader = sseRes.body.getReader();
    await reader.read();

    await fetch(`${base}/api/collaboration/drafts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ clientId: "tab-sse", docs: ["text"] }),
    });
    expect((await (await fetch(`${base}/api/bridge/status`)).json()).activeDrafts).toEqual(["text"]);

    controller.abort();
    await reader.cancel().catch(() => {});
    await new Promise((r) => setTimeout(r, 80));
    expect((await (await fetch(`${base}/api/bridge/status`)).json()).activeDrafts).toEqual([]);

    const postEv = (payload) =>
      fetch(`${base}/api/collaboration/events`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
    await postEv({ type: "cmd", doc: "cam", actor: "agent", summary: "cut" });
    await postEv({ type: "cmd", doc: "cam", actor: "agent", summary: "cut" });
    await postEv({ type: "cmd", doc: "shots", actor: "agent", summary: "split" });

    const allEvents = await (await fetch(`${base}/api/collaboration/events`)).json();
    expect(allEvents.events).toHaveLength(2);
    expect(allEvents.events[0].count).toBe(2);
    expect(allEvents.events[1].count).toBe(1);

    const since1 = await (await fetch(`${base}/api/collaboration/events?since=1`)).json();
    expect(since1.events).toHaveLength(1);
    expect(since1.events[0].doc).toBe("shots");

    await fetch(`${base}/api/collaboration/events`, { method: "DELETE" });
    expect((await (await fetch(`${base}/api/collaboration/events`)).json()).events).toEqual([]);
  });
});

describe("asset-timelines & openfilm write as actor: agent", () => {
  test("asset nativeLane, placeTransition, and openOpenFilm do not lock AI edits as human-protected", () => {
    const { dir, conf } = makeFilm();
    const textLane = nativeLane(dir, conf, "text");
    textLane.append({ kind: "text", preset: "zack-d-films", from: 1, to: 3, text: "Hello" });
    const textFile = openTimelineFile(dir, conf.textTimeline, z.looseObject({}));
    expect(textFile.collaboration().protected).toEqual([]);

    placeTransition(dir, conf, { fx: "dissolve", len: 0.5 }, 1);
    const shotsFile = openTimelineFile(dir, conf.shotsTimeline, z.array(z.looseObject({})));
    expect(shotsFile.collaboration().protected).toEqual([]);

    const effects = openOpenFilm(dir, conf);
    const added = effects.use({ asset: "effects/grain", from: 1, to: 2 });
    effects.edit(added.item.id, { opacity: 0.4 });
    expect(effects.collaboration().protected).toEqual([]);

    const assets = openAssets(dir, conf);
    assets.change(`effects:${added.item.id}`, {}, true);
    effects.reloadProtection();
    expect(effects.collaboration().protected).toEqual([]);
  });

  test("POST /api/openfilm still records human protection while agent routes do not", async () => {
    const { dir } = makeFilm();
    const activity = createActivity(() => {});
    const film = openFilm(dir, { send: () => {}, activity });
    cleanup.push(() => film.stop?.());
    const app = createApi(film, {
      page: { dir, html: () => "" },
      events: new Set(),
      send: () => {},
      activity,
    });
    const before = film.openfilm.read();
    const res = await app.request("/api/openfilm", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        base: before.version,
        data: { items: [{ id: "human-ef", asset: "effects/grain", from: 0, to: 2 }] },
      }),
    });
    expect(res.status).toBe(200);
    expect(film.openfilm.collaboration().protected.length).toBeGreaterThan(0);
  });
});

describe("collab.mjs CLI upgrades", () => {
  const runCollab = (args, { cwd, stdin } = {}) =>
    Bun.spawnSync([process.execPath, COLLAB, ...args], {
      cwd,
      stdin: stdin === undefined ? undefined : Buffer.from(stdin),
      timeout: 15000,
    });

  test("supports --offline, --dry-run, --diff, status, events, and clean 0/1/2 exit codes", () => {
    const { dir } = makeFilm();
    const statusRes = runCollab(["--film", dir, "status", "--offline"], { cwd: dir });
    expect(statusRes.exitCode, statusRes.stderr.toString()).toBe(0);
    const statusJson = JSON.parse(statusRes.stdout.toString());
    expect(statusJson.mode).toBe("offline");
    expect(statusJson.studioRunning).toBe(false);

    const readRes = runCollab(["--film", dir, "read", "cam", "--offline"], { cwd: dir });
    expect(readRes.exitCode, readRes.stderr.toString()).toBe(0);
    const camDoc = JSON.parse(readRes.stdout.toString());

    const dryRes = runCollab(["--film", dir, "write", "cam", "-", "--offline", "--dry-run", "--diff"], {
      cwd: dir,
      stdin: JSON.stringify({
        base: camDoc.version,
        data: [{ ...camDoc.data[0], fov: 70 }],
      }),
    });
    expect(dryRes.exitCode, dryRes.stderr.toString()).toBe(0);
    const dryJson = JSON.parse(dryRes.stdout.toString());
    expect(dryJson.dryRun).toBe(true);
    expect(dryJson.diff.changed).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, "src/timeline/cam.json"), "utf8"))[0].fov).toBe(45);

    const writeRes = runCollab(["--film", dir, "write", "cam", "-", "--offline", "--diff", "-q"], {
      cwd: dir,
      stdin: JSON.stringify({
        base: camDoc.version,
        data: [{ ...camDoc.data[0], fov: 70 }],
      }),
    });
    expect(writeRes.exitCode, writeRes.stderr.toString()).toBe(0);
    const writeJson = JSON.parse(writeRes.stdout.toString());
    expect(writeJson.ok).toBe(true);
    expect(writeJson.diff.changed).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, "src/timeline/cam.json"), "utf8"))[0].fov).toBe(70);

    const evList = runCollab(["--film", dir, "events", "list", "--offline"], { cwd: dir });
    expect(evList.exitCode).toBe(0);
    expect(JSON.parse(evList.stdout.toString()).events.length).toBeGreaterThanOrEqual(1);

    const evClear = runCollab(["--film", dir, "events", "clear", "--offline"], { cwd: dir });
    expect(evClear.exitCode).toBe(0);
    expect(JSON.parse(runCollab(["--film", dir, "events", "--offline"], { cwd: dir }).stdout.toString()).events).toEqual([]);

    const badUsage = runCollab(["--film", dir, "status", "--dry-run"], { cwd: dir });
    expect(badUsage.exitCode).toBe(2);

    const conflictRes = runCollab(["--film", dir, "write", "cam", "-", "--offline"], {
      cwd: dir,
      stdin: JSON.stringify({ base: camDoc.version, data: camDoc.data }),
    });
    expect(conflictRes.exitCode).toBe(1);
    expect(JSON.parse(conflictRes.stdout.toString()).conflict).toBe(true);
  });
});
