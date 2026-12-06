import { execFile } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { promisify } from "node:util";

import { DUBBING_SOURCE_MAX_SECONDS } from "./voice-playground-dubbing-contract.ts";
import { DubbingDownloadHttpError } from "./voice-playground-dubbing-download.mjs";
import { audioMimeForExt, sniffContainerMagic } from "./voice-playground-genvoice.mjs";
import { parseSrtCues } from "./voice-playground-recordings.mjs";
import {
  providerAssetIdentity,
  providerAssetPath,
  SAFE_MEDIA_FILE,
} from "./voice-playground-text.mjs";

const run = promisify(execFile);
export async function probeDubbingMedia(path, { signal } = {}) {
  const { stdout } = await run(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration,format_name:stream=codec_type:stream_disposition=attached_pic",
      "-of",
      "json",
      path,
    ],
    { windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024, signal },
  );
  const info = JSON.parse(stdout);
  return {
    hasAudio: info.streams?.some((s) => s.codec_type === "audio") === true,
    hasVideo:
      info.streams?.some((s) => s.codec_type === "video" && s.disposition?.attached_pic !== 1) ===
      true,
    durationSeconds: Number(info.format?.duration),
    format: info.format?.format_name,
  };
}
export async function withDubbingWave(path, signal, use) {
  const info = await probeDubbingMedia(path, { signal });
  if (
    !info.hasAudio ||
    info.hasVideo ||
    !(info.durationSeconds > 0 && info.durationSeconds <= DUBBING_SOURCE_MAX_SECONDS)
  )
    throw new Error(
      "This recording needs a supported Dubbing source format and a duration of at most 2.5 hours",
    );
  const folder = mkdtempSync(join(tmpdir(), "dubbing-audio-"));
  try {
    const destination = join(folder, "source.wav");
    await run(
      "ffmpeg",
      [
        "-v",
        "error",
        "-i",
        path,
        "-map",
        "0:a:0",
        "-vn",
        "-ac",
        "2",
        "-ar",
        "48000",
        "-c:a",
        "pcm_s16le",
        destination,
      ],
      { windowsHide: true, timeout: 20 * 60_000, maxBuffer: 1024 * 1024, signal },
    );
    signal?.throwIfAborted();
    return await use(destination);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const audioFormats = new Map([
  ["aac", ".aac"],
  ["aiff", ".aiff"],
  ["flac", ".flac"],
  ["mov", ".m4a"],
  ["mp3", ".mp3"],
  ["ogg", ".ogg"],
  ["wav", ".wav"],
  ["matroska", ".webm"],
]);
const asExtension = (path, extension) => path.slice(0, -extname(path).length) + extension;
const audioExtension = async (path, format) =>
  audioFormats.get(format?.split(",")[0]) ??
  sniffContainerMagic(new Uint8Array(await Bun.file(path).slice(0, 4096).arrayBuffer()));
const readArchiveVersion = (value) => {
  try {
    const version = JSON.parse(value);
    return Array.isArray(version) ? version : [];
  } catch {
    return [];
  }
};
const matchesAssetVersion = (key, url, checkpoint) => {
  const identity = providerAssetIdentity(url);
  return (
    key === (identity ?? null) ||
    (key === (providerAssetPath(url) ?? null) &&
      (!checkpoint || providerAssetIdentity(checkpoint.url) === identity))
  );
};
const savedFileSize = (path) => {
  const info = statSync(path, { throwIfNoEntry: false });
  return info?.isFile() ? info.size : 0;
};
export function createDubbingArchiver({ dir, scope, sourceFor, download, saveItem, apiBase }) {
  return async (task, job, { signal, save = async () => {} } = {}) => {
    if (typeof task.result?.audio_url !== "string")
      throw new Error("Dubbing completed without a downloadable result; refresh its history");
    const id = `pg_${job.id}`;
    const source = await sourceFor(job, { signal });
    const version = job.confirmedArchive ?? {
      updatedAt: task.updated_at ?? job.remoteUpdatedAt,
      creditsDeducted: job.creditsDeducted,
    };
    const reuseLegacy = version.legacyDownloads === true && job.archiveVersion === undefined;
    const legacyResultReady = reuseLegacy && job.downloads?.result?.phase === "completed";
    const originalVideoFile = `duborig_${job.id}.mp4`;
    const originalVideoUrl =
      task.metadata?.original_video_url ??
      (reuseLegacy &&
      job.downloads?.original?.phase === "completed" &&
      existsSync(join(dir, "sources", originalVideoFile))
        ? job.downloads.original.url
        : undefined);
    const expectsVideo = source?.hasVideo === true || Boolean(originalVideoUrl);
    const videoHint =
      version.video === true ||
      expectsVideo ||
      /\.mp4(?:[?#]|$)/i.test(task.result.audio_url) ||
      (legacyResultReady && existsSync(join(dir, "video", `${id}.mp4`)));
    for (const folder of ["audio", "video", "srt", "sources"])
      mkdirSync(join(dir, folder), { recursive: true });
    const versionKey = [Date.parse(version.updatedAt), version.creditsDeducted, videoHint];
    const resultUrls = [task.result.audio_url, task.result.srt_url];
    const archiveVersion = JSON.stringify([
      ...versionKey,
      ...resultUrls.map(providerAssetIdentity),
    ]);
    const previous = readArchiveVersion(job.archiveVersion);
    const sameResult =
      JSON.stringify(previous.slice(0, 3)) === JSON.stringify(versionKey) &&
      matchesAssetVersion(previous[3], task.result.audio_url, job.downloads?.result);
    const sameSubtitles =
      sameResult && matchesAssetVersion(previous[4], task.result.srt_url, job.downloads?.subtitles);
    const downloads = reuseLegacy
      ? { ...job.downloads }
      : {
          original: job.downloads?.original,
          result: sameResult ? job.downloads?.result : undefined,
          subtitles: sameSubtitles ? job.downloads?.subtitles : undefined,
        };
    let derivedAudioBytes = sameResult || legacyResultReady ? job.derivedAudioBytes : undefined;
    if (job.archiveVersion !== archiveVersion)
      await save({
        archiveVersion,
        downloads: { ...downloads },
        derivedAudioBytes,
        ...(reuseLegacy && {
          confirmedArchive: {
            ...version,
            video: videoHint,
            metadata: { ...task.metadata, original_video_url: originalVideoUrl },
          },
        }),
      });
    const saveDownloads = () => save({ downloads: { ...downloads }, derivedAudioBytes });
    const savedAsset = (path, checkpoint) => {
      const bytes = savedFileSize(path);
      return bytes > 0 && (checkpoint.bytes == null || checkpoint.bytes === bytes);
    };
    const fetchSaved = async (key, url, folder, file, maxBytes) => {
      const destination = join(dir, folder, file);
      const checkpoint = downloads[key];
      if (
        checkpoint?.phase === "completed" &&
        providerAssetIdentity(checkpoint.url) === providerAssetIdentity(url)
      ) {
        const typedFile =
          typeof checkpoint.extension === "string" ? asExtension(file, checkpoint.extension) : file;
        const typedFolder =
          key === "result" && ["audio", "video"].includes(checkpoint.folder)
            ? checkpoint.folder
            : folder;
        const typedPath = SAFE_MEDIA_FILE.test(typedFile)
          ? join(dir, typedFolder, typedFile)
          : destination;
        for (const path of new Set([typedPath, destination])) {
          if (savedAsset(path, checkpoint)) {
            signal?.throwIfAborted();
            return path;
          }
        }
      }
      if (key === "result") derivedAudioBytes = undefined;
      await download({
        url,
        destination,
        maxBytes,
        signal,
        checkpoint: checkpoint?.phase === "completed" ? undefined : checkpoint,
        save: async (next) => {
          downloads[key] = next;
          await saveDownloads();
        },
      });
      signal?.throwIfAborted();
      return destination;
    };
    const unavailableAssets = [];
    const fetchCompanion = async (key, ...args) => {
      try {
        return await fetchSaved(key, ...args);
      } catch (error) {
        signal?.throwIfAborted();
        if (
          !(error instanceof DubbingDownloadHttpError) ||
          ![403, 404, 410].includes(error.httpStatus)
        )
          throw error;
        unavailableAssets.push(key);
        return null;
      }
    };
    const placeMedia = async (key, path, folder, extension) => {
      const target = join(dir, folder, asExtension(basename(path), extension));
      if (path === target) return path;
      downloads[key] = { ...downloads[key], folder, extension };
      await saveDownloads();
      signal?.throwIfAborted();
      renameSync(path, target);
      return target;
    };
    const verifyMedia = async (key, path, requireVideo = false) => {
      let error;
      try {
        const info = await probeDubbingMedia(path, { signal });
        const extension = info.hasVideo
          ? info.format?.split(",").includes("mp4")
            ? ".mp4"
            : null
          : await audioExtension(path, info.format);
        if (
          extension &&
          info.hasAudio &&
          (!requireVideo || info.hasVideo) &&
          Number.isFinite(info.durationSeconds) &&
          info.durationSeconds > 0
        )
          return { ...info, extension };
        error = new Error(`Downloaded Dubbing ${key} has no valid matching audio/video stream`);
      } catch (cause) {
        signal?.throwIfAborted();
        if (typeof cause.code !== "number" || cause.killed || cause.signal) throw cause;
        error = cause;
      }
      delete downloads[key];
      if (key === "result") derivedAudioBytes = undefined;
      await saveDownloads();
      throw error;
    };
    const staged = await fetchSaved(
      "result",
      task.result.audio_url,
      videoHint ? "video" : "audio",
      `${id}${videoHint ? ".mp4" : ".mp3"}`,
      2 * 1024 ** 3,
    );
    const info = await verifyMedia("result", staged, expectsVideo);
    const video = info.hasVideo;
    const result = await placeMedia("result", staged, video ? "video" : "audio", info.extension);
    const resultFile = basename(result);
    const audioPath = video ? join(dir, "audio", `${id}.mp3`) : result;
    const audioFile = basename(audioPath);
    if (video && (!derivedAudioBytes || savedFileSize(audioPath) !== derivedAudioBytes)) {
      const part = `${audioPath}.part`;
      try {
        await run(
          "ffmpeg",
          [
            "-v",
            "error",
            "-y",
            "-i",
            result,
            "-map",
            "0:a:0",
            "-vn",
            "-c:a",
            "libmp3lame",
            "-q:a",
            "2",
            "-f",
            "mp3",
            part,
          ],
          { windowsHide: true, timeout: 20 * 60_000, maxBuffer: 1024 * 1024, signal },
        );
        signal?.throwIfAborted();
        renameSync(part, audioPath);
        derivedAudioBytes = savedFileSize(audioPath);
        await save({ derivedAudioBytes });
      } catch (error) {
        rmSync(part, { force: true });
        throw error;
      }
    }
    let sourceFile = source?.path ? basename(source.path) : undefined;
    if (!sourceFile) {
      const url = originalVideoUrl || task.source_audio_url;
      if (typeof url === "string" && url) {
        const file = originalVideoUrl ? originalVideoFile : `duborig_${job.id}.mp3`;
        const path = await fetchCompanion("original", url, "sources", file, 2 * 1024 ** 3);
        if (path) {
          const original = await verifyMedia("original", path, Boolean(originalVideoUrl));
          sourceFile = basename(await placeMedia("original", path, "sources", original.extension));
        }
      }
    }
    let srtFile,
      srtText,
      text = "";
    if (typeof task.result.srt_url === "string" && task.result.srt_url) {
      const path = await fetchCompanion(
        "subtitles",
        task.result.srt_url,
        "srt",
        `${id}.srt`,
        8 * 1024 * 1024,
      );
      if (path) {
        srtFile = basename(path);
        srtText = readFileSync(path, "utf8");
        const cues = parseSrtCues(srtText);
        if (!cues.length) {
          delete downloads.subtitles;
          await saveDownloads();
          throw new Error("GenVoice returned invalid SRT captions");
        }
        text = cues.map((cue) => cue.text.replace(/\r?\n/g, " ")).join("\n");
      }
    }
    signal?.throwIfAborted();
    if (unavailableAssets.length || job.unavailableAssets?.length)
      await save({ unavailableAssets });
    const now = new Date().toISOString(),
      settings = job.settings;
    return saveItem({
      id,
      scope,
      kind: "dubbing",
      title:
        job.title ||
        `${source?.filename || task.metadata?.source_file_name || "Dubbed recording"} · ${settings.targetLanguage}`,
      text,
      tags: [],
      provider: settings.provider,
      voiceId: settings.provider === "minimax" ? settings.ttsVoiceId || "" : settings.voiceId,
      voiceName: settings.voiceName || task.metadata?.voice_name || settings.voiceId,
      modelId: settings.modelId,
      languageCode: settings.targetLanguage,
      voiceSettings: {},
      audioFile,
      mimeType: audioMimeForExt(extname(audioFile)),
      bytes: statSync(audioPath).size,
      durationSeconds: info.durationSeconds,
      srtFile,
      srtText,
      remoteTaskId: task.id,
      creditsDeducted: job.creditsDeducted,
      ...(Number.isFinite(job.creditsDeducted) &&
        job.creditsDeducted >= 0 && {
          creditsReported: true,
          creditsSource: "history",
        }),
      favorite: false,
      isTemplate: false,
      exportTranscript: Boolean(srtFile),
      rights: { status: "unverified", checkedAt: now },
      createdAt: job.createdAt,
      updatedAt: now,
      dubbing: {
        jobId: job.id,
        taskId: task.id,
        sourceFile,
        sourceName: source?.filename || task.metadata?.source_file_name,
        sourceLanguage: settings.sourceLanguage,
        targetLanguage: settings.targetLanguage,
        voiceId: settings.voiceId,
        ttsVoiceId: settings.ttsVoiceId,
        modelId: settings.modelId,
        resultFile: video ? resultFile : undefined,
        estimatedCredits: job.estimatedCredits,
        sourceUrl: apiBase(),
        createdAt: job.createdAt,
      },
    });
  };
}
