import { spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync, readdirSync, statSync } from "node:fs";
import { constants, setPriority } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { acquireGpuRenderLock } from "../../perf/report";
import { type Job, type Lane, Planner } from "./plan";
import { PictureStage } from "./stage/stage";
import { type Item, PictureStore, picturesDir, readItems } from "./store";
import { takeTurn } from "./turn";

const SLOW_MS = 8_000;
const GPU_TURN_MS = 60_000;
const GPU_WAIT_MS = 24 * 60 * 60_000;
const OUT_OF_TIME = /timed out|did not start|did not load/;

const HELP = `Give every catalog item a picture. Stops and resumes at any point; an item is drawn again only when its source changes.

Usage: bun packages/blood-studio/tools/pictures/run.ts [options]

  --kind <a,b>    Only these kinds
  --limit <n>     Stop after n pictures
  --minutes <n>   Start no picture after n minutes
  --catalog <dir> The catalog cache to read (default: the newest one)
  --missing       Only count what has no picture
  --detach        Draw in the background, behind all other work, and come back at once
  --retry         Try again the pictures that failed before
`;

const { values } = parseArgs({
  options: {
    kind: { type: "string" },
    limit: { type: "string" },
    minutes: { type: "string" },
    catalog: { type: "string" },
    missing: { type: "boolean" },
    detach: { type: "boolean" },
    retry: { type: "boolean" },
    help: { type: "boolean", short: "h" },
  },
});
if (values.help) {
  console.log(HELP);
  process.exit(0);
}

function count(name: "limit" | "minutes"): number {
  const given = values[name];
  if (given === undefined) return Number.POSITIVE_INFINITY;
  const n = Number(given);
  if (given.trim() !== "" && n > 0) return n;
  console.error(`--${name} needs a number above 0, not "${given}"`);
  process.exit(2);
}
const limit = count("limit");
const minutes = count("minutes");

const own = resolve(picturesDir(), "../pictures-index");
mkdirSync(own, { recursive: true });
if (values.detach) {
  const log = openSync(join(own, "draw.log"), "w");
  const child = spawn(process.execPath, [import.meta.path, ...process.argv.slice(2).filter((arg) => arg !== "--detach")], {
    detached: true,
    stdio: ["ignore", log, log],
    windowsHide: true,
  });
  setPriority(child.pid!, constants.priority.PRIORITY_BELOW_NORMAL);
  child.unref();
  process.exit(0);
}

function newestCatalog(): string {
  const base = resolve(picturesDir(), "..");
  const found = readdirSync(base)
    .filter((name) => name.startsWith("catalog-") && existsSync(join(base, name, "complete")))
    .map((name) => join(base, name))
    .sort((a, b) => statSync(join(b, "complete")).mtimeMs - statSync(join(a, "complete")).mtimeMs);
  if (!found[0]) throw new Error(`no catalog under ${base}: run the dashboard once, or pass --catalog`);
  return found[0];
}

const isLegacy = (item: Item) => item.kind !== "mc" && item.path.startsWith("Minecraft legacy");
const items = readItems(values.catalog ?? newestCatalog()).sort((a, b) => Number(isLegacy(a)) - Number(isLegacy(b)));
const store = new PictureStore(picturesDir());
const stage = new PictureStage(items);
const planner = new Planner(items, resolve(import.meta.dir, "../../../.."), stage, (uid) => store.pictureOf(uid));
const kinds = values.kind ? new Set(values.kind.split(",")) : null;

const lanes: Record<Lane, Job[]> = { disk: [], network: [], stage: [] };
const seen = new Set<string>();
let planned = 0;
for (const item of items) {
  if (seen.has(item.uid) || (kinds && !kinds.has(item.kind))) continue;
  seen.add(item.uid);
  const job = planner.plan(item);
  if (store.has(item.uid, job.key) || (!values.retry && store.failed(item.uid, job.key)) || planned >= limit) continue;
  lanes[job.lane].push(job);
  planned++;
}
console.log(`${seen.size} items, ${planned} pictures to draw (${lanes.disk.length} from files, ${lanes.network.length} from the network, ${lanes.stage.length} in Chrome)`);
if (values.missing) process.exit(0);

const release = takeTurn(join(own, "draw.lock"));
if (!release) {
  console.log("another run is drawing already; it or the next one takes these");
  process.exit(0);
}
process.on("exit", release);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => process.exit(1));

store.publish();
const publishing = setInterval(() => store.publish(), 60_000);
let drawn = 0;
let failed = 0;
let late = 0;
const started = performance.now();
const deadline = started + Math.min(minutes * 60_000, GPU_WAIT_MS);

async function keep(job: Job): Promise<void> {
  await store.put(job.item.uid, job.key, await job.draw(), job);
}

async function worker(queue: Job[], until = deadline): Promise<void> {
  while (performance.now() < until) {
    const job = queue.shift();
    if (!job) return;
    const began = performance.now();
    try {
      await keep(job);
    } catch (error) {
      if (OUT_OF_TIME.test((error as Error).message)) {
        late++;
        continue;
      }
      failed++;
      await keep(planner.tile(job.item));
      store.fail(job.item.uid, job.key, (error as Error).message);
    }
    const took = performance.now() - began;
    if (took > SLOW_MS) console.log(`${job.item.uid} took ${Math.round(took / 1000)} s`);
    if (++drawn % 500 === 0) console.log(`${drawn} of ${planned} in ${Math.round((performance.now() - started) / 1000)} s, ${failed} failed`);
  }
}

async function stageWorker(queue: Job[]): Promise<void> {
  while (queue.length > 0 && performance.now() < deadline) {
    const lock = await acquireGpuRenderLock({ film: "blood-studio", what: "card pictures", timeoutMs: deadline - performance.now() }).catch(
      (error: Error) => console.log(error.message),
    );
    if (!lock) return;
    try {
      await worker(queue, Math.min(performance.now() + GPU_TURN_MS, deadline));
    } finally {
      await stage.closeBrowser();
      lock.release();
    }
  }
}

const workers = (count: number, queue: Job[]) => Array.from({ length: count }, () => worker(queue));
await Promise.all([...workers(3, lanes.disk), ...workers(12, lanes.network), stageWorker(lanes.stage)]);
await stage.close();
clearInterval(publishing);
if (kinds) store.flush();
else store.compact(seen);
store.publish();
console.log(`${drawn} drawn, ${failed} of them as a plain card because their own picture failed (${store.failures})`);
const left = Object.values(lanes).reduce((sum, queue) => sum + queue.length, 0);
if (left) console.log(`${left} left for the next run`);
if (late) console.log(`${late} ran out of time on a busy machine; the next run draws them`);
process.exit(0);
