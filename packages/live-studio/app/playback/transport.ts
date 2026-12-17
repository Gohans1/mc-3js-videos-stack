import { AWAY, SMALL_SOUND } from "../core/device";
import { shotIndex } from "../core/film";
import { DURATION, SHOTS_OUT as SHOTS } from "../core/filmMeta";
import { wait } from "../core/net";
import { S } from "../core/state";
import { stored } from "../core/storage";
import { get, say, set } from "../core/store";
import { AUDIO_TIME_STEP, FPS } from "../core/time";
import { ensureBeatSounds, warmTrialAudio } from "../options/options";
import {
  activeCompareVideo,
  applyCompareVideoAudioState,
  compareHooks,
  comparePlaybackEnd,
  compareStudioOffset,
  compareVideoDuration,
  compareVideoEffectiveAudio,
  compareVideoPlayable,
  compareVideoUsesMediaClock,
  isLiveCompareVideoSynced,
  pauseCompareVideoPlayback,
  startCompareVideoPlayback,
  syncCompareReferenceAudio,
  syncCompareVideoElement,
} from "../picture/compare-video";
import {
  filmToVideoTime,
  isCompareVideoTail,
  videoToFilmTime,
} from "../picture/compare-video-model";
import { audioClock, restart as restartAudioClock, resumeAudio, tickAudioClock } from "../sound/clock";
import { prepareLivePlayback, releaseFailedAudioReads, stopMixerPreviews } from "../sound/mixer";
import { stopAudition, studioPlaybackEnd } from "../sound/sound";

export const MIX_URL = SMALL_SOUND ? "/api/mix_small.webm" : "/api/mix.wav";
const pastMix = (audio: HTMLAudioElement, time: number) =>
  Number.isFinite(audio.duration) && time >= audio.duration - 0.05;
const seekMix = (audio: HTMLAudioElement, time: number) => {
  const target = Math.max(0, time);
  if (Math.abs(audio.currentTime - target) >= AUDIO_TIME_STEP / 2) audio.currentTime = target;
};
const canPlayTimelineAudio = (time: number) =>
  time >= 0 && (get().liveLanes || (time >= DURATION && time < studioPlaybackEnd()));
const startSound = () => {
  const audio = S.el.audio;
  if (!audio.src || audio.error) return false;
  const time = S.t + compareStudioOffset();
  if (time < 0 || pastMix(audio, time)) {
    audio.pause();
    return time < 0;
  }
  seekMix(audio, time);
  audio.play().catch(() => {});
  return true;
};
const startStudioAudio = () => {
  const audio = S.el.audio;
  releaseFailedAudioReads();
  if (audio.paused && !startSound() && !canPlayTimelineAudio(S.t + compareStudioOffset()))
    say("The sound ends before the film; wait for the remix");
  resumeAudio();
  void warmTrialAudio();
  void ensureBeatSounds(true);
};
const SHUTTLE = [1, 2, 4, 8];
type ForwardMode =
  | { kind: "playing"; looping: boolean }
  | { kind: "shuttle-forward"; rate: number; looping: boolean; banner: string };
type TransportMode =
  | { kind: "paused" }
  | ForwardMode
  | { kind: "buffering"; target: ForwardMode; looping: boolean; timer: number }
  | {
      kind: "shuttle-backward";
      rate: number;
      fromTime: number;
      startedAtMs: number;
      looping: boolean;
      banner: string;
    };
const STALL_WALL_GAP_SEC = 0.5;
const STALL_JUMP_MIN_SEC = 0.5;
const STALL_CLAMP_STEP_SEC = 0.1;

export interface PlaybackStallClampInput {
  prevT: number;
  nextT: number;
  lastTickWallMs: number;
  nowMs: number;
  rate: number;
  hidden: boolean;
  playbackEnd: number;
}

export interface PlaybackStallClampResult {
  nextT: number;
  clamped: boolean;
  resyncAudio: boolean;
}

