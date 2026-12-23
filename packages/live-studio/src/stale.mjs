import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { parseFileJson } from "./file-json.ts";
import { seenSound } from "./narration.ts";
import { changedRenderAsset } from "./render-assets.mjs";
import { drawnCuts, filmVideo, readRenderEvidence, renderIdentity } from "./video.mjs";

const mixer = fileURLToPath(new URL("../../../scripts/sound/mix.py", import.meta.url));

const currentAudioSources = (root, names) => {
  const result = spawnSync("python", [mixer, "--resolve-audio"], {
    cwd: root,
    input: JSON.stringify({ names }),
    encoding: "utf8",
    timeout: 30_000,
    windowsHide: true,
    env: { ...process.env, PYTHONIOENCODING: "utf-8" },
  });
  if (result.status !== 0) return null;
  try {
    return JSON.parse(result.stdout);
  } catch {
    return null;
  }
};

const isNonPictureSrcFile = (rel) => {
  const base = basename(rel).toLowerCase();
  return base === "beats.json" || base.endsWith(".md") || /\.(?:test|spec)\.[^.]+$/i.test(base);
};

const readAudioDocument = (root, sound) => {
  if (!sound) return null;
  const p = join(root, sound);
  if (!existsSync(p)) return null;
  try {
    const doc = parseFileJson(readFileSync(p, "utf8"));
    return doc && typeof doc === "object" ? doc : null;
  } catch {
    return null;
  }
};

const audioChoiceKeysOf = (audioDoc, config, mixedEvidence) => {
  const keys = new Set();
  for (const k of Object.keys(config?.soundSources ?? {})) keys.add(k);
  for (const k of Object.keys(mixedEvidence?.audioSources ?? {})) keys.add(k);
  if (audioDoc && typeof audioDoc === "object") {
    if (typeof audioDoc.narration === "string" && audioDoc.narration) keys.add(audioDoc.narration);
    for (const item of [...(audioDoc.sfx ?? []), ...(audioDoc.beds ?? [])]) {
      if (typeof item?.name === "string" && item.name) keys.add(item.name);
    }
  }
  return keys;
};

const advise = (command, does, then) =>
  command.includes("\n")
    ? `run these one line at a time, which ${does}:\n${[command, then].filter(Boolean).join("\n")}`
    : `${command} ${does}${then ? `, then ${then}` : ""}`;

