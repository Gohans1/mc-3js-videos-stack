import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runVoicePlaygroundCli } from "../src/voice-playground-cli.mjs";
import { wrapPcm16ToWav } from "../src/voice-playground-genvoice.mjs";

const roots = [];
afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const temporary = () => {
  const dir = mkdtempSync(join(tmpdir(), "voice-cli-"));
  roots.push(dir);
  return dir;
};
const run = async (args, options = {}) => {
  const output = [],
    errors = [];
  const isolated = temporary();
  const code = await runVoicePlaygroundCli(args, {
    globalDir: join(isolated, "global"),
    controllerOptions: {
      env: {},
      secretsFile: join(isolated, "none.env"),
      configFile: join(isolated, "config.json"),
    },
    fetchImpl: () => {
      throw new Error("External transport is not allowed in CLI tests");
    },
    out: (message) => output.push(message),
    err: (message) => errors.push(message),
    ...options,
  });
  return { code, output: output.join("\n"), errors: errors.join("\n") };
};

test("paid CLI commands only preview without --yes and reject unknown fields instead of silently dropping them", async () => {
  const dir = temporary(),
    file = join(dir, "tts.json");
  writeFileSync(
    file,
    "\uFEFF" +
      JSON.stringify({
        voiceId: "actor",
        text: "Hello",
        voiceSettings: { speed: 1.1 },
        variations: 3,
      }),
  );
  const options = {
    fetchImpl: () => {
      throw new Error("Dry run spent credits");
    },
  };
  const preview = await run(
    ["generate", "tts", "--input-file", file, "--server", "http://127.0.0.1:1"],
    options,
  );
  expect(preview.code).toBe(0);
  expect(JSON.parse(preview.output)).toMatchObject({
    preview: true,
    paid: true,
    input: { variations: 3 },
  });
  const invalid = await run(
    [
      "generate",
      "tts",
      "--input",
      JSON.stringify({ voiceId: "actor", text: "Hello", varations: 3 }),
      "--yes",
    ],
    options,
  );
  expect(invalid.code).toBe(2);
  expect(invalid.errors).toContain("varations");
  const nested = await run(
    [
      "generate",
      "tts",
      "--server",
      "http://127.0.0.1:1",
      "--input",
      JSON.stringify({ voiceId: "actor", text: "Hello", voiceSettings: { spead: 0.9 } }),
      "--yes",
    ],
    options,
  );
  expect(nested.code).toBe(2);
  expect(nested.errors).toContain("spead");
  const typo = await run(["items", "list", "--scpoe", "global"], options);
  expect(typo.code).toBe(2);
  expect(typo.errors).toContain("--scpoe");

  const unionBad = await run(
    [
      "generate",
      "quote",
      "--input",
      JSON.stringify({ model: "eleven_v4", text: "test", voices: ["JKbdwi8BFwQlr1n3fwoT"] }),
    ],
    options,
  );
  expect(unionBad.code).toBe(2);
  expect(unionBad.errors).toContain("voices.0");
  expect(unionBad.errors).toContain("model");
  expect(unionBad.errors).not.toContain('"error":"input: Invalid input"');

  const entriesBad = await run(
    ["generate", "quote", "--input", JSON.stringify({ entries: [{ voiceId: "v1" }] })],
    options,
  );
  expect(entriesBad.code).toBe(2);
  expect(entriesBad.errors).toContain("entries.0.text");

  const previewBad = await run(
    ["voices", "preview", "--input", JSON.stringify({ previewUrl: "ftp://bad" }), "--out", "o.mp3"],
    options,
  );
  expect(previewBad.code).toBe(2);
  expect(previewBad.errors).toContain("previewUrl");
  expect(previewBad.errors).toContain("Invalid URL");
});

test("resume recovers a completed remote task after a server restart in the original project scope without spending again", async () => {
  const dir = temporary(),
    checkpoint = join(dir, "restart.json"),
    seen = [];
  writeFileSync(
    checkpoint,
    JSON.stringify({
      version: 1,
      server: "http://127.0.0.1:4398",
      scope: "project",
      project: dir,
      command: "generate tts",
      jobs: [{ id: "lost", kind: "tts", status: "processing", remoteTaskId: "kept" }],
      items: [],
    }),
  );
  const fetchImpl = async (raw, init = {}) => {
    const url = new URL(raw);
    seen.push({
      path: url.pathname,
      scope: url.searchParams.get("scope"),
      body: init.body && JSON.parse(init.body),
    });
    if (url.pathname.endsWith("/items")) return Response.json({ items: [], jobs: [] });
    if (url.pathname.endsWith("/remote-history/import"))
      return Response.json({ item: { id: "recovered", remoteTaskId: "kept", creditsDeducted: 9 } });
    throw new Error("Resume tried to generate again");
  };
  const result = await run(["resume", checkpoint, "--wait", "1"], { fetchImpl });
  expect(result.code).toBe(0);
  expect(JSON.parse(result.output).items[0].id).toBe("recovered");
  expect(seen.every((request) => request.scope === "project")).toBe(true);
  expect(seen.find((request) => request.path.endsWith("/import")).body).toMatchObject({
    taskId: "kept",
    kind: "tts",
  });
});

