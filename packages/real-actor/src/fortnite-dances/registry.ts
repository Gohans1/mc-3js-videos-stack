import type * as THREE from "three";

import type { ActSpec, Cue } from "../perform";
import { BEST_MATES_DANCE } from "./dances/best-mates";
import { BILLY_BOUNCE_DANCE } from "./dances/billy-bounce";
import { BOOGIE_DOWN_DANCE } from "./dances/boogie-down";
import { DEFAULT_DANCE } from "./dances/default";
import { ELECTRO_SHUFFLE_DANCE } from "./dances/electro-shuffle";
import { FLOSS_DANCE } from "./dances/floss";
import { FRESH_DANCE } from "./dances/fresh";
import { GANGNAM_STYLE_DANCE } from "./dances/gangnam-style";
import { GET_GRIDDY_DANCE } from "./dances/get-griddy";
import { HYPE_DANCE } from "./dances/hype";
import { LAUGH_IT_UP_DANCE } from "./dances/laugh-it-up";
import { ORANGE_JUSTICE_DANCE } from "./dances/orange-justice";
import { RENEGADE_DANCE } from "./dances/renegade";
import { SCENARIO_DANCE } from "./dances/scenario";
import { SMOOTH_MOVES_DANCE } from "./dances/smooth-moves";
import { TAKE_THE_L_DANCE } from "./dances/take-the-l";
import { buildFortniteDanceClip } from "./engine";
import { genericDanceFace } from "./solvers";
import type {
  FortniteDanceActOptions,
  FortniteDanceCredit,
  FortniteDanceDefinition,
  FortniteDanceFilter,
  FortniteDanceId,
  FortniteDanceMeta,
  FortniteDanceOptions,
  FortniteDanceQuery,
  FortniteDanceScheduleEntry,
  FortniteDanceSequenceOptions,
  FortniteDanceSequenceResult,
  FortniteDanceSequenceStep,
  FortniteDanceTier,
} from "./types";

interface CatalogInfo {
  readonly title: string;
  readonly aliases: readonly string[];
  readonly tier: FortniteDanceTier;
  readonly mood: string;
  readonly tags: readonly string[];
  readonly signatureMoves: string;
}

