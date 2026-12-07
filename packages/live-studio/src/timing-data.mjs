import { cameraShotAtBoundary } from "./camera-clock.mjs";
import { isTornByReorder, remapOutputTime, startsOnHold, timebaseClock } from "./layer-timing.mjs";
import { equalJson } from "./merge-edits.mjs";
import { clipTiming, frameAt, playRanges, visibleOutputAt } from "./timing.mjs";

const overlaySpan = (clock, basis, a, b) => {
  const forward = basis ? (t, edge) => remapOutputTime(basis, clock, t, edge) : clock.outputAt;
  const srcA = basis ? basis.sourceAt(a, "after") : a,
    srcB = basis ? basis.sourceAt(b, "before") : b;
  const startEdge = startsOnHold(clock, a, forward, srcA) ? "before" : "after";
  const from = forward(a, startEdge);
  if (b > a && srcB > srcA && isTornByReorder(clock, srcA, srcB))
    return { from, to: from + (b - a), startEdge, torn: true };
  return { from, to: forward(b, "before"), startEdge, torn: false };
};

const soundSpan = (clock, a, b) => {
  const from = clock.outputAt(a, "after");
  if (b > a && isTornByReorder(clock, a, b)) return { from, to: from + (b - a), torn: true };
  return { from, to: clock.outputAt(b, "before"), torn: false };
};

const outgoingCameraKeys = (rows) =>
  new Set(
    rows.flatMap((key, i) => {
      if (!key.cut) return [];
      const prev = rows[i - 1];
      if (typeof key.tailId === "string") return [key.tailId];
      return prev && !prev.cut && prev.t === key.t ? [prev.id ?? prev] : [];
    }),
  );
const isShotCut = (key, clock, source = key.t) =>
  !!key.cut && (!clock.cameraShotStarts?.length || cameraShotAtBoundary(clock, source) >= 0);
const cameraEdge = (key, clock, outgoing, shotCut, inverse = false) => {
  if (shotCut && clock.cameraShotStarts?.length) return "before";
  if (!clock.cameraPicture) {
    if (!key.cut) return key.t > 0 ? "before" : "after";
    if (
      !shotCut &&
      !inverse &&
      Math.abs(frameAt(clock, clock.outputAt(key.t, "before")) - key.t) < 1e-8
    )
      return "before";
    return "after";
  }
  return shotCut || outgoing.has(key.id ?? key) || (!inverse && !clock.visible(key.t))
    ? "before"
    : "after";
};
const cameraPositions = (key, clock, edge, shotCut) => {
  if (shotCut) {
    const cut = (clock.cameraPicture ?? clock).outputAt(key.t, edge);
    const images = clock.cameraOutputsAt?.(key.t, "after") ?? [];
    return [cut, ...images.filter((t) => Math.abs(t - cut) > 1e-9)].sort((a, b) => a - b);
  }
  const positions = clock.cameraOutputsAt?.(key.t, edge);
  return positions?.length ? positions : [clock.outputAt(key.t, edge)];
};
const cameraVisible = (key, clock) =>
  clock.visible(key.t) || (!key.cut && clock.visible(key.t - 1e-7));
const cameraMeta = (key, t, alias, sourceRow) => ({
  source: key.t,
  output: t,
  alias,
  ...(sourceRow !== undefined && { sourceRow }),
});
const orderCameraRows = (a, b) =>
  a.t - b.t ||
  Number(!!a.cut || a.__timing?.source === 0) - Number(!!b.cut || b.__timing?.source === 0);

const projectCameraRows = (rows, clock) => {
  const outgoing = outgoingCameraKeys(rows);
  return rows
    .flatMap((key, index) => {
      if (!cameraVisible(key, clock)) return [];
      const shotCut = isShotCut(key, clock);
      const positions = cameraPositions(
        key,
        clock,
        cameraEdge(key, clock, outgoing, shotCut),
        shotCut,
      );
      const alias = positions.length > 1 ? (key.id ?? index) : undefined;
      const sharesSourceTime = rows[index - 1]?.t === key.t || rows[index + 1]?.t === key.t;
      const sourceRow = sharesSourceTime ? index : undefined;
      return positions.map((t) => {
        const lookup = shotCut ? (clock.cameraPicture ?? clock) : clock;
        const track =
          sourceRow !== undefined ||
          clock.placements ||
          clock.cameraRateAt ||
          (key.cut && clock.cameraShotStarts?.length) ||
          Math.abs(lookup.sourceAt(t, key.cut ? "after" : "before") - key.t) > 1e-8;
        return track
          ? { ...key, t, __timing: cameraMeta(key, t, alias, sourceRow) }
          : { ...key, t };
      });
    })
    .sort(orderCameraRows);
};

