import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

import { parseFileJson } from "./file-json.ts";
import { equalJson, holds, rowTitle } from "./merge-edits.mjs";
import { openTimelineClientSync } from "./timeline-client.mjs";
import { compactJson, openTimelineFile } from "./timeline_file.mjs";
import { writeAtomicSync } from "./voice-map.mjs";

type Replaced = { path: string; saved?: unknown };
type Written = { conflict?: boolean; problems?: string[]; replaced?: Replaced[] };
type TimelineFile = {
  peek(): unknown;
  read(): { version: string; data: unknown } | null;
  write(base: string, data: unknown, options: { actor: "tool" }): Written;
};

const MANY = 5;
const listed = (items: string[]) =>
  `${items.slice(0, MANY).join(", ")}${items.length > MANY ? ` and ${items.length - MANY} more` : ""}`;
const isObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const withoutId = (row: unknown) => {
  if (!isObject(row)) return row;
  const { id: _id, ...rest } = row;
  return rest;
};

const differs = (from: unknown, other: unknown, path = ""): string[] => {
  if (Array.isArray(from) && Array.isArray(other))
    return from
      .filter((row) => !other.some((same) => equalJson(withoutId(same), withoutId(row))))
      .map((row) => `${path || "/"} ${JSON.stringify(withoutId(row))}`);
  if (isObject(from) && isObject(other))
    return Object.keys(from).flatMap((key) => differs(from[key], other[key], `${path}/${key}`));
  return equalJson(from, other) ? [] : [`${path || "/"} ${JSON.stringify(from)}`];
};

const rewritten = ({ path, saved }: Replaced, now: unknown) => {
  const segments = path
    .slice(1)
    .split("/")
    .filter((segment) => !segment.startsWith("#"))
    .map((segment) => segment.replaceAll("~1", "/").replaceAll("~0", "~"));
  let node = now;
  const shown = segments.map((segment, i) => {
    if (Array.isArray(node) && segment.startsWith("@")) {
      node = node.find((row) => isObject(row) && row.id === segment.slice(1));
      if (isObject(node)) return rowTitle(node);
      return i === segments.length - 1 && isObject(saved) ? rowTitle(saved) : segment;
    }
    node = isObject(node) ? node[segment] : undefined;
    return segment;
  });
  const where = `/${shown.join("/")}`;
  if (!Array.isArray(saved) || !saved.every(isObject)) return where;
  const gone = saved.filter(
    (row) => !(Array.isArray(node) && node.some((other) => holds(row, other))),
  );
  return gone.length ? `${where}: ${listed(gone.map(rowTitle))}` : where;
};

export const openToolEdit = (project: string, rel: string) => {
  const path = join(project, rel);
  const raw = () => parseFileJson(readFileSync(path, "utf8"));
  const stamp = () =>
    existsSync(path) ? createHash("md5").update(readFileSync(path, "utf8")).digest("hex") : "";
  const notes: string[] = [];
  const plain = (data: unknown) => writeAtomicSync(path, `${compactJson(data)}\n`);
  const client = openTimelineClientSync(project);
  const slashed = (file: string) => file.replaceAll("\\", "/");
  const doc = client.listDocs().find((d) => slashed(d.rel) === slashed(rel));
  const file =
    doc &&
    (openTimelineFile(
      project,
      rel,
      client.resolveDoc(doc.name).schema as never,
    ) as unknown as TimelineFile);

  let seen = "";
  let view: unknown = null;
  let staged: unknown;
  let overridden = false;
  const look = () => {
    seen = stamp();
    staged = undefined;
    view = file ? file.peek() : existsSync(path) ? raw() : null;
  };
  look();
  if (file && existsSync(path)) {
    const typed = raw();
    const lost = differs(typed, view);
    const back = differs(view, typed);
    overridden = lost.length + back.length > 0;
    if (overridden)
      notes.push(
        `${rel}: what was saved in Studio stands over the file.${lost.length ? ` A value saved in Studio took back what was typed into the file: ${listed(lost)}.` : ""}${back.length ? ` Studio put back what the file did not say: ${listed(back)}.` : ""} To make the file's version stay: bun run collab read ${doc.edit || doc.name}, change "data", bun run collab write ${doc.edit || doc.name} <file>`,
      );
  }

  const stage = <T>(change: (data: T) => T | null) => {
    const next = change(structuredClone(staged ?? view) as T);
    if (next === null || next === undefined) return false;
    staged = next;
    return true;
  };
  const check = () => {
    if (stamp() !== seen)
      throw new Error(`${rel} was not written: it changed while this ran, run again`);
  };
  const commit = () => {
    if (staged === undefined) {
      if (overridden) file!.read();
      return;
    }
    const current = file?.read();
    const written = current ? file!.write(current.version, staged, { actor: "tool" }) : undefined;
    if (written?.conflict)
      throw new Error(`${rel} was not written: it changed while this ran, run again`);
    if (!written || written.problems) plain(staged);
    if (written?.problems)
      notes.push(
        `${rel} fails its schema (${written.problems.join("; ")}): written straight to the file, so Studio can bring a saved value back over it`,
      );
    if (written?.replaced?.length)
      notes.push(
        `${rel}: rewrote what was saved in Studio under ${listed(written.replaced.map((r) => rewritten(r, staged)))}`,
      );
  };
  return {
    notes,
    data: <T>() => structuredClone(view) as T | null,
    stage,
    check,
    commit,
    write<T>(change: (data: T) => T | null): boolean {
      look();
      const changed = stage(change);
      check();
      commit();
      return changed;
    },
  };
};

export const commitToolEdits = (...edits: (ReturnType<typeof openToolEdit> | undefined)[]) => {
  const open = edits.filter((edit) => edit !== undefined);
  for (const edit of open) edit.check();
  for (const edit of open) edit.commit();
};

const filmOf = (file: string) => {
  for (let dir = dirname(file); dir !== dirname(dir); dir = dirname(dir)) {
    const pack = join(dir, "package.json");
    if (!existsSync(pack)) continue;
    return (parseFileJson(readFileSync(pack, "utf8")) as Record<string, unknown>)["live-studio"]
      ? dir
      : undefined;
  }
  return undefined;
};

export const writeTimelineText = (target: string, text: string): string[] => {
  const file = resolve(target);
  const film = filmOf(file);
  const rel = film && relative(film, file).replaceAll("\\", "/");
  const listed =
    film &&
    openTimelineClientSync(film)
      .listDocs()
      .some((doc) => doc.rel.replaceAll("\\", "/") === rel);
  if (!listed) {
    writeAtomicSync(file, text);
    return [];
  }
  const edit = openToolEdit(film, rel!);
  const atOpen = edit.notes.length;
  edit.write(() => parseFileJson(text));
  return edit.notes.slice(atOpen);
};

if (import.meta.main) {
  for (const note of writeTimelineText(process.argv[2]!, readFileSync(0, "utf8")))
    console.error(note);
}
