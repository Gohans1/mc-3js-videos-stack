// @ts-nocheck
import { bounceBake } from "film-stage/bounce";
import { shaderLinks } from "film-stage/programs";
import "./lab";
import { transitionLength } from "film-stage/transitions";
import { buildScene, DURATION, SHOTS_OUT as SHOTS } from "film/scene";
import { EDIT } from "live-studio/edit";
import { Mp4OutputFormat, Output, StreamTarget, VideoSample, VideoSampleSource } from "mediabunny";

import { installVisibleSceneMatrixGuard } from "../app/picture/live-gpu-draft";
import { type OffsettableCamera, withCropViewOffset } from "../src/crop.mjs";
import { chunksOf } from "../src/frame";
import { renderCost } from "../src/render-cost.mjs";
import { createProgressHeartbeat, reportLoads } from "../src/render-health.mjs";
import { checkWorkKey } from "../src/render-state.mjs";
import {
  apertureSamples,
  compileShutterBounds,
  MAX_SHUTTER_SAMPLES,
  samplesForMotion,
  shutterSamples,
  shutterTimes,
} from "../src/shutter";
import { pictureCutTimes, renderCutTimes, timingClock } from "../src/timing-state.mjs";
import { makeAccumulator } from "./accum";
import {
  buildVideoSourceConfig,
  encodeChunkFrames,
  NonEncoderRenderError,
} from "./encode";
import {
  canvas as glCanvas,
  checkLog,
  config,
  done,
  log,
  post,
  still,
} from "./lab";
import { findTarget, pairOf } from "./target";
import { clearanceCheck } from "./clearance";
import { draftLens, lensCheck } from "./lens";
import { lightingCheck } from "./lighting";
import { motionCheck } from "./motion";
import { orderCheck } from "./order";
import { popsCheck } from "./pops";
import { pickCheck } from "./pick";
import { probeCheck } from "./probe";
import { seenCheck } from "./seen";
import { textCheck } from "./text";
import { thresholdSeamCheck } from "./threshold-seam";
import { touchCheck } from "./touch";

const CONTEXT_LOST =
  "CONTEXT_LOST: the GPU dropped this page's WebGL context, so every frame from here on is black: another headless render or a full VRAM is the usual cause. Run it again when the GPU is free (nvidia-smi lists what holds it); render one film at a time";
const shotAt = (t) => SHOTS.filter((s) => t >= s.t).length;

