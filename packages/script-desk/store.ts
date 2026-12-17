import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

import { applyBeatHighlight, updateBeatText } from "./highlights";
import {
  type Beat,
  type BeatHighlight,
  ORIGINAL_DRAFT_NAME,
  type Script,
  type ScriptSummary,
} from "./model";
import { type DeskChange, deskChange, newScript, type RemovalTarget } from "./validation";

export const defaultDeskPath = join(import.meta.dir, ".data", "scripts.sqlite");

export class DeskError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function required<T>(value: T | undefined | null, message: string): T {
  if (value == null) throw new DeskError(message, 404);
  return value;
}

function removeById(items: { id: string }[], id: string, message: string) {
  const index = items.findIndex((item) => item.id === id);
  if (index === -1) throw new DeskError(message, 404);
  items.splice(index, 1);
}

function removeTarget(script: Script, target: RemovalTarget) {
  switch (target.kind) {
    case "beat":
      removeById(script.beats, target.id, "Không tìm thấy đoạn.");
      for (const draft of script.drafts) delete draft.segments[target.id];
      script.notes = script.notes.filter((note) => note.beatId !== target.id);
      script.proposals = script.proposals.filter((proposal) => proposal.beatId !== target.id);
      break;
    case "variant": {
      const draft = required(
        script.drafts.find((item) => item.id === target.draftId),
        "Không tìm thấy bản nháp.",
      );
      const beat = required(
        script.beats.find((item) => item.id === target.beatId),
        "Không tìm thấy đoạn.",
      );
      required(draft.segments[beat.id], "Không tìm thấy phương án.");
      delete draft.segments[beat.id];
      if (beat.sourceId === draft.id) delete beat.sourceId;
      break;
    }
    case "draft":
      removeById(script.drafts, target.id, "Không tìm thấy bản nháp.");
      for (const beat of script.beats) {
        if (beat.sourceId === target.id) delete beat.sourceId;
      }
      break;
    case "note":
      removeById(script.notes, target.id, "Không tìm thấy ghi chú.");
      break;
    case "proposal":
      removeById(script.proposals, target.id, "Không tìm thấy đề xuất.");
      break;
    case "snapshot":
      removeById(script.snapshots, target.id, "Không tìm thấy mốc.");
      break;
  }
}

function checkRevision(script: Script, revision: number | undefined) {
  if (revision !== undefined && revision !== script.revision) {
    throw new DeskError("Kịch bản vừa thay đổi. Tải lại trước khi lưu.", 409);
  }
}

function fillOriginalText(
  content: Pick<Script, "beats" | "drafts">,
  earliestSaved?: (id: string) => string | undefined,
) {
  const original = content.drafts.find((draft) => draft.name === ORIGINAL_DRAFT_NAME);
  for (const beat of content.beats) {
    beat.originalText ??= original?.segments[beat.id] ?? earliestSaved?.(beat.id) ?? beat.text;
  }
}

function replaceHighlights(beat: Beat, highlights: readonly BeatHighlight[]) {
  let previousEnd = 0;
  for (const mark of highlights) {
    if (mark.start < previousEnd || mark.end <= mark.start || mark.end > beat.text.length) {
      throw new DeskError("Phần tô màu không khớp với nội dung đoạn.", 400);
    }
    previousEnd = mark.end;
  }
  if (highlights.length) beat.highlights = highlights;
  else delete beat.highlights;
}

