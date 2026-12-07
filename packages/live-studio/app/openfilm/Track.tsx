import type { OpenFilmItem } from "film-stage/openfilm";
import { useEffect, useRef, useState } from "react";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";

import { DURATION } from "../core/filmMeta";
import { CLEAR_PICKS } from "../core/selection";
import { S } from "../core/state";
import { get, say, set } from "../core/store";
import { FPS, makeSnapper } from "../core/time";
import { seek, setPlaying } from "../playback/transport";
import { sized, tone, UI_FONT } from "../timeline/canvas";
import {
  ContextSpeedSection,
  neighborMaxEnd,
  scaleSpanBySpeed,
} from "../timeline/ContextSpeedSection";
import { beginTimelineBlockDrag, marks, timeAt, timelineWheel, view } from "../timeline/timeline";
import { onShownResize } from "../timeline/visible";
import { saveOpenFilm, useOpenFilm } from "./state";

type OverlayMenuBase = {
  id: string;
  from: number;
  to: number;
  maxEnd: number;
  factor: number;
};

export function OpenFilmTrack() {
  const doc = useOpenFilm((s) => s.doc),
    selected = useOpenFilm((s) => (s.selection.kind === "none" ? null : s.selection.id));
  const canvas = useRef<HTMLCanvasElement>(null);
  const hitRef = useRef<((e: { clientX: number; clientY: number }) => OpenFilmItem | null) | null>(
    null,
  );
  const [menuBase, setMenuBase] = useState<OverlayMenuBase | null>(null);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !doc.data.items.length) return;
    let draft = doc.data.items;
    const tracks = [...new Set(draft.map((it) => it.track ?? 0))].sort((a, b) => b - a);
    c.style.height = `${tracks.length * 28}px`;
    let gesture: {
      item: OpenFilmItem;
      scroll: ReturnType<typeof beginTimelineBlockDrag>;
      mode: "left" | "right" | "move";
      snap: ReturnType<typeof makeSnapper>;
    } | null = null;
    const boxes: { item: OpenFilmItem; x: number; y: number; w: number }[] = [];
    const draw = () => {
      const { g, w, h } = sized(c),
        { a, v } = view();
      g.fillStyle = tone("track");
      g.fillRect(0, 0, w, h);
      g.font = `11px ${UI_FONT}`;
      boxes.length = 0;
      for (const it of draft) {
        const x = ((it.from - a) / v) * w,
          width = Math.max(2, ((it.to - it.from) / v) * w),
          y = tracks.indexOf(it.track ?? 0) * 28 + 3;
        g.fillStyle = tone(it.id === selected ? "pick" : "clip-shape");
        g.fillRect(x, y, width, 22);
        g.save();
        g.beginPath();
        g.rect(x + 3, y, Math.max(0, width - 6), 22);
        g.clip();
        g.fillStyle = tone("foreground");
        g.fillText(it.asset.split("/").pop()!, x + 5, y + 15);
        g.restore();
        boxes.push({ item: it, x, y, w: width });
      }
    };
    const point = (e: { clientX: number; clientY: number }) => ({
      x: e.clientX - c.getBoundingClientRect().left,
      y: e.clientY - c.getBoundingClientRect().top,
    });
    const hitBox = (e: { clientX: number; clientY: number }) => {
      const p = point(e);
      return [...boxes]
        .reverse()
        .find((b) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + 22);
    };
    hitRef.current = (e) => hitBox(e)?.item ?? null;
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const p = point(e),
        box = hitBox(e);
      setPlaying(false);
      if (!box) {
        seek(Math.max(0, timeAt(p.x, c.clientWidth)));
        return;
      }
      c.focus();
      c.setPointerCapture(e.pointerId);
      gesture = {
        item: box.item,
        scroll: beginTimelineBlockDrag(p.x, c.clientWidth, move),
        mode: p.x - box.x < 7 ? "left" : box.x + box.w - p.x < 7 ? "right" : "move",
        snap: makeSnapper(),
      };
    };
    const move = (e: PointerEvent) => {
      if (!gesture) return;
      const { item, mode, snap } = gesture,
        perPx = view().v / c.clientWidth;
      const delta = gesture.scroll.move(e, point(e).x, c.clientWidth);
      const edges = [
        S.t,
        ...doc.data.items.filter((it) => it.id !== item.id).flatMap((it) => [it.from, it.to]),
      ];
      const value = snap(
        (mode === "right" ? item.to : item.from) + delta,
        mode === "move" ? [0, item.to - item.from] : [0],
        edges,
        perPx,
        !get().magnet || e.shiftKey,
        true,
      ).time;
      const from =
        mode === "right"
          ? item.from
          : Math.max(0, Math.min(value, mode === "left" ? item.to - 1 / 30 : Infinity));
      const to =
        mode === "left"
          ? item.to
          : mode === "right"
            ? Math.max(item.from + 1 / 30, value)
            : from + item.to - item.from;
      draft = doc.data.items.map((it) => (it.id === item.id ? { ...it, from, to } : it));
      draw();
    };
    const up = () => {
      if (!gesture) return;
      const id = gesture.item.id;
      gesture.scroll.end();
      gesture = null;
      void saveOpenFilm(draft)
        .then(() => {
          useOpenFilm.setState({ selection: { kind: "item", id } });
          set({ ...CLEAR_PICKS, side: "speed" });
        })
        .catch((e) => say(e.message));
    };
    const cancel = () => {
      if (!gesture) return;
      gesture.scroll.end();
      gesture = null;
      draft = doc.data.items;
      draw();
    };
    marks.openfilm = draw;
    const offResize = onShownResize(c, draw);
    c.addEventListener("pointerdown", down);
    c.addEventListener("pointermove", move);
    c.addEventListener("pointerup", up);
    c.addEventListener("pointercancel", cancel);
    c.addEventListener("lostpointercapture", cancel);
    c.addEventListener("wheel", timelineWheel, { passive: false });
    draw();
    return () => {
      cancel();
      hitRef.current = null;
      marks.openfilm = () => {};
      offResize();
      c.removeEventListener("pointerdown", down);
      c.removeEventListener("pointermove", move);
      c.removeEventListener("pointerup", up);
      c.removeEventListener("pointercancel", cancel);
      c.removeEventListener("lostpointercapture", cancel);
      c.removeEventListener("wheel", timelineWheel);
    };
  }, [doc, selected]);

  if (!doc.data.items.length) return null;

  const activeItem = menuBase
    ? doc.data.items.find((it) => it.id === menuBase.id) ?? null
    : null;

  const commitOverlayFactor = (factor: number) => {
    if (!menuBase || !activeItem) return;
    const clamped = Math.max(0.1, Math.min(10, factor));
    const scaled = scaleSpanBySpeed(menuBase.from, menuBase.to, clamped, menuBase.maxEnd, 1 / FPS);
    setMenuBase((prev) => (prev ? { ...prev, factor: clamped } : prev));
    void saveOpenFilm(
      doc.data.items.map((it) =>
        it.id === activeItem.id ? { ...it, from: scaled.from, to: scaled.to } : it,
      ),
    ).catch((err) => say(err instanceof Error ? err.message : String(err)));
  };

  return (
    <div className="col-span-2 mt-1 grid grid-cols-subgrid">
      <button
        className="border-track-line bg-track-head text-ui text-label border-e px-1.5 text-left"
        onClick={() => set({ lib: "openfilm", side: "openfilm" })}
      >
        Overlays
      </button>
      <ContextMenu>
        <ContextMenuTrigger
          className="min-w-0"
          onContextMenu={(e) => {
            const hitItem = hitRef.current?.(e) ?? null;
            if (!hitItem) {
              setMenuBase(null);
              return;
            }
            useOpenFilm.setState({ selection: { kind: "item", id: hitItem.id } });
            set({ ...CLEAR_PICKS, side: "speed" });
            const others = doc.data.items.filter(
              (o) => o.id !== hitItem.id && (o.track ?? 0) === (hitItem.track ?? 0),
            );
            setMenuBase({
              id: hitItem.id,
              from: hitItem.from,
              to: hitItem.to,
              maxEnd: neighborMaxEnd(
                hitItem.from,
                hitItem.to,
                others,
                Math.max(DURATION, hitItem.to + 30),
              ),
              factor: 1,
            });
          }}
        >
          <canvas
            ref={canvas}
            tabIndex={0}
            aria-label="Overlay layers: click to edit, drag to move, drag either edge to trim"
            className="focus-visible:ring-ring block w-full touch-none outline-none focus-visible:ring-2"
            onKeyDown={(e) => {
              if (!selected) return;
              if (e.key === "Delete" || e.key === "Backspace") {
                e.preventDefault();
                e.stopPropagation();
                void saveOpenFilm(doc.data.items.filter((it) => it.id !== selected)).catch((err) =>
                  say(err.message),
                );
              } else if (
                (e.key === "ArrowLeft" || e.key === "ArrowRight") &&
                !e.altKey &&
                !e.ctrlKey &&
                !e.metaKey &&
                !e.shiftKey
              ) {
                e.preventDefault();
                e.stopPropagation();
                const items = useOpenFilm.getState().doc.data.items;
                const item = items.find((it) => it.id === selected);
                if (!item) return;
                const delta = Math.max(-item.from, (e.key === "ArrowLeft" ? -1 : 1) / FPS);
                if (delta)
                  void saveOpenFilm(
                    items.map((it) =>
                      it === item ? { ...it, from: it.from + delta, to: it.to + delta } : it,
                    ),
                  ).catch((err) => say(err.message));
              }
            }}
          />
        </ContextMenuTrigger>
        <ContextMenuContent className="min-w-60">
          {!menuBase || !activeItem ? (
            <ContextMenuGroup>
              <ContextMenuLabel>No overlay here</ContextMenuLabel>
            </ContextMenuGroup>
          ) : (
            <>
              <ContextMenuGroup>
                <ContextMenuLabel>{activeItem.asset.split("/").pop() ?? activeItem.asset}</ContextMenuLabel>
              </ContextMenuGroup>
              <ContextSpeedSection
                key={activeItem.id}
                label="Block speed"
                value={menuBase.factor}
                durationPreview={{
                  from: menuBase.to - menuBase.from,
                  to: activeItem.to - activeItem.from,
                }}
                onCommit={commitOverlayFactor}
              />
              <ContextMenuSeparator />
              <ContextMenuItem
                onClick={() =>
                  void saveOpenFilm(doc.data.items.filter((it) => it.id !== activeItem.id)).catch(
                    (err) => say(err instanceof Error ? err.message : String(err)),
                  )
                }
              >
                Delete<ContextMenuShortcut>Del</ContextMenuShortcut>
              </ContextMenuItem>
            </>
          )}
        </ContextMenuContent>
      </ContextMenu>
    </div>
  );
}
