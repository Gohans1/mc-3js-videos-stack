import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";

import { lowerRes } from "./lists";
import { UsageError } from "./usage-error";

const SOUND_EXTS = [".wav", ".mp3", ".ogg", ".flac", ".m4a", ".webm"];
const STAGE_MARKER = ".source";

const RETRY_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);
const sleepSync = (ms: number) => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

export const partPath = (target: string, suffix = ".part") =>
  `${target}.${process.pid}.${randomUUID()}${suffix}`;

export const renameWithRetrySync = (from: string, to: string, maxAttempts = 6) => {
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (attempt + 1 >= maxAttempts || !code || !RETRY_CODES.has(code)) throw err;
      sleepSync(25 * (attempt + 1));
    }
  }
};

export const parseJsonSafe = <T = any>(text: string): T =>
  JSON.parse(text.replace(/^\uFEFF/, "")) as T;

export const writeAtomic = (path: string, text: string | Uint8Array) => {
  const tmp = partPath(path);
  try {
    writeFileSync(tmp, text);
    renameWithRetrySync(tmp, path);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
};

export const stageDirOf = (folder: string) => `${folder}.part`;

export const prepareStageDir = (folder: string, url: string): string => {
  const stage = stageDirOf(folder);
  const marker = join(stage, STAGE_MARKER);
  if (existsSync(stage)) {
    const same = existsSync(marker) && readFileSync(marker, "utf8") === url;
    if (!same) rmSync(stage, { recursive: true, force: true });
  }
  mkdirSync(stage, { recursive: true });
  writeAtomic(marker, url);
  return stage;
};

export const commitStageDir = (stage: string, folder: string) => {
  rmSync(join(stage, STAGE_MARKER), { force: true });
  const backup = `${folder}.bak.${process.pid}.${randomUUID()}`;
  const hadExisting = existsSync(folder);
  if (hadExisting) {
    rmSync(backup, { recursive: true, force: true });
    renameWithRetrySync(folder, backup);
  }
  try {
    renameWithRetrySync(stage, folder);
  } catch (err) {
    if (hadExisting && existsSync(backup) && !existsSync(folder)) {
      try {
        renameWithRetrySync(backup, folder);
      } catch {}
    }
    throw err;
  }
  if (hadExisting) {
    try {
      rmSync(backup, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {}
  }
};

export const readLedger = (dir: string): Record<string, any> => {
  const path = join(dir, "SOURCES.json");
  return existsSync(path) ? parseJsonSafe(readFileSync(path, "utf8")) : {};
};

export const ledgersInDir = (dir: string): string[] =>
  !existsSync(dir)
    ? []
    : readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory()
          ? ledgersInDir(join(dir, e.name))
          : e.name === "SOURCES.json"
            ? [join(dir, e.name)]
            : [],
      );

export const checkLedgerSlot = (dir: string, file: string, shown: string, url: string) => {
  const held = readLedger(dir)[file];
  if (held && held.url !== url)
    throw new UsageError(
      `${shown} already holds "${held.title}" (${held.url}); pass --as <another name>`,
    );
  if (!held && existsSync(join(dir, file)))
    throw new UsageError(
      `${shown} is already there but no SOURCES.json records it (placed by hand?); record it there, or pass --as <another name>`,
    );
};

export const kindFrom = (categories: readonly string[]): { kind?: "animal" } =>
  categories.some((category) => /^animals\b/i.test(category)) ? { kind: "animal" } : {};

export const declaredFields = (...entries: (object | undefined)[]): Record<string, unknown> =>
  Object.fromEntries(
    ["kind", "origin"].flatMap((field) => {
      const value = entries.map((entry) => (entry as Record<string, unknown> | undefined)?.[field]).find(Boolean);
      return value ? [[field, value]] : [];
    }),
  );

export const writeLedgerEntry = (
  dir: string,
  file: string,
  entry: Record<string, unknown> & { url: string },
) => {
  const ledger = readLedger(dir);
  const held = ledger[file];
  ledger[file] = {
    ...entry,
    ...(held?.changes ? { changes: held.changes } : {}),
    ...declaredFields(held, entry),
  };
  mkdirSync(dir, { recursive: true });
  writeAtomic(join(dir, "SOURCES.json"), `${JSON.stringify(ledger, null, 2)}\n`);
};

export const ledgerTargetExists = (
  ledgerDir: string,
  file: string,
  kind: "assets" | "sound",
): boolean =>
  existsSync(join(ledgerDir, file)) ||
  (kind === "sound" && SOUND_EXTS.some((ext) => existsSync(join(ledgerDir, `${file}${ext}`))));

export const liveLedgerEntries = (film: string, rootDir: string, kind: "assets" | "sound"): any[] =>
  ledgersInDir(rootDir).flatMap((path) => {
    const dir = dirname(path);
    return Object.entries<any>(parseJsonSafe(readFileSync(path, "utf8")))
      .filter(([file]) => ledgerTargetExists(dir, file, kind))
      .map(([file, e]) => ({
        file: relative(film, join(dir, file)).replaceAll("\\", "/"),
        ...e,
      }));
  });

export const liveFilmLicenses = (film: string): string[] =>
  ledgersInDir(join(film, "assets/public")).flatMap((path) => {
    const dir = dirname(path);
    return Object.entries<{ license?: string }>(parseJsonSafe(readFileSync(path, "utf8")))
      .filter(([file]) => ledgerTargetExists(dir, file, "assets"))
      .map(([, e]) => String(e.license ?? ""));
  });

export const fabShelfFilesIfSatisfied = (
  shelved: { res?: string; files: readonly string[] } | undefined,
  targetRes: string,
  shelfDir: string,
): string[] | undefined =>
  shelved &&
  shelved.res !== undefined &&
  !lowerRes(shelved.res, targetRes) &&
  shelved.files.every((f) => existsSync(join(shelfDir, f)))
    ? [...shelved.files]
    : undefined;
