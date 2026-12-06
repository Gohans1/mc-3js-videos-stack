import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createActivity } from "../src/activity.mjs";
import { createApi } from "../src/api.mjs";
import { openFilm } from "../src/film.mjs";
import { diffJson, openTimelineClient, TimelineClientError } from "../src/timeline-client.mjs";

const cleanup = [];
const makeFilm = () => {
  const dir = mkdtempSync(join(tmpdir(), "timeline-client-test-"));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "renders/live"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), "export {};\n");
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: "client-test-film",
      "live-studio": {
        camTimeline: "src/timeline/cam.json",
        shotsTimeline: "src/timeline/shots.json",
        soundTimeline: "src/timeline/audio.json",
        textTimeline: "src/timeline/text.json",
        adjustmentTimeline: "src/timeline/adjust.json",
        timingTimeline: "src/timeline/timing.json",
        sfx: "sound/sfx",
        keyFiles: { "src/timeline/steve.json": "steve" },
      },
    }),
  );
  writeFileSync(
    join(dir, "src/timeline/cam.json"),
    JSON.stringify([{ id: "k0", t: 0, p: [0, 1, 5], l: [0, 1, 0], fov: 45, customTag: "keep" }]),
  );
  writeFileSync(
    join(dir, "src/timeline/shots.json"),
    JSON.stringify([{ id: "s0", t: 0, name: "Intro" }]),
  );
  writeFileSync(
    join(dir, "src/timeline/audio.json"),
    JSON.stringify({ beds: [], sfx: [], lufs: -14 }),
  );
  writeFileSync(join(dir, "src/timeline/steve.json"), JSON.stringify({ moves: [{ t: 0, x: 0 }] }));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

afterEach(() => {
  while (cleanup.length) cleanup.pop()();
});

