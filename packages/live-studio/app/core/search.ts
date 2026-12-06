const UNICODE_CAMEL_RE = /(\p{Ll})(\p{Lu})/gu;
const COMBINING_MARK_RE = /\p{M}/gu;
const UNICODE_SPLIT_RE = /[^\p{L}\p{N}]+/u;

const unicodeWords = (s: string): string[] =>
  s
    .replace(UNICODE_CAMEL_RE, "$1 $2")
    .normalize("NFD")
    .replace(COMBINING_MARK_RE, "")
    .toLowerCase()
    .replace(/đ/g, "d")
    .split(UNICODE_SPLIT_RE)
    .filter(Boolean);

export const words = (s: string): string[] => {
  if (!s) return [];
  const n = s.length;
  const out: string[] = [];
  let start = -1;
  let hasUpper = false;
  let prevLower = false;
  for (let i = 0; i < n; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0x61 && c <= 0x7a) {
      if (start === -1) start = i;
      prevLower = true;
    } else if (c >= 0x41 && c <= 0x5a) {
      if (prevLower) {
        const part = s.slice(start, i);
        out.push(hasUpper ? part.toLowerCase() : part);
        start = i;
        hasUpper = true;
      } else {
        if (start === -1) start = i;
        hasUpper = true;
      }
      prevLower = false;
    } else if (c >= 0x30 && c <= 0x39) {
      if (start === -1) start = i;
      prevLower = false;
    } else if (c < 0x80 || c === 0x00a0 || c === 0x00b7 || (c >= 0x2010 && c <= 0x2027)) {
      if (start !== -1) {
        const part = s.slice(start, i);
        out.push(hasUpper ? part.toLowerCase() : part);
        start = -1;
        hasUpper = false;
      }
      prevLower = false;
    } else {
      return unicodeWords(s);
    }
  }
  if (start !== -1) {
    const part = s.slice(start);
    out.push(hasUpper ? part.toLowerCase() : part);
  }
  return out;
};

export const matchesWords = (have: readonly string[], want: readonly string[]): boolean => {
  if (!want.length) return true;
  return want.every((w) => have.some((h) => h.startsWith(w)));
};

export const matcher = (q: string) => {
  const want = words(q);
  return (text: string) => {
    if (!want.length) return true;
    return matchesWords(words(text), want);
  };
};

export const scheduleIdleBatch = (
  total: number,
  stepSlice: (startIndex: number, batchSize: number) => number,
  shouldContinue: () => boolean = () => true,
): (() => void) => {
  if (typeof window === "undefined" || total <= 0) return () => {};
  let idx = 0;
  let cancelled = false;
  const scheduleNext = (cb: (idle?: IdleDeadline) => void): (() => void) => {
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(cb);
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(cb, 16);
    return () => window.clearTimeout(id);
  };
  let cancelStep = () => {};
  const step = (idle?: IdleDeadline) => {
    if (cancelled || !shouldContinue()) return;
    if (!idle) idx = stepSlice(idx, 600);
    else
      do idx = stepSlice(idx, 40);
      while (idx < total && idle.timeRemaining() > 2);
    if (idx < total) cancelStep = scheduleNext(step);
  };
  cancelStep = scheduleNext(step);
  return () => {
    cancelled = true;
    cancelStep();
  };
};