export function openDesk(path = process.env.SCRIPT_DESK_DB || defaultDeskPath) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { strict: true });
  db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL");
  db.exec(`CREATE TABLE IF NOT EXISTS scripts (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, updatedAt TEXT NOT NULL, content TEXT NOT NULL
  )`);

  const listRows = db.query<ScriptSummary, []>(
    "SELECT id, title, updatedAt FROM scripts ORDER BY updatedAt DESC, id",
  );
  const findRow = db.query<{ content: string }, [string]>(
    "SELECT content FROM scripts WHERE id = ?",
  );
  const insertRow = db.query(
    "INSERT INTO scripts (id, title, updatedAt, content) VALUES (?, ?, ?, ?)",
  );
  const updateRow = db.query("UPDATE scripts SET updatedAt = ?, content = ? WHERE id = ?");
  const deleteRow = db.query("DELETE FROM scripts WHERE id = ?");

  function get(id: string): Script {
    const row = required(findRow.get(id), "Không tìm thấy kịch bản.");
    const script = JSON.parse(row.content) as Script;
    fillOriginalText(script, (id) => {
      const snapshot = script.snapshots.findLast((item) =>
        item.beats.some((beat) => beat.id === id),
      );
      const saved = snapshot?.beats.find((beat) => beat.id === id);
      return (
        saved?.originalText ??
        snapshot?.drafts.find((draft) => draft.name === ORIGINAL_DRAFT_NAME)?.segments[id] ??
        saved?.text
      );
    });
    return script;
  }

  function insert(title: string, content: Pick<Script, "beats" | "drafts" | "notes">): Script {
    const script: Script = {
      id: crypto.randomUUID(),
      title,
      updatedAt: new Date().toISOString(),
      revision: 0,
      ...content,
      proposals: [],
      snapshots: [],
    };
    insertRow.run(script.id, title, script.updatedAt, JSON.stringify(script));
    return script;
  }

  function create(title: string, text: string) {
    const draft = newScript.parse({ title, text });
    const sourceId = crypto.randomUUID();
    const beats = draft.text.split(/\r?\n(?:[^\S\r\n]*\r?\n)+/).map((part) => {
      const text = part.trim();
      return { id: crypto.randomUUID(), text, originalText: text, sourceId };
    });
    return insert(draft.title, {
      beats,
      drafts: [
        {
          id: sourceId,
          name: ORIGINAL_DRAFT_NAME,
          segments: Object.fromEntries(beats.map((beat) => [beat.id, beat.text])),
        },
      ],
      notes: [],
    });
  }

  const apply = db.transaction((id: string, input: DeskChange, revision?: number) => {
    const change = deskChange.parse(input);
    const script = get(id);
    checkRevision(script, revision);
    const findBeat = (beatId: string) =>
      required(
        script.beats.find((beat) => beat.id === beatId),
        "Không tìm thấy đoạn.",
      );

    switch (change.type) {
      case "remove":
        removeTarget(script, change.target);
        break;
      case "add": {
        const beat = { id: crypto.randomUUID(), text: change.text, originalText: change.text };
        if (change.highlights) replaceHighlights(beat, change.highlights);
        script.beats.push(beat);
        break;
      }
      case "edit": {
        const beat = findBeat(change.beatId);
        const changedText = beat.text !== change.text;
        if (!changedText && !change.highlights) return script;
        if (change.highlights) {
          beat.text = change.text;
          replaceHighlights(beat, change.highlights);
        } else {
          updateBeatText(beat, change.text);
        }
        if (changedText) beat.editedBy = "human";
        break;
      }
      case "highlight": {
        const beat = findBeat(change.beatId);
        const { start, end, color } = change;
        if (end > beat.text.length || start >= end || !beat.text.slice(start, end).trim()) {
          throw new DeskError("Phần tô màu không nằm trong nội dung đoạn.", 400);
        }
        beat.highlights = applyBeatHighlight(beat.highlights ?? [], { start, end, color });
        break;
      }
      case "clearHighlights": {
        const beat = findBeat(change.beatId);
        if (!beat.highlights?.length) return script;
        delete beat.highlights;
        break;
      }
      case "draft": {
        if (script.drafts.some((draft) => draft.name === change.name)) {
          throw new DeskError("Tên bản nháp này đã được dùng.", 409);
        }
        const segments = Object.fromEntries(
          change.segments.map(({ beatId, text }) => [findBeat(beatId).id, text]),
        );
        if (Object.keys(segments).length !== change.segments.length) {
          throw new DeskError("Mỗi đoạn chỉ nhận một phương án trong cùng bản nháp.", 400);
        }
        script.drafts.push({ id: crypto.randomUUID(), name: change.name, segments });
        break;
      }
      case "use": {
        const beat = findBeat(change.beatId);
        const draft = required(
          script.drafts.find((item) => item.id === change.draftId),
          "Không tìm thấy bản nháp.",
        );
        updateBeatText(
          beat,
          required(draft.segments[beat.id], "Bản nháp chưa có phương án cho đoạn này."),
        );
        beat.sourceId = draft.id;
        delete beat.editedBy;
        break;
      }
      case "note": {
        const beat = findBeat(change.beatId);
        if (change.excerpt && !beat.text.includes(change.excerpt)) {
          throw new DeskError("Phần bôi đen đã thay đổi. Chọn lại trước khi ghi chú.", 409);
        }
        script.notes.push({
          id: crypto.randomUUID(),
          beatId: beat.id,
          text: change.text,
          excerpt: change.excerpt,
          resolved: false,
        });
        break;
      }
      case "resolve":
        required(
          script.notes.find((note) => note.id === change.noteId),
          "Không tìm thấy ghi chú.",
        ).resolved = true;
        break;
      case "snapshot":
        script.snapshots.unshift({
          id: crypto.randomUUID(),
          name: change.name,
          createdAt: new Date().toISOString(),
          beats: structuredClone(script.beats),
          drafts: structuredClone(script.drafts),
          notes: structuredClone(script.notes),
        });
        break;
      case "propose":
        if (findBeat(change.beatId).text !== change.baseText) {
          throw new DeskError("Đoạn đã thay đổi. Đọc lại trước khi đề xuất.", 409);
        }
        script.proposals.push({
          id: crypto.randomUUID(),
          beatId: change.beatId,
          baseText: change.baseText,
          text: change.text,
          reason: change.reason,
          status: "pending",
        });
        break;
      case "review": {
        const proposal = required(
          script.proposals.find((item) => item.id === change.proposalId),
          "Không tìm thấy đề xuất.",
        );
        if (proposal.status !== "pending") throw new DeskError("Đề xuất đã được duyệt.", 409);
        if (change.accept) {
          const beat = findBeat(proposal.beatId);
          if (beat.text !== proposal.baseText)
            throw new DeskError("Đoạn đã thay đổi kể từ lúc AI đề xuất.", 409);
          updateBeatText(beat, proposal.text);
          beat.editedBy = "agent";
        }
        proposal.status = change.accept ? "accepted" : "rejected";
        break;
      }
    }
    script.revision += 1;
    script.updatedAt = new Date().toISOString();
    updateRow.run(script.updatedAt, JSON.stringify(script), id);
    return script;
  });

  const remove = db.transaction((id: string, revision: number) => {
    checkRevision(get(id), revision);
    deleteRow.run(id);
    return listRows.all();
  });

  return {
    list: () => listRows.all(),
    get,
    create,
    change: apply.immediate,
    removeScript: remove.immediate,
    restore(id: string, snapshotId: string) {
      const script = get(id);
      const snapshot = required(
        script.snapshots.find((item) => item.id === snapshotId),
        "Không tìm thấy mốc.",
      );
      fillOriginalText(snapshot, (id) => script.beats.find((beat) => beat.id === id)?.originalText);
      return insert(`${script.title} · ${snapshot.name}`, {
        beats: snapshot.beats,
        drafts: snapshot.drafts,
        notes: snapshot.notes,
      });
    },
    [Symbol.dispose]: () => db.close(),
  };
}