describe("TimelineClient offline mode & fallback", () => {
  test("reads, diffs, dry-runs, writes, supports markers/aliases/keyFiles, and recovers snapshots offline", async () => {
    const dir = makeFilm();
    const client = openTimelineClient(dir, { offline: true, actor: "agent" });
    expect(client.mode).toBe("offline");

    const docs = client.listDocs();
    expect(docs.some((d) => d.name === "cam" && d.exists)).toBe(true);
    expect(docs.some((d) => d.name === "markers" && !d.exists)).toBe(true);
    expect(docs.some((d) => d.name === "keys/0" && d.edit === "steve")).toBe(true);

    const camBefore = await client.read("cam");
    expect(camBefore.exists).toBe(true);
    expect(camBefore.data[0].customTag).toBe("keep");

    const camNext = [{ ...camBefore.data[0], fov: 60 }];
    const dry = await client.write("cam", camBefore.version, camNext, { dryRun: true, diff: true });
    expect(dry.ok).toBe(true);
    expect(dry.dryRun).toBe(true);
    expect(dry.diff.changed).toBe(true);
    expect(dry.diff.paths).toEqual([{ path: "/@k0/fov", op: "replace", before: 45, after: 60 }]);
    expect((await client.read("cam")).data[0].fov).toBe(45);

    const snap = await client.recovery.snapshot("pre-cam-edit", ["cam"]);
    const saved = await client.write("cam", camBefore.version, camNext, { diff: true });
    expect(saved.ok).toBe(true);
    expect(saved.data[0].fov).toBe(60);
    expect(saved.data[0].customTag).toBe("keep");

    let conflictErr = null;
    try {
      await client.write("cam", camBefore.version, camNext);
    } catch (err) {
      conflictErr = err;
    }
    expect(conflictErr).toMatchObject({
      code: "CONFLICT",
      conflict: true,
    });

    const markersEmpty = await client.read("markers");
    expect(markersEmpty.exists).toBe(false);
    expect(markersEmpty.data).toBe(null);
    await client.write("markers", null, {
      items: [{ id: "m1", t: 1.5, name: "Hook", kind: "chapter", color: "#ffaa00", extra: 1 }],
    });
    const markersSaved = await client.read("markers");
    expect(markersSaved.exists).toBe(true);
    expect(markersSaved.data.items[0]).toMatchObject({ id: "m1", name: "Hook", extra: 1 });

    const audio = await client.read("audio");
    expect(audio.data.lufs).toBe(-14);
    const steve = await client.read("steve");
    expect(steve.data.moves[0].x).toBe(0);

    const shots = await client.read("shots");
    const camNow = await client.read("cam");
    const multi = await client.writeMany(
      [
        { doc: "cam", base: camNow.version, data: [...camNow.data, { id: "k1", t: 2, p: [1, 1, 5], l: [0, 1, 0] }] },
        { doc: "shots", base: shots.version, data: [...shots.data, { id: "s1", t: 2, name: "Reveal" }] },
      ],
      { diff: true },
    );
    expect(multi.ok).toBe(true);
    expect(multi.versions.cam).toBeTruthy();
    expect(multi.versions.shots).toBeTruthy();
    expect(multi.diff.shots.changed).toBe(true);

    await client.recovery.restore(snap.id);
    expect((await client.read("cam")).data).toHaveLength(1);
    expect((await client.read("cam")).data[0].fov).toBe(45);

    const status = await client.status();
    expect(status.studioRunning).toBe(false);
    expect(status.eventsCount).toBeGreaterThan(0);
  });

  test("falls back seamlessly to offline when studio.json points to a dead port or another project", async () => {
    const dir = makeFilm();
    writeFileSync(
      join(dir, "renders/live/studio.json"),
      JSON.stringify({ project: dir, port: 1 }),
    );
    const client = openTimelineClient(dir, { timeoutMs: 250 });
    const cam = await client.read("cam");
    expect(cam.exists).toBe(true);
    expect(client.mode).toBe("offline");

    const otherDir = makeFilm();
    writeFileSync(
      join(dir, "renders/live/studio.json"),
      JSON.stringify({ project: otherDir, port: 4173 }),
    );
    const clientOther = openTimelineClient(dir);
    expect(clientOther.mode).toBe("offline");
  });

  test("rejects invalid schemas with TimelineClientError VALIDATION without mutating disk", async () => {
    const dir = makeFilm();
    const client = openTimelineClient(dir, { offline: true });
    const cam = await client.read("cam");
    let validationErr = null;
    try {
      await client.write("cam", cam.version, [{ id: "k0", t: -5, p: [0, 0, 0], l: [0, 0, 1] }]);
    } catch (err) {
      validationErr = err;
    }
    expect(validationErr).toBeInstanceOf(TimelineClientError);
    expect(JSON.parse(readFileSync(join(dir, "src/timeline/cam.json"), "utf8"))[0].t).toBe(0);
  });
});