export const staleVideo = (
  root,
  video,
  { resolveAudioSources = true, since, shared = [] } = {},
) => {
  const file = resolve(root, video);
  const where = filmVideo(root, file);
  const legacyCutList = file === resolve(root, "renders/cuts.json") && existsSync(file);
  if (!where && !legacyCutList) return null;
  const made = statSync(file).mtimeMs;
  const picture = where?.mixed && file.replace(/\.mp4$/, "_video.mp4");
  const pictureFile = picture && existsSync(picture) ? picture : file;
  const pictureMade = since ?? (pictureFile === file ? made : statSync(pictureFile).mtimeMs);
  const evidence = readRenderEvidence(pictureFile);
  const mixedEvidence = picture ? readRenderEvidence(file) : null;
  const relName = (p) => relative(root, p).replaceAll("\\", "/");
  if ((mixedEvidence && !("size" in mixedEvidence)) || (evidence && !("size" in evidence))) {
    const bad = mixedEvidence && !("size" in mixedEvidence) ? file : pictureFile;
    const render = `bun run render ${where?.final ? "final" : "clip"}`;
    const next =
      bad === file && picture
        ? `bun run mix ${relName(picture)}`
        : picture
          ? `${render}, then bun run mix ${relName(picture)}`
          : render;
    return {
      file: relName(bad),
      message: `review metadata no longer matches ${relName(bad)}; ${next}`,
    };
  }
  let config = {};
  try {
    config = parseFileJson(readFileSync(join(root, "package.json"), "utf8"))["live-studio"] ?? {};
  } catch {}
  const sound = config.soundTimeline ?? "src/timeline/audio.json";
  const hasNarrationSnapshot = Boolean(config.soundTimeline || evidence?.seenSound);
  let newest = null;
  const consider = (p) => {
    const rel = relative(root, p).replaceAll("\\", "/");
    const m = statSync(p).mtimeMs;
    if ((!hasNarrationSnapshot || rel !== sound) && m > pictureMade && (!newest || m > newest.m))
      newest = { rel, m };
  };
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) {
        const rel = relative(root, p).replaceAll("\\", "/");
        if (!isNonPictureSrcFile(rel)) consider(p);
      }
    }
  };
  if (existsSync(join(root, "src"))) walk(join(root, "src"));
  shared.forEach(consider);
  const shown = relative(root, file).replaceAll("\\", "/");
  const choices = ["choices.json", "sound_choices.json"].find((p) => existsSync(join(root, p)));
  const hasLiveStudioSnapshot = Boolean(
    evidence && Object.hasOwn(evidence, "liveStudioConfig"),
  );
  const liveStudioChanged =
    hasLiveStudioSnapshot &&
    JSON.stringify(config) !== JSON.stringify(evidence.liveStudioConfig ?? {});
  if (liveStudioChanged) {
    const pkgPath = resolve(root, "package.json");
    const m = existsSync(pkgPath) ? statSync(pkgPath).mtimeMs : Date.now();
    if (!newest || m > newest.m) newest = { rel: "package.json", m: Math.max(m, pictureMade + 1) };
  }
  for (const rel of [
    ...(hasLiveStudioSnapshot ? [] : ["package.json"]),
    config.camTimeline,
    config.lightsTimeline,
    config.shotsTimeline,
    config.textTimeline,
    config.adjustTimeline,
    config.timingTimeline,
    ...Object.keys(config.keyFiles ?? {}),
  ]) {
    if (typeof rel === "string" && existsSync(resolve(root, rel))) consider(resolve(root, rel));
  }
  let choiceChanged;
  if (evidence?.pictureChoices)
    try {
      const picked = choices ? parseFileJson(readFileSync(join(root, choices), "utf8")) : {};
      choiceChanged = Object.entries(evidence.pictureChoices).some(
        ([id, set]) => (picked[id]?.set ?? null) !== set,
      );
    } catch {}
  if (choiceChanged === true && !newest)
    newest = { rel: choices ?? "choices.json (removed)", m: Date.now() };
  else if (choiceChanged === undefined && choices) consider(join(root, choices));
  const changedAsset = changedRenderAsset(root, evidence?.assetInputs);
  let voiceMoved = false;
  const drawnWith = join(
    root,
    "renders",
    where?.final ? "final_chunks" : "chunks",
    "seen-sound.json",
  );
  if (sound)
    try {
      const before =
        evidence?.seenSound ??
        (where?.kind !== "span" && where?.kind !== "chunk" && existsSync(drawnWith)
          ? readFileSync(drawnWith, "utf8")
          : null);
      if (before != null) {
        const now = seenSound(parseFileJson(readFileSync(join(root, sound), "utf8")));
        voiceMoved = JSON.stringify(now) !== before;
      }
    } catch {}
  const moved = `the narration clips moved in ${sound} since it was drawn (the mouths follow them)`;
  if (!voiceMoved && where?.kind === null && evidence?.chunkStamps) {
    const stampsPath = join(
      root,
      "renders",
      where.final ? "final_chunks" : "chunks",
      "stamps.json",
    );
    if (existsSync(stampsPath)) {
      try {
        const diskStamps = JSON.parse(readFileSync(stampsPath, "utf8"));
        const drifted = Object.entries(evidence.chunkStamps)
          .filter(([idx, prev]) => Object.hasOwn(diskStamps, idx) && diskStamps[idx] !== prev)
          .map(([idx]) => Number(idx));
        if (drifted.length) {
          const again = evidence.again ?? `bun run render ${where.final ? "final" : "clip"}`;
          const remix = picture
            ? `, then bun run mix ${relative(root, picture).replaceAll("\\", "/")}`
            : "";
          return {
            file: relative(root, pictureFile).replaceAll("\\", "/"),
            message: `${shown} predates updated chunk${drifted.length === 1 ? "" : "s"} (${drifted.join(", ")}); ${again} rejoins them${remix}`,
          };
        }
      } catch {}
    }
  }
  const oldChunks = evidence?.oldChunks;
  const chunks = Array.isArray(oldChunks) ? oldChunks : [];
  if (!voiceMoved && (chunks.length || evidence?.redraw)) {
    const again =
      evidence.redraw ?? evidence.again ?? `bun run render ${where?.final ? "final" : "clip"}`;
    const remix = picture && `bun run mix ${relative(root, picture).replaceAll("\\", "/")}`;
    const resampled = evidence.otherSubFrames ?? [];
    const resized = evidence.otherSizes ?? [];
    const spans = evidence.otherSpans ?? [];
    const behind = evidence.staleSpans;
    const older = chunks.filter((i) => !resampled.includes(i) && !resized.includes(i));
    const holds = [
      older.length && `older chunks (${older.join(", ")})`,
      resampled.length && `chunks drawn with other sub-frames (${resampled.join(", ")})`,
      resized.length && `chunks drawn at another size (${resized.join(", ")})`,
      spans.length && `spans drawn with other sub-frames or at another size (${spans.join(", ")})`,
      behind && `spans older than ${behind.since} (${behind.names.join(", ")})`,
      evidence.missing && `spans that leave out heard ${evidence.missing} s`,
    ]
      .filter(Boolean)
      .join(" and ");
    return {
      file: relative(root, pictureFile).replaceAll("\\", "/"),
      message: `${shown} joins ${holds}; ${advise(again, "updates them", remix)}`,
    };
  }
  const drawIt = evidence?.again ?? `bun run render ${where?.final ? "final" : "clip"}`;
  if (picture) {
    const rel = (p) => relative(root, p).replaceAll("\\", "/");
    const mix = `bun run mix ${rel(picture)}`;
    const storedPicture = mixedEvidence?.pictureInput;
    if (storedPicture) {
      if (!existsSync(picture)) {
        const draw = `bun run render ${where?.final ? "final" : "clip"}`;
        return {
          file: rel(picture),
          message: `${shown}'s input picture is missing: ${draw}, then ${mix}`,
        };
      }
      const current = renderIdentity(picture);
      if (current.size !== storedPicture.size || current.mtimeMs !== storedPicture.mtimeMs)
        return {
          file: rel(picture),
          message: `${shown} was mixed from a different version of ${rel(picture)}: ${mix}`,
        };
    }
    if (!storedPicture && pictureMade > made)
      return {
        file: rel(picture),
        message: `${shown} has an older picture than ${rel(picture)}: ${mix} puts the new picture with the sound`,
      };
    if (voiceMoved)
      return {
        file: sound,
        message: `${shown}: ${moved}; ${advise(drawIt, "draws them again", mix)}`,
      };
    if (newest)
      return {
        file: newest.rel,
        message: `${shown} has a picture older than ${newest.rel}: its frames may not show that change; ${advise(drawIt, "draws the picture again", mix)}`,
      };
    if (changedAsset)
      return {
        file: changedAsset,
        message: `${shown} used a different picture asset (${changedAsset}); ${advise(drawIt, "redraws the picture", mix)}`,
      };
    let audioChoicesVerified = false;
    if (mixedEvidence && Object.hasOwn(mixedEvidence, "audioChoices")) {
      const recorded = mixedEvidence.audioChoices;
      const current = choices ? { file: choices, ...renderIdentity(join(root, choices)) } : null;
      if (recorded?.file !== current?.file) {
        const changed = choices ?? recorded.file;
        return {
          file: changed,
          message: `${shown} used different audio choices (${changed}): ${mix}`,
        };
      }
      if (recorded?.picks && typeof recorded.picks === "object") {
        let semanticDiff = true;
        try {
          const picked = choices ? parseFileJson(readFileSync(join(root, choices), "utf8")) : {};
          semanticDiff = Object.entries(recorded.picks).some(
            ([id, set]) => (picked[id]?.set ?? null) !== set,
          );
        } catch {}
        if (semanticDiff) {
          return {
            file: choices ?? recorded.file,
            message: `${shown} used different audio choices (${choices ?? recorded.file}): ${mix}`,
          };
        }
        audioChoicesVerified = true;
      } else if (recorded?.size !== current?.size || recorded?.mtimeMs !== current?.mtimeMs) {
        const changed = choices ?? recorded.file;
        return {
          file: changed,
          message: `${shown} used different audio choices (${changed}): ${mix}`,
        };
      } else {
        audioChoicesVerified = true;
      }
    }
    const inputs = mixedEvidence?.audioInputs;
    for (const item of Array.isArray(inputs) ? inputs : []) {
      if (typeof item?.path !== "string") continue;
      const usedPath = resolve(root, item.path);
      let identity = null;
      try {
        identity = renderIdentity(usedPath);
      } catch {}
      if (
        item.missing
          ? identity !== null
          : identity?.mtimeMs !== item.mtimeMs || identity?.size !== item.size
      )
        return {
          file: rel(usedPath),
          message: `${shown} used a different audio input (${rel(usedPath)}): ${mix}`,
        };
    }
    const sources = Object.entries(mixedEvidence?.audioSources ?? {});
    if (resolveAudioSources && sources.length) {
      const now = currentAudioSources(
        root,
        sources.map(([name]) => name),
      );
      if (!now)
        return {
          file: sound,
          message: `could not verify audio source selection for ${shown}; bun run check, then ${mix}`,
        };
      for (const [name, oldPath] of sources) {
        if (now[name] !== oldPath) {
          const changed = now[name] ?? oldPath;
          return {
            file: changed,
            message: `${shown} used a different file for audio cue ${name} (${changed}): ${mix}`,
          };
        }
      }
    }
    const audioDoc = readAudioDocument(root, sound);
    const usesLegacyVoice = !(
      audioDoc &&
      (audioDoc.voice === false ||
        (typeof audioDoc.narration === "string" && audioDoc.narration.trim().length > 0))
    );
    let checkChoicesMtime = Boolean(choices && !audioChoicesVerified);
    if (checkChoicesMtime && audioDoc) {
      try {
        const picked = parseFileJson(readFileSync(join(root, choices), "utf8"));
        const audioKeys = audioChoiceKeysOf(audioDoc, config, mixedEvidence);
        if (audioKeys.size > 0 && picked && typeof picked === "object") {
          const hasAudioPick = Object.keys(picked).some((k) => audioKeys.has(k));
          if (!hasAudioPick) checkChoicesMtime = false;
        }
      } catch {}
    }
    const heard = [
      sound && join(root, sound),
      checkChoicesMtime && choices && join(root, choices),
      usesLegacyVoice && join(root, "assets/public/agent/full_voice.wav"),
    ].find((p) => p && existsSync(p) && statSync(p).mtimeMs > made);
    return heard
      ? { file: rel(heard), message: `${shown} has an older sound than ${rel(heard)}: ${mix}` }
      : null;
  }
  if (!newest && !voiceMoved && !changedAsset) return null;
  const again = where?.kind === "span"
    ? `bun run render ${where.final ? "final" : "clip"} --span ${where.span.join(",")} draws it again`
    : evidence?.again
      ? advise(evidence.again, "draws it again")
      : where?.final
        ? "bun run render final draws it again"
        : "bun run render clip draws it again (--chunks <n> for one 30 s chunk only)";
  if (!newest) {
    if (voiceMoved) return { file: sound, message: `${shown}: ${moved}; ${again}` };
    return {
      file: changedAsset,
      message: `${shown} used a different picture asset (${changedAsset}); ${again}`,
    };
  }
  return {
    file: newest.rel,
    message: `${shown} is older than ${newest.rel} (changed ${Math.max(1, Math.round((newest.m - made) / 60000))} min after it): its frames may not show that change; ${again}`,
  };
};

if (import.meta.main) {
  const { cliArgs } = await import("./cli.mjs");
  const args = cliArgs(
    `Check whether a video predates its film inputs; read-only.
  bun ../../packages/live-studio/src/stale.mjs [video] [--json]
Run inside a film, or set LIVE_PROJECT. Default: renders/draft_video.mp4.
Prints the changed input and rerender advice when stale; prints nothing otherwise.
--json prints the recognized render, its film offset, and any stale reason.`,
    ["--json"],
    1,
  );
  const video = args.find((a) => a !== "--json") ?? "renders/draft_video.mp4";
  const root = process.env.LIVE_PROJECT || process.cwd();
  const stale = staleVideo(root, video);
  if (args.includes("--json")) {
    const render = filmVideo(root, video);
    const mix = render?.mixed ? readRenderEvidence(resolve(root, video)) : null;
    console.log(
      JSON.stringify({
        render,
        stale,
        cuts: render ? drawnCuts(root, video, stale) : null,
        hasMixEvidence: Boolean(mix?.pictureInput && Array.isArray(mix.audioInputs)),
      }),
    );
  } else if (stale) console.log(stale.message);
}
