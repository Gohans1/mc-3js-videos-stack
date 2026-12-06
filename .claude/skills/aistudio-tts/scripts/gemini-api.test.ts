import { expect, spyOn, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  batchGeminiApi,
  buildInteractionsPayload,
  decodeInteractionsAudio,
  executeAutoBatch,
  executeAutoSpeak,
  GeminiApiFallbackableError,
  isIdenticalPayloadQpsError,
  listGeminiApiVoices,
  parseInteractionsRetryAfterMs,
  speakGeminiApi,
} from "./gemini-api";
import { validateBatchManifest, validateScene } from "./input";

function makeValidWav(sampleCount = 240, sampleRate = 24_000, corruptByteRate = false) {
  const dataBytes = sampleCount * 2;
  const wav = Buffer.alloc(44 + dataBytes);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + dataBytes, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(corruptByteRate ? sampleRate * 4 : sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < sampleCount; i++) wav.writeInt16LE((i % 16) * 500, 44 + i * 2);
  return wav;
}

const makeAudioResponse = (
  wav: Buffer,
  usage = { total_input_tokens: 12, total_output_tokens: 90, total_tokens: 102 },
) =>
  Response.json({
    steps: [
      { type: "model_thought", content: [{ type: "text", text: "planning" }] },
      {
        type: "model_output",
        content: [{ type: "audio", mime_type: "audio/wav", data: wav.toString("base64") }],
      },
    ],
    usage,
  });

function makeTempPool(keys: Array<{ label: string; value: string }>) {
  const dir = mkdtempSync(join(tmpdir(), "aistudio-tts-gmn-"));
  writeFileSync(join(dir, "config.json"), JSON.stringify({ keys }, null, 2));
  return dir;
}