test("server preview preserves the destination when Studio returns a non-audio response", async () => {
  const project = temporary();
  const output = join(project, "sample.wav");
  const audio = wrapPcm16ToWav(Buffer.alloc(32000, 5), 16000);
  writeFileSync(output, audio);
  const result = await run(
    [
      "voices",
      "preview",
      "--server",
      "http://studio.invalid",
      "--input",
      JSON.stringify({ previewUrl: "https://cdn.example.com/sample.wav" }),
      "--out",
      output,
    ],
    {
      fetchImpl: async (url) => {
        expect(url.pathname).toBe("/api/voice/playground/voices/preview");
        return new Response("<html>Link expired</html>");
      },
    },
  );
  expect(result.code).toBe(1);
  expect(result.errors).toContain("Voice preview is not an audio file");
  expect(readFileSync(output)).toEqual(audio);
});

test("server preview checks the tracks of an MP4 container before writing it", async () => {
  const project = temporary();
  const path = join(project, "preview.m4a");
  const encode = (input, codec) => {
    const result = Bun.spawnSync(
      [
        "ffmpeg",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        input,
        ...codec,
        "-t",
        "0.1",
        "-f",
        "mp4",
        "-movflags",
        "empty_moov+frag_keyframe",
        "pipe:1",
      ],
      { windowsHide: true, stdout: "pipe", stderr: "pipe", timeout: 10_000 },
    );
    expect(result.exitCode).toBe(0);
    return result.stdout;
  };
  const audio = encode("sine=frequency=250:sample_rate=16000", ["-c:a", "aac"]);
  const video = encode("color=size=16x16", ["-c:v", "libx264"]);
  const args = [
    "voices",
    "preview",
    "--server",
    "http://studio.invalid",
    "--input",
    JSON.stringify({ previewUrl: "https://cdn.example.com/preview.m4a" }),
    "--out",
    path,
  ];
  expect((await run(args, { fetchImpl: () => new Response(audio) })).code).toBe(0);
  expect((await run(args, { fetchImpl: () => new Response(video) })).code).toBe(1);
  const id3WithoutAudio = Buffer.alloc(10);
  id3WithoutAudio.write("ID3");
  expect((await run(args, { fetchImpl: () => new Response(id3WithoutAudio) })).code).toBe(1);
  const wavWithoutSamples = wrapPcm16ToWav(Buffer.alloc(0), 16000);
  expect((await run(args, { fetchImpl: () => new Response(wavWithoutSamples) })).code).toBe(1);
  expect(readFileSync(path)).toEqual(audio);
});

test("Global resume restores the accepted recipe after loss of the index without repeating the charge", async () => {
  const dir = temporary();
  const globalDir = join(dir, "global");
  const checkpoint = join(dir, "resume-global.json");
  const wav = wrapPcm16ToWav(Buffer.alloc(32000, 12), 16000);
  let submitted = 0;
  let history = 0;
  const controllerOptions = {
    env: { GENVOICE_API_KEY: "fixture-only" },
    configFile: join(dir, "config"),
    secretsFile: join(dir, "missing.env"),
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    pollIntervalMs: 1,
    fetchImpl: async (raw, init) => {
      const path = new URL(raw).pathname;
      if (path.endsWith("/text-to-speech/actor") && init.method === "POST") {
        submitted++;
        return Response.json({ id: "global_task" }, { status: 202 });
      }
      if (path.endsWith("/history/global_task")) {
        history++;
        return Response.json({
          status: "completed",
          credits_deducted: 7,
          result: { audio_url: "https://cdn.example.com/global.wav" },
        });
      }
      if (path === "/global.wav") return new Response(wav);
      return Response.json([]);
    },
  };
  const options = { globalDir, controllerOptions };
  const generated = await run(
    [
      "generate",
      "tts",
      "--scope",
      "global",
      "--checkpoint",
      checkpoint,
      "--wait",
      "3",
      "--yes",
      "--input",
      '{"voiceId":"actor","text":"Cháy! Mau lên!","seed":0}',
    ],
    options,
  );
  expect(generated.code, generated.errors).toBe(0);
  const {
    items: [original],
  } = JSON.parse(generated.output);
  rmSync(join(globalDir, "archive.sqlite"));
  const resumed = await run(["resume", checkpoint, "--wait", "3"], options);
  expect(resumed.code, resumed.errors).toBe(0);
  const {
    items: [restored],
  } = JSON.parse(resumed.output);
  expect(restored).toMatchObject({
    id: original.id,
    languageCode: "vi",
    generationRecipe: original.generationRecipe,
    creditsDeducted: 7,
  });
  expect(readFileSync(join(globalDir, "audio", restored.audioFile))).toEqual(wav);
  expect(submitted).toBe(1);
  expect(history).toBe(2);
});
