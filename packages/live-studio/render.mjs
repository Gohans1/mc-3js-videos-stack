import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { SourceMap } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { resolveTextItem } from "film-stage/titles-catalog";

import { cues, srt } from "./src/captions.mjs";
import { acquireChromeProfile } from "./src/chrome-profile.mjs";
import { cliArgs, envTypos, jsonFile, needFilm, numberArg, secondArg } from "./src/cli.mjs";
import { computeCropView, parseCropRect } from "./src/crop.mjs";
import { heardLength, STUDIO, threeFromOf, voiceMapOf } from "./src/film.mjs";
import { chunksOf, ratioOf, sizeOf, spanOf, stillFrameOf } from "./src/frame.ts";
import { killProcessTree } from "./src/kill-process.mjs";
import { compileLayerTiming } from "./src/layer-timing.mjs";
import { narrationLines, seenSound } from "./src/narration.ts";
import { openFilmResource } from "./src/openfilm.mjs";
import {
  fallbackTimingDuration,
  heardInOut,
  isRead,
  pxOf,
  textCheckSample,
} from "./src/readable.mjs";
import {
  changedRenderAsset,
  publicRenderAsset,
  renderAssetIdentity,
} from "./src/render-assets.mjs";
import { audioInfo } from "./src/sound.mjs";
import { startJob } from "./src/tell.mjs";
import { mapTimeline, mapVoice } from "./src/timing-data.mjs";
import { clockForTimeline, setTiming } from "./src/timing-state.mjs";
import { joinedCuts, readRenderEvidence, writeRenderEvidence } from "./src/video.mjs";
import { parseViews } from "./src/views.mjs";
import { writeAtomicSync, writeVoiceMap } from "./src/voice-map.mjs";
import { warp } from "./src/warp.mjs";
import { workspacePackageSources } from "./src/workspace.mjs";

const HELP = `Renders of the film, run inside it: draft stills, the film as video, its captions, the final for upload.
  bun run render all          stills and clip
  bun run render stills       stills only, to renders/still_<s>s.jpg (the last run's stills are cleared first)
  bun run render clip         the film as 30 s H.264 chunks in renders/chunks/, joined into renders/draft_video.mp4
  bun run render captions     renders/draft_video.srt alone, in a second
  bun run render poster --at 12
                              renders/poster_12s.png: one frame as the upload draws it (its size, no strip, 8 sub-frames),
                              lossless; a thumbnail, or a close look at a detail the 1280 draft blurs
  bun run render final        the film for upload, only when the creator asks for it (a 30 s chunk at 16 sub-frames took
                              4.5 min on an RTX 2060, against 10 s for a draft one; the GPU fan runs loud meanwhile):
                              1440p, no strip under the picture, full-size AO, 8 sub-frames a frame (180-degree
                              shutter motion blur averaged as light), YouTube's H.264 (GOP half a second, 32 Mbps),
                              chunks in renders/final_chunks/ joined into renders/final_video.mp4.
  --check-pops              with final, check for pops and foot slides before encoding. Scans the full film at 30 fps
                            (up to 10 min, even with --chunks). See renders/pops.json. Any POP or SLIDE stops final.
  --accept-pops             with final, run the check and encode with reported findings the creator has approved.
A clip or final run keeps chunks whose film code, settings and served picture files still match, and renders the rest:
after a crash, the same command again picks up where it stopped. The sound timeline is not part of it: after a sound
edit, bun run mix renders/draft_video.mp4 alone puts the new sound on the draft. Chrome is restarted (up to 3 times)
when the page goes quiet for 4 minutes mid-video. A clip or final run ends with its cost: wall ms a camera sample per
stretch between cuts (its median frame), naming one over twice the median of the others and 33 ms (a heavy set to look into).
Builds the film with the studio's own bundler, opens it in headless Chrome on the GPU and writes what the page sends back.
Nothing is written outside the film. Options come after the target:
  --at 40,41.5               stills at these heard seconds, or as notes print them: --at 0:40,0:41.5 (repeatable; default 1; omit --at with --check to run checks alone without drawing or clearing existing renders/still_*.jpg)
  --keep                     stills only: keep existing renders/still_*.jpg from previous runs instead of clearing them first
  --list                     with the list of what is going on (draw.describe) over the picture; off, the picture is clean.
                             A draft frame has a strip under the picture: the heard time mm:ss.sss and the shot. The
                             picture is the frame's top at the film's ratio (720x1280 of a 9:16 draft's 720x1352):
                             crop=iw:iw*16/9:0:0 (16:9: iw*9/16); framecheck, reference compare and --ref cut it off
  --chunks 3,4               re-render only those chunks (0-based: 3 is 1:30-2:00) and join them with the ones already there.
                             An encode error names the failing chunk and frame range. Keep the same render flags when retrying.
  --span 40,44               clip only: just those heard seconds, to renders/span_40-44.mp4 (seconds, not a 30 s chunk:
                             try a move, a transition or a shader fast); the chunks and draft_video.mp4 are left as they are
  --json                     clip --span only: write {path, span} to stdout after export; progress goes to stderr.
                             path is film-relative; span is the actual [from, to] after rounding to whole frames.
  --minutes 8                stop the headless render and its retries after this many minutes (0.01-1440, no deadline by
                             default). Already written pictures and chunks are kept. Build and post-processing are separate.
  --samples 16               temporal shutter samples a frame for stills, clip, final or poster (1-64; stills and clip 1, final and
                             poster 8): more is smoother blur, slower; above 1, a frame whose camera turns fast (a whip) takes more by
                             itself, up to 64. --samples 8 on stills (render all's too) gives a moving moment the final's
                             motion blur at the draft's size; leave stills at 1 to check a pose, a contact or where things are.
                             Draft mode forces apertureSamples = 1 (poster and final run draft = false for true aperture blur);
                             --samples 1 does not turn off post-DOF when cam.json has fstop > 0. Omitting --samples on clip resets to 1
  --res 2160                 final and poster: 1440 (default), 2160 or 1080 lines (the short side).
                             A Shorts film defaults to 1080 (1080x1920); inspect the output at the chosen size.
  --inspect px,py,pz,lx,ly,lz,fov[,roll]  every still from this one fixed camera (the studio's free camera; optional 8th roll in radians) instead of the film's
  --views "a:px,py,pz,lx,ly,lz,fov[,roll];b:..."  stills/poster only: batch multiple named cameras in one Chrome boot (repeatable) to
                             renders/view_<name>_<s>s.jpg (.png for poster), keeping existing still_*.jpg and other
                             view_*.jpg; also accepts --views "@views.json" ({ name: [7 or 8 nums] } or [{ name, cam }])
                             For film-camera stills, run a separate call without --views.
  --crop x,y,w,h             stills/poster only: native-resolution region crop in 0..1 via camera.setViewOffset
  --ref references/ref.mp4   stills/poster only (also pairs with --inspect and --views): each picture beside the reference's frame at the same second (its exact
                             frame index) to renders/vs_<still>.jpg (reference | ours | diff), with luma, saturation and
                             sharpness ours/reference (under 0.6: SOFTER, a blur and not the draft's size when poster
                             says it too); --ref-region x,y,w,h (0..1) measures the subject there as well, with its mean rgb and
                             brightness ours/reference (and isolates subject sharpness from burnt-in reference captions).
                             The reference is filmed with motion blur: on a moving moment give the
                             stills --samples 8 too, or ours reads sharper than it is
  --compare                  stills/poster only: keep previous still in renders/.prev/ and write Before/After diff sheet
  --check "slide:0,108;trace:50,51,0.1"  with stills or all, run the film's draw.checks.slide(0, 108) etc. (repeatable: --check a --check b)
                             and print the lines they return (omit --at to keep existing renders/still_*.jpg).
                             With stills, check findings keep the failure exit status and finish writing requested evidence.
  --check motion:handR,81,83 built in for every film (target: cam, a bone, an object's .name or draw.tools.objects label),
                             between two HEARD seconds as --at takes them, not the scene seconds of src/timeline rows
                             (bun run at <s> converts and names the shot; the result says which shots it spans):
                             motion  speed graph, onion skin + speed-coloured path, pops, dead stops (render/motion.ts);
                                     cam also: turn and zoom in °/s, a frame width in how many seconds (7-second rule), impulse spans
                             seen    how much of the frame it fills, hidden behind what, cut off, too dark, BLURRED (render/seen.ts)
                             touch   sinking into things, hanging just off them (render/touch.ts, 30 fps when targeted):
                                     uses SINK = 6.25 cm, skips isSkinnedMesh and props inside their owner, and cannot report
                                     SINK on DoubleSide/PlaneGeometry (best for thick >=13 cm solids; inspect thin/held props or actor carries via probe/visuals)
  --check touch, --check touch:20,45  the same for every actor (mc-actor makePlayer) at once, every 0.1 s (10 fps), keeping
                             1 worst vertex per actor per frame, an actor off screen or hidden the whole span named but not judged;
                             renders/touch_actors_<from>-<to>_worst.jpg circles the worst moments.
                             Slow (~1 min per actor per film min) with no watchdog heartbeat; prefer targeted touch:<part>,<from>,<to>
  --check text, --check text:20,45  every line of on-screen text (or those between two heard seconds), at the second it is
                             fully shown: OUTSIDE the safe area (5% in; a Short's clears YouTube's buttons and title),
                             LOW contrast around its letters; renders/text_<i>.jpg
                             for each fault (render/text.ts). Reading time and size: bun run check
  --check order, --check order:20,25  draw up to 48 times twice in different orders, including subframes and sampled cuts.
                             Finds history-dependent pictures without changing how you author the scene.
                             Writes renders/order.json and the first failing pair as lossless PNGs; 2/255 tolerance
                             per 8x8 block. Optional sampled diagnostic, not a quality gate. Stops after 2 minutes.
  --check pops, --check pops:20,45  every joint, brow, actor root and draw.tools.objects label at 30 fps: one- or two-frame
                             jumps a viewer reads as a teleport (POP; cuts and transitions excepted, a joint turning 90°
                             between eligible frames counts) and planted soles sliding relative to the surface underfoot
                             (SLIDE). Requires draw.tools.scene and draw.tools.camera. Does not catch .visible = false -> true
                             pop-ins, 3+ frame snaps, unregistered prop moves or prop rotation/scale pops (pair with framecheck).
                             Writes renders/pops.json with each pop's neighbouring steps and fails the run on findings (render/pops.ts).
  --check lighting, --check lighting:4,16  measure rendered AgX glare/hotspots, milky contrast, crushed blacks,
                             intra-shot lighting jumps, WebGL2 sampler budget, and 3D PointLight surface clearance (<45 cm);
                             writes renders/lighting.json and hotspot stills renders/lighting_<t>s.jpg (render/lighting.ts).
  --false-color              stills/poster or --check lighting: render EL Zone false-color exposure map (and lighting_fc_<t>s.jpg)
  --check probe:<t>, --check "probe:<filter>,<t>"  single-frame 3D spatial snapshot at heard second t (all draw.tools.objects,
                             or |-separated case-insensitive names/dot-paths like "probe:dish|elon.head,4" or "probe:*,4" —
                             quote | and * in shell); honors --inspect, logs 1-line summaries and writes renders/probe_<t>s.json (render/probe.ts);
                             screen=[x0,y0..x1,y1] in 0..1 of the frame, "past top 0.12": that far beyond the edge, in frames;
                             with an aperture (fstop > 0) the header says where the lens focuses and each target its blur in px:
                             the lens's own, as a final with shutter.apertureSamples shows it; the DOF post pass (drafts, and finals without it) tops out short of strong blur
  --entry lab/prop.ts        run a page of the film's own instead (it imports "live-studio/lab"); unavailable for final
  --lab view=desk            reaches an --entry page as cfg.lab.view; one --lab per key
  --fresh-cache              use an empty temp Chrome profile instead of the cached GPU shader profile in renders/.chrome-cache/
Examples:
  bun run render stills --at 12,30.5 --list
  bun run render clip --chunks 3
  bun run render clip --span 40,44
  bun run render final        then bun run mix renders/final_video.mp4 puts the soundtrack on it
package.json "live-studio": { "chrome": path } names the headless Chrome (default tools/chrome-headless-shell/...);
{ "ratio": "9:16" } makes a Shorts film, drafts at 720x1280 (src/frame.ts). Next: bun run framecheck on the clip.
Why each setting, YouTube's spec, what survives its re-encode, how to render faster: bun run skills get core --ref render.`;