export const resolvePlaybackStallClamp = ({
  prevT,
  nextT,
  lastTickWallMs,
  nowMs,
  rate,
  hidden,
  playbackEnd: end,
}: PlaybackStallClampInput): PlaybackStallClampResult => {
  if (hidden || lastTickWallMs <= 0) {
    return { nextT, clamped: false, resyncAudio: false };
  }
  const safeRate = Math.max(0.05, Number.isFinite(rate) ? rate : 1);
  const wallGapSec = (nowMs - lastTickWallMs) / 1000;
  const jumpSec = nextT - prevT;
  if (
    wallGapSec > STALL_WALL_GAP_SEC &&
    jumpSec > Math.max(STALL_JUMP_MIN_SEC, STALL_JUMP_MIN_SEC * safeRate)
  ) {
    const step = Math.min(STALL_CLAMP_STEP_SEC, STALL_CLAMP_STEP_SEC * safeRate);
    const maxT = Math.max(0, end - AUDIO_TIME_STEP);
    return {
      nextT: Math.min(maxT, prevT + step),
      clamped: true,
      resyncAudio: true,
    };
  }
  return { nextT, clamped: false, resyncAudio: false };
};

let lastTickWallMs = 0;
const resetStallClock = () => {
  lastTickWallMs = 0;
};

let mode: TransportMode = { kind: "paused" };
const BUFFERING_STATUS = "Loading audio at the playhead…";
const shuttleRate = () =>
  mode.kind === "shuttle-forward" ? mode.rate : mode.kind === "shuttle-backward" ? -mode.rate : 0;
const isForwardPlaying = () => mode.kind === "playing" || mode.kind === "shuttle-forward";
const activeRate = () => (mode.kind === "shuttle-forward" ? mode.rate : get().rate);
const inside = () => {
  const r = get().inOut;
  return !!r && S.t >= r[0] - 1e-6 && S.t < r[1];
};
const syncClock = (rate = activeRate()) => {
  S.clockStart = performance.now() - (S.t * 1000) / Math.max(0.05, rate);
};
const elapsedTime = (rate: number) => ((performance.now() - S.clockStart) / 1000) * rate;
const mixUnavailable = (audio: HTMLAudioElement, time: number) =>
  !audio.src || !!audio.error || pastMix(audio, time) || (audio.readyState === 0 && get().liveLanes);
audioClock.fallback = () => {
  if (!isForwardPlaying() || compareVideoUsesMediaClock()) return null;
  const offset = compareStudioOffset();
  const time = S.t + offset;
  if (!canPlayTimelineAudio(time) || !mixUnavailable(S.el.audio, time)) return null;
  const speed = activeRate();
  return { now: elapsedTime(speed) + offset, speed };
};
const clearShuttleUi = (prev: TransportMode) => {
  if (prev.kind !== "shuttle-forward" && prev.kind !== "shuttle-backward") return;
  S.el.audio.playbackRate = get().rate;
  if (get().status === prev.banner) say("", 0);
};
const setMode = (next: TransportMode) => {
  const prev = mode;
  mode = next;
  resetStallClock();
  if (prev.kind === "buffering") {
    clearTimeout(prev.timer);
    if (get().status === BUFFERING_STATUS) say("", 0);
  }
  S.shuttle = shuttleRate();
  S.playing = next.kind !== "paused";
  if (next.kind !== "shuttle-forward" && next.kind !== "shuttle-backward") clearShuttleUi(prev);
};
const hasAudioFrame = (audio: HTMLAudioElement) => audio.readyState >= 2;
const tickStudioAudio = (rate: number, nowMs: number) => {
  const audio = S.el.audio;
  const offset = compareStudioOffset();
  const prevT = S.t;
  const time = prevT + offset;
  let nextT = prevT;
  let advanced = false;
  if (!audio.paused && hasAudioFrame(audio)) {
    nextT = audio.currentTime - offset;
    advanced = true;
  } else if (time < 0 || mixUnavailable(audio, time)) {
    nextT = elapsedTime(rate);
    advanced = true;
  } else {
    syncClock(rate);
    if (audio.ended && hasAudioFrame(audio) && time >= 0 && !pastMix(audio, time)) {
      startSound();
      restartAudioClock();
      tickAudioClock();
    }
    return;
  }
  const resolved = resolvePlaybackStallClamp({
    prevT,
    nextT,
    lastTickWallMs,
    nowMs,
    rate,
    hidden: document.hidden,
    playbackEnd: playbackEnd(),
  });
  S.t = resolved.nextT;
  if (resolved.resyncAudio) {
    const clampedTime = S.t + offset;
    if (hasAudioFrame(audio)) {
      if (clampedTime < 0 || pastMix(audio, clampedTime)) {
        seekMix(audio, clampedTime);
        audio.pause();
      } else if (audio.paused) {
        startSound();
      } else {
        seekMix(audio, clampedTime);
      }
    }
    syncClock(rate);
    restartAudioClock();
    tickAudioClock();
    return;
  }
  if (!audio.paused && hasAudioFrame(audio)) {
    syncClock(rate);
  } else if (advanced && time < 0 && S.t + offset >= 0 && hasAudioFrame(audio)) {
    startSound();
  }
};
const markPlayheadDirty = () => {
  S.sceneDirty = true;
  S.overlayDirty = true;
  S.timelineDirty = true;
};
const seekListeners = new Set<() => void>();
export const onSeek = (fn: () => void) => {
  seekListeners.add(fn);
  return () => {
    seekListeners.delete(fn);
  };
};
export const seekLimit = () => Math.max(0, DURATION - 0.01);
export const playbackEnd = () =>
  get().compareVideoMode ? comparePlaybackEnd() : studioPlaybackEnd();