const unprojectCameraRows = (rows, clock, previous, previousClock) => {
  const aliases = new Map();
  const oldOutgoing = outgoingCameraKeys(previous ?? []);
  const outgoing = outgoingCameraKeys(rows);
  for (const [i, key] of (previous ?? []).entries()) {
    if (!cameraVisible(key, previousClock)) continue;
    const shotCut = isShotCut(key, previousClock);
    const count = cameraPositions(
      key,
      previousClock,
      cameraEdge(key, previousClock, oldOutgoing, shotCut),
      shotCut,
    ).length;
    if (count > 1) aliases.set(key.id ?? i, { key, count, seen: 0, best: null });
  }
  const result = [];
  for (const key of rows) {
    const { __timing: meta, ...fields } = key;
    const picture = clock.cameraPicture ?? clock;
    const shotCut = meta
      ? isShotCut(key, previousClock, meta.source)
      : isShotCut(key, clock, picture.sourceAt(key.t, "before"));
    const edge = cameraEdge(key, clock, outgoing, shotCut, true);
    const basis = shotCut ? picture : clock;
    const moved = !meta || Math.abs(key.t - meta.output) >= 1e-9;
    const samePlacement =
      !moved &&
      (clock === previousClock ||
        cameraPositions({ ...key, t: meta.source }, clock, edge, shotCut).some(
          (t) => Math.abs(t - key.t) < 1e-9,
        ));
    const candidate = { ...fields, t: samePlacement ? meta.source : basis.sourceAt(key.t, edge) };
    const alias =
      meta && (key.id === undefined || key.id === meta.alias) ? aliases.get(meta.alias) : undefined;
    if (alias) {
      alias.seen++;
      const edited = moved || !equalJson({ ...fields, t: meta.source }, alias.key);
      if (!alias.best || (edited && !alias.best.edited)) alias.best = { candidate, edited };
    } else result.push(candidate);
  }
  for (const alias of aliases.values())
    if (alias.seen === alias.count) result.push(alias.best.candidate);
  result.push(
    ...structuredClone((previous ?? []).filter((key) => !cameraVisible(key, previousClock))),
  );
  return result.sort(orderCameraRows);
};

const clonePlain = (v) => {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) {
    const out = [];
    for (let i = 0; i < v.length; i++) out.push(clonePlain(v[i]));
    return out;
  }
  const out = {};
  for (const k in v) out[k] = clonePlain(v[k]);
  return out;
};

const isIdentityClock = (clock) =>
  clock.duration === clock.sourceDuration &&
  !clock.segments.some(
    (s) =>
      s.blank || s.kind !== "play" || s.rate0 !== 1 || s.rate1 !== 1 || s.from !== s.sourceFrom,
  );

const cloneSoundClip = (clip, skipTiming = false) => {
  const out = {};
  for (const k in clip) {
    if (skipTiming && k === "__timing") continue;
    const v = clip[k];
    out[k] = v !== null && typeof v === "object" ? clonePlain(v) : v;
  }
  return out;
};