const VALUE_FLAGS = {
  "--at": "at",
  "--chunks": "chunks",
  "--span": "span",
  "--minutes": "minutes",
  "--inspect": "inspect",
  "--views": "views",
  "--check": "check",
  "--entry": "entry",
  "--samples": "samples",
  "--res": "res",
  "--crop": "crop",
  "--ref": "ref",
  "--ref-region": "refRegion",
};
const SWITCHES = {
  "--list": "list",
  "--compare": "compare",
  "--fresh-cache": "freshCache",
  "--keep": "keep",
  "--json": "json",
  "--accept-pops": "acceptPops",
  "--check-pops": "checkPops",
  "--false-color": "falseColor",
};
const REPEAT_JOIN = { "--at": ",", "--check": ";" };
const TARGETS = ["stills", "clip", "captions", "all", "final", "poster"];
const rawArgs = cliArgs(
  HELP,
  [
    ...Object.keys(SWITCHES),
    ...Object.keys(VALUE_FLAGS).map((f) => `${f} <value>`),
    "--lab <key=value>",
  ],
  1,
);
let what;
const opt = { lab: {} };
for (let i = 0; i < rawArgs.length; i++) {
  const a = rawArgs[i];
  if (!a.startsWith("-")) what = a;
  else if (SWITCHES[a]) opt[SWITCHES[a]] = true;
  else if (a === "--lab") {
    const [key, ...rest] = rawArgs[++i].split("=");
    if (!/^[a-z][a-z0-9_]*$/i.test(key) || !rest.length) {
      console.error(`--lab takes key=value for the lab page (cfg.lab.key), got ${rawArgs[i]}`);
      process.exit(2);
    }
    if (opt.lab[key.toLowerCase()] !== undefined) {
      console.error(`--lab ${key} is given twice: one value a key`);
      process.exit(2);
    }
    opt.lab[key.toLowerCase()] = rest.join("=");
  } else if (VALUE_FLAGS[a]) {
    const key = VALUE_FLAGS[a];
    const nextVal = rawArgs[++i];
    if (a === "--views") {
      (opt.views ??= []).push(nextVal);
      continue;
    }
    if (opt[key] !== undefined) {
      if (REPEAT_JOIN[a]) {
        opt[key] = `${opt[key]}${REPEAT_JOIN[a]}${nextVal}`;
        continue;
      }
      const all = { "--chunks": "--chunks 3,4" }[a];
      console.error(
        `${a} is given twice: ${all ? `once, with every value in it (${all})` : "once is all it takes"}`,
      );
      process.exit(2);
    }
    opt[key] = nextVal;
  }
}
const log = opt.json ? console.error : console.log;
if (opt.json && (what !== "clip" || !opt.span)) {
  console.error("--json is for render clip --span");
  process.exit(2);
}
const compare = Boolean(opt.compare);
const freshCache = Boolean(opt.freshCache);
envTypos(["LIVE_PROJECT"]);
if (!TARGETS.includes(what)) {
  const near = what && TARGETS.find((t) => t.startsWith(what.slice(0, 3).toLowerCase()));
  console.error(
    `${what ? `unknown target ${what}${near ? ` (did you mean ${near}?)` : ""}` : `which render?${opt.check || opt.at ? ` (${opt.check ? "--check" : "--at"} goes with stills)` : ""}`}: bun run render stills (seconds), clip (minutes), captions, all, final (the upload) or poster (one frame at its size; --help for everything)`,
  );
  process.exit(2);
}
const video = what === "clip" || what === "all" || what === "final";
const full = what === "final" || what === "poster";
const popFlag = opt.checkPops ? "--check-pops" : opt.acceptPops ? "--accept-pops" : null;
const popFlagError = what !== "final" && popFlag ? `${popFlag} is for render final` : null;
const misplaced =
  !video && opt.chunks
    ? "--chunks is for render clip or final"
    : what !== "clip" && opt.span
      ? "--span is for render clip"
      : opt.span && opt.chunks
        ? "--span and --chunks each pick what to draw: one at a time"
        : (what === "clip" || what === "final") && opt.at
          ? "--at is for render stills or poster"
          : !full && opt.res
            ? "--res is for render final or poster"
            : full && opt.list
              ? `--list draws over drafts only; a ${what} is the picture alone`
              : ["poster", "final", "clip"].includes(what) && opt.check
                ? "--check goes with render stills"
                : what === "poster" && !opt.at
                  ? "poster takes --at <s>, the heard second to draw: bun run render poster --at 12"
                  : video && opt.crop !== undefined
                    ? "--crop is for render stills or poster"
                    : video && opt.views !== undefined
                      ? "--views is for render stills or poster"
                      : opt.inspect && opt.views !== undefined
                        ? "--inspect and --views cannot be used together: use one or the other"
                        : Object.keys(opt.lab).length && !opt.entry
                          ? "--lab reaches only an --entry page (cfg.lab.<key>): bun run render stills --entry lab/prop.ts --lab view=desk"
                          : (video || what === "captions") && compare
                            ? "--compare is for render stills or poster"
                            : (video || what === "captions") && opt.falseColor
                              ? "--false-color is for render stills or poster"
                              : what !== "stills" && opt.keep
                              ? "--keep is for render stills"
                              : what === "captions"
                                ? Object.entries({
                                    at: "--at",
                                    list: "--list",
                                    check: "--check",
                                    inspect: "--inspect",
                                    views: "--views",
                                    entry: "--entry",
                                    crop: "--crop",
                                    samples: "--samples",
                                    keep: "--keep",
                                    minutes: "--minutes",
                                  })
                                    .filter(([k]) => opt[k] !== undefined)
                                    .map(
                                      ([, flag]) => `${flag} does nothing for render captions`,
                                    )[0]
                                : null;