export const seekExact = (x: number) => {
  const previous = S.t;
  resetStallClock();
  const endInset = get().compareVideoMode ? 0.01 : AUDIO_TIME_STEP;
  S.t = Math.max(0, Math.min(playbackEnd() - endInset, x));
  const audio = S.el.audio;
  const inCompare = Boolean(activeCompareVideo());
  const rate = activeRate();
  let compareOutside: "before" | "after" | null = null;
  if (inCompare) {
    compareOutside = syncCompareVideoElement(S.t, { forceSeek: true, rate }).outside;
  }
  if (!compareVideoUsesMediaClock()) {
    if (audio.readyState > 0) {
      const time = S.t + compareStudioOffset();
      seekMix(audio, time);
      if (time < 0 || pastMix(audio, time)) audio.pause();
    }
  }
  if (mode.kind === "shuttle-backward") {
    mode = { ...mode, fromTime: S.t, startedAtMs: performance.now() };
  } else if (S.t !== previous && mode.kind === "buffering") {
    startForward(mode.target);
  } else if (
    (mode.kind === "playing" || mode.kind === "shuttle-forward") &&
    (S.t === previous || !bufferForward(mode))
  ) {
    if (inCompare && compareVideoUsesMediaClock()) {
      if (compareOutside === null) startCompareVideoPlayback(rate);
    } else if (audio.paused && audio.readyState > 0) {
      startSound();
    }
  }
  syncClock(rate);
  if (isForwardPlaying()) restartAudioClock();
  if (S.t !== previous) for (const fn of seekListeners) fn();
  markPlayheadDirty();
};
export const seek = (x: number) => seekExact(Math.round(x * FPS) / FPS);
export const skipCompareVideo = (direction: -1 | 1) => {
  const item = activeCompareVideo();
  const duration = compareVideoDuration();
  if (!item || duration <= 0 || !compareVideoPlayable()) return;
  const end = item.startSec + Math.max(0, duration - 0.01);
  const current = Math.max(item.startSec, Math.min(end, S.t));
  seekExact(Math.max(item.startSec, Math.min(end, current + direction * 5)));
};
const atCompareVideoEnd = (item: { startSec: number }, dur: number, t = S.t) => {
  const { t: videoTime } = filmToVideoTime(t, item.startSec, dur);
  return isCompareVideoTail(videoTime, dur);
};
const stopIfCompareEnded = (loopingNow: boolean) => {
  const compareItem = activeCompareVideo();
  if (!compareItem || compareVideoEffectiveAudio() !== "video") return false;
  const dur = compareVideoDuration();
  if (!atCompareVideoEnd(compareItem, dur)) return false;
  const r = get().inOut;
  if (loopingNow && r && r[0] < compareItem.startSec + dur - 0.02) {
    S.t = r[0];
    return false;
  }
  if (S.playing) setPlaying(false);
  else say("End of compare video — scrub back or switch audio to Live mix", 3000);
  return true;
};

