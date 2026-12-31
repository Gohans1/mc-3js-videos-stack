import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { SourceMap } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { resolveTextItem } from "film-stage/titles-catalog";

import { compareRenderToReference, resolveSafeRefPath } from "./checks/photometric-diff.ts";
import { FINDING_NAME } from "./checks/pops.mjs";
import { BASIS_URL_PREFIX, basisAssetFile } from "./src/basis-assets.mjs";
import { cues, srt } from "./src/captions.mjs";
import { resolveChrome } from "./src/chrome-path.mjs";
import {
  acquireChromeProfile,
  DEFAULT_GPU_DISK_CACHE_SIZE_KB,
  defaultChromeCacheRoot,
} from "./src/chrome-profile.mjs";
import { createChunkStreamStore, removeDeadStreams } from "./src/chunk-stream.mjs";
import { cliArgs, envTypos, jsonFile, needFilm, numberArg, secondArg } from "./src/cli.mjs";
import { computeCropView, parseCropRect } from "./src/crop.mjs";
import { filmConsole } from "./src/film-console.mjs";
import { heardLength, STUDIO, tailWarning, threeFromOf, voiceMapOf } from "./src/film.mjs";
import {
  chunksOf,
  FINAL_LONG_SIDES,
  isRenderRes,
  ratioOf,
  renderBitrateOf,
  resolveRenderRes,
  sizeOf,
  spanOf,
  stillFrameOf,
} from "./src/frame.ts";
import {
  acquireGpuRenderLock,
  createAsyncVramSampler,
  defaultGpuLockPath,
  formatVramSummary,
  isPidAlive,
  queryFreeVramMb,
  formatWait,
} from "./src/gpu-lock.mjs";
import { openFilmHistory } from "./src/history.mjs";
import { atomicWriteSync, renameWithRetrySync, withFileLockSync } from "./src/safe-fs.mjs";
import {
  changedSources,
  computeRenderBuildInputs,
  DEFAULT_RENDER_CACHE_KEEP,
  hashDirectoryTree,
  sourceStamps,
  holdRenderCacheEntry,
  pruneRenderCache,
  touchRenderCacheEntry,
} from "./src/render-cache.mjs";
import {
  createQuietClock,
  createChromeStderrMonitor,
  decidePostAttemptAction,
  createCpuActivity,
  evaluateWatchdogTick,
  ORDER_CHECK_TIMEOUT_MS,
} from "./src/render-health.mjs";
import { cancelGpuJob, cancelNote, jobDetail, readGpuJobs } from "./src/gpu-queue.mjs";
import { watchOwner } from "./src/owner-watch.mjs";
import { isTransientGpuError, runWithGpuRetries } from "./src/render-retry.mjs";
import { createBakeStore } from "./src/bake-store.mjs";
import { createSpent } from "./src/render-spent.mjs";
import { renderStamp } from "./src/render-stamp.mjs";
import { createStillStore, STILL_RECORDS } from "./src/still-store.mjs";
import { buildPageConfig, pendingWorkFlags } from "./src/render-state.mjs";
import {
  attachChildToKillOnExit,
  attachedChildrenCpuMs,
  killProcessTree,
  killProcessTreeAsync,
} from "./src/kill-process.mjs";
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
import {
  addPiece,
  chunkPieces,
  countFrames,
  draftRecord,
  frameSize,
  patchDraft,
  splicedCuts,
  widenToDraft,
} from "./src/patch-draft.mjs";
import { finalReady, flagsFor, joinWarnings } from "./src/final-ready.mjs";
import { concatSpans, redrawsFor, spanCover, spanFaults } from "./src/join-spans.mjs";
import { staleVideo } from "./src/stale.mjs";
import { CODE_READ, sharedChangeWarning } from "./src/shared-changes.mjs";
import {
  joinedCuts,
  readRenderEvidence,
  renderIdentity,
  reviewFile,
  writeRenderEvidence,
} from "./src/video.mjs";
import { parseViews } from "./src/views.mjs";
import { writeVoiceMap } from "../../scripts/built-words.ts";
import { takeAudios, writeAtomicSync } from "./src/voice-map.mjs";
import { warp } from "./src/warp.mjs";
import { isWarnLine, warningCollapser } from "./src/repeated-warnings.mjs";
import { workspacePackageSources } from "./src/workspace.mjs";

const HELP = `Renders of the film, run inside it: draft stills, the film as video, its captions, the final for upload.
  bun run render all          stills and clip
  bun run render stills       stills only, to renders/still_<s>s.jpg (the last run's stills are cleared first)
  bun run render clip         the film as 30 s H.264 chunks in renders/chunks/, joined into renders/draft_video.mp4
  bun run render captions     renders/draft_video.srt alone, in a second
  bun run render poster --at 12
                              renders/poster_12s.png: one frame as the upload draws it (its size, no strip, 8 sub-frames),
                              lossless; also accepts positional time & path: render poster 12 [out.png] or --out <path>
  bun run render final        the film for upload, only when the creator asks for it (a 30 s chunk at 16 sub-frames took
                              4.5 min on an RTX 2060, against 10 s for a draft one; the GPU fan runs loud meanwhile):
                              1440p (2560x1440 wide, 1440x2560 Shorts), no strip under the picture, full-size AO,
                              8 sub-frames a frame (180-degree shutter motion blur averaged as light), YouTube's H.264
                              (GOP half a second; 16/32/60 Mbps at 30 fps, 24/48/90 Mbps at 60 fps for 1080/1440/2160),
                              chunks in renders/final_chunks/ joined into renders/final_video.mp4.
                              Before encoding it always runs --check pops over the whole film (--chunks too; a --span
                              final: that span and 0.5 s either side), minutes on a long or crowded one; any POP or
                              SLIDE stops it with nothing encoded. Drafts, clips and stills do not run it.
  bun run render clean        remove generated stills/reviews/spans inside renders/ (--stills, --reviews, --spans, --all);
                              --spans also takes what a killed --patch left
  bun run render status       who holds the GPU and who waits, in turn order (pid, film, command, how long, whose),
                              and this film's chunks and videos (--json)
  bun run render cancel <pid> stop a render of this session that holds or waits for the GPU; finished chunks and
                              stills are kept (--force for one of another session, only when the creator asks)
  --accept-pops 0.50:3fa9c1,41.20:08be2d
                            with final, let through the pops check's findings of those names, printed in [..] after each
                            one; a new, changed or grown finding has another name and still stops it. Only the creator
                            may approve; bare, the flag prints the line for the current findings. --check-pops is still accepted and changes nothing.
Every render ends with a time: line (the wait in the GPU queue apart from build, open page, scene, first frame, more
frames of a still run or frames + encode of a clip, checks, close browser, join, and other for what no part claims):
read it before deciding what to make faster.
Every render first names, in a WARN line, the shared packages/ and patches/ files changed since this film's last
render (another session's edit shows up in your picture).
A clip or final run keeps chunks whose film code, settings and served picture files still match, and renders the rest:
after a crash, the same command again picks up where it stopped. The sound timeline is not part of it: after a sound
edit, bun run mix renders/draft_video.mp4 alone puts the new sound on the draft. Chrome is retried (default 1 time,
--retries <n>) on transient WebGL context loss, crash or a short stall (4 minutes without a word while Chrome is idle, 5
before the page's first word), keeping any chunks and stills already written. A stall that would only repeat is not
retried: 30 minutes without a word while Chrome computes, 8 minutes of log lines with nothing saved and Chrome idle, or
a parts-sheet part that freezes the page. A clip or final run ends with its cost: wall ms a camera sample per
stretch between cuts (its median frame), naming one over twice the median of the others and 33 ms (a heavy set to look into).
Builds the film with the studio's own bundler, opens it in headless Chrome on the GPU and writes what the page sends back.
The page's console.log, console.warn and console.error print here (the film's console.log once a distinct line, cut at
2000 characters, 20000 characters in all, then how many lines were dropped; an --entry page prints every line).
Nothing is written outside the film. Options come after the target:
  --at 40,41.5               stills at these heard seconds, or as notes print them: --at 0:40,0:41.5 (repeatable; default 1; omit --at with --check to run checks alone without drawing or clearing existing renders/still_*.jpg; render stills also accepts positional seconds like: bun run render stills 0.8 2.5)
  --keep                     stills only: keep existing renders/still_*.jpg from previous runs instead of clearing them first
  --redraw                   stills, clip or all: draw everything asked again and bake the bounce light again. By default
                             a still or chunk already drawn from the same code, settings and served assets is kept and
                             named, so the same command after a crash draws only what is missing; when all asked stills
                             are current nothing opens or queues (not with --entry, --compare or --lab ref=).
                             Bounce light: stills and draft clips reuse a finished bakeBounceLight when the scene it
                             would see is the same (lights, objects, geometry, materials, textures, renderer) and the
                             code outside src/edit.json and src/timeline/ is unchanged; a scene that cannot be read
                             that way (a render callback, a video) bakes every time and the output says why
  --no-bake                  stills only: skip the bounce light bakes (film-stage bakeBounceLight), often most of the
                             scene build, for a test still of a pose, framing or text. There is no indirect bounce in
                             that picture: judge light and colour on a baked one (not with --false-color or --check lighting or text)
  --list                     with the list of what is going on (draw.describe) over the picture; off, the picture is clean.
                             A draft frame, and a still at any --res, has a strip under the picture: the heard time
                             mm:ss.sss, the shot, and on the right the size it was rendered at (720p; light from 1080p on). The
                             picture is the frame's top at the film's ratio (720x1280 of a 9:16 draft's 720x1352):
                             crop=iw:iw*16/9:0:0 (16:9: iw*9/16); framecheck, reference compare and --ref cut it off
  --chunks 3,4               re-render only those chunks (0-based: 3 is 1:30-2:00) and join them with the ones already there.
                             An encode error names the failing chunk and frame range. Keep the same render flags when retrying.
  --span 40,44               clip or final: just those heard seconds, to renders/span_40-44.mp4 (seconds, not a 30 s chunk:
                             try a move, a transition or a shader fast); the chunks and draft_video.mp4 are left as they are.
  --patch                    clip --span: put the redrawn stretch into renders/draft_video.mp4 (what studio plays after
                             bun run mix), widened to the draft's keyframes (every 2 s). The film's length must not have
                             changed. The chunks stay as they are: the draft records what each stretch of it shows and
                             names the chunks it holds an older picture of. A later --chunks run that does not redraw the
                             patched chunk takes the patch out again. Not with --list, --hide, --isolate, --inspect,
                             --lab or --entry. span_*.mp4 files are left alone.
                             With final, to renders/final_spans/span_40-44.mp4 in a Chrome of its own: for a film whose sets
                             together lose the WebGL context at the final's size. Cut the spans at the shots, join them in order
  --json                     clip --span or stills --check probe:...: write JSON report to stdout; progress goes to stderr.
                             For --span, writes {path, span} (--patch: path is the draft); for probe, writes the probe report object (or {probes}).
  --minutes 8                stop the headless render and its retries after this many minutes on the GPU (0.01-1440, no
                             deadline by default); the wait in the GPU queue does not count. The clock runs while the render queues for the GPU lock, so leave room for another
                             film's render. Already written pictures and
                             chunks are kept. Build and post-processing are separate.
                             The queue itself gives up after 6 h (LIVE_GPU_LOCK_TIMEOUT_MS), or after 30 min without enough free
                             GPU memory. A queued job can wait hours: run it with the tool's own background option (run_in_background) and a long timeout.
                             Under Git Bash a render, queued or running, stops itself once the shell that started it is
                             gone, so never start it with & or nohup (LIVE_RENDER_OUTLIVE=1 for one meant to outlive it);
                             under PowerShell nothing watches: find it with render status, stop it with render cancel.
  --samples 16               temporal shutter samples a frame for stills, clip, final or poster (1-64; stills and clip 1, final and
                             poster 8): more is smoother blur, slower; above 1, a frame whose camera turns fast (a whip) takes more by
                             itself, up to 64. --samples 8 on stills (render all's too) gives a moving moment the final's
                             motion blur at the draft's size; leave stills at 1 to check a pose, a contact or where things are.
                             Draft mode forces apertureSamples = 1 (poster and final run draft = false for true aperture blur);
                             --samples 1 does not turn off post-DOF when cam.json has fstop > 0. Omitting --samples on clip resets to 1
  --res 2160                 final, poster and stills: 1440 (default for final/poster, or live-studio.renderRes), 2160 or 1080
                             lines (the short side). Use --res 1080 for fast/TikTok/Reels renders; inspect at the chosen size.
  --chunk-seconds 30         clip/final: chunk length in seconds (5-120; default 30)
  --join-spans               clip/final: join span_*.mp4 files into draft_video.mp4 / final_video.mp4 (newer spans replace
                             older ones only where no second is lost; older frames over newer ones, or a span drawn before
                             the film's last change: not ready, and the commands that make it ready are printed). A span
                             that is unreadable, holds other seconds than its name says or has another size, frame rate or
                             (clip) --samples than the rest is an error; spans drawn with --hide, --isolate, --list,
                             --inspect, --entry or --lab are left out
  --out <path>               poster only: output image path inside the film (.png or .jpg)
  --hide <csv>               hide named scene objects/labels during render (comma-separated)
  --isolate <csv>            render only these named scene objects/labels (keeping lights and cameras)
  --quiet                    suppress non-error progress and hint lines
  --no-warn                  suppress non-fatal warning lines
  --all                      clean only: also chunks, videos and renders/mix_cache (what mix reuses; the next mix builds it again)
  --inspect px,py,pz,lx,ly,lz,fov[,roll]  every still from this one fixed camera (the studio's free camera; optional 8th roll in radians) instead of the film's
  --views "a:px,py,pz,lx,ly,lz,fov[,roll];b:..."  stills/poster only: batch multiple named cameras in one Chrome boot (repeatable) to
                             renders/view_<name>_<s>s.jpg (.png for poster), keeping existing still_*.jpg and other
                             view_*.jpg; also accepts --views "@views.json" ({ name: [7 or 8 nums] } or [{ name, cam }])
                             Add --with-film to also render the film camera's still_<s>s.jpg / poster_<s>s.png in the same boot.
  --with-film                with --views: also render the film camera's own still/poster in the same Chrome boot
  --crop x,y,w,h             stills/poster only: native-resolution region crop in 0..1 via camera.setViewOffset
  --ref references/ref.mp4   stills/poster only (also pairs with --inspect and --views): each picture beside the reference's frame at the same second (its exact
                             frame index) to renders/vs_<still>.jpg (reference | ours | diff), with luma, saturation and
                             sharpness ours/reference (under 0.6: SOFTER, a blur and not the draft's size when poster
                             says it too); --ref-region x,y,w,h (0..1) measures the subject there as well, with its mean rgb and
                             brightness ours/reference (and isolates subject sharpness from burnt-in reference captions).
                             The reference is filmed with motion blur: on a moving moment give the
                             stills --samples 8 too, or ours reads sharper than it is
  --compare                  stills/poster only: keep previous still in renders/.prev/ and write Before/After diff sheet
  --check "slide:0,108;trace:50,51,0.1"  with stills (the default target) or all, run the film's draw.checks.slide(0, 108) etc. (repeatable: --check a --check b)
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
                             jumps a viewer reads as a teleport (POP; camera cuts and transitions excepted, not a shot
                             row the lens runs straight through; a joint turning 90° between eligible frames counts) and planted soles sliding relative to the surface underfoot
                             (SLIDE). A jump of a skinned joint or a position counts only when the part moves 2% of the
                             picture's height or more (a far body, an eyelid or an empty marker is not listed). Feet: perform() actors and visible skinned people with Mixamo foot bones, and animals
                             whose four paws are named RigLFLegAnkle, hand.L/foot.L or Manus.L/Pes.L; a paw slide is a LOOK line, never a failure.
                             Other rigs and instanced crowds are named NOT WATCHED, never passed as clean: judge those by eye.
                             Requires draw.tools.scene and draw.tools.camera. Does not catch 3+ frame snaps,
                             unregistered prop moves or prop rotation/scale pops (pair with framecheck), or things switching
                             on or off (--check lens names those).
                             A limb, mane or tail jump of a skinned rig without Mixamo-named feet (an animal) is a LOOK
                             line to judge by eye, never a failure; its position jumps still are. A finding whose owner
                             shows no pixel in any sampled frame of it (behind a wall, out of shot) is not counted.
                             Also a LOOK line, never a failure: a person with Mixamo arm bones holding a broken pose for
                             5 frames or more (forearm twisted past 150°, wrist folded past 110°, elbow bent past 160°:
                             real-actor/ik auditArmAnatomy) or a wrist, fingertips or elbow held deep inside a head or chest,
                             their own or another's, with the arm at least 6% of the picture's height; and an upper arm raised
                             past 95° with the arm at least 15% (cheers and waves cross it too).
                             Writes renders/pops.json with each pop's neighbouring steps and fails the run on findings (render/pops.ts).
                             Findings the previous report lacks print as NEW. Intended jumps (a rewind, a time skip): film
                             package.json "live-studio": { "pops": { "ignoreSpans": [[from, to]] } }, in heard seconds; a final still
                             lists them, for the creator to let through with --accept-pops.
  --check lighting, --check lighting:4,16  measure rendered AgX glare/hotspots, milky contrast, crushed blacks,
                             intra-shot lighting jumps, WebGL2 sampler budget, and 3D PointLight surface clearance (<45 cm);
                             writes renders/lighting.json and hotspot stills renders/lighting_<t>s.jpg (render/lighting.ts).
  --check threshold-seam, --check threshold-seam:4,16  test ±10 µm doorway/room-boundary seams across declared portals
                             (with grain and motion blur disabled), writing renders/threshold-seam.json (render/threshold-seam.ts).
  --check clearance, --check clearance:4,16  check static opaque meshes for near-gaps (0.5–5 mm) and clipping (>0.5 mm),
                             writing renders/clearance.json (render/clearance.ts).
  --check pick:540,1500,12.3 what is drawn at that pixel of the frame (x right, y down, as this run's stills count them;
                             or shares 0..1) at heard second 12.3: each thing on the ray down to the first solid one, with
                             its parents, material, instance and where it is; marks the pixel in renders/pick_*.jpg (render/pick.ts)
  --check lens, --check lens:4,16  every frame at 30 fps: surfaces inside camera.near + 5 cm in front of the lens, the
                             lens inside a one-sided closed solid or a person's body, and surfaces that passed through
                             it since the frame before, as the lens or the mesh moved (not across cuts; instances and
                             limbs moving by themselves are not followed). createVatCrowd people and every instance of
                             createForest count. Glass, see-through and depthWrite-less materials, rooms drawn BackSide,
                             clipped holes, hidden parts and mesh.userData.skipClearance are left out, and so is a
                             person's head for the camera that is their eyes (at their eye bones, or riding the head);
                             any other camera in or through a head is reported. alphaTest cut-outs (fences, leaf cards)
                             count as solid and are marked so. Not judged, and named on the "not judged" line: BatchedMesh, vertices a shader
                             moves (checked where they were built; a ShaderMaterial, displacement, morphs, an
                             addMaterialHook hook that wrote the position when compiled and an onBeforeCompile whose
                             source writes it are named; a hooked material never compiled is named as such; no patch is
                             run and a write a raw patch keeps elsewhere is not seen), inside a two-sided closed mesh, and inside a prop built
                             from open meshes. Also warns (WARN appears|vanishes off a cut) when a draw.tools.objects label
                             or an actor goes between not drawn and solid in view from one frame to the next: not on a cut
                             or in a transition, not for a fade, a thing mostly hidden behind another, one stand-in taking
                             another's place, particles, or single instances of a crowd or forest. Writes renders/lens.json and
                             fails the run on findings (checks/lens.ts). A draft clip runs it by itself on every frame it
                             draws, after each chunk, and only warns (WARN lens, --no-lens skips it; chunks kept from
                             an earlier run are not checked again).
  --false-color              stills/poster or --check lighting: render EL Zone false-color exposure map (and lighting_fc_<t>s.jpg)
  --check probe:<t>, --check "probe:<filter>,<t>"  single-frame 3D spatial snapshot at heard second t (all draw.tools.objects,
                             or |-separated case-insensitive names/dot-paths like "probe:dish|elon.head,4" or "probe:*,4" —
                             quote | and * in shell); honors --inspect, logs 1-line summaries (* stops at 100) and writes renders/probe_<t>s.json (render/probe.ts);
                             screen=[x0,y0..x1,y1] in 0..1 of the frame, "past top 0.12": that far beyond the edge, in frames;
                             with an aperture (fstop > 0) the header says where the lens focuses and each target its blur in px:
                             the lens's own, as a final with shutter.apertureSamples shows it; the DOF post pass (drafts, and finals without it) tops out short of strong blur
  --entry lab/prop.ts        run a page of the film's own instead (it imports "live-studio/lab"); unavailable for final
  --lab view=desk            reaches an --entry page as cfg.lab.view; one --lab per key
  --pops-out <path>          with --check pops or final: write pops JSON to this path instead of renders/pops.json
  --ignore-bones <csv>       stills with --check pops only: ignore bone/part names matching any comma-separated substring (case-insensitive)
  --ignore-actors <csv>      stills with --check pops only: ignore actor/owner names in this comma-separated list (case-insensitive)
  --fresh-cache              use an empty temp Chrome profile instead of the cached GPU shader profile in ~/.cache/mc-films/live-studio-chrome-cache/
  --encoder auto|hw|sw       video encoder preference for clip/final (default auto: tries hw then sw; switches to sw on CONTEXT_LOST retry)
  --fresh-chrome-per-chunk   clip/final: recycle headless Chrome between chunks to avoid GPU driver fragmentation
  --retries 1                retry after transient WebGL context loss or Chrome GPU crash (0-10; default 1)
  --no-gpu-lock              bypass the cross-process GPU render mutex (also LIVE_NO_GPU_LOCK=1)
  --no-lens                  clip: skip the --check lens pass a draft runs by itself over the frames it draws
Examples:
  bun run render stills --at 12,30.5 --list
  bun run render clip --chunks 3
  bun run render clip --span 40,44
  bun run render clip --span 40,44 --patch   then bun run mix renders/draft_video.mp4
  bun run render final        then bun run mix renders/final_video.mp4 puts the soundtrack on it
package.json "live-studio": { "chrome": path } names the headless Chrome (default tools/chrome-headless-shell/...; a git worktree without one takes the main checkout's);
{ "ratio": "9:16" } makes a Shorts film, drafts at 720x1280 (src/frame.ts). Next: bun run framecheck on the clip.
Why each setting, YouTube's spec, what survives its re-encode, how to render faster: bun run skills get core --ref render.`;