const mapSoundClip = (clip, list, clock, inverse, durations) => {
  const meta = clip.__timing,
    original = meta?.source;
  const c = cloneSoundClip(clip, inverse);
  const time = inverse ? clock.sourceAt : clock.outputAt;
  const a = list === "beds" ? c.from : c.at;
  const length =
    list === "beds"
      ? c.to - a
      : (c.length ?? ((durations[c.name] ?? 0) - (c.start ?? 0)) / (c.rate ?? 1));
  const oldFrom = original && (list === "beds" ? original.from : original.at),
    oldTo = original && oldFrom + meta.duration;
  const b = a + Math.max(0, length);
  if (!inverse) {
    const span = soundSpan(clock, a, b);
    const restore = (t) => (span.torn ? span.from + (t - a) : time(t));
    if (c.gainKeys) c.gainKeys = c.gainKeys.map((k) => ({ ...k, t: restore(a + k.t) - span.from }));
    if (c.beats) c.beats = c.beats.map((t) => restore(a + t) - span.from);
    if (c.fadeIn !== undefined) c.fadeIn = restore(a + c.fadeIn) - span.from;
    if (c.fadeOut !== undefined) c.fadeOut = span.to - restore(b - c.fadeOut);
    if (list === "beds") {
      c.from = span.from;
      c.to = span.to;
    } else {
      c.at = span.from;
      if (length > 0 || c.length !== undefined) c.length = span.to - span.from;
      else if (!clock.visible(a) || durations[c.name] !== undefined) c.length = 0;
    }
    const timeline = span.torn
      ? b > a
        ? [
            {
              kind: "play",
              sourceFrom: 0,
              sourceTo: b - a,
              from: 0,
              to: b - a,
              rate0: 1,
              rate1: 1,
            },
          ]
        : []
      : clipTiming(clock, a, b);
    c.__timing = { source: cloneSoundClip(clip, false), duration: length, timeline };
    return c;
  }
  const origSpan = original && soundSpan(clock, oldFrom, oldTo);
  const from = original && Math.abs(a - origSpan.from) < 1e-9 ? oldFrom : time(a, "after");
  let to = original && Math.abs(b - origSpan.to) < 1e-9 ? oldTo : time(b, "before");
  const checkSpan = to > from ? soundSpan(clock, from, to) : null;
  const tornOut =
    b > a &&
    (!checkSpan || Math.abs(checkSpan.from - a) > 1e-7 || Math.abs(checkSpan.to - b) > 1e-7);
  if (tornOut) to = from + (b - a);
  const restore = (t, source) => {
    if (original && Number.isFinite(source)) {
      const expected = origSpan.torn ? origSpan.from + (source - oldFrom) : clock.outputAt(source);
      if (Math.abs(t - expected) < 1e-9) return source;
    }
    return tornOut ? from + (t - a) : time(t, "after");
  };
  if (c.gainKeys)
    c.gainKeys = c.gainKeys.map((k, i) => ({
      ...k,
      t: restore(a + k.t, oldFrom + original?.gainKeys?.[i]?.t) - from,
    }));
  if (c.beats)
    c.beats = c.beats.map((t, i) => restore(a + t, oldFrom + original?.beats?.[i]) - from);
  if (c.fadeIn !== undefined) c.fadeIn = restore(a + c.fadeIn, oldFrom + original?.fadeIn) - from;
  if (c.fadeOut !== undefined) c.fadeOut = to - restore(b - c.fadeOut, oldTo - original?.fadeOut);
  if (list === "beds") {
    c.from = from;
    c.to = to;
  } else {
    c.at = from;
    if (length > 0 || c.length !== undefined) c.length = to - from;
  }
  if (!original) return c;
  const ratio = (original.rate ?? 1) / (c.rate ?? 1);
  if (ratio !== 1) {
    if (list === "beds") c.to = from + meta.duration * ratio;
    else c.length = meta.duration * ratio;
    if (c.gainKeys && original.gainKeys)
      c.gainKeys = c.gainKeys.map((k, i) => ({ ...k, t: original.gainKeys[i].t * ratio }));
    if (original.beats) c.beats = original.beats.map((t) => t * ratio);
    if (original.fadeIn !== undefined) c.fadeIn = original.fadeIn * ratio;
    if (original.fadeOut !== undefined) c.fadeOut = original.fadeOut * ratio;
  } else if ((c.start ?? 0) !== (original.start ?? 0) && (from !== oldFrom || to !== oldTo)) {
    c.start = (original.start ?? 0) + (c.reverse ? oldTo - to : from - oldFrom) * (c.rate ?? 1);
  }
  if (list === "sfx" && original.length === undefined && from === oldFrom && to === oldTo)
    delete c.length;
  return c;
};

