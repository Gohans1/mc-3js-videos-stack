import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { formatWait, isPidAlive } from "./gpu-lock.mjs";
import { killProcessTree, readProcessCmdline } from "./kill-process.mjs";

const COMMAND_WIDTH = 100;
const NOTICE_MS = 10_000;

export const cancelNote = (lockPath, pid) => join(`${lockPath}.queue`, `${pid}.cancel`);

const readJob = (path) => {
  try {
    const job = JSON.parse(readFileSync(path, "utf8"));
    return Number.isInteger(job?.pid) ? job : null;
  } catch {
    return null;
  }
};

const ownerOf = (job) => {
  const session = process.env.CLAUDE_CODE_SESSION_ID;
  if (!job.session || !session) return "unknown";
  return job.session === session ? "this session" : "another session";
};

const describe = (job, state) => ({
  pid: job.pid,
  film: job.film || null,
  what: job.what || null,
  command: job.command || null,
  state,
  askedAt: job.askedAt ?? job.startedAt ?? null,
  since: job.startedAt ?? null,
  owner: ownerOf(job),
});

export function readGpuJobs(lockPath) {
  const holder = readJob(lockPath);
  let tickets = [];
  try {
    tickets = readdirSync(`${lockPath}.queue`)
      .filter((name) => name.endsWith(".ticket"))
      .sort();
  } catch {}
  return [
    ...(holder && isPidAlive(holder.pid) ? [describe(holder, "holding")] : []),
    ...tickets
      .map((name) => readJob(join(`${lockPath}.queue`, name)))
      .filter((job) => job && isPidAlive(job.pid))
      .map((job) => describe(job, "waiting")),
  ];
}

const clock = (at) => new Date(at).toTimeString().slice(0, 5);

const whose = (owner) => ({ "this session": "yours", "another session": "another session", unknown: "owner unknown" })[owner];

export function jobDetail(job, now = Date.now()) {
  const times = Number.isFinite(job.since)
    ? `, ${job.state} ${formatWait(now - job.since)}, asked ${clock(job.askedAt)}`
    : "";
  const command = job.command ? `: ${job.command.slice(0, COMMAND_WIDTH)}` : "";
  return `${times}, ${whose(job.owner)}${command}`;
}

export function cancelGpuJob(lockPath, pid, { force = false } = {}) {
  const job = readGpuJobs(lockPath).find((entry) => entry.pid === pid);
  if (!job)
    return { code: 1, message: `ERROR pid ${pid} neither holds nor waits for the GPU: bun run render status lists who does` };
  const name = `pid ${pid} (${job.film ?? "?"} ${job.what ?? "?"}${jobDetail(job)})`;
  if (job.owner !== "this session" && !force)
    return {
      code: 2,
      message: `ERROR not cancelled, ${name} is not known to be this session's render: leave it running. --force stops it anyway, only when the creator asks for that`,
    };
  const found = readProcessCmdline(pid, { timeoutMs: 60_000 });
  if (!found.ok)
    return { code: 1, message: `ERROR not cancelled, the machine did not answer what pid ${pid} is: run the same command again` };
  if (!/render\.mjs/.test(found.cmdline ?? ""))
    return { code: 1, message: `ERROR not cancelled, ${name} is not a render process` };
  const note = cancelNote(lockPath, pid);
  const from = job.owner === "another session" ? " from another session" : "";
  mkdirSync(dirname(note), { recursive: true });
  writeFileSync(note, `this render was cancelled at ${clock(Date.now())} with render cancel${from}: do not start it again unless it is still wanted`);
  for (let left = NOTICE_MS; left > 0 && isPidAlive(pid); left -= 200) Bun.sleepSync(200);
  const unread = isPidAlive(pid) && existsSync(note);
  if (isPidAlive(pid)) killProcessTree(pid, () => process.kill(pid, "SIGKILL"));
  rmSync(note, { force: true });
  const silent = unread ? ". It was killed without reading the cancel note, so its own output does not say it was cancelled" : "";
  return { code: 0, message: `cancelled ${name}; finished chunks and stills are kept${silent}` };
}
