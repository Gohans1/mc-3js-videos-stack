export const POP = {
  turn: { min: 15, ratio: 4, floor: 1, jump: 90, unit: "°" },
  move: { min: 0.08, ratio: 4, floor: 0.01, unit: " m" },
  face: { min: 0.35, ratio: 4, floor: 0.02, unit: " face px" },
  landmarks: { min: 0.35, ratio: 4, floor: 0.02, unit: " face px" },
};
export const SEEN_SHARE_OF_FRAME_HEIGHT = 0.02;
export const SLIDE = {
  lift: 0.02,
  rise: 0.15,
  far: 0.04,
  window: 0.5,
  within: 3,
  merge: 0.5,
  minFrames: 4,
  pawSeen: 0.002,
};

export const ARM = {
  share: 0.06,
  largeShare: 0.15,
  buried: 0.7,
  minFrames: 5,
  limits: {
    forearmTwistMaxDeg: 150,
    wristBendMaxDeg: 110,
    elbowMaxDeg: 160,
    armRaiseMaxDeg: 95,
  },
};

const DISTAL_BONE_RE = /(?:Hand(?:Thumb|Index|Middle|Ring|Pinky)|ToeBase|Toe_End)/i;
export const isDistalBone = (name) => Boolean(name && DISTAL_BONE_RE.test(name));
export const pickSupportHit = (hits, eps = 1e-4) => {
  let minDist = Infinity;
  for (const hit of hits) if (hit.distance < minDist) minDist = hit.distance;
  let best = null;
  for (const hit of hits) {
    if (hit.distance > minDist + eps) continue;
    if (!best || hit.id < best.id) best = hit;
  }
  return best;
};

const angle = (a, b) => {
  const dot = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return (2 * Math.acos(Math.min(1, dot)) * 180) / Math.PI;
};
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const farthest = (a, b) => {
  let most = 0;
  for (let i = 0; i < a.length; i += 2) most = Math.max(most, Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1]));
  return most;
};
const crossesCut = (a, b, cuts) => cuts.some((c) => a < c && c <= b + 1e-9);
export const touches = (a, b, windows) => windows.some(([from, to]) => b > from && a < to);
const FLANK_REACH = 3;
const FARTHER_FLANK = 0.5;

const measureOf = (kind) => (kind === "turn" ? angle : kind === "landmarks" ? farthest : dist);
const motionOf = (track, cuts, windows) => {
  const { t, v, kind } = track;
  const measure = measureOf(kind);
  return t.map((s, i) =>
    i && v[i] && v[i - 1] && !crossesCut(t[i - 1], s, cuts) && !touches(t[i - 1], s, windows)
      ? measure(v[i - 1], v[i])
      : null,
  );
};
const flankOf = (motion, from, dir, jump) => {
  const [nearest, ...farther] = Array.from(
    { length: FLANK_REACH },
    (_, k) => motion[from + dir * k],
  ).filter((x) => x != null);
  if (nearest === undefined) return null;
  return Math.max(nearest, ...farther.filter((x) => x < jump).map((x) => x * FARTHER_FLANK));
};

