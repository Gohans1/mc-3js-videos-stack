import { noteState } from "./note-state.mjs";

const EVERY_MS = 2000;
const mark = (n) => `${noteState(n)}|${n.text}|${n.fixes?.length ?? 0}`;
const toAnswer = (n) => n?.id && n.purpose !== "reference" && noteState(n) === "open";

export async function waitForNotes(
  read,
  { minutes, now = Date.now, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) },
) {
  const seen = new Map(read().map((n) => [n?.id, n && mark(n)]));
  const until = now() + minutes * 60_000;
  while (now() < until) {
    await sleep(EVERY_MS);
    const fresh = read().filter((n) => toAnswer(n) && seen.get(n.id) !== mark(n));
    if (fresh.length) return fresh;
  }
  return [];
}
