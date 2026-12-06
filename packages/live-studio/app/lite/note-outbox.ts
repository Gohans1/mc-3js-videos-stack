import { identifyNoteOperation } from "../../src/note-operation.ts";
import type { NoteOp, OutgoingNote } from "./types.ts";

export interface StorageLike {
  get(key: string): string | null;
  keys(): string[];
  set(key: string, value: string): boolean;
  remove(key: string): void;
}

type StoredNoteOp = NoteOp & { operationId?: string };
type PendingNoteOp = StoredNoteOp & { operationId: string };
type QueuedEdit = { noteId: string; order: number; op: PendingNoteOp };

const parse = <T>(text: string | null): T | undefined => {
  try {
    return text ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
};

function createQueue<T extends object>(
  storage: StorageLike,
  name: string,
  payloads = (entry: T) => [entry],
) {
  const prefix = `${name}:`;
  const memory = new Map<string, T>();
  const exists = (id: string) => storage.get(prefix + id) !== null || memory.has(id);
  const put = (id: string, entry: T) => {
    for (const payload of payloads(entry)) {
      if (storage.set(prefix + id, JSON.stringify(payload))) {
        if (payload === entry) memory.delete(id);
        else memory.set(id, entry);
        return true;
      }
    }
    memory.set(id, entry);
    return false;
  };
  const remove = (id: string) => {
    memory.delete(id);
    storage.remove(prefix + id);
  };
  const values = () => {
    const all = new Map<string, T>();
    for (const key of storage.keys()) {
      if (!key.startsWith(prefix)) continue;
      const entry = parse<T>(storage.get(key));
      if (entry && typeof entry === "object") all.set(key.slice(prefix.length), entry);
    }
    for (const [id, entry] of memory) all.set(id, entry);
    return [...all.values()];
  };
  return { exists, put, remove, values };
}

function legacyQueue<T, E extends object>(
  storage: StorageLike,
  key: string,
  queue: Pick<ReturnType<typeof createQueue<E>>, "exists" | "put">,
  entries: (legacy: T) => [string, E][],
) {
  let imported: string | null = null;
  return () => {
    const raw = storage.get(key);
    if (!raw || raw === imported) return;
    const data = parse<T>(raw);
    if (data == null) return;
    imported = raw;
    const saved = entries(data).map(([id, value]) => queue.exists(id) || queue.put(id, value));
    if (saved.every(Boolean) && storage.get(key) === raw) storage.remove(key);
  };
}

const legacyOperationId = (noteId: string, index: number, op: NoteOp) => {
  let fnv1a128 = 0x6c62272e07bb014262b821756295c58dn;
  for (const byte of new TextEncoder().encode(
    JSON.stringify(["liteUnsentEdits", noteId, index, op]),
  ))
    fnv1a128 = BigInt.asUintN(128, (fnv1a128 ^ BigInt(byte)) * 0x0000000001000000000000000000013bn);
  return fnv1a128.toString(16).padStart(32, "0");
};

const notePayloads = (entry: OutgoingNote): OutgoingNote[] => {
  const { note, img, refs, frames } = entry;
  return [entry, { note, img, refs, frames }, { note, img, refs }, { note, refs }, { note }];
};

export function createLiteNoteOutbox(storage: StorageLike) {
  const creates = createQueue<OutgoingNote>(storage, "liteUnsentNotes", notePayloads);
  const edits = createQueue<QueuedEdit>(storage, "liteUnsentEdits");
  const editId = (noteId: string, op: PendingNoteOp) => `${noteId}:${op.operationId}`;
  const migrateCreates = legacyQueue<OutgoingNote[], OutgoingNote>(
    storage,
    "liteUnsentNotes",
    creates,
    (list) => list.map((item) => [item.note.id, item]),
  );
  const migrateEdits = legacyQueue<Record<string, StoredNoteOp | StoredNoteOp[]>, QueuedEdit>(
    storage,
    "liteUnsentEdits",
    edits,
    (rows) =>
      Object.entries(rows).flatMap(([noteId, list]) =>
        (Array.isArray(list) ? list : [list]).map((change, order) => {
          const op = {
            ...change,
            operationId: change.operationId ?? legacyOperationId(noteId, order, change),
          };
          return [editId(noteId, op), { noteId, order, op }];
        }),
      ),
  );
  let lastOrder = 0;
  const queueOp = (noteId: string, change: NoteOp) => {
    lastOrder = Math.max(Date.now() * 1000, lastOrder + 1);
    const op = identifyNoteOperation(change);
    edits.put(editId(noteId, op), { noteId, order: lastOrder, op });
  };
  const getUnsentOps = () => {
    migrateEdits();
    const result: Record<string, PendingNoteOp[]> = Object.create(null);
    const entries = edits
      .values()
      .sort((a, b) => a.order - b.order || a.op.operationId.localeCompare(b.op.operationId));
    for (const { noteId, op } of entries) (result[noteId] ??= []).push(op);
    return result;
  };
  const getUnsentNotes = () => {
    migrateCreates();
    return creates.values().sort((a, b) => (a.note.at ?? "").localeCompare(b.note.at ?? ""));
  };
  return {
    getUnsentOps,
    getUnsentNotes,
    queueOp,
    dropOp: (id: string, op: PendingNoteOp) => edits.remove(editId(id, op)),
    queueNote: (entry: OutgoingNote) => creates.put(entry.note.id, entry),
    dropNote: (id: string) => creates.remove(id),
  };
}
