import { execFile, spawn } from "node:child_process";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  watch as fsWatch,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import {
  analyzeBeats,
  renderAudio,
  stopAudioProcesses,
} from "./audio-process.mjs";
import {
  compareVideosFingerprint,
  isCompareChunkInputPath,
  isSkippedRenderDir,
} from "./compare-videos.mjs";
import {
  AdjustmentTimeline,
  CamTimeline,
  checkFiles,
  Choices,
  DOC,
  Edit,
  keyFileSchema,
  LightsTimeline,
  MarkersTimeline,
  OpenFilmTimeline,
  problems,
  ShotsTimeline,
  SoundTimeline,
  StudioConfig,
  TextTimeline,
  TimingTimeline,
  Trials,
} from "./contract.ts";
import { parseFileJson } from "./file-json.ts";
import { filmVersionAsync } from "./film-version.mjs";
import { ratioOf } from "./frame.ts";
import { openFilmHistory } from "./history.mjs";
import { LINKAGE_KINDS } from "./linkage.mjs";
import { attachChildToKillOnExit, killProcessTree } from "./kill-process.mjs";
import { createNotes, watchNotesFile } from "./notes.mjs";
import { OPENFILM_FILE, openOpenFilm } from "./openfilm.mjs";
import { openSound } from "./sound.mjs";
import { openTimelineFile } from "./timeline_file.mjs";
import {
  clockForTimeline,
  layerDuration,
  setTiming,
  timing,
  timingClock,
} from "./timing-state.mjs";
import { voiceFileOf, writeVoiceMap } from "./voice-map.mjs";
import { openVoice } from "./voice.mjs";
import { warp } from "./warp.mjs";

export const STUDIO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = resolve(STUDIO, "../..");
// One copy of three: the film's and the studio's would each otherwise bring their own, and objects from one fail instanceof in the other
export const threeFromOf = (project) =>
  existsSync(join(project, "node_modules/three")) ? project : STUDIO;
export const voiceMapOf = (project) =>
  join(project, "renders/live/voice_map.json");
export const resolveFilmPython = (
  projectDir,
  {
    repoRoot = REPO_ROOT,
    env = process.env,
    platform = process.platform,
    exists = existsSync,
  } = {},
) => {
  const pyRel =
    platform === "win32"
      ? join("Scripts", "python.exe")
      : join("bin", "python");
  const envPython = env.PYTHON?.trim();
  if (envPython) {
    const isPath = envPython.includes("/") || envPython.includes("\\");
    if (!isPath || exists(envPython)) return envPython;
  }
  const projectVenv = join(projectDir, ".venv", pyRel);
  if (exists(projectVenv)) return projectVenv;
  const activeVenv = env.VIRTUAL_ENV?.trim();
  if (activeVenv) {
    const activePy = join(activeVenv, pyRel);
    if (exists(activePy)) return activePy;
  }
  const rootVenv = join(repoRoot, ".venv", pyRel);
  if (exists(rootVenv)) return rootVenv;
  return platform === "win32" ? "python" : "python3";
};

export const heardLength = (project, conf) => {
  const read = (rel) => {
    try {
      return rel && existsSync(join(project, rel))
        ? parseFileJson(readFileSync(join(project, rel), "utf8"))
        : null;
    } catch {
      return null;
    }
  };
  const edit = read("src/edit.json");
  if (typeof edit?.end !== "number") return null;
  const fromSource = (s) => warp(edit.voice?.warp ?? [], s, 0, 1);
  const shots = read(conf.shotsTimeline);
  setTiming(
    read(conf.timingTimeline) ?? {},
    fromSource(edit.end),
    Array.isArray(shots)
      ? shots
          .filter((s) => Number.isFinite(s?.t))
          .map((s) => ({
            t: fromSource(s.t),
            ...(s.cameraClock && { cameraClock: s.cameraClock }),
          }))
      : [],
  );
  return {
    film: timingClock.duration,
    layers: Math.max(timingClock.duration, layerDuration()),
  };
};

const unedited = (history) =>
  !history?.changes.length &&
  Object.values(history?.base ?? {}).every((edits) => !edits || edits.length === 0);

const onlyCutsTheTail = () =>
  !timing.main &&
  !timing.speeds?.length &&
  !timing.freezes?.length &&
  !timing.gaps?.length &&
  timing.cuts?.length === 1 &&
  timing.cuts[0].to >= timingClock.sourceDuration - 1e-3;

const floor6 = (x) => Math.floor(x * 1e6) / 1e6;

const holdAtEnd = (seconds, fps) => {
  if (timing.main) return "lengthen the main track (bun run film timing.inspect)";
  if (timingClock.segments.at(-1).blank)
    return "give the picture new seconds where it ends in black: it ends in a gap, so a held frame would not show (src/timeline/timing.json, bun run film timing.inspect)";
  const last = timingClock.segments.findLast((s) => s.kind === "play");
  const before = (step) => floor6(Math.max(last.sourceFrom, last.sourceTo - step));
  const where =
    last.sourceTo >= timingClock.sourceDuration - 1e-6
      ? `at=${floor6(timingClock.sourceDuration)} frame=${before(1 / fps)}`
      : `at=${before(0.001)}`;
  return `hold the picture's last frame ${seconds} s longer: bun run film timing.freeze.add ${where} duration=${seconds} linkLayers=false`;
};