export const FORTNITE_DANCE_CATALOG_INFO: Readonly<Record<FortniteDanceId, CatalogInfo>> = {
  default: {
    title: "Default Dance",
    aliases: ["Dance Moves", "Fortnite Default", "Turk Dance"],
    tier: "S",
    mood: "playful, cocky, iconic",
    tags: ["classic", "victory", "clap", "running-man", "outro"],
    signatureMoves: "Double claps, running-man shuffle, finger-gun camera point, crossed-arms finale",
  },
  floss: {
    title: "The Floss",
    aliases: ["Floss", "Backpack Kid"],
    tier: "S",
    mood: "deadpan, rhythmic, viral",
    tags: ["viral", "hips", "fast", "loop", "meme"],
    signatureMoves: "Rapid alternating front-and-back clenched-fist arm swings opposite swaying hips",
  },
  "take-the-l": {
    title: "Take the L",
    aliases: ["Take The L", "Loser", "L Dance", "Dance Loser"],
    tier: "S",
    mood: "taunting, mischievous, cheeky",
    tags: ["taunt", "troll", "kick", "forehead-l", "toxic"],
    signatureMoves: "Right hand L-sign pressed near forehead with alternating high-knee kicks",
  },
  "orange-justice": {
    title: "Orange Justice",
    aliases: ["Orange Shirt Kid", "Mask Off", "Roy Purdy"],
    tier: "S",
    mood: "hype, goofy, relentless",
    tags: ["crouch", "arms", "viral", "hype", "meme"],
    signatureMoves: "Deep crouched knee bounces with wild alternating flat-hand arm pumps and sweeps",
  },
  "get-griddy": {
    title: "Get Griddy",
    aliases: ["Griddy", "Right Foot Creep"],
    tier: "S",
    mood: "swagger, celebratory, cool",
    tags: ["touchdown", "victory", "goggles", "walk", "swagger"],
    signatureMoves: "Bouncy heel taps, double back-and-forth arm swings, and hand-goggles over the eyes",
  },
  "billy-bounce": {
    title: "Billy Bounce",
    aliases: ["Billy"],
    tier: "A",
    mood: "bouncy, joyful, groovy",
    tags: ["bounce", "groove", "hip-hop", "footwork", "upbeat"],
    signatureMoves: "Springy shoulder-drop bounces, loose swinging arms, and rhythmic foot shuffles",
  },
  scenario: {
    title: "Scenario",
    aliases: ["IKONIK", "Love Scenario", "K-Pop"],
    tier: "A",
    mood: "smooth, stylish, cool",
    tags: ["kpop", "footwork", "shuffle", "stylish", "flex"],
    signatureMoves: "Crisp K-pop side-glides, slick arm sweeps, and synchronized heel-toe shuffles",
  },
  "electro-shuffle": {
    title: "Electro Shuffle",
    aliases: ["Shuffle", "Electro"],
    tier: "A",
    mood: "energetic, electric, athletic",
    tags: ["edm", "shuffle", "footwork", "fast", "party"],
    signatureMoves: "Fast Melbourne-shuffle footwork with sharp cutting arm chops and kicks",
  },
  fresh: {
    title: "Fresh",
    aliases: ["Carlton", "Carlton Dance"],
    tier: "A",
    mood: "joyful, wholesome, retro",
    tags: ["retro", "classic", "happy", "comedy", "sitcom"],
    signatureMoves: "Big cheerful side-to-side arm swings with bouncy hip sways and wide grin",
  },
  "best-mates": {
    title: "Best Mates",
    aliases: ["Band of the Fort", "Take On Me"],
    tier: "A",
    mood: "goofy, friendly, triumphant",
    tags: ["march", "celebration", "comedy", "upbeat", "traversal"],
    signatureMoves: "Exaggerated high-stepping march with sweeping side-to-side cheerleader arms",
  },
  "boogie-down": {
    title: "Boogie Down",
    aliases: ["Boogie", "Disco Funk"],
    tier: "A",
    mood: "funky, celebratory, upbeat",
    tags: ["disco", "funk", "jump", "party", "victory"],
    signatureMoves: "Disco shoulder bounces, alternating sky reaches, and celebratory double-jump finale",
  },
  hype: {
    title: "Hype",
    aliases: ["Shoot", "Shoot Dance", "BlocBoy"],
    tier: "A",
    mood: "pumped, energetic, confident",
    tags: ["hip-hop", "hype", "pump", "celebration", "hop"],
    signatureMoves: "Rapid single-leg hops paired with forceful synchronized fist-pump arm swings",
  },
  "laugh-it-up": {
    title: "Laugh It Up",
    aliases: ["Donkey Laugh", "Laugh", "LOL"],
    tier: "A",
    mood: "mocking, hysterical, chaotic",
    tags: ["taunt", "laugh", "comedy", "reaction", "troll"],
    signatureMoves: "Bent-over belly laugh slapping knee, pointing forward, and head-back cackle",
  },
  renegade: {
    title: "The Renegade",
    aliases: ["Renegade", "Lottery"],
    tier: "B",
    mood: "sharp, trendy, expressive",
    tags: ["tiktok", "hands", "viral", "hip-hop", "fast"],
    signatureMoves: "Rapid upper-body hand choreography: woah lock, claps, waves, figure-eight, and fists",
  },
  "gangnam-style": {
    title: "Gangnam Style",
    aliases: ["Gangnam", "Horse Dance", "PSY"],
    tier: "B",
    mood: "wild, hype, party",
    tags: ["kpop", "viral", "party", "classic", "horse"],
    signatureMoves: "Iconic crossed-wrists invisible horse-reins gallop transitioning into overhead lasso spin",
  },
  "smooth-moves": {
    title: "Smooth Moves",
    aliases: ["Kpop 03", "Smooth"],
    tier: "B",
    mood: "slick, confident, charismatic",
    tags: ["kpop", "stylish", "groove", "pop", "cool"],
    signatureMoves: "Fluid K-pop body isolations, crisp diagonal arm hits, and smooth slide transitions",
  },
};

