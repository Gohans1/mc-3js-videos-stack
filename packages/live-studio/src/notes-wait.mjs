import { isChoosing, noteState } from "./note-state.mjs";

const EVERY_MS = 2000;
const mark = (n) => `${noteState(n)}|${n.text}|${n.fixes?.length ?? 0}`;
const toAnswer = (n) => n?.id && n.purpose !== "reference" && noteState(n) === "open";

export async function waitForNotes(
  read,
  { minutes, now = Date.now, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) },
) {
  const before = read().filter(Boolean);
  const seen = new Map(before.map((n) => [n.id, mark(n)]));
  const offered = new Set(before.filter(isChoosing).map((n) => n.id));
  const kept = (n) => offered.has(n?.id) && noteState(n) === "done";
  const until = now() + minutes * 60_000;
  while (now() < until) {
    await sleep(EVERY_MS);
    const fresh = read().filter(
      (n) => (toAnswer(n) || kept(n)) && seen.get(n.id) !== mark(n),
    );
    if (fresh.length) return fresh;
  }
  return [];
}
