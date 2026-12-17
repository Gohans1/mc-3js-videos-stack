import { readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";

const canonicalPath = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};

const sameProjectPath = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  const ra = canonicalPath(a);
  const rb = canonicalPath(b);
  return process.platform === "win32" ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
};

const isPidAlive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e?.code === "EPERM";
  }
};

const readValidStudioInfo = (project, relFile) => {
  try {
    const info = JSON.parse(readFileSync(join(project, relFile), "utf8"));
    if (!info || typeof info !== "object" || Array.isArray(info)) return null;
    const port = Number(info.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    if (Number.isInteger(info.pid) && !isPidAlive(info.pid)) return null;
    if (typeof info.project === "string" && info.project && !sameProjectPath(info.project, project))
      return null;
    return { ...info, port };
  } catch {
    return null;
  }
};

export const studioInfo = (project) =>
  readValidStudioInfo(project, "renders/live/studio.json") ??
  readValidStudioInfo(project, "renders/live/studio-lite.json");

export const studioPort = (project) => studioInfo(project)?.port ?? null;

export const isSameProjectPath = sameProjectPath;

const WAIT_MS = 2000;
const cut = (s, n) => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};

const second = (s) => (s === undefined ? s : Math.max(0, s));

export const tell = async (project, entry) => {
  const port = studioPort(project);
  if (!port) return false;
  const marks = entry.marks?.slice(0, 20).map((m) => ({
    ...m,
    at: second(m.at),
    to: second(m.to),
    say: (m.say && cut(m.say, 80)) || undefined,
  }));
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/activity`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...entry,
        say: cut(entry.say, 200),
        at: second(entry.at),
        to: second(entry.to),
        notes: entry.notes?.slice(0, 50),
        lessons: entry.lessons?.slice(0, 20),
        marks,
      }),
      signal: AbortSignal.timeout(WAIT_MS),
    });
    return r.ok;
  } catch {
    return false;
  }
};

export const startJob = async (project, key, entry) => {
  await tell(project, { ...entry, job: { key, pid: process.pid } });
  return (last) => tell(project, { surface: entry.surface, ...last, job: { key, end: true } });
};