function errRes(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const hiScene = () => validateScene({ voices: ["Zeno"], blocks: [{ text: "Hi." }] });

test("buildInteractionsPayload shapes single/dialogue payloads and validates models/voices", () => {
  const payload = (sc: Parameters<typeof validateScene>[0], model?: string) =>
    buildInteractionsPayload(validateScene(sc), model);

  const single = payload(
    { temperature: 0.65, voices: ["Rasalgethi"], blocks: [{ style: "Crisp.", text: "Hello." }] },
    "gemini-3.8-flash-tts",
  );
  expect(single.generation_config).toEqual({
    temperature: 0.65,
    speech_config: [{ voice: "Rasalgethi" }],
  });
  expect(single.input[0]?.content[0]?.annotations).toEqual([
    { type: "speech_metadata", style: "Crisp." },
  ]);

  expect(
    payload({
      voices: ["Cruz", "cruz"],
      blocks: [
        { speaker: 1, style: "Calm.", text: "One." },
        { speaker: 2, text: "Two." },
      ],
    }).generation_config.speech_config,
  ).toEqual([{ voice: "Cruz" }]);

  const dialogue = payload({
    temperature: 0.7,
    voices: ["Zeno", "Cruz"],
    blocks: [
      { speaker: 1, style: "Quiet.", text: "Don't open it." },
      { speaker: 2, text: "Why not?" },
    ],
  });
  expect(dialogue.generation_config.speech_config).toEqual({
    speakers: [
      { speaker: "Speaker 1", voice: "Zeno" },
      { speaker: "Speaker 2", voice: "Cruz" },
    ],
  });
  expect(dialogue.input[0]?.content[1]?.annotations).toEqual([
    { type: "speech_metadata", speaker: "Speaker 2" },
  ]);

  const scene = validateScene({ voices: ["Rasalgethi"], blocks: [{ text: "Hi." }] });
  expect(() => buildInteractionsPayload(scene, "gemini-3.8-flash-lite-tts")).toThrow(/flash-lite/i);
  expect(() => buildInteractionsPayload(scene, "gemini-3.8-flash")).toThrow(/TTS model/i);
  expect(() => payload({ blocks: [{ text: "Hi." }] })).toThrow(/voice/i);
  expect(() => payload({ voices: ["Cruz"], blocks: [{ text: "One." }, { text: "Two." }] })).toThrow(
    /voices\[1\]/i,
  );
  expect(() =>
    buildInteractionsPayload({
      temperature: Number.NaN,
      voices: ["Cruz"],
      blocks: [{ text: "Hi." }],
    }),
  ).toThrow(/temperature/i);
});

test("decodeInteractionsAudio repairs WAV byte rate, parses usage, and rejects malformed/incomplete payloads", () => {
  const corrupted = makeValidWav(480, 24_000, true);
  const decoded = decodeInteractionsAudio({
    steps: [
      { type: "model_output", content: [{ type: "audio", data: corrupted.toString("base64") }] },
    ],
    usage: { total_input_tokens: 15, total_output_tokens: 120, total_tokens: 135 },
  });
  expect(decoded.bytes.readUInt32LE(28)).toBe(48_000);
  expect(decoded.duration).toBeCloseTo(0.02, 5);
  expect(decoded.usage).toEqual({ inputTokens: 15, outputTokens: 120, totalTokens: 135 });

  const stepAudio = (data: string) => ({
    type: "model_output",
    content: [{ type: "audio", data }],
  });
  const badPayloads: Array<[unknown, RegExp]> = [
    [{ steps: [] }, /no audio/i],
    [{ steps: "bad" }, /invalid/i],
    [
      { status: "incomplete", steps: [stepAudio(makeValidWav(240).toString("base64"))] },
      /incomplete/i,
    ],
    [{ steps: [stepAudio(Buffer.from("nope").toString("base64"))] }, /RIFF WAVE/i],
  ];
  for (const [payload, pat] of badPayloads) {
    expect(() => decodeInteractionsAudio(payload)).toThrow(pat);
  }
});

test("parseInteractionsRetryAfterMs parses Interactions message delay, headers, fallthrough, and defaults", () => {
  const p = parseInteractionsRetryAfterMs;
  expect(
    p(null, { error: { message: "Rate limit exceeded. Please retry in 14s or upgrade." } }, ""),
  ).toBe(14_000);
  expect(p(new Headers({ "retry-after": "7" }), null, "")).toBe(7_000);
  expect(
    p(new Headers({ "retry-after": "0" }), { error: { message: "Please retry in 14s." } }, ""),
  ).toBe(14_000);
  expect(p(null, null, "Please retry in 2.5s.")).toBe(2_500);
  expect(p(null, null, "Transient 503", 2_000)).toBe(2_000);
});

test("speakGeminiApi rotates across 429/403/400-invalid/503, redacts leaked keys, and writes WAV atomically", async () => {
  await withPoolAndOut(
    [
      { label: "k-rate", value: "AIza-rate" },
      { label: "k-dead-403", value: "AIza-dead-403" },
      { label: "k-dead-400", value: "AIza-dead-400" },
      { label: "k-503", value: "AIza-503" },
      { label: "k-ok", value: "AIza-ok" },
    ],
    async (poolDir, outDir) => {
      const outPath = join(outDir, "take.wav");
      const wav = makeValidWav(1200);
      const seen: string[] = [];
      const result = await speakGeminiApi(
        validateScene({
          temperature: 0.65,
          voices: ["Rasalgethi"],
          blocks: [{ text: "Magnet test." }],
        }),
        {
          out: outPath,
          keyPoolDir: poolDir,
          switchDelayMs: 0,
          fetchImpl: async (_url, init) => {
            const key = new Headers(init?.headers).get("x-goog-api-key") ?? "";
            seen.push(key);
            if (key === "AIza-rate")
              return errRes(429, { error: { message: "Rate limit. Please retry in 18s." } });
            if (key === "AIza-dead-403")
              return errRes(403, {
                error: { message: "API key expired.", code: "permission_denied" },
              });
            if (key === "AIza-dead-400")
              return errRes(400, {
                error: {
                  message: "API key not valid: AIzaSySecretKeyLeakTest1234567890",
                  status: "INVALID_ARGUMENT",
                },
              });
            if (key === "AIza-503") return errRes(503, { error: { message: "Overloaded" } });
            return makeAudioResponse(wav);
          },
        },
      );
      expect(seen).toEqual(["AIza-rate", "AIza-dead-403", "AIza-dead-400", "AIza-503", "AIza-ok"]);
      expect(result.keyLabel).toBe("k-ok");
      expect(readFileSync(outPath)).toEqual(wav);

      const state = JSON.parse(readFileSync(join(poolDir, "state.json"), "utf8"));
      expect(state.until["k-rate"]).toBeGreaterThan(Date.now());
      expect(state.dead["k-dead-403"]).toBeDefined();
      expect(state.dead["k-dead-400"].reason).not.toContain("AIzaSySecretKeyLeakTest1234567890");
      expect(state.dead["k-dead-400"].reason).toContain("[redacted-api-key]");
      expect(state.dead["k-503"]).toBeUndefined();
      expect(state.stats["k-ok"].ok).toBe(1);
      expect(state.cursor).toBe(0);
    },
  );
});

async function withPoolAndOut(
  keys: Array<{ label: string; value: string }>,
  fn: (poolDir: string, outDir: string) => Promise<void>,
) {
  const poolDir = makeTempPool(keys);
  const outDir = mkdtempSync(join(tmpdir(), "aistudio-tts-test-"));
  try {
    await fn(poolDir, outDir);
  } finally {
    rmSync(poolDir, { recursive: true, force: true });
    rmSync(outDir, { recursive: true, force: true });
  }
}

test("speakGeminiApi fails fast on 400 non-key, 404 model error, and all-disabled auth exhaustion", async () => {
  await withPoolAndOut(
    [
      { label: "k1", value: "AIza-1" },
      { label: "k2", value: "AIza-2" },
    ],
    async (poolDir, outDir) => {
      let calls400 = 0;
      await expect(
        speakGeminiApi(hiScene(), {
          out: join(outDir, "bad.wav"),
          keyPoolDir: poolDir,
          switchDelayMs: 0,
          fetchImpl: async () => {
            calls400++;
            return errRes(400, { error: { message: "No matching speaker voice" } });
          },
        }),
      ).rejects.toThrow(/No matching speaker voice/);
      expect(calls400).toBe(1);
      expect(existsSync(join(outDir, "bad.wav"))).toBe(false);

      let calls404 = 0;
      await expect(
        speakGeminiApi(hiScene(), {
          out: join(outDir, "404.wav"),
          keyPoolDir: poolDir,
          rounds: 3,
          switchDelayMs: 0,
          fetchImpl: async () => {
            calls404++;
            return errRes(404, { error: { message: "Model not found", code: "not_found" } });
          },
        }),
      ).rejects.toThrow(/unavailable/i);
      expect(calls404).toBe(2);
    },
  );
  await withPoolAndOut([{ label: "only-key", value: "AIza-only" }], async (poolDir, outDir) => {
    await expect(
      speakGeminiApi(hiScene(), {
        out: join(outDir, "dead.wav"),
        keyPoolDir: poolDir,
        fetchImpl: async () => errRes(401, { error: { message: "Revoked" } }),
      }),
    ).rejects.toThrow(/all keys in pool are disabled/i);
  });
});

test("speakGeminiApi and batchGeminiApi protect existing outputs before HTTP calls and rotate across takes", async () => {
  await withPoolAndOut(
    [
      { label: "k1", value: "AIza-k1" },
      { label: "k2", value: "AIza-k2" },
    ],
    async (poolDir, outDir) => {
      const out1 = join(outDir, "01.wav");
      const out2 = join(outDir, "02.wav");
      const wav = makeValidWav(1200);
      writeFileSync(out2, "keep-me");
      let precheckCalls = 0;
      const manifest = validateBatchManifest({
        temperature: 0.65,
        voices: ["Rasalgethi"],
        takes: [
          { out: out1, text: "Take one." },
          { out: out2, text: "Take two.", temperature: 0.75 },
        ],
      });
      await expect(
        batchGeminiApi(manifest, {
          keyPoolDir: poolDir,
          force: false,
          fetchImpl: async () => {
            precheckCalls++;
            return makeAudioResponse(wav);
          },
        }),
      ).rejects.toThrow(/already exists/);
      expect(precheckCalls).toBe(0);
      expect(existsSync(out1)).toBe(false);
      expect(readFileSync(out2, "utf8")).toBe("keep-me");

      const usedKeys: string[] = [];
      const res = await batchGeminiApi(manifest, {
        keyPoolDir: poolDir,
        force: true,
        switchDelayMs: 0,
        fetchImpl: async (_url, init) => {
          usedKeys.push(new Headers(init?.headers).get("x-goog-api-key") ?? "");
          return makeAudioResponse(wav);
        },
      });
      expect(res.takes).toHaveLength(2);
      expect(usedKeys).toEqual(["AIza-k1", "AIza-k2"]);
      expect(readFileSync(out1)).toEqual(wav);
      expect(readFileSync(out2)).toEqual(wav);
    },
  );
});

test("key pool fails closed on empty --key-pool-dir, honors roundWaitCapMs, and supports single-key fallback", async () => {
  const emptyPoolDir = mkdtempSync(join(tmpdir(), "aistudio-tts-empty-pool-"));
  const outDir = mkdtempSync(join(tmpdir(), "aistudio-tts-wait-"));
  const pools: string[] = [emptyPoolDir];
  const mkP = (keys: Array<{ label: string; value: string }>) => {
    const d = makeTempPool(keys);
    pools.push(d);
    return d;
  };
  const prevGemini = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "AIza-env-should-not-be-used";
  const realNow = Date.now.bind(Date);
  let skew = 0;
  const nowSpy = spyOn(Date, "now").mockImplementation(() => realNow() + skew);
  const sleepSpy = spyOn(Bun, "sleep").mockImplementation(async (ms) => {
    skew += Number(ms) || 0;
  });
  const spk = (name: string, opts: Partial<Parameters<typeof speakGeminiApi>[1]>) =>
    speakGeminiApi(hiScene(), { out: join(outDir, name), switchDelayMs: 0, ...opts });
  try {
    await expect(
      spk("empty.wav", {
        keyPoolDir: emptyPoolDir,
        fetchImpl: async () => {
          throw new Error("nope");
        },
      }),
    ).rejects.toThrow(/--key-pool-dir/i);

    await expect(
      spk("cap.wav", {
        keyPoolDir: mkP([
          { label: "k1", value: "AIza-k1" },
          { label: "k2", value: "AIza-k2" },
        ]),
        rounds: 3,
        roundWaitCapMs: 2_000,
        fetchImpl: async () =>
          errRes(429, { error: { message: "Rate limit. Please retry in 120s." } }),
      }),
    ).rejects.toThrow(/rate limit.*next key frees in/i);

    let shortCalls = 0;
    const ok = await spk("short.wav", {
      keyPoolDir: mkP([{ label: "k1", value: "AIza-k1" }]),
      rounds: 2,
      roundWaitCapMs: 2_000,
      fetchImpl: async () =>
        ++shortCalls === 1
          ? errRes(429, { error: { message: "Rate limit. Please retry in 1s." } })
          : makeAudioResponse(makeValidWav(480)),
    });
    expect(shortCalls).toBe(2);
    expect(ok.keyLabel).toBe("k1");

    await expect(
      spk("s429.wav", {
        apiKey: "AIza-direct",
        rounds: 3,
        roundWaitCapMs: 2_000,
        fetchImpl: async () =>
          errRes(429, { error: { message: "Rate limit. Please retry in 120s." } }),
      }),
    ).rejects.toThrow(/Rate limit/i);

    let single503Calls = 0;
    const singleOk = await spk("s503.wav", {
      apiKey: "AIza-direct",
      rounds: 2,
      fetchImpl: async () =>
        ++single503Calls === 1
          ? errRes(503, { error: { message: "Busy" } })
          : makeAudioResponse(makeValidWav(480)),
    });
    expect(single503Calls).toBe(2);
    expect(singleOk.keyLabel).toBeNull();
    expect(sleepSpy).toHaveBeenCalled();
  } finally {
    sleepSpy.mockRestore();
    nowSpy.mockRestore();
    if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGemini;
    for (const p of pools) rmSync(p, { recursive: true, force: true });
    rmSync(outDir, { recursive: true, force: true });
  }
});

test("listGeminiApiVoices normalizes entries, guards NaN pageSize, and rejects invalid payloads", async () => {
  await withPoolAndOut([{ label: "k1", value: "AIza-k1" }], async (poolDir) => {
    let requestedUrl = "";
    const result = await listGeminiApiVoices({
      search: "Zeno",
      pageSize: Number.NaN,
      keyPoolDir: poolDir,
      fetchImpl: async (url) => {
        requestedUrl = url;
        return Response.json({
          voices: [
            {
              id: "en-us-zeno",
              type: "prebuilt",
              display_name: "Zeno",
              language_code: "en-US",
              region_code: "US",
            },
          ],
        });
      },
    });
    expect([requestedUrl.includes("search=Zeno"), requestedUrl.includes("page_size=50")]).toEqual([
      true,
      true,
    ]);
    expect(result.voices[0]).toMatchObject({
      id: "en-us-zeno",
      name: "Zeno",
      language: "en-US",
      region: "US",
    });
    await expect(
      listGeminiApiVoices({
        keyPoolDir: poolDir,
        fetchImpl: async () => Response.json({ voices: "invalid" }),
      }),
    ).rejects.toThrow(/invalid/i);
  });
});

test("isIdenticalPayloadQpsError, 503 capacity caps, and identical-payload QPS backoff keep key cooldowns clean", async () => {
  expect(
    isIdenticalPayloadQpsError(
      "The query-per-second (QPS) limit for identical or near-identical request payloads has been exceeded.",
    ),
  ).toBe(true);
  expect(
    isIdenticalPayloadQpsError(
      "Rate limit exceeded for model gemini-3.8-flash-tts (limit: 3 requests per minute on Free Tier).",
    ),
  ).toBe(false);

  const qpsRes = () =>
    errRes(429, {
      error: {
        code: "too_many_requests",
        message:
          "The query-per-second (QPS) limit for identical or near-identical request payloads has been exceeded.",
      },
    });
  const busyRes = (msg = "Backend busy") =>
    errRes(503, { error: { code: "service_unavailable", message: msg } });
  const wav = makeValidWav(480);
  const dirs: string[] = [];
  const mkOut = (tag: string) => {
    const d = mkdtempSync(join(tmpdir(), `aistudio-tts-${tag}-`));
    dirs.push(d);
    return d;
  };
  const mkKeys = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ label: `k${i + 1}`, value: `AIza-k${i + 1}` }));

  try {
    const pBackoff = makeTempPool(mkKeys(4));
    dirs.push(pBackoff);
    const sBackoff: number[] = [];
    let cBackoff = 0;
    const rBackoff = await speakGeminiApi(
      validateScene({ voices: ["Achird"], blocks: [{ text: "Same script." }] }),
      {
        out: join(mkOut("qps"), "qps.wav"),
        keyPoolDir: pBackoff,
        jitterRatio: 0,
        sleepImpl: async (ms) => void sBackoff.push(ms),
        fetchImpl: async () => (++cBackoff <= 2 ? qpsRes() : makeAudioResponse(wav)),
      },
    );
    expect([cBackoff, rBackoff.keyLabel, sBackoff]).toEqual([3, "k3", [2_500, 5_000]]);
    const stBackoff = JSON.parse(readFileSync(join(pBackoff, "state.json"), "utf8"));
    expect([
      stBackoff.until,
      stBackoff.dead,
      stBackoff.stats.k1,
      stBackoff.stats.k2,
      stBackoff.stats.k3.ok,
    ]).toEqual([{}, {}, undefined, undefined, 1]);

    const runCap = async (keyCount: number, tag: string, handler: (call: number) => Response) => {
      const pDir = makeTempPool(mkKeys(keyCount));
      dirs.push(pDir);
      const sleeps: number[] = [];
      let calls = 0;
      let caught: unknown;
      try {
        await speakGeminiApi(hiScene(), {
          out: join(mkOut(tag), `${tag}.wav`),
          keyPoolDir: pDir,
          rounds: 2,
          jitterRatio: 0,
          sleepImpl: async (ms) => void sleeps.push(ms),
          fetchImpl: async () => handler(++calls),
        });
      } catch (e) {
        caught = e;
      }
      return { pDir, caught: caught as GeminiApiFallbackableError, calls, sleeps };
    };

    const cap503 = await runCap(10, "503", () => busyRes());
    expect([
      cap503.caught instanceof GeminiApiFallbackableError,
      cap503.caught.reason,
      cap503.calls,
      cap503.sleeps,
    ]).toEqual([true, "capacity", 5, [2_000, 4_000, 8_000, 16_000]]);

    const capQps = await runCap(8, "qpscap", () => qpsRes());
    expect([
      capQps.caught instanceof GeminiApiFallbackableError,
      capQps.caught.reason,
      capQps.calls,
      capQps.sleeps,
      existsSync(join(capQps.pDir, "state.json")),
    ]).toEqual([true, "payload_qps", 5, [2_500, 5_000, 10_000, 20_000], false]);
    expect(capQps.caught.message).toMatch(/identical-payload QPS/i);

    const cascade = await runCap(6, "casc", (n) => (n === 1 ? busyRes("Transient 503") : qpsRes()));
    expect([
      cascade.caught instanceof GeminiApiFallbackableError,
      cascade.caught.reason,
      cascade.calls,
      cascade.sleeps,
    ]).toEqual([true, "payload_qps", 5, [2_000, 5_000, 10_000, 20_000]]);
    const stCascade = JSON.parse(readFileSync(join(cascade.pDir, "state.json"), "utf8"));
    expect([stCascade.until, stCascade.dead]).toEqual([{}, {}]);

    const pOne = makeTempPool(mkKeys(1));
    dirs.push(pOne);
    const sOne: number[] = [];
    const sSingle: number[] = [];
    let [cOne, cSingle] = [0, 0];
    const rOne = await speakGeminiApi(hiScene(), {
      out: join(mkOut("one"), "pool1.wav"),
      keyPoolDir: pOne,
      rounds: 2,
      jitterRatio: 0,
      sleepImpl: async (ms) => void sOne.push(ms),
      fetchImpl: async () => (++cOne === 1 ? qpsRes() : makeAudioResponse(wav)),
    });
    const rSingle = await speakGeminiApi(hiScene(), {
      out: join(mkOut("single"), "single.wav"),
      apiKey: "AIza-single",
      rounds: 2,
      roundWaitCapMs: 5_000,
      jitterRatio: 0,
      sleepImpl: async (ms) => void sSingle.push(ms),
      fetchImpl: async () => (++cSingle === 1 ? qpsRes() : makeAudioResponse(wav)),
    });
    expect([cOne, sOne, rOne.keyLabel, cSingle, sSingle, rSingle.keyLabel]).toEqual([
      2,
      [2_500],
      "k1",
      2,
      [2_500],
      null,
    ]);
  } finally {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  }
});

