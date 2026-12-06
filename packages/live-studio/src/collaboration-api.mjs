import { zValidator } from "@hono/zod-validator";
import * as z from "zod";

import { COLLAB_SNAPSHOTS, formatProtectedPointer, summarizeNotice } from "./edit-protection.mjs";
import { SchemaVersionTooNewError } from "./safe-fs.mjs";

const schemaTooNewJson = (c, error) =>
  c.json(
    {
      error: error.message,
      code: error.code,
      found: error.found,
      supported: error.supported,
    },
    422,
  );

const isMissingDoc = (current) =>
  current === null || current === undefined || current.version === "missing";

const DRAFT_ALIASES = new Map([
  ["audio", "sound"],
  ["sound", "sound"],
  ["adjust", "adjustment"],
  ["adjustment", "adjustment"],
  ["effects", "openfilm"],
  ["openfilm", "openfilm"],
  ["transitions", "shots"],
  ["shots", "shots"],
]);

const normalizeDocName = (name) => DRAFT_ALIASES.get(name) ?? name;

const DraftUpdateSchema = z.object({
  clientId: z.string().min(1).max(120),
  docs: z.array(z.string().min(1).max(120)).max(64).default([]),
  clear: z.boolean().optional(),
});

const JournalEventSchema = z.object({
  type: z.string().min(1).max(80),
  doc: z.string().max(120).optional(),
  actor: z.string().max(40).optional(),
  command: z.string().max(120).optional(),
  summary: z.string().max(500).optional(),
  details: z.unknown().optional(),
});

export const createDraftTracker = () => {
  const byClient = new Map();

  const activeDocs = () => {
    const out = new Set();
    for (const entry of byClient.values()) {
      for (const doc of entry.docs) out.add(doc);
    }
    return [...out].sort((a, b) => a.localeCompare(b));
  };

  const isActive = (name, extraNames = []) => {
    const needles = new Set([name, ...extraNames].filter(Boolean).map(normalizeDocName));
    for (const entry of byClient.values()) {
      for (const doc of entry.docs) {
        if (needles.has(normalizeDocName(doc))) return true;
      }
    }
    return false;
  };

  return {
    set(clientId, docs) {
      const clean = [...new Set((docs ?? []).filter((d) => typeof d === "string" && d.trim()))];
      if (!clean.length) {
        byClient.delete(clientId);
        return;
      }
      byClient.set(clientId, {
        clientId,
        docs: clean,
        updatedAt: new Date().toISOString(),
      });
    },
    clear(clientId) {
      return byClient.delete(clientId);
    },
    clearAll() {
      byClient.clear();
    },
    count() {
      return byClient.size;
    },
    activeDocs,
    isActive,
    snapshot() {
      return {
        activeDrafts: activeDocs(),
        clients: [...byClient.values()],
      };
    },
  };
};

