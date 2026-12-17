import { FEET_ON_DESK_PHONE_CALL_META } from "./feet-on-desk-phone-call";
import { POLICE_CROSSED_ARMS_HEAD_SHAKE_META } from "./police-crossed-arms-head-shake";
import {
  ALL_ACTING_BEAT_IDS,
  type ActingBeatClipRef,
  type ActingBeatFilter,
  type ActingBeatId,
  type ActingBeatMeta,
  type ActingBeatQuery,
} from "./types";
import { WOMAN_CRYING_TO_ANGRY_DESK_SLAM_META } from "./woman-crying-to-angry-desk-slam";

export const ACTING_BEAT_IDS = ALL_ACTING_BEAT_IDS;

export const ACTING_BEATS: Readonly<Record<ActingBeatId, ActingBeatMeta>> = {
  "feet-on-desk-phone-call": FEET_ON_DESK_PHONE_CALL_META,
  "police-crossed-arms-head-shake": POLICE_CROSSED_ARMS_HEAD_SHAKE_META,
  "woman-crying-to-angry-desk-slam": WOMAN_CRYING_TO_ANGRY_DESK_SLAM_META,
};

export const ACTING_BEAT_CLIPS: Readonly<Record<ActingBeatId, readonly ActingBeatClipRef[]>> = {
  "feet-on-desk-phone-call": FEET_ON_DESK_PHONE_CALL_META.clips,
  "police-crossed-arms-head-shake": POLICE_CROSSED_ARMS_HEAD_SHAKE_META.clips,
  "woman-crying-to-angry-desk-slam": WOMAN_CRYING_TO_ANGRY_DESK_SLAM_META.clips,
};

function normalizeQuery(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
}

function normalizeWords(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ");
}

export function resolveActingBeatId(query: ActingBeatQuery): ActingBeatId | null {
  const raw = String(query).trim();
  if (!raw) return null;

  const lower = raw.toLowerCase();
  const slug = normalizeQuery(raw);
  const words = normalizeWords(raw);

  for (const id of ACTING_BEAT_IDS) {
    if (id === lower || id === slug) return id;
  }

  for (const id of ACTING_BEAT_IDS) {
    const meta = ACTING_BEATS[id];
    const candidates = [meta.title, meta.name, ...meta.aliases];
    for (const candidate of candidates) {
      if (
        candidate.toLowerCase() === lower ||
        normalizeQuery(candidate) === slug ||
        normalizeWords(candidate) === words
      ) {
        return id;
      }
    }
  }

  for (const id of ACTING_BEAT_IDS) {
    const meta = ACTING_BEATS[id];
    const searchable = [
      meta.id,
      meta.title,
      meta.name,
      ...meta.aliases,
      ...meta.tags,
      meta.category,
      meta.mood,
    ];
    for (const entry of searchable) {
      const entryWords = normalizeWords(entry);
      const entryLower = entry.toLowerCase();
      if (entryLower.includes(lower) || entryWords.includes(words)) {
        return id;
      }
    }
  }

  return null;
}

export function getActingBeat(query: ActingBeatQuery): ActingBeatMeta {
  const id = resolveActingBeatId(query);
  if (!id) {
    throw new Error(
      `Unknown acting beat "${String(query)}". Registered beats: ${ACTING_BEAT_IDS.join(", ")}`,
    );
  }
  return ACTING_BEATS[id];
}

export function listActingBeats(filter?: ActingBeatFilter): ActingBeatMeta[] {
  let list = ACTING_BEAT_IDS.map((id) => ACTING_BEATS[id]);
  if (!filter) return list;

  if (filter.category) {
    const want = filter.category.trim().toLowerCase();
    list = list.filter((m) => m.category.toLowerCase().includes(want));
  }
  if (filter.mood) {
    const want = filter.mood.trim().toLowerCase();
    list = list.filter((m) => m.mood.toLowerCase().includes(want));
  }
  if (filter.tag) {
    const want = filter.tag.trim().toLowerCase();
    list = list.filter((m) => m.tags.some((t) => t.toLowerCase() === want));
  }
  if (filter.query) {
    const raw = filter.query.trim().toLowerCase();
    const words = normalizeWords(filter.query);
    list = list.filter((m) => {
      const haystack = [
        m.id,
        m.title,
        m.name,
        ...m.aliases,
        m.category,
        m.mood,
        ...m.tags,
        m.description,
        m.defaultCast,
        m.pairedSet ?? "",
        ...m.clips.flatMap((c) => [c.key, c.id, c.url]),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(raw) || normalizeWords(haystack).includes(words);
    });
  }
  return list;
}