const comparePauseTime = () => {
  const item = activeCompareVideo(),
    video = S.el.compareVideo;
  if (
    !isForwardPlaying() ||
    !item ||
    !isLiveCompareVideoSynced(video, item) ||
    video.paused ||
    video.seeking ||
    !compareVideoUsesMediaClock()
  )
    return S.t;
  const duration = compareVideoDuration();
  const { t, outside } = filmToVideoTime(S.t, item.startSec, duration);
  return outside || isCompareVideoTail(t, duration)
    ? S.t
    : videoToFilmTime(video.currentTime, item.startSec, comparePlaybackEnd());
};

export const stopAudioPreview = () => {
  stopMixerPreviews();
  stopAudition();
};

const forwardRate = (target: ForwardMode) =>
  target.kind === "shuttle-forward" ? target.rate : get().rate;
const forwardEnd = ({ looping }: ForwardMode) => {
  const out = looping ? get().inOut?.[1] : undefined;
  return Math.min(playbackEnd(), out ?? Infinity) + compareStudioOffset();
};
audioClock.endTime = () =>
  mode.kind === "playing" || mode.kind === "shuttle-forward" ? forwardEnd(mode) : Infinity;
const beginForward = (target: ForwardMode) => {
  const audio = S.el.audio;
  setMode(target);
  set({ playing: true });
  const rate = forwardRate(target);
  audio.playbackRate = rate;
  syncClock(rate);
  if (target.kind === "shuttle-forward") say(target.banner, 0);
  if (activeCompareVideo()) startCompareVideoPlayback(rate);
  if (compareVideoUsesMediaClock()) audio.pause();
  else {
    startStudioAudio();
    tickAudioClock();
  }
};

const COLD_START_WAIT_MS = 1500;
const waitForAudio = (target: ForwardMode, pending: Promise<unknown>) => {
  pauseCompareVideoPlayback();
  S.el.audio.pause();
  resumeAudio();
  const failed = () => {
    if (mode !== buffered) return;
    updatePlayback(false, false);
    say("Audio is still loading. Press Play to retry.");
  };
  const proceed = () => {
    if (mode !== buffered) return;
    if (S.clipExporting) {
      updatePlayback(false, false);
      return;
    }
    beginForward(target);
  };
  const buffered = {
    kind: "buffering" as const,
    target,
    looping: target.looping,
    timer: window.setTimeout(proceed, COLD_START_WAIT_MS),
  };
  setMode(buffered);
  set({ playing: true });
  say(BUFFERING_STATUS, 0);
  restartAudioClock();
  void pending.then(proceed, failed);
};

const shouldBufferStudioAudio = () => !get().muted && !compareVideoUsesMediaClock();
const bufferForward = (target: ForwardMode) => {
  if (!shouldBufferStudioAudio()) return false;
  releaseFailedAudioReads();
  const pending = prepareLivePlayback(S.t + compareStudioOffset(), forwardRate(target), forwardEnd(target));
  if (!pending) return false;
  waitForAudio(target, pending);
  return true;
};

const startForward = (target: ForwardMode) => {
  if (!bufferForward(target)) beginForward(target);
};