if (popFlagError || misplaced) {
  console.error(`${popFlagError ?? misplaced} (--help for which option goes with which)`);
  process.exit(2);
}
const deadlineMinutes =
  opt.minutes === undefined ? null : numberArg("--minutes", opt.minutes, { min: 0.01, max: 1440 });
if (what === "final" && opt.entry) {
  console.error("render final uses the film's scene; use --entry with stills");
  process.exit(2);
}

const PROJECT = needFilm(resolve(process.env.LIVE_PROJECT ?? process.cwd()));
const readJson = (file, fallback) => {
  if (!existsSync(file)) return fallback;
  try {
    return jsonFile(file, PROJECT);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
};
if (opt.entry && !statSync(resolve(PROJECT, opt.entry), { throwIfNoEntry: false })?.isFile()) {
  const lab = existsSync(join(PROJECT, "lab"))
    ? readdirSync(join(PROJECT, "lab")).filter((f) => /\.[jt]s$/.test(f))
    : [];
  console.error(
    `--entry ${opt.entry} is no file in the film (${lab.length ? `its pages: ${lab.map((f) => `lab/${f}`).join(", ")}` : "it has no lab/ pages yet"}); without --entry it renders the film itself`,
  );
  process.exit(2);
}
const vsVideo = opt.ref ? resolve(PROJECT, opt.ref) : null;
if (opt.ref !== undefined) {
  const other = Object.entries({
    crop: "--crop",
    entry: "--entry",
    list: "--list",
  }).find(([k]) => opt[k] !== undefined)?.[1];
  const why = !opt.ref
    ? "names no video"
    : !statSync(vsVideo, { throwIfNoEntry: false })?.isFile()
      ? `${opt.ref} is no file in the film`
      : !["stills", "poster"].includes(what)
        ? "goes with stills or poster"
        : other
          ? `and ${other} draw another picture than the reference's`
          : null;
  if (why) {
    console.error(
      `--ref ${why}: bun run render stills --ref references/ref.mp4 --at 2.5 (or poster, the upload's size, for sharpness)`,
    );
    process.exit(2);
  }
}
if (opt.refRegion !== undefined && !vsVideo) {
  console.error("--ref-region goes with --ref <reference video>");
  process.exit(2);
}
const CHUNK = 30;
const RENDERS = join(PROJECT, "renders"),
  CHUNKS = join(RENDERS, what === "final" ? "final_chunks" : "chunks"),
  JOINED = what === "final" ? "final_video.mp4" : "draft_video.mp4";
let OUT = join(PROJECT, `node_modules/.vite/live-studio-render-${process.pid}`);

const writeCaptions = (video = "draft_video.mp4") => {
  const name = video.replace(/\.mp4$/, ".srt");
  const map = voiceMapOf(PROJECT),
    edit = join(PROJECT, "src/edit.json");
  if (!existsSync(map)) writeVoiceMap(PROJECT, map);
  if (!existsSync(map)) {
    log("no captions: renders/live/voice_map.json could not be built");
    return;
  }
  const editData = readJson(edit, {});
  const w = editData.voice?.warp ?? [];
  const heard = (s) => warp(w, s, 0, 1);
  const lines = JSON.parse(readFileSync(map, "utf8")).lines ?? [];
  const packageFile = join(PROJECT, "package.json");
  const conf = readJson(packageFile, {})["live-studio"] ?? {};
  const audio = conf.soundTimeline ? readJson(join(PROJECT, conf.soundTimeline), null) : null;
  const source = audio?.narration && conf.soundSources?.[audio.narration];
  const duration =
    source && existsSync(join(PROJECT, source))
      ? (audioInfo(join(PROJECT, source))?.seconds ?? 0)
      : 0;
  const timing = conf.timingTimeline ? readJson(join(PROJECT, conf.timingTimeline), {}) : {};
  const clock = compileLayerTiming(timing, heard(editData.end ?? duration), "voice");
  const list = cues(mapVoice(narrationLines(lines, audio, duration), clock));
  mkdirSync(RENDERS, { recursive: true });
  writeFileSync(join(RENDERS, name), srt(list));
  log(`wrote renders/${name} (${list.length} captions)`);
};
if (what === "captions") {
  writeCaptions();
  log(
    "next: a player shows them with renders/draft_video.mp4 (the same name); bun run voice:cues lists each line at its second",
  );
  process.exit(0);
}
const pkg = readJson(join(PROJECT, "package.json"), {});
const FPS = pkg["live-studio"]?.renderFps ?? 30;
if (![30, 60].includes(FPS)) {
  console.error("live-studio.renderFps must be 30 or 60");
  process.exit(2);
}
const CHROME = resolve(
  PROJECT,
  pkg["live-studio"]?.chrome ?? "tools/chrome-headless-shell/chrome-headless-shell.exe",
);
const numbers = (name, value, limits) =>
  value.split(",").map((x, i) => numberArg(`${name} item ${i + 1}`, x.trim(), limits));
const BUILT_IN = ["motion", "seen", "touch", "text", "order", "probe", "pops", "lighting"];
const CHECKS = (opt.check ?? "")
  .split(";")
  .filter(Boolean)
  .map((c) => {
    const colon = c.indexOf(":"),
      name = (colon < 0 ? c : c.slice(0, colon)).trim(),
      args =
        colon < 0 || c.slice(colon + 1) === ""
          ? []
          : c
              .slice(colon + 1)
              .split(",")
              .map((a) => a.trim());
    if (["text", "order", "pops", "lighting"].includes(name) || (name === "touch" && args.length !== 3)) {
      if (args.length !== 0 && args.length !== 2) {
        console.error(
          `--check ${c}: ${name} takes nothing (whole film) or <from s>,<to s>${name === "touch" ? " for every actor, or <target>,<from s>,<to s>" : ""}; got ${args.length} values (bun run render --help)`,
        );
        process.exit(2);
      }
      const span = args.map((v, k) => secondArg(`--check ${c}: ${k ? "to" : "from"}`, v));
      return { c, name, args: ["", ...(span.length ? span : [0, Infinity])] };
    }
    if (name === "probe") {
      if (args.length < 1) {
        console.error(
          `--check ${c}: probe takes <t> or <filter>,<t> (heard second); got ${args.length} values (bun run render --help)`,
        );
        process.exit(2);
      }
      if (args.length >= 2) {
        const rawTargets = args.slice(0, -1);
        if (
          rawTargets.length > 1 &&
          rawTargets.some((part) => /^-?\d+(?:\.\d+)?$|^\d+:\d/.test(part))
        ) {
          console.error(
            `--check ${c}: probe takes one heard second (<filter>,<t>), not a range; got ${args.length} values (bun run render --help)`,
          );
          process.exit(2);
        }
        const filterParts = rawTargets.flatMap((part) => part.split("|"));
        if (!filterParts.length || filterParts.some((part) => !part.trim())) {
          console.error(
            `--check ${c}: probe filter cannot be empty (use --check probe:<t>, --check probe:*,<t>, or |-separated names)`,
          );
          process.exit(2);
        }
        return {
          c,
          name,
          args: [
            filterParts.map((part) => part.trim()).join("|"),
            secondArg(`--check ${c}: time`, args[args.length - 1]),
          ],
        };
      }
      return { c, name, args: ["", secondArg(`--check ${c}: time`, args[0])] };
    }
    if (!BUILT_IN.includes(name))
      return { c, name, args: args.map((a) => (a !== "" && !isNaN(+a) ? +a : a)) };
    if (args.length !== 3) {
      console.error(
        `--check ${c}: ${name} takes 3 values, <target>,<from s>,<to s>; got ${args.length} (bun run render --help)`,
      );
      process.exit(2);
    }
    const sec = (which, v) => (/^-\d/.test(v) ? +v : secondArg(`--check ${c}: ${which}`, v));
    return { c, name, args: [args[0], sec("from", args[1]), sec("to", args[2])] };
  });
const inspect = opt.inspect ? numbers("--inspect", opt.inspect) : null;
if (inspect && inspect.length !== 7 && inspect.length !== 8) {
  console.error(
    `--inspect takes 7 or 8 numbers px,py,pz,lx,ly,lz,fov[,roll], got ${inspect.length}`,
  );
  process.exit(2);
}
let views = null;
if (opt.views !== undefined) {
  try {
    views = parseViews(opt.views, PROJECT);
  } catch (e) {
    console.error(`--views: ${e.message}`);
    process.exit(2);
  }
}
let crop = null;
if (opt.crop !== undefined) {
  try {
    crop = parseCropRect(opt.crop);
  } catch (e) {
    console.error(`--crop: ${e.message}`);
    process.exit(2);
  }
}
const at =
  what === "clip" || what === "final"
    ? []
    : opt.at === undefined
      ? (opt.check || opt.entry) && !views
        ? []
        : [1]
      : opt.at.split(",").map((x, i) => secondArg(`--at item ${i + 1}`, x));
if (what === "stills" && opt.samples && (opt.entry || !at.length)) {
  console.error(
    opt.entry
      ? "--samples blurs the film's stills, and an --entry page draws its own pictures (--help for which option goes with which)"
      : "--samples blurs stills, and a --check run without --at draws none: add --at <s> for a still beside it (--help for which option goes with which)",
  );
  process.exit(2);
}
const only = opt.chunks ? numbers("--chunks", opt.chunks, { min: 0, int: true }) : null;
const span = opt.span
  ? opt.span.split(",").map((x, i) => secondArg(`--span item ${i + 1}`, x))
  : null;
if (span && (span.length !== 2 || span[0] >= span[1])) {
  console.error(
    `--span takes two heard seconds, the first before the second: --span 40,44 (or --span 0:40,0:44), got ${opt.span}`,
  );
  process.exit(2);
}
const final = what === "final";
const samples = opt.samples
  ? numberArg("--samples", opt.samples, { min: 1, max: 64, int: true })
  : full
    ? 8
    : 1;
const FINAL_SIZES = { 1080: [1920, 16e6], 1440: [2560, 32e6], 2160: [3840, 60e6] };
const res = opt.res ?? (ratioOf(pkg) === "9:16" ? "1080" : "1440");
if (full && !FINAL_SIZES[res]) {
  console.error(
    `--res is 1440 (the default; 1080 for Shorts), 2160 or 1080, got ${JSON.stringify(opt.res)}`,
  );
  process.exit(2);
}
const ends = heardLength(PROJECT, pkg["live-studio"] ?? {});
const lastFrame = ends ? chunksOf(ends.layers, CHUNK, FPS).at(-1)[1] : Infinity;
const spanFrames = span && spanOf(span, FPS, lastFrame),
  SPAN_FILE = spanFrames?.file;
if (ends) {
  const past = at.filter((s) => s > ends.layers + 1e-9);
  if (past.length) {
    console.error(
      `--at ${past.join(",")} is past the film's end: it runs 0-${ends.layers.toFixed(2)} s heard (bun run at <second> reads the same clock)`,
    );
    process.exit(2);
  }
  if (span && span[1] > ends.layers + 0.05) {
    console.error(
      `--span ${span.join(",")} runs past the film's end: it runs 0-${ends.layers.toFixed(2)} s heard`,
    );
    process.exit(2);
  }
  if (span && spanFrames.first > lastFrame) {
    console.error(
      `--span ${span.join(",")} starts after the film's last frame (${(lastFrame / FPS).toFixed(2)} s): --span ${Math.max(0, +(lastFrame / FPS - 1).toFixed(2))},${+(lastFrame / FPS).toFixed(2)} shows its last second`,
    );
    process.exit(2);
  }
  const count = chunksOf(ends.layers, CHUNK, FPS).length;
  const beyond = (only ?? []).filter((i) => i >= count);
  if (beyond.length) {
    console.error(
      `--chunks ${beyond.join(",")} is past the film's end: it has chunks 0-${count - 1} (${ends.layers.toFixed(2)} s, ${CHUNK} s each)`,
    );
    process.exit(2);
  }
}
for (const { c, name, args } of CHECKS.filter((x) => BUILT_IN.includes(x.name))) {
  if (name === "probe") {
    const [, t] = args;
    if (ends && t > ends.layers + 0.05) {
      console.error(
        `--check ${c}: time ${t} is past the film's end: it runs 0-${ends.layers.toFixed(2)} s heard (bun run at <second> reads the same clock)`,
      );
      process.exit(2);
    }
    continue;
  }
  if (["text", "order", "pops", "touch", "lighting"].includes(name) && args[2] === Infinity)
    args[2] = ends ? +ends.layers.toFixed(2) : 1e9;
  const [, from, to] = args;
  if (name === "order" && ends && from >= ends.layers) {
    console.error(
      `--check ${c}: order range starts at or after the film's end (${ends.layers} s heard)`,
    );
    process.exit(2);
  }
  if (from < 0) {
    console.error(
      `--check ${c}: from ${from} is before the film starts (0): --check ${name}:<target>,<from s>,<to s>, both in heard seconds`,
    );
    process.exit(2);
  }
  if (from >= to) {
    console.error(
      `--check ${c}: from ${from} must come before to ${to} (--check ${name}:<target>,<from s>,<to s>)`,
    );
    process.exit(2);
  }
  if (ends && to > ends.layers + 0.05) {
    console.error(
      `--check ${c}: to ${to} is past the film's end: it runs 0-${ends.layers.toFixed(2)} s heard (bun run at <second> reads the same clock)`,
    );
    process.exit(2);
  }
}
if (!existsSync(CHROME)) {
  console.error(
    `no headless Chrome at ${CHROME}: name it in package.json "live-studio": { "chrome": "..." }`,
  );
  process.exit(1);
}
if (inspect || views) {
  const filmCamChecks = [
    ...new Set(CHECKS.filter((x) => x.name === "seen" || x.name === "text").map((x) => x.name)),
  ];
  if (filmCamChecks.length) {
    console.error(
      `warning: --check ${filmCamChecks.join(",")} measures the film's own camera and ignores --inspect/--views`,
    );
  }
}
if (views && CHECKS.some((x) => x.name === "probe")) {
  console.error(
    "warning: --check probe uses the film's own camera under --views (it honors --inspect only)",
  );
}
const stillsWritten = [];
const preservedThisRun = new Set();
const preservePrev = (fileName) => {
  const src = join(RENDERS, fileName);
  if (!existsSync(src)) return;
  try {
    if (statSync(src).size <= 0) return;
  } catch {
    return;
  }
  const prevDir = join(RENDERS, ".prev");
  mkdirSync(prevDir, { recursive: true });
  copyFileSync(src, join(prevDir, fileName));
};
const clearPreviousStills = () => {
  if (!(at.length && what !== "poster" && !views && !opt.entry && existsSync(RENDERS))) return;
  for (const f of readdirSync(RENDERS)) {
    if (/^still_.*\.jpg$/.test(f)) {
      preservePrev(f);
      preservedThisRun.add(f);
      rmSync(join(RENDERS, f), { force: true });
    } else if (/^vs_still_.*\.jpg$/.test(f)) {
      rmSync(join(RENDERS, f), { force: true });
    }
  }
  const moved = [...preservedThisRun];
  if (moved.length)
    log(
      `moved the last run's ${moved.length === 1 ? "still" : `${moved.length} stills`} to renders/.prev/ (${moved.slice(0, 8).join(", ")}${moved.length > 8 ? `, ${moved.length - 8} more` : ""}): renders/ keeps only this run's`,
    );
};
const choicesFile = ["choices.json", "sound_choices.json"]
  .map((f) => join(PROJECT, f))
  .find(existsSync);

const textCheck = CHECKS.find((x) => x.name === "text");
const textLines = [];
if (textCheck) {
  const rel = pkg["live-studio"]?.textTimeline;
  const file = rel && existsSync(join(PROJECT, rel)) ? readJson(join(PROJECT, rel), {}) : {};
  if (!ends) {
    const timingRel = pkg["live-studio"]?.timingTimeline;
    const timing =
      timingRel && existsSync(join(PROJECT, timingRel))
        ? readJson(join(PROJECT, timingRel), {})
        : {};
    const editData = existsSync(join(PROJECT, "src/edit.json"))
      ? readJson(join(PROJECT, "src/edit.json"), {})
      : {};
    setTiming(
      timing,
      warp(editData.voice?.warp ?? [], fallbackTimingDuration(file.items, timing), 0, 1),
    );
  }
  const textClock = clockForTimeline("text");
  const heard = Array.isArray(file.items)
    ? mapTimeline("text", file, textClock, false, null, {})
    : { items: [] };
  const [, from, to] = textCheck.args;
  file.items?.forEach((rawIt, i) => {
    const it = resolveTextItem(rawIt, file);
    const h = heard.items?.[i];
    if (!isRead(it, file.tracks) || !h) return;
    const at = textCheckSample(h, heardInOut(it, h, textClock), from, to, FPS, textClock);
    if (at === null) return;
    const short = it.text.replace(/\s*\n\s*/g, " ").trim();
    textLines.push({
      i,
      text: short.length > 28 ? `${short.slice(0, 27)}…` : short,
      at,
      px: pxOf(it),
      ink: it.color ?? "#FFFFFF",
      safeArea: it.safeArea,
      strokeWidth: it.stroke ? (it.stroke.width ?? 6) * (it.scale ?? 1) : 0,
    });
  });
  if (existsSync(RENDERS))
    for (const f of readdirSync(RENDERS))
      if (/^text_\d+\.jpg$/.test(f)) rmSync(join(RENDERS, f), { force: true });
}

const ratio = ratioOf(pkg),
  [W, H] = sizeOf(ratio, full ? FINAL_SIZES[res][0] : 1280);
const cfg = {
  fps: FPS,
  W,
  H,
  ratio,
  draft: !full,
  quality: 0.9,
  stills: views
    ? views.flatMap((v) =>
        at.map((s) => ({
          name: `view_${v.name}_${s}s.${what === "poster" ? "png" : "jpg"}`,
          frame: stillFrameOf(s, FPS, lastFrame),
          view: v.name,
          cam: v.cam,
        })),
      )
    : at.map((s) => ({
        name: what === "poster" ? `poster_${s}s.png` : `still_${s}s.jpg`,
        frame: stillFrameOf(s, FPS, lastFrame),
      })),
  stillSamples: samples,
  clip: video
    ? {
        chunk: CHUNK,
        only,
        span: spanFrames && [spanFrames.first, spanFrames.last],
        samples,
        bitrate: final ? FINAL_SIZES[res][1] : 4e6,
        keyFrameInterval: final ? 0.5 : 2,
      }
    : null,
  list: Boolean(opt.list),
  falseColor: Boolean(opt.falseColor),
  inspect,
  crop,
  camKeys: CHECKS.some((c) => c.name === "motion")
    ? readJson(
        pkg["live-studio"]?.camTimeline
          ? resolve(PROJECT, pkg["live-studio"].camTimeline)
          : join(PROJECT, "src/timeline/cam.json"),
        null,
      )
    : null,
  checks: CHECKS.map(({ name, args }) => [name, args]),
  finalPops: final && Boolean(opt.checkPops || opt.acceptPops),
  acceptPops: Boolean(opt.acceptPops),
  text: textLines,
  choices: choicesFile ? readJson(choicesFile, {}) : {},
  lab: Object.fromEntries(Object.entries(opt.lab).filter(([k]) => k !== "preview_overlay")),
};

const previewOverlayZip = (() => {
  if (!opt.entry || !opt.lab.preview_overlay) return null;
  const p = resolve(PROJECT, opt.lab.preview_overlay);
  if (!/\.zip$/i.test(p) || !statSync(p, { throwIfNoEntry: false })?.isFile()) {
    console.error(
      `--lab preview_overlay=<file> must point to an existing .zip file (got ${JSON.stringify(opt.lab.preview_overlay)})`,
    );
    process.exit(2);
  }
  return p;
})();

const entry = opt.entry ? resolve(PROJECT, opt.entry) : join(STUDIO, "render/page.ts");
const t0 = Date.now();
const ended = await startJob(PROJECT, `render ${what}`, {
  say: `Rendering ${what}${views ? ` (${views.length} view${views.length > 1 ? "s" : ""})` : ""}${span ? ` ${span[0]}-${span[1]} s` : at.length ? ` at ${at.join(", ")} s` : ""}`,
  ...(span ? { at: span[0], to: span[1] } : at.length ? { at: at[0] } : {}),
});
const soundPath = pkg["live-studio"]?.soundTimeline
  ? resolve(PROJECT, pkg["live-studio"].soundTimeline)
  : null;
const seenJson =
  video && soundPath && existsSync(soundPath)
    ? JSON.stringify(seenSound(readJson(soundPath, null)))
    : null;
const soundFile = video && !cfg.list ? soundPath : null;
const noSound = {
  name: "picture-without-sound",
  enforce: "pre",
  load: (id) => (soundFile && resolve(id.split("?")[0]) === soundFile ? seenJson : null),
};
const notBuilt = async (e) => {
  const plain = (s) => stripVTControlCharacters(String(s));
  for (const x of e?.errors ?? [e]) {
    const at = x?.loc?.file
      ? `${relative(PROJECT, x.loc.file).replaceAll("\\", "/")}:${x.loc.line}:${x.loc.column + 1}: `
      : "";
    const [first, ...frame] = plain(x?.message ?? x).split("\n");
    console.error(`${at}${first.replace(/^\[[A-Z_]+\]\s*/, "")}`);
    console.error(frame.filter((l) => !/╭─|─╯/.test(l)).join("\n"));
  }
  console.error(
    "the film's code does not build: fix it, then bun run render again (nothing was rendered)",
  );
  rmSync(OUT, { recursive: true, force: true });
  await ended({ say: `Render ${what}: the film's code does not build`, level: "fail" });
  process.exit(1);
};
const CACHE_ROOT = join(PROJECT, "node_modules/.vite/live-studio-render-cache");
let outIsCached = false;

const hashTree = (h, dir, hashContents = false) => {
  if (!existsSync(dir)) return;
  const entries = readdirSync(dir, { withFileTypes: true }).toSorted((a, b) =>
    a.name.localeCompare(b.name),
  );
  for (const e of entries) {
    if (e.name === "node_modules" || e.name === ".git" || e.name === "renders") continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      hashTree(h, p, hashContents);
    } else if (e.isFile()) {
      if (hashContents) {
        h.update(`${p}\0`);
        h.update(readFileSync(p));
      } else {
        const st = statSync(p, { throwIfNoEntry: false });
        if (st) h.update(`${p}|${st.size}|${Math.trunc(st.mtimeMs)}\n`);
      }
    }
  }
};

