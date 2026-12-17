import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";

import { MAX_FOV, MIN_FOV } from "film-kit/lens";

import { filmVersion } from "./film-version.mjs";
import { fixIssue } from "./note-state.mjs";
import { createNotes, deletedSaid, findNote } from "./notes.mjs";
import { isSameProjectPath, studioPort } from "./tell.mjs";

const MAX_AFTER_BYTES = 15 * 1024 * 1024;

const detectImageMime = (buf) => {
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  )
    return "image/png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  )
    return "image/webp";
  return null;
};

export const readAfterDataUrl = (project, rawPath) => {
  if (typeof rawPath !== "string" || !rawPath.trim())
    throw new Error("--after needs an image file path");
  const full = isAbsolute(rawPath) ? rawPath : resolve(project, rawPath);
  if (!existsSync(full)) throw new Error(`after image not found: ${rawPath}`);
  const st = statSync(full);
  if (!st.isFile()) throw new Error(`after image is not a file: ${rawPath}`);
  if (st.size === 0) throw new Error(`after image is empty: ${rawPath}`);
  if (st.size > MAX_AFTER_BYTES)
    throw new Error(
      `after image exceeds 15 MB (${(st.size / (1024 * 1024)).toFixed(1)} MB): ${rawPath}`,
    );
  const buf = readFileSync(full);
  const mime = detectImageMime(buf);
  if (!mime) throw new Error(`--after must be a PNG, JPEG, or WebP image: ${rawPath}`);
  return `data:${mime};base64,${buf.toString("base64")}`;
};

export const parseFixCam = (raw) => {
  if (!raw) return undefined;
  if (typeof raw === "object") return raw;
  const parts = String(raw)
    .split(",")
    .map((s) => {
      const trimmed = s.trim();
      return trimmed ? Number(trimmed) : Number.NaN;
    });
  if (parts.length < 6 || parts.length > 8 || parts.some((n) => !Number.isFinite(n)))
    throw new Error("--cam takes 6-8 numbers: px,py,pz,lx,ly,lz[,fov[,roll]]");
  const p = parts.slice(0, 3);
  const l = parts.slice(3, 6);
  if (Math.hypot(p[0] - l[0], p[1] - l[1], p[2] - l[2]) <= 1e-4)
    throw new Error("--cam position p and look-at l must differ");
  const fov = parts[6];
  if (fov !== undefined && (fov < MIN_FOV || fov > MAX_FOV))
    throw new Error(`--cam fov must be in ${MIN_FOV}..${MAX_FOV}, got ${fov}`);
  const roll = parts[7];
  if (roll !== undefined && Math.abs(roll) > Math.PI + 1e-4)
    throw new Error(`--cam roll (radians) must stay within +/-pi, got ${roll}`);
  return {
    p,
    l,
    ...(fov !== undefined ? { fov } : {}),
    ...(roll !== undefined ? { roll } : {}),
  };
};

export const parseFixTime = (raw) => {
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw < 0) throw new Error(`--t must be >= 0 s, got ${raw}`);
    return raw;
  }
  const s = String(raw).trim();
  const m = /^(\d+):(\d+(?:\.\d+)?)$/.exec(s);
  const v = m ? Number(m[1]) * 60 + Number(m[2]) : Number(s);
  if (!Number.isFinite(v) || v < 0)
    throw new Error(`--t expects seconds or m:ss (non-negative), got ${JSON.stringify(raw)}`);
  return v;
};

const version = (project) => filmVersion(project);

export const resolveNote = (project, key) => {
  const hit = findNote(project, key);
  if (hit?.gone) throw new Error(deletedSaid(hit));
  if (!hit) throw new Error(`no such note: ${key} (the ids and #numbers: bun run notes)`);
  return hit.id;
};