export const tailWarning = (project, conf, fps) => {
  const ends = heardLength(project, conf);
  const slack = 2 / fps + 1e-6;
  if (!ends || ends.layers - ends.film <= slack) return null;
  const longer = LINKAGE_KINDS.filter(
    (kind) => clockForTimeline(kind).duration > ends.film + slack,
  );
  const [first, ...others] = longer.map((kind) => `kind=${kind}`);
  const follow = `bun run film timing.layer.set ${first}${others.length ? `, then the same with ${others.join(", ")}` : ""}`;
  const fix =
    onlyCutsTheTail() && longer.every((kind) => unedited(timing.layerKinds?.[kind] ?? timing.layers))
      ? `To end them together: ${follow} (each takes the picture's cut, so what it holds past ${ends.film.toFixed(2)} s is dropped)`
      : `Either make them follow the picture (their sound and text are then cut, sped up and held where the picture is, replacing any edits of their own): ${follow}. Or keep everything at its heard time and ${holdAtEnd(+(ends.layers - ends.film).toFixed(3), fps)}`;
  return `WARN the picture ends at ${ends.film.toFixed(2)} s but the film runs to ${ends.layers.toFixed(2)} s: ${(ends.layers - ends.film).toFixed(2)} s with no picture, because the ${longer.join(", ")} ${longer.length > 1 ? "layers run" : "layer runs"} longer. ${fix}`;
};

export const transitionCutSeconds = (project, conf = null) => {
  const read = (rel) => {
    try {
      return rel && existsSync(join(project, rel))
        ? parseFileJson(readFileSync(join(project, rel), "utf8"))
        : null;
    } catch {
      return null;
    }
  };
  const cfg = conf ?? read("package.json")?.["live-studio"] ?? {};
  const shots = read(cfg.shotsTimeline);
  if (!Array.isArray(shots)) return [];
  const edit = read("src/edit.json");
  const editWarp = edit?.voice?.warp ?? [];
  const hasClock = heardLength(project, cfg) !== null;
  return [
    ...new Set(
      shots
        .filter(
          (s) =>
            Number.isFinite(s?.t) &&
            typeof s?.transition?.fx === "string" &&
            s.transition.fx,
        )
        .flatMap((s) => {
          const sceneT = warp(editWarp, s.t, 0, 1);
          return hasClock
            ? [
                timingClock.outputAt(sceneT, "before"),
                timingClock.outputAt(sceneT, "after"),
              ]
            : [sceneT];
        }),
    ),
  ];
};

export const contractFiles = (project) => {
  const pkgFile = join(project, "package.json"),
    conf =
      (existsSync(pkgFile) ? parseFileJson(readFileSync(pkgFile, "utf8")) : {})[
        "live-studio"
      ] ?? {};
  const textOf = (rel) => {
    const f = join(project, rel);
    return statSync(f, { throwIfNoEntry: false })?.isFile()
      ? readFileSync(f, "utf8")
      : undefined;
  };
  const choiceFiles = ["choices.json", "sound_choices.json"].filter((f) =>
    existsSync(join(project, f)),
  );
  const own = (key, schema) =>
    typeof conf[key] === "string" && conf[key]
      ? [[conf[key], [schema, textOf(conf[key])]]]
      : [];
  const rowsOf = (edit) => {
    const rows = conf.requiredKeyRows?.[edit];
    return Array.isArray(rows) ? rows.filter((p) => Array.isArray(p)) : [];
  };
  const entries = [
    ['package.json "live-studio"', [StudioConfig, JSON.stringify(conf)]],
    ["src/edit.json", [Edit, textOf("src/edit.json")]],
    [
      "renders/live/trials.json (from sound.py)",
      [Trials, textOf("renders/live/trials.json")],
    ],
    ...(choiceFiles.length ? choiceFiles : ["choices.json"]).map((f) => [
      f,
      [Choices, textOf(f)],
    ]),
    ...own("soundTimeline", SoundTimeline),
    ...own("camTimeline", CamTimeline),
    ...own("lightsTimeline", LightsTimeline),
    ...own("shotsTimeline", ShotsTimeline),
    ...own("textTimeline", TextTimeline),
    ...own("adjustmentTimeline", AdjustmentTimeline),
    ...own("timingTimeline", TimingTimeline),
    ...(conf.openfilmTimeline
      ? own("openfilmTimeline", OpenFilmTimeline)
      : textOf(OPENFILM_FILE) !== undefined
        ? [[OPENFILM_FILE, [OpenFilmTimeline, textOf(OPENFILM_FILE)]]]
        : []),
    ...(conf.markersTimeline
      ? own("markersTimeline", MarkersTimeline)
      : textOf("src/timeline/markers.json") !== undefined
        ? [
            [
              "src/timeline/markers.json",
              [MarkersTimeline, textOf("src/timeline/markers.json")],
            ],
          ]
        : []),
    ...Object.entries(conf.keyFiles ?? {}).map(([rel, edit]) => {
      return [rel, [keyFileSchema(rowsOf(edit), edit), textOf(rel)]];
    }),
  ];
  const files = new Map();
  for (const [file, [schema, text]] of entries) {
    const previous = files.get(file);
    files.set(file, [previous ? previous[0].and(schema) : schema, text]);
  }
  return Object.fromEntries(files);
};

export const smallVideoFfmpegArgs = (source, output) => [
  "-y",
  "-v",
  "error",
  "-i",
  source,
  "-vf",
  "scale=w='if(gte(iw,ih),-2,trunc(min(540,iw)/2)*2)':h='if(gte(iw,ih),trunc(min(540,ih)/2)*2,-2)'",
  "-c:v",
  "libx264",
  "-preset",
  "veryfast",
  "-crf",
  "25",
  "-maxrate",
  "1000k",
  "-bufsize",
  "2000k",
  "-profile:v",
  "main",
  "-pix_fmt",
  "yuv420p",
  "-color_range",
  "tv",
  "-color_primaries",
  "bt709",
  "-color_trc",
  "bt709",
  "-colorspace",
  "bt709",
  "-x264-params",
  "colorprim=bt709:transfer=bt709:colormatrix=bt709:fullrange=off",
  "-c:a",
  "aac",
  "-aac_pns",
  "disable",
  "-b:a",
  "96k",
  "-ac",
  "2",
  "-movflags",
  "+faststart",
  output,
];