const computeBuildSig = () => {
  const h = createHash("sha256");
  const threeFrom = threeFromOf(PROJECT);
  h.update(JSON.stringify({ entry, threeFrom, seenJson, list: Boolean(cfg.list) }));
  const pkgFile = join(PROJECT, "package.json");
  if (existsSync(pkgFile)) h.update(readFileSync(pkgFile));
  const renderMjsSt = statSync(join(STUDIO, "render.mjs"), { throwIfNoEntry: false });
  if (renderMjsSt) h.update(`rmjs|${renderMjsSt.size}|${Math.trunc(renderMjsSt.mtimeMs)}\n`);
  hashTree(h, join(PROJECT, "src"), true);
  if (opt.entry) hashTree(h, dirname(entry), true);
  hashTree(h, join(STUDIO, "render"));
  hashTree(h, join(STUDIO, "src"));
  for (const dir of workspacePackageSources()) hashTree(h, dir);
  const lockfile = resolve(STUDIO, "../../bun.lock");
  if (existsSync(lockfile)) h.update(readFileSync(lockfile));
  hashTree(h, resolve(STUDIO, "../../patches"), true);
  return h.digest("hex").slice(0, 24);
};

const buildSig = computeBuildSig();
const cachedOut = join(CACHE_ROOT, buildSig);
const cachedMetaPath = join(cachedOut, ".render-meta.json");
let styles = "";
let cachedFilesHash = "";
if (existsSync(cachedMetaPath)) {
  try {
    const meta = JSON.parse(readFileSync(cachedMetaPath, "utf8"));
    if (meta?.sig === buildSig && existsSync(join(cachedOut, "page.js"))) {
      OUT = cachedOut;
      outIsCached = true;
      styles = meta.styles ?? "";
      cachedFilesHash = meta.filesHash ?? "";
    }
  } catch {}
}