export const FORTNITE_DANCES: Readonly<Record<FortniteDanceId, FortniteDanceDefinition>> = {
  default: DEFAULT_DANCE,
  floss: FLOSS_DANCE,
  "take-the-l": TAKE_THE_L_DANCE,
  "orange-justice": ORANGE_JUSTICE_DANCE,
  "get-griddy": GET_GRIDDY_DANCE,
  "billy-bounce": BILLY_BOUNCE_DANCE,
  scenario: SCENARIO_DANCE,
  "electro-shuffle": ELECTRO_SHUFFLE_DANCE,
  fresh: FRESH_DANCE,
  "best-mates": BEST_MATES_DANCE,
  "boogie-down": BOOGIE_DOWN_DANCE,
  hype: HYPE_DANCE,
  "laugh-it-up": LAUGH_IT_UP_DANCE,
  renegade: RENEGADE_DANCE,
  "gangnam-style": GANGNAM_STYLE_DANCE,
  "smooth-moves": SMOOTH_MOVES_DANCE,
};

export const FORTNITE_DANCE_IDS: readonly FortniteDanceId[] = Object.keys(
  FORTNITE_DANCES,
) as FortniteDanceId[];

export const FORTNITE_DANCE_CREDITS: Readonly<Record<FortniteDanceId, FortniteDanceCredit>> =
  Object.fromEntries(
    FORTNITE_DANCE_IDS.map((id) => [id, FORTNITE_DANCES[id].credit]),
  ) as Record<FortniteDanceId, FortniteDanceCredit>;

function normalizeKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function metaForDef(def: FortniteDanceDefinition): FortniteDanceMeta {
  const info = FORTNITE_DANCE_CATALOG_INFO[def.id];
  return {
    id: def.id,
    title: def.title ?? info.title,
    name: def.name,
    aliases: def.aliases ?? info.aliases,
    tier: def.tier ?? info.tier,
    mood: def.mood ?? info.mood,
    tags: def.tags ?? info.tags,
    signatureMoves: def.signatureMoves ?? info.signatureMoves,
    clipName: def.clipName,
    description: def.description,
    duration: def.data.duration,
    fps: def.data.fps,
    frames: def.data.frames,
    loop: def.loop,
    ...(def.bpm !== undefined ? { bpm: def.bpm } : {}),
    credit: def.credit,
  };
}

export function resolveFortniteDanceId(idOrAlias: FortniteDanceQuery): FortniteDanceId | null {
  const raw = String(idOrAlias);
  if (raw in FORTNITE_DANCES) return raw as FortniteDanceId;
  const target = normalizeKey(raw);
  if (!target) return null;

  for (const id of FORTNITE_DANCE_IDS) {
    const def = FORTNITE_DANCES[id]!;
    const meta = metaForDef(def);
    if (
      normalizeKey(meta.id) === target ||
      normalizeKey(meta.title) === target ||
      normalizeKey(meta.name) === target ||
      meta.aliases.some((alias) => normalizeKey(alias) === target)
    ) {
      return id;
    }
  }
  return null;
}

export function getFortniteDance(idOrAlias: FortniteDanceQuery): FortniteDanceDefinition {
  const resolved = resolveFortniteDanceId(idOrAlias);
  const def = resolved ? FORTNITE_DANCES[resolved] : undefined;
  if (!def) {
    throw new Error(
      `Unknown or unregistered Fortnite dance "${String(idOrAlias)}". Registered dances: ${FORTNITE_DANCE_IDS.join(", ")}`,
    );
  }
  return def;
}

