export const EXPRESS = {
  onset: {
    surprise: 0.515,
    fear: 0.565,
    anger: 0.78,
    disgust: 0.78,
    joy: 0.78,
    sadness: 0.99,
  } as Record<string, number>,
  offset: {
    surprise: 0.98,
    fear: 1.27,
    anger: 1.27,
    disgust: 1.27,
    joy: 1.27,
    sadness: 1.52,
  } as Record<string, number>,
  calm: 0.8,
  fear: { brow: 0, mouth: 0.15, eyes: 0.3 },
};
export const PART: Record<string, string> = {
  y: "brow",
  tilt: "brow",
  L: "brow",
  R: "brow",
  smile: "mouth",
  open: "eyes",
  squint: "eyes",
  pupil: "eyes",
};
export const KIND: Record<string, string> = {
  surprised: "surprise",
  scared: "fear",
  worried: "fear",
  uneasy: "fear",
  sad: "sadness",
  happy: "joy",
  proud: "joy",
  smug: "joy",
  angry: "anger",
  annoyed: "anger",
  seething: "anger",
  restless: "anger",
  unimpressed: "disgust",
};

type Face = { [k: string]: number | Face };
const minJerk = (u: number) => {
  const x = Math.min(1, Math.max(0, u));
  return x * x * x * (10 + x * (-15 + 6 * x));
};
const NONE: Face = {};
/** How far field `part` has come at `u` of the change; in fear, brows lead mouth and eyes. */
const share = (part: string, u: number, fear: boolean) => {
  const s = fear ? ((EXPRESS.fear as Record<string, number>)[PART[part] ?? ""] ?? 0) : 0;
  return minJerk((u - s) / (1 - s));
};
const clear = (face: Face) => {
  for (const f in face) {
    if (typeof face[f] === "object") clear(face[f]);
    else face[f] = 0;
  }
};
function mix(a: Face, b: Face, u: number, fear: boolean, part: string, out: Face): Face {
  for (const f in out)
    if (a[f] === undefined && b[f] === undefined) {
      if (typeof out[f] === "object") clear(out[f]);
      else out[f] = 0;
    }
  for (const f in a) mixField(a, b, f, u, fear, part, out);
  for (const f in b) if (a[f] === undefined) mixField(a, b, f, u, fear, part, out);
  return out;
}
function mixField(a: Face, b: Face, f: string, u: number, fear: boolean, part: string, out: Face) {
  const x = a[f],
    y = b[f],
    p = part || f;
  if (typeof x === "object" || typeof y === "object") {
    const into = typeof out[f] === "object" ? out[f] : {};
    out[f] = mix((x as Face) ?? NONE, (y as Face) ?? NONE, u, fear, p, into);
  } else {
    const from = (x as number) ?? 0;
    out[f] = from + (((y as number) ?? 0) - from) * share(p, u, fear);
  }
}

export const changeTime = (a: string, b: string, kind = KIND, tempo = 1) => {
  const kb = kind[b],
    ka = kind[a];
  const safeTempo = Number.isFinite(tempo) ? Math.max(0, tempo) : 1;
  return (
    safeTempo *
    (kb
      ? (EXPRESS.onset[kb] ?? EXPRESS.calm)
      : ka
        ? (EXPRESS.offset[ka] ?? EXPRESS.calm)
        : EXPRESS.calm)
  );
};

export function express(
  keys: { t: number; mood: string }[],
  moods: Record<string, Face>,
  { kind = KIND, tempo = 1, order = true } = {},
) {
  const of = (n: string) => moods[n] ?? moods.neutral ?? {};
  if (!keys.length)
    return (_t?: number, out: Face = {}) => mix(of("neutral"), NONE, 0, false, "", out);
  const sorted = [...keys].sort((a, b) => a.t - b.t);
  const from: Face[] = [],
    dur: number[] = [];
  const during = (i: number, t: number, out: Face): Face => {
    if (i === 0) return mix(of(sorted[0]!.mood), NONE, 0, false, "", out);
    const T = dur[i]!;
    const fear = order && kind[sorted[i]!.mood] === "fear";
    const u = T > 1e-6 ? (t - sorted[i]!.t) / T : t >= sorted[i]!.t ? 1 : 0;
    return mix(from[i]!, of(sorted[i]!.mood), u, fear, "", out);
  };
  sorted.forEach((key, i) => {
    dur.push(i === 0 ? 0 : changeTime(sorted[i - 1]!.mood, key.mood, kind, tempo));
    from.push(during(Math.max(0, i - 1), key.t, {}));
  });
  return (t: number, out: Face = {}): Face => {
    let i = 0;
    while (i < sorted.length - 1 && t >= sorted[i + 1]!.t) i++;
    return during(i, t, out);
  };
}
