import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { alignmentToWords } from "../../packages/live-studio/src/voice-alignment.ts";

const VOICE = resolve(import.meta.dirname, "../../dist/bin/voice.exe");
const MAX_AUDIO_BYTES = 64 * 1024 * 1024;

const voice = (words, cwd, env) =>
  new Promise((done, reject) => {
    const child = spawn(VOICE, words, {
      cwd,
      env: {
        SystemRoot: process.env.SystemRoot,
        PATH: process.env.PATH,
        TEMP: process.env.TEMP,
        TMP: process.env.TMP,
        RHUBARB: join(cwd, "none.exe"),
        ASR_PYTHON: join(cwd, "none.exe"),
        ...env,
      },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", reject);
    child.on("close", (status) => (status ? reject(new Error(stderr)) : done(stdout)));
  });
const runGen = ({ cwd, args, env }) => voice(["gen", ...args], cwd, env);

const makeTinyWavBuffer = (secs = 0.25, rate = 8000) => {
  const n = Math.max(1, Math.floor(rate * secs));
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(n * 2, 40);
  return buf;
};

const listenServer = async (t, handler) => {
  const server = createServer(handler);
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => server.close(done)));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  return `http://127.0.0.1:${addr.port}`;
};

const mkTemp = (t, prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test("alignmentToWords drops audio tags and empty tokens", () => {
  const raw = "[low, quiet] Wake [slow] up.";
  const chars = raw.split("");
  const starts = chars.map((_, i) => +(i * 0.05).toFixed(3));
  const ends = chars.map((_, i) => +((i + 1) * 0.05).toFixed(3));
  const words = alignmentToWords({ characters: chars, character_start_times_seconds: starts, character_end_times_seconds: ends }).words;
  assert.deepEqual(words.map((w) => w.w), ["Wake", "up."]);
  assert.equal(words[0].s, starts[raw.indexOf("Wake")]);
});

test("tts waits for GenVoice, names the language, and refuses private addresses and huge files", async (t) => {
  const dir = mkTemp(t, "voice-tts-");
  const audioBytes = makeTinyWavBuffer(0.2);
  let polls = 0;
  const seenLangs = [];
  let serverRef = "";

  const baseUrl = await listenServer(t, async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? Buffer.concat(chunks).toString("utf8") : "";
    if (req.method === "POST" && req.url?.startsWith("/v1/text-to-speech/gv_")) {
      const task = req.url.endsWith("ssrf")
        ? "ssrf"
        : req.url.endsWith("rebind")
          ? "rebind"
          : req.url.endsWith("huge")
            ? "huge"
            : "job-1";
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: task }));
      return;
    }
    if (req.method === "GET" && req.url === "/v1/history/job-1") {
      polls++;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify(
          polls < 2
            ? { id: "job-1", status: "processing" }
            : {
                id: "job-1",
                status: "completed",
                result: { audio_url: `${serverRef}/dl/job-1.wav` },
              },
        ),
      );
      return;
    }
    if (req.method === "GET" && req.url === "/v1/history/ssrf") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          status: "completed",
          result: { audio_url: "https://169.254.169.254/latest" },
        }),
      );
      return;
    }
    if (req.method === "GET" && req.url === "/v1/history/rebind") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: "completed", result: { audio_url: "https://evil.example/audio.wav" } }));
      return;
    }
    if (req.method === "GET" && req.url === "/v1/history/huge") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({ status: "completed", result: { audio_url: `${serverRef}/dl/huge.wav` } }),
      );
      return;
    }
    if (req.method === "GET" && req.url === "/dl/job-1.wav") {
      res.writeHead(200, { "content-type": "audio/wav" });
      res.end(audioBytes);
      return;
    }
    if (req.method === "GET" && req.url === "/dl/huge.wav") {
      res.writeHead(200, { "content-length": String(MAX_AUDIO_BYTES + 1) });
      res.end();
      return;
    }
    if (req.method === "POST" && req.url?.startsWith("/v1/text-to-speech/")) {
      const payload = JSON.parse(body);
      seenLangs.push(payload.language_code);
      res.writeHead(200, {
        "content-type": "application/json",
        "request-id": `req_${seenLangs.length}`,
      });
      res.end(JSON.stringify({ audio_base64: audioBytes.toString("base64") }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  serverRef = baseUrl;

  const speak = async (voiceId, text, out, env) => {
    writeFileSync(join(dir, "text.txt"), text);
    return voice(["genvoice", "tts", voiceId, "text.txt", out], dir, env);
  };
  const genvoice = { GENVOICE_API_KEY: "gv_test", GENVOICE_API_BASE: `${baseUrl}/v1` };
  const elevenlabs = { ELEVENLABS_API_KEY: "el_test", ELEVENLABS_API_BASE: `${baseUrl}/v1` };

  const said = await speak("gv_v", "Hello world.", "gv.wav", genvoice);
  assert.equal(polls, 2);
  assert.equal(existsSync(join(dir, "gv.wav")), true);
  assert.match(said, /task: "job-1"/);

  await speak("v", "[whispers] “He didn’t look back — not once…” café.", "en.mp3", elevenlabs);
  await speak("v", "[thì thầm] Không một ai nhìn lại.", "vi.mp3", elevenlabs);
  assert.deepEqual(seenLangs, ["en", "vi"]);

  await assert.rejects(speak("gv_ssrf", "hi", "ssrf.wav", genvoice), /Refusing private/);
  await assert.rejects(speak("gv_rebind", "hi", "rebind.wav", genvoice), /Refusing|ENOTFOUND|private/i);
  await assert.rejects(speak("gv_huge", "hi", "huge.wav", genvoice), /exceeds maximum size limit/);
});

test("sts uploads multipart form-data to ElevenLabs and rejects GenVoice", async (t) => {
  const dir = mkTemp(t, "voice-sts-");
  const audioBytes = makeTinyWavBuffer(0.2);
  const srcAudio = join(dir, "in.wav");
  writeFileSync(srcAudio, audioBytes);

  let gotMultipart = false;
  const baseUrl = await listenServer(t, async (req, res) => {
    for await (const _c of req) {
    }
    if (req.method === "POST" && req.url?.startsWith("/v1/speech-to-speech/")) {
      gotMultipart = String(req.headers["content-type"] || "").includes("multipart/form-data");
      res.writeHead(200, { "content-type": "audio/mpeg" });
      res.end(audioBytes);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await assert.rejects(
    voice(["genvoice", "sts", "v", "in.wav", "gv.mp3"], dir, {
      GENVOICE_API_KEY: "gv_test",
      GENVOICE_API_BASE: `${baseUrl}/v1`,
    }),
    /elevenlabs|genvoice|support/i,
  );
  await voice(["genvoice", "sts", "v_el", "in.wav", "el.mp3"], dir, {
    ELEVENLABS_API_KEY: "el_test",
    ELEVENLABS_API_BASE: `${baseUrl}/v1`,
  });
  assert.equal(gotMultipart, true);
  assert.equal(existsSync(join(dir, "el.mp3")), true);
});

test("runGen handles neighbor context, wav skipping, --try numbering, stale words purge, validation, and junction guard", async (t) => {
  const dir = mkTemp(t, "voice-gen-");
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), "export {};\n");
  mkdirSync(join(dir, "voice/takes"), { recursive: true });
  mkdirSync(join(dir, "voice/try"), { recursive: true });
  const audioBytes = makeTinyWavBuffer(0.2);

  const payloads = [];
  let elRetries = 0;
  const baseUrl = await listenServer(t, async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    if (req.method === "POST" && req.url?.startsWith("/v1/text-to-speech/")) {
      const payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      payloads.push(payload);
      if ("previous_request_ids" in payload && elRetries === 0) {
        elRetries++;
        res.writeHead(422, { "content-type": "application/json" });
        res.end(JSON.stringify({ detail: "unsupported fields" }));
        return;
      }
      res.writeHead(200, {
        "content-type": "application/json",
        "request-id": `req_${payloads.length}`,
      });
      res.end(
        JSON.stringify({
          audio_base64: audioBytes.toString("base64"),
          alignment: {
            characters: ["N", "o", "w"],
            character_start_times_seconds: [0, 0.05, 0.1],
            character_end_times_seconds: [0.05, 0.1, 0.15],
          },
        }),
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  writeFileSync(
    join(dir, "src/edit.json"),
    JSON.stringify({
      takes: [
        { id: "01", voice: "v1", text: "First promoted." },
        { id: "02", voice: "v1", text: "Second line." },
        { id: "03", voice: "v1", text: "Third line." },
      ],
    }),
  );
  writeFileSync(join(dir, "voice/takes/01.wav"), audioBytes);
  writeFileSync(join(dir, "voice/try/01_1.wav"), audioBytes);
  writeFileSync(
    join(dir, "voice/takes/02.mp3.words.json"),
    JSON.stringify({ dur: 0.2, words: [{ w: "Stale", s: 0, e: 0.1 }] }),
  );

  await runGen({
    cwd: dir,
    args: ["--yes"],
    env: { ELEVENLABS_API_KEY: "el_test", ELEVENLABS_API_BASE: `${baseUrl}/v1` },
  });
  assert.deepEqual(
    ["01", "02", "03"].filter((id) => existsSync(join(dir, `voice/takes/${id}.mp3`))),
    ["02", "03"],
  );
  assert.equal(existsSync(join(dir, "voice/takes/01.mp3")), false);
  const heard = JSON.parse(readFileSync(join(dir, "voice/takes/02.mp3.words.json"), "utf8"));
  assert.deepEqual(heard.words.map((w) => w.w), ["Now"]);
  assert.equal(payloads[0].previous_text, "First promoted.");
  assert.equal(payloads[0].next_text, "Third line.");
  assert.deepEqual(payloads[1].previous_request_ids, ["req_1"]);
  assert.equal(elRetries, 1);
  assert.equal("previous_request_ids" in payloads[2], false);
  assert.equal(payloads[2].previous_text, "Second line.");

  await runGen({
    cwd: dir,
    args: ["--yes", "01", "--try"],
    env: { ELEVENLABS_API_KEY: "el_test", ELEVENLABS_API_BASE: `${baseUrl}/v1` },
  });
  assert.equal(existsSync(join(dir, "voice/try/01_2.mp3")), true);

  const before = payloads.length;
  for (const args of [
    ["--yes", "02", "99_typo"],
    ["--yes", "--try"],
    ["--yes", "02", "--takes", "0"],
    ["--yes", "02", "--takes", "21"],
  ]) {
    await assert.rejects(
      runGen({
        cwd: dir,
        args,
        env: { ELEVENLABS_API_KEY: "el_test", ELEVENLABS_API_BASE: `${baseUrl}/v1` },
      }),
    );
  }
  assert.equal(payloads.length, before);

  const symDir = mkTemp(t, "voice-gen-sym-");
  const realOutside = mkTemp(t, "voice-outside-");
  mkdirSync(join(symDir, "src"), { recursive: true });
  writeFileSync(join(symDir, "src/scene.ts"), "export {};\n");
  mkdirSync(join(symDir, "voice"), { recursive: true });
  writeFileSync(
    join(symDir, "src/edit.json"),
    JSON.stringify({ takes: [{ id: "01", voice: "v1", text: "Hi." }] }),
  );
  symlinkSync(realOutside, join(symDir, "voice/takes"), "junction");
  await assert.rejects(
    runGen({
      cwd: symDir,
      args: ["--yes"],
      env: { ELEVENLABS_API_KEY: "el_test", ELEVENLABS_API_BASE: `${baseUrl}/v1` },
    }),
    /link|junction|escap|symlink/i,
  );
});

test("voice:gen names drifted transcripts when .texts.json has no kept text", async (t) => {
  const dir = mkTemp(t, "voice-unheard-");
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), "export {};\n");
  mkdirSync(join(dir, "voice/takes"), { recursive: true });
  writeFileSync(
    join(dir, "src/edit.json"),
    JSON.stringify({
      takes: [
        { id: "01", text: "[low] He opens his eyes." },
        { id: "02", text: "A heavy iron door, sealed." },
        { id: "03", text: "Kept words." },
      ],
    }),
  );
  for (const [id, words] of [
    ["01", "He opens his eyes."],
    ["02", "A heavy steel door."],
    ["03", "Old words."],
  ]) {
    writeFileSync(join(dir, `voice/takes/${id}.mp3`), "mp3");
    writeFileSync(
      join(dir, `voice/takes/${id}.mp3.words.json`),
      JSON.stringify({ dur: 1, words: words.split(" ").map((w, i) => ({ w, s: i, e: i + 0.5 })) }),
    );
  }
  writeFileSync(join(dir, "voice/takes/.texts.json"), JSON.stringify({ "03": "Kept words." }));
  const said = await runGen({ cwd: dir, args: [], env: {} });
  assert.deepEqual(said.match(/take \S+: its audio says "[^"]*", src\/edit\.json says "[^"]*"/g), [
    'take 02: its audio says "A heavy steel door.", src/edit.json says "A heavy iron door, sealed."',
  ]);
});