export const mapTimeline = (
  name,
  data,
  clock,
  inverse = false,
  previous = null,
  durations = {},
  previousClock = clock,
) => {
  if (data === null) return null;
  if (name === "sound") {
    const hasForClip = typeof clock.forClip === "function";
    const identityCache = new Map();
    const clockIdentity = (cl) => {
      let cached = identityCache.get(cl);
      if (cached === undefined) {
        cached = isIdentityClock(cl);
        identityCache.set(cl, cached);
      }
      return cached;
    };
    const result = {};
    for (const k in data) {
      if (k === "beds" || k === "sfx") {
        const items = data[k];
        if (!Array.isArray(items)) {
          result[k] = items;
          continue;
        }
        const outList = [];
        for (let i = 0; i < items.length; i++) {
          const clip = items[i];
          const clipClock = hasForClip ? clock.forClip(clip, k, data) : clock;
          outList.push(
            clockIdentity(clipClock)
              ? cloneSoundClip(clip, inverse)
              : mapSoundClip(clip, k, clipClock, inverse, durations),
          );
        }
        result[k] = outList;
      } else {
        const v = data[k];
        result[k] = v !== null && typeof v === "object" ? clonePlain(v) : v;
      }
    }
    return result;
  }
  const out = structuredClone(data),
    time = inverse ? clock.sourceAt : clock.outputAt;
  if (name === "cam")
    return inverse
      ? unprojectCameraRows(out, clock, previous, previousClock)
      : projectCameraRows(out, clock);
  const isKeyTrack = name === "lights";
  const keyInPlay = (k) =>
    clock.visible(k.t) || (isKeyTrack && !k.cut && clock.visible(k.t - 1e-7));
  const heldLightTime = (k) =>
    name === "lights" && !keyInPlay(k) ? visibleOutputAt(clock, k.t) : null;
  const keyVisible = (k) => keyInPlay(k) || heldLightTime(k) !== null;
  const keys = (value, before, depth = 0) => {
    if (!value || typeof value !== "object") return value;
    if (Array.isArray(value)) {
      if (
        value.every((k) => k && typeof k === "object" && !Array.isArray(k) && Number.isFinite(k.t))
      ) {
        const mapped = value
          .filter((k) => inverse || keyVisible(k))
          .map((k) => {
            const edge = isKeyTrack && !k.cut && k.t > 0 ? "before" : "after";
            const meta = k.__timing;
            const t =
              inverse && meta && Math.abs(k.t - meta.output) < 1e-9
                ? meta.source
                : ((inverse ? null : heldLightTime(k)) ?? time(k.t, edge));
            const next = { ...k, t };
            if (inverse) delete next.__timing;
            else if (name === "lights" || clock.placements)
              next.__timing = { source: k.t, output: t };
            return next;
          });
        if (inverse && Array.isArray(before))
          mapped.push(...structuredClone(before.filter((k) => !keyVisible(k))));
        return mapped.sort(
          (a, b) =>
            a.t - b.t ||
            (isKeyTrack
              ? Number(!!a.cut || a.__timing?.source === 0) -
                Number(!!b.cut || b.__timing?.source === 0)
              : 0),
        );
      }
      return value.map((v, i) => keys(v, before?.[i], depth + 1));
    }
    for (const k of Object.keys(value))
      if (k !== "__timing") value[k] = keys(value[k], before?.[k], depth + 1);
    if (depth > 0 && Number.isFinite(value.t)) {
      const meta = value.__timing;
      const hiddenBefore = inverse && before && Number.isFinite(before.t) && !keyVisible(before);
      const unchanged = meta && Math.abs(value.t - meta.output) < 1e-9;
      const t = inverse
        ? unchanged
          ? meta.source
          : hiddenBefore && Math.abs(value.t - clock.outputAt(before.t, "after")) < 1e-9
            ? before.t
            : time(value.t, "after")
        : time(value.t, "after");
      if (inverse) delete value.__timing;
      else if (clock.placements || !keyVisible(value))
        value.__timing = { source: value.t, output: t };
      value.t = t;
    }
    return value;
  };
  if (name.startsWith("keys/")) return keys(out, previous);
  if (name === "lights")
    return Array.isArray(out)
      ? keys(out, previous)
      : { ...out, keys: keys(out.keys, previous?.keys) };
  if (name === "text" || name === "adjustment" || name === "openfilm") {
    for (const [index, item] of out.items.entries()) {
      const a = item.from,
        b = item.to;
      const basis = item.timebase && timebaseClock(item.timebase);
      const forward = basis ? (t, edge) => remapOutputTime(basis, clock, t, edge) : clock.outputAt;
      const backward = basis ? (t, edge) => remapOutputTime(clock, basis, t, edge) : clock.sourceAt;
      const original = inverse ? item.__timing?.source : null;
      if (!inverse) {
        const span = overlaySpan(clock, basis, a, b);
        item.from = span.from;
        item.to = span.to;
        if (item.in?.len !== undefined)
          item.in.len = span.torn ? item.in.len : forward(a + item.in.len, "after") - item.from;
        if (item.out?.len !== undefined)
          item.out.len = span.torn ? item.out.len : item.to - forward(b - item.out.len, "after");
        if (Array.isArray(item.highlight)) {
          const shift = item.from - a;
          item.highlight = item.highlight.map(([at, word]) => [
            span.torn ? at + shift : forward(at, "after"),
            word,
          ]);
        }
        item.__timing = { source: structuredClone(data.items[index]) };
        continue;
      }
      const origSpan = original && overlaySpan(clock, basis, original.from, original.to);
      item.from =
        original && Math.abs(a - origSpan.from) < 1e-9 ? original.from : backward(a, "after");
      item.to = original && Math.abs(b - origSpan.to) < 1e-9 ? original.to : backward(b, "before");
      const restore = (t, source, edge = "after") =>
        original && Number.isFinite(source) && Math.abs(t - forward(source, edge)) < 1e-9
          ? source
          : backward(t, edge);
      if (item.in?.len !== undefined) {
        const origIn =
          original?.in?.len !== undefined
            ? origSpan.torn
              ? origSpan.from + original.in.len
              : forward(original.from + original.in.len, "after")
            : NaN;
        item.in.len =
          Number.isFinite(origIn) &&
          Math.abs(a + item.in.len - origIn) < 1e-9 &&
          item.from === original.from
            ? original.in.len
            : restore(a + item.in.len, original?.from + original?.in?.len, "after") - item.from;
      }
      if (item.out?.len !== undefined) {
        const origOut =
          original?.out?.len !== undefined
            ? origSpan.torn
              ? origSpan.to - original.out.len
              : forward(original.to - original.out.len, "after")
            : NaN;
        item.out.len =
          Number.isFinite(origOut) &&
          Math.abs(b - item.out.len - origOut) < 1e-9 &&
          item.to === original.to
            ? original.out.len
            : item.to - restore(b - item.out.len, original?.to - original?.out?.len, "after");
      }
      if (Array.isArray(item.highlight)) {
        const origHighlights = Array.isArray(original?.highlight) ? original.highlight : null;
        item.highlight = item.highlight.map(([at, word], hi) => {
          const origEntry = origHighlights?.[hi];
          const origAt = Array.isArray(origEntry) ? origEntry[0] : NaN;
          const origMapped = Number.isFinite(origAt)
            ? origSpan?.torn
              ? origAt + (origSpan.from - original.from)
              : forward(origAt, "after")
            : NaN;
          const mappedAt =
            Number.isFinite(origMapped) &&
            Math.abs(at - origMapped) < 1e-9 &&
            (!origSpan?.torn || item.from === original.from)
              ? origAt
              : restore(at, origAt, "after");
          return [mappedAt, word];
        });
      }
      const input = data.items[index];
      const check = item.to > item.from ? overlaySpan(clock, basis, item.from, item.to) : null;
      const mismatch =
        !check ||
        Math.abs(check.from - a) > 1e-7 ||
        Math.abs(check.to - b) > 1e-7 ||
        (input.in?.len !== undefined &&
          Math.abs(
            (check.torn ? item.in.len : forward(item.from + item.in.len, "after") - check.from) -
              input.in.len,
          ) > 1e-7) ||
        (input.out?.len !== undefined &&
          Math.abs(
            (check.torn ? item.out.len : check.to - forward(item.to - item.out.len, "after")) -
              input.out.len,
          ) > 1e-7) ||
        (Array.isArray(input.highlight) &&
          input.highlight.some(([at], hi) => {
            const mapped = item.highlight?.[hi]?.[0];
            if (!Number.isFinite(mapped)) return true;
            const roundTrip = check.torn
              ? mapped + (check.from - item.from)
              : forward(mapped, "after");
            return Math.abs(roundTrip - at) > 1e-7;
          }));
      if (b > a && mismatch) {
        item.from = a;
        item.to = b;
        if (input.in) item.in = structuredClone(input.in);
        if (input.out) item.out = structuredClone(input.out);
        if (Array.isArray(input.highlight)) item.highlight = structuredClone(input.highlight);
        item.timebase = structuredClone(clock.timebase);
      }
      delete item.__timing;
    }
  }
  return out;
};