const VALUE_FLAGS = {
  "--at": "at",
  "--chunks": "chunks",
  "--chunk-seconds": "chunkSeconds",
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
  "--pops-out": "popsOut",
  "--ignore-bones": "ignoreBones",
  "--ignore-actors": "ignoreActors",
  "--hide": "hide",
  "--isolate": "isolate",
  "--out": "out",
  "--retries": "retries",
  "--encoder": "encoder",
};
const SWITCHES = {
  "--list": "list",
  "--compare": "compare",
  "--fresh-cache": "freshCache",
  "--force": "force",
  "--fresh-chrome-per-chunk": "freshChromePerChunk",
  "--keep": "keep",
  "--redraw": "redraw",
  "--json": "json",
  "--check-pops": "checkPops",
  "--false-color": "falseColor",
  "--no-gpu-lock": "noGpuLock",
  "--no-lens": "noLens",
  "--with-film": "withFilm",
  "--no-bake": "noBake",
  "--join-spans": "joinSpans",
  "--patch": "patch",
  "--quiet": "quiet",
  "--no-warn": "noWarn",
  "--stills": "cleanStills",
  "--reviews": "cleanReviews",
  "--spans": "cleanSpans",
  "--all": "cleanAll",
};
const OPTIONAL_VALUE_FLAGS = { "--accept-pops": "acceptPops" };
const REPEAT_JOIN = { "--at": ",", "--check": ";", "--hide": ",", "--isolate": "," };
const TARGETS = ["stills", "clip", "captions", "all", "final", "poster", "clean", "status", "cancel"];
const POSITIONAL_TIME_RE =
  /^(?:\d+:[0-5]?\d(?:\.\d+)?|\d*\.?\d+s?)(?:,(?:\d+:[0-5]?\d(?:\.\d+)?|\d*\.?\d+s?))*$/;
