const QUIET_MS = 1000;

function installBench(screen: () => boolean, usable: () => boolean, appReady: () => boolean, quietMs: number) {
  if (window.top !== window || location.protocol === "about:") return;
  const longTasks: { start: number; duration: number }[] = [];
  const events: { start: number; duration: number; id: number }[] = [];
  const marks: { fcp: number | null; screen: number | null; usable: number | null; appReady: number | null } = {
    fcp: null,
    screen: null,
    usable: null,
    appReady: null,
  };
  const afterPaint = (fn: (now: number) => void) =>
    requestAnimationFrame(() => setTimeout(() => fn(performance.now()), 0));
  const holds = (pred: () => boolean) => {
    try {
      return Boolean(pred());
    } catch {
      return false;
    }
  };

  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) if (e.name === "first-contentful-paint") marks.fcp = e.startTime;
  }).observe({ type: "paint", buffered: true });
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) longTasks.push({ start: e.startTime, duration: e.duration });
  }).observe({ type: "longtask", buffered: true });
  new PerformanceObserver((list) => {
    for (const e of list.getEntries() as any[])
      if (e.interactionId) events.push({ start: e.startTime, duration: e.duration, id: e.interactionId });
  }).observe({ type: "event", durationThreshold: 16, buffered: true } as PerformanceObserverInit);

  const seen = { screen: false, usable: false, appReady: false };
  const poll = () => {
    for (const [key, pred] of [["screen", screen], ["usable", usable], ["appReady", appReady]] as const) {
      if (seen[key] || !holds(pred)) continue;
      seen[key] = true;
      afterPaint((now) => (marks[key] = now));
    }
    if (!seen.screen || !seen.usable || !seen.appReady) requestAnimationFrame(poll);
  };
  requestAnimationFrame(poll);

  const load = () => {
    const { fcp, screen, usable, appReady } = marks;
    if (fcp === null || screen === null || usable === null || appReady === null) return { marks, done: false as const };
    let interactive = Math.max(usable, appReady);
    for (const task of longTasks) {
      if (task.start < interactive + quietMs) interactive = Math.max(interactive, task.start + task.duration);
    }
    if (performance.now() < interactive + quietMs) return { marks, done: false as const };
    let tbt = 0;
    for (const task of longTasks) {
      const from = Math.max(task.start, fcp);
      const to = Math.min(task.start + task.duration, interactive);
      tbt += Math.max(0, to - from - 50);
    }
    return { marks, done: true as const, interactive, tbt, longTasks: longTasks.length, longestTask: Math.max(0, ...longTasks.map((task) => task.duration)) };
  };

  const resetEvents = () => (events.length = 0);
  const blockingSince = (from: number) =>
    longTasks.reduce((sum, t) => (t.start >= from ? sum + Math.max(0, t.duration - 50) : sum), 0);

  const measure = (preds: Record<string, () => boolean>, timeoutMs: number) => {
    const already = Object.keys(preds).filter((k) => holds(preds[k]));
    if (already.length) return { error: `done condition already true before input: ${already}` };
    const longBefore = longTasks.length;
    let t0: number | null = null;
    const onInput = (e: Event) => {
      if (t0 === null) t0 = e.timeStamp;
    };
    const types = ["pointerdown", "touchstart", "keydown"];
    for (const type of types) window.addEventListener(type, onInput, { capture: true, passive: true });
    const result = new Promise((resolve) => {
      const at: Record<string, number> = {};
      const pending = new Set(Object.keys(preds));
      const finish = (timedOut: boolean) => {
        for (const type of types) window.removeEventListener(type, onInput, { capture: true });
        setTimeout(() => {
          const durations = events.map((e) => e.duration);
          resolve({
            at,
            timedOut: timedOut ? [...pending] : null,
            eventTimingMs: durations.length ? Math.max(...durations) : null,
            longestTaskMs: Math.max(0, ...longTasks.slice(longBefore).map((t) => t.duration)),
            blockingMs: longTasks.slice(longBefore).reduce((s, t) => s + Math.max(0, t.duration - 50), 0),
          });
        }, 150);
      };
      const deadline = performance.now() + timeoutMs;
      const claimed = new Set<string>();
      const step = () => {
        if (t0 !== null) {
          for (const key of pending) {
            if (claimed.has(key) || !holds(preds[key])) continue;
            claimed.add(key);
            const start = t0;
            afterPaint((now) => {
              at[key] = now - start;
              pending.delete(key);
              if (!pending.size) finish(false);
            });
          }
        }
        if (performance.now() > deadline) return finish(true);
        if (claimed.size < Object.keys(preds).length) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    (window as any).__bench.pending = result;
    return { error: null };
  };

  const resolvePoint = (target: any) => {
    if (!target) return null;
    if (!(target instanceof Element)) {
      return { x: target.x + (target.width ?? 0) / 2, y: target.y + (target.height ?? 0) / 2 };
    }
    const attempt = () => {
      const r = target.getBoundingClientRect();
      const left = Math.max(r.left, 0);
      const right = Math.min(r.right, innerWidth);
      const top = Math.max(r.top, 0);
      const bottom = Math.min(r.bottom, innerHeight);
      if (right - left < 2 || bottom - top < 2) return null;
      const x = (left + right) / 2;
      const y = (top + bottom) / 2;
      const hit = document.elementFromPoint(x, y);
      return hit && (target.contains(hit) || hit.tagName === "CANVAS") ? { x, y } : null;
    };
    const first = attempt();
    if (first) return first;
    const ancestors: [Element, number][] = [];
    for (let el = target.parentElement; el; el = el.parentElement) ancestors.push([el, el.scrollLeft]);
    target.scrollIntoView({ block: "center", inline: "nearest" });
    for (const [el, left] of ancestors) el.scrollLeft = left;
    return attempt();
  };

  (window as any).__bench = {
    load,
    measure,
    resetEvents,
    blockingSince,
    resolvePoint,
    nextPaint: () => new Promise((resolve) => afterPaint(resolve)),
  };
}

export const benchInitScript = (screen: string, usable: string, appReady: string) =>
  `(${installBench})(() => (${screen}), () => (${usable}), () => (${appReady}), ${QUIET_MS});`;

export const PAGE_HELPERS = `
window.$q = (sel) => document.querySelector(sel);
window.$all = (sel) => [...document.querySelectorAll(sel)];
window.$text = (sel, text) => $all(sel).find((e) => e.textContent.trim() === text) ?? null;
window.$visibleImagesDone = (sel) => {
  const imgs = $all(sel).filter((img) => {
    const r = img.getBoundingClientRect();
    return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  });
  return imgs.length > 0 && imgs.every((img) => img.complete && img.naturalWidth > 0);
};
`;

export function benchmarkIndex(duration: number): number {
  const half = duration / 2;
  const gc = () => {
    const start = Date.now();
    let iterations = 0;
    while (Date.now() - start < half) {
      let s = "";
      for (let j = 0; j < 10000; j++) s += "a";
      if (s.length === 1) throw new Error("unreachable");
      iterations++;
    }
    return Math.round(iterations / 10 / ((Date.now() - start) / 1000));
  };
  const copy = () => {
    const a: number[] = [];
    const b: number[] = [];
    for (let i = 0; i < 100000; i++) a[i] = b[i] = i;
    const start = Date.now();
    let iterations = 0;
    while (iterations % 10 !== 0 || Date.now() - start < half) {
      const src = iterations % 2 === 0 ? a : b;
      const dst = iterations % 2 === 0 ? b : a;
      for (let j = 0; j < src.length; j++) dst[j] = src[j];
      iterations++;
    }
    return Math.round(iterations / 10 / ((Date.now() - start) / 1000));
  };
  return (gc() + copy()) / 2;
}