export const mapVoice = (lines, clock) => {
  const segments = [
    ...clock.segments,
    {
      kind: "play",
      sourceFrom: clock.sourceDuration,
      sourceTo: Infinity,
      from: clock.duration,
      to: Infinity,
      rate0: 1,
      rate1: 1,
    },
  ];
  const ranges = playRanges({ segments }, 0, Infinity).map((r) => ({
    ...r,
    clock: { segments: segments.filter((s) => s.from < r.to && s.to > r.from) },
  }));
  return lines
    .flatMap((l) =>
      ranges.flatMap((r) => {
        const a = Math.max(l.s, r.sourceFrom),
          b = Math.min(l.e, r.sourceTo);
        if (b <= a) return [];
        const [span] = playRanges(r.clock, a, b);
        const words = l.words
          .filter((w) => w.e > a && w.s < b)
          .map((w) => ({
            ...w,
            s: playRanges(r.clock, Math.max(w.s, a), b)[0].from,
            e: playRanges(r.clock, a, Math.min(w.e, b))[0].to,
          }));
        return [
          {
            ...l,
            s: span.from,
            e: span.to,
            words,
            ...(words.length && { text: words.map((w) => w.w).join(" ") }),
            ...(Number.isFinite(r.to) && { until: r.to }),
          },
        ];
      }),
    )
    .sort((a, b) => a.s - b.s || a.e - b.e);
};