test("executeAutoSpeak and executeAutoBatch fall back to web on capacity/QPS errors and fail closed on 400 or empty pool", async () => {
  const poolDir = makeTempPool([
    { label: "k1", value: "AIza-k1" },
    { label: "k2", value: "AIza-k2" },
  ]);
  const emptyPoolDir = mkdtempSync(join(tmpdir(), "aistudio-tts-auto-empty-"));
  const outDir = mkdtempSync(join(tmpdir(), "aistudio-tts-auto-"));
  const scene = validateScene({ voices: ["Zeno"], blocks: [{ text: "Fallback test." }] });
  const wav = makeValidWav(480);
  let webCalls = 0;
  const fallbackWeb = async () => {
    webCalls++;
    return { path: join(outDir, "fallback.wav"), bytes: 1000, duration: 1.5 };
  };
  try {
    const res = await executeAutoSpeak(
      scene,
      {
        out: join(outDir, "fallback.wav"),
        keyPoolDir: poolDir,
        rounds: 1,
        maxSharedRetries: 0,
        jitterRatio: 0,
        sleepImpl: async () => {},
        fetchImpl: async () =>
          errRes(429, {
            error: {
              code: "too_many_requests",
              message:
                "The query-per-second (QPS) limit for identical or near-identical request payloads has been exceeded.",
            },
          }),
      },
      fallbackWeb,
    );
    expect([webCalls, res.backend, res.duration]).toEqual([1, "web", 1.5]);

    await expect(
      executeAutoSpeak(
        scene,
        {
          out: join(outDir, "bad-voice.wav"),
          keyPoolDir: poolDir,
          fetchImpl: async () =>
            errRes(400, {
              error: { message: "No matching speaker voice found", code: "invalid_request" },
            }),
        },
        fallbackWeb,
      ),
    ).rejects.toThrow(/No matching speaker voice/);
    await expect(
      executeAutoSpeak(
        scene,
        { out: join(outDir, "empty-pool.wav"), keyPoolDir: emptyPoolDir },
        fallbackWeb,
      ),
    ).rejects.toThrow(/--key-pool-dir/i);
    expect(webCalls).toBe(1);

    const [out1, out2, out3] = [1, 2, 3].map((n) => join(outDir, `0${n}.wav`)) as [
      string,
      string,
      string,
    ];
    const manifest = validateBatchManifest({
      temperature: 0.65,
      voices: ["Zeno"],
      takes: [
        { out: out1, text: "Take one." },
        { out: out2, text: "Take two." },
        { out: out3, text: "Take three." },
      ],
    });
    let apiCalls = 0;
    let webBatchOuts: string[] = [];
    const batchRes = await executeAutoBatch(
      manifest,
      {
        keyPoolDir: poolDir,
        rounds: 1,
        maxSharedRetries: 0,
        switchDelayMs: 0,
        jitterRatio: 0,
        sleepImpl: async () => {},
        fetchImpl: async () =>
          ++apiCalls <= 2
            ? makeAudioResponse(wav)
            : errRes(503, { error: { code: "service_unavailable", message: "Overloaded" } }),
      },
      async (remaining) => {
        webBatchOuts = remaining.takes.map((t) => t.out);
        return remaining.takes.map((t, i) => ({
          index: i + 1,
          path: t.out,
          bytes: 512,
          duration: 2.0,
        }));
      },
    );
    expect(webBatchOuts).toEqual([out3]);
    expect(
      batchRes.takes.map((t) => ({ index: t.index, path: t.path, backend: t.backend })),
    ).toEqual([
      { index: 1, path: out1, backend: "api" },
      { index: 2, path: out2, backend: "api" },
      { index: 3, path: out3, backend: "web" },
    ]);
    expect([existsSync(out1), existsSync(out2)]).toEqual([true, true]);
  } finally {
    rmSync(poolDir, { recursive: true, force: true });
    rmSync(emptyPoolDir, { recursive: true, force: true });
    rmSync(outDir, { recursive: true, force: true });
  }
});

