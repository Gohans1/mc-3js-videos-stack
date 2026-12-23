const seconds = (ms) => `${(ms / 1000).toFixed(1)}s`;
const minutes = (ms) => {
  const s = Math.round(ms / 1000);
  return s < 90 ? `${s}s` : `${Math.floor(s / 60)}m${String(s % 60).padStart(2, "0")}s`;
};
const PARTS = [
  ["build", "build"],
  ["open", "open page"],
  ["scene", "scene"],
  ["firstFrame", "first frame"],
  ["draw", "more frames"],
  ["stream", "frames + encode"],
  ["checks", "checks"],
  ["close", "close browser"],
  ["join", "join"],
  ["other", "other"],
];
const BATCH_WORTH_MS = 8000;

export const createSpent = () => {
  const ms = {};
  const running = new Map();
  const add = (parts) => {
    for (const [key, value] of Object.entries(parts ?? {}))
      if (Number.isFinite(value) && value > 0) ms[key] = (ms[key] ?? 0) + value;
  };
  return {
    add,
    start(key) {
      running.set(key, Date.now());
      return () => {
        add({ [key]: Date.now() - running.get(key) });
        running.delete(key);
      };
    },
    line({ total = 0, loneStill = false } = {}) {
      const now = { ...ms };
      for (const [key, from] of running) now[key] = (now[key] ?? 0) + Date.now() - from;
      const claimed = PARTS.reduce((sum, [key]) => sum + (now[key] ?? 0), now.queued ?? 0);
      const all = { ...now, other: total - claimed };
      const work = PARTS.filter(([key]) => all[key] >= 50)
        .map(([key, name]) =>
          key === "draw" ? `${now.frames ?? 0} ${name} ${seconds(all[key])}` : `${name} ${seconds(all[key])}`,
        )
        .join(", ");
      const queued = now.queued >= 1000 ? `queued ${minutes(now.queued)}; ` : "";
      const paid = (now.open ?? 0) + (now.scene ?? 0);
      const batch =
        loneStill && paid >= BATCH_WORTH_MS
          ? `\nthis one still paid ${seconds(paid)} to open the film: more moments in one command (--at 1,2,3, --views) pay it once`
          : "";
      return `time: ${queued}work: ${work}${batch}`;
    },
  };
};