if (!outIsCached) {
  const [{ build }, { filmPlugin }] = await Promise.all([
    import("vite"),
    import("./src/vite_film.mjs"),
  ]);
  const built = await build({
    configFile: false,
    root: join(STUDIO, "render"),
    publicDir: false,
    logLevel: "silent",
    plugins: [noSound, filmPlugin({ SRC: join(PROJECT, "src"), threeFrom: threeFromOf(PROJECT) })],
    build: {
      outDir: OUT,
      emptyOutDir: true,
      minify: false,
      sourcemap: "hidden",
      reportCompressedSize: false,
      chunkSizeWarningLimit: Infinity,
      rolldownOptions: {
        input: entry,
        output: {
          entryFileNames: "page.js",
          chunkFileNames: "_render/[name]-[hash].js",
          assetFileNames: "_render/[name]-[hash][extname]",
        },
      },
    },
  }).catch(notBuilt);
  styles = (Array.isArray(built) ? built : [built])
    .flatMap((b) => b.output)
    .filter((f) => f.type === "asset" && f.fileName.endsWith(".css"))
    .map((f) => `<link rel="stylesheet" href="/${f.fileName}">`)
    .join("");
}
const sourceMaps = new Map();
const sourceStack = (message) =>
  message.replace(
    /http:\/\/127\.0\.0\.1:\d+\/(page\.js|_render\/[\w.-]+\.js):(\d+):(\d+)/g,
    (frame, chunk, line, column) => {
      const file = join(OUT, chunk);
      if (!sourceMaps.has(file)) {
        let map;
        try {
          map = new SourceMap(JSON.parse(readFileSync(`${file}.map`, "utf8")));
        } catch {}
        sourceMaps.set(file, map);
      }
      const original = sourceMaps.get(file)?.findEntry(Number(line) - 1, Number(column) - 1);
      if (!original?.originalSource || original.originalSource.startsWith("\0")) return frame;
      const source = original.originalSource.startsWith("file:")
        ? fileURLToPath(original.originalSource)
        : resolve(dirname(file), original.originalSource);
      return `${relative(PROJECT, source).replaceAll("\\", "/")}:${original.originalLine + 1}:${original.originalColumn + 1}`;
    },
  );

