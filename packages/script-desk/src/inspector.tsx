"use client";

import { Button } from "@ui-sdk/react/button";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { Copy, History } from "lucide-react";

import { type Beat, ORIGINAL_DRAFT_NAME, type Proposal, type Script, scriptText } from "../model";
import type { DeskChange, RemovalTarget } from "../validation";
import { DeskForm, field, ItemActions, TextField } from "./forms";

export type View = "drafts" | "notes" | "snapshots";

const dateLabel = new Intl.DateTimeFormat("vi", { dateStyle: "short", timeStyle: "short" });

function clipLabel(text: string) {
  return text.length > 120 ? `${text.slice(0, 117)}…` : text;
}

export function Inspector({
  active,
  selected,
  view,
  setView,
  snapshotId,
  setSnapshotId,
  excerpt,
  noteDraft,
  setNoteDraft,
  clearNoteExcerpt,
  clearNoteDraft,
  busy,
  mutate,
  restore,
  copy,
  remove,
}: {
  active: Script;
  selected?: Beat;
  view: View;
  setView: (view: View) => void;
  snapshotId?: string;
  setSnapshotId: (id: string) => void;
  excerpt: string;
  noteDraft: string;
  setNoteDraft: (text: string) => void;
  clearNoteExcerpt: () => void;
  clearNoteDraft: () => void;
  busy: boolean;
  mutate: (change: DeskChange, after?: () => void) => void;
  restore: (id: string) => void;
  copy: (text: string, message: string) => void;
  remove: (target: RemovalTarget, label: string, detail?: string) => void;
}) {
  const pending = active.proposals.filter((proposal) => proposal.status === "pending");
  const reviewed = active.proposals.filter((proposal) => proposal.status !== "pending");
  const snapshot = active.snapshots.find((item) => item.id === snapshotId);
  const inspectorTitle = selected
    ? `Đoạn ${active.beats.indexOf(selected) + 1}`
    : "Chi tiết kịch bản";
  const originalText = selected?.originalText ?? selected?.text;
  const originalDraft =
    selected &&
    active.drafts.find(
      (draft) => draft.name === ORIGINAL_DRAFT_NAME && draft.segments[selected.id] === originalText,
    );
  const options = selected
    ? active.drafts.filter((draft) => draft !== originalDraft && draft.segments[selected.id])
    : [];

  function proposalCard(proposal: Proposal) {
    const index = active.beats.findIndex((beat) => beat.id === proposal.beatId);
    const stale = active.beats[index]?.text !== proposal.baseText;
    const label = `đề xuất AI cho đoạn ${index + 1}`;
    return (
      <article className="option-card" key={proposal.id}>
        <div className="card-head">
          <strong>Đoạn {index + 1}</strong>
          <ItemActions
            label={label}
            busy={busy}
            copy={() => copy(proposal.text, "Đã sao chép đề xuất")}
            remove={() =>
              remove(
                { kind: "proposal", id: proposal.id },
                label,
                "Lời đọc đang viết vẫn được giữ.",
              )
            }
          />
        </div>
        <blockquote>{proposal.baseText}</blockquote>
        <p>{proposal.text}</p>
        {proposal.reason && <p className="muted">{proposal.reason}</p>}
        {proposal.status === "pending" ? (
          <>
            {stale && <span className="muted">Đoạn đã thay đổi</span>}
            <div className="row">
              <Button
                className="button quiet small"
                disabled={busy || stale}
                data-agent-confirm="Chấp nhận bản sửa của AI"
                onClick={() => mutate({ type: "review", proposalId: proposal.id, accept: true })}
              >
                Dùng đề xuất
              </Button>
              <Button
                className="button quiet small"
                disabled={busy}
                data-agent-confirm="Bỏ đề xuất của AI"
                onClick={() => mutate({ type: "review", proposalId: proposal.id, accept: false })}
              >
                Bỏ qua
              </Button>
            </div>
          </>
        ) : (
          <span className="muted">{proposal.status === "accepted" ? "Đã dùng" : "Đã bỏ qua"}</span>
        )}
      </article>
    );
  }

  return (
    <aside className="inspector" aria-label="Chi tiết kịch bản">
      <div className="inspector-reference">
        <div className="inspector-head">
          <h2>{inspectorTitle}</h2>
        </div>
        {selected && originalText !== undefined && (
          <section className="option-card original-beat" aria-label="Bản gốc của đoạn">
            <div className="card-head">
              <strong>Bản gốc</strong>
              <Button
                type="button"
                className="icon-button"
                aria-label="Sao chép bản gốc"
                title="Sao chép bản gốc"
                disabled={busy}
                onClick={() => copy(originalText, "Đã sao chép bản gốc")}
              >
                <Copy aria-hidden />
              </Button>
            </div>
            <p tabIndex={0} aria-label="Nội dung bản gốc">
              {originalText}
            </p>
            {originalDraft && originalText !== selected.text && (
              <Button
                className="button quiet small"
                disabled={busy}
                data-agent-confirm="Thay chữ của đoạn đang chọn"
                onClick={() =>
                  mutate({ type: "use", beatId: selected.id, draftId: originalDraft.id })
                }
              >
                Dùng bản gốc
              </Button>
            )}
          </section>
        )}
      </div>
      <Tabs
        value={selected ? view : "snapshots"}
        onValueChange={(value) => {
          if (value) setView(value);
        }}
      >
        <TabsList className="tabs" aria-label="Chi tiết đoạn">
          <TabsTab value="drafts" disabled={!selected}>
            Phương án
          </TabsTab>
          <TabsTab value="notes" disabled={!selected}>
            Ghi chú{pending.length > 0 ? ` · ${pending.length}` : ""}
          </TabsTab>
          <TabsTab value="snapshots">Mốc đã lưu</TabsTab>
        </TabsList>
        <TabsPanel className="tab-panel" value="drafts">
          {selected &&
            options.map((draft) => {
              const text = draft.segments[selected.id];
              const current = selected.sourceId === draft.id && selected.text === text;
              return (
                <article className="option-card" key={draft.id} data-current={current}>
                  <div className="card-head">
                    <strong>{draft.name}</strong>
                    {current && <span className="source">Đang dùng</span>}
                    <ItemActions
                      label={`phương án ${draft.name}`}
                      busy={busy}
                      copy={() => copy(text, "Đã sao chép phương án")}
                      remove={() =>
                        remove(
                          { kind: "variant", beatId: selected.id, draftId: draft.id },
                          `phương án “${draft.name}” cho ${inspectorTitle.toLowerCase()}`,
                          "Lời đọc đang viết vẫn được giữ.",
                        )
                      }
                    />
                  </div>
                  <p>{text}</p>
                  {!current && (
                    <Button
                      className="button quiet small"
                      aria-label={`Dùng đoạn từ ${draft.name}`}
                      disabled={busy}
                      data-agent-confirm="Thay chữ của đoạn đang chọn"
                      onClick={() =>
                        mutate({ type: "use", beatId: selected.id, draftId: draft.id })
                      }
                    >
                      Dùng đoạn này
                    </Button>
                  )}
                </article>
              );
            })}
          {options.length === 0 && <p className="muted">Chưa có phương án cho đoạn này.</p>}
        </TabsPanel>
        <TabsPanel className="tab-panel" value="notes">
          {selected && (
            <>
              {excerpt && (
                <div>
                  <blockquote className="excerpt">{clipLabel(excerpt)}</blockquote>
                  <Button
                    type="button"
                    className="button quiet small"
                    disabled={busy}
                    onClick={clearNoteExcerpt}
                  >
                    Bỏ trích đoạn
                  </Button>
                </div>
              )}
              <DeskForm
                busy={busy}
                action="Lưu ghi chú"
                error=""
                submit={(data) =>
                  mutate(
                    {
                      type: "note",
                      beatId: selected.id,
                      excerpt: excerpt || undefined,
                      text: field(data, "note"),
                    },
                    clearNoteDraft,
                  )
                }
              >
                <TextField
                  label="Ghi chú cho AI"
                  name="note"
                  value={noteDraft}
                  onValueChange={setNoteDraft}
                  multiline={3}
                  placeholder="Ví dụ giữ ý, rút còn một câu"
                />
              </DeskForm>
              {active.notes
                .filter((note) => note.beatId === selected.id)
                .map((note) => (
                  <article className="option-card" key={note.id}>
                    <ItemActions
                      label="ghi chú"
                      busy={busy}
                      copy={() => copy(note.text, "Đã sao chép ghi chú")}
                      remove={() =>
                        remove(
                          { kind: "note", id: note.id },
                          "ghi chú",
                          `“${clipLabel(note.text)}” sẽ bị xóa.`,
                        )
                      }
                    />
                    {note.excerpt && <blockquote>{clipLabel(note.excerpt)}</blockquote>}
                    <p>{note.text}</p>
                    {note.resolved ? (
                      <span className="muted">Đã xử lý</span>
                    ) : (
                      <Button
                        className="button quiet small"
                        disabled={busy}
                        onClick={() => mutate({ type: "resolve", noteId: note.id })}
                      >
                        Đánh dấu đã xử lý
                      </Button>
                    )}
                  </article>
                ))}
              {pending.length > 0 && <h3>Đề xuất của AI</h3>}
              {pending.map(proposalCard)}
              {reviewed.length > 0 && (
                <details className="reviewed-proposals">
                  <summary>Đề xuất đã duyệt · {reviewed.length}</summary>
                  {reviewed.map(proposalCard)}
                </details>
              )}
            </>
          )}
        </TabsPanel>
        <TabsPanel className="tab-panel" value="snapshots">
          {active.snapshots.length === 0 && (
            <p className="muted">Chưa có mốc. Bấm Lưu mốc để giữ bản đang viết.</p>
          )}
          {active.snapshots.map((item) => (
            <div className="snapshot-row" key={item.id}>
              <Button
                className="snapshot-button"
                aria-pressed={snapshotId === item.id}
                onClick={() => setSnapshotId(item.id)}
              >
                <History />
                <span>
                  <strong>{item.name}</strong>
                  <small>{dateLabel.format(new Date(item.createdAt))}</small>
                </span>
              </Button>
              <ItemActions
                label={`mốc ${item.name}`}
                busy={busy}
                copy={
                  item.beats.length
                    ? () => copy(scriptText(item), "Đã sao chép lời đọc từ mốc")
                    : undefined
                }
                remove={() => remove({ kind: "snapshot", id: item.id }, `mốc “${item.name}”`)}
              />
            </div>
          ))}
          {snapshot && (
            <article className="option-card snapshot-preview">
              <strong>{snapshot.name}</strong>
              {snapshot.beats.map((beat) => (
                <p key={beat.id}>{beat.text}</p>
              ))}
              <Button
                className="button primary small"
                data-agent-confirm="Tạo một bản kịch bản mới từ mốc này"
                disabled={busy}
                onClick={() => restore(snapshot.id)}
              >
                Mở thành bản mới
              </Button>
            </article>
          )}
        </TabsPanel>
      </Tabs>
    </aside>
  );
}