if (process.argv.slice(2).some((a) => a === "--timeout" || a.startsWith("--timeout="))) {
  console.error("unknown option --timeout: use --minutes <n> (0.01-1440) to set a render deadline");
  process.exit(2);
}
const rawArgs = cliArgs(
  HELP,
  [
    ...Object.keys(SWITCHES),
    ...Object.keys(VALUE_FLAGS).map((f) => `${f} <value>`),
    ...Object.keys(OPTIONAL_VALUE_FLAGS).map((f) => `${f} [value]`),
    "--lab <key=value>",
  ],
  Infinity,
);
const positional = [];
const opt = { lab: {} };
for (let i = 0; i < rawArgs.length; i++) {
  const a = rawArgs[i];
  if (!a.startsWith("-")) positional.push(a);
  else if (SWITCHES[a]) opt[SWITCHES[a]] = true;
  else if (OPTIONAL_VALUE_FLAGS[a])
    opt[OPTIONAL_VALUE_FLAGS[a]] = /^\d/.test(rawArgs[i + 1] ?? "") ? rawArgs[++i] : true;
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
const what = positional[0] ?? (opt.check ? "stills" : undefined);
const extraWords = positional.slice(1);
const cancelPid = what === "cancel" && extraWords.length === 1 ? Number(extraWords[0]) : null;
if (what === "cancel") {
  if (!Number.isInteger(cancelPid) || cancelPid <= 0) {
    console.error("render cancel takes one pid: bun run render cancel <pid> (bun run render status lists them)");
    process.exit(2);
  }
} else if (extraWords.length) {
  if (
    what === "stills" &&
    opt.at === undefined &&
    extraWords.every((w) => POSITIONAL_TIME_RE.test(w))
  ) {
    opt.at = extraWords.join(",");
  } else if (
    what === "poster" &&
    opt.at === undefined &&
    POSITIONAL_TIME_RE.test(extraWords[0]) &&
    extraWords.length <= 2
  ) {
    opt.at = extraWords[0];
    if (extraWords.length === 2) {
      if (opt.out !== undefined) {
        console.error("--out is given twice: pass either positional <out> or --out <path>");
        process.exit(2);
      }
      opt.out = extraWords[1];
    }
  } else {
    console.error(`one word too many: ${extraWords[0]} (it takes 1 word; --help for everything)`);
    process.exit(2);
  }
}
const rawLog = opt.json ? console.error : console.log;
const log = (m) => {
  if (opt.quiet) return;
  if (opt.noWarn && isWarnLine(m)) return;
  rawLog(m);
};
const warnLog = (m) => {
  if (opt.quiet || opt.noWarn) return;
  console.error(m);
};
const fromPage = warningCollapser(log);
process.on("exit", () => fromPage.flush());
const checkNames = (opt.check ?? "").split(";").map((c) => c.trim().split(":")[0].trim());
const hasProbeCheckArg = checkNames.includes("probe");
if (
  opt.json &&
  !(
    (what === "clip" && (opt.span || opt.joinSpans)) ||
    (what === "final" && opt.joinSpans) ||
    (what === "stills" && hasProbeCheckArg) ||
    what === "status" ||
    what === "clean"
  )
) {
  console.error(
    "--json is for render clip --span, render clip/final --join-spans, render stills --check probe:..., render status, or render clean",
  );
  process.exit(2);
}
const compare = Boolean(opt.compare);
const freshCache = Boolean(opt.freshCache);
envTypos([
  "LIVE_PROJECT",
  "LIVE_GPU_LOCK",
  "LIVE_NO_GPU_LOCK",
  "LIVE_GPU_MIN_FREE_VRAM_MB",
  "LIVE_GPU_LOCK_TIMEOUT_MS",
  "LIVE_RENDER_OUTLIVE",
  "LIVE_CHROME_SWIFTSHADER",
  "LIVE_CHROME_CACHE_DIR",
]);
if (!TARGETS.includes(what)) {
  const near = what && TARGETS.find((t) => t.startsWith(what.slice(0, 3).toLowerCase()));
  console.error(
    `${what ? `unknown target ${what}${near ? ` (did you mean ${near}?)` : ""}` : `which render?${opt.at ? " (--at goes with stills)" : ""}`}: bun run render stills (seconds), clip (minutes), captions, all, final (the upload) or poster (one frame at its size; --help for everything)`,
  );
  process.exit(2);
}
const video = what === "clip" || what === "all" || what === "final";
const ownPicture = !(
  opt.list || opt.hide !== undefined || opt.isolate !== undefined || opt.inspect || opt.entry ||
  Object.keys(opt.lab).length
);
const final = what === "final";
const full = final || what === "poster";
const allowRes = full || what === "stills";
const cleanFlags = Boolean(opt.cleanStills || opt.cleanReviews || opt.cleanSpans || opt.cleanAll);
const popFlag = opt.checkPops ? "--check-pops" : opt.acceptPops ? "--accept-pops" : null;
const popFlagError = what !== "final" && popFlag ? `${popFlag} is for render final` : null;
const misplaced =
  what !== "cancel" && opt.force
    ? "--force is for render cancel"
    : what !== "clean" && cleanFlags
    ? "--stills/--reviews/--spans/--all are for render clean"
    : !video && opt.chunks
      ? "--chunks is for render clip or final"
      : !video && opt.chunkSeconds !== undefined
        ? "--chunk-seconds is for render clip, all or final"
        : what !== "clip" && !final && opt.span
          ? "--span is for render clip or final"
          : what !== "clip" && !final && opt.joinSpans
            ? "--join-spans is for render clip or final"
            : opt.joinSpans && (opt.span || opt.chunks)
              ? "--join-spans cannot be combined with --span or --chunks"
              : opt.span && opt.chunks
                ? "--span and --chunks each pick what to draw: one at a time"
                : opt.patch && !(what === "clip" && opt.span)
                  ? "--patch goes with render clip --span"
                : opt.patch && !ownPicture
                  ? "--patch puts the film's own picture into the draft: not with --list, --hide, --isolate, --inspect, --lab or --entry"
                : (what === "clip" || what === "final") && opt.at
                  ? "--at is for render stills or poster"
                  : !allowRes && opt.res
                    ? "--res is for render final, poster or stills"
                    : what !== "poster" && opt.out !== undefined
                      ? "--out is for render poster"
                      : opt.out !== undefined && opt.views !== undefined
                        ? "--out cannot be combined with --views"
                        : opt.withFilm && opt.views === undefined
                          ? "--with-film goes with --views"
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
                                      : Object.keys(opt.lab).some((k) => k !== "ref") && !opt.entry
                                        ? "--lab reaches only an --entry page (cfg.lab.<key>): bun run render stills --entry lab/prop.ts --lab view=desk"
                                        : opt.lab.ref !== undefined && !["stills", "poster"].includes(what)
                                          ? "--lab ref=<file> goes with render stills or poster"
                                        : (video || what === "captions") && compare
                                          ? "--compare is for render stills or poster"
                                          : (video || what === "captions") && opt.falseColor
                                            ? "--false-color is for render stills or poster"
                                            : opt.noBake && (what !== "stills" || opt.entry)
                                              ? "--no-bake is for render stills of the film's own scene"
                                            : opt.noBake && (opt.falseColor || checkNames.some((c) => c === "lighting" || c === "text"))
                                              ? `--no-bake leaves out the bounce light, which ${opt.falseColor ? "--false-color maps" : `--check ${checkNames.includes("lighting") ? "lighting" : "text"} is measured under`}: drop one of the two`
                                            : what !== "stills" && opt.keep
                                              ? "--keep is for render stills"
                                            : opt.redraw && !["stills", "clip", "all"].includes(what)
                                              ? "--redraw is for render stills, clip or all; a final always bakes and draws what changed"
                                              : what !== "stills" && what !== "final" && opt.popsOut !== undefined
                                                ? "--pops-out is for render stills or final"
                                                : what !== "stills" && opt.ignoreBones !== undefined
                                                  ? "--ignore-bones is for render stills; final takes --accept-pops <names>"
                                                  : what !== "stills" && opt.ignoreActors !== undefined
                                                    ? "--ignore-actors is for render stills; final takes --accept-pops <names>"
                                                    : !video && opt.encoder !== undefined
                                                      ? "--encoder is for render clip, all or final"
                                                      : !video && opt.freshChromePerChunk
                                                        ? "--fresh-chrome-per-chunk is for render clip, all or final"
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
                                                              retries: "--retries",
                                                              encoder: "--encoder",
                                                              freshChromePerChunk: "--fresh-chrome-per-chunk",
                                                              popsOut: "--pops-out",
                                                              ignoreBones: "--ignore-bones",
                                                              ignoreActors: "--ignore-actors",
                                                              hide: "--hide",
                                                              isolate: "--isolate",
                                                              chunkSeconds: "--chunk-seconds",
                                                              joinSpans: "--join-spans",
                                                              out: "--out",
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
const requestedEncoder = opt.encoder ?? "auto";
if (!["auto", "hw", "sw"].includes(requestedEncoder)) {
  console.error(`--encoder must be auto, hw or sw, got ${JSON.stringify(opt.encoder)}`);
  process.exit(2);
}
const deadlineMinutes =
  opt.minutes === undefined ? null : numberArg("--minutes", opt.minutes, { min: 0.01, max: 1440 });
const maxRetries =
  opt.retries === undefined ? 1 : numberArg("--retries", opt.retries, { min: 0, max: 10, int: true });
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
    `--entry ${opt.entry} is no file in the film (${lab.length ? `its pages: ${lab.map((f) => `lab/${f}`).join(", ")}` : "it has no lab/ pages yet"}); without --entry it renders the film itself${lab.includes("piece.ts") ? "" : "; to look at one set piece built in code, copy ../../templates/real-film/lab/piece.ts to lab/"}`,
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
const parseCsvOption = (raw) =>
  String(raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
const ignoreBones = opt.ignoreBones !== undefined ? parseCsvOption(opt.ignoreBones) : [];
const ignoreActors = opt.ignoreActors !== undefined ? parseCsvOption(opt.ignoreActors) : [];
const hideList = opt.hide !== undefined ? parseCsvOption(opt.hide) : [];
const isolateList = opt.isolate !== undefined ? parseCsvOption(opt.isolate) : [];
const popsOutPath = opt.popsOut !== undefined ? resolve(PROJECT, opt.popsOut) : null;
if (popsOutPath !== null) {
  const rel = relative(PROJECT, popsOutPath);
  if (
    !opt.popsOut.trim() ||
    !rel ||
    rel === ".." ||
    rel.startsWith("../") ||
    rel.startsWith("..\\") ||
    isAbsolute(rel)
  ) {
    console.error("--pops-out must stay inside the film directory");
    process.exit(2);
  }
}
const popsOutRel = popsOutPath
  ? relative(PROJECT, popsOutPath).replaceAll("\\", "/")
  : "renders/pops.json";
const ignoreSpans =
  readJson(join(PROJECT, "package.json"), {})["live-studio"]?.pops?.ignoreSpans ?? [];
if (
  !Array.isArray(ignoreSpans) ||
  !ignoreSpans.every((s) => Array.isArray(s) && s.length === 2 && s[0] < s[1])
) {
  console.error(
    'package.json "live-studio".pops.ignoreSpans must be [[from, to], ...] in heard seconds, from before to',
  );
  process.exit(2);
}
const hasPopsOverrides = Boolean(
  popsOutPath || ignoreBones.length || ignoreActors.length || ignoreSpans.length,
);
const CHUNK =
  opt.chunkSeconds === undefined
    ? 30
    : numberArg("--chunk-seconds", opt.chunkSeconds, { min: 5, max: 120, int: true });
const RENDERS = join(PROJECT, "renders"),
  CHUNKS = join(RENDERS, what === "final" ? "final_chunks" : "chunks"),
  JOINED = what === "final" ? "final_video.mp4" : "draft_video.mp4";
let OUT = "";

const writeCaptions = (video = "draft_video.mp4") => {
  const name = video.replace(/\.mp4$/, ".srt");
  const map = voiceMapOf(PROJECT),
    edit = join(PROJECT, "src/edit.json");
  if (!existsSync(map)) writeVoiceMap(PROJECT, map);
  if (!existsSync(map)) {
    log(
      takeAudios(PROJECT).length
        ? "no captions: the takes edit.json lists are not what the film's sound was made from, so they may not say what it says (bun run voice:assemble makes them match)"
        : "no captions: edit.json lists voice lines but voice/takes has no take to read their words from",
    );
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
if (what === "clean") {
  const wantAll = Boolean(opt.cleanAll);
  const explicit = Boolean(opt.cleanStills || opt.cleanReviews || opt.cleanSpans || opt.cleanAll);
  const wantStills = wantAll || Boolean(opt.cleanStills) || !explicit;
  const wantReviews = wantAll || Boolean(opt.cleanReviews) || !explicit;
  const wantSpans = wantAll || Boolean(opt.cleanSpans);
  const rendersRoot = resolve(RENDERS);
  const removed = [];
  let bytes = 0;
  const sizeOfEntry = (p) => {
    try {
      const st = statSync(p);
      if (st.isFile()) return st.size;
      if (st.isDirectory()) {
        let sum = 0;
        for (const e of readdirSync(p, { withFileTypes: true })) {
          sum += sizeOfEntry(join(p, e.name));
        }
        return sum;
      }
    } catch {}
    return 0;
  };
  const removeInsideRenders = (targetPath) => {
    const abs = resolve(targetPath);
    const rel = relative(rendersRoot, abs);
    if (!rel || rel === ".." || rel.startsWith("../") || rel.startsWith("..\\") || isAbsolute(rel)) {
      return;
    }
    if (!existsSync(abs)) return;
    bytes += sizeOfEntry(abs);
    rmSync(abs, { recursive: true, force: true });
    removed.push(`renders/${rel.replaceAll("\\", "/")}`);
  };
  if (existsSync(rendersRoot)) {
    for (const e of readdirSync(rendersRoot, { withFileTypes: true })) {
      const name = e.name;
      const p = join(rendersRoot, name);
      const patching = Number(/^\.patch-(\d+)[-.]/.exec(name)?.[1]);
      if (patching && isPidAlive(patching)) continue;
      if (wantStills) {
        if (
          e.isFile() &&
          /^(?:still_|view_|vs_|compare_|text_|poster_|pick_|threshold_seam_).*\.(?:jpg|jpeg|png)$/i.test(name)
        ) {
          removeInsideRenders(p);
          continue;
        }
        if (e.isDirectory() && (name === ".prev" || name === STILL_RECORDS)) {
          removeInsideRenders(p);
          continue;
        }
      }
      if (wantReviews) {
        if (
          e.isFile() &&
          (/\.review\.json$/i.test(name) ||
            /^probe_.*\.json$/i.test(name) ||
            name === "pops.json" ||
            name === "order.json" ||
            name === "lighting.json" ||
            name === "threshold-seam.json" ||
            name === "clearance.json" ||
            name === "lens.json" ||
            /\.ref-diff\.json$/i.test(name))
        ) {
          removeInsideRenders(p);
          continue;
        }
        if (e.isDirectory() && name.startsWith("framecheck_")) {
          removeInsideRenders(p);
          continue;
        }
      }
      if (wantSpans) {
        if (e.isFile() && /^span_.*\.(?:mp4|review\.json|tmp)$/i.test(name)) {
          removeInsideRenders(p);
          continue;
        }
        if (
          name.startsWith(".patch-") ||
          (e.isDirectory() && name === "final_spans")
        ) {
          removeInsideRenders(p);
          continue;
        }
      }
      if (wantAll) {
        if (e.isDirectory() && ["chunks", "final_chunks", "mix_cache"].includes(name)) {
          removeInsideRenders(p);
          continue;
        }
        if (
          e.isFile() &&
          (/^(?:draft_video|final_video|draft|final)\.mp4$/i.test(name) ||
            /\.srt$/i.test(name) ||
            name === "cuts.json")
        ) {
          removeInsideRenders(p);
          continue;
        }
      }
    }
    if (wantReviews && !wantAll) {
      for (const sub of ["chunks", "final_chunks", "final_spans"]) {
        const subDir = join(rendersRoot, sub);
        if (!existsSync(subDir)) continue;
        for (const e of readdirSync(subDir, { withFileTypes: true })) {
          if (e.isFile() && /\.review\.json$/i.test(e.name)) {
            removeInsideRenders(join(subDir, e.name));
          }
        }
      }
    }
  }
  if (opt.json) {
    console.log(JSON.stringify({ ok: true, removed, bytes }));
  } else {
    log(
      removed.length
        ? `cleaned ${removed.length} item${removed.length === 1 ? "" : "s"} in renders/ (${(bytes / (1024 * 1024)).toFixed(1)} MB)`
        : "nothing to clean in renders/",
    );
  }
  process.exit(0);
}
if (what === "cancel") {
  const { code, message } = cancelGpuJob(defaultGpuLockPath(), cancelPid, { force: Boolean(opt.force) });
  (code ? console.error : console.log)(message);
  process.exit(code);
}
if (what === "status") {
  const lockPath = defaultGpuLockPath();
  let lock = null;
  if (existsSync(lockPath)) {
    try {
      const parsed = JSON.parse(readFileSync(lockPath, "utf8"));
      lock = {
        pid: parsed?.pid ?? null,
        film: parsed?.film ?? null,
        what: parsed?.what ?? null,
        startedAt: parsed?.startedAt ?? null,
        heartbeatAt: parsed?.heartbeatAt ?? null,
        alive: Number.isInteger(parsed?.pid) ? isPidAlive(parsed.pid) : false,
      };
    } catch {
      lock = { malformed: true };
    }
  }
  const jobs = readGpuJobs(lockPath);
  const waiting = jobs.filter((job) => job.state === "waiting");
  const queued = waiting.length;
  const inspectChunks = (sub) => {
    const dir = join(RENDERS, sub);
    if (!existsSync(dir)) return { chunks: 0, stamped: 0 };
    const mp4s = readdirSync(dir).filter((f) => /^c\d+\.mp4$/i.test(f));
    let stamped = 0;
    try {
      stamped = Object.keys(JSON.parse(readFileSync(join(dir, "stamps.json"), "utf8"))).length;
    } catch {}
    return { chunks: mp4s.length, stamped };
  };
  const inspectVideo = (name) => {
    const p = join(RENDERS, name);
    const st = statSync(p, { throwIfNoEntry: false });
    if (!st?.isFile()) return null;
    return { file: `renders/${name}`, bytes: st.size, mtime: new Date(st.mtimeMs).toISOString() };
  };
  const draftChunks = inspectChunks("chunks");
  const finalChunks = inspectChunks("final_chunks");
  const videos = ["draft_video.mp4", "draft.mp4", "final_video.mp4", "final.mp4"]
    .map(inspectVideo)
    .filter(Boolean);
  const statusData = {
    film: basename(PROJECT),
    gpuLock: lock,
    gpuQueue: queued,
    jobs,
    draftChunks,
    finalChunks,
    videos,
  };
  if (opt.json) {
    console.log(JSON.stringify(statusData, null, 2));
  } else {
    const holding = jobs.find((job) => job.state === "holding");
    const lockLine = !lock
      ? "gpu lock: free"
      : lock.malformed
        ? "gpu lock: malformed"
        : `gpu lock: ${lock.alive ? "held" : "stale"} by pid ${lock.pid} (${lock.film ?? "?"} ${lock.what ?? "?"})${holding ? jobDetail(holding) : ""}`;
    log(queued > 0 ? `${lockLine} (${queued} queued)` : lockLine);
    for (const [index, job] of waiting.entries())
      log(`  ${index + 1}. pid ${job.pid} (${job.film ?? "?"} ${job.what ?? "?"})${jobDetail(job)}`);
    const mine = jobs.filter((job) => job.owner === "this session").map((job) => job.pid);
    if (mine.length)
      log(`only to drop a render you no longer need: bun run render cancel ${mine[0]}${mine.length > 1 ? ` (yours: ${mine.join(", ")})` : ""}`);
    log(
      `chunks: draft ${draftChunks.chunks} (${draftChunks.stamped} stamped), final ${finalChunks.chunks} (${finalChunks.stamped} stamped)`,
    );
    if (videos.length) {
      for (const v of videos) {
        log(`video: ${v.file} (${(v.bytes / (1024 * 1024)).toFixed(1)} MB)`);
      }
    } else {
      log("videos: none in renders/");
    }
  }
  process.exit(0);
}
const pkg = readJson(join(PROJECT, "package.json"), {});
const FPS = pkg["live-studio"]?.renderFps ?? 30;
if (![30, 60].includes(FPS)) {
  console.error("live-studio.renderFps must be 30 or 60");
  process.exit(2);
}
const CONFIG_RES = pkg["live-studio"]?.renderRes;
if (CONFIG_RES !== undefined && ![1080, 1440, 2160].includes(CONFIG_RES)) {
  console.error("live-studio.renderRes must be 1080, 1440 or 2160");
  process.exit(2);
}
const samples = opt.samples
  ? numberArg("--samples", opt.samples, { min: 1, max: 64, int: true })
  : full
    ? 8
    : 1;
const res = resolveRenderRes(opt.res, CONFIG_RES);
if ((full || opt.res !== undefined) && !isRenderRes(res)) {
  console.error(`--res is 1440 (the default), 2160 or 1080, got ${JSON.stringify(opt.res)}`);
  process.exit(2);
}
const thisRun = { res: Number(res), samples };
const drawnAs = (to = thisRun) =>
  `${flagsFor(to, thisRun, opt)}${opt.acceptPops ? " --accept-pops" : ""}`;
const ends = heardLength(PROJECT, pkg["live-studio"] ?? {});
const lastFrame = ends ? chunksOf(ends.layers, CHUNK, FPS).at(-1)[1] : Infinity;
if (opt.joinSpans) {
  const spanDir = final ? join(RENDERS, "final_spans") : RENDERS;
  const found = existsSync(spanDir)
    ? readdirSync(spanDir)
        .map((name) => {
          const m = /^span_(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)\.mp4$/.exec(name);
          if (!m) return null;
          const path = join(spanDir, name);
          return { name, path, start: Number(m[1]), end: Number(m[2]), made: statSync(path).mtimeMs };
        })
        .filter(Boolean)
    : [];
  const otherPicture = found.filter((s) => readRenderEvidence(s.path)?.otherPicture);
  const joinable = found.filter((s) => !otherPicture.includes(s));
  const total = ends ? lastFrame + 1 : 0;
  const cover = spanCover(joinable, FPS, total);
  const { used: spanFiles, missing, overruled } = cover;
  const inside = cover.leftOut.filter((s) => s.why === "inside");
  const whyLeftOut = {
    past: () => `runs past the film's end (${ends.layers.toFixed(2)} s)`,
    replaced: () => "newer spans draw all its seconds",
    inside: (s) => `is newer than ${s.host.name} and lies inside it, and a join cannot cut a file's start`,
    picture: () => "was drawn with --hide, --isolate, --list, --inspect, --entry or --lab",
  };
  const leftOut = [...cover.leftOut, ...otherPicture.map((s) => ({ ...s, why: "picture" }))].map(
    (s) => ({ ...s, reason: whyLeftOut[s.why](s) }),
  );
  const shown = (path) => relative(PROJECT, path).replaceAll("\\", "/");
  const heardOf = (list) => list.map(([a, b]) => `${a}-${b}`).join(", ");
  if (!spanFiles.length) {
    console.error(
      leftOut.length
        ? `ERROR none of the span_*.mp4 in ${shown(spanDir)} can be joined: ${leftOut.map((s) => `${s.name} ${s.reason}`).join("; ")}`
        : `ERROR no span_*.mp4 files found in ${shown(spanDir)}`,
    );
    process.exit(1);
  }
  const faults = spanFaults(spanFiles, FPS, { sameLook: !final });
  if (faults.length) {
    console.error(
      `ERROR join-spans: these spans cannot be joined (nothing was joined)\n${faults.map((line) => `  ${line}`).join("\n")}\nrender the odd stretches again with --span, or delete a span you do not want in the cut`,
    );
    process.exit(1);
  }
  mkdirSync(RENDERS, { recursive: true });
  const joinedPath = join(RENDERS, JOINED);
  const spanEvidence = spanFiles.map((s) => readRenderEvidence(s.path));
  const changed = spanFiles.map((s) => staleVideo(PROJECT, s.path)?.file);
  const sizes = final ? spanFiles.map((s) => frameSize(s.path)) : [];
  const ready = final
    ? finalReady(
        spanFiles.map((_, i) => ({
          samples: spanEvidence[i]?.samples,
          res: Math.min(...sizes[i]),
          old: Boolean(changed[i]),
        })),
        thisRun,
      )
    : null;
  const stale = ready?.stale ?? spanFiles.flatMap((_, i) => (changed[i] ? [i] : []));
  const redo = ready?.redo ?? stale;
  const names = (list) => list.map((i) => spanFiles[i].name);
  const flags = drawnAs(ready ?? thisRun);
  const commands = (list) =>
    [
      ...redrawsFor(joinable, FPS, total, [
        ...list.map((i) => [spanFiles[i].start, spanFiles[i].end]),
        ...missing,
      ]).map((span) => `bun run render ${what}${flags} --span ${span.join(",")}`),
      `bun run render ${what}${flags} --join-spans`,
    ].join("\n");
  const newerDropped = overruled.length + inside.length > 0;
  const notReady = redo.length || missing.length || newerDropped
    ? {
        redraw: commands(redo),
        ...(missing.length && { missing: heardOf(missing) }),
        ...(stale.length && { staleSpans: { since: changed[stale[0]], names: names(stale) } }),
        otherSpans: names(redo.filter((i) => !stale.includes(i))),
      }
    : null;
  const keepOld = (missing.length > 0 || newerDropped) && existsSync(joinedPath);
  if (!keepOld) {
    try {
      concatSpans(spanFiles, joinedPath);
    } catch (error) {
      console.error(`ERROR ${error.message}`);
      process.exit(1);
    }
    const drawnAt = Math.min(...spanFiles.map((s) => s.made)) / 1000;
    utimesSync(joinedPath, drawnAt, drawnAt);
    const combined = (key) =>
      [
        ...new Set(
          spanEvidence
            .flatMap((ev) => (Array.isArray(ev?.[key]) ? ev[key] : []))
            .filter((v) => typeof v === "number"),
        ),
      ].sort((a, b) => a - b);
    const combinedCuts = combined("cuts");
    const firstEv = spanEvidence.find(Boolean) ?? {};
    const codeReads = spanEvidence.map((item) => item?.codeReadAt);
    writeRenderEvidence(joinedPath, {
      cuts: combinedCuts.length ? combinedCuts : (firstEv.cuts ?? null),
      runsOn: combined("runsOn"),
      seenSound: firstEv.seenSound ?? null,
      pictureChoices: firstEv.pictureChoices,
      assetInputs: Object.assign({}, ...spanEvidence.map((item) => item?.assetInputs)),
      samples: firstEv.samples,
      ...(codeReads.every(Boolean) && { codeReadAt: Math.min(...codeReads) }),
      ...(notReady && { ...notReady, samples: undefined }),
      again: commands(spanFiles.map((_, i) => i)),
    });
    if (combinedCuts.length) writeFileSync(join(RENDERS, "cuts.json"), JSON.stringify(combinedCuts));
    writeCaptions(JOINED);
  }
  joinWarnings(
    { ...ready, stale },
    {
      named: (list) => names(list).join(", "),
      since: (list) => ` (${changed[list[0]]})`,
      size: (i) => sizes[i].join("x"),
      samples: (i) => spanEvidence[i]?.samples ?? "an unrecorded number of",
      runSamples: samples,
    },
  ).forEach((line) => log(line));
  for (const s of leftOut) log(`${s.why === "replaced" ? "" : "⚠ "}${s.name} is left out: it ${s.reason}`);
  for (const s of overruled)
    log(
      `⚠ ${s.by.name} is newer than ${s.name}, but a join can only cut a file's end, so it would show heard ${s.start}-${s.by.end} s from the older ${s.name}`,
    );
  if (missing.length) log(`⚠ no span draws heard ${heardOf(missing)} s`);
  if (notReady && (missing.length || newerDropped))
    log(`⚠ renders/${JOINED} ${keepOld ? "is left as it was" : "is written as it stands, not ready to use"}`);
  if (!ends)
    log(
      `⚠ src/edit.json has no "end", so this join cannot tell whether seconds are missing after the last span: check the film's end yourself`,
    );
  const mix = `bun run mix renders/${JOINED}`;
  if (opt.json) {
    console.log(
      JSON.stringify({
        ok: true,
        ready: Boolean(ends) && !notReady,
        next: notReady?.redraw ?? mix,
        output: keepOld ? null : `renders/${JOINED}`,
        spans: spanFiles.map((s) => shown(s.path)),
        missing: missing.map((span) => heardOf([span])),
        leftOut: leftOut.map((s) => ({ file: shown(s.path), why: s.reason })),
        stale: stale.map((i) => shown(spanFiles[i].path)),
      }),
    );
  } else {
    if (!keepOld)
      log(`joined ${spanFiles.length} span${spanFiles.length === 1 ? "" : "s"} into renders/${JOINED}`);
    log(
      notReady
        ? `next: run these one line at a time (renders/${JOINED} is not ready until then)\n${notReady.redraw}`
        : `next: ${mix}`,
    );
  }
  process.exit(0);
}
const CHROME = resolveChrome(PROJECT, pkg["live-studio"]?.chrome);
const numbers = (name, value, limits) =>
  value.split(",").map((x, i) => numberArg(`${name} item ${i + 1}`, x.trim(), limits));
const BUILT_IN = [
  "motion",
  "seen",
  "touch",
  "text",
  "order",
  "probe",
  "pick",
  "pops",
  "lighting",
  "threshold-seam",
  "clearance",
  "lens",
];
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
    if (
      ["text", "order", "pops", "lighting", "threshold-seam", "clearance", "lens"].includes(name) ||
      (name === "touch" && args.length !== 3)
    ) {
      if (args.length !== 0 && args.length !== 2) {
        console.error(
          `--check ${c}: ${name} takes nothing (whole film) or <from s>,<to s>${name === "touch" ? " for every actor, or <target>,<from s>,<to s>" : ""}; got ${args.length} values (bun run render --help)`,
        );
        process.exit(2);
      }
      const span = args.map((v, k) => secondArg(`--check ${c}: ${k ? "to" : "from"}`, v));
      return { c, name, args: ["", ...(span.length ? span : [0, Infinity])] };
    }
    if (name === "pick") {
      if (args.length !== 3) {
        console.error(`--check ${c}: pick takes <x>,<y>,<t> (a pixel of the frame, then the heard second)`);
        process.exit(2);
      }
      const pixel = args.slice(0, 2).map((v, k) => numberArg(`--check ${c}: ${"xy"[k]}`, v, { min: 0 }));
      return { c, name, args: [pixel.join(","), secondArg(`--check ${c}: time`, args[2])] };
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
    const pipeHint =
      opt.views.some((s) => String(s).includes("|")) && !/not "\|"/.test(e.message)
        ? ' (separate multiple views with ";" not "|")'
        : "";
    console.error(`--views: ${e.message}${pipeHint}`);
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
let posterOutPath = null;
if (opt.out !== undefined) {
  if (!opt.out.trim()) {
    console.error("--out requires a file path inside the film directory");
    process.exit(2);
  }
  const resolvedOut = resolve(PROJECT, opt.out);
  const relOut = relative(PROJECT, resolvedOut);
  if (
    !relOut ||
    relOut === ".." ||
    relOut.startsWith("../") ||
    relOut.startsWith("..\\") ||
    isAbsolute(relOut)
  ) {
    console.error("--out must stay inside the film directory");
    process.exit(2);
  }
  if (!/\.(png|jpg|jpeg)$/i.test(resolvedOut)) {
    console.error("--out must end with .png, .jpg or .jpeg");
    process.exit(2);
  }
  if (at.length !== 1) {
    console.error("--out requires a single --at timestamp");
    process.exit(2);
  }
  posterOutPath = resolvedOut;
}
if (what === "stills" && opt.samples && (opt.entry || !at.length)) {
  console.error(
    opt.entry
      ? "--samples blurs the film's stills, and an --entry page draws its own pictures (--help for which option goes with which)"
      : "--samples blurs stills, and a --check run without --at draws none: add --at <s> for a still beside it (--help for which option goes with which)",
  );
  process.exit(2);
}
const only = opt.chunks ? numbers("--chunks", opt.chunks, { min: 0, int: true }) : null;
const acceptPops = !opt.acceptPops
  ? null
  : opt.acceptPops === true
    ? []
    : opt.acceptPops.split(",");
const badName = acceptPops?.find((name) => !FINDING_NAME.test(name));
if (badName !== undefined) {
  console.error(
    `--accept-pops takes the names the pops check prints in [..], such as 0.50:3fa9c1, not "${badName}"`,
  );
  process.exit(2);
}
const badSpan = () => {
  console.error(
    `--span takes two heard seconds, the first before the second: --span 40,44 (or --span 0:40,0:44), got ${opt.span}`,
  );
  process.exit(2);
};
const spanItems = opt.span?.split(",");
if (spanItems && spanItems.length !== 2) badSpan();
const span = spanItems?.map((x, i) => secondArg(`--span item ${i + 1}`, x)) ?? null;
if (span && span[0] >= span[1]) badSpan();
let spanFrames = span && spanOf(span, FPS, lastFrame);
if (ends) {
  const past = at.filter((s) => s > ends.layers + 0.05);
  if (past.length) {
    console.error(
      `--at ${past.join(",")} is past the film's end: it runs 0-${ends.layers.toFixed(2)} s heard (bun run at <second> reads the same clock)`,
    );
    process.exit(2);
  }
  for (let i = 0; i < at.length; i++) {
    if (at[i] > ends.layers) at[i] = ends.layers;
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
if (opt.patch) {
  try {
    if (!ends) throw new Error("the film has no length: give src/edit.json an end");
    const wide = widenToDraft(join(RENDERS, JOINED), spanFrames, lastFrame + 1);
    spanFrames = spanOf([wide.first / FPS, (wide.last + 1) / FPS], FPS, lastFrame);
  } catch (error) {
    console.error(`ERROR --patch: ${error.message}`);
    process.exit(1);
  }
}
const SPAN_FILE =
  spanFrames &&
  (opt.patch ? `.patch-${process.pid}.mp4` : `${final ? "final_spans/" : ""}${spanFrames.file}`);
for (const { c, name, args } of CHECKS.filter((x) => BUILT_IN.includes(x.name))) {
  if (name === "probe" || name === "pick") {
    const [, t] = args;
    if (ends && t > ends.layers + 0.05) {
      console.error(
        `--check ${c}: time ${t} is past the film's end: it runs 0-${ends.layers.toFixed(2)} s heard (bun run at <second> reads the same clock)`,
      );
      process.exit(2);
    }
    continue;
  }
  if (
    ["text", "order", "pops", "touch", "lighting", "threshold-seam", "clearance", "lens"].includes(name) &&
    args[2] === Infinity
  )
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
  if (name === "seen" ? from > to : from >= to) {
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
  if (name === "seen" && from === to) {
    if (ends && from >= ends.layers - 1e-4) {
      args[1] = Math.max(0, +(ends.layers - 0.001).toFixed(4));
      args[2] = ends.layers;
    } else {
      args[2] = +(from + 0.001).toFixed(4);
    }
  }
}
const tail = video && tailWarning(PROJECT, pkg["live-studio"] ?? {}, FPS);
if (tail) log(tail);
if (!existsSync(CHROME)) {
  console.error(
    `no headless Chrome at ${CHROME}: run bun run setup:chrome, or set CHROME / package.json "live-studio": { "chrome": "..." }`,
  );
  process.exit(1);
}
if (inspect || views) {
  const filmCamChecks = [
    ...new Set(CHECKS.filter((x) => x.name === "seen" || x.name === "text").map((x) => x.name)),
  ];
  if (filmCamChecks.length) {
    warnLog(
      `warning: --check ${filmCamChecks.join(",")} measures the film's own camera and ignores --inspect/--views`,
    );
  }
}
if (inspect && video && !full && !opt.noLens) {
  warnLog("warning: no --check lens on this draft: --inspect draws the free camera, not the film's");
}
const framedCheck = CHECKS.find((x) => x.name === "probe" || x.name === "pick");
if (views && framedCheck) {
  warnLog(
    `warning: --check ${framedCheck.name} uses the film's own camera under --views (it honors --inspect only)`,
  );
}
const stillsWritten = [];
const preservedThisRun = new Set();
const preservePrev = (fileName, src = join(RENDERS, fileName)) => {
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
  const poster = what === "poster";
  const replacesAll = !poster && at.length && (!views || opt.withFilm);
  if (opt.entry || !(poster || replacesAll)) return;
  if (posterOutPath) {
    if (!existsSync(posterOutPath)) return;
    const shown = relative(PROJECT, posterOutPath).replaceAll("\\", "/");
    if (stillStore.usedSince(relative(RENDERS, posterOutPath), performance.timeOrigin)) {
      log(`left ${shown}, which another run wrote since this one started`);
      return;
    }
    preservePrev(basename(posterOutPath), posterOutPath);
    rmSync(posterOutPath, { force: true });
    log(`moved the old ${shown} to renders/.prev/: a failed run leaves no old one under the same name`);
    return;
  }
  if (!existsSync(RENDERS)) return;
  const asked = new Set(cfg.stills.map((s) => s.name.replace(/\.\w+$/, "")));
  const left = [];
  for (const f of readdirSync(RENDERS)) {
    if (keptStills.has(f)) continue;
    const [, vs, base] = /^(vs_)?(.+)\.(?:jpg|png)$/.exec(f) ?? [];
    if (!base || !(poster ? asked.has(base) : base.startsWith("still_") && f.endsWith(".jpg")))
      continue;
    if (stillStore.usedSince(f, performance.timeOrigin)) {
      left.push(f);
      continue;
    }
    if (!vs) {
      preservePrev(f);
      preservedThisRun.add(f);
    }
    rmSync(join(RENDERS, f), { force: true });
  }
  const moved = [...preservedThisRun];
  const named = (files) => `${files.slice(0, 8).join(", ")}${files.length > 8 ? `, ${files.length - 8} more` : ""}`;
  const spared = left.length
    ? `left ${left.length} that another run wrote or kept since this one started (${named(left)})`
    : "";
  if (!moved.length) {
    if (spared) log(spared);
    return;
  }
  const noun = poster ? "poster" : "still";
  log(
    `moved the last run's ${moved.length === 1 ? noun : `${moved.length} ${noun}s`} to renders/.prev/ (${named(moved)}): ${poster ? "a failed run leaves no old one under the same name" : "renders/ keeps only this run's"}${spared && `; ${spared}`}`,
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
}

const ratio = ratioOf(pkg),
  [W, H] = sizeOf(ratio, full || opt.res !== undefined ? FINAL_LONG_SIDES[res] : 1280);
const filmStills = at.map((s) => ({
  name:
    what === "poster"
      ? posterOutPath && /\.(jpg|jpeg)$/i.test(posterOutPath)
        ? `poster_${s}s.jpg`
        : `poster_${s}s.png`
      : `still_${s}s.jpg`,
  frame: stillFrameOf(s, FPS, lastFrame),
}));
const viewStills = views
  ? views.flatMap((v) =>
      at.map((s) => ({
        name: `view_${v.name}_${s}s.${what === "poster" ? "png" : "jpg"}`,
        frame: stillFrameOf(s, FPS, lastFrame),
        view: v.name,
        cam: v.cam,
      })),
    )
  : [];
const cfg = {
  fps: FPS,
  W,
  H,
  ratio,
  draft: !full,
  quality: 0.9,
  stills: views ? (opt.withFilm ? [...filmStills, ...viewStills] : viewStills) : filmStills,
  stillSamples: samples,
  clip: video
    ? {
        chunk: CHUNK,
        only,
        span: spanFrames && [spanFrames.first, spanFrames.last],
        samples,
        bitrate: renderBitrateOf(final, res, FPS),
        keyFrameInterval: final ? 0.5 : 2,
      }
    : null,
  list: Boolean(opt.list),
  falseColor: Boolean(opt.falseColor),
  inspect,
  crop,
  hide: hideList,
  isolate: isolateList,
  camKeys: CHECKS.some((c) => c.name === "motion")
    ? readJson(
        pkg["live-studio"]?.camTimeline
          ? resolve(PROJECT, pkg["live-studio"].camTimeline)
          : join(PROJECT, "src/timeline/cam.json"),
        null,
      )
    : null,
  checks: CHECKS.map(({ name, args }) => [name, args]),
  noBake: Boolean(opt.noBake),
  finalPops: final,
  draftLens: video && !full && !opt.noLens && !inspect && !CHECKS.some((c) => c.name === "lens"),
  acceptPops,
  ...(hasPopsOverrides
    ? { pops: { out: popsOutRel, ignoreBones, ignoreActors, ignoreSpans: final ? [] : ignoreSpans } }
    : {}),
  popsPrevious:
    CHECKS.some((c) => c.name === "pops") || final
      ? readJson(join(PROJECT, popsOutRel), null)
      : null,
  text: textLines,
  choices: choicesFile ? readJson(choicesFile, {}) : {},
  lab: Object.fromEntries(
    Object.entries(opt.lab).filter(([k]) => k !== "preview_overlay" && k !== "ref"),
  ),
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

const labRefPath = (() => {
  if (opt.lab.ref === undefined) return null;
  if (!opt.lab.ref || opt.lab.ref.includes("\0")) {
    console.error(
      `--lab ref=<file> must point to an existing image file (got ${JSON.stringify(opt.lab.ref)})`,
    );
    process.exit(2);
  }
  const p = resolve(PROJECT, opt.lab.ref);
  if (!statSync(p, { throwIfNoEntry: false })?.isFile()) {
    console.error(
      `--lab ref=<file> must point to an existing image file (got ${JSON.stringify(opt.lab.ref)})`,
    );
    process.exit(2);
  }
  return p;
})();

const entry = opt.entry ? resolve(PROJECT, opt.entry) : join(STUDIO, "render/page.ts");
try {
  const history = openFilmHistory(PROJECT);
  try {
    history.capture(`Before render ${what}`);
  } finally {
    history.close();
  }
} catch (error) {
  console.error(`warning: no history version kept: ${error.message}`);
}
const t0 = Date.now();
const spent = createSpent();
const built = spent.start("build");
let timeTold = false;
const tellTime = () => {
  if (timeTold) return;
  timeTold = true;
  log(
    spent.line({
      total: performance.now(),
      loneStill: what === "stills" && cfg.stills.length === 1 && !cfg.checks.length,
    }),
  );
};
process.on("exit", tellTime);
let launchedAt = 0;
let stopSelf = () => process.exit(143);
const cancelled = cancelNote(defaultGpuLockPath(), process.pid);
rmSync(cancelled, { force: true });
setInterval(() => {
  if (!existsSync(cancelled)) return;
  console.error(`ERROR ${readFileSync(cancelled, "utf8")}`);
  rmSync(cancelled, { force: true });
  stopSelf();
}, 1000).unref();
watchOwner(() => {
  console.error(
    "ERROR the shell that started this render is gone (its task was stopped, or it returned after & or nohup): leaving the GPU; finished chunks and stills are kept\nnext: the same command with the tool's own background option (run_in_background), never & or nohup; LIVE_RENDER_OUTLIVE=1 for a render meant to outlive its shell",
  );
  stopSelf();
});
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
const sharedNote = sharedChangeWarning({
  repo: resolve(STUDIO, "../.."),
  dirs: [...workspacePackageSources(), resolve(STUDIO, "../../patches")],
  files: computeRenderBuildInputs(STUDIO),
  renders: RENDERS,
});
if (sharedNote) log(sharedNote);
const CACHE_ROOT = join(PROJECT, "node_modules/.vite/live-studio-render-cache");
let outIsCached = false;

const sourceSig = (header, skipPaths) => {
  const h = createHash("sha256");
  const threeFrom = threeFromOf(PROJECT);
  h.update(JSON.stringify({ entry, threeFrom, ...header }));
  const pkgFile = join(PROJECT, "package.json");
  if (existsSync(pkgFile)) h.update(readFileSync(pkgFile));
  hashDirectoryTree(h, join(PROJECT, "src"), { hashContents: true, skipPaths });
  if (opt.entry) hashDirectoryTree(h, dirname(entry), { hashContents: true, skipPaths });
  for (const p of computeRenderBuildInputs(STUDIO, { extraEntries: opt.entry ? [entry] : [] })) {
    const st = statSync(p, { throwIfNoEntry: false });
    if (st) h.update(`${p}|${st.size}|${Math.trunc(st.mtimeMs)}\n`);
  }
  for (const dir of workspacePackageSources()) hashDirectoryTree(h, dir);
  const lockfile = resolve(STUDIO, "../../bun.lock");
  if (existsSync(lockfile)) h.update(readFileSync(lockfile));
  hashDirectoryTree(h, resolve(STUDIO, "../../patches"), { hashContents: true });
  return h.digest("hex").slice(0, 24);
};

const timelineData = () => {
  const folder = join(PROJECT, "src", "timeline");
  const declared = [pkg["live-studio"]?.soundTimeline, pkg["live-studio"]?.timingTimeline];
  return [
    join(PROJECT, "src", "edit.json"),
    ...declared.filter(Boolean).map((file) => resolve(PROJECT, file)),
    ...(existsSync(folder) ? readdirSync(folder) : [])
      .filter((name) => name.endsWith(".json"))
      .map((name) => join(folder, name)),
  ];
};

const filmSources = () =>
  sourceStamps({
    contentDirs: [join(PROJECT, "src"), ...(opt.entry ? [dirname(entry)] : [])],
    statDirs: [...workspacePackageSources(), resolve(STUDIO, "../../patches")],
    statFiles: computeRenderBuildInputs(STUDIO, { extraEntries: opt.entry ? [entry] : [] }),
    skipPaths: soundFile ? [soundFile] : null,
  });
const codeReadAt = Date.now();
const builtFrom = { at: new Date().toTimeString().slice(0, 5), files: filmSources() };
const buildSig = sourceSig(
  { seenJson, list: Boolean(cfg.list) },
  soundFile ? [soundFile] : null,
);
const bakeSig = sourceSig({ bake: true }, timelineData());
const cachedOut = join(CACHE_ROOT, buildSig);
const cachedMetaPath = join(cachedOut, ".render-meta.json");
OUT = join(CACHE_ROOT, `.tmp-${buildSig}-${process.pid}`);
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
      touchRenderCacheEntry(cachedOut);
      pruneRenderCache(CACHE_ROOT, { keep: DEFAULT_RENDER_CACHE_KEEP, protect: [buildSig] });
    }
  } catch {}
}

if (!outIsCached) {
  mkdirSync(CACHE_ROOT, { recursive: true });
  rmSync(OUT, { recursive: true, force: true });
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
built();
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

log(
  outIsCached
    ? `build cached (${((Date.now() - t0) / 1000).toFixed(1)}s)`
    : `built in ${((Date.now() - t0) / 1000).toFixed(1)}s`,
);
const filesHash =
  cachedFilesHash ||
  (() => {
    const h = createHash("sha256");
    const walk = (dir) =>
      readdirSync(dir, { withFileTypes: true })
        .toSorted((a, b) => a.name.localeCompare(b.name))
        .forEach((e) => {
          if (e.isDirectory()) walk(join(dir, e.name));
          else if (!e.name.endsWith(".map") && !/^\.(render-meta|in-use-)/.test(e.name))
            h.update(readFileSync(join(dir, e.name)));
        });
    walk(OUT);
    return h.digest("hex");
  })();
if (!outIsCached) {
  try {
    mkdirSync(CACHE_ROOT, { recursive: true });
    if (!existsSync(cachedMetaPath)) {
      writeFileSync(
        join(OUT, ".render-meta.json"),
        JSON.stringify({ sig: buildSig, styles, filesHash }),
      );
      try {
        renameSync(OUT, cachedOut);
        OUT = cachedOut;
        outIsCached = true;
      } catch {
        if (existsSync(join(cachedOut, "page.js"))) {
          rmSync(OUT, { recursive: true, force: true });
          OUT = cachedOut;
          outIsCached = true;
        }
      }
    } else if (existsSync(join(cachedOut, "page.js"))) {
      rmSync(OUT, { recursive: true, force: true });
      OUT = cachedOut;
      outIsCached = true;
    }
    pruneRenderCache(CACHE_ROOT, { keep: DEFAULT_RENDER_CACHE_KEEP, protect: [buildSig] });
  } catch {}
}
if (outIsCached) holdRenderCacheEntry(OUT);
const useSwiftShader = process.env.LIVE_CHROME_SWIFTSHADER === "1";
const stampOf = (clip) =>
  renderStamp(filesHash, cfg, { fps: FPS, entry: opt.entry ?? null, swiftshader: useSwiftShader }, clip);
const stamp = stampOf(cfg.clip);
const filmStamp = stampOf({});
const stillStore = createStillStore(PROJECT, RENDERS);
const bakeStore = createBakeStore(PROJECT);
const stillKeys = new Map(
  what === "stills" && !opt.entry
    ? cfg.stills.map((s) => [
        s.name,
        stampOf({
          still: [s.frame, s.cam ?? null],
          samples: cfg.stillSamples,
          crop: cfg.crop,
          falseColor: cfg.falseColor,
          noBake: cfg.noBake,
          quality: cfg.quality,
        }),
      ])
    : [],
);
const tracksAssets = () => cfg.clip || stillKeys.size;
const resumable = stillKeys.size > 0 && !opt.redraw && !compare && !labRefPath;
const keptStills = new Set();
const currentStills = () => {
  const seen = new Map();
  return cfg.stills.filter((s) => stillStore.isCurrent(s.name, stillKeys.get(s.name), seen)).map((s) => s.name);
};
if (!final && !cfg.checks.length && what !== "poster") {
  const run = span ?? (only && [only[0] * CHUNK, (only[0] + 1) * CHUNK]);
  const filmEnd = ends ? Math.floor(ends.layers * 100) / 100 : Infinity;
  const clamp = (s) => +Math.min(filmEnd, Math.max(0, s)).toFixed(2);
  const second = run ? clamp((run[0] + clamp(run[1])) / 2) : (at[0] ?? 1);
  const [from, to] = (run ?? [second - 1, second + 1]).map(clamp);
  const quoted = (a) => (a.includes('"') ? `'${a}'` : `"${a}"`);
  const again = rawArgs.map((a) => (/^[\w./-]+$/.test(a) ? a : quoted(a))).join(" ");
  log(
    [
      "if needed:",
      ...(opt.entry
        ? [
            `  bun run render ${again}   # this page again; checks and --inspect run on the film only, without --entry`,
          ]
        : [
            `  bun run render stills --at ${second} --inspect "0,2,6,0,1,0,40"   # your own camera px,py,pz,lx,ly,lz,fov; several: --views "a:...;b:..."`,
            `  bun run render stills --check probe:${second}   # names, screen boxes, and the film camera's p, l, fov to start from`,
            `  bun run render stills --check "motion:cam,${from},${to};text"   # speed, on-screen text; seen, touch: bun run render --help`,
            "  bun run render stills --check pops   # teleports, foot sliding: checks the whole film, slow",
            "  bun run render stills --check lens   # camera through walls, seats or people; a draft clip runs it by itself",
            "  bun run framecheck; bun run pace   # encoded picture faults; editorial rhythm",
          ]),
    ].join("\n"),
  );
}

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
  ".mp4": "video/mp4",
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
  if (saved?.frames && saved.frames[0] !== i * CHUNK * FPS) return false;
  return Boolean(saved?.assetInputs && !changedRenderAsset(PROJECT, saved.assetInputs, current));
};
const isOldPiece = (current) => (piece) =>
  piece.stamp !== filmStamp ||
  !piece.assetInputs ||
  Boolean(changedRenderAsset(PROJECT, piece.assetInputs, current));
const sized = opt.chunkSeconds === undefined ? "" : ` --chunk-seconds ${CHUNK}`;
const redrawing = (chunks, to = thisRun) =>
  `bun run render ${what}${drawnAs(to)}${sized} --chunks ${chunks.join(",")}`;
const named = (chunks) => `chunk${chunks.length === 1 ? "" : "s"} ${chunks.join(", ")}`;
const DRAFT_LOCK = { timeoutMs: 10 * 60_000, staleMs: 60 * 60_000 };
const piecesBeforeRecords = (draftRecorded) => {
  if (!draftRecorded?.chunkStamps) return [];
  const items = [];
  for (const [i, joinedStamp] of Object.entries(draftRecorded.chunkStamps)) {
    const file = chunkFile(Number(i));
    const item = readRenderEvidence(file);
    if (item?.chunkStamp !== joinedStamp || statSync(file).mtimeMs > draftRecorded.mtimeMs) break;
    const from = Number(i) * CHUNK * FPS;
    const drawnNow = stampOf({ ...cfg.clip, span: null, samples: item.samples });
    items.push({
      frames: [from, from + countFrames(file)],
      stamp: joinedStamp === drawnNow ? filmStamp : null,
      assetInputs: item.assetInputs,
      samples: item.samples,
    });
  }
  return chunkPieces(items, CHUNK * FPS);
};
const unchangedChunks = () => {
  const current = new Map();
  return Object.keys(stamps)
    .map(Number)
    .filter((i) => currentChunk(i, current));
};
const isRealChrome = resolve(CHROME) !== resolve(process.execPath);
const minFreeVramMb =
  process.env.LIVE_GPU_MIN_FREE_VRAM_MB !== undefined
    ? Number(process.env.LIVE_GPU_MIN_FREE_VRAM_MB) || 0
    : useSwiftShader || !isRealChrome
      ? 0
      : full
        ? 2400
        : 1200;
const INTER_CHUNK_RECYCLE_VRAM_MB = Math.max(1200, minFreeVramMb);

let sceneMemory = null;
const vramSampler = createAsyncVramSampler({
  enabled: !useSwiftShader && isRealChrome,
});

let activeEncoder = requestedEncoder;
let finalPopsDone = false;
let lensSoFar;
const checksDone = new Set();
const stillsDone = new Set();
const requestedStills = new Set((cfg.stills ?? []).map((s) => s.name));
const pageConfig = () =>
  buildPageConfig(cfg, {
    encoder: activeEncoder,
    renderedNow,
    unchanged: opt.redraw ? [] : unchangedChunks(),
    finalPopsDone,
    lensSoFar,
    checksDone,
    stillsDone,
  });
let finish = () => {},
  closing = false,
  failed = false,
  checkFailed = false,
  completedCheckFailed = false,
  attemptCheckFailed = false,
  transientError = null,
  attemptGpuCrash = null,
  recycleRequested = false,
  doneReceived = false,
  deadlineHit = false,
  sigStopped = false,
  currentRetryIndex = 0,
  chunks = null,
  quiet = createQuietClock(),
  pagePhase = "building the scene";
let deadlineAt = null;
let deadlineLogged = false;
const isDeadlineExpired = () =>
  deadlineHit || (deadlineAt !== null && Date.now() >= deadlineAt);
const isRenderStopped = () => sigStopped || isDeadlineExpired();
let encodedCuts = null;
let encodedRunsOn;
let spanWritten = false;
let pictureChoices;
let { orderPending, finalPopsPending } = pendingWorkFlags(pageConfig());
const probeReports = new Map();
const chunkStreams = createChunkStreamStore();
let finished = Promise.resolve();
const close = () => {
  closing = true;
  finish();
};
const canRetryNow = () => !isRenderStopped() && currentRetryIndex < maxRetries;
const abortedReason = () => attemptGpuCrash ?? transientError ?? (failed ? "render failed" : null);
let lastOutput = null,
  lastPageLine = "",
  pageStep = null,
  chromeCpuKnown = false;
const noteAlive = () => {
  quiet.frame();
  gpuLock?.touch?.(quiet.since);
};
const noteOutput = () => {
  noteAlive();
  lastOutput = quiet.since;
};
const commitChunkDone = async (i) => {
  writeRenderEvidence(chunkFile(i), {
    cuts: encodedCuts,
    runsOn: encodedRunsOn,
    seenSound: seenJson,
    pictureChoices,
    assetInputs: Object.fromEntries(assetInputs),
    samples,
    liveStudioConfig: pkg["live-studio"] ?? {},
    chunkStamp: stamp,
    filmStamp,
    frames: [i * CHUNK * FPS, i * CHUNK * FPS + countFrames(chunkFile(i))],
  });
  stamps[i] = stamp;
  atomicWriteSync(stampsFile, JSON.stringify(stamps));
  renderedNow.add(i);
  noteOutput();
  const freeMb = await vramSampler.sampleNow();
  const lowVramRecycle =
    final &&
    !span &&
    typeof freeMb === "number" &&
    freeMb < INTER_CHUNK_RECYCLE_VRAM_MB;
  return Boolean(opt.freshChromePerChunk || lowVramRecycle);
};
const commitSpanDone = () => {
  const output = join(RENDERS, SPAN_FILE);
  writeRenderEvidence(output, {
    cuts: encodedCuts,
    runsOn: encodedRunsOn,
    seenSound: seenJson,
    pictureChoices,
    assetInputs: Object.fromEntries(assetInputs),
    start: spanFrames.first / FPS,
    samples,
    codeReadAt: t0,
    ...(!ownPicture && { otherPicture: { hide: opt.hide, isolate: opt.isolate } }),
    liveStudioConfig: pkg["live-studio"] ?? {},
  });
  spanWritten = true;
  noteOutput();
  vramSampler.trigger(true);
};
const filmLog = filmConsole();
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  idleTimeout: 120,
  maxRequestBodySize: Math.max(
    128 * 1024 ** 2,
    Math.ceil(((cfg.clip?.bitrate ?? 0) * CHUNK * 1.5) / 8),
  ),
  async fetch(req) {
    const openfilm = openFilmResource(req, tracksAssets() ? observeAsset : undefined);
    if (openfilm) return openfilm;
    const parsedUrl = new URL(req.url);
    const url = decodeURIComponent(parsedUrl.pathname);
    if (req.method === "POST") {
      const b = Buffer.from(await req.arrayBuffer());
      if (url === "/log" || url === "/check-log") {
        const m = b.toString();
        if (m.startsWith("ERROR")) {
          if (url === "/check-log") {
            console.error(sourceStack(m));
            attemptCheckFailed = true;
          } else if (isTransientGpuError(m) && canRetryNow()) {
            transientError = sourceStack(m);
            close();
          } else {
            console.error(sourceStack(m));
            ownNext ||= m.includes("\nnext: ");
            failed = true;
            close();
          }
        } else {
          noteAlive();
          lastPageLine = m.slice(0, 160);
          const line = !opt.entry && m.startsWith("[console.log] ") ? filmLog.line(m) : m;
          if (line) fromPage.say(line);
        }
      } else if (url === "/telemetry") {
        try {
          const data = JSON.parse(b.toString("utf8"));
          if (data && typeof data === "object") {
            sceneMemory = { textures: data.textures ?? null, geometries: data.geometries ?? null };
          }
        } catch {}
        vramSampler.trigger(true);
      } else if (url === "/spent") {
        try {
          spent.add(JSON.parse(b.toString("utf8")));
        } catch {}
      } else if (url === "/cuts") {
        const { times, runsOn, variants } = JSON.parse(b.toString());
        encodedCuts = times;
        encodedRunsOn = runsOn;
        if (!cfg.list) {
          const narration = seenJson ? JSON.parse(seenJson).narration : null;
          const ids = new Set(narration ? [narration, ...variants] : variants);
          pictureChoices = Object.fromEntries(
            [...ids].map((id) => [id, cfg.choices?.[id]?.set ?? null]),
          );
        }
      } else if (url.startsWith("/stream-abort/")) {
        chunkStreams.abort(url.slice(14));
      } else if (url === "/bake") {
        try {
          const id = parsedUrl.searchParams.get("id");
          bakeStore.save(bakeSig, id, Object.fromEntries(assetInputs), b);
        } catch (error) {
          log(`WARN this bounce bake was not kept: ${error.message}`);
        }
      } else if (url === "/phase") {
        pagePhase = b.toString();
        quiet.phase();
        lastOutput = quiet.since;
        gpuLock?.touch?.(quiet.since);
      } else if (url === "/step") {
        noteAlive();
        pageStep = JSON.parse(b.toString());
      } else if (url === "/alive") {
        const tag = b.toString();
        if (tag) pagePhase = /^\d+$/.test(tag) ? `drawing, last frame ${tag}` : tag;
        noteOutput();
        vramSampler.trigger(false);
      } else if (
        url.startsWith("/still/") ||
        url.startsWith("/chunk/") ||
        url === "/span" ||
        url === "/stream-start" ||
        url.startsWith("/stream-write/") ||
        url.startsWith("/stream-finish/") ||
        url === "/work-done" ||
        url === "/done" ||
        url === "/recycle"
      ) {
        const abortWhy = abortedReason();
        if (abortWhy) {
          return new Response(`Render aborted: ${abortWhy}`, { status: 500 });
        }
        if (url.startsWith("/still/")) {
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
          if (b.length === 0) {
            console.error(`ERROR empty still payload for ${JSON.stringify(name)}`);
            failed = true;
            close();
            return new Response("empty still payload", { status: 400 });
          }
          if (/\.(jpg|jpeg)$/i.test(name)) {
            if (b.length < 3 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) {
              console.error(
                `ERROR invalid JPEG data for ${JSON.stringify(name)} (${b.length} bytes)`,
              );
              failed = true;
              close();
              return new Response("invalid jpeg payload", { status: 400 });
            }
          } else if (/\.png$/i.test(name)) {
            if (
              b.length < 8 ||
              b[0] !== 0x89 ||
              b[1] !== 0x50 ||
              b[2] !== 0x4e ||
              b[3] !== 0x47 ||
              b[4] !== 0x0d ||
              b[5] !== 0x0a ||
              b[6] !== 0x1a ||
              b[7] !== 0x0a
            ) {
              console.error(
                `ERROR invalid PNG data for ${JSON.stringify(name)} (${b.length} bytes)`,
              );
              failed = true;
              close();
              return new Response("invalid png payload", { status: 400 });
            }
          }
          const isCustomPosterOut =
            Boolean(posterOutPath) && what === "poster" && /^poster_.*\.(png|jpg|jpeg)$/i.test(name);
          if (!isCustomPosterOut && /\.(jpg|jpeg|png)$/i.test(name) && !preservedThisRun.has(name)) {
            preservePrev(name);
            preservedThisRun.add(name);
          }
          if (url === "/still/pops.json" && popsOutPath) {
            mkdirSync(dirname(popsOutPath), { recursive: true });
            atomicWriteSync(popsOutPath, b);
            finalPopsPending = false;
          } else if (isCustomPosterOut) {
            mkdirSync(dirname(posterOutPath), { recursive: true });
            atomicWriteSync(posterOutPath, b);
            if (requestedStills.has(name)) stillsDone.add(name);
          } else {
            atomicWriteSync(dest, b);
            if (url === "/still/order.json") orderPending = false;
            if (url === "/still/pops.json") finalPopsPending = false;
            if (requestedStills.has(name)) stillsDone.add(name);
            if (stillKeys.has(name)) stillStore.record(name, stillKeys.get(name), Object.fromEntries(assetInputs));
          }
          if (name === "lens.json" && cfg.draftLens) lensSoFar = JSON.parse(b.toString("utf8"));
          if (name.startsWith("probe_") && name.endsWith(".json")) {
            try {
              probeReports.set(name, JSON.parse(b.toString("utf8")));
            } catch {}
          }
          if (/\.(jpg|jpeg|png)$/i.test(name)) {
            const stillAbs = isCustomPosterOut ? posterOutPath : dest;
            const stillRel = isCustomPosterOut
              ? relative(PROJECT, posterOutPath).replaceAll("\\", "/")
              : `renders/${name}`;
            if (!stillsWritten.includes(stillRel)) stillsWritten.push(stillRel);
            const queryRefRaw = parsedUrl.searchParams.get("ref");
            let activeRefPath =
              labRefPath && (Boolean(opt.entry) || requestedStills.has(name)) ? labRefPath : null;
            if (queryRefRaw !== null) {
              const safeRef = resolveSafeRefPath(queryRefRaw, PROJECT);
              if (safeRef) {
                activeRefPath = safeRef;
              } else {
                warnLog(`WARN ref-diff: missing or invalid ref ${JSON.stringify(queryRefRaw)}`);
                activeRefPath = null;
              }
            }
            if (activeRefPath) {
              try {
                const diff = await compareRenderToReference(stillAbs, activeRefPath, {
                  pictureHeight: !full && !opt.entry ? H : undefined,
                });
                atomicWriteSync(`${stillAbs}.ref-diff.json`, JSON.stringify(diff, null, 2));
                log(
                  `ref-diff ${name}: ev=${diff.evApprox >= 0 ? "+" : ""}${diff.evApprox.toFixed(2)} cast=[${diff.castRgb8.map((v) => v.toFixed(1)).join(",")}] contrast=${diff.contrastRatio.toFixed(2)} detail=[${diff.detail8[0].toFixed(1)},${diff.detail8[1].toFixed(1)}] bbox=[${diff.bboxOffset.map((v) => v.toFixed(3)).join(",")}] mae=${diff.mae8.toFixed(2)} -> ${basename(stillAbs)}.ref-diff.json`,
                );
              } catch (err) {
                warnLog(
                  `WARN ref-diff failed for ${name}: ${err instanceof Error ? err.message : String(err)}`,
                );
              }
            }
          }
          noteOutput();
          vramSampler.trigger(false);
        } else if (url === "/stream-start") {
          const meta = JSON.parse(b.toString("utf8"));
          let dest;
          if (meta?.target === "span") {
            if (!SPAN_FILE) return new Response("no span configured", { status: 400 });
            dest = join(RENDERS, SPAN_FILE);
          } else if (meta?.target === "chunk" && Number.isInteger(meta.index) && meta.index >= 0) {
            dest = chunkFile(meta.index);
          } else {
            return new Response("invalid stream target", { status: 400 });
          }
          const started = chunkStreams.start(dest, meta);
          noteOutput();
          return new Response(JSON.stringify({ id: started.id }), {
            headers: { "content-type": "application/json" },
          });
        } else if (url.startsWith("/stream-write/")) {
          const id = url.slice(14);
          const pos = Number(parsedUrl.searchParams.get("pos"));
          chunkStreams.write(id, pos, b);
          noteOutput();
        } else if (url.startsWith("/stream-finish/")) {
          const id = url.slice(15);
          const doneStream = chunkStreams.finish(id);
          let shouldRecycle = false;
          if (doneStream.meta?.target === "span") {
            commitSpanDone();
          } else if (doneStream.meta?.target === "chunk") {
            shouldRecycle = await commitChunkDone(doneStream.meta.index);
          }
          return new Response("ok", {
            headers: shouldRecycle ? { "x-recycle-chrome": "1" } : {},
          });
        } else if (url.startsWith("/chunk/")) {
          const i = +url.slice(7);
          writeAtomicSync(chunkFile(i), b);
          const shouldRecycle = await commitChunkDone(i);
          return new Response("ok", {
            headers: shouldRecycle ? { "x-recycle-chrome": "1" } : {},
          });
        } else if (url === "/span") {
          const output = join(RENDERS, SPAN_FILE);
          mkdirSync(dirname(output), { recursive: true });
          writeAtomicSync(output, b);
          commitSpanDone();
        } else if (url === "/work-done") {
          try {
            const info = JSON.parse(b.toString("utf8"));
            if (info?.kind === "finalPops") {
              finalPopsDone = true;
              finalPopsPending = false;
            } else if (info?.kind === "check" && typeof info.key === "string") {
              checksDone.add(info.key);
              if (info.name === "order") orderPending = false;
              if (attemptCheckFailed) completedCheckFailed = true;
            }
          } catch {}
          noteOutput();
        } else if (url === "/recycle") {
          if (b.length) chunks = +b.toString();
          recycleRequested = true;
          closing = true;
          setTimeout(close, 10);
        } else if (url === "/done") {
          chunks = b.length ? +b.toString() : null;
          doneReceived = true;
          closing = true;
          setTimeout(close, 10);
        }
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
    if (url === "/config" && launchedAt) {
      spent.add({ open: Date.now() - launchedAt });
      launchedAt = 0;
    }
    if (url === "/bakes") {
      const reusable = !final && tracksAssets();
      return Response.json(reusable ? (opt.redraw ? {} : bakeStore.load(bakeSig)) : null);
    }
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
    if (url.startsWith(BASIS_URL_PREFIX)) {
      const basisFile = basisAssetFile(PROJECT, url);
      if (!basisFile) return new Response(null, { status: 404 });
      return new Response(Bun.file(basisFile), {
        headers: {
          "content-type": MIME[extname(basisFile)] ?? "application/octet-stream",
          "cache-control": "public, max-age=3600",
        },
      });
    }
    const builtFile = url === "/page.js" || url.startsWith("/_render/");
    if (builtFile && url.endsWith(".map")) return new Response(null, { status: 404 });
    if (builtFile && !existsSync(join(OUT, "page.js"))) {
      if (!closing) {
        console.error(
          `ERROR the built page of this render was deleted (${relative(PROJECT, OUT).replaceAll("\\", "/")}): run the same command again`,
        );
        failed = true;
        close();
      }
      return new Response(null, { status: 404 });
    }
    const file = builtFile ? join(OUT, url) : publicRenderAsset(PROJECT, url);
    if (!file) return new Response(null, { status: 404 });
    const f = Bun.file(file);
    if (tracksAssets() && !builtFile && !assetInputs.has(url)) {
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
// a fresh profile slot per attempt: hold prior lock until next launch acquires a distinct slot
const activeProfiles = [];
const heldAttemptProfiles = [];
const chromeProcs = [];
const stopping = new WeakSet();
const isHeadlessShell = /chrome-headless-shell/i.test(basename(CHROME));
const hardStopChrome = async (proc) => {
  if (!proc) return;
  stopping.add(proc);
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  if (proc.pid) await killProcessTreeAsync(proc.pid, () => proc.kill());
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
const stopChrome = async (proc, { graceful = false } = {}) => {
  if (!proc) return;
  stopping.add(proc);
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  if (graceful) {
    await waitForChromeExit(proc, 400);
    if (proc.exitCode !== null || proc.signalCode !== null) return;
    if (proc.pid) {
      if (process.platform === "win32") {
        if (!isHeadlessShell) {
          await killProcessTreeAsync(proc.pid, undefined, { force: false, timeoutMs: 2000 });
          await waitForChromeExit(proc, 1200);
          if (proc.exitCode !== null || proc.signalCode !== null) return;
        }
      } else {
        try {
          proc.kill("SIGTERM");
        } catch {}
        await waitForChromeExit(proc, 1200);
        if (proc.exitCode !== null || proc.signalCode !== null) return;
      }
    }
  }
  await hardStopChrome(proc);
  await waitForChromeExit(proc, 2000);
};
const releaseProfiles = (list = activeProfiles) => {
  for (const profile of list.splice(0)) profile.release();
};
const releaseAllProfiles = () => {
  releaseProfiles(activeProfiles);
  releaseProfiles(heldAttemptProfiles);
};
const launch = () => {
  const profile = acquireChromeProfile(null, {
    cacheRoot: defaultChromeCacheRoot(),
    fresh: freshCache,
  });
  activeProfiles.push(profile);
  releaseProfiles(heldAttemptProfiles);
  const gpuArgs = useSwiftShader
    ? ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
    : ["--use-gl=angle", "--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"];
  const proc = spawn(
    CHROME,
    [
      "--headless",
      ...gpuArgs,
      "--disable-gpu-vsync",
      "--disable-frame-rate-limit",
      "--font-render-hinting=none",
      "--force-color-profile=srgb",
      "--disable-lcd-text",
      "--no-first-run",
      "--enable-logging=stderr",
      "--v=0",
      ...(profile.diskCacheDir ? [`--disk-cache-dir=${profile.diskCacheDir}`] : []),
      `--gpu-disk-cache-size-kb=${DEFAULT_GPU_DISK_CACHE_SIZE_KB}`,
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      `--user-data-dir=${profile.dir}`,
      `http://127.0.0.1:${server.port}/`,
    ],
    // its helper processes outlive kill() for a moment: run from tmpdir, never holding the film's folder open
    { stdio: ["ignore", "ignore", "pipe"], cwd: tmpdir(), windowsHide: true },
  );
  chromeCpuKnown = Boolean(proc.pid) && attachChildToKillOnExit(proc.pid);
  launchedAt = Date.now();
  chromeProcs.push(proc);
  const stderrMonitor = createChromeStderrMonitor((reason) => {
    if (closing || stopping.has(proc) || attemptGpuCrash) return;
    attemptGpuCrash = reason;
    stuck(reason);
  });
  proc.stderr?.on("data", (chunk) => stderrMonitor.push(chunk));
  proc.stderr?.on("end", () => stderrMonitor.flush());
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
const stuck = (
  why,
  advice = "a GPU that hangs again: close what else uses it",
  { retry = true, next } = {},
) => {
  if (retry && canRetryNow()) {
    transientError = why;
    close();
  } else {
    const retries = currentRetryIndex;
    const retryNote = retries > 0 ? ` (after ${retries} ${retries === 1 ? "retry" : "retries"})` : "";
    console.error(
      `ERROR ${why}${retryNote}. ${cfg.clip ? `The same command again renders only the chunks not finished (renders/${CHUNKS.slice(RENDERS.length + 1)}/stamps.json); ` : ""}${advice}${next ? `\nnext: ${next}` : ""}`,
    );
    ownNext ||= Boolean(next);
    failed = true;
    close();
  }
};
let gpuLock = null,
  ownNext = false;
let toldChanged = "";
let renderMs = 0,
  waitedMs = 0,
  renderDeadline = null;
const gpuMsLeft = () => (deadlineMinutes === null ? Infinity : deadlineMinutes * 60_000 - renderMs);
let noPictureHint = opt.entry
  ? "a --entry page that posts no picture (it only logs numbers) needs no GPU and no queue: stop this run and start it again with the environment variable LIVE_CHROME_SWIFTSHADER=1"
  : "";
const markDeadlineHit = () => {
  if (doneReceived) return;
  deadlineHit = true;
  failed = true;
  if (!deadlineLogged) {
    deadlineLogged = true;
    const queued = waitedMs > 1000 ? ` (the ${formatWait(waitedMs)} in the GPU queue did not count)` : "";
    console.error(
      `ERROR render reached the --minutes ${deadlineMinutes} deadline${queued}. Completed outputs are kept.`,
    );
  }
  if (!closing) close();
};
const acquireLockOrExit = async ({ queuedAt }) => {
  if (gpuMsLeft() <= 0) markDeadlineHit();
  try {
    const lock = await acquireGpuRenderLock({
      film: basename(PROJECT),
      what,
      command: rawArgs.join(" "),
      queuedAt,
      bypass: Boolean(opt.noGpuLock) || useSwiftShader,
      minFreeVramMb,
      handleSignals: false,
      isStopped: isRenderStopped,
      log: (line) => {
        const [said, ...next] = line.split("\nnext: ");
        log([said, noPictureHint].filter(Boolean).join("\n") + next.map((step) => `\nnext: ${step}`).join(""));
        noPictureHint = "";
      },
    });
    waitedMs += lock.waitedMs;
    let changed = [];
    try {
      changed = changedSources(builtFrom.files, filmSources()).map((file) =>
        relative(PROJECT, file).replaceAll("\\", "/"),
      );
    } catch (err) {
      log(`WARN what changed while queued is unknown: ${err.message}`);
    }
    const news = changed.length > 0 && changed.join() !== toldChanged;
    if (lock.waitedMs > 2000 || news) {
      log(`got the GPU after ${formatWait(lock.waitedMs)} in the queue: rendering now, drawing the code as of ${builtFrom.at}`);
      if (news) {
        toldChanged = changed.join();
        log(
          `⚠ changed since then, not in this render: ${changed.slice(0, 8).join(", ")}${changed.length > 8 ? ` and ${changed.length - 8} more` : ""}\nnext: if the pictures must show them, ${process.env.CLAUDE_CODE_SESSION_ID ? `bun run render cancel ${process.pid}` : "stop this task"}, then the same command again (it queues from the back)`,
        );
      }
    }
    return lock;
  } catch (err) {
    if (!isDeadlineExpired())
      console.error(`ERROR ${err instanceof Error ? err.message : String(err)}`);
    if (renderDeadline !== null) clearTimeout(renderDeadline);
    try {
      server.stop(true);
    } catch {}
    releaseAllProfiles();
    if (!outIsCached) rmSync(OUT, { recursive: true, force: true });
    await ended({
      say: isDeadlineExpired()
        ? `Render ${what} failed`
        : `Render ${what} failed (GPU lock)`,
      level: "fail",
    });
    process.exit(1);
  }
};
const onTheClock = async (attempt) => {
  const startedAt = Date.now();
  if (deadlineMinutes !== null) {
    deadlineAt = startedAt + gpuMsLeft();
    renderDeadline = setTimeout(markDeadlineHit, Math.max(0, gpuMsLeft()));
  }
  try {
    return await attempt();
  } finally {
    clearTimeout(renderDeadline);
    deadlineAt = null;
    renderMs += Date.now() - startedAt;
  }
};
const onSignal = async (sig) => {
  sigStopped = true;
  closing = true;
  if (renderDeadline !== null) clearTimeout(renderDeadline);
  chunkStreams.abortAll();
  try {
    server.stop(true);
  } catch {}
  await Promise.all(chromeProcs.map(hardStopChrome));
  releaseAllProfiles();
  gpuLock?.release();
  try {
    if (!outIsCached) rmSync(OUT, { recursive: true, force: true });
  } catch {}
  process.exit(sig === "SIGINT" ? 130 : 143);
};
process.on("SIGINT", onSignal);
process.on("SIGTERM", onSignal);
process.on("exit", releaseAllProfiles);
stopSelf = () => onSignal("SIGTERM");
process.on("exit", () => {
  const note = filmLog.note();
  if (note) log(note);
});
vramSampler.trigger(true);
const keepCurrentStills = () => {
  if (!resumable) return;
  for (const name of currentStills()) {
    stillStore.claim(name);
    keptStills.add(name);
    stillsDone.add(name);
  }
};
let clearedOutputsAfterLock = false;
const clearOutputsAfterLock = () => {
  if (clearedOutputsAfterLock) return;
  clearedOutputsAfterLock = true;
  keepCurrentStills();
  if (!opt.keep) clearPreviousStills();
  if (video) {
    const dead = ["chunks", "final_chunks"].flatMap((folder) =>
      removeDeadStreams(join(RENDERS, folder), isPidAlive),
    );
    if (dead.length) log(`removed ${dead.length} temp file${dead.length === 1 ? "" : "s"} that killed renders left in renders/`);
  }
  if (textCheck && existsSync(RENDERS)) {
    for (const f of readdirSync(RENDERS)) {
      if (/^text_\d+\.jpg$/.test(f)) rmSync(join(RENDERS, f), { force: true });
    }
  }
};
const allKept =
  resumable && !cfg.checks.length && currentStills().length === cfg.stills.length;
if (allKept) keepCurrentStills();
try {
  const retryRes = allKept ? null : await runWithGpuRetries({
    maxRetries,
    acquireLock: async (turn) => {
      const waited = spent.start("queued");
      const lock = await acquireLockOrExit(turn);
      waited();
      return lock;
    },
    isStopped: isRenderStopped,
    minFreeVramMb,
    getFreeVramMb: minFreeVramMb > 0 ? queryFreeVramMb : null,
    onRetry: ({ attempt, maxRetries: limit, reason }) => {
      const cleanReason = reason.replace(/^ERROR\s*/, "").split("\n")[0];
      log(`⚠ ${cleanReason}: retrying (${attempt}/${limit}) before any job that asked later...`);
    },
    runAttempt: (lock, retryIndex, lastTransientReason) => onTheClock(async () => {
      currentRetryIndex = retryIndex;
      gpuLock = lock;
      clearOutputsAfterLock();
      if (
        retryIndex > 0 &&
        requestedEncoder === "auto" &&
        lastTransientReason &&
        /CONTEXT_LOST|OUT_OF_MEMORY|GPU process|D3D11/i.test(lastTransientReason)
      ) {
        activeEncoder = "sw";
        log("retry: switching video encoder to prefer-software to reduce GPU VRAM pressure");
      }
      while (true) {
        if (isRenderStopped()) {
          if (!sigStopped && isDeadlineExpired()) markDeadlineHit();
          gpuLock = null;
          return { transientError, fatal: true };
        }
        closing = false;
        failed = false;
        attemptCheckFailed = false;
        transientError = null;
        attemptGpuCrash = null;
        recycleRequested = false;
        doneReceived = false;
        quiet = createQuietClock();
        pagePhase = "building the scene";
        lastOutput = Date.now();
        lastPageLine = "";
        pageStep = null;
        let cpuActivity = () => null;
        const nextPending = pendingWorkFlags(pageConfig());
        orderPending = nextPending.orderPending;
        finalPopsPending = nextPending.finalPopsPending;
        const finalPopsBudgetMs = Math.max(600_000, Math.ceil((ends?.picture ?? 0) * 6_000));
        const finalPopsDeadline = quiet.since + finalPopsBudgetMs;
        const orderDeadline = quiet.since + ORDER_CHECK_TIMEOUT_MS;
        finished = new Promise((done) => {
          finish = done;
        });
        const watchdog = setInterval(() => {
          if (closing) return;
          const nowMs = Date.now();
          const busyAt = cpuActivity();
          const action = evaluateWatchdogTick({
            nowMs,
            finalPopsPending,
            finalPopsDeadline,
            finalPopsBudgetMs,
            orderPending,
            orderDeadline,
            lastAlive: quiet.lastAlive,
            quietSince: quiet.since,
            lastOutput,
            busyAt,
            stepMs: pageStep ? pageStep.seconds * 1000 : null,
          });
          if (!action) return;
          if (action.kind === "fatal") {
            console.error(action.message);
            failed = true;
            close();
            return;
          }
          quiet.since = nowMs;
          const done = `${pagePhase}; chunks done this run: ${[...renderedNow].join(", ") || "none"}`;
          const last = `its last line: ${JSON.stringify(lastPageLine)}`;
          if (action.kind === "idle")
            stuck(
              `nothing saved for ${action.label} while Chrome sat idle: the page waits for something that never arrives (${done}; stills saved: ${stillsWritten.length}; ${last})`,
              "Not retried, it would wait the same way: the last line names what it stopped at; finished stills and chunks are kept",
              action,
            );
          else if (pageStep)
            stuck(
              `no report from the page for ${action.label}: ${pageStep.hung} (${done})`,
              "Not retried, it would hang the same way",
              { retry: action.retry, next: pageStep.next },
            );
          else if (action.retry) stuck(`no frame from the page for ${action.label} (${done})`);
          else
            stuck(
              `no frame from the page for ${action.label} while Chrome kept computing (${done}; ${last})`,
              "Not retried, it would hang the same way: a loop in the film's code never ends, or one step is far too heavy; the last line shows how far it got",
              action,
            );
        }, 10e3);
        try {
          launch();
          if (chromeCpuKnown) cpuActivity = createCpuActivity({ read: attachedChildrenCpuMs });
          await finished;
        } finally {
          const closingAt = Date.now();
          clearInterval(watchdog);
          const graceful =
            !failed && !transientError && !attemptGpuCrash && !deadlineHit && !sigStopped;
          await Promise.all(chromeProcs.map((proc) => stopChrome(proc, { graceful })));
          chromeProcs.length = 0;
          chunkStreams.abortAll();
          heldAttemptProfiles.push(...activeProfiles.splice(0));
          spent.add({ close: Date.now() - closingAt });
        }
        const postAction = decidePostAttemptAction({
          recycleRequested,
          failed,
          transientError,
          attemptGpuCrash,
          sigStopped,
          deadlineExpired: isDeadlineExpired(),
        });
        if (postAction === "abort-signal" || postAction === "abort-deadline") {
          if (postAction === "abort-deadline") markDeadlineHit();
          gpuLock = null;
          return { transientError, fatal: true };
        }
        if (postAction === "recycle") {
          log("recycling headless Chrome between chunks to keep GPU VRAM clean");
          await new Promise((r) => setTimeout(r, 500));
          if (isRenderStopped()) {
            if (!sigStopped && isDeadlineExpired()) markDeadlineHit();
            gpuLock = null;
            return { transientError, fatal: true };
          }
          continue;
        }
        gpuLock = null;
        return {
          transientError,
          fatal: failed || deadlineHit || sigStopped,
        };
      }
    }),
  });
  if (
    !sigStopped &&
    isDeadlineExpired() &&
    (retryRes?.fatal || retryRes?.transientError || failed)
  ) {
    markDeadlineHit();
  }
  if (deadlineHit || sigStopped || retryRes?.fatal || retryRes?.transientError) {
    failed = true;
  }
} finally {
  process.off("SIGINT", onSignal);
  process.off("SIGTERM", onSignal);
  if (renderDeadline !== null) clearTimeout(renderDeadline);
  server.stop(true);
  chunkStreams.abortAll();
  releaseAllProfiles();
  if (!outIsCached) rmSync(OUT, { recursive: true, force: true });
}
await vramSampler.sampleNow();
const queued = waitedMs > 1000 ? ` (plus ${formatWait(waitedMs)} in the GPU queue)` : "";
log(`render ${what}: ${((Date.now() - t0 - waitedMs) / 1000).toFixed(1)}s${queued}`);
const vramSnap = vramSampler.snapshot();
const vramSummary = formatVramSummary({
  totalMb: vramSnap.totalMb,
  peakUsedMb: vramSnap.peakUsedMb,
  freeMb: vramSnap.freeMb,
  sceneMemory,
  draft: !full,
  W,
  H,
});
if (vramSummary.line) log(vramSummary.line);
if (vramSummary.warning) log(vramSummary.warning);
const posterView = crop ? computeCropView(W, H, crop) : { outWidth: W, outHeight: H };
const seenPictures = () => [...stillsWritten, ...[...keptStills].map((n) => `renders/${n}`)];
const nextHint =
  views && seenPictures().length > 1
    ? `; contact sheet: bun run sheet ${seenPictures().join(" ")}`
    : seenPictures().filter((f) => f.includes("/still_")).length > 1
      ? "; many stills at once: bun run sheet (6 to a picture; --per-sheet 10 --width 360 for smaller tiles); a video's own frames: bun run sheet <video> frames <times>"
      : "";
const pickHint =
  what === "stills" && stillsWritten.some((f) => f.includes("/still_")) && !CHECKS.some((x) => x.name === "pick")
    ? "\nan object you cannot name: bun run render stills --check pick:<x>,<y>,<s> says what is drawn at that pixel"
    : "";
const sampleNote =
  what === "poster"
    ? ` (${posterView.outWidth}x${posterView.outHeight}, ${samples} sub-frames)`
    : samples > 1 && cfg.stills.length
      ? ` (stills: ${samples} sub-frames)`
      : "";
if (keptStills.size)
  log(
    `kept ${keptStills.size} still${keptStills.size > 1 ? "s" : ""} already current (same code, settings and served assets), ${[...keptStills].map((n) => `renders/${n}`).join(" ")}; their film warnings are not checked again, --redraw draws ${keptStills.size > 1 ? "them" : "it"} again`,
  );
const pictures = [...new Set([...stillsWritten, ...[...keptStills].map((n) => `renders/${n}`)])];
const openNext = failed || chunks || span || vsVideo ? "" : `next: open ${pictures.length > 1 ? "them" : "it"} to look${nextHint}${pickHint}`;
if (stillsWritten.length)
  log(`wrote ${stillsWritten.join(" ")}${sampleNote}${openNext && `\n${openNext}`}`);
else if (pictures.length && openNext) log(openNext);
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

if (!failed && vsVideo && pictures.length) {
  const qcCli = resolve(STUDIO, "../../scripts/review/qc.ts");
  const jobs = pictures
    .map((rel) => {
      const second = /_(\d+(?:\.\d+)?)s\.(?:jpg|png)$/.exec(rel)?.[1];
      return second ? { rel, second, out: `renders/vs_${basename(rel, extname(rel))}.jpg` } : null;
    })
    .filter(Boolean);
  if (jobs.length) {
    const manifestDir = mkdtempSync(join(tmpdir(), "render-vs-"));
    const manifestPath = join(manifestDir, "jobs.json");
    let result;
    let vsSignal = null;
    let vsProc = null;
    let stopVsWait = null;
    const stopVsChild = () => {
      const proc = vsProc;
      if (!proc) return;
      if (proc.exitCode !== null || proc.signalCode !== null) return;
      if (proc.pid) killProcessTree(proc.pid, () => proc.kill());
      else {
        try {
          proc.kill();
        } catch {}
      }
    };
    const onVsSignal = (sig) => {
      if (!vsSignal) vsSignal = sig;
      stopVsChild();
      stopVsWait?.(sig === "SIGINT" ? 130 : 143, `interrupted by ${sig}`);
    };
    process.on("SIGINT", onVsSignal);
    process.on("SIGTERM", onVsSignal);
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
      if (vsSignal) {
        result = {
          status: vsSignal === "SIGINT" ? 130 : 143,
          stdout: "",
          stderr: `interrupted by ${vsSignal}`,
        };
      } else {
        result = await new Promise((done) => {
          const proc = spawn(process.execPath, [qcCli, "vs", "--batch", manifestPath], {
            stdio: ["ignore", "pipe", "pipe"],
            windowsHide: true,
          });
          vsProc = proc;
          if (proc.pid) attachChildToKillOnExit(proc.pid);
          let stdout = "";
          let stderr = "";
          let settled = false;
          const finish = (status, errMsg = "") => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            stopVsWait = null;
            done({ status, stdout, stderr: errMsg || stderr });
          };
          stopVsWait = finish;
          const timer = setTimeout(
            () => {
              stopVsChild();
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
          if (vsSignal) {
            stopVsChild();
            finish(vsSignal === "SIGINT" ? 130 : 143, `interrupted by ${vsSignal}`);
          }
        });
      }
    } finally {
      process.off("SIGINT", onVsSignal);
      process.off("SIGTERM", onVsSignal);
      stopVsWait = null;
      vsProc = null;
      try {
        rmSync(manifestDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      } catch {}
    }
    if (vsSignal) {
      process.exit(vsSignal === "SIGINT" ? 130 : 143);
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
      `next: open ${pictures.length > 1 ? "the renders/vs_*.jpg pictures" : `renders/vs_${basename(pictures[0], extname(pictures[0]))}.jpg`} to look (reference | ours | diff)${vsHint}`,
    );
}

if (span && !failed && !spanWritten) {
  console.error("ERROR render finished before writing the requested span");
  failed = true;
}
if (spanWritten && !failed && opt.patch) {
  const draft = join(RENDERS, JOINED);
  const stretch = join(RENDERS, SPAN_FILE);
  const [a, b] = cfg.clip.span;
  const heard = `${(a / FPS).toFixed(2)}-${((b + 1) / FPS).toFixed(2)} s`;
  try {
    withFileLockSync(
      draft,
      () => {
        const before = readRenderEvidence(draft);
        const { start: _start, ...drawn } = readRenderEvidence(stretch) ?? {};
        try {
          patchDraft(draft, stretch, a);
        } catch (error) {
          console.error(
            `ERROR --patch: ${error.message}. renders/${JOINED} is unchanged: bun run render clip redraws the draft`,
          );
          failed = true;
          return;
        }
        const pieces = addPiece(before?.pieces ?? piecesBeforeRecords(before), {
          from: a,
          to: b + 1,
          stamp: filmStamp,
          assetInputs: drawn.assetInputs,
          samples: drawn.samples,
          patched: true,
        });
        const record = draftRecord(
          chunksOf(ends.layers, CHUNK, FPS),
          pieces,
          isOldPiece(new Map()),
        );
        const { redraw: _redraw, staleSpans: _stale, otherSpans: _other, again, ...kept } = before ?? {};
        writeRenderEvidence(draft, {
          ...kept,
          ...(kept.chunkStamps && { again }),
          ...drawn,
          codeReadAt: before?.codeReadAt && Math.min(before.codeReadAt, t0),
          cuts: record.oldChunks
            ? splicedCuts(before?.cuts, drawn.cuts, a / FPS, (b + 1) / FPS)
            : (drawn.cuts ?? before?.cuts),
          runsOn: record.oldChunks
            ? splicedCuts(before?.runsOn ?? [], drawn.runsOn ?? [], a / FPS, (b + 1) / FPS)
            : (drawn.runsOn ?? before?.runsOn),
          seenSound: record.oldChunks ? null : seenJson,
          pictureChoices: drawn.pictureChoices ?? before?.pictureChoices,
          assetInputs: { ...before?.assetInputs, ...drawn.assetInputs },
          ...record,
        });
        log(
          `patched renders/${JOINED}: heard ${heard} redrawn (widened to its keyframes), the rest kept
next: bun run mix renders/${JOINED} (renders/draft.mp4 keeps the old picture until then), then bun run framecheck`,
        );
        if (record.oldChunks)
          log(
            `⚠ outside heard ${heard}, renders/${JOINED} still shows the film from before its last change (${named(record.oldChunks)}): enough for trying this stretch; bun run render clip${sized} brings all of it up to date, needed only before judging the whole film`,
          );
        writeCaptions(JOINED);
      },
      DRAFT_LOCK,
    );
  } catch (error) {
    console.error(`ERROR --patch: ${error.message}. Run the same command again`);
    failed = true;
  }
} else if (spanWritten && !failed) {
  const [a, b] = cfg.clip.span;
  const toDraft =
    !final && ownPicture && existsSync(join(RENDERS, JOINED))
      ? `bun run render clip${drawnAs()}${sized} --span ${span.join(",")} --patch puts it into renders/${JOINED} (drawn again); on its own: `
      : "";
  log(
    `wrote renders/${SPAN_FILE}, heard ${(a / FPS).toFixed(2)}-${((b + 1) / FPS).toFixed(2)} s, whole frames
next: ${toDraft}bun run framecheck renders/${SPAN_FILE}; bun run sheet renders/${SPAN_FILE} overview`,
  );
}

if (opt.patch && SPAN_FILE) {
  const stretch = join(RENDERS, SPAN_FILE);
  if (failed && spanWritten) {
    let name = spanFrames.file;
    for (let n = 2; existsSync(join(RENDERS, name)); n++)
      name = spanFrames.file.replace(/\.mp4$/, `_${n}.mp4`);
    renameWithRetrySync(stretch, join(RENDERS, name));
    renameWithRetrySync(reviewFile(stretch), reviewFile(join(RENDERS, name)));
    log(`the redrawn stretch is kept as renders/${name}`);
  } else {
    rmSync(stretch, { force: true });
    rmSync(reviewFile(stretch), { force: true });
  }
}

if (!failed && chunks) {
  const all = Array.from({ length: chunks }, (_, i) => chunkFile(i));
  const missing = all.flatMap((f, i) => (existsSync(f) ? [] : [i]));
  const folder = `renders/${CHUNKS.slice(RENDERS.length + 1).replaceAll("\\", "/")}`;
  if (missing.length)
    log(
      `not joined into renders/${JOINED}: ${missing.length === 1 ? `chunk ${missing[0]} is` : `chunks ${missing.join(", ")} are`} not in ${folder} (a --chunks run joins the chunks it draws with the ones already there, and a copied or fresh film has none).\nnext: ${redrawing(missing)} draws just ${missing.length === 1 ? "that one" : "those"}; bun run render ${what}${drawnAs()}${sized} draws every chunk not current`,
    );
  else {
    writeFileSync(
      join(CHUNKS, "list.txt"),
      all.map((f) => `file '${f.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`).join("\n"),
    );
    const joinedPath = join(RENDERS, JOINED);
    const joinedTmp = join(RENDERS, `.${JOINED}.${process.pid}.${Date.now()}.tmp.mp4`);
    const held = all.map(readRenderEvidence);
    let joinedOk = false;
    let joinErr = "";
    const joining = Date.now();
    let perChunk = [];
    let sizes = [];
    let notReady = null;
    try {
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
          "-use_editlist",
          "0",
          "-movflags",
          "+faststart",
          joinedTmp,
        ],
        { stdio: "inherit", windowsHide: true },
      );
      if (j.status === 0) joinedOk = true;
      else {
        joinErr = j.error ? ` (${j.error.message})` : j.signal ? ` (${j.signal})` : "";
        failed = true;
      }
    } catch (err) {
      joinErr = ` (${err instanceof Error ? err.message : String(err)})`;
      failed = true;
    }
    spent.add({ join: Date.now() - joining });
    const putInPlace = () => {
      const before = readRenderEvidence(joinedPath)?.pieces ?? [];
      try {
        renameWithRetrySync(joinedTmp, joinedPath);
      } catch (err) {
        joinedOk = false;
        joinErr = ` (${err instanceof Error ? err.message : String(err)})`;
        failed = true;
        return;
      }
      const evidence = all.map((file, i) => {
        const now = renderIdentity(file);
        return held[i]?.mtimeMs === now.mtimeMs && held[i].size === now.size ? held[i] : {};
      });
      const current = new Map();
      const isOld = isOldPiece(current);
      const per = CHUNK * FPS;
      const pieces = chunkPieces(
        evidence.map((item, i) => ({
          frames: item.frames ?? [i * per, i * per + countFrames(all[i])],
          stamp: item.filmStamp ?? (currentChunk(i, current, item) ? filmStamp : null),
          assetInputs: item.assetInputs,
          samples: item.samples,
        })),
        per,
      );
      const record = draftRecord(
        pieces.map((p) => [p.from, p.to - 1]),
        pieces,
        isOld,
      );
      const old = record.oldChunks ?? [];
      sizes = all.map(frameSize);
      const ready = final
        ? finalReady(
            pieces.map((p, i) => ({
              samples: p.samples,
              res: Math.min(...sizes[i]),
              old: old.includes(i) && (p.misplaced || p.from === i * per),
              misplaced: p.misplaced,
            })),
            thisRun,
          )
        : null;
      const misplaced = old.filter((i) => pieces[i].misplaced);
      const stale =
        ready?.stale ?? old.filter((i) => !pieces[i].misplaced && pieces[i].from === i * per);
      joinWarnings(
        { ...ready, stale },
        {
          named,
          since: () => "",
          size: (i) => sizes[i].join("x"),
          samples: (i) => pieces[i].samples ?? "an unrecorded number of",
          runSamples: samples,
        },
      ).forEach((line) => log(line));
      if (misplaced.length)
        log(
          `⚠ ${named(misplaced)} ${misplaced.length === 1 ? "holds" : "hold"} another stretch of the film than ${misplaced.length === 1 ? "its" : "their"} place in this run (drawn with another --chunk-seconds, or a copied file), so renders/${JOINED} shows the wrong picture from there`,
        );
      const redo = ready?.redo ?? [...stale, ...misplaced].toSorted((a, b) => a - b);
      notReady = redo.length ? redrawing(redo, ready ?? thisRun) : null;
      const differs = (patch, chunk) =>
        patch.stamp !== chunk.stamp ||
        Object.entries(patch.assetInputs ?? {}).some(
          ([path, seen]) =>
            chunk.assetInputs?.[path] &&
            JSON.stringify(seen) !== JSON.stringify(chunk.assetInputs[path]),
        );
      const dropped = before.filter(
        (p) =>
          p.patched &&
          old.some((i) => p.from < pieces[i].to && p.to > pieces[i].from && differs(p, pieces[i])),
      );
      if (dropped.length)
        log(
          `⚠ this join also drops what render clip --patch put in at heard ${dropped.map((p) => `${(p.from / FPS).toFixed(2)}-${(p.to / FPS).toFixed(2)} s`).join(", ")}, drawn from another version of the film than the chunk under it: redraw that chunk to keep the change`,
        );
      writeRenderEvidence(joinedPath, {
        cuts: misplaced.length ? null : old.length ? joinedCuts(all, CHUNK) : encodedCuts,
        runsOn: old.length ? joinedCuts(all, CHUNK, "runsOn") : encodedRunsOn,
        seenSound: old.length ? null : seenJson,
        pictureChoices,
        assetInputs: Object.assign({}, ...evidence.map((item) => item.assetInputs)),
        liveStudioConfig: pkg["live-studio"] ?? {},
        codeReadAt,
        chunkStamps: Object.fromEntries(all.map((_, i) => [i, stamps[i] ?? null])),
        ...record,
        again: `bun run render ${what}${drawnAs(ready ?? thisRun)}${sized}`,
        ...(final && notReady && {
          oldChunks: ready.redo,
          otherSubFrames: ready.resampled,
          otherSizes: ready.resized,
          redraw: notReady,
          samples: undefined,
        }),
      });
      perChunk = [...new Set(pieces.map((p) => p.samples ?? "unknown"))];
      if (encodedCuts && !old.length)
        writeFileSync(join(RENDERS, "cuts.json"), JSON.stringify(encodedCuts));
      if (seenJson && !old.length) writeFileSync(join(CHUNKS, "seen-sound.json"), seenJson);
      writeCaptions(JOINED);
    };
    try {
      if (joinedOk) withFileLockSync(joinedPath, putInPlace, DRAFT_LOCK);
    } finally {
      rmSync(joinedTmp, { force: true });
    }
    const shot = [...new Set(sizes.map((s) => s.join("x")))].join(" and ");
    const subFrames =
      perChunk.length === 1
        ? `${perChunk[0]} sub-frames a frame`
        : `mixed sub-frames a frame: ${perChunk.join(" and ")}`;
    log(
      !joinedOk
        ? `ERROR join failed${joinErr}`
        : final
          ? `joined renders/${JOINED} (${shot}, ${subFrames})\nnext: ${notReady ? `${notReady} redraws what the warnings above name; renders/${JOINED} is not ready to upload until then` : `bun run mix renders/${JOINED} (the soundtrack on it: renders/final.mp4, the file to upload), then bun run framecheck renders/${JOINED}`}`
          : `joined renders/${JOINED}, picture only${existsSync(join(RENDERS, "draft.mp4")) ? ": renders/draft.mp4 keeps the old picture with its sound until bun run mix renders/" + JOINED : ""}\nnext: ${notReady ? `${notReady} redraws what the warnings above name, then ` : ""}bun run mix renders/${JOINED} (builds renders/draft.mp4 for studio), then bun run framecheck (black, flashes, jumps, shimmer, freezes); frames to look at: bun run sheet renders/${JOINED} overview`,
    );
  }
}
tellTime();
checkFailed = completedCheckFailed || attemptCheckFailed;
if (checkFailed && !failed)
  log(
    "next: inspect the written evidence, fix the reported findings, then rerun the failed checks",
  );
else if (failed && !ownNext)
  log(
    "next: fix what the ERROR above says, then run the same render again",
  );
if (!failed) writeFileSync(join(RENDERS, CODE_READ), String(t0));
failed ||= checkFailed;
await ended({
  say: failed
    ? `Render ${what} failed`
    : `Rendered ${what} in ${((Date.now() - t0) / 1000).toFixed(0)} s${pictures.length ? `: ${pictures.length} picture${pictures.length > 1 ? "s" : ""}` : ""}`,
  level: failed ? "fail" : "ok",
});
if (opt.json && !failed) {
  if (cfg.clip?.span) {
    const [first, last] = cfg.clip.span;
    console.log(
      JSON.stringify({
        path: `renders/${opt.patch ? JOINED : SPAN_FILE}`,
        span: [first / FPS, (last + 1) / FPS],
      }),
    );
  } else {
    const probes = [...probeReports.values()];
    console.log(JSON.stringify(probes.length === 1 ? probes[0] : { probes }));
  }
}
process.exit(failed ? 1 : 0);
