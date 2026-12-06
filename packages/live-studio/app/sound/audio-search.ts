export interface AudioSearchDocument {
  title?: string | null;
  id?: string | null;
  category?: string | null;
  tags?: readonly string[] | null;
  description?: string | null;
  source?: string | null;
}

export interface ScoredSearchMatch<T> {
  item: T;
  score: number;
  matchedTerms: number;
  totalTerms: number;
}

interface FieldSpec {
  weight: number;
  b: number;
}

const FIELD_SPECS: readonly FieldSpec[] = [
  { weight: 4.8, b: 0.75 },
  { weight: 3.2, b: 0.5 },
  { weight: 2.8, b: 0.45 },
  { weight: 1.9, b: 0.75 },
  { weight: 1.4, b: 0.4 },
];

const BM25_K1 = 1.2;

const STOP_WORDS = new Set([
  "a",
  "an",
  "the",
  "of",
  "by",
  "to",
  "in",
  "on",
  "for",
  "with",
  "and",
  "or",
  "at",
  "from",
  "is",
  "are",
  "be",
  "as",
  "into",
  "onto",
  "that",
  "this",
  "some",
  "sound",
  "sounds",
  "audio",
  "sfx",
  "effect",
  "effects",
]);

const SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ["whoosh", "woosh", "swoosh", "swish", "whip", "swipe", "flyby", "passby"],
  ["hit", "impact", "punch", "thud", "slam", "boom", "smash", "crash", "bang", "thump", "strike"],
  ["step", "footstep", "walk", "stomp", "tread", "march", "pace", "boot", "shoe"],
  ["bgm", "music", "soundtrack", "track", "song", "score", "beat", "instrumental", "melody"],
  ["pop", "click", "tap", "button", "bloop", "blip", "ding", "chime", "ping", "ui", "notification"],
  ["riser", "rise", "build", "buildup", "swell", "tension", "sweep", "crescendo", "uplift", "rev"],
  ["ambience", "ambient", "atmosphere", "atmospheric", "roomtone", "background", "env", "nature"],
  ["glitch", "error", "static", "stutter", "distortion", "corrupt", "zap", "buzz", "digital"],
  ["comedy", "funny", "cartoon", "boing", "honk", "squeak", "comical", "silly", "wacky", "quirky"],
  ["scary", "horror", "creepy", "spooky", "eerie", "suspense", "dark", "ominous", "tense", "dread"],
  ["fire", "flame", "burn", "crackle", "blaze", "campfire", "torch", "ember"],
  ["water", "splash", "rain", "ocean", "sea", "wave", "drip", "pour", "stream", "river", "liquid"],
  ["wind", "breeze", "gust", "storm", "air", "howl", "gale"],
  ["door", "gate", "latch", "creak", "knock", "hinge", "shut", "open", "close"],
  ["glass", "shatter", "crystal", "break", "crack", "window"],
  ["metal", "metallic", "clang", "clank", "sword", "blade", "iron", "steel", "anvil", "clink"],
  ["wood", "wooden", "plank", "timber", "stick", "chop", "log"],
  ["stone", "rock", "gravel", "cobble", "brick", "concrete", "pebble"],
  ["explosion", "explode", "blast", "detonation", "bomb", "boom", "kaboom", "tnt"],
  ["laugh", "chuckle", "giggle", "snicker", "haha", "cackle"],
  ["sad", "melancholy", "emotional", "sorrow", "tragic", "piano", "somber"],
  ["epic", "cinematic", "dramatic", "orchestral", "trailer", "heroic", "intense"],
  ["calm", "chill", "soft", "gentle", "peaceful", "relaxing", "lofi", "ambient", "quiet"],
  ["fast", "quick", "short", "snappy", "sharp", "snare", "crisp", "tight"],
  ["deep", "bass", "low", "sub", "heavy", "rumble", "drone"],
  ["voice", "vocal", "narration", "narrator", "announcer", "speech", "talk"],
  ["die", "dead", "death", "kill", "hurt", "damage", "pain"],
  ["bell", "gong", "chime", "ring", "alarm", "siren", "alert"],
  ["clock", "tick", "ticking", "tock", "timer", "countdown", "watch"],
  ["paper", "page", "book", "flip", "rustle", "tear", "rip"],
  ["typing", "type", "keyboard", "keystroke", "typewriter"],
  ["camera", "shutter", "snap", "photo", "flash"],
  ["magic", "magical", "sparkle", "shimmer", "spell", "fairy", "mystical", "wand"],
  ["laser", "scifi", "futuristic", "cyber", "synth", "plasma", "beam", "space"],
  ["coin", "cash", "money", "register", "gold", "loot", "reward", "pickup"],
  ["crowd", "cheer", "applause", "clap", "audience", "gasp"],
  ["car", "engine", "vehicle", "horn", "tire", "screech", "drive", "motor"],
  ["animal", "dog", "bark", "cat", "meow", "bird", "chirp", "wolf", "roar", "growl"],
  ["thunder", "lightning", "storm", "rumble"],
  ["gun", "shot", "gunshot", "rifle", "pistol", "bullet", "reload", "shoot"],
  ["bow", "arrow", "twang", "crossbow", "draw"],
];

