"use client";

import { Button } from "@ui-sdk/react/button";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Textarea } from "@ui-sdk/react/textarea";
import { Copy, Trash2, X } from "lucide-react";
import {
  type FormEvent,
  type ReactNode,
  type RefObject,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import type { BeatHighlight, Script } from "../model";
import { HighlightedBeatText, HighlightPalette } from "./BeatText";

export function Modal({
  title,
  close,
  children,
  wide = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogBackdrop className="backdrop" />
      <DialogContent className={wide ? "modal modal-wide" : "modal"}>
        <header className="modal-header">
          <DialogTitle>{title}</DialogTitle>
          <DialogClose className="icon-button" aria-label="Đóng cửa sổ">
            <X />
          </DialogClose>
        </header>
        {children}
      </DialogContent>
    </Dialog>
  );
}

export function ItemActions({
  label,
  busy,
  copy,
  remove,
}: {
  label: string;
  busy: boolean;
  copy?: () => void;
  remove?: () => void;
}) {
  return (
    <div className="item-actions">
      {copy && (
        <Button
          type="button"
          className="icon-button"
          aria-label={`Sao chép ${label}`}
          title={`Sao chép ${label}`}
          disabled={busy}
          onClick={copy}
        >
          <Copy aria-hidden />
        </Button>
      )}
      {remove && (
        <Button
          type="button"
          className="icon-button remove-button"
          aria-label={`Xóa ${label}`}
          title={`Xóa ${label}`}
          data-agent-confirm={`Xóa ${label}`}
          disabled={busy}
          onClick={remove}
        >
          <Trash2 aria-hidden />
        </Button>
      )}
    </div>
  );
}

export function TextField({
  label,
  name,
  initial,
  value,
  onValueChange,
  multiline,
  required = true,
  placeholder,
}: {
  label: string;
  name: string;
  initial?: string;
  value?: string;
  onValueChange?: (value: string) => void;
  multiline?: number;
  required?: boolean;
  placeholder?: string;
}) {
  return (
    <Field className="field" name={name}>
      <FieldLabel>{label}</FieldLabel>
      {multiline ? (
        <Textarea
          name={name}
          rows={multiline}
          enterKeyHint="enter"
          defaultValue={initial}
          value={value}
          onChange={onValueChange ? (event) => onValueChange(event.currentTarget.value) : undefined}
          required={required}
          placeholder={placeholder}
        />
      ) : (
        <Input
          name={name}
          defaultValue={initial}
          value={value}
          onChange={onValueChange ? (event) => onValueChange(event.currentTarget.value) : undefined}
          required={required}
          maxLength={120}
          placeholder={placeholder}
        />
      )}
    </Field>
  );
}

export function DeskForm({
  children,
  action,
  error,
  busy,
  confirm,
  submit,
}: {
  children: ReactNode;
  action: string;
  error: string;
  busy: boolean;
  confirm?: string;
  submit: (data: FormData) => void;
}) {
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!busy) submit(new FormData(event.currentTarget));
  }
  return (
    <form className="desk-form" onSubmit={onSubmit}>
      <fieldset className="form-fields" disabled={busy}>
        {children}
      </fieldset>
      <footer className="form-footer">
        {error && (
          <span className="error" role="alert">
            {error}
          </span>
        )}
        <Button
          className="button primary"
          type="submit"
          disabled={busy}
          data-agent-confirm={confirm}
        >
          {action}
        </Button>
      </footer>
    </form>
  );
}

function textareaSelectionRect(layer: HTMLDivElement, start: number, end: number) {
  const textNodes = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  const clip = layer.getBoundingClientRect();
  let offset = 0;
  for (let node = textNodes.nextNode(); node; node = textNodes.nextNode()) {
    const next = offset + (node.textContent?.length ?? 0);
    if (start >= offset && start < next) range.setStart(node, start - offset);
    if (end > offset && end <= next) {
      range.setEnd(node, end - offset);
      return Array.from(range.getClientRects()).find(
        (rect) => rect.width > 0 && rect.bottom > clip.top && rect.top < clip.bottom,
      );
    }
    offset = next;
  }
}

