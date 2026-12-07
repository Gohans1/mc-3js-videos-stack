import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openVoicePlayground as openController } from "../src/voice-playground.mjs";

const roots = [];
const controllers = [];
const openVoicePlayground = (options) => {
  const controller = openController(options);
  controllers.push(controller);
  return controller;
};
afterEach(() => {
  for (const controller of controllers.splice(0)) controller.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

test("a project archive copies complete takes to a shared global library and survives reopening", async () => {
  const root = mkdtempSync(join(tmpdir(), "pg-scopes-"));
  roots.push(root);
  const project = join(root, "film-a"),
    globalDir = join(root, "global");
  const dir = join(project, "voice", "playground");
  for (const folder of ["audio", "srt", "sources"])
    mkdirSync(join(dir, folder), { recursive: true });
  const item = {
    id: "pg_legacy",
    kind: "voice_changer",
    title: "Take A",
    text: "Hello",
    provider: "elevenlabs",
    audioFile: "pg_legacy.wav",
    srtFile: "pg_legacy.srt",
    favorite: true,
    voiceSettings: { stability: 0.5 },
    voiceChanger: { sourceFile: "src_legacy.wav", sourceLabel: "Original" },
    createdAt: "2026-01-01T00:00:00Z",
  };
  writeFileSync(join(dir, "items.json"), JSON.stringify({ version: 1, items: [item] }));
  writeFileSync(join(dir, "audio", item.audioFile), "audio bytes");
  writeFileSync(join(dir, "srt", item.srtFile), "subtitles");
  writeFileSync(join(dir, "sources", item.voiceChanger.sourceFile), "source bytes");
  const a = openVoicePlayground({ project, globalDir, env: {}, secretsFile: join(root, "none") });
  const b = openVoicePlayground({
    project: join(root, "film-b"),
    globalDir,
    env: {},
    secretsFile: join(root, "none"),
  });
  expect(b.listItems()).toEqual([]);
  const copied = await a.copyToScope(item.id, "global");
  expect(copied.id).not.toBe(item.id);
  const global = b.forScope("global");
  expect(global.listItems()).toHaveLength(1);
  expect(readFileSync(global.audioFile(copied.audioFile), "utf8")).toBe("audio bytes");
  expect(readFileSync(global.srtFile(copied.srtFile), "utf8")).toBe("subtitles");
  expect(
    readFileSync(join(global.storageDir, "sources", copied.voiceChanger.sourceFile), "utf8"),
  ).toBe("source bytes");
  await a.deleteItem(item.id);
  expect(global.getItem(copied.id).title).toBe("Take A");
  const reopened = openVoicePlayground({
    project,
    globalDir,
    env: {},
    secretsFile: join(root, "none"),
  });
  expect(reopened.forScope("global").listItems()).toHaveLength(1);
  await global.copyToScope(copied.id, "project");
  expect(b.listItems()).toHaveLength(1);
});

test("expiry in another film preserves Global audio a film uses and removes unused audio", async () => {
  const root = mkdtempSync(join(tmpdir(), "voice-global-expiry-"));
  roots.push(root);
  const globalDir = join(root, "global");
  const take = join(root, "current.wav");
  const trial = join(root, "trial.wav");
  const audio = Buffer.from("the same take audio");
  writeFileSync(take, audio);
  writeFileSync(trial, audio);
  const filmA = openVoicePlayground({
    project: join(root, "film-a"),
    globalDir,
    env: {},
    secretsFile: join(root, "none"),
    voice: {
      read: () => ({ takes: [{ id: "01", file: "01.wav" }] }),
      audioFile: (folder) => (folder === "try" ? trial : take),
    },
  }).forScope("global");
  const filmB = openVoicePlayground({
    project: join(root, "film-b"),
    globalDir,
    env: {},
    secretsFile: join(root, "none"),
  }).forScope("global");
  const old = "2025-01-01T00:00:00Z";
  const save = (id) =>
    filmA.acceptCopy(
      { id, title: id, kind: "tts", archivedAt: old },
      [["audioFile", "audio", audio, "take.wav"]],
      { id },
    );
  const used = await save("used");
  const source = await save("source");
  const preview = await save("preview");
  const spare = await save("spare");
  await filmA.recordUsage({ itemId: used.id, takeId: "01", tryFile: "01_trial.wav" });
  const project = filmA.forScope("project");
  expect(project.readSource({ sourceItemId: source.id }).bytes).toEqual(audio);
  const file =
    process.platform === "win32"
      ? preview.audioFile.replace(/^preview/, "PREVIEW")
      : preview.audioFile;
  project.saveVoiceProfile({
    voice: { id: "preview_actor", previewUrl: `/api/voice/playground/audio/${file}?scope=global` },
  });
  expect(filmB.previewExpiredRecordings()).toMatchObject({
    eligible: [{ id: spare.id }],
    protected: 3,
  });
  expect(
    (await filmB.purgeExpiredRecordings([used.id, source.id, preview.id, spare.id])).purged,
  ).toEqual([spare.id]);
  for (const item of [used, source, preview])
    expect(readFileSync(filmB.audioFile(item.audioFile))).toEqual(audio);
});

test("templates are editable without generation, copy to Global and stay separate from other projects", async () => {
  const root = mkdtempSync(join(tmpdir(), "pg-templates-"));
  roots.push(root);
  const globalDir = join(root, "global");
  const a = openVoicePlayground({
    project: join(root, "film-a"),
    globalDir,
    env: {},
    secretsFile: join(root, "none"),
  });
  const b = openVoicePlayground({
    project: join(root, "film-b"),
    globalDir,
    env: {},
    secretsFile: join(root, "none"),
  });
  const created = await a.saveTemplate({
    title: "Calm narrator",
    draft: { mode: "tts", voiceId: "actor", text: "Hello." },
  });
  expect(b.listTemplates({ includeGlobal: true })).toEqual([]);
  const copied = await a.copyTemplateToScope(created.id, "global");
  expect(b.listTemplates({ includeGlobal: true }).map((entry) => entry.id)).toEqual([copied.id]);
  await a.deleteTemplate(created.id);
  expect(b.listTemplates({ includeGlobal: true })).toHaveLength(1);
});
