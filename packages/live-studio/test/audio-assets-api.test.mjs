import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  createReadStream,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { ALL, filterAndSortLibrary } from "../app/sound/library-view.ts";
import { createApi } from "../src/api.mjs";
import { openSound } from "../src/sound.mjs";

const config = { sfx: "sound/sfx", soundTimeline: "audio.json", soundVault: false };

const tone = () => {
  const rate = 8000;
  const samples = rate / 4;
  const pcm = Buffer.alloc(44 + 2 * samples);
  pcm.write("RIFF", 0);
  pcm.writeUInt32LE(pcm.length - 8, 4);
  pcm.write("WAVEfmt ", 8);
  pcm.writeUInt32LE(16, 16);
  pcm.writeUInt16LE(1, 20);
  pcm.writeUInt16LE(1, 22);
  pcm.writeUInt32LE(rate, 24);
  pcm.writeUInt32LE(2 * rate, 28);
  pcm.writeUInt16LE(2, 32);
  pcm.writeUInt16LE(16, 34);
  pcm.write("data", 36);
  pcm.writeUInt32LE(2 * samples, 40);
  for (let i = 0; i < samples; i++)
    pcm.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + 2 * i);
  return pcm;
};

const fixture = (t) => {
  const project = mkdtempSync(join(tmpdir(), "studio-audio-assets-"));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const sound = openSound(project, config);
  const voiceDir = join(project, "voice/takes");
  const file = join(voiceDir, "generated.wav");
  mkdirSync(voiceDir, { recursive: true });
  writeFileSync(file, tone());
  const events = [];
  const film = {
    PROJECT: project,
    PUBLIC: join(project, "assets/public"),
    voice: {
      TAKES_DIR: voiceDir,
      TRY_DIR: join(project, "voice/try"),
      audioFile: (kind, name) => (kind === "takes" && name === "generated.wav" ? file : null),
    },
    sound,
    liveLanes: () => true,
    openRead: (path, range) => createReadStream(path, range),
  };
  writeFileSync(join(project, "audio.json"), JSON.stringify({ beds: [], sfx: [] }));
  const app = createApi(film, {
    page: { dir: project },
    events: new Set(),
    send: (event) => events.push(event),
    propVault: join(project, "vault"),
    voicePlayground: {
      storageDir: join(project, "voice/playground"),
      forScope: () => ({ storageDir: join(project, "shared/playground") }),
    },
  });
  return { app, sound, project, file, events };
};

const upload = (app, file, kind) => {
  const body = new FormData();
  body.set("file", file);
  body.set("kind", kind);
  return app.request("/api/audio-assets/import", { method: "POST", body });
};

test("imports MP3 into an existing sound resolver with persistent duration and a waveform", async (t) => {
  const { app, sound, project, file, events } = fixture(t);
  const mp3 = join(project, "Imported dialogue.mp3");
  execFileSync("ffmpeg", ["-v", "error", "-i", file, mp3], { timeout: 20000, windowsHide: true });
  const original = readFileSync(mp3);
  const response = await upload(app, new File([original], "Imported dialogue.mp3"), "voice");
  assert.equal(response.status, 201, await response.clone().text());
  const { item } = await response.json();
  assert.equal(item.title, "Imported dialogue");
  assert.equal(item.audioAssetKind, "voice");
  assert.equal(item.kind, "sfx");
  assert.ok(Math.abs(item.seconds - 0.25) < 0.03, item.seconds);
  assert.deepEqual(await (await app.request("/api/audio-assets")).json(), { library: [item] });

  const restarted = openSound(project, config);
  assert.deepEqual(
    restarted.library().find((row) => row.name === item.name),
    sound.library()[0],
  );
  const playable = restarted.fileOf(item.name);
  assert.ok(playable?.endsWith(".wav"));
  assert.deepEqual(readFileSync(join(dirname(playable), ".original.mp3")), original);
  const preview = await app.request(`/api/sfx/${item.name}.wav`);
  assert.equal(preview.headers.get("content-type"), "audio/wav");
  assert.equal(
    Buffer.from(await preview.arrayBuffer())
      .subarray(0, 4)
      .toString(),
    "RIFF",
  );
  const peaks = await app.request(`/api/sfx/${item.name}/peaks`);
  assert.equal(peaks.status, 200);
  assert.ok((await peaks.json()).peaks.some((peak) => peak > 0.05));
  assert.deepEqual(events, ["audio-assets"]);
  assert.deepEqual(JSON.parse(readFileSync(join(project, "audio.json"), "utf8")), {
    beds: [],
    sfx: [],
  });
});

test("generated voice copies survive removal of the original and share imports for repeat drags", async (t) => {
  const { app, sound, file } = fixture(t);
  const use = async () => {
    const response = await app.request("/api/audio-assets/use", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ source: "take", file: "generated.wav", title: "Test voice" }),
    });
    assert.equal(response.status, 201, await response.clone().text());
    return (await response.json()).item;
  };
  const [first, second] = await Promise.all([use(), use()]);
  assert.equal(first.name, second.name);
  unlinkSync(file);
  assert.ok(sound.fileOf(first.name));
  assert.deepEqual(
    sound.library().map((item) => item.name),
    [first.name],
  );
});

