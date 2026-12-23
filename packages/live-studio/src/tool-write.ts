import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { parseFileJson } from "./file-json.ts";
import { equalJson } from "./merge-edits.mjs";
import { openTimelineClientSync } from "./timeline-client.mjs";
import { compactJson, openTimelineFile } from "./timeline_file.mjs";
import { writeAtomicSync } from "./voice-map.mjs";

type Read = { version: string; data: unknown } | null;
type Written = { conflict?: boolean; problems?: string[]; replaced?: string[] };
type TimelineFile = {
  FILE: string;
  read(): Read;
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

const putBack = (raw: unknown, kept: unknown, path = ""): string[] => {
  if (Array.isArray(raw) && Array.isArray(kept))
    return raw
      .filter((row) => !kept.some((other) => equalJson(withoutId(other), withoutId(row))))
      .map((row) => `${path || "/"} ${JSON.stringify(row)}`);
  if (isObject(raw) && isObject(kept))
    return Object.keys(raw).flatMap((key) => putBack(raw[key], kept[key], `${path}/${key}`));
  return equalJson(raw, kept) ? [] : [`${path || "/"} ${JSON.stringify(raw)}`];
};

export const openToolEdit = (project: string, rel: string) => {
  const path = join(project, rel);
  const raw = () => parseFileJson(readFileSync(path, "utf8"));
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
  if (file && existsSync(path)) {
    const before = raw();
    const lost = putBack(before, file.read()?.data);
    if (lost.length)
      notes.push(
        `${rel}: a value saved in Studio took back what was typed into the file: ${listed(lost)}. To make it stay: bun run collab read ${doc.edit || doc.name}, change "data", bun run collab write ${doc.edit || doc.name} <file>`,
      );
  }
  return {
    notes,
    write<T>(change: (data: T) => T | null): boolean {
      const current = file ? file.read() : existsSync(path) ? { version: "", data: raw() } : null;
      const next = current && change(structuredClone(current.data) as T);
      if (!next) return false;
      const written = file?.write(current.version, next, { actor: "tool" });
      if (written?.conflict)
        throw new Error(`${rel} was not written: it changed while this ran, run again`);
      if (!written || written.problems) plain(next);
      if (written?.problems)
        notes.push(
          `${rel} fails its schema (${written.problems.join("; ")}): written straight to the file, so Studio can bring a saved value back over it`,
        );
      if (written?.replaced?.length)
        notes.push(`${rel}: rewrote what was saved in Studio under ${listed(written.replaced)}`);
      return true;
    },
  };
};