export function findPops(tracks, cuts, windows = []) {
  const out = [];
  for (const track of tracks) {
    const rule = POP[track.kind];
    if (!rule) continue;
    const motion = motionOf(track, cuts, windows);
    const oneEndShows = track.kind === "move";
    const steps = motion.map((x, i) => {
      const [before, after] = [track.seen[i - 1], track.seen[i]];
      return x != null && (oneEndShows ? before || after : before && after) ? x : null;
    });
    const measure = measureOf(track.kind);
    const popped = new Set();
    const found = [];
    for (const frames of [2, 1])
      for (let i = 1; i + frames <= steps.length; i++) {
        const span = steps.slice(i, i + frames);
        if (span.some((x) => x === null) || popped.has(i) || popped.has(i + frames - 1)) continue;
        const step = Math.max(...span, frames === 1 ? 0 : measure(track.v[i - 1], track.v[i + 1]));
        if (step < rule.min) continue;
        const flanks = [flankOf(motion, i - 1, -1, rule.min), flankOf(motion, i + frames, 1, rule.min)];
        const bothSides = flanks.every((f) => f != null);
        const outgrows =
          bothSides &&
          [span[0], span.at(-1)].every(
            (inner, k) => inner > rule.ratio * Math.max(flanks[k], rule.floor),
          );
        if (!outgrows && !(frames === 1 && rule.jump && step >= rule.jump)) continue;
        const ends = oneEndShows
          ? Array.from({ length: frames + 1 }, (_, k) => i - 1 + k).filter((k) => track.seen[k])
          : [i + frames - 1];
        const swing = track.swing && Math.max(...ends.map((k) => track.swing(k, step)));
        if (swing < SEEN_SHARE_OF_FRAME_HEIGHT) continue;
        for (let k = i; k < i + frames; k++) popped.add(k);
        found.push({
          start: i,
          end: i + frames - 1,
          pop: {
            t: track.t[i + frames - 1],
            owner: track.owner,
            ...(track.look ? { look: true } : {}),
            part: track.part,
            kind: track.kind,
            frames,
            step,
            ...(swing === undefined ? {} : { swing }),
            around: Math.max(0, ...flanks.filter((f) => f != null)),
            near: [-3, -2, -1, 0, 1, 2, 3].map((k) => steps[i + k] ?? null),
          },
        });
      }
    found.sort((a, b) => a.start - b.start);
    const merged = [];
    for (const next of found) {
      const last = merged.at(-1);
      if (last?.end === next.start - 1) {
        last.pop.frames += next.pop.frames;
        last.pop.step = Math.max(last.pop.step, next.pop.step);
        last.pop.t = next.pop.t;
        last.end = next.end;
      } else merged.push(next);
    }
    out.push(...merged.map((m) => m.pop));
  }
  return out.sort((a, b) => a.t - b.t);
}

const weight = (jump) => jump.step / POP[jump.kind].min;

export function popEvents(pops) {
  const out = [];
  const latest = new Map();
  for (const jump of [...pops].sort((a, b) => a.t - b.t)) {
    const look = Boolean(jump.look);
    const key = `${look}|${jump.owner}`;
    const last = latest.get(key);
    if (last && jump.t - last.to <= SLIDE.merge) {
      last.to = jump.t;
      last.jumps.push(jump);
    } else {
      const event = {
        owner: jump.owner,
        ...(look ? { look } : {}),
        from: jump.t,
        to: jump.t,
        jumps: [jump],
      };
      latest.set(key, event);
      out.push(event);
    }
  }
  for (const event of out) event.jumps.sort((a, b) => weight(b) - weight(a));
  return out;
}

export function armEvents(hits) {
  const poses = new Map();
  for (const hit of hits) {
    const key = `${hit.owner}|${hit.fault}`;
    if (!poses.has(key)) poses.set(key, []);
    poses.get(key).push(hit);
  }
  const runs = [];
  for (const frames of poses.values()) {
    frames.sort((a, b) => a.i - b.i);
    let start = 0;
    for (let k = 1; k <= frames.length; k++) {
      if (k < frames.length && frames[k].i === frames[k - 1].i + 1) continue;
      if (k - start >= ARM.minFrames) {
        const run = frames.slice(start, k);
        const { owner, fault } = run[0];
        const degrees = run.flatMap((hit) => hit.value ?? []);
        const value = degrees.length ? Math.max(...degrees) : null;
        runs.push({ owner, fault, value, from: run[0].t, to: run.at(-1).t });
      }
      start = k;
    }
  }
  const out = [];
  const latest = new Map();
  for (const { owner, fault, value, from, to } of runs.sort((a, b) => a.from - b.from)) {
    let event = latest.get(owner);
    if (!event || from - event.to > SLIDE.merge) {
      event = { owner, from, to, faults: {} };
      latest.set(owner, event);
      out.push(event);
    }
    event.to = Math.max(event.to, to);
    const worst = event.faults[fault];
    event.faults[fault] = value === null ? (worst ?? null) : Math.max(worst ?? 0, value);
  }
  return out;
}

const surfaceOf = (support, id) =>
  support.id === id ? support : support.under?.find((surface) => surface.id === id);