const DEFAULT_NATURAL_COLLATOR = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

export const compareNaturalFast = (
  a: string,
  b: string,
  collator: Intl.Collator = DEFAULT_NATURAL_COLLATOR,
): number => {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  let ia = 0;
  let ib = 0;
  while (ia < la && ib < lb) {
    let ca = a.charCodeAt(ia);
    let cb = b.charCodeAt(ib);
    const da = ca >= 0x30 && ca <= 0x39;
    const db = cb >= 0x30 && cb <= 0x39;
    if (da && db) {
      let va = 0;
      let zb = 0;
      let za = 0;
      while (ia < la) {
        const d = a.charCodeAt(ia);
        if (d < 0x30 || d > 0x39) break;
        va = va * 10 + (d - 0x30);
        za++;
        ia++;
      }
      let vb = 0;
      while (ib < lb) {
        const d = b.charCodeAt(ib);
        if (d < 0x30 || d > 0x39) break;
        vb = vb * 10 + (d - 0x30);
        zb++;
        ib++;
      }
      if (va !== vb) return va < vb ? -1 : 1;
      if (za !== zb) return collator.compare(a, b);
      continue;
    }
    if (ca >= 0x41 && ca <= 0x5a) ca += 32;
    if (cb >= 0x41 && cb <= 0x5a) cb += 32;
    const safeA = ca === 0x20 || (ca >= 0x30 && ca <= 0x39) || (ca >= 0x61 && ca <= 0x7a);
    const safeB = cb === 0x20 || (cb >= 0x30 && cb <= 0x39) || (cb >= 0x61 && cb <= 0x7a);
    if (!safeA || !safeB) return collator.compare(a, b);
    if (ca !== cb) return ca < cb ? -1 : 1;
    ia++;
    ib++;
  }
  if (ia === la && ib === lb) return 0;
  return ia === la ? -1 : 1;
};

