import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { relative } from "node:path";

import { compactJson } from "./compact-json.mjs";
import { CamTimeline, problems, ShotsTimeline, SoundTimeline } from "./contract.ts";
import { openEditProtection } from "./edit-protection.mjs";
import { parseFileJson } from "./file-json.ts";
import { equalJson, mergeEdits } from "./merge-edits.mjs";
import {
  atomicWriteSync,
  backupBeforeSchemaUpgrade,
  checkSchemaVersion,
  withFileLockSync,
} from "./safe-fs.mjs";
import { assertInsideDir } from "./voice-map.mjs";

export { compactJson };

const rowSlot = (row) => `${row.t}:${!!row.cut}`;
const needsIds = (rows) => Array.isArray(rows) && rows.some((row) => row?.id === undefined);
const matchSnapshot = (rows, snapshot, alignRetimes) => {
  const slots = new Map();
  const used = new Set(rows.flatMap((row) => row.id ?? []));
  for (const { id, ...data } of snapshot) {
    const slot = rowSlot(data);
    if (!slots.has(slot)) slots.set(slot, []);
    slots.get(slot).push({ id, data });
  }
  const take = (row, exact) => {
    const match = slots
      .get(rowSlot(row))
      ?.find((candidate) => !used.has(candidate.id) && (!exact || equalJson(candidate.data, row)));
    if (match) used.add(match.id);
    return match?.id;
  };
  const positions = new Map();
  const ordered = rows.map((row) => {
    const slot = rowSlot(row);
    const position = positions.get(slot) ?? 0;
    positions.set(slot, position + 1);
    const group = slots.get(slot);
    const match = group?.[position];
    if (!match || group.length < 2 || row.id !== undefined || used.has(match.id)) return;
    used.add(match.id);
    return match;
  });
  const exact = rows.map((row, i) =>
    ordered[i] && equalJson(ordered[i].data, row)
      ? ordered[i].id
      : row.id === undefined && !ordered[i]
        ? take(row, true)
        : undefined,
  );
  const retimed = [];
  if (alignRetimes) {
    const withoutTime = ({ t: _time, ...value }) => value;
    const candidates = [...slots.values()].flat();
    for (const [i, row] of rows.entries()) {
      if (row.id !== undefined || ordered[i] || exact[i]) continue;
      const value = withoutTime(row);
      const matches = candidates.filter(
        (candidate) => !used.has(candidate.id) && equalJson(withoutTime(candidate.data), value),
      );
      if (matches.length !== 1) continue;
      retimed[i] = matches[0].id;
      used.add(matches[0].id);
    }
  }
  const ids = rows.map(
    (row, i) => row.id ?? ordered[i]?.id ?? exact[i] ?? retimed[i] ?? take(row, false),
  );
  return {
    ids,
    score: exact.filter(Boolean).length * (rows.length + 1) + ids.filter(Boolean).length,
  };
};
const identifyRows = (rows, previous, alignRetimes) => {
  let best;
  let ambiguous = false;
  for (const snapshot of previous) {
    if (
      !Array.isArray(snapshot) ||
      !snapshot.every((row) => typeof row?.id === "string" && Number.isFinite(row.t))
    )
      continue;
    const match = matchSnapshot(rows, snapshot, alignRetimes);
    if (!best || match.score > best.score) {
      best = match;
      ambiguous = false;
    } else if (match.score === best.score && !equalJson(match.ids, best.ids)) {
      ambiguous = true;
    }
  }
  return {
    ambiguous,
    data: rows.map((row, i) =>
      row.id === undefined ? { ...row, id: best?.ids[i] ?? randomUUID() } : row,
    ),
  };
};