const driftOn = (support, id, start, end, within) => {
  let far = 0;
  for (let k = start + 1; k < end; k++) {
    const next = surfaceOf(support[k], id)?.position;
    if (!next) return Infinity;
    const { position, scale } = surfaceOf(support[Math.max(start, k - within)], id);
    far = Math.max(
      far,
      Math.hypot(
        (next[0] - position[0]) * scale[0],
        (next[1] - position[1]) * scale[1],
        (next[2] - position[2]) * scale[2],
      ),
    );
  }
  return far;
};

export function plantedRuns({ t, seen, support }, cuts, ignoreSpans = []) {
  const dt = t.length > 1 ? t[1] - t[0] : 1;
  const reach = Math.max(1, Math.round(SLIDE.window / dt));
  const planted = t.map((_, i) => {
    const foot = support[i];
    if (!seen[i] || !foot || touches(t[i], t[i], ignoreSpans)) return false;
    let low = Infinity;
    for (let k = Math.max(0, i - reach); k <= Math.min(t.length - 1, i + reach); k++)
      if (support[k]?.id === foot.id) low = Math.min(low, support[k].height);
    const previous = support[i - 1];
    const rise = previous?.id === foot.id ? Math.abs(foot.height - previous.height) / dt : 0;
    return foot.height <= low + SLIDE.lift && rise < SLIDE.rise;
  });
  const runs = [];
  let start = -1;
  for (let i = 0; i <= t.length; i++) {
    const on =
      planted[i] &&
      (start < 0 || (support[i].id === support[start].id && !crossesCut(t[i - 1], t[i], cuts)));
    if (on && start < 0) start = i;
    if (on) continue;
    if (start >= 0 && i - start >= SLIDE.minFrames) runs.push([start, i]);
    start = i < t.length && planted[i] ? i : -1;
  }
  return runs;
}

const jumpInstants = (jumps, owner, dt) =>
  jumps
    .filter((jump) => jump.owner === owner && !jump.look)
    .flatMap(({ t, frames }) => Array.from({ length: frames }, (_, k) => t - k * dt - 1e-6));

export function findSlides(soles, cuts, jumps = [], ignoreSpans = []) {
  const runs = [];
  for (const sole of soles) {
    const { t, support, owner } = sole;
    const dt = t.length > 1 ? t[1] - t[0] : 1;
    const breaks = [...cuts, ...jumpInstants(jumps, owner, dt)];
    for (const [start, end] of plantedRuns(sole, breaks, ignoreSpans)) {
      const resting = [support[start], ...(support[start].under ?? [])];
      const far = Math.min(...resting.map(({ id }) => driftOn(support, id, start, end, Math.round(SLIDE.within / dt))));
      if (far > SLIDE.far)
        runs.push({
          owner: sole.owner,
          actor: sole.actor,
          part: sole.part,
          look: Boolean(sole.look),
          from: t[start],
          to: t[end - 1],
          far,
        });
    }
  }
  runs.sort((a, b) => a.from - b.from);
  const out = [];
  const latest = new Map();
  for (const r of runs) {
    const key = `${r.actor}|${r.owner}`;
    const last = latest.get(key);
    if (last && r.from - last.to <= SLIDE.merge) {
      last.to = Math.max(last.to, r.to);
      last.worst = Math.max(last.worst, r.far);
      last.runs++;
      if (!last.parts.includes(r.part)) last.parts.push(r.part);
    } else {
      const slide = {
        owner: r.owner,
        ...(r.look ? { look: true } : {}),
        parts: [r.part],
        from: r.from,
        to: r.to,
        worst: r.far,
        runs: 1,
      };
      latest.set(key, slide);
      out.push(slide);
    }
  }
  return out;
}

const samePop = (a, b, fps) =>
  a.owner === b.owner && a.part === b.part && a.kind === b.kind && Math.abs(a.t - b.t) <= 1.5 / fps;

const knownBy = (previous) => {
  const known = previous?.known ?? previous;
  return Array.isArray(known?.pops) && Array.isArray(known.slides) ? known : null;
};

export function markNew(previous, pops, slides, fps) {
  const known = knownBy(previous);
  if (!known) return false;
  for (const p of pops) if (!known.pops.some((q) => samePop(p, q, fps))) p.new = true;
  for (const s of slides)
    if (!known.slides.some((q) => q.owner === s.owner && q.from <= s.to && s.from <= q.to))
      s.new = true;
  return true;
}