const updatePlayback = (p: boolean, clearPreview: boolean) => {
  if (
    !S.el ||
    (p && (S.clipExporting || (get().compareVideoMode ? !compareVideoPlayable() : !S.render)))
  )
    return;
  if (p) {
    const looping = inside();
    if (stopIfCompareEnded(looping)) return;
    if (clearPreview) stopAudioPreview();
    startForward({ kind: "playing", looping });
    return;
  }
  const audio = S.el.audio;
  let pauseTime = S.t;
  if (compareVideoUsesMediaClock()) pauseTime = comparePauseTime();
  else if (isForwardPlaying() && !audio.paused && !audio.seeking && hasAudioFrame(audio)) {
    pauseTime = resolvePlaybackStallClamp({
      prevT: S.t,
      nextT: audio.currentTime - compareStudioOffset(),
      lastTickWallMs,
      nowMs: performance.now(),
      rate: activeRate(),
      hidden: document.hidden,
      playbackEnd: playbackEnd(),
    }).nextT;
  }
  if (clearPreview && S.playing) stopAudioPreview();
  pauseCompareVideoPlayback();
  audio.pause();
  setMode({ kind: "paused" });
  set({ playing: false });
  if (activeCompareVideo()) {
    S.t = pauseTime;
    syncClock();
    markPlayheadDirty();
  } else seekExact(pauseTime);
};
export const setPlaying = (p: boolean) => updatePlayback(p, true);
export const pauseForAudition = () => {
  if (S.dragging) S.dragging.resume = false;
  stopMixerPreviews();
  if (S.playing) updatePlayback(false, false);
};
compareHooks.pause = () => setPlaying(false);
compareHooks.seek = seekExact;
export const shuttleOn = (d: -1 | 1) => {
  if (
    !S.el ||
    S.clipExporting ||
    (get().compareVideoMode ? !compareVideoPlayable() : !S.render)
  )
    return;
  const loopNow = mode.kind !== "paused" ? mode.looping : inside();
  if (d > 0 && stopIfCompareEnded(loopNow)) return;
  stopAudioPreview();
  const currentShuttle = shuttleRate();
  const faster = mode.kind !== "paused" && Math.sign(currentShuttle || 1) === d;
  const v = faster
    ? (SHUTTLE.find((x) => x > Math.abs(currentShuttle || 1)) ?? SHUTTLE.at(-1)!)
    : 1;
  const banner = `${d > 0 ? "Forward" : "Backward"} ${v}× (K stops)`;
  if (d > 0) {
    startForward({ kind: "shuttle-forward", rate: v, looping: loopNow, banner });
    return;
  }
  setMode({
    kind: "shuttle-backward",
    rate: v,
    fromTime: S.t,
    startedAtMs: performance.now(),
    looping: loopNow,
    banner,
  });
  set({ playing: true });
  pauseCompareVideoPlayback();
  S.el.audio.pause();
  say(banner, 0);
};
export const reloadNow = () => {
  stored.set("t", String(S.t), sessionStorage);
  location.reload();
};
export const togglePlay = () => {
  const play = mode.kind === "paused";
  if (play && S.clipExporting) return;
  if (S.dragging) S.dragging.resume = play;
  setPlaying(play);
};
export const stopPlayback = () => {
  if (S.dragging) S.dragging.resume = false;
  if (S.playing) setPlaying(false);
  else stopAudioPreview();
};
export const step = (seconds: number) => seek(S.t + seconds);
export const jumpShot = (d: number) => {
  if (!SHOTS.length) return;
  const i = shotIndex(S.t);
  seek(
    d < 0 && S.t - SHOTS[i].t > 0.4
      ? SHOTS[i].t
      : SHOTS[Math.max(0, Math.min(SHOTS.length - 1, i + d))].t,
  );
};
export const setRate = (r: number) => {
  const a = S.el.audio;
  a.defaultPlaybackRate = a.playbackRate = r;
  const effective = mode.kind === "shuttle-forward" ? mode.rate : r;
  if (S.el.compareVideo) {
    try {
      S.el.compareVideo.playbackRate = effective;
    } catch {}
  }
  syncClock(effective);
  set({ rate: r });
};