log(`built in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
if (!opt.keep) clearPreviousStills();
const filesHash =
  cachedFilesHash ||
  (() => {
    const h = createHash("sha256");
    const walk = (dir) =>
      readdirSync(dir, { withFileTypes: true })
        .toSorted((a, b) => a.name.localeCompare(b.name))
        .forEach((e) => {
          if (e.isDirectory()) walk(join(dir, e.name));
          else if (!e.name.endsWith(".map") && e.name !== ".render-meta.json")
            h.update(readFileSync(join(dir, e.name)));
        });
    walk(OUT);
    return h.digest("hex");
  })();
if (!outIsCached) {
  try {
    mkdirSync(CACHE_ROOT, { recursive: true });
    if (!existsSync(cachedMetaPath)) {
      const stageDir = join(CACHE_ROOT, `.tmp-${buildSig}-${process.pid}`);
      rmSync(stageDir, { recursive: true, force: true });
      cpSync(OUT, stageDir, { recursive: true });
      writeFileSync(
        join(stageDir, ".render-meta.json"),
        JSON.stringify({ sig: buildSig, styles, filesHash }),
      );
      try {
        renameSync(stageDir, cachedOut);
      } catch {
        rmSync(stageDir, { recursive: true, force: true });
      }
    }
  } catch {}
}
const stamp = (() => {
  const h = createHash("sha256");
  h.update(filesHash);
  const { W, H, draft, clip, list, choices, inspect } = cfg;
  h.update(JSON.stringify({ W, H, fps: FPS, draft, list, choices, inspect, ...clip, only: null }));
  return h.digest("hex").slice(0, 16);
})();
if (!final && !cfg.checks.length && what !== "poster")
  log(
    "if needed: --check motion|seen|touch:<target>,<from s>,<to s>, --check probe:<t>, --check text, --check pops (teleports, foot sliding) (bun run render --help); encoded picture faults: bun run framecheck; editorial rhythm: bun run pace",
  );

mkdirSync(CHUNKS, { recursive: true });
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".json": "application/json",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".gltf": "application/json",
  ".glb": "model/gltf-binary",
  ".bin": "application/octet-stream",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".webm": "audio/webm",
}; // wasm: instantiateStreaming refuses anything else
const chunkFile = (i) => join(CHUNKS, `c${String(i).padStart(2, "0")}.mp4`);
const stampsFile = join(CHUNKS, "stamps.json");
let stamps = {};
try {
  stamps = JSON.parse(readFileSync(stampsFile, "utf8"));
} catch {}
const renderedNow = new Set();
const assetInputs = new Map();
const observeAsset = (path, file) => {
  if (!assetInputs.has(path)) assetInputs.set(path, renderAssetIdentity(file));
};
const currentChunk = (i, current, evidence) => {
  if (stamps[i] !== stamp) return false;
  const saved = evidence === undefined ? readRenderEvidence(chunkFile(i)) : evidence;
  return Boolean(saved?.assetInputs && !changedRenderAsset(PROJECT, saved.assetInputs, current));
};
const unchangedChunks = () => {
  const current = new Map();
  return Object.keys(stamps)
    .map(Number)
    .filter((i) => currentChunk(i, current));
};
const pageConfig = () =>
  cfg.clip
    ? {
        ...cfg,
        clip: {
          ...cfg.clip,
          only: cfg.clip.only?.filter((i) => !renderedNow.has(i)) ?? null,
          unchanged: cfg.clip.only ? [] : unchangedChunks(),
        },
      }
    : cfg;
let finish,
  closing = false,
  failed = false,
  checkFailed = false,
  chunks = null,
  lastAlive = null;
let encodedCuts = null;
let spanWritten = false;
let pictureChoices;
let orderPending = CHECKS.some(({ name }) => name === "order");
let finalPopsPending = cfg.finalPops;
const finished = new Promise((done) => {
  finish = done;
});
const close = () => {
  closing = true;
  finish();
};
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  idleTimeout: 120,
  maxRequestBodySize: Math.max(
    128 * 1024 ** 2,
    Math.ceil(((cfg.clip?.bitrate ?? 0) * CHUNK * 1.5) / 8),
  ),
  async fetch(req) {
    const openfilm = openFilmResource(req, cfg.clip ? observeAsset : undefined);
    if (openfilm) return openfilm;
    const url = decodeURIComponent(new URL(req.url).pathname);
    if (req.method === "POST") {
      const b = Buffer.from(await req.arrayBuffer());
      if (url === "/log" || url === "/check-log") {
        const m = b.toString();
        if (m.startsWith("ERROR")) console.error(sourceStack(m));
        else log(m);
        if (m.startsWith("ERROR"))
          if (url === "/check-log") checkFailed = true;
          else {
            failed = true;
            close();
          }
      } else if (url === "/cuts") {
        const { times, variants } = JSON.parse(b.toString());
        encodedCuts = times;
        if (!cfg.list) {
          const narration = seenJson ? JSON.parse(seenJson).narration : null;
          const ids = new Set(narration ? [narration, ...variants] : variants);
          pictureChoices = Object.fromEntries(
            [...ids].map((id) => [id, cfg.choices?.[id]?.set ?? null]),
          );
        }
      } else if (url.startsWith("/still/")) {
        const name = url.slice(7);
        const rendersRoot = resolve(RENDERS);
        const dest = resolve(rendersRoot, name);
        if (
          !name ||
          name.includes("/") ||
          name.includes("\\") ||
          name.includes("..") ||
          name.includes(":") ||
          name.includes("\0") ||
          dirname(dest) !== rendersRoot
        ) {
          console.error(`ERROR invalid still path ${JSON.stringify(name)}`);
          failed = true;
          close();
          return new Response("invalid still path", { status: 400 });
        }
        if (/\.(jpg|png)$/i.test(name) && !preservedThisRun.has(name)) {
          preservePrev(name);
          preservedThisRun.add(name);
        }
        writeFileSync(dest, b);
        if (url === "/still/order.json") orderPending = false;
        if (url === "/still/pops.json") finalPopsPending = false;
        if (/\.(jpg|png)$/i.test(name)) stillsWritten.push(`renders/${name}`);
      } else if (url.startsWith("/chunk/")) {
        const i = +url.slice(7);
        writeAtomicSync(chunkFile(i), b);
        writeRenderEvidence(chunkFile(i), {
          cuts: encodedCuts,
          seenSound: seenJson,
          pictureChoices,
          assetInputs: Object.fromEntries(assetInputs),
          samples,
        });
        stamps[i] = stamp;
        writeFileSync(stampsFile, JSON.stringify(stamps));
        renderedNow.add(i);
        lastAlive = Date.now();
      } else if (url === "/span") {
        const output = join(RENDERS, SPAN_FILE);
        writeAtomicSync(output, b);
        writeRenderEvidence(output, {
          cuts: encodedCuts,
          seenSound: seenJson,
          pictureChoices,
          assetInputs: Object.fromEntries(assetInputs),
          start: spanFrames.first / FPS,
          samples,
        });
        spanWritten = true;
        lastAlive = Date.now();
      } else if (url === "/alive") lastAlive = Date.now();
      else if (url === "/done") {
        chunks = b.length ? +b.toString() : null;
        setTimeout(close, 10);
      }
      return new Response("ok");
    }
    if (url === "/")
      return new Response(
        "<!doctype html>" +
          styles +
          '<canvas id="gl"></canvas><script>onerror = (m, s, l, c, e) => { fetch("/log", { method: "POST", body: "ERROR " + (e && e.stack || m) }); }; onunhandledrejection = (e) => { fetch("/log", { method: "POST", body: "ERROR " + (e.reason && e.reason.stack || e.reason) }); };</script><script type="module" src="/page.js"></script>',
        { headers: { "content-type": "text/html", "cache-control": "no-store" } },
      );
    if (url === "/config")
      return new Response(JSON.stringify(pageConfig()), {
        headers: { "content-type": "application/json", "cache-control": "no-store" },
      });
    if (url === "/_preview_overlay.zip") {
      if (!previewOverlayZip) return new Response(null, { status: 404 });
      return new Response(Bun.file(previewOverlayZip), {
        headers: { "content-type": "application/zip", "cache-control": "no-store" },
      });
    }
    const builtFile = url === "/page.js" || url.startsWith("/_render/");
    if (builtFile && url.endsWith(".map")) return new Response(null, { status: 404 });
    const file = builtFile ? join(OUT, url) : publicRenderAsset(PROJECT, url);
    if (!file) return new Response(null, { status: 404 });
    const f = Bun.file(file);
    if (cfg.clip && !builtFile && !assetInputs.has(url)) {
      observeAsset(url, file);
      if (!assetInputs.get(url)) return new Response(null, { status: 404 });
    } else if (!(await f.exists())) return new Response(null, { status: 404 });
    return new Response(f, {
      headers: {
        "content-type": MIME[extname(file)] ?? "application/octet-stream",
        "cache-control": "no-store",
      },
    });
  },
});
// a fresh profile slot per attempt: a killed Chrome's helper processes can hold the last one's lock for a while
const profiles = [];
const chromeProcs = [];
const stopping = new WeakSet();
const stopChrome = (proc) => {
  if (!proc) return;
  stopping.add(proc);
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  if (proc.pid) killProcessTree(proc.pid, () => proc.kill());
  else {
    try {
      proc.kill();
    } catch {}
  }
};
const waitForChromeExit = (proc, timeoutMs = 2000) => {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve();
  return new Promise((done) => {
    let settled = false;
    const finishWait = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      proc.off("exit", finishWait);
      proc.off("error", finishWait);
      proc.off("close", finishWait);
      done();
    };
    const timer = setTimeout(finishWait, timeoutMs);
    proc.once("exit", finishWait);
    proc.once("error", finishWait);
    proc.once("close", finishWait);
  });
};
const releaseProfiles = () => {
  for (const profile of profiles) profile.release();
};
const launch = () => {
  const profile = acquireChromeProfile(RENDERS, { fresh: freshCache });
  profiles.push(profile);
  const proc = spawn(
    CHROME,
    [
      "--headless",
      "--use-gl=angle",
      "--use-angle=d3d11",
      "--enable-gpu",
      "--ignore-gpu-blocklist",
      "--disable-gpu-vsync",
      "--disable-frame-rate-limit",
      "--no-first-run",
      "--disk-cache-size=1",
      // Chrome keeps 6 MB of compiled shaders by default; a real-asset film needs far more, and what does not fit compiles again on every run.
      "--gpu-disk-cache-size-kb=524288",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      `--user-data-dir=${profile.dir}`,
      `http://127.0.0.1:${server.port}/`,
    ],
    // its helper processes outlive kill() for a moment: run from tmpdir, never holding the film's folder open
    { stdio: "ignore", cwd: tmpdir() },
  );
  chromeProcs.push(proc);
  proc.on("error", (err) => {
    if (closing || stopping.has(proc)) return;
    stopping.add(proc);
    stuck(`Chrome could not start (${err.message})`);
  });
  proc.on("exit", (code, signal) => {
    if (closing || stopping.has(proc)) return;
    stopping.add(proc);
    stuck(`Chrome exited (${signal ?? `code ${code}`}) before finishing`);
  });
  return proc;
};
let chrome = null,
  attempt = 1;