export const openTimelineFile = (project, rel, schema) => {
  const FILE = assertInsideDir(project, rel, "Timeline file");
  const orderedRows = schema === CamTimeline || schema === ShotsTimeline;
  const mergeMode = schema === SoundTimeline ? "sound" : orderedRows;
  const identify = (data, previous, alignRetimes = false) =>
    orderedRows && needsIds(data) && !problems(schema, data, rel).length
      ? identifyRows(data, previous, alignRetimes)
      : { data, ambiguous: false };
  const normalize = (data, previous, alignRetimes = false) =>
    identify(data, [previous], alignRetimes).data;
  const protection = openEditProtection(project, relative(project, FILE).replaceAll("\\", "/"), {
    orderedRows,
    mergeMode,
    normalize,
  });
  const version = (buf = readFileSync(FILE)) => createHash("md5").update(buf).digest("base64url");
  const fileStamp = () => {
    const st = statSync(FILE, { throwIfNoEntry: false });
    return st?.isFile() ? `${st.size}:${st.mtimeMs}:${st.ctimeMs}` : "missing";
  };
  let written = null,
    writer,
    cachedRead = null;
  const settle = (quiet) => {
    protection.reload();
    const protectedFile = protection.report().protected.length > 0;
    if (!existsSync(FILE) && !protectedFile) return null;
    const buf = existsSync(FILE) ? readFileSync(FILE) : Buffer.from("null");
    let incoming;
    try {
      incoming = parseFileJson(buf.toString("utf8"));
    } catch (error) {
      if (!protectedFile) throw error;
      incoming = buf.toString("utf8");
    }
    checkSchemaVersion(incoming, { filePath: rel });
    protection.upgradeRows();
    const snapshots = orderedRows && needsIds(incoming) ? protection.rowSnapshots() : [];
    const identified = identify(incoming, snapshots);
    const missedProtection =
      identified.data !== incoming &&
      protectedFile &&
      protection.hasUnmatchedRow(new Set(identified.data.map((row) => row.id)));
    let data;
    if ((identified.ambiguous || missedProtection) && snapshots[0]) {
      data = snapshots[0];
      if (!quiet)
        protection.notify(incoming, protection.report().protected, [
          "Camera timeline IDs are ambiguous. Read the canonical file and keep its IDs when applying this edit.",
        ]);
    } else {
      data = protection.reconcile(identified.data, (value) => problems(schema, value, rel), quiet);
    }
    if (!equalJson(data, incoming)) {
      const bad = problems(schema, data, rel);
      if (bad.length) throw new Error(`Cannot preserve edits: ${bad.join("; ")}`);
    }
    return { buf, incoming, data };
  };
  const read = () => {
    const fStamp = fileStamp();
    const pStamp = protection.stamp?.() ?? "";
    if (cachedRead && cachedRead.fStamp === fStamp && cachedRead.pStamp === pStamp) {
      return cachedRead.got;
    }
    return withFileLockSync(FILE, () => {
      const settled = settle(false);
      if (!settled) {
        cachedRead = { fStamp: fileStamp(), pStamp: protection.stamp?.() ?? pStamp, got: null };
        return null;
      }
      const { incoming, data } = settled;
      let { buf } = settled;
      if (!equalJson(data, incoming)) {
        buf = Buffer.from(compactJson(data) + "\n");
        atomicWriteSync(FILE, buf);
      }
      const got = { version: version(buf), data };
      if (!orderedRows || !problems(schema, data, rel).length)
        protection.remember(got.version, data);
      cachedRead = { fStamp: fileStamp(), pStamp: protection.stamp?.() ?? "", got };
      return got;
    });
  };
  const peek = () => withFileLockSync(FILE, () => settle(true)?.data ?? null);
  const prepare = (base, data, { actor = "person" } = {}) => {
    const incomingSchema = checkSchemaVersion(data, { filePath: rel });
    const current = read();
    const currentSchema = current ? checkSchemaVersion(current.data, { filePath: rel }) : null;
    const upgradeFrom =
      currentSchema?.status === "upgrade" ||
      (currentSchema?.status === "unversioned" && incomingSchema.status === "current")
        ? (currentSchema.version ?? 0)
        : null;
    const ancestor = protection.base(base);
    const before = ancestor ? ancestor.data : current?.data;
    if (current && current.version !== base && (!ancestor || actor === "agent"))
      return { conflict: true };
    if (orderedRows) {
      const bad = problems(schema, data, rel);
      if (bad.length) return { problems: bad };
      data = normalize(data, before);
    }
    const result =
      current && current.version !== base
        ? mergeEdits(before, data, current.data, mergeMode)
        : { data, retained: [] };
    const bad = problems(schema, result.data, rel);
    return bad.length
      ? { problems: bad }
      : {
          ...result,
          before,
          edited: data,
          incoming: current?.data,
          actor,
          upgradeFrom,
        };
  };
  const check = (base, data, options) => {
    const result = prepare(base, data, options);
    return result.conflict || result.problems ? result : null;
  };
  const prepareWrite = (base, data, options) => {
    const result = prepare(base, data, options);
    if (result.conflict || result.problems) return result;
    return {
      ok: true,
      result,
      text: compactJson(result.data) + "\n",
      file: FILE,
      upgradeFrom: result.upgradeFrom,
    };
  };
  const commitPrepared = (prepared) => {
    const { result, text } = prepared;
    const replaced = protection.protect(result.before, result.edited, result.actor);
    if (result.retained.length) protection.notify(result.incoming, result.retained);
    writer = result.actor;
    written = version(Buffer.from(text));
    protection.remember(written, result.data);
    cachedRead = {
      fStamp: fileStamp(),
      pStamp: protection.stamp?.() ?? "",
      got: { version: written, data: result.data },
    };
    const done = { version: written, data: result.data, retained: result.retained };
    return result.actor === "tool" ? { ...done, replaced } : done;
  };
  const write = (base, data, options) =>
    withFileLockSync(FILE, () => {
      const prepared = prepareWrite(base, data, options);
      if (prepared.conflict || prepared.problems) return prepared;
      if (prepared.upgradeFrom !== null) backupBeforeSchemaUpgrade(FILE, prepared.upgradeFrom);
      atomicWriteSync(FILE, prepared.text);
      return commitPrepared(prepared);
    });
  const ownWrite = () => existsSync(FILE) && version() === written;
  return {
    FILE,
    read,
    peek,
    check,
    prepareWrite,
    commitPrepared,
    write,
    ownWrite,
    personWrite: () => ownWrite() && writer === "person",
    collaboration: protection.report,
    reloadProtection: () => {
      cachedRead = null;
      protection.reload();
    },
  };
};