let mixMetadata: AbortController | null = null;
const setAudio = (url: string) => {
  const audio = S.el.audio;
  mixMetadata?.abort();
  mixMetadata = new AbortController();
  audio.addEventListener(
    "loadedmetadata",
    () => {
      if (isForwardPlaying() && !compareVideoUsesMediaClock()) startSound();
      else seekMix(audio, S.t + compareStudioOffset());
    },
    { once: true, signal: mixMetadata.signal },
  );
  audio.src = url;
};
type MixLoad =
  | { kind: "idle" | "ready" | "unavailable" }
  | { kind: "downloading" | "backoff"; request: AbortController };
let mixLoad: MixLoad = { kind: "idle" };
let mixBlob = "";
export const loadWholeMix = async () => {
  if ("request" in mixLoad) mixLoad.request.abort();
  const request = new AbortController();
  for (let tries = 0; !request.signal.aborted; tries++) {
    mixLoad = { kind: "downloading", request };
    try {
      const r = await fetch(MIX_URL, { signal: request.signal });
      if (request.signal.aborted) return;
      if (r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429) {
        void r.body?.cancel().catch(() => {});
        mixLoad = { kind: "unavailable" };
        say(
          r.status === 404 ? "No sound mix is available yet" : `Could not load sound (HTTP ${r.status})`,
        );
        return;
      }
      if (!r.ok || !r.body) throw new Error(String(r.status));
      const total = Number(r.headers.get("content-length")),
        reader = r.body.getReader(),
        parts: Uint8Array<ArrayBuffer>[] = [];
      for (let got = 0; ;) {
        const { done, value } = await reader.read();
        if (request.signal.aborted) return;
        if (done) break;
        parts.push(value);
        got += value.length;
        if (total) say(`Loading sound ${Math.round((got / total) * 100)}%`, 0);
      }
      URL.revokeObjectURL(mixBlob);
      const type = r.headers.get("content-type") ?? (SMALL_SOUND ? "audio/webm" : "audio/wav");
      mixBlob = URL.createObjectURL(new Blob(parts, { type }));
      setAudio(mixBlob);
      mixLoad = { kind: "ready" };
      say("Sound loaded");
      return;
    } catch {
      if (request.signal.aborted) return;
      mixLoad = { kind: "backoff", request };
      say(`Connection unstable. Retrying sound (${tries + 1})…`, 0);
      await wait(2000);
    }
  }
};
export const loadMix = () => {
  if (AWAY) loadWholeMix();
  else setAudio(`${MIX_URL}?${Date.now()}`);
};
const keepSound = () => {
  if (compareVideoUsesMediaClock()) {
    const compareItem = activeCompareVideo();
    if (!compareItem) return;
    syncCompareReferenceAudio();
    const v = S.el?.compareVideo;
    if (!v || !isLiveCompareVideoSynced(v, compareItem)) return;
    const dur = compareVideoDuration();
    const { t: videoTime, outside } = filmToVideoTime(S.t, compareItem.startSec, dur);
    if (
      isForwardPlaying() &&
      outside === null &&
      v.paused &&
      v.readyState >= 2 &&
      !v.ended &&
      !isCompareVideoTail(videoTime, dur)
    ) {
      startCompareVideoPlayback(activeRate());
    }
    return;
  }
  const a = S.el?.audio;
  if (isForwardPlaying() && a?.paused && hasAudioFrame(a)) startSound();
};
let soundTimer = 0;
const syncSoundTimer = () => {
  if (S.playing) {
    if (!soundTimer) soundTimer = window.setInterval(keepSound, 1000);
  } else if (soundTimer) {
    clearInterval(soundTimer);
    soundTimer = 0;
  }
};
S.watch("playing", syncSoundTimer);
if (S.playing) syncSoundTimer();
document.addEventListener("pointerdown", keepSound);
document.addEventListener("visibilitychange", resetStallClock);

