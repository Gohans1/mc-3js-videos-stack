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

const SOUND_EXTS = [".wav", ".mp3", ".ogg", ".flac", ".m4a", ".webm"];
const STAGE_MARKER = ".source";

export const writeAtomic = (path: string, text: string) => {
  writeFileSync(`${path}.part`, text);
  renameSync(`${path}.part`, path);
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
  if (existsSync(folder)) rmSync(folder, { recursive: true, force: true });
  renameSync(stage, folder);
};

export const readLedger = (dir: string): Record<string, any> => {
  const path = join(dir, "SOURCES.json");
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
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
    throw new Error(
      `${shown} already holds "${held.title}" (${held.url}); pass --as <another name>`,
    );
  if (!held && existsSync(join(dir, file)))
    throw new Error(
      `${shown} is already there but no SOURCES.json records it (placed by hand?); record it there, or pass --as <another name>`,
    );
};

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
    return Object.entries<any>(JSON.parse(readFileSync(path, "utf8")))
      .filter(([file]) => ledgerTargetExists(dir, file, kind))
      .map(([file, e]) => ({
        file: relative(film, join(dir, file)).replaceAll("\\", "/"),
        ...e,
      }));
  });

export const liveFilmLicenses = (film: string): string[] =>
  ledgersInDir(join(film, "assets/public")).flatMap((path) => {
    const dir = dirname(path);
    return Object.entries<{ license?: string }>(JSON.parse(readFileSync(path, "utf8")))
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