const normalizeSearchTextUnicode = (raw: string): string =>
  raw
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .normalize("NFKD")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/[’‘ʼ′`]/g, "'")
    .replace(/[–—−]/g, "-")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐÐ]/g, "d")
    .toLowerCase()
    .trim();

export const normalizeSearchText = (raw: string | null | undefined): string => {
  if (!raw) return "";
  const len = raw.length;
  for (let i = 0; i < len; i++) {
    if (raw.charCodeAt(i) >= 0x80) return normalizeSearchTextUnicode(raw);
  }
  return raw.replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase().trim();
};

const STEM_CACHE = new Map<string, string>();
const STEM_CACHE_LIMIT = 16_384;

export const stemAudioWord = (word: string): string => {
  if (word.length <= 3) return word;
  const cached = STEM_CACHE.get(word);
  if (cached !== undefined) return cached;
  let s = word;
  if (s.endsWith("ies") && s.length > 4) s = `${s.slice(0, -3)}y`;
  else if (s.endsWith("ing") && s.length > 5) s = s.slice(0, -3);
  else if (s.endsWith("ed") && s.length > 4) s = s.slice(0, -2);
  else if (s.endsWith("es") && s.length > 4 && /(?:sh|ch|x|z|s)es$/.test(s)) s = s.slice(0, -2);
  else if (s.endsWith("s") && s.length > 3 && !s.endsWith("ss") && !s.endsWith("us") && !s.endsWith("is")) {
    s = s.slice(0, -1);
  }
  if (s.length > 3 && /([^aeioulsz])\1$/.test(s)) s = s.slice(0, -1);
  if (STEM_CACHE.size < STEM_CACHE_LIMIT) STEM_CACHE.set(word, s);
  return s;
};

const UNICODE_TOKEN_SPLIT = /[^\p{L}\p{N}]+/u;

export const tokenizeAudioText = (raw: string | null | undefined): string[] => {
  if (!raw) return [];
  const len = raw.length;
  const out: string[] = [];
  let start = -1;
  let hasUpper = false;
  let prevLowerOrDigit = false;
  for (let i = 0; i < len; i++) {
    const c = raw.charCodeAt(i);
    if (c >= 0x80) {
      const norm = normalizeSearchTextUnicode(raw);
      return norm ? norm.split(UNICODE_TOKEN_SPLIT).filter(Boolean) : [];
    }
    if ((c >= 0x61 && c <= 0x7a) || (c >= 0x30 && c <= 0x39)) {
      if (start === -1) start = i;
      prevLowerOrDigit = true;
    } else if (c >= 0x41 && c <= 0x5a) {
      if (prevLowerOrDigit && start !== -1) {
        const part = raw.slice(start, i);
        out.push(hasUpper ? part.toLowerCase() : part);
        start = i;
        hasUpper = true;
      } else {
        if (start === -1) start = i;
        hasUpper = true;
      }
      prevLowerOrDigit = false;
    } else {
      if (start !== -1) {
        const part = raw.slice(start, i);
        out.push(hasUpper ? part.toLowerCase() : part);
        start = -1;
        hasUpper = false;
      }
      prevLowerOrDigit = false;
    }
  }
  if (start !== -1) {
    const part = raw.slice(start);
    out.push(hasUpper ? part.toLowerCase() : part);
  }
  return out;
};

const SYNONYM_MAP = new Map<string, readonly string[]>();
for (const group of SYNONYM_GROUPS) {
  const canonicals = [...new Set(group.flatMap((w) => [w, stemAudioWord(w)]))];
  for (const w of canonicals) {
    const existing = SYNONYM_MAP.get(w);
    const merged = existing
      ? [...new Set([...existing, ...canonicals.filter((c) => c !== w)])]
      : canonicals.filter((c) => c !== w);
    SYNONYM_MAP.set(w, merged);
  }
}

let dpPrev2 = new Int32Array(64);
let dpPrev = new Int32Array(64);
let dpCurr = new Int32Array(64);

const ensureDpBuffers = (needed: number) => {
  if (dpPrev.length >= needed) return;
  const nextLen = Math.max(needed, dpPrev.length * 2);
  dpPrev2 = new Int32Array(nextLen);
  dpPrev = new Int32Array(nextLen);
  dpCurr = new Int32Array(nextLen);
};

const wordCharMask = (w: string): number => {
  let mask = 0;
  for (let i = 0; i < w.length; i++) {
    const c = w.charCodeAt(i);
    if (c >= 0x61 && c <= 0x7a) mask |= 1 << (c - 0x61);
    else if (c >= 0x30 && c <= 0x39) mask |= 1 << 26;
    else mask |= 1 << 27;
  }
  return mask;
};

const popcount32 = (x: number): number => {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
};

const lowerBound = (sorted: readonly string[], prefix: string): number => {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid]! < prefix) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};

const damerauBounded = (a: string, b: string, maxDist: number): number => {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  if (a === b) return 0;
  if (maxDist === 1) {
    if (la === lb) {
      let diff = 0;
      let first = -1;
      for (let i = 0; i < la; i++) {
        if (a.charCodeAt(i) !== b.charCodeAt(i)) {
          diff += 1;
          if (diff === 1) first = i;
          else if (diff === 2) {
            if (
              i === first + 1 &&
              a.charCodeAt(first) === b.charCodeAt(i) &&
              a.charCodeAt(i) === b.charCodeAt(first)
            ) {
              continue;
            }
            return 2;
          } else {
            return 2;
          }
        }
      }
      return 1;
    }
    const short = la < lb ? a : b;
    const long = la < lb ? b : a;
    let i = 0;
    let j = 0;
    let edits = 0;
    while (i < short.length && j < long.length) {
      if (short.charCodeAt(i) === long.charCodeAt(j)) {
        i += 1;
        j += 1;
      } else {
        edits += 1;
        if (edits > 1) return 2;
        j += 1;
      }
    }
    return 1;
  }
  ensureDpBuffers(lb + 1);
  const prev2 = dpPrev2;
  const prev = dpPrev;
  const curr = dpCurr;
  for (let j = 0; j <= lb; j++) prev[j] = j;
  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    let rowMin = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cb = b.charCodeAt(j - 1);
      const cost = ca === cb ? 0 : 1;
      let val = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost);
      if (i > 1 && j > 1 && ca === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === cb) {
        val = Math.min(val, prev2[j - 2]! + 1);
      }
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    prev2.set(prev.subarray(0, lb + 1));
    prev.set(curr.subarray(0, lb + 1));
  }
  return prev[lb]!;
};

const EMPTY_WORD_STARTS: number[] = [];
const SINGLE_WORD_STARTS: number[] = [0];

const packCompactField = (
  tokens: readonly string[],
  outCanon: string[] | null,
  outComp: string[],
  outStarts: number[][],
  docIdx: number,
) => {
  const count = tokens.length;
  if (count === 0) {
    if (outCanon) outCanon[docIdx] = "";
    outComp[docIdx] = "";
    outStarts[docIdx] = EMPTY_WORD_STARTS;
    return;
  }
  if (count === 1) {
    const t = tokens[0]!;
    if (outCanon) outCanon[docIdx] = t;
    outComp[docIdx] = t;
    outStarts[docIdx] = SINGLE_WORD_STARTS;
    return;
  }
  let compact = "";
  const wordStarts: number[] = [];
  for (let i = 0; i < count; i++) {
    wordStarts.push(compact.length);
    compact += tokens[i]!;
  }
  if (outCanon) outCanon[docIdx] = tokens.join(" ");
  outComp[docIdx] = compact;
  outStarts[docIdx] = wordStarts;
};

const hasWordStart = (starts: readonly number[], target: number): boolean => {
  const len = starts.length;
  if (len <= 8) {
    for (let i = 0; i < len; i++) {
      const v = starts[i]!;
      if (v === target) return true;
      if (v > target) return false;
    }
    return false;
  }
  let lo = 0;
  let hi = len - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const v = starts[mid]!;
    if (v === target) return true;
    if (v < target) lo = mid + 1;
    else hi = mid - 1;
  }
  return false;
};

const hasAnchoredCompact = (
  compact: string,
  wordStarts: readonly number[],
  needle: string,
): "exact" | "prefix" | "word" | null => {
  if (!needle || !compact) return null;
  if (compact === needle) return "exact";
  let idx = compact.indexOf(needle);
  while (idx !== -1) {
    if (hasWordStart(wordStarts, idx)) return idx === 0 ? "prefix" : "word";
    idx = compact.indexOf(needle, idx + 1);
  }
  return null;
};

export interface AudioSearchIndex<T> {
  readonly size: number;
  search: (query: string) => ScoredSearchMatch<T>[];
}

interface PreparedQueryTerm {
  raw: string;
  stem: string;
  isStop: boolean;
  synonyms: readonly string[];
  allowFuzzy: boolean;
  maxDist: number;
}

interface VocabBucket {
  words: string[];
  masks: number[];
}

const SCRATCH_TERMS = 8;
let scratchGen = 0;
let scratchCap = 0;
let scratchDocGen = new Uint32Array(0);
let scratchDocScore = new Float64Array(0);
let scratchTouched = new Int32Array(0);
let scratchTermGen = new Uint32Array(0);
let scratchTermScore = new Float32Array(0);
let scratchTermWeight = new Float32Array(0);

const ensureSearchScratch = (neededDocs: number) => {
  if (neededDocs > scratchCap) {
    const nextCap = Math.max(1024, neededDocs, scratchCap * 2);
    scratchCap = nextCap;
    scratchDocGen = new Uint32Array(nextCap);
    scratchDocScore = new Float64Array(nextCap);
    scratchTouched = new Int32Array(nextCap);
    scratchTermGen = new Uint32Array(nextCap * SCRATCH_TERMS);
    scratchTermScore = new Float32Array(nextCap * SCRATCH_TERMS);
    scratchTermWeight = new Float32Array(nextCap * SCRATCH_TERMS);
    scratchGen = 1;
    return;
  }
  if (scratchGen >= 0xfffffff0) {
    scratchDocGen.fill(0);
    scratchTermGen.fill(0);
    scratchGen = 1;
  } else {
    scratchGen += 1;
  }
};

const addPackedPosting = (
  index: Map<string, number[]>,
  term: string,
  docIdx: number,
  fieldIdx: number,
) => {
  let list = index.get(term);
  const maskBit = 1 << fieldIdx;
  const shift = 5 + fieldIdx * 4;
  if (!list) {
    index.set(term, [docIdx, maskBit | (1 << shift)]);
    return;
  }
  const lastIdx = list.length - 2;
  if (list[lastIdx] === docIdx) {
    let packed = list[lastIdx + 1]!;
    packed |= maskBit;
    const tf = (packed >>> shift) & 15;
    if (tf < 15) packed += 1 << shift;
    list[lastIdx + 1] = packed;
  } else {
    list.push(docIdx, maskBit | (1 << shift));
  }
};

export const createAudioSearchIndex = <T>(
  items: readonly T[],
  extract: (item: T) => AudioSearchDocument,
): AudioSearchIndex<T> => {
  const n = items.length;
  const fieldLengths = new Uint16Array(n * 5);
  const docTitleCanon: string[] = Array.from({ length: n });
  const docTitleComp: string[] = Array.from({ length: n });
  const docTitleStarts: number[][] = Array.from({ length: n });
  const docIdCanon: string[] = Array.from({ length: n });
  const docIdComp: string[] = Array.from({ length: n });
  const docIdStarts: number[][] = Array.from({ length: n });
  const docMetaComp: string[] = Array.from({ length: n });
  const docMetaStarts: number[][] = Array.from({ length: n });
  const exactPostings = new Map<string, number[]>();
  const stemPostings = new Map<string, number[]>();
  const compact3Gram = new Map<string, number[]>();
  const fieldLenSums = [0, 0, 0, 0, 0];

  const indexCompact3Grams = (compact: string, starts: readonly number[], docIdx: number) => {
    const clen = compact.length;
    if (clen < 3) return;
    for (let i = 0; i < starts.length; i++) {
      const ws = starts[i]!;
      if (ws + 3 > clen) break;
      const tri = compact.slice(ws, ws + 3);
      let list = compact3Gram.get(tri);
      if (!list) {
        compact3Gram.set(tri, [docIdx]);
      } else if (list[list.length - 1] !== docIdx) {
        list.push(docIdx);
      }
    }
  };

  for (let docIdx = 0; docIdx < n; docIdx++) {
    const item = items[docIdx]!;
    const fields = extract(item);
    const f0 = tokenizeAudioText(fields.title);
    const f1 = tokenizeAudioText(fields.id);
    const cat = fields.category?.trim();
    const tags = fields.tags;
    let f2: string[];
    if (tags && tags.length > 0) {
      f2 = cat ? tokenizeAudioText(cat) : [];
      for (let ti = 0; ti < tags.length; ti++) {
        const tag = tags[ti];
        if (!tag) continue;
        const tToks = tokenizeAudioText(tag);
        for (let k = 0; k < tToks.length; k++) f2.push(tToks[k]!);
      }
    } else {
      f2 = cat ? tokenizeAudioText(cat) : [];
    }
    const f3 = tokenizeAudioText(fields.description);
    const f4 = tokenizeAudioText(fields.source);
    const lenBase = docIdx * 5;
    fieldLengths[lenBase] = f0.length;
    fieldLengths[lenBase + 1] = f1.length;
    fieldLengths[lenBase + 2] = f2.length;
    fieldLengths[lenBase + 3] = f3.length;
    fieldLengths[lenBase + 4] = f4.length;
    fieldLenSums[0] += f0.length;
    fieldLenSums[1] += f1.length;
    fieldLenSums[2] += f2.length;
    fieldLenSums[3] += f3.length;
    fieldLenSums[4] += f4.length;
    for (let fi = 0; fi < 5; fi++) {
      const toks = fi === 0 ? f0 : fi === 1 ? f1 : fi === 2 ? f2 : fi === 3 ? f3 : f4;
      for (let ti = 0; ti < toks.length; ti++) {
        const tok = toks[ti]!;
        addPackedPosting(exactPostings, tok, docIdx, fi);
        const st = stemAudioWord(tok);
        if (st !== tok) addPackedPosting(stemPostings, st, docIdx, fi);
      }
    }
    packCompactField(f0, docTitleCanon, docTitleComp, docTitleStarts, docIdx);
    packCompactField(f1, docIdCanon, docIdComp, docIdStarts, docIdx);
    packCompactField(
      f3.length === 0 && f4.length === 0 ? f2 : [...f2, ...f3, ...f4],
      null,
      docMetaComp,
      docMetaStarts,
      docIdx,
    );
    indexCompact3Grams(docTitleComp[docIdx]!, docTitleStarts[docIdx]!, docIdx);
    indexCompact3Grams(docIdComp[docIdx]!, docIdStarts[docIdx]!, docIdx);
    indexCompact3Grams(docMetaComp[docIdx]!, docMetaStarts[docIdx]!, docIdx);
  }

  const avg0 = n > 0 ? Math.max(1, fieldLenSums[0]! / n) : 1;
  const avg1 = n > 0 ? Math.max(1, fieldLenSums[1]! / n) : 1;
  const avg2 = n > 0 ? Math.max(1, fieldLenSums[2]! / n) : 1;
  const avg3 = n > 0 ? Math.max(1, fieldLenSums[3]! / n) : 1;
  const avg4 = n > 0 ? Math.max(1, fieldLenSums[4]! / n) : 1;
  const w0 = FIELD_SPECS[0]!.weight;
  const w1 = FIELD_SPECS[1]!.weight;
  const w2 = FIELD_SPECS[2]!.weight;
  const w3 = FIELD_SPECS[3]!.weight;
  const w4 = FIELD_SPECS[4]!.weight;
  const omb0 = 1 - FIELD_SPECS[0]!.b;
  const omb1 = 1 - FIELD_SPECS[1]!.b;
  const omb2 = 1 - FIELD_SPECS[2]!.b;
  const omb3 = 1 - FIELD_SPECS[3]!.b;
  const omb4 = 1 - FIELD_SPECS[4]!.b;
  const bDivAvg0 = FIELD_SPECS[0]!.b / avg0;
  const bDivAvg1 = FIELD_SPECS[1]!.b / avg1;
  const bDivAvg2 = FIELD_SPECS[2]!.b / avg2;
  const bDivAvg3 = FIELD_SPECS[3]!.b / avg3;
  const bDivAvg4 = FIELD_SPECS[4]!.b / avg4;

  const exactVocab = [...exactPostings.keys()].sort();
  const exactVocabByLen = new Map<number, VocabBucket>();
  for (let i = 0; i < exactVocab.length; i++) {
    const w = exactVocab[i]!;
    let bucket = exactVocabByLen.get(w.length);
    if (!bucket) {
      bucket = { words: [], masks: [] };
      exactVocabByLen.set(w.length, bucket);
    }
    bucket.words.push(w);
    bucket.masks.push(wordCharMask(w));
  }
  const stemVocabByLen = new Map<number, VocabBucket>();
  for (const w of stemPostings.keys()) {
    let bucket = stemVocabByLen.get(w.length);
    if (!bucket) {
      bucket = { words: [], masks: [] };
      stemVocabByLen.set(w.length, bucket);
    }
    bucket.words.push(w);
    bucket.masks.push(wordCharMask(w));
  }

  const search = (query: string): ScoredSearchMatch<T>[] => {
    const rawTokens = tokenizeAudioText(query);
    if (!rawTokens.length || n === 0) return [];

    const dedupedRaw = rawTokens.length === 1 ? rawTokens : [...new Set(rawTokens)];
    const hasMeaningful = dedupedRaw.some((t) => !STOP_WORDS.has(t));
    const queryTerms: PreparedQueryTerm[] = dedupedRaw.map((raw) => {
      const st = stemAudioWord(raw);
      const isStop = hasMeaningful && STOP_WORDS.has(raw);
      const syns = isStop
        ? []
        : [...new Set([...(SYNONYM_MAP.get(raw) ?? []), ...(SYNONYM_MAP.get(st) ?? [])])].filter(
            (s) => s !== raw && s !== st,
          );
      return {
        raw,
        stem: st,
        isStop,
        synonyms: syns,
        allowFuzzy: !isStop && raw.length >= 4 && !/^\d+$/.test(raw),
        maxDist: raw.length >= 8 ? 2 : 1,
      };
    });

    const queryCanonical = rawTokens.join(" ");
    const queryCompact = rawTokens.join("");
    const totalMeaningful = queryTerms.reduce((acc, t) => acc + (t.isStop ? 0 : 1), 0);

    ensureSearchScratch(n);
    const gen = scratchGen;
    const useFlatTerms = queryTerms.length <= SCRATCH_TERMS;
    const overflowTermHits = useFlatTerms
      ? null
      : new Map<number, { weights: Float32Array; scores: Float32Array; seen: Uint8Array }>();
    let touchedCount = 0;

    const recordTermScore = (
      docIdx: number,
      termIdx: number,
      score: number,
      matchWeight: number,
    ) => {
      if (scratchDocGen[docIdx] !== gen) {
        scratchDocGen[docIdx] = gen;
        scratchDocScore[docIdx] = 0;
        scratchTouched[touchedCount++] = docIdx;
      }
      if (useFlatTerms) {
        const slot = docIdx * SCRATCH_TERMS + termIdx;
        if (scratchTermGen[slot] !== gen) {
          scratchTermGen[slot] = gen;
          scratchTermScore[slot] = score;
          scratchTermWeight[slot] = matchWeight;
          scratchDocScore[docIdx] += score;
        } else {
          const prevScore = scratchTermScore[slot]!;
          if (score > prevScore) {
            scratchDocScore[docIdx] += score - prevScore;
            scratchTermScore[slot] = score;
          }
          if (matchWeight > scratchTermWeight[slot]!) {
            scratchTermWeight[slot] = matchWeight;
          }
        }
        return;
      }
      let entry = overflowTermHits!.get(docIdx);
      if (!entry) {
        const len = queryTerms.length;
        entry = {
          weights: new Float32Array(len),
          scores: new Float32Array(len),
          seen: new Uint8Array(len),
        };
        overflowTermHits!.set(docIdx, entry);
      }
      if (!entry.seen[termIdx]) {
        entry.seen[termIdx] = 1;
        entry.scores[termIdx] = score;
        entry.weights[termIdx] = matchWeight;
        scratchDocScore[docIdx] += score;
      } else {
        const prevScore = entry.scores[termIdx]!;
        if (score > prevScore) {
          scratchDocScore[docIdx] += score - prevScore;
          entry.scores[termIdx] = score;
        }
        if (matchWeight > entry.weights[termIdx]!) {
          entry.weights[termIdx] = matchWeight;
        }
      }
    };

    const scoreList = (
      postings: number[] | undefined,
      termIdx: number,
      matchWeight: number,
    ) => {
      if (!postings || postings.length === 0) return;
      const len = postings.length;
      const df = len >>> 1;
      const idfMul = Math.log(1 + (n - df + 0.5) / (df + 0.5)) * matchWeight;
      for (let i = 0; i < len; i += 2) {
        const docIdx = postings[i]!;
        const packed = postings[i + 1]!;
        const lenBase = docIdx * 5;
        let pseudoTf = 0;
        if (packed & 1) {
          const norm = omb0 + bDivAvg0 * fieldLengths[lenBase]!;
          pseudoTf += (w0 * ((packed >>> 5) & 15)) / (norm > 0.25 ? norm : 0.25);
        }
        if (packed & 2) {
          const norm = omb1 + bDivAvg1 * fieldLengths[lenBase + 1]!;
          pseudoTf += (w1 * ((packed >>> 9) & 15)) / (norm > 0.25 ? norm : 0.25);
        }
        if (packed & 4) {
          const norm = omb2 + bDivAvg2 * fieldLengths[lenBase + 2]!;
          pseudoTf += (w2 * ((packed >>> 13) & 15)) / (norm > 0.25 ? norm : 0.25);
        }
        if (packed & 8) {
          const norm = omb3 + bDivAvg3 * fieldLengths[lenBase + 3]!;
          pseudoTf += (w3 * ((packed >>> 17) & 15)) / (norm > 0.25 ? norm : 0.25);
        }
        if (packed & 16) {
          const norm = omb4 + bDivAvg4 * fieldLengths[lenBase + 4]!;
          pseudoTf += (w4 * ((packed >>> 21) & 15)) / (norm > 0.25 ? norm : 0.25);
        }
        const score = idfMul * ((pseudoTf * (BM25_K1 + 1)) / (pseudoTf + BM25_K1));
        recordTermScore(docIdx, termIdx, score, matchWeight);
      }
    };

    const scanPrefix = (prefix: string, termIdx: number, weight: number, excludeWord?: string) => {
      let vi = lowerBound(exactVocab, prefix);
      while (vi < exactVocab.length) {
        const vocabWord = exactVocab[vi]!;
        if (!vocabWord.startsWith(prefix)) break;
        if (vocabWord.length > prefix.length && vocabWord !== excludeWord) {
          scoreList(exactPostings.get(vocabWord), termIdx, weight);
        }
        vi++;
      }
    };

    for (let ti = 0; ti < queryTerms.length; ti++) {
      const qt = queryTerms[ti]!;
      const stopFactor = qt.isStop ? 0.25 : 1;

      scoreList(exactPostings.get(qt.raw), ti, 1.0 * stopFactor);

      if (qt.stem !== qt.raw) {
        scoreList(exactPostings.get(qt.stem), ti, 0.92 * stopFactor);
        scoreList(stemPostings.get(qt.stem), ti, 0.9 * stopFactor);
      } else {
        scoreList(stemPostings.get(qt.raw), ti, 0.92 * stopFactor);
      }

      if (qt.raw.length >= 2) {
        if (qt.stem.length >= 3 && qt.raw.startsWith(qt.stem)) {
          let vi = lowerBound(exactVocab, qt.stem);
          while (vi < exactVocab.length) {
            const vocabWord = exactVocab[vi]!;
            if (!vocabWord.startsWith(qt.stem)) break;
            if (vocabWord.length > qt.raw.length && vocabWord.startsWith(qt.raw)) {
              scoreList(exactPostings.get(vocabWord), ti, 0.84 * stopFactor);
            } else if (vocabWord !== qt.raw && vocabWord.length > qt.stem.length) {
              scoreList(exactPostings.get(vocabWord), ti, 0.78 * stopFactor);
            }
            vi++;
          }
        } else {
          scanPrefix(qt.raw, ti, 0.84 * stopFactor);
          if (qt.stem.length >= 3 && qt.stem !== qt.raw) {
            scanPrefix(qt.stem, ti, 0.78 * stopFactor, qt.raw);
          }
        }
      }

      for (let si = 0; si < qt.synonyms.length; si++) {
        const syn = qt.synonyms[si]!;
        scoreList(exactPostings.get(syn), ti, 0.72 * stopFactor);
        scoreList(stemPostings.get(syn), ti, 0.68 * stopFactor);
      }

      if (qt.allowFuzzy) {
        const fuzzyBuckets = (
          probe: string,
          maxDist: number,
          vocabByLen: Map<number, VocabBucket>,
          postingsMap: Map<string, number[]>,
          fw1: number,
          fw2: number,
          fwFirstDiff: number,
        ) => {
          const probeMask = wordCharMask(probe);
          const maxBitDiff = maxDist * 2;
          const probeFirst = probe.charCodeAt(0);
          const minLen = Math.max(3, probe.length - maxDist);
          const maxLen = probe.length + maxDist;
          for (let len = minLen; len <= maxLen; len++) {
            const bucket = vocabByLen.get(len);
            if (!bucket) continue;
            const { words, masks } = bucket;
            for (let bi = 0; bi < words.length; bi++) {
              if (popcount32(probeMask ^ masks[bi]!) > maxBitDiff) continue;
              const candidate = words[bi]!;
              if (candidate === probe || candidate.startsWith(probe)) continue;
              if (candidate.charCodeAt(0) !== probeFirst && probe.length <= 5) {
                const distFirst = damerauBounded(probe, candidate, 1);
                if (distFirst > 1) continue;
                scoreList(postingsMap.get(candidate), ti, fwFirstDiff * stopFactor);
                continue;
              }
              const dist = damerauBounded(probe, candidate, maxDist);
              if (dist <= maxDist) {
                const w = dist === 1 ? fw1 : fw2;
                scoreList(postingsMap.get(candidate), ti, w * stopFactor);
              }
            }
          }
        };
        fuzzyBuckets(qt.raw, qt.maxDist, exactVocabByLen, exactPostings, 0.58, 0.44, 0.54);
        fuzzyBuckets(qt.raw, qt.maxDist, stemVocabByLen, stemPostings, 0.52, 0.4, 0.48);
        if (qt.stem !== qt.raw && qt.stem.length >= 4) {
          const stemMaxDist = qt.stem.length >= 8 ? 2 : 1;
          fuzzyBuckets(qt.stem, stemMaxDist, exactVocabByLen, exactPostings, 0.5, 0.38, 0.46);
          fuzzyBuckets(qt.stem, stemMaxDist, stemVocabByLen, stemPostings, 0.46, 0.35, 0.42);
        }
      }
    }

    if (queryCompact.length >= 3) {
      const candidates: number[] | undefined = compact3Gram.get(queryCompact.slice(0, 3));
      if (candidates) {
        for (let ci = 0; ci < candidates.length; ci++) {
          const docIdx: number = candidates[ci]!;
          const titleHit = hasAnchoredCompact(docTitleComp[docIdx]!, docTitleStarts[docIdx]!, queryCompact);
          const idHit = titleHit
            ? null
            : hasAnchoredCompact(docIdComp[docIdx]!, docIdStarts[docIdx]!, queryCompact);
          const metaHit =
            titleHit || idHit
              ? null
              : hasAnchoredCompact(docMetaComp[docIdx]!, docMetaStarts[docIdx]!, queryCompact);
          const hit = titleHit ?? idHit ?? metaHit;
          if (!hit) continue;
          const baseBoost = titleHit
            ? hit === "exact"
              ? 14
              : hit === "prefix"
                ? 8.5
                : 5
            : idHit
              ? hit === "exact"
                ? 10
                : hit === "prefix"
                  ? 6
                  : 3.5
              : 2.2;
          if (scratchDocGen[docIdx] !== gen) {
            scratchDocGen[docIdx] = gen;
            scratchDocScore[docIdx] = baseBoost;
            scratchTouched[touchedCount++] = docIdx;
          } else {
            scratchDocScore[docIdx] += baseBoost;
          }
          if (useFlatTerms) {
            const baseSlot: number = docIdx * SCRATCH_TERMS;
            for (let ti = 0; ti < queryTerms.length; ti++) {
              const slot = baseSlot + ti;
              if (scratchTermGen[slot] !== gen) {
                scratchTermGen[slot] = gen;
                scratchTermWeight[slot] = 0.78;
                scratchTermScore[slot] = 0;
              }
            }
          } else {
            let entry = overflowTermHits!.get(docIdx);
            if (!entry) {
              const len = queryTerms.length;
              entry = {
                weights: new Float32Array(len),
                scores: new Float32Array(len),
                seen: new Uint8Array(len),
              };
              overflowTermHits!.set(docIdx, entry);
            }
            for (let ti = 0; ti < queryTerms.length; ti++) {
              if (!entry.seen[ti]) {
                entry.seen[ti] = 1;
                entry.weights[ti] = 0.78;
                entry.scores[ti] = 0;
              }
            }
          }
        }
      }
    }

    const strictMatches: ScoredSearchMatch<T>[] = [];
    const partialMatches: ScoredSearchMatch<T>[] = [];
    const minPartialTerms = totalMeaningful >= 3 ? Math.ceil(totalMeaningful * 0.6) : totalMeaningful;
    const isMultiTerm = rawTokens.length > 1;
    const prefixCanonical = `${queryCanonical} `;

    for (let k = 0; k < touchedCount; k++) {
      const docIdx = scratchTouched[k]!;
      let matchedMeaningful = 0;
      let matchedAll = 0;
      let exactTermCount = 0;
      if (useFlatTerms) {
        const baseSlot = docIdx * SCRATCH_TERMS;
        for (let ti = 0; ti < queryTerms.length; ti++) {
          const slot = baseSlot + ti;
          if (scratchTermGen[slot] !== gen) continue;
          matchedAll += 1;
          if (!queryTerms[ti]!.isStop) matchedMeaningful += 1;
          if (scratchTermWeight[slot]! >= 0.899) exactTermCount += 1;
        }
      } else {
        const entry = overflowTermHits!.get(docIdx);
        if (!entry) continue;
        for (let ti = 0; ti < queryTerms.length; ti++) {
          if (!entry.seen[ti]) continue;
          matchedAll += 1;
          if (!queryTerms[ti]!.isStop) matchedMeaningful += 1;
          if (entry.weights[ti]! >= 0.899) exactTermCount += 1;
        }
      }
      if (matchedMeaningful === 0 && matchedAll === 0) continue;

      let score = scratchDocScore[docIdx]!;
      const titleCanon = docTitleCanon[docIdx]!;
      if (titleCanon === queryCanonical) {
        score += 14;
      } else if (titleCanon.startsWith(prefixCanonical)) {
        score += 8;
      } else if (isMultiTerm && titleCanon.includes(queryCanonical)) {
        score += 5;
      }
      if (docIdCanon[docIdx] === queryCanonical) {
        score += 9;
      }
      score += exactTermCount * 1.4;

      const fullMatch = totalMeaningful > 0 ? matchedMeaningful >= totalMeaningful : matchedAll >= queryTerms.length;
      if (fullMatch) {
        score += 4;
        strictMatches.push({
          item: items[docIdx]!,
          score,
          matchedTerms: matchedMeaningful || matchedAll,
          totalTerms: totalMeaningful || queryTerms.length,
        });
      } else if (totalMeaningful >= 3 && matchedMeaningful >= minPartialTerms) {
        const coverage = matchedMeaningful / totalMeaningful;
        partialMatches.push({
          item: items[docIdx]!,
          score: score * (0.55 + 0.35 * coverage),
          matchedTerms: matchedMeaningful,
          totalTerms: totalMeaningful,
        });
      }
    }

    const chosen = strictMatches.length > 0 ? strictMatches : partialMatches;
    chosen.sort((a, b) => b.score - a.score);
    return chosen;
  };

  return { size: n, search };
};

const indexCache = new WeakMap<readonly unknown[], { key: unknown; index: AudioSearchIndex<unknown> }>();

const getOrCreateAudioSearchIndex = <T>(
  items: readonly T[],
  extract: (item: T) => AudioSearchDocument,
  cacheKey: unknown = extract,
): AudioSearchIndex<T> => {
  const cached = indexCache.get(items);
  if (cached && cached.key === cacheKey && cached.index.size === items.length) {
    return cached.index as AudioSearchIndex<T>;
  }
  const index = createAudioSearchIndex(items, extract);
  indexCache.set(items, { key: cacheKey, index: index as AudioSearchIndex<unknown> });
  return index;
};

export const warmAudioSearchIndex = <T>(
  items: readonly T[],
  extract: (item: T) => AudioSearchDocument,
  cacheKey: unknown = extract,
): void => {
  if (items.length === 0) return;
  getOrCreateAudioSearchIndex(items, extract, cacheKey);
};

export const searchAudioDocuments = <T>(
  items: readonly T[],
  query: string,
  extract: (item: T) => AudioSearchDocument,
  cacheKey: unknown = extract,
): ScoredSearchMatch<T>[] => {
  if (!query.trim() || items.length === 0) return [];
  return getOrCreateAudioSearchIndex(items, extract, cacheKey).search(query);
};
