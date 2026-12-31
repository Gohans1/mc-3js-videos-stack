import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import {
  appendFileSync,
  closeSync,
  copyFileSync,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  watch as fsWatch,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";

import { applyChange, noteState, wholeNote } from "./note-state.mjs";

const BACKUP_EVERY = 5 * 60e3;

export const noteForRead = (n) => {
  if (n?.compareVideo?.category !== "reference") return n;
  const { shotName: _shotName, scene: _scene, srcT: _srcT, spoken: _spoken, context, ...note } = n;
  if (!context || typeof context !== "object" || Array.isArray(context))
    return { ...note, shot: null };
  const { shot: _shot, voice: _voice, beats: _beats, ...playback } = context;
  return { ...note, shot: null, context: playback };
};

const parseLine = (line) => {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
};
const noteStamp = (file) => {
  const st = statSync(file, { throwIfNoEntry: false });
  return st?.isFile() ? `${st.size}:${st.mtimeMs}:${st.ctimeMs}` : "missing";
};

const noteRowsCache = new Map();
const lines = (file) => {
  const stamp = noteStamp(file);
  const hit = noteRowsCache.get(file);
  if (hit && hit.stamp === stamp) return hit.rows;
  const rows = (stamp === "missing" ? "" : readFileSync(file, "utf8"))
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map(parseLine);
  if (noteRowsCache.size >= 16 && !noteRowsCache.has(file)) {
    noteRowsCache.delete(noteRowsCache.keys().next().value);
  }
  noteRowsCache.set(file, { stamp, rows });
  return rows;
};

export const readNoteRows = (project) => lines(join(project, "notes/notes.jsonl"));

const archiveLines = (file) => {
  const bytes = existsSync(file) ? readFileSync(file) : Buffer.alloc(0);
  const rows = [];
  for (let start = 0; start < bytes.length;) {
    const newline = bytes.indexOf(10, start);
    const end = newline < 0 ? bytes.length : newline + 1;
    rows.push(bytes.subarray(start, end));
    start = end;
  }
  return rows;
};
const archiveDecoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const hasThreadText = (entries, key) =>
  entries == null ||
  (Array.isArray(entries) &&
    entries.every(
      (entry) =>
        typeof entry?.[key] === "string" && (entry.at == null || typeof entry.at === "string"),
    ));
const isArchivedNote = (n) =>
  typeof n?.id === "string" &&
  /^[a-z0-9]+$/.test(n.id) &&
  typeof n.text === "string" &&
  Number.isFinite(n.t) &&
  (n.time == null || typeof n.time === "string") &&
  (n.shot == null || Number.isFinite(n.shot)) &&
  (n.at == null || typeof n.at === "string") &&
  hasThreadText(n.fixes, "what") &&
  hasThreadText(n.asks, "text") &&
  hasThreadText(n.edits, "was");
const parseArchiveLine = (bytes) => {
  try {
    const line = archiveDecoder.decode(bytes);
    if (!line.trim()) return undefined;
    const note = parseLine(line);
    return isArchivedNote(note) ? note : null;
  } catch {
    return null;
  }
};

export const readDeletedNotes = (project) =>
  archiveLines(join(project, "notes/deleted.jsonl"))
    .map(parseArchiveLine)
    .filter((note) => note !== undefined);

const noteNumbersCache = new Map();
export const noteNumbers = (project) => {
  const notesFile = join(project, "notes/notes.jsonl");
  const deletedFile = join(project, "notes/deleted.jsonl");
  const stamp = `${noteStamp(notesFile)}|${noteStamp(deletedFile)}`;
  const hit = noteNumbersCache.get(project);
  if (hit && hit.stamp === stamp) return hit.map;
  const seen = new Map();
  for (const [notes, gone] of [
    [lines(notesFile), false],
    [lines(deletedFile), true],
  ])
    for (const n of notes)
      if (wholeNote(n) && !seen.has(n.id)) seen.set(n.id, { at: n.at ?? "", gone });
  const byAge = [...seen].toSorted(([, a], [, b]) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const map = new Map(byAge.map(([id, { gone }], i) => [id, { n: i + 1, gone }]));
  if (noteNumbersCache.size >= 16 && !noteNumbersCache.has(project)) {
    noteNumbersCache.delete(noteNumbersCache.keys().next().value);
  }
  noteNumbersCache.set(project, { stamp, map });
  return map;
};
export const findNote = (project, key) => {
  const numbers = noteNumbers(project);
  if (numbers.has(key)) return { id: key, ...numbers.get(key) };
  const want = Number(/^#?(\d+)$/.exec(key)?.[1]),
    hit = [...numbers].find(([, x]) => x.n === want);
  return hit ? { id: hit[0], ...hit[1] } : null;
};
export const deletedSaid = ({ id, n }) =>
  `note #${n} (${id}) was deleted by the creator: nothing to answer there (bun run notes --deleted)`;

export const createNotes = (project) => {
  const file = join(project, "notes/notes.jsonl");
  const img = join(project, "notes/img");
  const deleted = join(project, "notes/deleted.jsonl");
  const backups = join(project, "renders/notes_backup");
  const writeLock = join(project, ".studio/notes-write.sqlite");
  for (const d of [dirname(file), img, backups, dirname(writeLock)])
    mkdirSync(d, { recursive: true });
  try {
    writeFileSync(file, "", { flag: "wx" });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }

  // Full Studio, Lite and the offline CLI share the JSONL. SQLite serializes writers across processes.
  const withWriteLock = (mutate) => {
    const db = new Database(writeLock, { create: true });
    try {
      db.run("PRAGMA busy_timeout = 1500");
      return db.transaction(mutate).immediate();
    } finally {
      db.close();
    }
  };

  const parse = (f) =>
    (existsSync(f) ? readFileSync(f, "utf8") : "")
      .split("\n")
      .filter((l) => l.trim())
      .flatMap((l) => {
        try {
          return [JSON.parse(l)];
        } catch {
          console.error("bad note line kept in backups:", l);
          return [];
        }
      });
  let cachedRead = null;
  const read = () => {
    const stamp = noteStamp(file);
    if (cachedRead && cachedRead.stamp === stamp) return cachedRead.rows;
    const rows = parse(file);
    cachedRead = { stamp, rows };
    return rows;
  };

  let backedUp = 0;
  const backup = () => {
    if (Date.now() - backedUp < BACKUP_EVERY || !existsSync(file) || !statSync(file).size) return;
    backedUp = Date.now();
    copyFileSync(
      file,
      join(backups, `notes-${new Date().toISOString().replace(/[:.]/g, "-")}.jsonl`),
    );
  };
  const replace = (target, text) => {
    const fresh = `${target}.${process.pid}.${randomUUID()}.tmp`;
    writeFileSync(fresh, text, { flush: true });
    for (let i = 0; ; i++) {
      try {
        renameSync(fresh, target);
        return;
      } catch (e) {
        if (i >= 20) {
          try {
            rmSync(fresh, { force: true });
          } catch {}
          throw e;
        }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
      }
    }
  };
  const write = (all) => {
    backup();
    replace(file, all.map((n) => JSON.stringify(n) + "\n").join(""));
    cachedRead = { stamp: noteStamp(file), rows: all };
    noteRowsCache.delete(file);
    noteNumbersCache.delete(project);
  };
  const archive = (note) => {
    const fd = openSync(deleted, "a+");
    try {
      const { size } = fstatSync(fd);
      const last = Buffer.alloc(1);
      if (size) readSync(fd, last, 0, 1, size - 1);
      const separator = size && last[0] !== 10 ? "\n" : "";
      appendFileSync(fd, separator + JSON.stringify(note) + "\n", { flush: true });
      noteRowsCache.delete(deleted);
      noteNumbersCache.delete(project);
    } finally {
      closeSync(fd);
    }
  };
  const savePicture = (name, dataUrl) =>
    writeFileSync(join(img, `${name}.jpg`), Buffer.from(dataUrl.split(",")[1], "base64"));
  const SAFE_IMG_FILE = /^[a-z0-9]+(?:_crop|_strip|_f\d+|_r\d+|_fix\d+|_o\d+_\d+)?\.(jpg|jpeg|png|webp)$/;
  const readDataUrl = (dataUrl) => {
    const m = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(
      String(dataUrl ?? ""),
    );
    return m && { ext: m[1] === "jpeg" ? "jpg" : m[1], bytes: Buffer.from(m[2], "base64") };
  };
  const saveAfterDataUrl = (id, idx, dataUrl) => {
    const picture = readDataUrl(dataUrl);
    if (!picture)
      return { ok: false, why: "afterData must be a PNG, JPEG, or WebP base64 image URL" };
    const { ext, bytes } = picture;
    const rel = `notes/img/${id}_fix${idx}.${ext}`;
    const target = join(img, `${id}_fix${idx}.${ext}`);
    if (!bytes.length) return { ok: false, why: "after image data is empty" };
    writeFileSync(target, bytes, { flush: true });
    return { ok: true, rel };
  };

  const withOptionFiles = (n, c) => {
    if (!c.options) return { ok: true, change: c, files: [] };
    const files = [];
    const options = [];
    for (const { data, ...option } of c.options.options ?? []) {
      if (!data) {
        options.push(option);
        continue;
      }
      const picture = readDataUrl(data);
      const number = options.length + 1;
      if (!picture?.bytes.length)
        return { ok: false, why: `option ${number} needs a PNG, JPEG, or WebP picture` };
      const name = `${n.id}_o${n.rounds?.length ?? 0}_${number}.${picture.ext}`;
      options.push({ ...option, picture: `notes/img/${name}` });
      files.push({ name, bytes: picture.bytes });
    }
    return { ok: true, change: { options: { ...c.options, options } }, files };
  };

  const addUnlocked = ({ note, img: picture, crop, strip, frames, refs }, stamp) => {
    const all = parse(file);
    if (
      all.some((row) => row.id === note.id) ||
      archiveLines(deleted).some((line) => parseArchiveLine(line)?.id === note.id)
    )
      return;
    for (const k of [
      "crop",
      "strip",
      "frames",
      "refs",
      "fixes",
      "edits",
      "done",
      "state",
      "claimedAt",
      "asks",
      "_appliedOperations",
      "approved",
      "remember",
      "learned",
      "rounds",
    ])
      delete note[k];
    if (note.staleBuild === true) note.staleBuild = true;
    else delete note.staleBuild;
    note.img = picture ? `notes/img/${note.id}.jpg` : undefined;
    if (picture) savePicture(note.id, picture);
    for (const [kind, pic] of [
      ["crop", crop],
      ["strip", strip],
    ]) {
      if (!pic) continue;
      note[kind] = `notes/img/${note.id}_${kind}.jpg`;
      savePicture(`${note.id}_${kind}`, pic);
    }
    if (frames?.length)
      note.frames = frames.flatMap((f, i) => {
        if (!f.img) return [];
        savePicture(`${note.id}_f${i}`, f.img);
        return [{ t: f.t, img: `notes/img/${note.id}_f${i}.jpg` }];
      });
    if (refs?.length)
      note.refs = refs.map((r, i) => {
        savePicture(`${note.id}_r${i}`, r);
        return `notes/img/${note.id}_r${i}.jpg`;
      });
    Object.assign(note, stamp);
    write([...all, note]);
  };

  const changeUnlocked = (id, c, operationId) => {
    const all = parse(file);
    let n = all.find((x) => x.id === id);
    const operations = (note) =>
      Array.isArray(note?._appliedOperations) ? note._appliedOperations : [];
    const isRecorded = (note) => operationId && operations(note).includes(operationId);
    const recordOperation = () => {
      if (operationId) n._appliedOperations = [...operations(n), operationId];
    };
    if (isRecorded(n) && !c.restore) return { ok: true };
    if (n && c.remove) {
      if (noteState(n) === "fixing") applyChange(n, { release: true });
      recordOperation();
      archive(n);
      write(all.filter((x) => x !== n));
    } else if (c.restore) {
      let archived;
      const kept = archiveLines(deleted).filter((line) => {
        const row = parseArchiveLine(line);
        if (!row || row.id !== id) return true;
        archived = row;
        return false;
      });
      if (!n) {
        if (!archived) return { ok: false, why: `no such note: ${id}` };
        if (isRecorded(archived)) return { ok: true };
        n = archived;
        if (noteState(n) === "fixing") applyChange(n, { release: true });
        all.push(n);
        if (typeof c.text === "string") n.text = c.text;
        recordOperation();
        write(all);
      } else if (
        !isRecorded(n) &&
        (operationId || (typeof c.text === "string" && c.text !== n.text))
      ) {
        if (typeof c.text === "string") n.text = c.text;
        recordOperation();
        write(all);
      }
      if (archived) {
        replace(deleted, Buffer.concat(kept));
        noteRowsCache.delete(deleted);
        noteNumbersCache.delete(project);
      }
    } else if (n) {
      const named = withOptionFiles(n, c);
      if (!named.ok) return named;
      const result = applyChange(n, named.change);
      if (!result.ok) return result;
      for (const file of named.files) writeFileSync(join(img, file.name), file.bytes, { flush: true });
      if (c.fix?.afterData !== undefined) {
        const index = n.fixes.length - 1;
        const saved = saveAfterDataUrl(n.id, index, c.fix.afterData);
        if (!saved.ok) return saved;
        n.fixes[index].after = saved.rel;
        if (c.fix?.amend) delete n.fixes[index].noAfterReason;
      }
      recordOperation();
      write(all);
      return result;
    } else if (!c.remove) return { ok: false, why: `no such note: ${id}` };
    return { ok: true };
  };

  const add = (data, stamp) => withWriteLock(() => addUnlocked(data, stamp));
  const change = (id, update, operationId) => {
    try {
      return withWriteLock(() => changeUnlocked(id, update, operationId));
    } catch (error) {
      if (error.code === "SQLITE_BUSY")
        return { ok: false, status: 503, why: "notes are busy. Retry shortly" };
      throw error;
    }
  };

  const picture = (name) => {
    const clean = String(name ?? "");
    const file = SAFE_IMG_FILE.test(clean) ? clean : `${clean}.jpg`;
    if (!SAFE_IMG_FILE.test(file)) return null;
    const p = join(img, file);
    return existsSync(p) ? readFileSync(p) : null;
  };

  return { file, read, add, change, picture, stamp: () => noteStamp(file) };
};

export const watchNotesFile = (file, onChange, { debounceMs = 80, watchFn = fsWatch } = {}) => {
  const dir = dirname(file),
    target = basename(file),
    snap = () => {
      if (!existsSync(file)) return "";
      try {
        return readFileSync(file, "utf8");
      } catch {
        return null;
      }
    };
  mkdirSync(dir, { recursive: true });
  let watchState = {
    status: "watching",
    watcher: null,
    timer: null,
    fileStamp: noteStamp(file),
    seen: snap() ?? "",
  };
  const check = (handle) => {
    if (watchState.status !== "watching" || watchState.timer !== handle) return;
    watchState.timer = null;
    const fStamp = noteStamp(file);
    if (fStamp === watchState.fileStamp) return;
    const now = snap();
    if (now === null) return;
    watchState.fileStamp = fStamp;
    if (now === watchState.seen) return;
    watchState.seen = now;
    onChange();
  };
  let watcher = null;
  try {
    watcher = watchFn(dir, (_, name) => {
      if (watchState.status !== "watching") return;
      if (name && basename(String(name)) !== target) return;
      if (watchState.timer !== null) clearTimeout(watchState.timer);
      const handle = setTimeout(() => check(handle), debounceMs);
      watchState.timer = handle;
    });
    watcher.on?.("error", () => {
      try {
        watcher.close();
      } catch {}
      if (watchState.status === "watching" && watchState.watcher === watcher) {
        if (watchState.timer !== null) clearTimeout(watchState.timer);
        watchState.timer = null;
        watchState.watcher = null;
      }
    });
  } catch {}
  watchState.watcher = watcher;
  return {
    sync: () => {
      if (watchState.status !== "watching") return;
      watchState.fileStamp = noteStamp(file);
      const now = snap();
      if (now !== null) watchState.seen = now;
    },
    close: () => {
      if (watchState.status !== "watching") return;
      const prev = watchState;
      watchState = { status: "closed" };
      if (prev.timer !== null) clearTimeout(prev.timer);
      try {
        prev.watcher?.close();
      } catch {}
    },
  };
};