export const mountCollaboration = (
  app,
  named,
  { project = null, port = null, listDocs = null, drafts = createDraftTracker(), journal = null } = {},
) => {
  app.get("/api/collaboration/drafts", (c) => {
    c.header("cache-control", "no-store");
    return c.json(drafts.snapshot());
  });
  app.post("/api/collaboration/drafts", zValidator("json", DraftUpdateSchema), (c) => {
    const { clientId, docs, clear } = c.req.valid("json");
    if (clear || !docs.length) drafts.clear(clientId);
    else drafts.set(clientId, docs);
    c.header("cache-control", "no-store");
    return c.json({ ok: true, ...drafts.snapshot() });
  });
  app.delete("/api/collaboration/drafts/:clientId", (c) => {
    drafts.clear(c.req.param("clientId"));
    c.header("cache-control", "no-store");
    return c.json({ ok: true, ...drafts.snapshot() });
  });

  app.get("/api/collaboration/events", (c) => {
    const since = Number(c.req.query("since") ?? "0");
    c.header("cache-control", "no-store");
    return c.json(journal ? journal.list(since) : { events: [], head: 0, total: 0 });
  });
  app.post("/api/collaboration/events", zValidator("json", JournalEventSchema), (c) => {
    const entry = c.req.valid("json");
    const event = journal ? journal.append(entry) : { seq: 0, ...entry, count: 1 };
    c.header("cache-control", "no-store");
    return c.json({ ok: true, event });
  });
  app.delete("/api/collaboration/events", (c) => {
    c.header("cache-control", "no-store");
    return c.json(journal ? journal.clear() : { ok: true, cleared: true });
  });

  app.get("/api/bridge/status", (c) => {
    const docs = {};
    const names = typeof listDocs === "function" ? listDocs() : [];
    for (const item of names) {
      const name = typeof item === "string" ? item : item.name;
      const aliases = typeof item === "object" && item?.edit ? [item.edit] : [];
      const file = named(name);
      if (!file) continue;
      let current = null;
      let readError = null;
      try {
        current = file.read();
      } catch (err) {
        readError = err;
      }
      if (readError) {
        docs[name] = {
          exists: true,
          version: null,
          protected: 0,
          notices: 0,
          humanDraftActive: drafts.isActive(name, aliases),
          error: readError.message,
          ...(readError?.code ? { code: readError.code } : {}),
          ...(readError instanceof SchemaVersionTooNewError
            ? { found: readError.found, supported: readError.supported }
            : {}),
        };
        continue;
      }
      const exists = !isMissingDoc(current);
      const collab = file.collaboration?.() ?? { protected: [], notices: [] };
      docs[name] = {
        exists,
        version: exists ? current.version : null,
        protected: Array.isArray(collab.protected) ? collab.protected.length : 0,
        notices: Array.isArray(collab.notices) ? collab.notices.length : 0,
        humanDraftActive: drafts.isActive(name, aliases),
      };
    }
    c.header("cache-control", "no-store");
    return c.json({
      studioRunning: true,
      port: port ?? null,
      project: project ?? null,
      activeDrafts: drafts.activeDocs(),
      draftClients: drafts.count(),
      eventsCount: journal ? journal.count() : 0,
      docs,
    });
  });

  app.get("/api/collaboration/:name{.+}", (c) => {
    const name = c.req.param("name");
    const file = named(name);
    if (!file) return c.body(null, 404);
    const lean = c.req.query("lean") === "1" || c.req.query("full") === "0";
    let current;
    try {
      current = file.read();
    } catch (error) {
      if (error instanceof SchemaVersionTooNewError) return schemaTooNewJson(c, error);
      throw error;
    }
    const exists = !isMissingDoc(current);
    const collab = file.collaboration();
    const rawNotices = Array.isArray(collab?.notices) ? collab.notices : [];
    const historyDocs = Array.isArray(collab?.[COLLAB_SNAPSHOTS]) ? collab[COLLAB_SNAPSHOTS] : [];
    const currentDocs = exists && current?.data !== undefined ? [current.data] : [];
    const noticeIncomings = rawNotices.toReversed().map((n) => n?.incoming);
    const docs = [...currentDocs, ...historyDocs, ...noticeIncomings];
    const protectedPaths = Array.isArray(collab?.protected) ? collab.protected : [];
    const notices = rawNotices.map((notice) =>
      summarizeNotice(
        notice,
        [...currentDocs, notice?.incoming, ...historyDocs, ...noticeIncomings],
        { full: !lean },
      ),
    );
    const aliases = file.edit ? [file.edit] : [];
    c.header("cache-control", "no-store");
    return c.json({
      ...(exists ? current : { version: null, data: null }),
      exists,
      humanDraftActive: drafts.isActive(name, aliases),
      ...collab,
      protectedLabels: protectedPaths.map((p) => formatProtectedPointer(p, docs)),
      notices,
    });
  });
  app.post(
    "/api/collaboration/:name{.+}",
    zValidator("json", z.object({ base: z.string(), data: z.unknown() })),
    (c) => {
      const name = c.req.param("name");
      const file = named(name);
      if (!file) return c.body(null, 404);
      const { base, data } = c.req.valid("json");
      let result;
      try {
        result = file.write(base, data, { actor: "agent" });
      } catch (error) {
        if (error instanceof SchemaVersionTooNewError) return schemaTooNewJson(c, error);
        throw error;
      }
      if (!result.conflict && !result.problems && journal) {
        journal.append({
          type: "write",
          doc: name,
          actor: "agent",
          summary: `Updated ${name}`,
        });
      }
      return c.json(result, result.conflict ? 409 : result.problems ? 400 : 200);
    },
  );
};
