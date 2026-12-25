import { mulberry32, roundNum } from "./materials.ts";
import type { AudioCue, AudioCueRule, AudioJsonSfxRow, PhysicsEvent, PhysicsTrack } from "./types.ts";

function matchesOneOrMany(value: string | undefined, expected: string | string[] | undefined): boolean {
  if (expected === undefined) return true;
  if (value === undefined) return false;
  if (Array.isArray(expected)) return expected.includes(value);
  return value === expected;
}

function scoreEvent(ev: PhysicsEvent): number {
  return ev.impulse > 0 ? ev.impulse : ev.speed;
}

function gainForRule(ev: PhysicsEvent, rule: AudioCueRule): number {
  const minSpeed = rule.minSpeed ?? 0.4;
  const maxSpeed = Math.max(minSpeed + 1e-4, rule.maxSpeed ?? 10);
  const minGain = rule.minGain ?? -24;
  const maxGain = rule.maxGain ?? -2;
  const u = Math.max(0, Math.min(1, (ev.speed - minSpeed) / (maxSpeed - minSpeed)));
  return roundNum(minGain + (maxGain - minGain) * Math.sqrt(u), 2);
}

export function extractAudioCues(
  track: PhysicsTrack,
  rules: readonly AudioCueRule[],
  opts?: { seed?: number },
): AudioCue[] {
  const rand = mulberry32(opts?.seed ?? track.seed ?? 1);
  const sortedEvents = [...track.events].sort((a, b) => a.t - b.t);
  const allCues: AudioCue[] = [];

  for (const rule of rules) {
    const minSpeed = rule.minSpeed ?? 0;
    const minImpulse = rule.minImpulse ?? 0;
    const minGap = rule.minGap ?? 0.08;
    const matching: PhysicsEvent[] = [];

    for (const ev of sortedEvents) {
      if (!matchesOneOrMany(ev.kind, rule.kind)) continue;
      if (!matchesOneOrMany(ev.body, rule.body)) continue;
      if (!matchesOneOrMany(ev.other, rule.other)) continue;
      if (!matchesOneOrMany(track.bodies[ev.body]?.group, rule.group)) continue;
      if (!matchesOneOrMany(ev.tag, rule.tag)) continue;
      if (ev.speed < minSpeed) continue;
      if (ev.impulse < minImpulse) continue;
      matching.push(ev);
    }

    const debounced: PhysicsEvent[] = [];
    for (const ev of matching) {
      const last = debounced[debounced.length - 1];
      if (last && minGap > 0 && ev.t - last.t < minGap) {
        if (scoreEvent(ev) > scoreEvent(last)) {
          debounced[debounced.length - 1] = ev;
        }
        continue;
      }
      debounced.push(ev);
    }

    let selected = debounced;
    if (rule.maxCount !== undefined && selected.length > rule.maxCount) {
      selected = [...selected]
        .sort((a, b) => scoreEvent(b) - scoreEvent(a))
        .slice(0, Math.max(0, rule.maxCount))
        .sort((a, b) => a.t - b.t);
    }

    for (const ev of selected) {
      const cue: AudioCue = {
        at: Math.max(0, roundNum(ev.t, 4)),
        name: rule.name,
        gain: gainForRule(ev, rule),
        event: ev,
      };
      if (rule.rateJitter && rule.rateJitter > 0) {
        const jitter = (rand() * 2 - 1) * rule.rateJitter;
        cue.rate = roundNum(Math.max(0.1, Math.min(10, 1 + jitter)), 3);
      }
      if (rule.track !== undefined) {
        cue.track = rule.track;
      }
      if (rule.spatial !== false) {
        cue.spatial = {
          at: [roundNum(ev.pos[0], 3), roundNum(ev.pos[1], 3), roundNum(ev.pos[2], 3)],
        };
      }
      allCues.push(cue);
    }
  }

  return allCues.sort((a, b) => a.at - b.at);
}

export function toAudioJsonSfx(cues: readonly AudioCue[]): AudioJsonSfxRow[] {
  return cues.map((cue) => {
    const row: AudioJsonSfxRow = {
      at: cue.at,
      name: cue.name,
      gain: cue.gain,
    };
    if (cue.rate !== undefined) row.rate = cue.rate;
    if (cue.track !== undefined) row.track = cue.track;
    if (cue.spatial !== undefined) row.spatial = { at: [...cue.spatial.at] };
    return row;
  });
}

export function formatCueSummary(cues: readonly AudioCue[]): string {
  if (cues.length === 0) return "0 audio cues";
  const lines = [`${cues.length} audio cue${cues.length === 1 ? "" : "s"}:`];
  for (const cue of cues) {
    const ev = cue.event;
    const other = ev.other ? ` -> ${ev.other}` : "";
    const rateStr = cue.rate !== undefined ? ` rate=${cue.rate.toFixed(3)}` : "";
    lines.push(
      `  t=${cue.at.toFixed(3)}s ${cue.name} gain=${cue.gain.toFixed(1)}dB${rateStr} (${ev.kind} ${ev.body}${other} v=${ev.speed.toFixed(2)}m/s)`,
    );
  }
  return lines.join("\n");
}
