import { execFileSync } from "node:child_process";
import { renameSync, writeFileSync } from "node:fs";
import { cpus, freemem } from "node:os";
import { resolve } from "node:path";

import * as gpuLockModule from "../../live-studio/src/gpu-lock.mjs";
import { metricDef } from "./metrics";
import type { SessionResult } from "./session";
import { summarize, type Summary } from "./stats";

export const ROOT = resolve(import.meta.dir, "../../..");

export const { acquireGpuRenderLock } = gpuLockModule as unknown as {
  acquireGpuRenderLock(options: {
    film: string;
    what: string;
    timeoutMs: number;
    log?: (line: string) => void;
  }): Promise<{ release(): void; touch?(): boolean }>;
};
export const sleep = (ms: number) => Bun.sleep(ms);
export const freeMb = () => Math.round(freemem() / 1e6);

export async function cpuBusyPct(ms = 1000) {
  const snap = () =>
    cpus().reduce(
      (acc, c) => {
        const total = Object.values(c.times).reduce((a, b) => a + b, 0);
        return { idle: acc.idle + c.times.idle, total: acc.total + total };
      },
      { idle: 0, total: 0 },
    );
  const a = snap();
  await sleep(ms);
  const b = snap();
  return Math.round(100 * (1 - (b.idle - a.idle) / (b.total - a.total)));
}

export const writeJson = (path: string, data: unknown) => {
  writeFileSync(`${path}.tmp`, JSON.stringify(data, null, 1));
  renameSync(`${path}.tmp`, path);
};

export const git = (...args: string[]) => {
  try {
    return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
  } catch {
    return "";
  }
};

export interface RunFile {
  meta: Record<string, any>;
  sessions: (SessionResult & { round: number; noisy: boolean; at: string })[];
  summary: Record<string, Summary>;
  definitions: Record<string, { unit: string; better: string; text: string }>;
}

const summaryOf = (sessions: RunFile["sessions"]) => {
  const ids = [...new Set(sessions.flatMap((s) => Object.keys(s.metrics)))].sort();
  return Object.fromEntries(
    ids.map((id) => [id, summarize(sessions.flatMap((s) => (id in s.metrics ? [s.metrics[id]] : [])))]),
  );
};

export const format = (value: number) =>
  Math.abs(value) >= 1000
    ? Math.round(value).toLocaleString("en-US")
    : String(Math.round(value * 10) / 10);

export const printSummary = (file: RunFile, name: string) => {
  const noisy = file.sessions.filter((s) => s.noisy).length;
  console.log(`\n=== ${name}: ${file.sessions.length} sessions (${noisy} flagged noisy) ===`);
  console.log("metric".padEnd(44) + "median [q1 .. q3] (min .. max) unit n");
  for (const [id, s] of Object.entries(file.summary)) {
    console.log(
      `${id.padEnd(44)}${format(s.median)} [${format(s.q1)} .. ${format(s.q3)}] (${format(s.min)} .. ${format(s.max)}) ${metricDef(id).unit} ${s.n}`,
    );
  }
  const errors = new Map<string, number>();
  for (const s of file.sessions) for (const e of s.errors) errors.set(e, (errors.get(e) ?? 0) + 1);
  if (errors.size) console.log("errors:");
  for (const [error, count] of errors) console.log(`  ${count}x ${error}`);
};

export function record(path: string, file: RunFile, session: RunFile["sessions"][number]) {
  file.sessions.push(session);
  file.summary = summaryOf(file.sessions);
  file.definitions = Object.fromEntries(
    Object.keys(file.summary).map((id) => {
      const { unit, better, text } = metricDef(id);
      return [id.replace(/^input\.[^.]+/, "input.*"), { unit, better, text }];
    }),
  );
  writeJson(path, file);
}