test("cli.ts enforces --backend api/auto rules and bans flash-lite-tts on every backend", async () => {
  const cli = resolve(import.meta.dir, "cli.ts");
  const cases: Array<[string[], RegExp | string]> = [
    [["--model", "gemini-3.8-flash-lite-tts", "open"], /flash-lite/i],
    [["--backend", "api", "open"], "speak, batch, and voices"],
    [["--backend", "api", "--account", "1", "voices"], "--account"],
    [["--key-pool-dir", "pool", "tabs"], "--backend api"],
    [["--backend", "api", "--rounds", "11", "voices"], "1 and 10"],
    [["--backend", "auto", "voices"], "speak and batch"],
    [
      ["--backend", "auto", "--tab", "tts-bad_tab", "speak", "scene.json", "--out", "a.wav"],
      "no underscores",
    ],
    [
      ["--backend", "auto", "--account", "bad", "speak", "scene.json", "--out", "a.wav"],
      "--account",
    ],
    [
      [
        "--backend",
        "auto",
        "--model",
        "gemini-3.8-flash-lite-tts",
        "speak",
        "scene.json",
        "--out",
        "a.wav",
      ],
      /flash-lite/i,
    ],
  ];
  const results = await Promise.all(
    cases.map(async ([args, needle]) => {
      const proc = Bun.spawn(["bun", cli, ...args], { stdout: "ignore", stderr: "pipe" });
      return {
        args,
        needle,
        exitCode: await proc.exited,
        stderr: await new Response(proc.stderr).text(),
      };
    }),
  );
  for (const r of results) {
    expect(r.exitCode, r.args.join(" ")).toBe(2);
    if (r.needle instanceof RegExp) expect(r.stderr).toMatch(r.needle);
    else expect(r.stderr).toContain(r.needle);
  }
}, 60_000);