export function keepKnown(previous, { fps, first, last, lastFrame, pops, slides, ignored }) {
  const known = knownBy(previous) ?? { pops: [], slides: [] };
  const lo = first === 0 ? 0 : (first + 3) / fps;
  const hi = last >= lastFrame ? Infinity : (last - 1) / fps;
  const stays = (q, from, to) => from <= lastFrame / fps && (ignored(q) || from < lo || to > hi);
  const seen = slides.map((s) => ({ owner: s.owner, from: s.from, to: s.to }));
  const elsewhere = known.slides.filter((q) => {
    if (!stays(q, q.from, q.to)) return false;
    const again = seen.find((s) => s.owner === q.owner && q.from <= s.to && s.from <= q.to);
    if (!again) return true;
    again.from = Math.min(again.from, q.from);
    again.to = Math.max(again.to, q.to);
    return false;
  });
  return {
    pops: [
      ...known.pops.filter((q) => stays(q, q.t, q.t) && !pops.some((p) => samePop(p, q, fps))),
      ...pops.map(({ owner, part, kind, t }) => ({ owner, part, kind, t })),
    ],
    slides: [...elsewhere, ...seen],
  };
}

const fmt = (x) => x.toFixed(2);

const digest = (text) => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++)
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return hash.toString(16).padStart(8, "0").slice(0, 6);
};
const inOrder = (a, b) => a.localeCompare(b, "en");
export const FINDING_NAME = /^\d+\.\d\d:[0-9a-f]{6}$/;
export const findingName = (event) => {
  const seen = event.jumps
    ? event.jumps.map((jump) => `${fmt(jump.t)} ${jump.part} ${jump.kind} ${amount(jump)}`).sort(inOrder)
    : [fmt(event.to), [...event.parts].sort(inOrder), Math.round(event.worst * 100), event.runs];
  return `${fmt(event.from)}:${digest(JSON.stringify([event.owner, seen]))}`;
};
const amount = (p) =>
  `${p.kind === "turn" ? Math.round(p.step) : p.step.toFixed(2)}${POP[p.kind].unit}${p.frames > 1 ? ` over ${p.frames} frames` : ""}`;

const NAMED = 12;
const names = (list) => {
  const unique = [...new Set(list)];
  const rest = unique.length - NAMED;
  return `${unique.slice(0, NAMED).join(", ")}${rest > 0 ? ` and ${rest} more (renders/pops.json)` : ""}`;
};

const footNotes = ({ notWatched, neverOnGround, jointsNotChecked }) => {
  const notes = [];
  for (const why of new Set(notWatched.map((rig) => rig.why)))
    notes.push(
      `  NOT WATCHED feet, ${why}: ${names(notWatched.filter((rig) => rig.why === why).map((rig) => rig.name))}: judge their walking by eye`,
    );
  if (neverOnGround.length)
    notes.push(
      `  NOT JUDGED for sliding, the soles never rested within 3 cm of a surface for ${SLIDE.minFrames} frames in view: ${names(neverOnGround)}`,
    );
  if (jointsNotChecked.length)
    notes.push(
      `  NOT CHECKED joints, crowd walkers (their place and feet are): ${names(jointsNotChecked)}`,
    );
  return notes;
};

const cleanLine = ({ watched, notWatched, neverOnGround, jointsNotChecked }, looks) => {
  const gaps = looks + notWatched.length + neverOnGround.length + jointsNotChecked.length;
  if (!watched.length)
    return gaps
      ? "no pops; foot sliding NOT CHECKED, no feet could be judged"
      : "no pops; no feet found to check for sliding";
  return gaps
    ? "no pops or slides in what was checked; the rest is listed above"
    : "no pops, no planted sole sliding";
};

const NO_FEET = { watched: [], notWatched: [], neverOnGround: [], jointsNotChecked: [] };

const WORST = 3;
const popLine = ({ owner, from, to, jumps }, tag = "POP") => {
  const span = fmt(to) === fmt(from) ? fmt(from) : `${fmt(from)}-${fmt(to)}`;
  if (jumps.length === 1) return `${tag} ${span} ${owner}: ${jumps[0].part} ${amount(jumps[0])}`;
  const parts = new Map();
  for (const jump of jumps) if (!parts.has(jump.part)) parts.set(jump.part, amount(jump));
  const worst = [...parts].slice(0, WORST).map(([part, size]) => `${part} ${size}`);
  return `${tag} ${span} ${owner}: ${jumps.length} jumps, worst ${worst.join(", ")}`;
};