export function BeatTextForm({
  inputRef,
  highlights,
  label,
  text,
  busy,
  error,
  adding = false,
  canSave = true,
  onText,
  onPaint,
  onUppercase,
  onSave,
  onCancel,
}: {
  inputRef: RefObject<HTMLTextAreaElement | null>;
  highlights: readonly BeatHighlight[];
  label: string;
  text: string;
  busy: boolean;
  error: string;
  adding?: boolean;
  canSave?: boolean;
  onText: (text: string) => void;
  onPaint: (highlight: BeatHighlight) => void;
  onUppercase: (start: number, end: number) => number;
  onSave: () => void;
  onCancel: () => void;
}) {
  const errorId = useId();
  const saveLabel = adding ? "Lưu đoạn mới" : "Lưu nội dung";
  const enterSaves = !window.matchMedia("(hover: none) and (pointer: coarse)").matches;
  const layerRef = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState<{ start: number; end: number; rect: DOMRect }>();

  useLayoutEffect(() => {
    const input = inputRef.current;
    const layer = layerRef.current;
    if (!input || !layer) return;
    const syncScroll = () => {
      layer.scrollTop = input.scrollTop;
      layer.scrollLeft = input.scrollLeft;
    };
    const syncSize = () => {
      layer.style.width = `${input.clientWidth}px`;
      layer.style.height = `${input.clientHeight}px`;
      syncScroll();
    };
    syncSize();
    const observer = new ResizeObserver(syncSize);
    observer.observe(input);
    input.addEventListener("scroll", syncScroll);
    return () => {
      observer.disconnect();
      input.removeEventListener("scroll", syncScroll);
    };
  }, [inputRef]);

  function captureSelection(input: HTMLTextAreaElement) {
    const { selectionStart: start, selectionEnd: end } = input;
    const layer = layerRef.current;
    const rect =
      !busy && layer && start < end && input.value.slice(start, end).trim()
        ? textareaSelectionRect(layer, start, end)
        : undefined;
    setSelection(rect ? { start, end, rect } : undefined);
  }

  return (
    <form
      className="beat-edit"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSave) onSave();
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || busy) return;
        if (event.key === "Escape") {
          event.preventDefault();
          if (selection) {
            setSelection(undefined);
            inputRef.current?.focus({ preventScroll: true });
          } else {
            onCancel();
          }
        } else if (
          enterSaves &&
          event.key === "Enter" &&
          !event.shiftKey &&
          event.target === inputRef.current
        ) {
          event.preventDefault();
          if (canSave) onSave();
        }
      }}
    >
      <div className="beat-input-stack">
        <div className="beat-text beat-input-highlight-layer" ref={layerRef} aria-hidden="true">
          <HighlightedBeatText text={text} highlights={highlights} />
          {text.endsWith("\n") && "\u200b"}
        </div>
        <Textarea
          ref={inputRef}
          className="beat-text beat-input"
          aria-label={label}
          aria-describedby={error ? errorId : undefined}
          enterKeyHint="enter"
          value={text}
          rows={3}
          readOnly={busy}
          onChange={(event) => {
            setSelection(undefined);
            onText(event.currentTarget.value);
          }}
          onPointerUp={(event) => captureSelection(event.currentTarget)}
          onKeyUp={(event) => {
            if (
              event.shiftKey ||
              ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a")
            ) {
              captureSelection(event.currentTarget);
            }
          }}
        />
        {selection && (
          <HighlightPalette
            anchor={selection.rect}
            busy={busy}
            dismiss={() => setSelection(undefined)}
            restoreFocus={() => inputRef.current?.focus({ preventScroll: true })}
            paint={(color) => {
              const { start, end } = selection;
              onPaint({ start, end, color });
              setSelection(undefined);
              inputRef.current?.setSelectionRange(end, end);
              inputRef.current?.focus({ preventScroll: true });
            }}
            uppercase={() => {
              const end = onUppercase(selection.start, selection.end);
              setSelection(undefined);
              requestAnimationFrame(() => {
                inputRef.current?.focus({ preventScroll: true });
                inputRef.current?.setSelectionRange(end, end);
              });
            }}
          />
        )}
      </div>
      {error && (
        <span className="error" id={errorId} role="alert">
          {error}
        </span>
      )}
      <div className="row beat-edit-actions">
        <Button
          type="button"
          className="button quiet small"
          aria-keyshortcuts="Escape"
          title="Hủy (Esc)"
          disabled={busy}
          onClick={onCancel}
        >
          Hủy
        </Button>
        <Button
          type="submit"
          className="button primary small"
          aria-keyshortcuts={enterSaves ? "Enter" : undefined}
          title={enterSaves ? `${saveLabel} (Enter). Xuống dòng bằng Shift+Enter.` : saveLabel}
          data-agent-confirm={adding ? "Thêm đoạn vào kịch bản" : "Sửa chữ của đoạn này"}
          disabled={busy || !canSave || !text.trim()}
        >
          {saveLabel}
        </Button>
      </div>
    </form>
  );
}

export function DraftFields({ script }: { script: Script }) {
  return (
    <>
      <TextField label="Tên bản nháp" name="name" placeholder="Ví dụ Bản 4 · ngắn hơn" />
      <p className="muted">
        Điền phương án vào đúng đoạn. Có thể bỏ trống những đoạn bản này không có.
      </p>
      {script.beats.map((beat, index) => (
        <div className="draft-field" key={beat.id}>
          <p className="draft-context">{beat.text}</p>
          <TextField
            label={`Phương án cho đoạn ${index + 1}`}
            name={beat.id}
            multiline={3}
            required={false}
          />
        </div>
      ))}
    </>
  );
}

export function field(data: FormData, name: string) {
  const value = data.get(name);
  return typeof value === "string" ? value : "";
}
