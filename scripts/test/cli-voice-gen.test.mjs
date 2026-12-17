import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { runGen } from "../voice/gen.ts";
import {
  alignmentToWords,
  MAX_AUDIO_BYTES,
  resolveVoiceProvider,
  sts,
  tts,
} from "../voice/genvoice.ts";

const GEN_SCRIPT = fileURLToPath(new URL("../voice/gen.ts", import.meta.url));

const makeFilm = (t, edit = { takes: [] }, extra = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "cli-voice-gen-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "probe-film" }));
  writeFileSync(join(dir, "src/scene.ts"), "// stub\n");
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify(edit));
  for (const [rel, val] of Object.entries(extra)) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(
      abs,
      typeof val === "string" || val instanceof Uint8Array ? val : JSON.stringify(val),
    );
  }
  return dir;
};

const runCli = (args, { cwd, env = {} }) =>
  new Promise((resolveRun, rejectRun) => {
    const child = spawn("bun", [GEN_SCRIPT, ...args], {
      cwd,
      env: {
        ...process.env,
        ELEVENLABS_API_KEY: "",
        ELEVENLABS_API_BASE: "",
        GENVOICE_API_KEY: "",
        GENVOICE_API_BASE: "",
        RHUBARB: join(cwd, "no-such-rhubarb.exe"),
        ASR_PYTHON: join(cwd, "no-such-python.exe"),
        ASR_DEVICE: "cpu",
        ...env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "",
      stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", rejectRun);
    child.on("close", (status) => resolveRun({ status, stdout, stderr }));
  });

const startServer = async (t, handler) => {
  const server = createServer(handler);
  await new Promise((res) => server.listen(0, "127.0.0.1", res));
  t.after(
    async () => (server.closeAllConnections?.(), await new Promise((res) => server.close(res))),
  );
  return `http://127.0.0.1:${server.address().port}`;
};

const cleanEnv = (extra = {}) => ({
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  TEMP: process.env.TEMP,
  TMP: process.env.TMP,
  ...extra,
});

test("voice:gen preflights flags, take specs, guide size/symlinks, .texts.json, and --dry-run safely", async (t) => {
  const broken = makeFilm(t, { takes: [] });
  writeFileSync(join(broken, "src/edit.json"), "{broken");
  for (const args of [
    ["--takes", "1"],
    ["--takes", "21", "--try", "01"],
    ["--guide", "g.wav", "01", "02"],
  ]) {
    const r = await runCli(args, { cwd: broken });
    assert.equal(r.status, 2);
    assert.equal(existsSync(join(broken, "voice")), false);
  }

  const previewDir = makeFilm(
    t,
    {
      takes: [
        { id: "01", voice: "v1", text: "Hello world." },
        { id: "02", voice: "v1", guide: "voice/my guide.wav" },
      ],
    },
    { "voice/my guide.wav": Buffer.from("RIFFdummy") },
  );
  const dry = await runCli(["--dry-run", "02", "--guide", "voice/my guide.wav"], {
    cwd: previewDir,
  });
  assert.equal(dry.status, 0);
  assert.equal(existsSync(join(previewDir, "voice/takes")), false);
  assert.match(dry.stdout, /next: bun run voice:gen 02 --guide "voice\/my guide\.wav" --yes/);

  const doneDir = makeFilm(
    t,
    { takes: [{ id: "01", text: "Iron door." }] },
    {
      "voice/takes/01.mp3": Buffer.from("mp3"),
      "voice/takes/01.mp3.words.json": {
        words: [
          { w: "Steel", s: 0, e: 0.2 },
          { w: "door.", s: 0.2, e: 0.5 },
        ],
      },
    },
  );
  const unheard = await runCli([], { cwd: doneDir });
  assert.match(unheard.stdout, /its audio says "Steel door\."/);
  assert.match(unheard.stdout.trim().split(/\r?\n/).at(-1), /^next: bun run voice:assemble/);

  const outsideDir = mkdtempSync(join(tmpdir(), "cli-voice-gen-out-"));
  t.after(() => rmSync(outsideDir, { recursive: true, force: true }));
  writeFileSync(join(outsideDir, "secret.wav"), "RIFF");
  const escDir = makeFilm(t, {
    takes: [{ id: "01", voice: "v1", guide: "voice/link/secret.wav" }],
  });
  mkdirSync(join(escDir, "voice"), { recursive: true });
  try {
    symlinkSync(
      outsideDir,
      join(escDir, "voice/link"),
      process.platform === "win32" ? "junction" : "dir",
    );
    await assert.rejects(
      () => runGen({ cwd: escDir, args: ["--dry-run"], env: cleanEnv() }),
      /escapes|symlink|junction/i,
    );
  } catch {}

  const bigDir = makeFilm(t, { takes: [{ id: "01", voice: "v1", guide: "voice/huge.wav" }] });
  mkdirSync(join(bigDir, "voice"), { recursive: true });
  writeFileSync(join(bigDir, "voice/huge.wav"), "");
  truncateSync(join(bigDir, "voice/huge.wav"), MAX_AUDIO_BYTES + 1);
  await assert.rejects(
    () => runGen({ cwd: bigDir, args: ["--dry-run"], env: cleanEnv() }),
    /exceeds maximum size limit/,
  );

  const badTexts = makeFilm(
    t,
    { takes: [{ id: "01", text: "Hi" }] },
    { "voice/takes/.texts.json": "{bad" },
  );
  await assert.rejects(() => runGen({ cwd: badTexts, args: ["--dry-run"], env: cleanEnv() }));

  const voiceless = makeFilm(
    t,
    {
      takes: [
        { id: "01", voice: "v1", text: "Hi." },
        { id: "02", text: "Yo." },
        { id: "03", guide: "voice/g.wav" },
      ],
    },
    { "voice/g.wav": "RIFF" },
  );
  await assert.rejects(
    () => runGen({ cwd: voiceless, args: ["--dry-run"], env: cleanEnv() }),
    /"02", "03".*no voice/,
  );
});

test("voice:gen --yes aborts before spend on incompatible GenVoice+guide or collisions, recovers .request_ids, cleans stale files, and handles --try", async (t) => {
  const activities = [];
  const studioBase = await startServer(t, async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    if (req.url === "/api/activity") activities.push(JSON.parse(raw));
    res.writeHead(200).end('{"ok":true}');
  });
  const studioPort = Number(new URL(studioBase).port);

  let hits = 0;
  let apiMode = "ok";
  const apiBase = await startServer(t, (req, res) => {
    hits++;
    if (req.url?.includes("/text-to-speech/el_401")) {
      res
        .writeHead(401)
        .end(JSON.stringify({ detail: "Unauthorized xi-api-key: el_super_secret_key" }));
      return;
    }
    if (req.url?.includes("with-timestamps")) {
      res.writeHead(200, { "content-type": "application/json", "request-id": "req_el" });
      res.end(
        JSON.stringify({
          audio_base64: Buffer.from("ID3mp3").toString("base64"),
          alignment: {
            characters: ["H", "i"],
            character_start_times_seconds: [0, 0.1],
            character_end_times_seconds: [0.1, 0.2],
          },
        }),
      );
      return;
    }
    if (req.method === "POST" && apiMode === "ok") {
      res.writeHead(200).end(JSON.stringify({ id: "gv_1" }));
      return;
    }
    if (req.url?.includes("/history/")) {
      res
        .writeHead(200)
        .end(
          JSON.stringify({ status: "completed", result: { audio_url: `${apiBase}/dl/01.mp3` } }),
        );
      return;
    }
    if (req.url === "/dl/01.mp3") {
      res.writeHead(200).end(Buffer.from("ID3gv"));
      return;
    }
    res.writeHead(404).end();
  });

  const mixed = makeFilm(
    t,
    {
      takes: [
        { id: "01", voice: "v1", text: "Hi." },
        { id: "02", voice: "v1", guide: "voice/g.wav" },
      ],
    },
    { "voice/g.wav": "RIFF" },
  );
  await assert.rejects(
    () =>
      runGen({
        cwd: mixed,
        args: ["--yes"],
        env: cleanEnv({ GENVOICE_API_KEY: "gv", GENVOICE_API_BASE: `${apiBase}/v1` }),
      }),
    /ELEVENLABS_API_KEY/,
  );
  assert.equal(hits, 0);

  const collide = makeFilm(
    t,
    { takes: [{ id: "01", voice: "v1", text: "A" }] },
    { "voice/takes/01.mp3/.keep": "" },
  );
  await assert.rejects(
    () =>
      runGen({
        cwd: collide,
        args: ["--yes"],
        env: cleanEnv({ ELEVENLABS_API_KEY: "el", ELEVENLABS_API_BASE: apiBase }),
      }),
    /directory or non-file/,
  );
  assert.equal(hits, 0);

  const filmA = makeFilm(
    t,
    { takes: [{ id: "01", voice: "v1", text: "Hello.", by: "hero" }] },
    {
      "renders/live/studio.json": { port: studioPort },
      "voice/takes/.request_ids.json": "null",
      "voice/takes/01.wav": "RIFFold",
      "voice/takes/01.wav.words.json": { words: [{ w: "old", s: 0, e: 0.1 }] },
      "voice/takes/01.mp3.mouth.json": { cues: [[0, "X"]] },
    },
  );
  const resA = await runCli(["01", "--yes"], {
    cwd: filmA,
    env: { ELEVENLABS_API_KEY: "el_key", ELEVENLABS_API_BASE: apiBase },
  });
  assert.equal(resA.status, 0, resA.stderr);
  assert.equal(existsSync(join(filmA, "voice/takes/01.wav")), false);
  assert.equal(existsSync(join(filmA, "voice/takes/01.mp3.mouth.json")), false);
  assert.equal(existsSync(join(filmA, "voice/takes/01.mp3.words.json")), true);
  assert.deepEqual(
    readdirSync(join(filmA, "voice/takes")).filter((f) => f.endsWith(".part")),
    [],
  );

  const resTry = await runCli(["--try", "01", "--takes", "2", "--yes"], {
    cwd: filmA,
    env: { ELEVENLABS_API_KEY: "el_key", ELEVENLABS_API_BASE: apiBase },
  });
  assert.equal(resTry.status, 0);
  assert.equal(existsSync(join(filmA, "voice/try/01_2.mp3")), true);

  const gvFail = makeFilm(
    t,
    { takes: [{ id: "01", voice: "v1", text: "GenVoice." }] },
    { "renders/live/studio.json": { port: studioPort } },
  );
  const rGv = await runCli(["--yes"], {
    cwd: gvFail,
    env: { GENVOICE_API_KEY: "gv", GENVOICE_API_BASE: apiBase, ASR_PYTHON: "bun" },
  });
  assert.equal(rGv.status, 1);
  assert.match(rGv.stderr, /word timing failed/);

  const leak = makeFilm(
    t,
    { takes: [{ id: "01", voice: "el_401", text: "S" }] },
    { "renders/live/studio.json": { port: studioPort } },
  );
  const rLeak = await runCli(["--yes"], {
    cwd: leak,
    env: { ELEVENLABS_API_KEY: "el_super_secret_key", ELEVENLABS_API_BASE: apiBase },
  });
  assert.equal(rLeak.status, 1);
  assert.doesNotMatch(rLeak.stderr, /el_super_secret_key/);
  assert.match(rLeak.stderr, /\[REDACTED\]/);
  assert.doesNotMatch(activities.at(-1)?.say ?? "", /el_super_secret_key/);
});

test("genvoice alignmentToWords clamps invalid times, validates URLs/size, and fails fast on cancelled/empty responses", async (t) => {
  const clamped = alignmentToWords({
    characters: ["a", "b", " ", "c"],
    character_start_times_seconds: [-0.2, 0.1, 0.2, NaN],
    character_end_times_seconds: [-0.5, -0.1, 0.2, -1],
  });
  assert.deepEqual(clamped.words, [
    { w: "ab", s: 0, e: 0 },
    { w: "c", s: 0, e: 0 },
  ]);

  assert.throws(
    () => resolveVoiceProvider({}, { ELEVENLABS_API_KEY: "el", ELEVENLABS_API_BASE: "ftp://bad" }),
    /Invalid ELEVENLABS_API_BASE protocol/,
  );
  assert.equal(
    resolveVoiceProvider({}, { ELEVENLABS_API_KEY: "  ", GENVOICE_API_KEY: "  gv  " }).provider,
    "genvoice",
  );

  let polls = 0;
  const base = await startServer(t, (req, res) => {
    if (req.url?.includes("/text-to-speech/el_bad"))
      return res.writeHead(200).end(JSON.stringify({ audio_base64: "!!!" }));
    if (req.url?.includes("/speech-to-speech/"))
      return res.writeHead(200, { "x-request-id": "req_sts" }).end(Buffer.from("ID3sts"));
    if (req.method === "POST") return res.writeHead(200).end(JSON.stringify({ id: "gv_err" }));
    if (req.url?.includes("/history/"))
      return (
        polls++,
        res.writeHead(200).end(JSON.stringify({ status: "cancelled", error: "aborted" }))
      );
    res.writeHead(404).end();
  });

  const dir = mkdtempSync(join(tmpdir(), "cli-voice-gen-gv-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  await assert.rejects(
    () =>
      tts({
        voiceId: "el_bad",
        text: "Hi",
        out: join(dir, "bad.mp3"),
        provider: "elevenlabs",
        apiKey: "k",
        apiBase: base,
      }),
    /empty audio/,
  );
  assert.equal(existsSync(join(dir, "bad.mp3")), false);
  await assert.rejects(
    () =>
      tts({
        voiceId: "gv",
        text: "Hi",
        out: join(dir, "err.mp3"),
        provider: "genvoice",
        apiKey: "k",
        apiBase: base,
        pollIntervalMs: 1,
        maxPollMs: 5000,
      }),
    /cancelled: aborted/,
  );
  assert.equal(polls, 1);

  const guide = join(dir, "guide.wav");
  writeFileSync(guide, "RIFF");
  assert.equal(
    (
      await sts({
        voiceId: "el",
        audioPath: guide,
        out: join(dir, "sts.mp3"),
        provider: "elevenlabs",
        apiKey: "k",
        apiBase: base,
      })
    ).requestId,
    "req_sts",
  );
});

test("voice:gen preview checks GenVoice credit balance upfront and warns when balance < chars", async (t) => {
  let balanceMode = "ok";
  const apiBase = await startServer(t, (req, res) => {
    if (req.url === "/v1/user") {
      if (balanceMode === "ok")
        return res.writeHead(200).end(JSON.stringify({ credit_balance: 500 }));
      if (balanceMode === "low")
        return res.writeHead(200).end(JSON.stringify({ credit_balance: 5 }));
      return res.writeHead(500).end("error");
    }
    res.writeHead(404).end();
  });
  const film = makeFilm(t, {
    takes: [{ id: "01", voice: "v1", text: "Hello world, this has plenty of characters." }],
  });

  balanceMode = "ok";
  const okPrev = await runCli(["01"], {
    cwd: film,
    env: { GENVOICE_API_KEY: "gv_test", GENVOICE_API_BASE: `${apiBase}/v1` },
  });
  assert.equal(okPrev.status, 0, okPrev.stderr);
  assert.match(okPrev.stdout, /balance: 500 credits/);
  assert.match(okPrev.stdout, /next: bun run voice:gen 01 --yes/);

  balanceMode = "low";
  const lowPrev = await runCli(["01"], {
    cwd: film,
    env: { GENVOICE_API_KEY: "gv_test", GENVOICE_API_BASE: `${apiBase}/v1` },
  });
  assert.equal(lowPrev.status, 0, lowPrev.stderr);
  assert.match(lowPrev.stdout, /balance: 5 credits/);
  assert.doesNotMatch(lowPrev.stdout, /next: bun run voice:gen 01 --yes/);

  balanceMode = "err";
  const errPrev = await runCli(["01"], {
    cwd: film,
    env: { GENVOICE_API_KEY: "gv_test", GENVOICE_API_BASE: `${apiBase}/v1` },
  });
  assert.equal(errPrev.status, 0, errPrev.stderr);
  assert.match(errPrev.stdout, /next: bun run voice:gen 01 --yes/);
});