export function listFortniteDances(filter?: FortniteDanceFilter): FortniteDanceMeta[] {
  let list = FORTNITE_DANCE_IDS.map((id) => metaForDef(FORTNITE_DANCES[id]!));
  if (!filter) return list;

  if (filter.tier) {
    list = list.filter((m) => m.tier === filter.tier);
  }
  if (filter.mood) {
    const wantMood = filter.mood.trim().toLowerCase();
    list = list.filter((m) => m.mood.toLowerCase().includes(wantMood));
  }
  if (filter.tag) {
    const wantTag = filter.tag.trim().toLowerCase();
    list = list.filter((m) => m.tags.some((t) => t.toLowerCase() === wantTag));
  }
  if (filter.query) {
    const q = filter.query.trim().toLowerCase();
    list = list.filter((m) => {
      const haystack = [
        m.id,
        m.title,
        m.name,
        ...m.aliases,
        m.mood,
        ...m.tags,
        m.signatureMoves,
        m.description,
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }
  return list;
}

export function fortniteDanceClip(
  person: THREE.Object3D,
  idOrAlias: FortniteDanceQuery,
  opts: FortniteDanceOptions = {},
): THREE.AnimationClip {
  return buildFortniteDanceClip(person, getFortniteDance(idOrAlias), opts);
}

export function fortniteDanceAct(
  person: THREE.Object3D,
  idOrAlias: FortniteDanceQuery,
  opts: FortniteDanceActOptions = {},
): ActSpec {
  const { once, from, to, rate, ...clipOpts } = opts;
  return {
    motion: fortniteDanceClip(person, idOrAlias, clipOpts),
    ...(once !== undefined ? { once } : {}),
    ...(from !== undefined ? { from } : {}),
    ...(to !== undefined ? { to } : {}),
    ...(rate !== undefined ? { rate } : {}),
  };
}

export function fortniteDanceFace(
  idOrAlias: FortniteDanceQuery,
  t: number,
): Record<string, number> {
  const def = getFortniteDance(idOrAlias);
  if (def.face) return def.face(t);
  return genericDanceFace(t, def.data.duration, def.bpm);
}

function stepDurationOf(def: FortniteDanceDefinition, step: FortniteDanceSequenceStep): number {
  if (step.duration !== undefined && step.duration > 0) return step.duration;
  const from = Math.max(0, step.from ?? 0);
  const to = step.to !== undefined ? Math.min(def.data.duration, step.to) : def.data.duration;
  const span = Math.max(0.1, to - from);
  const rate = step.rate && step.rate > 0 ? step.rate : 1;
  return span / rate;
}

export function fortniteDanceCues(
  steps: readonly FortniteDanceSequenceStep[],
  opts: FortniteDanceSequenceOptions = {},
): {
  cues: Cue[];
  schedule: readonly FortniteDanceScheduleEntry[];
  totalDuration: number;
} {
  const startAt = opts.startAt ?? 0;
  const defaultAt = opts.at ?? ([0, 0] as const);
  const defaultYaw = opts.yaw;
  const prefix = opts.actPrefix ?? "fortniteDance";

  const cues: Cue[] = [];
  const schedule: FortniteDanceScheduleEntry[] = [];
  let cursor = startAt;

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    const def = getFortniteDance(step.dance);
    const dur = stepDurationOf(def, step);
    const actKey = `${prefix}_${i}_${def.id}`;
    const yaw = step.yaw ?? defaultYaw;
    cues.push({
      t: cursor,
      at: step.at ?? defaultAt,
      act: actKey,
      ...(yaw !== undefined ? { yaw } : {}),
    });
    schedule.push({
      index: i,
      id: def.id,
      actKey,
      start: cursor,
      end: cursor + dur,
    });
    cursor += dur;
  }

  return { cues, schedule, totalDuration: cursor - startAt };
}

export function fortniteDanceSequence(
  person: THREE.Object3D,
  steps: readonly FortniteDanceSequenceStep[],
  opts: FortniteDanceSequenceOptions = {},
): FortniteDanceSequenceResult {
  const { cues, schedule, totalDuration } = fortniteDanceCues(steps, opts);
  const acts: Record<string, ActSpec> = {};

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    const entry = schedule[i]!;
    const { dance: _d, at: _a, yaw: _y, duration: _dur, ...actOpts } = step;
    void _d;
    void _a;
    void _y;
    void _dur;
    const isTrimmed = actOpts.from !== undefined || actOpts.to !== undefined;
    acts[entry.actKey] = fortniteDanceAct(person, entry.id, {
      ...(isTrimmed && actOpts.once === undefined ? { once: true } : {}),
      ...actOpts,
    });
  }

  const face = (t: number): Record<string, number> => {
    if (schedule.length === 0) return {};
    const safeT = Number.isFinite(t) ? t : 0;
    let active = schedule[0]!;
    for (let i = 0; i < schedule.length; i++) {
      const s = schedule[i]!;
      if (safeT >= s.start) active = s;
      else break;
    }
    const step = steps[active.index]!;
    const rate = step.rate && step.rate > 0 ? step.rate : 1;
    const from = Math.max(0, step.from ?? 0);
    const localT = from + Math.max(0, safeT - active.start) * rate;
    return fortniteDanceFace(active.id, localT);
  };

  return { acts, cues, schedule, totalDuration, face };
}
