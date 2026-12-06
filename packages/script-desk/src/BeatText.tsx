import { Button } from "@ui-sdk/react/button";
import { CaseUpper, MessageSquarePlus } from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  type Beat,
  BEAT_HIGHLIGHT_COLORS,
  type BeatHighlight,
  type BeatHighlightColor,
} from "../model";

const LABELS = {
  green: "Đã duyệt",
  yellow: "Phân vân",
  red: "Chưa đạt / chưa kiểm",
};

export function HighlightedBeatText({
  text,
  highlights,
}: {
  text: string;
  highlights: readonly BeatHighlight[];
}) {
  return (
    <>
      {highlights.map(({ start, end, color }, index) => (
        <Fragment key={start}>
          {text.slice(highlights[index - 1]?.end ?? 0, start)}
          <mark data-beat-color={color} title={LABELS[color]}>
            {text.slice(start, end)}
          </mark>
        </Fragment>
      ))}
      {text.slice(highlights.at(-1)?.end ?? 0)}
    </>
  );
}

export function HighlightPalette({
  anchor,
  busy,
  dismiss,
  restoreFocus,
  paint,
  note,
  uppercase,
}: {
  anchor: DOMRect;
  busy: boolean;
  dismiss: () => void;
  restoreFocus: () => void;
  paint: (color: BeatHighlightColor, keyboard: boolean) => void;
  note?: (keyboard: boolean) => void;
  uppercase?: () => void;
}) {
  const toolbar = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const popup = toolbar.current;
    if (!popup) return;
    const gap = 8;
    const left = Math.min(anchor.left, window.innerWidth - popup.offsetWidth - gap);
    const above = anchor.top - popup.offsetHeight - gap;
    const top = above >= gap ? above : anchor.bottom + gap;
    popup.style.left = `${Math.max(gap, left)}px`;
    popup.style.top = `${Math.max(gap, Math.min(top, window.innerHeight - popup.offsetHeight - gap))}px`;
  }, [anchor]);

  useEffect(() => {
    const pointerDown = (event: PointerEvent) => {
      if (!toolbar.current?.contains(event.target as Node)) dismiss();
    };
    const keyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (toolbar.current?.contains(document.activeElement)) restoreFocus();
      dismiss();
    };
    document.addEventListener("pointerdown", pointerDown, true);
    document.addEventListener("keydown", keyDown);
    document.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("pointerdown", pointerDown, true);
      document.removeEventListener("keydown", keyDown);
      document.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [dismiss, restoreFocus]);

  return (
    <div
      className="beat-highlight-menu"
      ref={toolbar}
      role="group"
      aria-label="Tô màu phần bôi đen"
      onMouseDown={(event) => event.preventDefault()}
    >
      {BEAT_HIGHLIGHT_COLORS.map((color) => (
        <Button
          type="button"
          className="button small highlight-choice"
          data-beat-color={color}
          key={color}
          disabled={busy}
          onClick={(event) => paint(color, event.detail === 0)}
        >
          <span className="highlight-swatch" aria-hidden />
          {LABELS[color]}
        </Button>
      ))}
      {note && (
        <Button
          type="button"
          className="icon-button highlight-note"
          aria-label="Ghi chú phần bôi đen"
          title="Ghi chú phần bôi đen"
          onClick={(event) => note(event.detail === 0)}
        >
          <MessageSquarePlus aria-hidden />
        </Button>
      )}
      {uppercase && (
        <Button type="button" className="button small" disabled={busy} onClick={uppercase}>
          <CaseUpper aria-hidden /> Viết hoa
        </Button>
      )}
    </div>
  );
}

interface TextSelection {
  start: number;
  end: number;
  excerpt: string;
  firstLine: DOMRect;
}

function readSelection(
  paragraph: HTMLParagraphElement,
  selection: Selection,
): TextSelection | undefined {
  const range = selection.getRangeAt(0);
  if (!paragraph.contains(range.startContainer) || !paragraph.contains(range.endContainer)) return;
  const excerpt = range.toString();
  const firstLine = Array.from(range.getClientRects()).find((rect) => rect.width > 0);
  if (!excerpt.trim() || !firstLine) return;
  const before = range.cloneRange();
  before.selectNodeContents(paragraph);
  before.setEnd(range.startContainer, range.startOffset);
  const start = before.toString().length;
  return { start, end: start + excerpt.length, excerpt, firstLine };
}

export function BeatText({
  beat,
  busy,
  select,
  paint,
}: {
  beat: Beat;
  busy: boolean;
  select: (excerpt?: string) => void;
  paint: (highlight: BeatHighlight) => void;
}) {
  const paragraph = useRef<HTMLParagraphElement>(null);
  const [selected, setSelected] = useState<TextSelection>();
  const highlights = beat.highlights ?? [];

  function capture(element: HTMLParagraphElement, selectOnClick: boolean) {
    const selection = window.getSelection();
    if (busy || !selection?.rangeCount) return;
    if (selection.isCollapsed && selectOnClick) select();
    setSelected(selection.isCollapsed ? undefined : readSelection(element, selection));
  }

  function finish(action: () => void, keyboard: boolean) {
    action();
    setSelected(undefined);
    window.getSelection()?.removeAllRanges();
    if (keyboard) paragraph.current?.focus({ preventScroll: true });
  }

  return (
    <>
      <p
        className="beat-text"
        ref={paragraph}
        tabIndex={0}
        onPointerUp={(event) => capture(event.currentTarget, true)}
        onKeyUp={(event) => {
          if (event.shiftKey) capture(event.currentTarget, false);
        }}
      >
        <HighlightedBeatText text={beat.text} highlights={highlights} />
      </p>
      {selected && (
        <HighlightPalette
          anchor={selected.firstLine}
          busy={busy}
          dismiss={() => setSelected(undefined)}
          restoreFocus={() => paragraph.current?.focus({ preventScroll: true })}
          paint={(color, keyboard) =>
            finish(() => paint({ start: selected.start, end: selected.end, color }), keyboard)
          }
          note={(keyboard) => finish(() => select(selected.excerpt), keyboard)}
        />
      )}
    </>
  );
}
