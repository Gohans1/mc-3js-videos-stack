import type { VoicePlacement } from "./voice-map.mjs";

const r3 = (x: number) => Math.round(x * 1000) / 1000;

export interface AudioClip {
  at: number;
  start?: number;
  length?: number;
  name: string;
  gain: number;
  rate?: number;
  dialogue?: boolean;
  track?: string;
  gainKeys?: unknown[];
  [k: string]: unknown;
}
export interface AudioTrack {
  id: string;
  name: string;
  mute?: boolean;
  lock?: boolean;
}
export interface AudioDoc {
  narration?: string;
  voiceGain?: number;
  beds: unknown[];
  sfx: AudioClip[];
  tracks?: AudioTrack[];
  [k: string]: unknown;
}

const isUntouchedClip = (c: AudioClip) =>
  Math.abs(c.at - (c.start ?? 0)) < 1e-6 &&
  (c.rate ?? 1) === 1 &&
  c.dialogue !== false &&
  !c.gainKeys?.length &&
  !c.pitch &&
  !c.changePitch &&
  !c.reverse &&
  (!c.voiceFilter || c.voiceFilter === "none") &&
  !c.voiceStrength &&
  !(Array.isArray(c.filters) && c.filters.length) &&
  !c.pan &&
  !c.fadeIn &&
  !c.fadeOut &&
  !(Array.isArray(c.try) && c.try.length) &&
  !(Array.isArray(c.beats) && c.beats.length) &&
  !c.duck &&
  !c.duckRelease;

export const isPristineNarrationClips = (
  clips: AudioClip[],
  expected: readonly Pick<VoicePlacement, "start" | "spokenEnd" | "naturalEnd">[],
  assembled: boolean,
) => {
  if (clips.length === 0) return !assembled;
  if (!clips.every(isUntouchedClip)) return false;
  if (clips.length === 1) {
    const c = clips[0];
    if (Math.abs(c.at) < 1e-6 && Math.abs(c.start ?? 0) < 1e-6) {
      if (c.length === undefined) return true;
      if (!assembled && expected.length > 1) {
        const firstEnd = Math.max(
          expected[0].spokenEnd,
          Math.min(expected[0].naturalEnd, expected[1].start),
        );
        if (c.length > r3(firstEnd - expected[0].start) + 0.25) return true;
      }
    }
  }
  return (
    clips.length === expected.length &&
    clips.every((c, i) => {
      const p = expected[i];
      const end = Math.max(p.spokenEnd, Math.min(p.naturalEnd, expected[i + 1]?.start ?? Infinity));
      return (
        Math.abs(c.at - p.start) < 1e-6 &&
        Math.abs((c.start ?? 0) - p.start) < 1e-6 &&
        c.length === r3(Math.max(0.05, end - p.start)) &&
        c.gain === clips[0].gain &&
        c.track === clips[0].track
      );
    })
  );
};

export const narrationBricks = (
  audio: AudioDoc,
  name: string,
  existing: readonly AudioClip[],
  takes: readonly VoicePlacement[],
  placed: readonly VoicePlacement[],
  end: number,
): AudioClip[] => {
  const gain = existing[0]?.gain ?? audio.voiceGain ?? 0;
  const muted = existing.length > 0 && existing.every((c) => c.muted);
  let trackId = existing[0]?.track;
  if (Array.isArray(audio.tracks)) {
    const validExisting = trackId && audio.tracks.some((t) => t.id === trackId);
    if (!validExisting) {
      const found = audio.tracks.find((t) => t.id === "voice");
      if (found) trackId = found.id;
      else {
        audio.tracks.unshift({ id: "voice", name: "Voice" });
        trackId = "voice";
      }
    }
  }
  return takes.map((p): AudioClip => {
    const nextStart = placed[placed.indexOf(p) + 1]?.start ?? end;
    const clipEnd = Math.max(p.spokenEnd, Math.min(p.naturalEnd, nextStart));
    const length = r3(Math.max(0.05, clipEnd - p.start));
    return {
      at: p.start,
      start: p.start,
      length,
      name,
      gain,
      dialogue: true,
      ...(muted ? { muted } : {}),
      ...(trackId ? { track: trackId } : {}),
    };
  });
};