const stuck = (why) => {
  if (cfg.clip && attempt < 3) {
    attempt++;
    log(`${why}: Chrome restarted (attempt ${attempt} of 3), the chunks finished so far are kept`);
    lastAlive = null;
    stopChrome(chrome);
    chrome = launch();
  } else {
    console.error(
      `ERROR ${why}${cfg.clip ? ", three times" : ""}. ${cfg.clip ? `The same command again renders only the chunks not finished (renders/${CHUNKS.slice(RENDERS.length + 1)}/stamps.json); ` : ""}a GPU that hangs again: close what else uses it`,
    );
    failed = true;
    close();
  }
};
let quietSince = Date.now();
const finalPopsBudgetMs = Math.max(600_000, Math.ceil((ends?.picture ?? 0) * 6_000));
const finalPopsDeadline = quietSince + finalPopsBudgetMs;
const watchdog = setInterval(() => {
  if (finalPopsPending && Date.now() > finalPopsDeadline) {
    console.error(
      `ERROR final: the pops check exceeded ${Math.round(finalPopsBudgetMs / 60_000)} minutes before encoding`,
    );
    failed = true;
    close();
    return;
  }
  if (lastAlive !== null) quietSince = lastAlive;
  const quiet = Date.now() - quietSince;
  if (orderPending && quiet > 120e3) {
    stuck(
      "order check exceeded 2 minutes: use --check order:<from s>,<to s> for a shorter stretch",
    );
    return;
  }
  if (lastAlive !== null ? quiet > 240e3 : quiet > 3600e3) {
    quietSince = Date.now();
    stuck(
      `no frame from the page for ${lastAlive !== null ? "4 minutes" : "an hour"} (chunks done this run: ${[...renderedNow].join(", ") || "none"})`,
    );
  }
}, 10e3);
const renderDeadline =
  deadlineMinutes === null
    ? null
    : setTimeout(() => {
        if (closing) return;
        console.error(
          `ERROR render reached the --minutes ${deadlineMinutes} deadline. Completed outputs are kept.`,
        );
        failed = true;
        close();
      }, deadlineMinutes * 60_000);