export const openFilm = (projectDir, { send, activity, watchFn = fsWatch }) => {
  const PROJECT = resolve(projectDir);
  const SRC = join(PROJECT, "src");
  if (!existsSync(join(SRC, "scene.ts")))
    throw new Error(
      `${PROJECT} has no src/scene.ts: run this inside a film, or try bun run demo`,
    );
  const PYTHON = resolveFilmPython(PROJECT);
  const PUBLIC = join(PROJECT, "assets/public");
  const WORK = join(PROJECT, "renders/live");
  const MIX = join(WORK, "mix_dry.wav");
  const MIX_SMALL = join(WORK, "mix_small.webm");
  const RENDERS = join(PROJECT, "renders");
  const VIDEO_SMALL = join(WORK, "video_small.mp4");
  const LITE = join(WORK, "lite");
  const TRIALS = join(WORK, "trials.json");
  const EDIT = join(SRC, "edit.json");
  const VOICE_MAP = voiceMapOf(PROJECT);
  const VOICE = voiceFileOf(PROJECT);
  const CHOICES =
    [join(PROJECT, "choices.json"), join(PROJECT, "sound_choices.json")].find(
      existsSync,
    ) ?? join(PROJECT, "choices.json");
  const HOSTS_FILE = join(PROJECT, ".live_hosts");
  const normHost = (name) =>
    String(name ?? "")
      .trim()
      .replace(/:\d+$/, "")
      .toLowerCase();
  let hostsStamp = "";
  let fileHosts = [];
  const runtimeHosts = new Set();
  const readFileHosts = () => {
    let st;
    try {
      st = statSync(HOSTS_FILE, { throwIfNoEntry: false });
    } catch {
      fileHosts = [];
      hostsStamp = "";
      return fileHosts;
    }
    const stamp = st?.isFile()
      ? `${st.mtimeMs}:${st.ctimeMs}:${st.size}`
      : "missing";
    if (stamp !== hostsStamp) {
      hostsStamp = stamp;
      if (stamp === "missing") {
        fileHosts = [];
      } else {
        try {
          fileHosts = readFileSync(HOSTS_FILE, "utf8")
            .split(/\s+/)
            .map(normHost)
            .filter(Boolean);
        } catch {
          fileHosts = [];
          hostsStamp = "";
        }
      }
    }
    return fileHosts;
  };
  const allowHost = (name) => {
    const clean = normHost(name);
    if (clean) runtimeHosts.add(clean);
    return clean;
  };
  const threeFrom = threeFromOf(PROJECT);
  const PKG = join(PROJECT, "package.json");
  const readPkg = () =>
    existsSync(PKG) ? parseFileJson(readFileSync(PKG, "utf8")) : {};
  const pkg = readPkg();
  const NAME = pkg.name ?? basename(PROJECT);
  const SOUND_INPUTS = [
    ...new Set([
      ...(pkg["live-studio"]?.sound ?? [
        "sound.py",
        "src/timing.ts",
        "assets/public/agent/sfx2",
        "assets/public/agent/sfx_try",
      ]),
      ...Object.values(pkg["live-studio"]?.soundSources ?? {}),
    ]),
  ].map((f) => join(PROJECT, f));
  const has = (script) => existsSync(join(PROJECT, script));
  const sound = openSound(PROJECT, pkg["live-studio"]);
  const readers = new Set();
  let syncVoiceAssemble = () => {};
  let syncNotes = () => {};
  const voice = openVoice(PROJECT, pkg["live-studio"], {
    releaseFile: (target) => {
      for (const r of readers) if (r.file === target) r.stop();
    },
    onAssemble: () => syncVoiceAssemble(),
  });
  const camRel = pkg["live-studio"]?.camTimeline,
    cam = camRel ? openTimelineFile(PROJECT, camRel, CamTimeline) : null;
  const lightsRel = pkg["live-studio"]?.lightsTimeline,
    lights = lightsRel
      ? openTimelineFile(PROJECT, lightsRel, LightsTimeline)
      : null;
  const keyFiles = Object.entries(pkg["live-studio"]?.keyFiles ?? {}).map(
    ([rel, edit]) => {
      const requiredRows = pkg["live-studio"]?.requiredKeyRows?.[edit] ?? [],
        schema = keyFileSchema(requiredRows, edit);
      return {
        rel,
        edit,
        requiredRows,
        schema,
        ...openTimelineFile(PROJECT, rel, schema),
      };
    },
  );
  const shotsRel = pkg["live-studio"]?.shotsTimeline,
    shots = shotsRel
      ? openTimelineFile(PROJECT, shotsRel, ShotsTimeline)
      : null;
  const textRel = pkg["live-studio"]?.textTimeline,
    text = textRel ? openTimelineFile(PROJECT, textRel, TextTimeline) : null;
  const adjustmentRel = pkg["live-studio"]?.adjustmentTimeline,
    adjustment = adjustmentRel
      ? openTimelineFile(PROJECT, adjustmentRel, AdjustmentTimeline)
      : null;
  const timingRel = pkg["live-studio"]?.timingTimeline,
    timing = timingRel
      ? openTimelineFile(PROJECT, timingRel, TimingTimeline)
      : null;
  const markersRel =
      pkg["live-studio"]?.markersTimeline ?? "src/timeline/markers.json",
    markers = openTimelineFile(PROJECT, markersRel, MarkersTimeline);
  const openfilm = openOpenFilm(PROJECT, pkg["live-studio"]);
  const editable = [
    sound,
    cam,
    lights,
    shots,
    text,
    adjustment,
    timing,
    markers,
    openfilm,
    ...keyFiles,
  ].filter(Boolean);
  const ownWrites = () => [
    ...editable.filter((f) => f.ownWrite()).map((f) => f.FILE),
    ...(voice.ownEditWrite() ? [EDIT] : []),
  ];
  const handEdited = editable.map((f) => f.FILE);
  const history = openFilmHistory(PROJECT, {
    beforeCapture: () => {
      return editable.flatMap((file) => {
        try {
          file.read();
          return [];
        } catch (error) {
          return [`${relative(PROJECT, file.FILE)}: ${error.message}`];
        }
      });
    },
    afterRestore: () => {
      for (const file of editable) file.reloadProtection();
    },
    changed: () => send("history"),
  });
  const LIVE = !!(sound && pkg["live-studio"]?.liveLanes);
  const LIVE_MARK = join(WORK, "mix_dry.live");
  const mixIsLive = () =>
    existsSync(LIVE_MARK) &&
    existsSync(MIX) &&
    statSync(LIVE_MARK).mtimeMs >= statSync(MIX).mtimeMs;
  const offLanes = (file) => {
    try {
      const {
        beds: _beds,
        sfx: _sfx,
        tracks: _tracks,
        ...rest
      } = parseFileJson(readFileSync(file, "utf8"));
      return JSON.stringify(rest);
    } catch {
      return ":unreadable";
    }
  };
  const lanesOf = (file) => {
    try {
      const { beds, sfx, tracks } = parseFileJson(readFileSync(file, "utf8"));
      return JSON.stringify([beds, sfx, tracks]);
    } catch {
      return null;
    }
  };
  mkdirSync(WORK, { recursive: true });

  const notes = createNotes(PROJECT);
  const textOf = (f) => (existsSync(f) ? readFileSync(f, "utf8") : undefined);
  const readChoices = () =>
    existsSync(CHOICES) ? parseFileJson(readFileSync(CHOICES, "utf8")) : {};

  let fileProblems = null,
    pageProblems = null;
  const sayContract = (what, list) =>
    console.log(
      list.length
        ? `\nfilm contract, ${what} (see ${DOC}):\n${list.join("\n\n")}\n`
        : `film contract, ${what}: ok`,
    );
  const checkContract = () => {
    const now = checkFiles(contractFiles(PROJECT));
    if (JSON.stringify(now) === JSON.stringify(fileProblems)) return;
    fileProblems = now;
    sayContract("files", now);
    send("contract");
  };
  const pageSays = (list) => {
    const now = list.map((x) => x.slice(0, 4000)).slice(0, 50);
    if (JSON.stringify(now) !== JSON.stringify(pageProblems)) {
      pageProblems = now;
      sayContract("code, found by the page", now);
    }
  };

  const choose = ({ group, set, gain }) => {
    const next = { ...readChoices(), [group]: { set, gain } };
    if (problems(Choices, next, "choice").length) return false;
    writeFileSync(CHOICES, JSON.stringify(next, null, 1) + "\n");
    checkContract();
    return true;
  };
  const trials = () => {
    if (!existsSync(TRIALS)) return null;
    const all = parseFileJson(readFileSync(TRIALS, "utf8")),
      chosen = readChoices();
    for (const g in all) all[g].chosen = chosen[g] ?? null;
    return all;
  };
  const shotComments = () => {
    if (shots) {
      try {
        return (shots.read()?.data ?? []).map((s) => s.name ?? "");
      } catch {
        return [];
      }
    }
    const s = readFileSync(join(SRC, "scene.ts"), "utf8").replace(/\r/g, "");
    return s
      .slice(
        s.indexOf("export const SHOTS = ["),
        s.indexOf("];\nexport let DURATION"),
      )
      .split("\n")
      .slice(1)
      .filter((l) => l.trim())
      .map((l) => l.match(/\/\/ (.*)$/)?.[1] ?? "");
  };
  const stamp = async () => ({ version: await filmVersionAsync(PROJECT) });

  // Windows won't replace a file someone is still reading. A mix swaps in by cutting its readers off: the page fetches the new one right after
  const openRead = (file, range) => {
    const s = createReadStream(file, range),
      me = { file, stop: () => s.destroy() };
    readers.add(me);
    s.on("close", () => readers.delete(me));
    return s;
  };
  const swapIn = async (fresh, target) => {
    for (let i = 0; i < 50; i++) {
      for (const r of readers) if (r.file === target) r.stop();
      try {
        renameSync(fresh, target);
        return true;
      } catch {
        await new Promise((done) => setTimeout(done, 100));
      }
    }
    console.log("could not replace", target);
    return false;
  };
  const newestOf = (names) => {
    let best = null,
      bestMtime = -1;
    for (const name of names) {
      const file = join(RENDERS, name);
      if (!existsSync(file)) continue;
      const mtime = statSync(file).mtimeMs;
      if (mtime > bestMtime) {
        best = file;
        bestMtime = mtime;
      }
    }
    return best;
  };
  const videoSource = () =>
    newestOf(["final.mp4", "draft.mp4"]) ??
    newestOf(["final_video.mp4", "draft_video.mp4"]);
  const activeChildren = new Set();
  const trackChild = (child) => {
    if (!child) return child;
    if (child.pid) attachChildToKillOnExit(child.pid);
    activeChildren.add(child);
    const untrack = () => activeChildren.delete(child);
    child.once("exit", untrack);
    child.once("close", untrack);
    child.once("error", untrack);
    return child;
  };
  let smallVideoing = null;
  const smallVideo = () => {
    const source = videoSource();
    if (!source) return Promise.resolve(null);
    if (
      existsSync(VIDEO_SMALL) &&
      statSync(VIDEO_SMALL).mtimeMs >= statSync(source).mtimeMs
    )
      return Promise.resolve(VIDEO_SMALL);
    const fresh = VIDEO_SMALL + ".new.mp4";
    return (smallVideoing ??= new Promise((done) => {
      mkdirSync(WORK, { recursive: true });
      const proc = trackChild(
        spawn("ffmpeg", smallVideoFfmpegArgs(source, fresh), {
          stdio: "inherit",
          windowsHide: true,
        }),
      );
      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        if (!ok) rmSync(fresh, { force: true });
        smallVideoing = null;
        done(ok ? VIDEO_SMALL : source);
      };
      proc.on("error", () => finish(false));
      proc.on("close", async (code) =>
        finish(
          !code && existsSync(fresh) && (await swapIn(fresh, VIDEO_SMALL)),
        ),
      );
    }));
  };
  let smallMixState = { status: "idle", source: null, buildSeq: 0 },
    mixSeq = 0;
  const smallMix = () => {
    if (!existsSync(MIX)) return Promise.resolve();
    if (smallMixState.status === "building") return smallMixState.promise;
    const mixSt = statSync(MIX);
    const sameSource = smallMixState.source
      ? smallMixState.buildSeq === mixSeq &&
        smallMixState.source.size === mixSt.size &&
        smallMixState.source.mtimeMs === mixSt.mtimeMs
      : statSync(MIX_SMALL, { throwIfNoEntry: false })?.mtimeMs >=
        mixSt.mtimeMs;
    if (existsSync(MIX_SMALL) && sameSource) {
      smallMixState = {
        status: "idle",
        source: smallMixState.source ?? {
          size: mixSt.size,
          mtimeMs: mixSt.mtimeMs,
        },
        buildSeq: mixSeq,
      };
      return Promise.resolve();
    }
    const fresh = MIX_SMALL + ".new.webm";
    const builtForSeq = mixSeq;
    const prevSource = smallMixState.source;
    const prevBuildSeq = smallMixState.buildSeq;
    let settled = false;
    const promise = new Promise((done) =>
      trackChild(
        spawn(
          "ffmpeg",
          [
            "-v",
            "error",
            "-y",
            "-i",
            MIX,
            "-ac",
            "1",
            "-c:a",
            "libopus",
            "-b:a",
            "48k",
            fresh,
          ],
          { stdio: "inherit", windowsHide: true },
        ),
      )
        .on("error", (e) => {
          if (settled) return;
          settled = true;
          rmSync(fresh, { force: true });
          console.log("ffmpeg is needed for the small mix:", e.message);
          smallMixState = {
            status: "idle",
            source: prevSource,
            buildSeq: prevBuildSeq,
          };
          done();
        })
        .on("close", async (code) => {
          if (settled) return;
          settled = true;
          if (!code && builtForSeq === mixSeq) {
            await swapIn(fresh, MIX_SMALL);
            smallMixState = {
              status: "idle",
              source: { size: mixSt.size, mtimeMs: mixSt.mtimeMs },
              buildSeq: builtForSeq,
            };
          } else {
            rmSync(fresh, { force: true });
            smallMixState = {
              status: "idle",
              source: builtForSeq === mixSeq ? prevSource : null,
              buildSeq: builtForSeq === mixSeq ? prevBuildSeq : 0,
            };
          }
          done();
        }),
    );
    smallMixState = {
      status: "building",
      promise,
      source: prevSource,
      buildSeq: prevBuildSeq,
    };
    return promise;
  };

  let lifecycle = { status: "idle" };
  const debounce = (f, ms) => {
    let handle = null;
    return (...a) => {
      if (lifecycle.status !== "running") return;
      const run = lifecycle;
      if (handle !== null) {
        clearTimeout(handle);
        run.timers.delete(handle);
      }
      const next = setTimeout(() => {
        run.timers.delete(next);
        if (handle === next) handle = null;
        if (lifecycle !== run) return;
        f(...a);
      }, ms);
      handle = next;
      run.timers.add(next);
    };
  };

  let remixState = "idle";
  const remix = () => {
    if (lifecycle.status === "stopped") return;
    if (remixState !== "idle") {
      remixState = "rerun_queued";
      return;
    }
    remixState = "running";
    send("sound-start");
    const t0 = Date.now(),
      fresh = MIX + ".new.wav";
    let settled = false;
    const finish = async (code, err) => {
      if (settled) return;
      settled = true;
      let ok = false;
      if (!err && !code && existsSync(fresh) && (await swapIn(fresh, MIX))) {
        ok = true;
        mixSeq++;
        if (smallMixState.status === "idle") {
          smallMixState = { status: "idle", source: null, buildSeq: 0 };
        }
        if (LIVE) writeFileSync(LIVE_MARK, "");
        else rmSync(LIVE_MARK, { force: true });
      } else {
        rmSync(fresh, { force: true });
      }
      const rerun =
        remixState === "rerun_queued" && lifecycle.status !== "stopped";
      remixState = "idle";
      console.log(
        err
          ? `sound mix failed: ${err.message}`
          : code
            ? "sound mix failed"
            : `sound mixed in ${((Date.now() - t0) / 1000).toFixed(1)}s`,
      );
      if (ok && lifecycle.status !== "stopped") {
        send("sound");
        checkContract();
      }
      if (rerun) remix();
    };
    const proc = trackChild(
      spawn(
        PYTHON,
        ["sound.py", fresh, "--dry", ...(LIVE ? ["--live-lanes"] : [])],
        {
          cwd: PROJECT,
          stdio: "inherit",
          windowsHide: true,
        },
      ),
    );
    proc.on("error", (err) => {
      void finish(1, err);
    });
    proc.on("close", (code) => {
      void finish(code, null);
    });
  };
  const mapVoice = () => {
    try {
      const { words } = writeVoiceMap(PROJECT, VOICE_MAP);
      console.log(`words ${words}`);
      send("voice");
    } catch (e) {
      console.log("voice map failed:", e.message);
    }
  };

  const watch = (...a) => {
    if (lifecycle.status !== "running") return null;
    const run = lifecycle;
    let w;
    try {
      w = watchFn(...a);
    } catch {
      return null;
    }
    w.on?.("error", () => {
      try {
        w.close();
      } catch {}
      run.watchers.delete(w);
      if (run.voiceDir.status === "waiting" && run.voiceDir.watcher === w) {
        run.voiceDir = { status: "unwatched" };
      }
      if (run.refsDir.status === "waiting" && run.refsDir.watcher === w) {
        run.refsDir = { status: "unwatched" };
      }
    });
    run.watchers.add(w);
    return w;
  };
  const timelineContent = (file) => {
    const text = textOf(file);
    if (text === undefined) return undefined;
    try {
      return JSON.stringify(parseFileJson(text));
    } catch {
      return null;
    }
  };
  const watchDocument = (
    file,
    change,
    { snapshot = timelineContent, acceptMissing = false } = {},
  ) => {
    if (!file) return;
    const target = file.FILE;
    let folder = dirname(target);
    while (!existsSync(folder) && folder !== PROJECT) folder = dirname(folder);
    let seen = snapshot(target),
      accepted = seen;
    const refresh = debounce(() => {
      let now;
      try {
        now = snapshot(target);
      } catch {
        return;
      }
      if (now === seen) return;
      seen = now;
      checkContract();
      if (
        now === accepted ||
        now === null ||
        (!acceptMissing && now === undefined)
      )
        return;
      accepted = now;
      change();
    }, 150);
    watch(folder, { recursive: folder !== dirname(target) }, (_, name) => {
      if (!name || resolve(folder, String(name)) === target) refresh();
    });
  };
  const announce = (file, surface, say) => {
    if (!file.personWrite()) activity?.add({ surface, say });
  };
  const start = () => {
    if (lifecycle.status !== "idle") return;
    const run = {
      status: "running",
      watchers: new Set(),
      timers: new Set(),
      voiceFile: { status: "unwatched" },
      voiceDir: { status: "unwatched" },
      refsDir: { status: "unwatched" },
    };
    lifecycle = run;
    history.start();
    for (const file of editable) {
      if (!existsSync(dirname(file.FILE))) continue;
      watch(
        dirname(file.FILE),
        debounce(() => {
          try {
            file.read();
          } catch (error) {
            console.error(`Edit protection: ${error.message}`);
          }
        }, 50),
      );
    }
    // Windows can report a file as changed just because something read it, and every remix restarts the sound on every open page:
    // what counts is whether anything's size or time really moved. A file deleted is a change too, never a crash
    const importParents = new Set(
      LIVE ? ["voice", "sfx", "bgm"].map((kind) => join(sound.DIR, kind)) : [],
    );
    const importDirs = [...importParents].map((path) => join(path, "imported"));
    const stampOf = (p, omitted = []) => {
      try {
        if (LIVE && p === sound.FILE) return offLanes(p);
        const s = statSync(p);
        return s.isDirectory()
          ? readdirSync(p)
              .map((name) => {
                const child = join(p, name);
                if (omitted.includes(child)) return "";
                const stamp = stampOf(child, omitted);
                return omitted.length && !stamp && importParents.has(child)
                  ? ""
                  : name + stamp;
              })
              .filter(Boolean)
              .join()
          : `:${s.size}:${s.mtimeMs}`;
      } catch {
        return ":gone";
      }
    };
    const soundFiles = [
      ...new Set([join(PROJECT, "sound.py"), ...SOUND_INPUTS]),
    ].filter((f) => existsSync(f));
    const watched = soundFiles.map((p) => ({
      path: p,
      omitted: importDirs.filter((importDir) => importDir.startsWith(p + sep)),
    }));
    const stamps = () =>
      watched.map(({ path, omitted }) => stampOf(path, omitted)).join();
    let soundsSeen = stamps();
    const soundsChanged = debounce(() => {
      const now = stamps();
      if (now !== soundsSeen) {
        soundsSeen = now;
        checkContract();
        remix();
      }
    }, 300);
    for (const { path, omitted } of watched) {
      watch(path, { recursive: statSync(path).isDirectory() }, (_, name) => {
        if (name && omitted.length) {
          const changed = resolve(path, String(name));
          if (
            omitted.some(
              (dir) => changed === dir || changed.startsWith(dir + sep),
            )
          )
            return;
        }
        soundsChanged();
      });
    }
    if (!existsSync(MIX) || !existsSync(TRIALS) || LIVE !== mixIsLive())
      remix();
    // The server also saves timelines by atomic rename. Watch the parent so the next edit still arrives.
    if (LIVE) {
      watchDocument(
        sound,
        () => {
          if (sound.personWrite()) return;
          send("lanes");
          activity?.add({ surface: "sound", say: "Edited the sound lanes" });
        },
        { snapshot: lanesOf },
      );
    } else {
      watchDocument(sound, () => {
        if (soundFiles.includes(sound.FILE)) soundsChanged();
        announce(sound, "sound", "Edited the sound lanes");
      });
    }

    const timeline = (file, event, surface, message, data, after) =>
      watchDocument(
        file,
        () => {
          send(event, data);
          announce(file, surface, message);
          after?.();
        },
        { acceptMissing: event === "openfilm" || event === "markers" },
      );
    timeline(cam, "cam", "cam", "Edited the camera keys");
    timeline(lights, "lights", "light", "Edited the lighting keys");
    timeline(shots, "shots", "cam", "Edited the shots");
    timeline(text, "text", "text", "Edited the titles and text");
    timeline(
      adjustment,
      "adjustment",
      "adjust",
      "Edited the adjustment layers",
    );
    timeline(
      timing,
      "timing",
      "speed",
      "Edited the timing (speed, freezes, gaps)",
      undefined,
      remix,
    );
    timeline(markers, "markers", "markers", "Edited the markers");
    timeline(openfilm, "openfilm", "openfilm", "Edited the overlay layers");
    keyFiles.forEach((file, i) =>
      timeline(
        file,
        "keys",
        "keys",
        `Edited the keys in ${basename(file.FILE)}`,
        i,
      ),
    );
    const ensureVoiceFileWatch = (initial = false) => {
      if (
        lifecycle !== run ||
        run.voiceFile.status === "watching" ||
        !existsSync(VOICE)
      )
        return;
      run.voiceFile = { status: "watching", mtimeMs: statSync(VOICE).mtimeMs };
      watch(
        VOICE,
        debounce(() => {
          if (
            lifecycle !== run ||
            run.voiceFile.status !== "watching" ||
            !existsSync(VOICE)
          )
            return;
          const now = statSync(VOICE).mtimeMs;
          if (now !== run.voiceFile.mtimeMs) {
            run.voiceFile.mtimeMs = now;
            remix();
            mapVoice();
          }
        }, 500),
      );
      if (
        !existsSync(VOICE_MAP) ||
        statSync(VOICE_MAP).mtimeMs < run.voiceFile.mtimeMs
      )
        mapVoice();
      if (!initial) remix();
    };
    ensureVoiceFileWatch(true);
    const closeVoiceBootWatcher = () => {
      if (run.voiceDir.status !== "waiting") return;
      run.watchers.delete(run.voiceDir.watcher);
      try {
        run.voiceDir.watcher.close();
      } catch {}
      run.voiceDir = { status: "unwatched" };
    };
    const ensureVoiceWatch = (notify = false) => {
      if (
        lifecycle !== run ||
        run.voiceDir.status === "watching" ||
        !existsSync(voice.VOICE_DIR)
      )
        return;
      closeVoiceBootWatcher();
      run.voiceDir = { status: "watching" };
      let voiceDirSeen = stampOf(voice.VOICE_DIR);
      watch(
        voice.VOICE_DIR,
        { recursive: true },
        debounce(() => {
          if (lifecycle !== run) return;
          const now = stampOf(voice.VOICE_DIR);
          if (now !== voiceDirSeen) {
            voiceDirSeen = now;
            ensureVoiceFileWatch(false);
            send("voice");
          }
        }, 200),
      );
      if (notify) {
        ensureVoiceFileWatch(false);
        send("voice");
      }
    };
    ensureVoiceWatch(false);
    if (run.voiceDir.status === "unwatched") {
      const watcher = watch(
        PROJECT,
        debounce(() => {
          if (lifecycle === run && existsSync(voice.VOICE_DIR))
            ensureVoiceWatch(true);
        }, 150),
      );
      if (watcher) run.voiceDir = { status: "waiting", watcher };
    }
    if (!existsSync(LITE) && has("make_lite.py")) {
      const lite = trackChild(
        spawn(PYTHON, ["make_lite.py"], {
          cwd: PROJECT,
          stdio: "inherit",
          windowsHide: true,
        }),
      );
      lite.on("error", (err) => {
        console.log("make_lite.py failed:", err.message);
      });
    }
    const notesWatcher = watchNotesFile(
      notes.file,
      () => {
        if (lifecycle === run) send("notes");
      },
      { debounceMs: 80 },
    );
    run.watchers.add(notesWatcher);
    syncNotes = () => {
      if (lifecycle === run) notesWatcher.sync();
    };
    const REFERENCES = join(PROJECT, "references");
    let compareSeen = compareVideosFingerprint(PROJECT);
    const checkCompareVideos = debounce(() => {
      if (lifecycle !== run) return;
      const now = compareVideosFingerprint(PROJECT);
      if (now !== compareSeen) {
        compareSeen = now;
        send("compare-videos");
      }
    }, 300);
    if (existsSync(RENDERS)) {
      try {
        watch(RENDERS, { recursive: true }, (_ev, filename) => {
          if (lifecycle !== run) return;
          if (typeof filename === "string" && filename) {
            const rel = filename.replaceAll("\\", "/");
            const first = rel.split("/")[0];
            if (
              isSkippedRenderDir(first) &&
              !isCompareChunkInputPath(
                `renders/${rel.replace(/\.review\.json$/, "")}`,
              )
            )
              return;
          }
          checkCompareVideos();
        });
      } catch {}
    }
    const ensureRefsWatch = () => {
      if (
        lifecycle !== run ||
        run.refsDir.status === "watching" ||
        !existsSync(REFERENCES)
      )
        return;
      try {
        watch(REFERENCES, checkCompareVideos);
        const prev = run.refsDir;
        run.refsDir = { status: "watching" };
        if (prev.status === "waiting") {
          try {
            prev.watcher.close();
          } catch {}
          run.watchers.delete(prev.watcher);
        }
      } catch {}
    };
    ensureRefsWatch();
    if (run.refsDir.status === "unwatched") {
      try {
        const watcher = watch(
          PROJECT,
          debounce(() => {
            if (lifecycle !== run) return;
            if (existsSync(REFERENCES)) {
              ensureRefsWatch();
              checkCompareVideos();
            }
          }, 300),
        );
        if (watcher) run.refsDir = { status: "waiting", watcher };
      } catch {}
    }
    const voiceEdits = () => {
      try {
        return JSON.stringify(
          parseFileJson(readFileSync(EDIT, "utf8")).voice.edits,
        );
      } catch {
        return null;
      }
    };
    const voiceTakes = () => {
      try {
        return JSON.stringify(
          parseFileJson(readFileSync(EDIT, "utf8")).takes ?? [],
        );
      } catch {
        return null;
      }
    };
    let editsSeen = voiceEdits(),
      takesSeen = voiceTakes();
    syncVoiceAssemble = () => {
      if (lifecycle !== run) return;
      soundsSeen = stamps();
      if (existsSync(VOICE) && run.voiceFile.status === "watching") {
        run.voiceFile.mtimeMs = statSync(VOICE).mtimeMs;
      }
      ensureVoiceFileWatch(true);
      editsSeen = voiceEdits();
      takesSeen = voiceTakes();
      checkContract();
      if (sound) send("lanes");
      remix();
    };
    watch(
      EDIT,
      debounce(() => {
        checkContract();
        ensureVoiceWatch();
        ensureVoiceFileWatch(false);
        const nowTakes = voiceTakes();
        if (nowTakes !== null && nowTakes !== takesSeen) {
          takesSeen = nowTakes;
          if (existsSync(VOICE)) mapVoice();
          else send("voice");
        }
        const now = voiceEdits();
        if (now !== null && now !== editsSeen) {
          editsSeen = now;
          remix();
        }
      }, 100),
    );
    checkContract();
  };

  const SFX_SMALL = join(WORK, "sfx_small"),
    makingSmall = new Map();
  const ratio = () => ratioOf(readPkg());
  const preloads = () => {
    const parsed = StudioConfig.shape.preload.safeParse(
      readPkg()["live-studio"]?.preload,
    );
    return parsed.success ? (parsed.data ?? []) : [];
  };
  const setRatio = (r) => {
    const now = readPkg();
    if (ratioOf(now) === r) return;
    now["live-studio"] = { ...now["live-studio"], ratio: r };
    if (r === "16:9") delete now["live-studio"].ratio;
    writeFileSync(PKG, JSON.stringify(now, null, 2) + "\n");
    checkContract();
    send("film");
  };
  const smallSfx = (name) => {
    const src = sound?.fileOf(name);
    if (!src) return Promise.resolve(null);
    const out = join(SFX_SMALL, `${name}.webm`);
    if (existsSync(out) && statSync(out).mtimeMs >= statSync(src).mtimeMs)
      return Promise.resolve(out);
    if (!makingSmall.has(name)) {
      mkdirSync(SFX_SMALL, { recursive: true });
      const fresh = `${out}.new.webm`;
      let settled = false;
      const job = new Promise((done) => {
        const finish = (result) => {
          if (settled) return;
          settled = true;
          if (!result) rmSync(fresh, { force: true });
          makingSmall.delete(name);
          done(result);
        };
        const proc = trackChild(
          spawn(
            "ffmpeg",
            [
              "-v",
              "error",
              "-y",
              "-i",
              src,
              "-c:a",
              "libopus",
              "-b:a",
              "96k",
              fresh,
            ],
            { stdio: "inherit", windowsHide: true },
          ),
        );
        proc.on("error", () => finish(null));
        proc.on("close", async (code) => {
          if (settled) return;
          const ok = !code && existsSync(fresh) && (await swapIn(fresh, out));
          finish(ok ? out : null);
        });
      });
      if (!settled) makingSmall.set(name, job);
      return job;
    }
    return makingSmall.get(name);
  };

  const measureSound = (list, i, data) =>
    new Promise((done, fail) => {
      const script = resolve(STUDIO, "../../scripts/sound/mix.py");
      const child = trackChild(
        execFile(
          PYTHON,
          [script, "--measure", list, String(i)],
          {
            cwd: PROJECT,
            windowsHide: true,
            timeout: 250000,
            maxBuffer: 1024 * 1024,
          },
          (error, stdout, stderr) => {
            if (error) {
              fail(
                new Error(stderr.trim().split("\n").at(-1) || error.message),
              );
              return;
            }
            try {
              done(JSON.parse(stdout));
            } catch (e) {
              fail(e);
            }
          },
        ),
      );
      child.stdin.on("error", () => {});
      child.stdin.end(JSON.stringify(data));
    });

  return {
    PROJECT,
    NAME,
    SRC,
    PUBLIC,
    WORK,
    MIX,
    MIX_SMALL,
    VIDEO_SMALL,
    LITE,
    EDIT,
    VOICE_MAP,
    get hosts() {
      return [...new Set([...readFileHosts(), ...runtimeHosts])];
    },
    allowHost,
    threeFrom,
    smallSfx,
    measureSound,
    processSound: (name, settings, small, bits) =>
      renderAudio(sound.fileOf(name), settings, PYTHON, {
        small,
        bits,
        kept: join(WORK, "processed"),
      }),
    analyzeBeats: (name, settings) =>
      analyzeBeats(sound.fileOf(name), settings, PYTHON),
    liveLanes: () => LIVE && mixIsLive(),
    notes,
    syncNotes: () => syncNotes(),
    readChoices,
    choose,
    ratio,
    preloads,
    setRatio,
    features: () => ({
      cam: !!cam,
      lights: !!lights,
      shots: !!shots,
      text: !!text,
      adjustment: !!adjustment,
      timing: !!timing,
      keys: keyFiles.length > 0,
      sound: !!sound,
      voice: !!voice,
      voiceMap: existsSync(VOICE_MAP),
      trials: existsSync(TRIALS),
      choices: existsSync(CHOICES),
      mix: existsSync(MIX),
    }),
    trials,
    shotComments,
    stamp,
    sound,
    voice,
    cam,
    lights,
    shots,
    text,
    adjustment,
    openfilm,
    timing,
    markers,
    keyFiles,
    ownWrites,
    handEdited,
    history,
    contract: () => ({ files: fileProblems ?? [] }),
    hasPageProblems: () => pageProblems === null || pageProblems.length > 0,
    pageSays,
    openRead,
    smallMix,
    videoSource,
    smallVideo,
    start,
    stop: () => {
      if (lifecycle.status === "stopped") return;
      const prev = lifecycle;
      lifecycle = { status: "stopped" };
      syncVoiceAssemble = () => {};
      syncNotes = () => {};
      if (prev.status === "running") {
        for (const timer of prev.timers) clearTimeout(timer);
        prev.timers.clear();
        for (const w of prev.watchers) {
          try {
            w.close();
          } catch {}
        }
        prev.watchers.clear();
      }
      for (const child of activeChildren) {
        activeChildren.delete(child);
        if (child.exitCode !== null || child.signalCode !== null) continue;
        if (child.pid) killProcessTree(child.pid, () => child.kill());
        else {
          try {
            child.kill();
          } catch {}
        }
      }
      stopAudioProcesses();
      history.close();
      sound?.stop?.();
    },
  };
};
