import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, truncateSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { downloadDubbingFile } from "../src/voice-playground-dubbing-download.mjs";
import {
  createDubbingArchiver,
  probeDubbingMedia,
} from "../src/voice-playground-dubbing-media.mjs";
import { wrapPcm16ToWav } from "../src/voice-playground-genvoice.mjs";

test("an interrupted format rename resumes its original bytes without another download", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dubbing-format-rename-"));
  const audio = wrapPcm16ToWav(Buffer.alloc(8000), 16000);
  let checkpoint = {},
    interrupted = false,
    downloads = 0;
  const archive = createDubbingArchiver({
    dir,
    scope: "project",
    apiBase: () => "https://api.genvoice.pro/v1",
    sourceFor: () => undefined,
    saveItem: (item) => item,
    download: (options) =>
      downloadDubbingFile({
        ...options,
        checkUrl: async () => {},
        fetchImpl: async () => {
          downloads++;
          return new Response(audio);
        },
      }),
  });
  const task = {
    id: "cloud",
    result: { audio_url: "https://cdn.invalid/result.mp3" },
  };
  const job = {
    id: "dub_format",
    settings: {
      sourceLanguage: "en",
      targetLanguage: "vi",
      provider: "minimax",
      voiceId: "narrator",
    },
  };
  const save = async (patch) => {
    checkpoint = { ...checkpoint, ...patch };
    if (patch.downloads?.result?.extension === ".wav" && !interrupted) {
      interrupted = true;
      throw Error("Stopped after recording the format change");
    }
  };
  try {
    await expect(archive(task, job, { save })).rejects.toThrow("Stopped after recording");
    expect(readFileSync(join(dir, "audio", "pg_dub_format.mp3"))).toEqual(audio);
    const recovered = await archive(task, { ...job, ...checkpoint }, { save });
    expect(recovered.audioFile).toBe("pg_dub_format.wav");
    expect(recovered.mimeType).toBe("audio/wav");
    expect(readFileSync(join(dir, "audio", recovered.audioFile))).toEqual(audio);
    expect(downloads).toBe(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);

test.each(["downloaded", "derived"])(
  "an interrupted archive repairs truncated %s audio before publishing",
  async (scenario) => {
    const dir = mkdtempSync(join(tmpdir(), "dubbing-truncated-audio-"));
    const video = scenario === "derived";
    const filename = video ? "result.mp4" : "result.mp3";
    const fixture = join(dir, filename);
    const args = ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100"];
    if (video)
      args.push("-f", "lavfi", "-i", "color=c=blue:s=160x90:r=5", "-c:v", "libx264", "-c:a", "aac");
    let checkpoint = {},
      subtitlesReady = false,
      mediaDownloads = 0;
    const archive = createDubbingArchiver({
      dir,
      scope: "project",
      apiBase: () => "https://api.genvoice.pro/v1",
      sourceFor: () => undefined,
      saveItem: (item) => item,
      download: (options) =>
        downloadDubbingFile({
          ...options,
          checkUrl: async () => {},
          fetchImpl: async (url) => {
            if (url.endsWith(".srt"))
              return subtitlesReady
                ? new Response("1\n00:00:00,000 --> 00:00:01,000\nHello.")
                : new Response(null, { status: 503 });
            mediaDownloads++;
            return new Response(readFileSync(fixture));
          },
        }),
    });
    const job = {
      id: "dub_size",
      settings: {
        sourceLanguage: "en",
        targetLanguage: "vi",
        provider: "minimax",
        voiceId: "narrator",
      },
    };
    const task = {
      id: "cloud",
      updated_at: "2026-12-01T00:00:00Z",
      result: {
        audio_url: `https://cdn.invalid/${filename}`,
        srt_url: "https://cdn.invalid/result.srt",
      },
    };
    const save = async (patch) => {
      checkpoint = { ...checkpoint, ...patch };
    };
    const audioPath = join(dir, "audio", "pg_dub_size.mp3");
    try {
      execFileSync("ffmpeg", [...args, "-t", "2", fixture], { windowsHide: true, timeout: 30000 });
      await expect(archive(task, job, { save })).rejects.toThrow(/503/);
      const original = readFileSync(audioPath);
      truncateSync(audioPath, Math.floor(original.length / 2));
      expect((await probeDubbingMedia(audioPath)).hasAudio).toBe(true);
      subtitlesReady = true;
      const item = await archive(task, { ...job, ...checkpoint }, { save });
      expect(item.bytes).toBe(original.length);
      expect(readFileSync(audioPath)).toEqual(original);
      expect(mediaDownloads).toBe(video ? 1 : 2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  30000,
);

test.each(["timestamp", "origin", "subtitles"])(
  "Dubbing preserves one media version after the %s changes",
  async (change) => {
    const dir = mkdtempSync(join(tmpdir(), "dubbing-media-")),
      fixture = join(dir, "source.mp4"),
      revised = join(dir, "revised.mp4");
    const createVideo = (path, frequency) =>
      execFileSync(
        "ffmpeg",
        [
          "-v",
          "error",
          "-f",
          "lavfi",
          "-i",
          "color=c=blue:s=160x90:r=5",
          "-f",
          "lavfi",
          "-i",
          `sine=frequency=${frequency}:sample_rate=44100`,
          "-t",
          "0.4",
          "-c:v",
          "libx264",
          "-c:a",
          "aac",
          path,
        ],
        { windowsHide: true, timeout: 30000 },
      );
    createVideo(fixture, 440);
    createVideo(revised, 660);
    const sameResult = change === "subtitles";
    const original = readFileSync(fixture),
      updated = readFileSync(revised),
      srt = "1\n00:00:00,000 --> 00:00:00,400\nXin chào.\n";
    let stored,
      available = false,
      downloads = 0,
      checkpoint = {};
    const archive = createDubbingArchiver({
      dir,
      scope: "project",
      apiBase: () => "https://api.genvoice.pro/v1",
      sourceFor: () => ({ path: fixture, filename: "source.mp4", hasVideo: true }),
      download: (options) =>
        downloadDubbingFile({
          ...options,
          checkUrl: async () => {},
          fetchImpl: async (url) => {
            downloads++;
            if (url.endsWith(".srt"))
              return available ? new Response(srt) : new Response(null, { status: 503 });
            if (available && sameResult) return new Response(null, { status: 403 });
            return new Response(available ? updated : original);
          },
        }),
      saveItem: async (item) => {
        if (!available && sameResult) throw Error("Recording library interrupted");
        stored ??= item;
        return stored;
      },
    });
    const job = {
      id: "dub_media",
      settings: {
        sourceId: "original",
        provider: "minimax",
        sourceLanguage: "en",
        targetLanguage: "vi",
        voiceId: "Wise_Woman",
        voiceName: "Wise Woman",
        modelId: "speech-2.8-hd",
      },
      createdAt: new Date().toISOString(),
      estimatedCredits: 20,
      creditsDeducted: 20,
    };
    const save = async (patch) => {
      checkpoint = { ...checkpoint, ...patch };
    };
    const first = {
      id: "cloud_media",
      updated_at: "2026-12-01T00:00:00Z",
      result: {
        audio_url: "https://cdn.invalid/result.mp4",
        ...(sameResult ? {} : { srt_url: "https://cdn.invalid/vi.srt" }),
      },
    };
    try {
      await expect(archive(first, job, { save })).rejects.toThrow(
        sameResult ? /interrupted/ : /503/,
      );
      const earlierAudio = readFileSync(join(dir, "audio", "pg_dub_media.mp3"));
      available = true;
      const latest = sameResult
        ? { ...first, result: { ...first.result, srt_url: "https://cdn.invalid/vi.srt" } }
        : change === "timestamp"
          ? { ...first, updated_at: "2026-12-01T00:01:00Z" }
          : {
              ...first,
              result: {
                audio_url: "https://next.invalid/result.mp4",
                srt_url: "https://next.invalid/vi.srt",
              },
            };
      const item = await archive(latest, { ...job, ...checkpoint }, { save });
      expect(item.kind).toBe("dubbing");
      expect(item.languageCode).toBe("vi");
      expect(item.text).toContain("Xin chào.");
      expect(item.dubbing.resultFile).toEndWith(".mp4");
      expect(item.voiceId).toBe("");
      expect(item.dubbing.voiceId).toBe("Wise_Woman");
      expect(await probeDubbingMedia(join(dir, "audio", item.audioFile))).toMatchObject({
        hasAudio: true,
        hasVideo: false,
      });
      expect(
        readFileSync(join(dir, "video", item.dubbing.resultFile)).equals(
          sameResult ? original : updated,
        ),
      ).toBe(true);
      expect(readFileSync(join(dir, "audio", item.audioFile)).equals(earlierAudio)).toBe(
        sameResult,
      );
      expect(readFileSync(fixture)).toEqual(original);
      expect(readFileSync(join(dir, "srt", item.srtFile), "utf8")).toBe(srt);
      const again = await archive(latest, { ...job, ...checkpoint });
      expect(again.id).toBe(item.id);
      expect(downloads).toBe(sameResult ? 2 : 4);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  30000,
);