(async () => {
  const linking = createProgressHeartbeat({ minIntervalMs: 10_000, send: (text) => log(text) });
  shaderLinks.onWait = (linked, total, seconds) => {
    if (seconds > 5) linking(`compiling shaders: ${linked}/${total}`);
  };
  const cfg = await config();
  const FPS = cfg.fps ?? 30;
  const past = (cfg.stills ?? []).filter((s) => s.frame / FPS > DURATION);
  if (past.length) {
    log(
      `ERROR --at ${past.map((s) => s.frame / FPS).join(",")} is past the film's end: it runs 0-${DURATION.toFixed(2)} s`,
    );
    return;
  }
  const ranges = chunksOf(DURATION, cfg.clip?.chunk ?? 30, FPS),
    chunkCount = ranges.length;
  const beyond = (cfg.clip?.only ?? []).filter((i) => i >= chunkCount);
  if (beyond.length) {
    log(
      `ERROR --chunks ${beyond.join(",")} is past the film's end: it has chunks 0-${chunkCount - 1} (${DURATION.toFixed(2)} s, ${cfg.clip.chunk} s each)`,
    );
    return;
  }
  const canvas = glCanvas();
  canvas.width = cfg.W;
  canvas.height = cfg.H;
  const BAR = cfg.draft ? 2 * Math.round(cfg.H * 0.028) : 0;
  const out = cfg.draft ? document.createElement("canvas") : null;
  if (out) {
    out.width = cfg.W;
    out.height = cfg.H + BAR;
  }
  const ctx = out?.getContext("2d") ?? null;
  const t0 = performance.now();
  let contextLost = false;
  let reportedContextLost = false;
  const markContextLost = (reason = CONTEXT_LOST) => {
    contextLost = true;
    if (!reportedContextLost) {
      reportedContextLost = true;
      void post("/log", `ERROR ${reason}`).catch(() => {});
    }
  };
  const lostWhileBuilding = new Promise((_, reject) =>
    canvas.addEventListener("webglcontextlost", () => {
      markContextLost(CONTEXT_LOST);
      reject(new Error(CONTEXT_LOST));
    }),
  );
  lostWhileBuilding.catch(() => {});
  const send = (url) => (text) => void post(url, text).catch((error) => console.warn(error));
  const tell = send("/phase");
  const bakes = [],
    reused = [],
    unkept = [],
    unsaved = [];
  let reading = 0;
  const grid = (label) => label.replace("bounce light ", "");
  bounceBake.skip = Boolean(cfg.noBake);
  bounceBake.onSlice = (label) => tell(`building the scene: ${label}`);
  bounceBake.onBaked = (label, seconds) => bakes.push({ label, seconds });
  bounceBake.onReused = (label) => reused.push(grid(label));
  bounceBake.onKeyed = (_, seconds) => (reading += seconds);
  bounceBake.onUnkept = (label, reason) => unkept.push(`${grid(label)}: ${reason}`);
  const kept = await (await fetch("/bakes")).json();
  if (kept)
    bounceBake.store = {
      load: (id) =>
        kept[id] && new Float32Array(Uint8Array.from(atob(kept[id]), (c) => c.charCodeAt(0)).buffer),
      save: (id, atlas) => unsaved.push([id, atlas]),
    };
  const keepBakes = () =>
    Promise.all(
      unsaved
        .splice(0)
        .map(([id, atlas]) =>
          post(`/bake?id=${encodeURIComponent(id)}`, atlas).catch((error) => console.warn(error)),
        ),
    );
  const bakeNews = (atBuild) => {
    const news = [];
    if (bakes.length) {
      const seconds = bakes.reduce((sum, b) => sum + b.seconds, 0);
      const each = bakes.map((b) => `${grid(b.label)} ${b.seconds.toFixed(1)}s`).join(", ");
      const total = `${seconds.toFixed(1)}s`;
      news.push(
        atBuild
          ? `${total} of it bounce light (${each}; stills --no-bake skips it)`
          : `bounce light baked in ${total} (${each})`,
      );
    }
    if (reused.length)
      news.push(
        `bounce light reused from an earlier render that saw the same scene (${reused.join(", ")}; --redraw bakes again)`,
      );
    if (unkept.length) news.push(`bounce light not kept for later renders (${unkept.join("; ")})`);
    if (reading) news.push(`${reading.toFixed(1)}s reading the scene to match bakes`);
    bakes.length = reused.length = unkept.length = reading = 0;
    return news;
  };
  const stopReportingLoads = reportLoads(tell);
  const render = await Promise.race([
    buildScene(canvas, cfg.W, cfg.H, cfg.draft, log),
    lostWhileBuilding,
  ]);
  stopReportingLoads();
  const spent = { scene: performance.now() - t0, firstFrame: 0, frames: 0, draw: 0, stream: 0, checks: 0 };
  const reportSpent = () => {
    const body = JSON.stringify(spent);
    for (const key in spent) spent[key] = 0;
    return post("/spent", body).catch(() => {});
  };
  await reportSpent();
  const gl = render.tools?.renderer?.getContext?.() ?? canvas.getContext("webgl2");
  if (gl?.canvas && gl.canvas !== canvas) {
    gl.canvas.addEventListener("webglcontextlost", () => {
      markContextLost(CONTEXT_LOST);
    });
  }
  const drainGlErrors = () => {
    if (!gl?.getError) return null;
    let fatal = null;
    for (let n = 0; n < 8; n++) {
      const err = gl.getError();
      if (err === gl.NO_ERROR) break;
      if (err === gl.CONTEXT_LOST_WEBGL) {
        fatal ??= CONTEXT_LOST;
      } else if (err === gl.OUT_OF_MEMORY) {
        fatal ??= "CONTEXT_LOST: WebGL OUT_OF_MEMORY during render";
      }
    }
    return fatal;
  };
  const checkGpuHealth = ({ finish = false } = {}) => {
    if (contextLost || gl?.isContextLost?.()) {
      markContextLost(CONTEXT_LOST);
      throw new NonEncoderRenderError(CONTEXT_LOST, "webgl-context-lost");
    }
    if (gl) {
      if (finish) gl.finish?.();
      if (gl.isContextLost?.()) {
        markContextLost(CONTEXT_LOST);
        throw new NonEncoderRenderError(CONTEXT_LOST, "webgl-context-lost");
      }
      const errMsg = drainGlErrors();
      if (errMsg) {
        markContextLost(errMsg);
        throw new NonEncoderRenderError(errMsg, "webgl-error");
      }
    }
  };
  const failOnLostContext = () => checkGpuHealth({ finish: false });
  const buildGlErr = drainGlErrors();
  if (buildGlErr) {
    markContextLost(buildGlErr);
    throw new NonEncoderRenderError(buildGlErr, "webgl-error");
  }
  checkGpuHealth({ finish: true });
  await keepBakes();
  if (render.tools?.renderer?.debug) {
    render.tools.renderer.debug.checkShaderErrors = true;
  }
  const applyVisibilityFilters = () => {
    const hideNames = Array.isArray(cfg.hide) ? cfg.hide : [];
    const isolateNames = Array.isArray(cfg.isolate) ? cfg.isolate : [];
    if (!hideNames.length && !isolateNames.length) return;
    const scene = render.tools?.scene;
    if (!scene) {
      log("WARN --hide/--isolate requires draw.tools.scene on the film");
      return;
    }
    const resolveMatches = (names, flag) => {
      const matched = new Set();
      const pairs = (render.tools?.objects ?? []).map(pairOf).filter(([o]) => o);
      for (const rawName of names) {
        const needle = String(rawName).trim();
        if (!needle) continue;
        const lower = needle.toLowerCase();
        let foundAny = false;
        const direct = findTarget(render.tools, needle);
        if (direct && direct !== render.tools?.camera) {
          matched.add(direct);
          foundAny = true;
        }
        for (const [obj, lbl] of pairs) {
          if (lbl && lbl.toLowerCase() === lower) {
            matched.add(obj);
            foundAny = true;
          }
        }
        scene.traverse((o) => {
          if (o.name && o.name.toLowerCase() === lower) {
            matched.add(o);
            foundAny = true;
          }
        });
        if (!foundAny) log(`WARN ${flag}: no scene object matched "${needle}"`);
      }
      return [...matched];
    };
    const hiddenRoots = hideNames.length ? resolveMatches(hideNames, "--hide") : [];
    const isolatedRoots = isolateNames.length ? resolveMatches(isolateNames, "--isolate") : [];
    if (!hiddenRoots.length && !isolatedRoots.length) return;
    const prevBefore = scene.onBeforeRender;
    const prevAfter = scene.onAfterRender;
    let savedVis = null;
    scene.onBeforeRender = function (...args) {
      prevBefore?.apply(this, args);
      savedVis = [];
      if (isolatedRoots.length) {
        const keep = new Set();
        for (const root of isolatedRoots) {
          for (let p = root; p; p = p.parent) keep.add(p);
          root.traverse((c) => keep.add(c));
        }
        scene.traverse((o) => {
          if (o === scene || o.isLight || o.isCamera) return;
          if ((o.isMesh || o.isSprite || o.isPoints || o.isLine) && !keep.has(o) && o.visible) {
            savedVis.push([o, o.visible]);
            o.visible = false;
          }
        });
      }
      for (const root of hiddenRoots) {
        if (root.visible) {
          savedVis.push([root, root.visible]);
          root.visible = false;
        }
      }
    };
    scene.onAfterRender = function (...args) {
      if (savedVis) {
        for (const [o, vis] of savedVis) o.visible = vis;
        savedVis = null;
      }
      prevAfter?.apply(this, args);
    };
  };
  applyVisibilityFilters();
  installVisibleSceneMatrixGuard(render.tools?.scene);
  log(
    [`scene built in ${((performance.now() - t0) / 1000).toFixed(1)}s`, ...bakeNews(true)].join(", "),
  );
  const settleBakes = async (during) => {
    const news = bakeNews(false);
    if (!news.length && !unsaved.length) return;
    checkGpuHealth({ finish: true });
    await keepBakes();
    if (news.length) await log(`while ${during}: ${news.join(", ")}`);
  };
  if (cfg.noBake)
    log("WARN --no-bake: no bounce light was baked, so judge light and colour only on a baked still");
  tell("scene built, drawing");
  for (const v of render.variants ?? []) if (cfg.choices?.[v.id]?.set) v.set(cfg.choices[v.id].set);
  if (render.transitions) {
    const ids = render.transitions.map((x) => x.id);
    SHOTS.forEach((s, i) => {
      const fx = s.transition?.fx;
      if (i && fx && !ids.includes(fx))
        log(
          `WARN shot ${i}'s transition "${fx}" is none this film has, so that cut plays hard (shots [${i}].transition). Its transitions: bun run find --kind transition, or its own passed to makeTransitions`,
        );
    });
  }
  const shotStarts = SHOTS.slice(1).map((s) => s.t);
  const cuts = renderCutTimes(shotStarts, EDIT.cam);
  const boundsAt = compileShutterBounds(timingClock.segments, cuts);
  const transitionWindows = SHOTS.map((s, i) => {
    const len = transitionLength(SHOTS, DURATION, i, render.transitions);
    return [s.t - len / 2, s.t + len / 2];
  }).filter(([a, b]) => b > a);
  const lensAt = async (t) => {
    await (render.renderFrame?.bind(render) ?? render)(t, {
      pictureVisible: false,
      layersVisible: false,
      adjustmentsVisible: false,
    });
    const lens = render.tools.camera;
    lens.updateMatrixWorld(true);
    return {
      at: lens.matrixWorld.elements.slice(12, 15),
      facing: lens.getWorldQuaternion(lens.quaternion.clone()).toArray(),
      zoom: lens.projectionMatrix.elements[5],
    };
  };
  const readsCuts = cfg.clip || cfg.finalPops || (cfg.checks ?? []).some(([name]) => name === "pops" || name === "lens");
  const pictureCuts =
    render.tools?.camera && readsCuts
      ? await pictureCutTimes(
          shotStarts,
          EDIT.cam,
          shotStarts.filter((t) => transitionWindows.some(([a, b]) => t > a && t < b)),
          lensAt,
          FPS,
        )
      : cuts;
  if (cfg.clip)
    await post(
      "/cuts",
      JSON.stringify({
        times: cuts,
        runsOn: cuts.filter((t) => !pictureCuts.includes(t)),
        variants: (render.variants ?? []).map((v) => v.id),
      }),
    );
  const builtin = {
    order: orderCheck(render, DURATION, [0, ...cuts], failOnLostContext),
    pops: popsCheck(
      render,
      pictureCuts,
      transitionWindows,
      chunksOf(DURATION, cfg.clip?.chunk ?? 30, FPS).at(-1)?.[1],
      cfg,
    ),
    motion: motionCheck(render, cfg, cuts, failOnLostContext),
    seen: seenCheck(render, cfg, failOnLostContext),
    touch: touchCheck(render, failOnLostContext),
    text: textCheck(render, cfg, failOnLostContext),
    probe: probeCheck(render, cfg, post),
    pick: pickCheck(render, cfg, canvas),
    lighting: lightingCheck(render, cfg, cuts, failOnLostContext),
    clearance: clearanceCheck(render, failOnLostContext),
    lens: lensCheck(
      render,
      pictureCuts,
      chunksOf(DURATION, cfg.clip?.chunk ?? 30, FPS).at(-1)?.[1],
      failOnLostContext,
      post,
      transitionWindows,
    ),
    "threshold-seam": thresholdSeamCheck(render, cfg, failOnLostContext),
  };
  const logCheckResult = cfg.clip ? log : checkLog;
  const lens =
    cfg.draftLens && render.tools?.scene && render.tools?.camera
      ? draftLens(render, pictureCuts, transitionWindows, post, cfg.lensSoFar)
      : null;
  const lensSays = async () => {
    for (const line of (await lens?.end()) ?? []) await log(line);
  };
  for (const [name, given] of cfg.checks ?? []) {
    const fn = render.checks?.[name] ?? builtin[name];
    if (!fn) {
      log(
        `ERROR no draw.checks.${name} (the film has: ${Object.keys(render.checks ?? {}).join(", ") || "none"}; built in: ${Object.keys(builtin).join(", ")})`,
      );
      return;
    }
    const args =
      builtin[name] && !render.checks?.[name] && typeof given[2] === "number" && given[2] > DURATION
        ? [given[0], given[1], DURATION]
        : given;
    const t1 = performance.now();
    tell(`running --check ${name}`);
    if (
      builtin[name] &&
      !render.checks?.[name] &&
      typeof args[2] === "number" &&
      args[2] > args[1]
    ) {
      const a = shotAt(args[1]),
        b = shotAt(args[2] - 1e-3);
      log(
        `heard ${args[1]}-${args[2]} s: shot ${a - 1}${b > a ? `-${b - 1}` : ""} (bun run at ${args[1]} names it)`,
      );
    }
    let checkErrored = false;
    for (const item of [await fn(...args)].flat()) {
      failOnLostContext();
      if (typeof item === "string") {
        if (item.startsWith("ERROR")) checkErrored = true;
        logCheckResult(item);
      } else {
        checkGpuHealth({ finish: true });
        await still(item.still, item.canvas, cfg.quality);
        checkGpuHealth({ finish: true });
        log(`wrote renders/${item.still}`);
      }
    }
    failOnLostContext();
    spent.checks += performance.now() - t1;
    await reportSpent();
    await settleBakes(`running --check ${name}`);
    await log(`${name} done in ${((performance.now() - t1) / 1000).toFixed(1)}s`);
    if (!(cfg.clip && checkErrored)) {
      await post(
        "/work-done",
        JSON.stringify({ kind: "check", key: checkWorkKey(name, given), name }),
      );
    }
  }
  if (cfg.inspect) {
    if (!render.tools?.free) {
      log("ERROR --inspect requires draw.tools.free on the film");
      return;
    }
    const [px, py, pz, lx, ly, lz, fov, roll] = cfg.inspect;
    Object.assign(render.tools.free, { on: true, fov, ...(roll !== undefined ? { roll } : {}) });
    render.tools.free.p.set(px, py, pz);
    render.tools.free.l.set(lx, ly, lz);
  }
  if (cfg.finalPops) {
    const tPops = performance.now();
    const span = cfg.clip?.span;
    const [from, to] = span
      ? [Math.max(0, span[0] / FPS - 0.5), Math.min(DURATION, (span[1] + 1) / FPS + 0.5)]
      : [0, DURATION];
    await log(
      `final: checking ${span ? `${from.toFixed(2)}-${to.toFixed(2)} s` : "the whole film"} for pops and foot slides`,
    );
    const found = await builtin.pops("", from, to);
    failOnLostContext();
    const lines = [...found];
    const errorAt = lines.findIndex((line) => line.startsWith("ERROR"));
    if (errorAt >= 0)
      lines.splice(
        errorAt,
        0,
        "final: nothing is encoded. Fix what the ERROR says (look at each POP and SLIDE: bun run render stills --at <s>), then run the same final again. --accept-pops <names printed in [..]> lets through only those findings: only the creator may approve them, never add it on your own.",
      );
    spent.checks += performance.now() - tPops;
    await reportSpent();
    await log(`final: pops check done in ${((performance.now() - tPops) / 1000).toFixed(1)}s`);
    for (const line of lines) await log(line);
    if (errorAt >= 0) return;
    await post("/work-done", JSON.stringify({ kind: "finalPops" }));
  }
  const hasViewCams = (cfg.stills ?? []).some((s) => s.cam);
  if (hasViewCams && !render.tools?.free) {
    log("ERROR --views requires draw.tools.free on the film");
    return;
  }

  const S = Math.max(10, Math.round(cfg.H * 0.019)),
    LH = Math.round(S * 1.35),
    PAD = Math.round(S * 0.6),
    GAP = 3,
    TOP = 12;
  const MONO = `${S}px Consolas, monospace`,
    HEAD = `bold ${Math.round(S * 0.9)}px "Segoe UI", sans-serif`,
    TAG = `bold ${Math.round(S * 0.8)}px "Segoe UI", sans-serif`;
  const wrap = (text, width) => {
    const rows = [];
    let cur = "";
    for (const w of text.split(" ")) {
      const next = cur ? `${cur} ${w}` : w;
      if (cur && ctx.measureText(next).width > width) {
        rows.push(cur);
        cur = w;
      } else cur = next;
    }
    return [...rows, cur];
  };
  const drawList = (sections) => {
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = MONO;
    const inner = ctx.measureText("0".repeat(36)).width,
      colW = inner + PAD * 2;
    ctx.font = TAG;
    const tagW = ctx.measureText("NEW").width + 6;
    let x = 12,
      y = TOP;
    for (const { head, lines } of sections) {
      ctx.font = MONO;
      const rows = lines.flatMap(({ text, fresh }) =>
        wrap(text, fresh ? inner - tagW - 5 : inner).map((r, i) => ({ r, fresh, first: i === 0 })),
      );
      const h = (rows.length + 1) * LH + PAD;
      if (y + h > cfg.H - 12 && y > TOP) {
        x += colW + GAP;
        y = TOP;
      }
      ctx.fillStyle = "rgba(0,0,0,.62)";
      ctx.beginPath();
      ctx.roundRect(x, y, colW, h, 6);
      ctx.fill();
      let ry = y + PAD / 2 + LH / 2;
      ctx.font = HEAD;
      ctx.fillStyle = "#3AA99F";
      ctx.fillText(head, x + PAD, ry);
      for (const { r, fresh, first } of rows) {
        ry += LH;
        let tx = x + PAD;
        if (fresh) {
          if (first) {
            ctx.font = TAG;
            ctx.fillStyle = "#D0A215";
            ctx.beginPath();
            ctx.roundRect(tx, ry - LH * 0.38, tagW, LH * 0.76, 3);
            ctx.fill();
            ctx.fillStyle = "#100F0F";
            ctx.fillText("NEW", tx + 3, ry);
          }
          tx += tagW + 5;
        }
        ctx.font = MONO;
        ctx.fillStyle = fresh ? "#FFFCF0" : "#CECDC3";
        ctx.fillText(r, tx, ry);
      }
      y += h + GAP;
    }
    ctx.restore();
  };

  const alive = createProgressHeartbeat({
    minIntervalMs: 5000,
    send: send("/alive"),
  });
  let acc = null;
  const whips = { frames: 0, most: 0 };
  const cost = cfg.clip ? renderCost(cuts) : null;
  let drawn = 0;
  let drewOnce = false;
  const draw = async (frame, samples, viewName = null, posed = null) => {
    const picture = await drawFrame(frame, samples, viewName, posed);
    drewOnce = true;
    failOnLostContext();
    await settleBakes(`drawing heard ${(frame / FPS).toFixed(2)} s`);
    return picture;
  };
  const drawFrame = async (frame, samples, viewName, posed) => {
    failOnLostContext();
    const t = frame / FPS;
    drawn = 0;
    if (ctx) ctx.globalAlpha = 1;
    const i = shotAt(t) - 1;
    const shutter = SHOTS[i]?.shutter;
    const shotSamples = shutterSamples(samples, shutter);
    const bounds =
      shotSamples > 1 ? boundsAt(t, SHOTS[i]?.t ?? 0, SHOTS[i + 1]?.t ?? DURATION) : null;
    let times = bounds ? shutterTimes(t, FPS, shotSamples, ...bounds, shutter) : [t];
    const pupils = apertureSamples(
      !cfg.draft && render.tools?.apertureSampling ? (shutter?.apertureSamples ?? 1) : 1,
      frame,
    );
    if (times.length === 1 && pupils.length === 1) {
      if (render.renderFrame) await render.renderFrame(t);
      else render(t);
      drawn = 1;
      alive(frame);
      if (!cfg.draft) return canvas;
      ctx.drawImage(canvas, 0, 0);
      await posed?.();
    } else {
      const three = render.tools?.renderer;
      if (!acc) {
        const gl = three?.getContext?.();
        acc = gl
          ? makeAccumulator(gl.drawingBufferWidth, gl.drawingBufferHeight, gl, () =>
              three.resetState(),
            )
          : makeAccumulator(cfg.W, cfg.H);
        log(
          `camera samples: averaged ${gl ? "in the film's own WebGL context" : "in a context of its own (the film shares no draw.tools.renderer: slower)"}`,
        );
      }
      acc.reset();
      const camera = render.tools?.camera;
      let prevPose = null;
      let whipped = false;
      let judged = false;
      let subSamplesSinceYield = 0;
      let lastYieldAt = performance.now();
      for (let k = 0; k < times.length; k++) {
        for (let p = 0; p < pupils.length; p++) {
          failOnLostContext();
          const aperture = pupils[p];
          const half = times.length > 1 ? (times[1] - times[0]) / 2 : 0;
          const sample = {
            index: k * pupils.length + p,
            count: times.length * pupils.length,
            open: times[0] - half,
            close: times[times.length - 1] + half,
          };
          const options = aperture ? { aperture, layerTime: t, sample } : { layerTime: t, sample };
          if (render.renderFrame) await render.renderFrame(times[k], options);
          else render(times[k], options);
          drawn++;
          alive(frame);
          acc.add(canvas);
          gl?.flush?.();
          subSamplesSinceYield++;
          if (subSamplesSinceYield >= 4 || performance.now() - lastYieldAt > 250) {
            checkGpuHealth({ finish: true });
            await new Promise((r) => setTimeout(r, 0));
            subSamplesSinceYield = 0;
            lastYieldAt = performance.now();
          }
        }
        const e = camera?.matrixWorld?.elements;
        const moving = e && bounds && times.length >= 2 && times.length < MAX_SHUTTER_SAMPLES;
        const look = render.tools?.look;
        const focusDist =
          moving &&
          (render.tools?.optics?.focusM ??
            (look ? Math.hypot(e[12] - look.x, e[13] - look.y, e[14] - look.z) : undefined));
        const now = moving && {
          facing: [-e[8], -e[9], -e[10]],
          pos: [e[12], e[13], e[14]],
          focusDist,
        };
        const fov = camera?.fov;
        if (posed && !judged && (times[k] > t - 1e-6 || k === times.length - 1)) {
          judged = true;
          await posed();
        }
        if (!now) continue;
        if (prevPose) {
          const more = samplesForMotion(times.length, prevPose, now, fov, cfg.H);
          if (more > times.length) {
            times = shutterTimes(t, FPS, more, ...bounds, shutter);
            if (!whipped) {
              whips.frames++;
              whipped = true;
            }
            whips.most = Math.max(whips.most, times.length);
            acc.reset();
            checkGpuHealth({ finish: true });
            await new Promise((r) => setTimeout(r, 0));
            subSamplesSinceYield = 0;
            lastYieldAt = performance.now();
            prevPose = null;
            k = -1;
            continue;
          }
        }
        prevPose = now;
      }
      const resolved = acc.resolve();
      if (!cfg.draft) return resolved;
      ctx.drawImage(resolved, 0, 0);
    }
    const ms = Math.round(t * 1000);
    const label = `${String(Math.floor(ms / 60000)).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}.${String(ms % 1000).padStart(3, "0")}`;
    const n = shotAt(t),
      shot = SHOTS[n - 1] ?? {},
      about = [shot.size, shot.what].filter((x) => typeof x === "string").join(" · ");
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.fillStyle = "#000";
    ctx.fillRect(0, cfg.H, cfg.W, BAR);
    const y = cfg.H + BAR / 2,
      F = Math.round(BAR * 0.62);
    ctx.font = `bold ${F}px Consolas, monospace`;
    ctx.fillStyle = "#fff";
    ctx.fillText(label, 14, y);
    const x = 14 + ctx.measureText(label).width + F;
    ctx.font = `${Math.round(F * 0.8)}px Consolas, monospace`;
    ctx.fillStyle = "#b8b6ad";
    let text = `${viewName ? `view ${viewName} · ` : ""}shot ${n - 1}${about ? ` · ${about}` : ""}`;
    while (text.length > 4 && ctx.measureText(text).width > cfg.W - x - 14)
      text = `${text.slice(0, -2)}…`;
    ctx.fillText(text, x, y);
    ctx.restore();
    if (render.describe && cfg.list) drawList(render.describe(t));
    return out;
  };

  const renderStill = async (s) => {
    failOnLostContext();
    if (!cfg.crop) {
      const pic = await draw(s.frame, cfg.stillSamples ?? 1, s.view);
      checkGpuHealth({ finish: true });
      await still(s.name, pic, cfg.quality);
      alive(s.name);
      checkGpuHealth({ finish: true });
      return;
    }
    const cam = render.tools?.camera;
    if (!cam?.setViewOffset) {
      log("WARN --crop requires draw.tools.camera on the film; rendering uncropped");
      const pic = await draw(s.frame, cfg.stillSamples ?? 1, s.view);
      checkGpuHealth({ finish: true });
      await still(s.name, pic, cfg.quality);
      alive(s.name);
      checkGpuHealth({ finish: true });
      return;
    }
    const cameras = new Set<OffsettableCamera>([cam]);
    render.tools?.scene?.traverse((object) => {
      const candidate = object as unknown as Partial<OffsettableCamera>;
      if (typeof candidate.setViewOffset === "function")
        cameras.add(candidate as OffsettableCamera);
    });
    const cropped = await withCropViewOffset([...cameras], cfg.W, cfg.H, cfg.crop, async (view) => {
      const rendered = await draw(s.frame, cfg.stillSamples ?? 1, s.view);
      checkGpuHealth({ finish: true });
      if (view.outWidth === cfg.W && view.outHeight === cfg.H) return rendered;
      const outCrop = document.createElement("canvas");
      outCrop.width = view.outWidth;
      outCrop.height = view.outHeight + BAR;
      const cctx = outCrop.getContext("2d");
      cctx.drawImage(
        rendered,
        0,
        0,
        view.outWidth,
        view.outHeight,
        0,
        0,
        view.outWidth,
        view.outHeight,
      );
      if (BAR)
        cctx.drawImage(
          rendered,
          0,
          cfg.H,
          view.outWidth,
          BAR,
          0,
          view.outHeight,
          view.outWidth,
          BAR,
        );
      return outCrop;
    });
    checkGpuHealth({ finish: true });
    await still(s.name, cropped, cfg.quality);
    alive(s.name);
    checkGpuHealth({ finish: true });
  };

  const free = hasViewCams ? render.tools.free : null;
  const savedFree = free
    ? {
        scalars: Object.fromEntries(Object.entries(free).filter(([k]) => k !== "p" && k !== "l")),
        p: [free.p.x, free.p.y, free.p.z],
        l: [free.l.x, free.l.y, free.l.z],
      }
    : null;
  const restoreFree = () => {
    if (!free || !savedFree) return;
    for (const k of Object.keys(free)) {
      if (k !== "p" && k !== "l" && !(k in savedFree.scalars)) delete free[k];
    }
    Object.assign(free, savedFree.scalars);
    free.p.set(...savedFree.p);
    free.l.set(...savedFree.l);
  };
  const setFalseColor =
    typeof render.tools?.post?.setFalseColor === "function"
      ? render.tools.post.setFalseColor.bind(render.tools.post)
      : typeof render.tools?.setFalseColor === "function"
        ? render.tools.setFalseColor.bind(render.tools)
        : null;
  if (cfg.falseColor && (cfg.stills ?? []).length) {
    if (setFalseColor) setFalseColor(true);
    else log("WARN --false-color requires draw.tools.post.setFalseColor on the film");
  }
  try {
    for (const s of cfg.stills ?? []) {
      if (s.cam && free) {
        const [px, py, pz, lx, ly, lz, fov, roll] = s.cam;
        if (roll === undefined && savedFree && !("roll" in savedFree.scalars)) delete free.roll;
        Object.assign(free, {
          on: true,
          fov,
          ...(roll !== undefined
            ? { roll }
            : savedFree && "roll" in savedFree.scalars
              ? { roll: savedFree.scalars.roll }
              : {}),
        });
        free.p.set(px, py, pz);
        free.l.set(lx, ly, lz);
      }
      const first = !drewOnce,
        started = performance.now();
      try {
        await renderStill(s);
      } finally {
        if (s.cam) restoreFree();
        spent[first ? "firstFrame" : "draw"] += performance.now() - started;
        if (!first) spent.frames++;
        await reportSpent();
      }
    }
  } finally {
    if (cfg.falseColor && setFalseColor) setFalseColor(false);
  }

  const sendTelemetry = async () => {
    const mem = render.tools?.renderer?.info?.memory;
    await reportSpent();
    await post(
      "/telemetry",
      JSON.stringify({
        textures: typeof mem?.textures === "number" ? mem.textures : null,
        geometries: typeof mem?.geometries === "number" ? mem.geometries : null,
        W: cfg.W,
        H: cfg.H,
        draft: Boolean(cfg.draft),
        samples: cfg.clip?.samples ?? cfg.stillSamples ?? 1,
        accumMode: acc?.mode ?? null,
      }),
    ).catch(() => {});
  };
  const finishCleanly = async (chunkTotal) => {
    checkGpuHealth({ finish: true });
    await sendTelemetry();
    if (acc) {
      acc.dispose();
      acc = null;
    }
    checkGpuHealth({ finish: false });
    await done(chunkTotal);
    try {
      window.close();
    } catch {}
  };

  try {
    const chunks = chunkCount;
    const encodeStream = async (targetMeta, first, last, bitrate) => {
      const { result } = await encodeChunkFrames({
        first,
        last,
        fps: FPS,
        bitrate,
        keyFrameInterval: cfg.clip.keyFrameInterval,
        encoderMode: cfg.encoder ?? "auto",
        draw: async (f) => {
          if (f === first) await lens?.begin(first);
          const openingFrame = !drewOnce,
            started = performance.now();
          const pic = await draw(f, cfg.clip.samples, null, lens && (() => lens.frame(f)));
          if (openingFrame) spent.firstFrame += performance.now() - started;
          if (f === first || f === last || (f - first) % 15 === 0) {
            checkGpuHealth({ finish: true });
          }
          return pic;
        },
        createSample: (pic, opts) => new VideoSample(pic, opts),
        createPipeline: async ({ bitrate: rate, keyFrameInterval, hardwareAcceleration }) => {
          const startRes = await post("/stream-start", JSON.stringify(targetMeta));
          const { id } = await startRes.json();
          const writable = new WritableStream({
            async write(chunk) {
              failOnLostContext();
              await post(`/stream-write/${id}?pos=${chunk.position}`, chunk.data);
            },
          });
          const output = new Output({
            format: new Mp4OutputFormat({ fastStart: false }),
            target: new StreamTarget(writable, { chunked: true, chunkSize: 8 * 1024 * 1024 }),
          });
          const source = new VideoSampleSource(
            buildVideoSourceConfig({
              bitrate: rate,
              hardwareAcceleration,
              keyFrameInterval,
            }),
          );
          output.addVideoTrack(source, { frameRate: FPS });
          return {
            start: () => output.start(),
            add: (sample) => source.add(sample),
            finalize: async () => {
              await output.finalize();
              checkGpuHealth({ finish: true });
              const finishRes = await post(`/stream-finish/${id}`, "");
              return { recycle: finishRes.headers.get("x-recycle-chrome") === "1" };
            },
            cancel: async () => {
              await output.cancel().catch(() => {});
              await post(`/stream-abort/${id}`, "").catch(() => {});
            },
          };
        },
        onFrameDone: (f, elapsedMs) => {
          cost.add(f / FPS, elapsedMs - (lens?.took() ?? 0), drawn);
          alive(f);
        },
        onWarn: (message) => log(message),
      });
      checkGpuHealth({ finish: true });
      return result;
    };
    const encodeTo = async (targetMeta, name, first, last) => {
      const started = performance.now(),
        firstBefore = spent.firstFrame;
      const report = () => {
        spent.stream += performance.now() - started - (spent.firstFrame - firstBefore);
        return reportSpent();
      };
      try {
        const result = await encodeStream(targetMeta, first, last, cfg.clip.bitrate);
        await report();
        return { ok: true, recycle: Boolean(result?.recycle) };
      } catch (error) {
        await report();
        const range = `${(first / FPS).toFixed(2)}s-${(last / FPS).toFixed(2)}s`;
        const detail =
          error instanceof Error
            ? error.stack?.includes(error.message)
              ? error.stack
              : `${error.name}: ${error.message}${error.stack ? `\n${error.stack}` : ""}`
            : String(error);
        await log(`ERROR ${name} (frames ${first}-${last}, ${range}): ${detail}`);
        return { ok: false, recycle: false };
      }
    };
    const whipped = () => {
      const said = whips.frames ? ` (${whips.frames} fast-turning frames up to x${whips.most})` : "";
      whips.frames = whips.most = 0;
      return said;
    };
    if (cfg.clip?.span) {
      const started = performance.now(),
        first = cfg.clip.span[0],
        last = Math.min(cfg.clip.span[1], ranges.at(-1)[1]);
      if (first > last) {
        log(
          `ERROR --span starts at frame ${first}, after the film's last (${last}, ${(last / FPS).toFixed(2)} s): give it a second before that`,
        );
        return;
      }
      const res = await encodeTo({ target: "span" }, "span", first, last);
      if (!res.ok) return;
      log(
        `span: ${last - first + 1} frames x${cfg.clip.samples}${whipped()} in ${((performance.now() - started) / 1000).toFixed(1)}s`,
      );
      await lensSays();
      const said = cost.line();
      if (said) log(said);
      await finishCleanly(undefined);
      return;
    }
    if (cfg.clip) {
      const todo = cfg.clip.only ?? Array.from({ length: chunks }, (_, i) => i);
      const kept = todo.filter((i) => cfg.clip.unchanged?.includes(i));
      const earlier = kept.filter((i) => !cfg.clip.drawnNow?.includes(i));
      if (earlier.length)
        log(
          `${earlier.length > 1 ? "chunks" : "chunk"} ${earlier.join(", ")}: unchanged since rendered, kept (--chunks ${earlier[0]} renders one again anyway)`,
        );
      if (earlier.length && lens)
        log(
          `lens: the kept frames are not checked again, this does: bun run render stills --check lens:${+(ranges[earlier[0]][0] / FPS).toFixed(2)},${+((ranges[earlier.at(-1)][1] + 1) / FPS).toFixed(2)}`,
        );
      const pending = todo.filter((i) => !kept.includes(i));
      for (let pos = 0; pos < pending.length; pos++) {
        const index = pending[pos];
        if (index >= chunks) {
          log(`no chunk ${index}: the film has ${chunks}`);
          continue;
        }
        const started = performance.now(),
          [first, last] = ranges[index];
        const res = await encodeTo({ target: "chunk", index }, `chunk ${index}`, first, last);
        if (!res.ok) return;
        log(
          `chunk ${index}: ${last - first + 1} frames x${cfg.clip.samples}${whipped()} in ${((performance.now() - started) / 1000).toFixed(1)}s`,
        );
        await lensSays();
        const moreRemaining = pending.slice(pos + 1).some((idx) => idx < chunks);
        if (res.recycle && moreRemaining) {
          await sendTelemetry();
          if (acc) {
            acc.dispose();
            acc = null;
          }
          await post("/recycle", String(chunks));
          try {
            window.close();
          } catch {}
          return;
        }
      }
      const said = cost.line();
      if (said) log(said);
    }
    await finishCleanly(cfg.clip ? chunks : undefined);
  } finally {
    if (acc) {
      acc.dispose();
      acc = null;
    }
  }
})();