let heardLevel = 1;
export const setVolume = (v: number) => {
  v = Math.max(0, Math.min(1, Math.round(v * 20) / 20));
  if (v) heardLevel = v;
  set({ muted: v === 0, volume: heardLevel });
  applyCompareVideoAudioState();
  stored.set("volume", String(heardLevel));
};
export const toggleMute = () => {
  setVolume(get().muted ? heardLevel : 0);
};
export const restoreVolume = () => {
  const v = Number(stored.get("volume") ?? 1);
  if (v > 0 && v <= 1) setVolume(v);
};
export const nudgeVolume = (up: boolean) => {
  const { muted, volume: vol } = get();
  setVolume((muted ? (up ? heardLevel - 0.1 : 0) : vol) + (up ? 0.1 : -0.1));
};

export const tick = () => {
  if (mode.kind === "paused") return;
  if (mode.kind === "buffering") {
    if (!shouldBufferStudioAudio()) beginForward(mode.target);
    return;
  }
  const prevT = S.t;
  const loopingNow = mode.looping;
  const r = get().inOut;
  const compareItem = activeCompareVideo();
  const end = playbackEnd();
  if (mode.kind === "shuttle-backward") {
    S.t = Math.max(0, mode.fromTime - ((performance.now() - mode.startedAtMs) / 1000) * mode.rate);
    if (compareItem) syncCompareVideoElement(S.t, { forceSeek: true });
    if (loopingNow && r && S.t <= r[0]) {
      seek(r[1]);
      return;
    }
    if (S.t === 0) setPlaying(false);
    if (S.t !== prevT) markPlayheadDirty();
    return;
  }
  const effectiveRate = activeRate();
  const nowMs = performance.now();
  if (compareItem) {
    const rawVideo = S.el.compareVideo;
    const video = isLiveCompareVideoSynced(rawVideo, compareItem) ? rawVideo : null;
    const audioMode = compareVideoEffectiveAudio();
    if (audioMode !== "studio") {
      const dur = compareVideoDuration();
      const { t: videoTime, outside } = filmToVideoTime(S.t, compareItem.startSec, dur);
      const pictureEnded = video?.ended || isCompareVideoTail(videoTime, dur);
      if (outside === "before") {
        S.t = elapsedTime(effectiveRate);
        if (S.t >= compareItem.startSec) {
          syncClock(effectiveRate);
          startCompareVideoPlayback(effectiveRate);
        }
      } else if (!video) {
        syncClock(effectiveRate);
      } else if (audioMode === "reference" && pictureEnded) {
        S.t = Math.max(compareItem.startSec + dur, elapsedTime(effectiveRate));
      } else if (pictureEnded) {
        if (loopingNow && r && r[0] < compareItem.startSec + dur - 0.02) {
          seek(r[0]);
          return;
        }
        if (outside !== "after") {
          S.t = videoToFilmTime(dur || video.duration || 0, compareItem.startSec, end);
        }
        setPlaying(false);
        markPlayheadDirty();
        return;
      } else if (!video.paused && !video.seeking && video.readyState >= 2) {
        S.t = videoToFilmTime(video.currentTime, compareItem.startSec, end);
        syncClock(effectiveRate);
      } else {
        syncClock(effectiveRate);
      }
      syncCompareReferenceAudio();
    } else {
      tickStudioAudio(effectiveRate, nowMs);
      const { outside } = syncCompareVideoElement(S.t, { rate: effectiveRate });
      if (video && outside === null && video.paused && video.readyState >= 2 && !video.ended) {
        video.play().catch(() => {});
      }
    }
  } else {
    tickStudioAudio(effectiveRate, nowMs);
  }
  if (loopingNow && r && S.t >= Math.min(r[1], end - 0.02)) {
    seek(r[0]);
    return;
  }
  if (S.t >= end - 0.02) {
    S.t = Math.max(0, end - 0.02);
    setPlaying(false);
  }
  if (isForwardPlaying() && !document.hidden && !compareVideoUsesMediaClock()) {
    lastTickWallMs = nowMs;
  } else {
    resetStallClock();
  }
  if (S.t !== prevT) markPlayheadDirty();
};