const stopTimers = () => {
  clearInterval(watchdog);
  if (renderDeadline !== null) clearTimeout(renderDeadline);
};
const onSignal = (sig) => {
  closing = true;
  stopTimers();
  for (const proc of chromeProcs) stopChrome(proc);
  try {
    server.stop(true);
  } catch {}
  releaseProfiles();
  try {
    if (!outIsCached) rmSync(OUT, { recursive: true, force: true });
  } catch {}
  process.exit(sig === "SIGINT" ? 130 : 143);
};
process.on("SIGINT", onSignal);
process.on("SIGTERM", onSignal);
process.on("exit", releaseProfiles);
try {
  chrome = launch();
  await finished;
} finally {
  process.off("SIGINT", onSignal);
  process.off("SIGTERM", onSignal);
  stopTimers();
  for (const proc of chromeProcs) stopChrome(proc);
  await Promise.all(chromeProcs.map((proc) => waitForChromeExit(proc)));
  server.stop(true);
  releaseProfiles();
  if (!outIsCached) rmSync(OUT, { recursive: true, force: true });
}
log(`render ${what}: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
const posterView = crop ? computeCropView(W, H, crop) : { outWidth: W, outHeight: H };
const nextHint =
  views && stillsWritten.length > 1
    ? `; contact sheet: bun run sheet ${stillsWritten.join(" ")}`
    : stillsWritten.filter((f) => f.includes("/still_")).length > 1
      ? "; many stills at once: bun run sheet (6 to a picture)"
      : "";
const sampleNote =
  what === "poster"
    ? ` (${posterView.outWidth}x${posterView.outHeight}, ${samples} sub-frames)`
    : samples > 1 && cfg.stills.length
      ? ` (stills: ${samples} sub-frames)`
      : "";
if (stillsWritten.length)
  log(
    `wrote ${stillsWritten.join(" ")}${sampleNote}${failed || chunks || span || vsVideo ? "" : `\nnext: open ${stillsWritten.length > 1 ? "them" : "it"} to look${nextHint}`}`,
  );
if (!failed && compare && stillsWritten.length) {
  const qcCli = resolve(STUDIO, "../../scripts/review/qc.ts");
  if (!existsSync(qcCli)) {
    console.error(`compare error: QC CLI not found at ${qcCli}`);
    failed = true;
  } else {
    for (const rel of stillsWritten) {
      const file = basename(rel);
      const prev = join(RENDERS, ".prev", file);
      const curr = join(RENDERS, file);
      if (!existsSync(prev)) {
        log(
          `compare ${rel}: no previous frame in renders/.prev/ yet (baseline saved for next run)`,
        );
        continue;
      }
      const diffName = `compare_${basename(file, extname(file))}.png`;
      const cmp = spawnSync(
        process.execPath,
        [qcCli, "compare", prev, curr, "--out", join(RENDERS, diffName), "--json"],
        { encoding: "utf8", windowsHide: true, timeout: 30_000 },
      );
      if (cmp.status !== 0) {
        const reason = (cmp.stderr || cmp.stdout || `exit ${cmp.status}`).trim();
        console.error(`ERROR compare ${rel} failed: ${reason}`);
        failed = true;
        continue;
      }
      try {
        const m = JSON.parse(cmp.stdout);
        log(
          `compare ${rel}: ${m.changedPct.toFixed(2)}% changed (${m.changedPixels}/${m.totalPixels}, mean delta ${m.meanAbsDelta.toFixed(2)}, max ${m.maxDelta.toFixed(0)}) -> renders/${diffName}`,
        );
      } catch {
        log(`compare ${rel} -> renders/${diffName}`);
      }
    }
  }
}

if (!failed && vsVideo && stillsWritten.length) {
  const qcCli = resolve(STUDIO, "../../scripts/review/qc.ts");
  const jobs = stillsWritten
    .map((rel) => {
      const second = /_(\d+(?:\.\d+)?)s\.(?:jpg|png)$/.exec(rel)?.[1];
      return second ? { rel, second, out: `renders/vs_${basename(rel, extname(rel))}.jpg` } : null;
    })
    .filter(Boolean);
  if (jobs.length) {
    const manifestDir = mkdtempSync(join(tmpdir(), "render-vs-"));
    const manifestPath = join(manifestDir, "jobs.json");
    let result;
    try {
      writeFileSync(
        manifestPath,
        JSON.stringify({
          video: vsVideo,
          pictureHeight: H,
          ...(opt.refRegion ? { region: opt.refRegion } : {}),
          jobs: jobs.map((job) => ({
            image: join(PROJECT, job.rel),
            at: Number(job.second),
            out: join(PROJECT, job.out),
          })),
        }),
      );
      result = await new Promise((done) => {
        const proc = spawn(process.execPath, [qcCli, "vs", "--batch", manifestPath], {
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        });
        let stdout = "";
        let stderr = "";
        let settled = false;
        const finish = (status, errMsg = "") => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          done({ status, stdout, stderr: errMsg || stderr });
        };
        const timer = setTimeout(
          () => {
            if (proc.pid) killProcessTree(proc.pid, () => proc.kill());
            else {
              try {
                proc.kill();
              } catch {}
            }
            finish(1, "qc vs timed out");
          },
          Math.max(180_000, jobs.length * 15_000),
        );
        proc.stdout.setEncoding("utf8");
        proc.stderr.setEncoding("utf8");
        proc.stdout.on("data", (d) => {
          stdout += d;
        });
        proc.stderr.on("data", (d) => {
          stderr += d;
        });
        proc.on("error", (err) => finish(1, err.message));
        proc.on("close", (code) => finish(code ?? 1));
      });
    } finally {
      rmSync(manifestDir, { recursive: true, force: true });
    }
    if (result.status === 0) {
      let printed = result.stdout.trimEnd();
      for (const job of jobs) printed = printed.replace(join(PROJECT, job.out), job.out);
      if (printed) log(printed);
    } else {
      log(`ERROR vs: ${(result.stderr || "qc vs failed").trim()}`);
      failed = true;
    }
  }
  const vsHint =
    views && jobs.length > 1
      ? `; contact sheet: bun run sheet ${jobs.map((j) => j.out).join(" ")}`
      : jobs.filter((j) => j.rel.includes("/still_")).length > 1
        ? "; many stills at once: bun run sheet vs --pairs (2-panel REF|OURS) or bun run sheet vs (6 to a picture)"
        : "";
  if (!failed && !chunks && !span)
    log(
      `next: open ${stillsWritten.length > 1 ? "the renders/vs_*.jpg pictures" : `renders/vs_${basename(stillsWritten[0], extname(stillsWritten[0]))}.jpg`} to look (reference | ours | diff)${vsHint}`,
    );
}

if (span && !failed && !spanWritten) {
  console.error("ERROR render finished before writing the requested span");
  failed = true;
}
if (spanWritten && !failed) {
  const [a, b] = cfg.clip.span;
  log(
    `wrote renders/${SPAN_FILE}, heard ${(a / FPS).toFixed(2)}-${((b + 1) / FPS).toFixed(2)} s, whole frames
next: bun run framecheck renders/${SPAN_FILE}; bun run sheet renders/${SPAN_FILE} overview`,
  );
}

if (!failed && chunks) {
  const all = Array.from({ length: chunks }, (_, i) => chunkFile(i));
  const missing = all.flatMap((f, i) => (existsSync(f) ? [] : [i]));
  const folder = `renders/${CHUNKS.slice(RENDERS.length + 1).replaceAll("\\", "/")}`;
  if (missing.length)
    log(
      `not joined into renders/${JOINED}: ${missing.length === 1 ? `chunk ${missing[0]} is` : `chunks ${missing.join(", ")} are`} not in ${folder} (a --chunks run joins the chunks it draws with the ones already there, and a copied or fresh film has none).\nnext: bun run render ${what} --chunks ${missing.join(",")} draws just ${missing.length === 1 ? "that one" : "those"}; bun run render ${what} draws every chunk not current`,
    );
  else {
    writeFileSync(
      join(CHUNKS, "list.txt"),
      all.map((f) => `file '${f.replace(/\\/g, "/")}'`).join("\n"),
    );
    const j = spawnSync(
      "ffmpeg",
      [
        "-v",
        "error",
        "-y",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        join(CHUNKS, "list.txt"),
        "-c",
        "copy",
        "-movflags",
        "+faststart",
        join(RENDERS, JOINED),
      ],
      { stdio: "inherit" },
    );
    const evidence = j.status === 0 ? all.map(readRenderEvidence) : [];
    const current = new Map();
    const old = evidence.flatMap((item, i) => (currentChunk(i, current, item) ? [] : [i]));
    if (old.length)
      log(
        `⚠ ${old.length === 1 ? `chunk ${old[0]} was` : `chunks ${old.join(", ")} were`} drawn before the film's last change and joined as ${old.length === 1 ? "it was" : "they were"}: bun run render ${what} --chunks ${old.join(",")} redraws ${old.length === 1 ? "it" : "them"} (bun run render ${what} redraws every chunk not current)`,
      );
    if (j.status === 0) {
      writeRenderEvidence(join(RENDERS, JOINED), {
        cuts: old.length ? joinedCuts(all, CHUNK) : encodedCuts,
        seenSound: old.length ? null : seenJson,
        pictureChoices,
        assetInputs: Object.assign({}, ...evidence.map((item) => item?.assetInputs)),
        ...(old.length ? { oldChunks: old } : { samples }),
      });
      if (encodedCuts && !old.length)
        writeFileSync(join(RENDERS, "cuts.json"), JSON.stringify(encodedCuts));
      if (seenJson && !old.length) writeFileSync(join(CHUNKS, "seen-sound.json"), seenJson);
      writeCaptions(JOINED);
    }
    log(
      j.status !== 0
        ? `ERROR join failed${j.error ? ` (${j.error.message})` : j.signal ? ` (${j.signal})` : ""}`
        : final
          ? `joined renders/${JOINED} (${W}x${H}, ${samples} sub-frames a frame)\nnext: bun run mix renders/${JOINED} (the soundtrack on it: renders/final.mp4, the file to upload), then bun run framecheck renders/${JOINED}`
          : `joined renders/${JOINED}, picture only${existsSync(join(RENDERS, "draft.mp4")) ? ": renders/draft.mp4 keeps the old picture with its sound until bun run mix renders/" + JOINED : ""}\nnext: bun run mix renders/${JOINED} (builds renders/draft.mp4 for studio:lite), then bun run framecheck (black, flashes, jumps, shimmer, freezes); frames to look at: bun run sheet renders/${JOINED} overview`,
    );
    if (j.status !== 0) failed = true;
  }
}
if (checkFailed && !failed)
  log(
    "next: inspect the written evidence, fix the reported findings, then rerun the failed checks",
  );
else if (failed)
  log(
    `next: fix what the ERROR above says, then run the same render again${cfg.finalPops && !cfg.acceptPops ? " (pops the creator has watched and approved: add --accept-pops)" : ""}`,
  );
failed ||= checkFailed;
await ended({
  say: failed
    ? `Render ${what} failed`
    : `Rendered ${what} in ${((Date.now() - t0) / 1000).toFixed(0)} s${stillsWritten.length ? `: ${stillsWritten.length} picture${stillsWritten.length > 1 ? "s" : ""}` : ""}`,
  level: failed ? "fail" : "ok",
});
if (opt.json && !failed) {
  const [first, last] = cfg.clip.span;
  console.log(
    JSON.stringify({ path: `renders/${SPAN_FILE}`, span: [first / FPS, (last + 1) / FPS] }),
  );
}
process.exit(failed ? 1 : 0);