test("Film files lists the newest import first after reload and preserves duplicate identity", async (t) => {
  const { app, sound, project, file } = fixture(t);
  const music = (name) => new File([readFileSync(file)], name, { type: "audio/wav" });
  const earlier = await upload(app, music("A earlier.wav"), "bgm");
  assert.equal(earlier.status, 201);
  const { item: a } = await earlier.json();
  const later = await upload(app, music("Z later.wav"), "bgm");
  assert.equal(later.status, 201);
  const { item: z } = await later.json();
  const duplicate = await upload(app, music("A earlier.wav"), "bgm");
  assert.equal(duplicate.status, 201);
  assert.deepEqual((await duplicate.json()).item, a);

  utimesSync(sound.fileOf(z.name), new Date(0), new Date(0));
  const items = openSound(project, config).library();
  assert.equal(items.find((item) => item.name === z.name)?.importedAt, z.importedAt);
  const options = { items, favs: [], source: ALL, query: "", kindOf: () => "bgm" };
  const filmFiles = filterAndSortLibrary({ ...options, nav: { group: "yours", leaf: "film" } });
  assert.deepEqual(
    filmFiles.shown.map((item) => item.name),
    [z.name, a.name],
  );
  assert.ok(Number.isFinite(a.importedAt) && z.importedAt > a.importedAt);
  const musicCatalog = filterAndSortLibrary({ ...options, nav: { group: "bgm", leaf: ALL } });
  assert.deepEqual(
    musicCatalog.shown.map((item) => item.name),
    [a.name, z.name],
  );
});

test("rejects unreadable uploads or arbitrary reveal paths and lists scoped asset folders", async (t) => {
  const { app, project, sound } = fixture(t);
  const invalid = await upload(app, new File(["plain text"], "fake.wav"), "voice");
  assert.equal(invalid.status, 422);
  assert.deepEqual(sound.library(), []);
  const response = await app.request("/api/audio-assets/folders");
  const { folders } = await response.json();
  assert.equal(
    folders.find((folder) => folder.id === "voice-project").path,
    join(project, "voice/takes"),
  );
  assert.equal(
    folders.find((folder) => folder.id === "voice-playground-global").path,
    join(project, "shared/playground/audio"),
  );
  const reveal = await app.request("http://localhost/api/audio-assets/reveal", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: "../outside" }),
  });
  assert.equal(reveal.status, 404);
});

test("global SFX opens the nested SFX catalog when present and falls back to the flat vault", async (t) => {
  const { app, project } = fixture(t);
  const path = async () => {
    const response = await app.request("/api/audio-assets/folders");
    return (await response.json()).folders.find((folder) => folder.id === "sfx-global").path;
  };
  assert.equal(await path(), join(project, "vault/sound"));
  mkdirSync(join(project, "vault/sound/sfx"), { recursive: true });
  assert.equal(await path(), join(project, "vault/sound/sfx"));
});

test("promote-global copies a sibling film import into the global sound vault and indexes it immediately", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "studio-promote-global-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const vaultRoot = join(root, "vault");
  const globalSound = join(vaultRoot, "sound");
  const filmA = join(root, "films/film-a");
  const filmB = join(root, "films/film-b");
  mkdirSync(globalSound, { recursive: true });
  mkdirSync(filmA, { recursive: true });
  mkdirSync(filmB, { recursive: true });
  writeFileSync(join(root, "vault.json"), JSON.stringify({ root: "./vault" }));
  writeFileSync(join(filmB, "audio.json"), JSON.stringify({ beds: [], sfx: [] }));

  const id = "import-sfx-custom-whoosh-abc123456789";
  const srcDir = join(filmA, "sound/sfx/sfx/imported", id);
  mkdirSync(srcDir, { recursive: true });
  writeFileSync(join(srcDir, `${id}.wav`), tone());
  writeFileSync(
    join(srcDir, ".asset.json"),
    JSON.stringify({ title: "Custom Whoosh 561941", filename: "whoosh.mp3", importedAt: 1700000000000 }),
  );

  const soundB = openSound(filmB, { sfx: "sound/sfx", soundTimeline: "audio.json" });
  const events = [];
  const film = {
    PROJECT: filmB,
    PUBLIC: join(filmB, "assets/public"),
    sound: soundB,
    liveLanes: () => true,
    openRead: (p, range) => createReadStream(p, range),
  };
  const app = createApi(film, {
    page: { dir: filmB },
    events: new Set(),
    send: (name) => events.push(name),
    propVault: vaultRoot,
  });

  assert.equal(soundB.fileOf(id), null);

  const bad = await app.request("/api/audio-assets/promote-global", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: "../escape" }),
  });
  assert.equal(bad.status, 400);

  const missing = await app.request("/api/audio-assets/promote-global", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: "nonexistent-sound-9999" }),
  });
  assert.equal(missing.status, 404);

  const res = await app.request("/api/audio-assets/promote-global", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.alreadyGlobal, false);
  assert.equal(body.fromFilm, "film-a");
  assert.equal(body.item.name, id);
  assert.equal(body.item.title, "Custom Whoosh 561941");
  assert.equal(body.item.source, "imported");
  assert.ok(events.includes("audio-assets"));
  assert.ok(soundB.fileOf(id)?.includes(join("vault", "sound", "sfx", "imported")));
  const sources = JSON.parse(readFileSync(join(globalSound, "SOURCES.json"), "utf8"));
  assert.equal(sources[id]?.title, "Custom Whoosh 561941");
  assert.equal(sources[id]?.source, "imported");

  const again = await app.request("/api/audio-assets/promote-global", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id }),
  });
  assert.equal(again.status, 200);
  assert.equal((await again.json()).alreadyGlobal, true);
});