const LOOK_LINES = 3;
const lookWeight = (event) => (event.jumps ? weight(event.jumps[0]) : event.worst / SLIDE.far);
const lookLines = (events) => {
  const owners = new Map();
  for (const event of events) {
    if (!owners.has(event.owner)) owners.set(event.owner, []);
    owners.get(event.owner).push(event);
  }
  return [...owners].flatMap(([owner, spans]) => {
    const worst = [...spans]
      .sort((a, b) => lookWeight(b) - lookWeight(a))
      .slice(0, LOOK_LINES)
      .sort((a, b) => a.from - b.from);
    const rest = spans.length - worst.length;
    return [
      ...worst.map(
        (event) =>
          `  ${event.jumps ? popLine(event, "LOOK") : slideLine(event, "LOOK")}, judge by eye`,
      ),
      ...(rest ? [`  LOOK ${owner}: ${plural(rest, "more span")} in renders/pops.json`] : []),
    ];
  });
};

const armLine = (a) =>
  `LOOK ${fmt(a.from)}-${fmt(a.to)} ${a.owner}: ${Object.entries(a.faults)
    .map(([fault, degrees]) => (degrees === null ? fault : `${fault} ${Math.round(degrees)}°`))
    .join(", ")}, judge by eye`;

const slideLine = (s, tag = "SLIDE") =>
  `${tag} ${fmt(s.from)}-${fmt(s.to)} ${s.owner}: ${s.parts.join("/")} sole slides while planted (${s.runs} step${s.runs === 1 ? "" : "s"}, worst ${(s.worst * 100).toFixed(0)} cm)`;

const isNew = (event) => Boolean(event.new ?? event.jumps?.some((jump) => jump.new));

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function report({
  from,
  to,
  fps,
  tracks,
  owners,
  pops,
  slides,
  feet = NO_FEET,
  accept = null,
  look = [],
  unseen = [],
  arms = [],
  compared = false,
}) {
  const lines = [
    `pops ${fmt(from)}-${fmt(to)} s at ${fps} fps: ${tracks} tracks on ${owners} owner${owners === 1 ? "" : "s"} (joints, faces, roots, named things, soles)`,
  ];
  const approved = new Set(accept ?? []);
  const isApproved = (event) => approved.has(findingName(event));
  const listed = (event, line) =>
    `  ${isApproved(event) ? "ACCEPTED " : isNew(event) ? "NEW " : ""}${line} [${findingName(event)}]`;
  for (const event of pops) lines.push(listed(event, popLine(event)));
  for (const slide of slides) lines.push(listed(slide, slideLine(slide)));
  lines.push(...arms.map((arm) => `  ${armLine(arm)}`), ...lookLines(look), ...footNotes(feet));
  if (unseen.length)
    lines.push(
      `  not in the picture, not counted: ${names(unseen.map((event) => `${event.owner} ${fmt(event.from)}`))}`,
    );
  const events = [...pops, ...slides];
  for (const name of approved)
    if (!events.some((event) => findingName(event) === name))
      lines.push(`  --accept-pops ${name} matches no finding: it changed or is gone`);
  if (!events.length) return [...lines, cleanLine(feet, look.length + arms.length)];
  if (events.every(isApproved))
    return [...lines, "ACCEPTED pops (--accept-pops): every finding is approved"];
  if (accept && !accept.length)
    lines.push(
      `  --accept-pops needs the names it approves, and only the creator may approve, after watching them. For these findings: --accept-pops ${events.map(findingName).join(",")}`,
    );
  const since = compared ? `, ${events.filter(isNew).length} new since earlier runs` : "";
  const open = (list) => list.filter((event) => !isApproved(event)).length;
  lines.push(
    `ERROR pops: ${plural(open(pops), "pop")}, ${plural(open(slides), "slide")}${since} (renders/pops.json; look: bun run render stills --at <s>, or --check motion:<owner>.<bone>,<from>,<to>)`,
  );
  return lines;
}