const verifyStudioOwnsPort = async (port, project) => {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/film.json`, {
      signal: AbortSignal.timeout(1000),
    });
    if (!res.ok) return false;
    const meta = await res.json();
    if (!meta || typeof meta !== "object") return false;
    if (typeof meta.project === "string" && meta.project) {
      return isSameProjectPath(meta.project, project);
    }
    return false;
  } catch {
    return false;
  }
};

export const sendChange = async (project, id, change) => {
  const notes = createNotes(project);
  if (!change.restore && !notes.read().some((n) => n.id === id))
    throw new Error(`no such note: ${id}`);
  const port = studioPort(project);
  if (port) {
    let r = null;
    try {
      r = await fetch(`http://127.0.0.1:${port}/api/notes/${id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(change),
        signal: AbortSignal.timeout(3000),
      });
    } catch (e) {
      if (e?.name === "TimeoutError")
        throw new Error(
          "the studio did not answer in 3 s (busy building or rendering?) and may still take it: see whether it did (bun run notes ID) before you send it again",
        );
    }
    if (r && !r.ok) {
      const body = await r.text();
      if ((r.status === 404 || r.status === 405 || r.status === 502) && !(await verifyStudioOwnsPort(port, project))) {
        r = null;
      } else {
        throw new Error(`the studio refused it: ${body}`);
      }
    }
    if (r) return "studio";
  }
  const r = notes.change(id, change);
  if (!r.ok) throw new Error(r.why);
  return "file";
};

export const markDone = async (project, id, what, opts = {}) => {
  const ask = typeof opts === "boolean" ? opts : !!opts?.ask;
  const o = typeof opts === "object" && opts ? opts : {};
  const amend = Boolean(o.amend);
  const hasAfter = typeof o.after === "string" && o.after.length > 0;
  const hasAfterData = typeof o.afterData === "string" && o.afterData.length > 0;
  const reason = typeof o.noAfterReason === "string" ? o.noAfterReason.trim() : "";
  const hasReason = reason.length > 0;
  if (!ask) {
    if ((hasAfter || hasAfterData) && hasReason)
      throw new Error('pass either --after <image> or --no-after "<reason>", not both');
    if (amend) {
      const hasAnyUpdate =
        Boolean(what) ||
        o.rating !== undefined ||
        hasAfter ||
        hasAfterData ||
        hasReason ||
        o.cam !== undefined ||
        o.t !== undefined;
      if (!hasAnyUpdate) {
        throw new Error(
          'amend needs at least one change (--rating, --after, --no-after, --cam, --t, or description)',
        );
      }
    } else if (!hasAfter && !hasAfterData && !hasReason) {
      throw new Error(
        'done needs --after <image> or --no-after "<reason>" (if the subject moved or the note view no longer fits, capture a custom frame via bun run render stills --inspect px,py,pz,lx,ly,lz,fov --at <s> and pass --cam px,py,pz,lx,ly,lz,fov --t <s>)',
      );
    }
  }
  const note = createNotes(project).read().find((n) => n.id === id);
  if (!note) throw new Error(`no such note: ${id}`);
  const fix = {
    ...(typeof what === "string" && (!amend || what.length > 0) ? { what } : {}),
    ...(o.rating !== undefined ? { rating: o.rating } : {}),
    ...(ask ? { ask } : {}),
    ...(amend ? { amend: true } : {}),
  };
  const issue = fixIssue(note, fix);
  if (issue) throw new Error(issue);
  const afterData = hasAfterData
    ? o.afterData
    : hasAfter
      ? readAfterDataUrl(project, o.after)
      : undefined;
  const cam = o.cam !== undefined ? parseFixCam(o.cam) : undefined;
  const t = o.t !== undefined ? parseFixTime(o.t) : undefined;
  return sendChange(project, id, {
    fix: {
      ...fix,
      checkpoint: version(project),
      ...(!ask && !amend ? { claimedAt: note.claimedAt } : {}),
      ...(afterData ? { afterData } : {}),
      ...(hasReason ? { noAfterReason: reason } : {}),
      ...(cam ? { cam } : {}),
      ...(t !== undefined ? { t } : {}),
    },
  });
};