describe("TimelineClient live Studio mode", () => {
  test("auto-detects live Studio, surfaces humanDraftActive warnings, and syncs events", async () => {
    const dir = makeFilm();
    const activity = createActivity(() => {});
    const film = openFilm(dir, { send: () => {}, activity });
    const app = createApi(film, {
      page: { dir, html: () => "" },
      events: new Set(),
      send: () => {},
      activity,
      port: 0,
    });
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.fetch });
    cleanup.push(() => {
      server.stop(true);
      film.stop?.();
    });
    writeFileSync(
      join(dir, "renders/live/studio.json"),
      JSON.stringify({ project: dir, port: server.port }),
    );

    await fetch(`http://127.0.0.1:${server.port}/api/collaboration/drafts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ clientId: "tab-1", docs: ["sound"] }),
    });

    const client = openTimelineClient(dir);
    expect(client.mode).toBe("studio");

    const status = await client.status();
    expect(status.studioRunning).toBe(true);
    expect(status.activeDrafts).toEqual(["sound"]);
    expect(status.docs.sound.humanDraftActive).toBe(true);
    expect(status.docs.cam.humanDraftActive).toBe(false);

    const sound = await client.read("audio");
    expect(sound.humanDraftActive).toBe(true);

    const saved = await client.write("audio", sound.version, { ...sound.data, lufs: -16 });
    expect(saved.ok).toBe(true);
    expect(saved.warnings.some((w) => /unconfirmed human draft/i.test(w))).toBe(true);
    expect(existsSync(join(dir, ".studio/collaboration/events.jsonl"))).toBe(true);

    const evs = await client.events.list();
    expect(evs.events.length).toBeGreaterThanOrEqual(1);
    await client.events.clear();
    expect((await client.events.list()).events).toEqual([]);

    const missingStudio = await client.read("openfilm");
    const offlineClient = openTimelineClient(dir, { offline: true });
    const missingOffline = await offlineClient.read("openfilm");
    expect({ exists: missingStudio.exists, version: missingStudio.version, data: missingStudio.data }).toEqual({
      exists: false,
      version: null,
      data: null,
    });
    expect({
      exists: missingOffline.exists,
      version: missingOffline.version,
      data: missingOffline.data,
    }).toEqual({
      exists: false,
      version: null,
      data: null,
    });

    const createdOf = await client.write("openfilm", null, {
      items: [{ id: "ef1", asset: "effects/grain", from: 0, to: 1 }],
    });
    expect(createdOf.ok).toBe(true);
    expect((await client.read("openfilm")).exists).toBe(true);

    const camBefore = await client.read("cam");
    const shotsBefore = await client.read("shots");
    const studioMany = await client.writeMany(
      [
        {
          doc: "cam",
          base: camBefore.version,
          data: [{ ...camBefore.data[0], fov: 55 }],
        },
        {
          doc: "shots",
          base: shotsBefore.version,
          data: [{ ...shotsBefore.data[0], name: "StudioMany" }],
        },
      ],
      { diff: true },
    );
    expect(studioMany.ok).toBe(true);
    expect(studioMany.versions.cam).toBeTruthy();
    expect(studioMany.versions.shots).toBeTruthy();
    expect((await client.read("cam")).data[0].fov).toBe(55);
    expect((await client.read("shots")).data[0].name).toBe("StudioMany");
  });

  test("actor person supports 3-way merge on stale base for both write and writeMany", async () => {
    const dir = makeFilm();
    const person = openTimelineClient(dir, { offline: true, actor: "person" });
    const agent = openTimelineClient(dir, { offline: true, actor: "agent" });

    const camBase = await person.read("cam");
    await agent.write("cam", camBase.version, [{ ...camBase.data[0], fov: 72 }]);

    const mergedSingle = await person.write("cam", camBase.version, [
      { ...camBase.data[0], reason: "human-note" },
    ]);
    expect(mergedSingle.ok).toBe(true);
    expect(mergedSingle.data[0]).toMatchObject({ fov: 72, reason: "human-note" });

    const camBase2 = await person.read("cam");
    const shotsBase2 = await person.read("shots");
    await agent.writeMany([
      { doc: "cam", base: camBase2.version, data: [{ ...camBase2.data[0], fov: 80 }] },
      { doc: "shots", base: shotsBase2.version, data: [{ ...shotsBase2.data[0], name: "AgentShot" }] },
    ]);

    const mergedMany = await person.writeMany([
      { doc: "cam", base: camBase2.version, data: [{ ...camBase2.data[0], roll: 5 }] },
      { doc: "shots", base: shotsBase2.version, data: [{ ...shotsBase2.data[0], cameraClock: "output" }] },
    ]);
    expect(mergedMany.ok).toBe(true);
    expect(mergedMany.files.cam[0]).toMatchObject({ fov: 80, roll: 5 });
    expect(mergedMany.files.shots[0]).toMatchObject({ name: "AgentShot", cameraClock: "output" });
  });
});

describe("diffJson", () => {
  test("computes keyed array, positional array, and object diffs cleanly", () => {
    const d = diffJson(
      { items: [{ id: "a", x: 1 }, { id: "b", x: 2 }], meta: { v: 1 } },
      { items: [{ id: "a", x: 5 }, { id: "c", x: 3 }], meta: { v: 1 } },
    );
    expect(d.changed).toBe(true);
    expect(d.paths).toEqual([
      { path: "/items/@b", op: "remove", before: { id: "b", x: 2 } },
      { path: "/items/@a/x", op: "replace", before: 1, after: 5 },
      { path: "/items/@c", op: "add", after: { id: "c", x: 3 } },
    ]);
  });
});
