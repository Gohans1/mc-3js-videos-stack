"use client";

import { Button } from "@ui-sdk/react/button";
import {
  BookOpen,
  Columns3,
  Copy,
  Eraser,
  History,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

import { applyBeatHighlight, remapBeatHighlights, uppercaseBeatSelection } from "../highlights";
import {
  type Beat,
  type BeatHighlight,
  type Script,
  type ScriptSummary,
  scriptText,
} from "../model";
import type { DeskChange, RemovalTarget } from "../validation";
import { desk } from "./api";
import { BeatText } from "./BeatText";
import { BeatTextForm, DeskForm, DraftFields, field, ItemActions, Modal, TextField } from "./forms";
import { Inspector, type View } from "./inspector";
import { ScriptLibrary, ScriptPicker } from "./library";
import "./styles.css";

type WindowState =
  | { kind: "new" | "draft" | "snapshot" | "compare" | "agent" }
  | {
      kind: "remove";
      target: RemovalTarget | { kind: "script" };
      label: string;
      detail?: string;
      revision: number;
      backToCompare: boolean;
    };

type DeskOperation =
  { kind: "loading" | "working" | "idle" } | { kind: "succeeded" | "failed"; message: string };

const isWorking = (operation: DeskOperation) =>
  operation.kind === "loading" || operation.kind === "working";
const initialOperation: DeskOperation = { kind: "loading" };
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

type BeatDraft = {
  text: string;
  review?: { text: string; highlights: readonly BeatHighlight[] };
} & ({ kind: "add" } | { kind: "edit"; id: string; original: Beat });

function ClearBeatHighlights({
  index,
  busy,
  clear,
}: {
  index: number;
  busy: boolean;
  clear: () => void;
}) {
  const label = `Xóa hết màu của đoạn ${index + 1}`;
  return (
    <Button
      type="button"
      className="icon-button"
      aria-label={label}
      title={label}
      disabled={busy}
      onClick={clear}
    >
      <Eraser aria-hidden />
    </Button>
  );
}

type NoteDraft = { text: string; excerpt: string };
const emptyNoteDraft: NoteDraft = { text: "", excerpt: "" };

function App() {
  const [scripts, setScripts] = useState<ScriptSummary[]>([]);
  const [active, setActive] = useState<Script>();
  const [selectedId, setSelectedId] = useState<string>();
  const [noteDrafts, setNoteDrafts] = useState<Record<string, NoteDraft>>({});
  const [view, setView] = useState<View>("drafts");
  const [panel, setPanel] = useState(true);
  const [dialog, setDialog] = useState<WindowState>();
  const [beatDraft, setBeatDraft] = useState<BeatDraft>();
  const [snapshotId, setSnapshotId] = useState<string>();
  const currentOperation = useRef<DeskOperation>(initialOperation);
  const [operation, renderOperation] = useState<DeskOperation>(initialOperation);
  const activeId = useRef<string | undefined>(undefined);
  const main = useRef<HTMLElement>(null);
  const editInput = useRef<HTMLTextAreaElement>(null);
  const editTrigger = useRef<HTMLElement>(null);
  const addTrigger = useRef<HTMLButtonElement>(null);
  const busy = isWorking(operation);
  const error = operation.kind === "failed" ? operation.message : "";
  const status = operation.kind === "succeeded" ? operation.message : "";
  const selected = active?.beats.find((beat) => beat.id === selectedId) ?? active?.beats[0];
  const noteDraftKey = active && selected ? `${active.id}:${selected.id}` : null;
  const noteDraft = (noteDraftKey && noteDrafts[noteDraftKey]) || emptyNoteDraft;
  const detachedNotes = Object.entries(noteDrafts).filter(([key, draft]) => {
    if (!draft.text.trim()) return false;
    const [scriptId, beatId] = key.split(":");
    return active?.id === scriptId
      ? !active.beats.some((beat) => beat.id === beatId)
      : !scripts.some((script) => script.id === scriptId);
  });
  const edit = beatDraft?.kind === "edit" ? beatDraft : undefined;
  const adding = beatDraft?.kind === "add" ? beatDraft : undefined;
  const editId = edit?.id;
  const draftKey = adding?.kind ?? editId;
  const draftDirty = Boolean(
    beatDraft && (beatDraft.review || beatDraft.text !== (edit?.original.text ?? "")),
  );
  const detachedDraft = Boolean(
    draftDirty && edit && !active?.beats.some((beat) => beat.id === edit.id),
  );
  const reviewSource = beatDraft?.review ?? edit?.original;
  const draftText = beatDraft?.text ?? "";
  const draftHighlights = useMemo(
    () =>
      reviewSource?.highlights
        ? remapBeatHighlights(reviewSource.highlights, reviewSource.text, draftText)
        : [],
    [reviewSource, draftText],
  );
  const inspectorToggleLabel = panel ? "Ẩn chi tiết kịch bản" : "Hiện chi tiết kịch bản";

  function setOperation(next: DeskOperation) {
    currentOperation.current = next;
    renderOperation(next);
  }

  function open(script?: Script) {
    activeId.current = script?.id;
    if (script) localStorage.setItem("script-desk.active", script.id);
    else localStorage.removeItem("script-desk.active");
    setActive(script);
    setBeatDraft(undefined);
    setSelectedId(script?.beats[0]?.id);
    setSnapshotId(undefined);
    main.current?.scrollTo(0, 0);
    window.scrollTo(0, 0);
  }

  function receive(script: Script) {
    setActive((current) =>
      current?.id === script.id && current.revision < script.revision ? script : current,
    );
  }

  useEffect(() => {
    if (!draftKey) return;
    const input = editInput.current;
    input?.focus();
    input?.setSelectionRange(input.value.length, input.value.length);
  }, [draftKey, detachedDraft]);

  useEffect(() => {
    let cancelled = false;
    let disconnect: (() => void) | undefined;
    const load = async () => {
      try {
        const list = await desk.list();
        const previous = localStorage.getItem("script-desk.active");
        const first = list.find((script) => script.id === previous) ?? list[0];
        const script = first ? await desk.read(first.id) : undefined;
        if (cancelled) return;
        setScripts(list);
        if (script) open(script);
        setOperation({ kind: "idle" });
      } catch (error) {
        if (!cancelled) setOperation({ kind: "failed", message: errorMessage(error) });
      }
    };
    void load();
    if ("modelContext" in document) {
      import("./agent")
        .then(({ connectAgent }) => {
          if (cancelled) return;
          disconnect = connectAgent(() => activeId.current, receive);
        })
        .catch((error: unknown) => console.warn("Script Desk could not load WebMCP.", error));
    }
    return () => {
      cancelled = true;
      disconnect?.();
    };
  }, []);

  async function perform(task: () => Promise<string | void>) {
    if (isWorking(currentOperation.current)) return;
    setOperation({ kind: "working" });
    try {
      const message = await task();
      setOperation(message ? { kind: "succeeded", message } : { kind: "idle" });
    } catch (error) {
      setOperation({ kind: "failed", message: errorMessage(error) });
    }
  }

  function clearError() {
    if (currentOperation.current.kind === "failed") setOperation({ kind: "idle" });
  }

  function show(next: WindowState) {
    if (isWorking(currentOperation.current)) return;
    clearError();
    setDialog(next);
  }

  function close() {
    clearError();
    setDialog(dialog?.kind === "remove" && dialog.backToCompare ? { kind: "compare" } : undefined);
  }

  function dismiss() {
    if (!isWorking(currentOperation.current)) close();
  }

  function askRemove(target: RemovalTarget | { kind: "script" }, label: string, detail?: string) {
    if (!active || isWorking(currentOperation.current)) return;
    if (
      draftDirty &&
      (target.kind === "script" || (target.kind === "beat" && target.id === editId))
    ) {
      setOperation({ kind: "failed", message: "Lưu hoặc hủy đoạn đang sửa trước khi xóa." });
      return;
    }
    show({
      kind: "remove",
      target,
      label,
      detail,
      revision: active.revision,
      backToCompare: dialog?.kind === "compare",
    });
  }

  function confirmRemoval() {
    if (!active || dialog?.kind !== "remove" || isWorking(currentOperation.current)) return;
    if (dialog.revision !== active.revision) {
      setOperation({
        kind: "failed",
        message: "Kịch bản vừa thay đổi. Hủy rồi mở lại mục cần xóa.",
      });
      return;
    }
    const { target } = dialog;
    if (target.kind === "script") {
      void perform(async () => {
        const remaining = await desk.removeScript(active);
        setScripts(remaining);
        open();
        close();
        if (remaining[0]) open(await desk.read(remaining[0].id));
        return "Đã xóa kịch bản";
      });
      return;
    }
    mutate(
      { type: "remove", target },
      (script) => {
        if (target.kind === "beat" && target.id === selected?.id) {
          const index = active.beats.findIndex((beat) => beat.id === target.id);
          setSelectedId(script.beats[Math.min(index, script.beats.length - 1)]?.id);
        }
        if (target.kind === "beat" && target.id === editId) setBeatDraft(undefined);
        if (target.kind === "snapshot" && target.id === snapshotId) setSnapshotId(undefined);
        close();
      },
      "Đã xóa",
    );
  }

  function select(beat: Beat, selection = "") {
    setSelectedId(beat.id);
    if (active && selection) updateNoteDraft(`${active.id}:${beat.id}`, { excerpt: selection });
    setView(selection ? "notes" : "drafts");
    setPanel(true);
  }

  function startEdit(beat: Beat, trigger: HTMLElement) {
    if (editId === beat.id) {
      editInput.current?.focus();
      return;
    }
    if (isWorking(currentOperation.current) || draftDirty) return;
    editTrigger.current = trigger;
    clearError();
    setSelectedId(beat.id);
    setPanel(true);
    setBeatDraft({ kind: "edit", id: beat.id, original: beat, text: beat.text });
  }

  function startAdd() {
    if (isWorking(currentOperation.current) || draftDirty) return;
    clearError();
    setBeatDraft({ kind: "add", text: "" });
  }

  function updateBeatDraft(text: string) {
    setBeatDraft((current) => current && { ...current, text });
  }

  function setDraftHighlights(highlights: readonly BeatHighlight[]) {
    setBeatDraft(
      (current) => current && { ...current, review: { text: current.text, highlights } },
    );
  }

  function paintDraft(highlight: BeatHighlight) {
    setDraftHighlights(applyBeatHighlight(draftHighlights, highlight));
  }

  function uppercaseDraft(start: number, end: number) {
    if (!beatDraft) return end;
    const upper = uppercaseBeatSelection(beatDraft.text, start, end, draftHighlights);
    if (upper.text !== beatDraft.text) {
      setBeatDraft({
        ...beatDraft,
        text: upper.text,
        review:
          beatDraft.review || draftHighlights.length
            ? { text: upper.text, highlights: upper.highlights }
            : undefined,
      });
    }
    return upper.end;
  }

  function finishBeatDraft() {
    const trigger = adding || detachedDraft ? addTrigger : editTrigger;
    setBeatDraft(undefined);
    clearError();
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }

  function saveBeatDraft() {
    if (!beatDraft || detachedDraft || isWorking(currentOperation.current)) return;
    const text = beatDraft.text.trim();
    if (!text) return;
    const highlights =
      beatDraft.review &&
      remapBeatHighlights(beatDraft.review.highlights, beatDraft.review.text, text);
    if (beatDraft.kind === "add") {
      mutate({ type: "add", text, highlights }, (script) => {
        const beat = script.beats.at(-1);
        if (beat) select(beat);
        finishBeatDraft();
      });
      return;
    }
    const beat = active?.beats.find((item) => item.id === beatDraft.id);
    if (
      beat?.text !== beatDraft.original.text ||
      (beatDraft.review &&
        JSON.stringify(beat?.highlights) !== JSON.stringify(beatDraft.original.highlights))
    ) {
      setOperation({
        kind: "failed",
        message: "Nội dung đoạn đã thay đổi. Sao chép phần đang sửa trước khi hủy.",
      });
      return;
    }
    mutate({ type: "edit", beatId: beatDraft.id, text, highlights }, finishBeatDraft);
  }

  function mutate(change: DeskChange, after?: (script: Script) => void, message = "Đã lưu") {
    if (!active) return;
    void perform(async () => {
      const script = await desk.change(active, change);
      receive(script);
      after?.(script);
      return message;
    });
  }

  function reload() {
    void perform(async () => {
      const list = await desk.list();
      setScripts(list);
      if (active && list.some((script) => script.id === active.id)) {
        receive(await desk.read(active.id));
      } else {
        if (draftDirty)
          throw new Error("Kịch bản đã bị xóa. Sao chép phần đang sửa, hủy rồi tải lại.");
        open(list[0] ? await desk.read(list[0].id) : undefined);
      }
      return "Đã tải lại";
    });
  }

  function copy(text: string, message: string) {
    void perform(async () => {
      await navigator.clipboard.writeText(text);
      return message;
    });
  }

  function clearNoteDraft(key: string, draft: NoteDraft) {
    setNoteDrafts((current) => {
      if (current[key] !== draft) return current;
      const { [key]: _, ...retained } = current;
      return retained;
    });
  }

  function updateNoteDraft(key: string, changes: Partial<NoteDraft>) {
    setNoteDrafts((current) => ({
      ...current,
      [key]: { ...emptyNoteDraft, ...current[key], ...changes },
    }));
  }

  function create(data: FormData) {
    void perform(async () => {
      const script = await desk.create(field(data, "title"), field(data, "text"));
      open(script);
      setScripts((list) => [script, ...list]);
      setView("drafts");
      setPanel(true);
      close();
      return "Đã tạo kịch bản";
    });
  }

  function restore(id: string) {
    if (!active || isWorking(currentOperation.current)) return;
    if (draftDirty) {
      setOperation({ kind: "failed", message: "Lưu hoặc hủy đoạn đang sửa trước khi mở bản mới." });
      return;
    }
    void perform(async () => {
      const script = await desk.restore(active.id, id);
      open(script);
      setScripts((list) => [script, ...list]);
      setView("drafts");
      return "Đã tạo bản từ mốc";
    });
  }

  const wordCount = active ? (scriptText(active).match(/\S+/g)?.length ?? 0) : 0;
  const source = (script: Script, beat: Beat) =>
    script.drafts.find((draft) => draft.id === beat.sourceId)?.name;
  const forms = { busy, error };
  const draftError = detachedDraft ? "Đoạn này đã bị xóa. Sao chép phần đang sửa rồi hủy." : "";
  const renderBeatDraft = (label: string) => (
    <BeatTextForm
      inputRef={editInput}
      highlights={draftHighlights}
      label={label}
      text={draftText}
      busy={busy}
      error={dialog ? "" : error || draftError}
      adding={Boolean(adding)}
      canSave={!detachedDraft}
      onText={updateBeatDraft}
      onPaint={paintDraft}
      onUppercase={uppercaseDraft}
      onSave={saveBeatDraft}
      onCancel={finishBeatDraft}
    />
  );
  const library = {
    scripts,
    active,
    locked: busy || draftDirty,
    onSelect: (id: string) => {
      if (!draftDirty) void perform(async () => open(await desk.read(id)));
    },
    onNew: () => show({ kind: "new" }),
    onAgent: () => show({ kind: "agent" }),
  };

  return (
    <div className={panel && active ? "desk has-inspector" : "desk"}>
      <aside className="sidebar" aria-label="Kịch bản">
        <div className="brand">
          <span className="brand-icon">
            <BookOpen aria-hidden="true" />
          </span>
          Script Desk
        </div>
        <ScriptLibrary {...library} />
      </aside>

      <header className="topbar">
        <ScriptPicker {...library} />
        <span className="breadcrumb" title={active?.title}>
          {active?.title ?? "Kịch bản"}
        </span>
        <div className="top-actions">
          <span className="status" role="status">
            {status}
          </span>
          <Button
            className="icon-button"
            aria-label="Tải lại dữ liệu"
            title="Tải lại dữ liệu"
            disabled={busy}
            onClick={reload}
          >
            <RefreshCw />
          </Button>
          {active && (
            <>
              <Button
                className="button quiet"
                aria-label="Sao chép lời đọc"
                title="Sao chép lời đọc"
                onClick={() => copy(scriptText(active), "Đã sao chép lời đọc")}
                disabled={busy}
              >
                <Copy /> <span className="top-action-label">Sao chép lời đọc</span>
              </Button>
              <Button
                className="button primary"
                aria-label="Lưu mốc"
                title="Lưu mốc"
                disabled={busy}
                onClick={() => show({ kind: "snapshot" })}
              >
                <History /> <span className="top-action-label">Lưu mốc</span>
              </Button>
              <Button
                className="icon-button remove-button"
                aria-label="Xóa kịch bản"
                title="Xóa kịch bản"
                data-agent-confirm="Xóa kịch bản"
                disabled={busy}
                onClick={() =>
                  askRemove(
                    { kind: "script" },
                    "kịch bản",
                    `“${active.title}” và toàn bộ nội dung, bản nháp, ghi chú, đề xuất và mốc đã lưu sẽ bị xóa.`,
                  )
                }
              >
                <Trash2 aria-hidden />
              </Button>
              <Button
                className="icon-button"
                aria-label={inspectorToggleLabel}
                aria-expanded={panel}
                title={inspectorToggleLabel}
                onClick={() => setPanel((visible) => !visible)}
              >
                {panel ? <PanelRightClose /> : <PanelRightOpen />}
              </Button>
            </>
          )}
        </div>
      </header>

      <main className="editor-scroll" ref={main}>
        {!dialog &&
          !adding &&
          (!editId || !active?.beats.some((beat) => beat.id === editId)) &&
          error && (
            <p className="banner error" role="alert">
              {error}
            </p>
          )}
        {active ? (
          <div className="editor">
            <div className="editor-head">
              <h1>{active.title}</h1>
              <div className="document-meta">
                <span>
                  {active.beats.length} đoạn · {wordCount} từ
                </span>
                <div className="row">
                  <Button
                    className="button quiet"
                    disabled={!active.drafts.length}
                    onClick={() => show({ kind: "compare" })}
                  >
                    <Columns3 /> So bản nháp
                  </Button>
                  <Button
                    className="button quiet"
                    disabled={!active.beats.length}
                    onClick={() => show({ kind: "draft" })}
                  >
                    <Plus /> Thêm bản nháp
                  </Button>
                </div>
              </div>
            </div>
            <div className="beats">
              {active.beats.map((beat, index) => {
                const origin = source(active, beat);
                const inlineEdit = edit?.id === beat.id ? edit : undefined;
                return (
                  <article
                    className="beat"
                    key={beat.id}
                    data-selected={!adding && beat.id === selected?.id}
                  >
                    <header className="beat-meta">
                      <Button
                        className="beat-select"
                        aria-pressed={beat.id === selected?.id}
                        onClick={() => select(beat)}
                      >
                        Đoạn {index + 1}
                      </Button>
                      {origin && <span className="source">{origin}</span>}
                      {beat.editedBy && (
                        <span className="muted">
                          {beat.editedBy === "agent" ? "AI chỉnh" : "Đã sửa"}
                        </span>
                      )}
                      <div className="item-actions beat-actions">
                        {Boolean(inlineEdit ? draftHighlights.length : beat.highlights?.length) && (
                          <ClearBeatHighlights
                            index={index}
                            busy={busy}
                            clear={() =>
                              inlineEdit
                                ? setDraftHighlights([])
                                : mutate({ type: "clearHighlights", beatId: beat.id })
                            }
                          />
                        )}
                        <Button
                          className="icon-button"
                          aria-label={`Sửa đoạn ${index + 1}`}
                          title={`Sửa đoạn ${index + 1}`}
                          aria-expanded={Boolean(inlineEdit)}
                          disabled={busy || (draftDirty && !inlineEdit)}
                          onClick={(event) => startEdit(beat, event.currentTarget)}
                        >
                          <Pencil />
                        </Button>
                        <ItemActions
                          label={`đoạn ${index + 1}`}
                          busy={busy}
                          copy={() => copy(inlineEdit?.text ?? beat.text, "Đã sao chép đoạn")}
                          remove={() =>
                            askRemove(
                              { kind: "beat", id: beat.id },
                              `đoạn ${index + 1}`,
                              "Các phương án, ghi chú và đề xuất gắn với đoạn này cũng sẽ bị xóa khỏi bản đang viết. Các mốc đã lưu vẫn giữ nguyên.",
                            )
                          }
                        />
                      </div>
                    </header>
                    {inlineEdit ? (
                      renderBeatDraft(`Nội dung đoạn ${index + 1}`)
                    ) : (
                      <BeatText
                        beat={beat}
                        busy={busy}
                        select={(selection) => select(beat, selection)}
                        paint={(highlight) =>
                          mutate({ type: "highlight", beatId: beat.id, ...highlight })
                        }
                      />
                    )}
                  </article>
                );
              })}
              {adding && (
                <article className="beat" data-selected="true">
                  <header className="beat-meta">
                    <span className="beat-select">Đoạn {active.beats.length + 1}</span>
                    {draftHighlights.length > 0 && (
                      <div className="item-actions beat-actions">
                        <ClearBeatHighlights
                          index={active.beats.length}
                          busy={busy}
                          clear={() => setDraftHighlights([])}
                        />
                      </div>
                    )}
                  </header>
                  {renderBeatDraft("Nội dung đoạn mới")}
                </article>
              )}
              {detachedDraft && (
                <article className="beat" data-selected="true">
                  <header className="beat-meta">
                    <span className="beat-select">Đoạn đã xóa</span>
                    <ItemActions
                      label="phần đang sửa"
                      busy={busy}
                      copy={() => copy(draftText, "Đã sao chép đoạn")}
                    />
                  </header>
                  {renderBeatDraft("Nội dung đoạn đã xóa")}
                </article>
              )}
            </div>
            {!adding && (
              <Button
                ref={addTrigger}
                className="button add-beat"
                disabled={busy || draftDirty}
                onClick={startAdd}
              >
                <Plus /> Thêm đoạn
              </Button>
            )}
          </div>
        ) : (
          <div className="empty">
            <span className="empty-mark">
              <BookOpen aria-hidden="true" />
            </span>
            <h1>{busy ? "Đang tải kịch bản" : "Bắt đầu một kịch bản"}</h1>
            {!busy && (
              <>
                <p>Dán bản gốc rồi thêm các phương án viết cho từng đoạn.</p>
                <Button className="button primary" onClick={() => show({ kind: "new" })}>
                  <Plus /> Tạo kịch bản đầu tiên
                </Button>
              </>
            )}
          </div>
        )}
        {detachedNotes.length > 0 && (
          <section className="beats" aria-label="Ghi chú chưa gửi của đoạn đã xóa">
            {detachedNotes.map(([key, draft]) => (
              <article className="beat" key={key}>
                <header className="beat-meta">
                  <span className="beat-select">Ghi chú của đoạn đã xóa</span>
                  <div className="item-actions">
                    <ItemActions
                      label="ghi chú chưa gửi"
                      busy={busy}
                      copy={() =>
                        copy(
                          [draft.excerpt, draft.text].filter(Boolean).join("\n\n"),
                          "Đã sao chép ghi chú",
                        )
                      }
                    />
                    <Button
                      className="button quiet small"
                      disabled={busy}
                      onClick={() => clearNoteDraft(key, draft)}
                    >
                      Bỏ ghi chú
                    </Button>
                  </div>
                </header>
                {draft.excerpt && <blockquote className="excerpt">{draft.excerpt}</blockquote>}
                <p className="beat-text">{draft.text}</p>
              </article>
            ))}
          </section>
        )}
      </main>

      {active && panel && (
        <Inspector
          active={active}
          selected={selected}
          view={view}
          setView={setView}
          snapshotId={snapshotId}
          setSnapshotId={setSnapshotId}
          excerpt={noteDraft.excerpt}
          noteDraft={noteDraft.text}
          setNoteDraft={(text) => {
            if (noteDraftKey) updateNoteDraft(noteDraftKey, { text });
          }}
          clearNoteExcerpt={() => {
            if (noteDraftKey) updateNoteDraft(noteDraftKey, { excerpt: "" });
          }}
          clearNoteDraft={() => {
            if (noteDraftKey) clearNoteDraft(noteDraftKey, noteDraft);
          }}
          busy={busy}
          mutate={mutate}
          restore={restore}
          copy={copy}
          remove={askRemove}
        />
      )}

      {active && dialog?.kind === "remove" && (
        <Modal title={`Xóa ${dialog.label}?`} close={dismiss}>
          <div className="desk-form">
            <div className="form-fields remove-detail">
              <p>{dialog.detail ?? "Mục này sẽ bị xóa vĩnh viễn."}</p>
            </div>
            <footer className="form-footer">
              {error && (
                <span className="error" role="alert">
                  {error}
                </span>
              )}
              <Button type="button" className="button quiet" disabled={busy} onClick={dismiss}>
                Hủy
              </Button>
              <Button
                type="button"
                className="button danger"
                data-agent-confirm={`Xóa ${dialog.label}`}
                disabled={busy}
                onClick={confirmRemoval}
              >
                Xóa
              </Button>
            </footer>
          </div>
        </Modal>
      )}

      {dialog?.kind === "new" && (
        <Modal title="Kịch bản mới" close={dismiss}>
          <DeskForm {...forms} action="Tạo kịch bản" confirm="Tạo kịch bản mới" submit={create}>
            <TextField label="Tên kịch bản" name="title" />
            <TextField
              label="Nội dung bản gốc"
              name="text"
              multiline={8}
              placeholder="Dán bản gốc. Ngăn các đoạn bằng một dòng trống."
            />
          </DeskForm>
        </Modal>
      )}
      {active && dialog?.kind === "draft" && (
        <Modal title="Thêm bản nháp" close={dismiss}>
          <DeskForm
            {...forms}
            action="Lưu bản nháp"
            confirm="Thêm bản nháp vào kịch bản"
            submit={(data) =>
              mutate(
                {
                  type: "draft",
                  name: field(data, "name"),
                  segments: active.beats.flatMap((beat) => {
                    const text = field(data, beat.id).trim();
                    return text ? [{ beatId: beat.id, text }] : [];
                  }),
                },
                () => {
                  close();
                  setView("drafts");
                  setPanel(true);
                },
              )
            }
          >
            <DraftFields script={active} />
          </DeskForm>
        </Modal>
      )}
      {active && dialog?.kind === "snapshot" && (
        <Modal title="Lưu mốc" close={dismiss}>
          <DeskForm
            {...forms}
            action="Lưu mốc này"
            confirm="Lưu một mốc kịch bản"
            submit={(data) =>
              mutate({ type: "snapshot", name: field(data, "name") }, (script) => {
                setView("snapshots");
                setPanel(true);
                setSnapshotId(script.snapshots[0]?.id);
                close();
              })
            }
          >
            <TextField label="Tên mốc" name="name" placeholder="Ví dụ Trước khi thử giọng" />
          </DeskForm>
        </Modal>
      )}
      {active && dialog?.kind === "compare" && (
        <Modal title="So bản nháp" close={dismiss} wide>
          {error && (
            <p className="banner error" role="alert">
              {error}
            </p>
          )}
          <div
            className="table-scroll"
            tabIndex={0}
            role="region"
            aria-label="Bảng so sánh bản nháp"
          >
            <table>
              <thead>
                <tr>
                  <th scope="col">Đang viết</th>
                  {active.drafts.map((draft) => {
                    const text = active.beats
                      .map((beat) => draft.segments[beat.id])
                      .filter(Boolean)
                      .join("\n\n");
                    return (
                      <th scope="col" key={draft.id}>
                        <div className="card-head">
                          <span>{draft.name}</span>
                          <ItemActions
                            label={`bản nháp ${draft.name}`}
                            busy={busy}
                            copy={text ? () => copy(text, "Đã sao chép bản nháp") : undefined}
                            remove={() =>
                              askRemove(
                                { kind: "draft", id: draft.id },
                                `bản nháp “${draft.name}”`,
                                "Các phương án trong bản nháp này sẽ bị xóa. Lời đọc đang viết vẫn được giữ.",
                              )
                            }
                          />
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {active.beats.map((beat, index) => (
                  <tr key={beat.id}>
                    <th scope="row">
                      <span className="muted">Đoạn {index + 1}</span>
                      <p>{beat.text}</p>
                    </th>
                    {active.drafts.map((draft) => (
                      <td key={draft.id}>
                        {draft.segments[beat.id] ? (
                          <>
                            <p>{draft.segments[beat.id]}</p>
                            <ItemActions
                              label={`phương án đoạn ${index + 1} từ ${draft.name}`}
                              busy={busy}
                              copy={() => copy(draft.segments[beat.id], "Đã sao chép phương án")}
                              remove={() =>
                                askRemove(
                                  { kind: "variant", beatId: beat.id, draftId: draft.id },
                                  `phương án đoạn ${index + 1} từ “${draft.name}”`,
                                  "Lời đọc đang viết vẫn được giữ.",
                                )
                              }
                            />
                            {draft.id === beat.sourceId && draft.segments[beat.id] === beat.text ? (
                              <span className="source">Đang dùng</span>
                            ) : (
                              <Button
                                className="button quiet small"
                                data-agent-confirm="Thay đoạn trong bản đang viết"
                                aria-label={`Dùng đoạn ${index + 1} từ ${draft.name}`}
                                disabled={busy}
                                onClick={() =>
                                  mutate({ type: "use", beatId: beat.id, draftId: draft.id })
                                }
                              >
                                Dùng đoạn này
                              </Button>
                            )}
                          </>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Modal>
      )}
      {dialog?.kind === "agent" && (
        <Modal title="Dùng với AI" close={dismiss}>
          <div className="agent-help">
            <p>
              Gửi lệnh này cho agent trong terminal để nó đọc bản đang viết, ghi chú và bản nháp.
              Bấm Tải lại dữ liệu sau khi agent gửi đề xuất.
            </p>
            <pre>
              {active
                ? `bun packages/script-desk/cli.ts read ${active.id}`
                : "bun packages/script-desk/cli.ts list"}
            </pre>
            <Button
              className="button primary"
              disabled={busy}
              onClick={() =>
                copy(
                  active
                    ? `bun packages/script-desk/cli.ts read ${active.id}`
                    : "bun packages/script-desk/cli.ts list",
                  "Đã sao chép lệnh",
                )
              }
            >
              <Copy /> Sao chép lệnh đọc
            </Button>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
