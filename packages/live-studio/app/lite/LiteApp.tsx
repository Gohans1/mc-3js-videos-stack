import {
  type CSSProperties,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { showUndo, toast, Toaster } from "@/components/ui/toast";

import { Splitter, useStoredSize } from "../components/Splitter";
import { withFeedbackShortcut } from "../notes/feedback.ts";
import { focusNoteCard } from "../notes/stage-review.ts";
import { ComposeDock } from "./ComposeDock.tsx";
import { bindLiteHotkeys } from "./hotkeys.ts";
import { noteState } from "./model.ts";
import { jumpToNote } from "./NoteCardParts.tsx";
import { NoteList, NoteReviewDialog } from "./NoteList.tsx";
import { playback } from "./playback.ts";
import { ScrubBar } from "./ScrubBar.tsx";
import {
  lite,
  liteComposeOf,
  liteFeedbackOf,
  liteInkToolOf,
  liteNoteSavingOf,
  liteVideoPathOf,
  liteVideoReadyOf,
  useLite,
} from "./store.ts";
import { VideoBar } from "./VideoBar.tsx";
import { VideoStage } from "./VideoStage.tsx";

const NOTES_BREAKPOINT = 896;
const NOTES_MIN_WIDTH = 300;
const NOTES_DEFAULT_WIDTH = 368;

const subscribeWidth = (changed: () => void) => {
  window.addEventListener("resize", changed);
  return () => window.removeEventListener("resize", changed);
};
const viewportWidth = () => window.innerWidth;

function LiteNotesPanel({ width }: { width: number }) {
  const wide = width >= NOTES_BREAKPOINT;
  const compose = useLite(liteComposeOf);
  const pinned = Boolean(compose?.pin);
  const composing = Boolean(compose && !pinned);
  const [storedWidth, setWidth] = useStoredSize("studio.lite.notesWidth");
  const panel = useRef<HTMLElement>(null);
  const maxWidth = Math.min(720, Math.floor(width * 0.44));
  const panelWidth = Math.min(
    maxWidth,
    Math.max(NOTES_MIN_WIDTH, storedWidth ?? NOTES_DEFAULT_WIDTH),
  );

  return (
    <aside
      ref={panel}
      id="lite-notes-panel"
      aria-label="Feedback panel"
      hidden={!wide && !composing}
      style={wide ? ({ "--lite-notes-width": `${panelWidth}px` } as CSSProperties) : undefined}
      className={
        wide
          ? "border-border/80 relative flex min-h-0 w-(--lite-notes-width) shrink-0 flex-col border-r"
          : composing
            ? "bg-card absolute inset-x-0 bottom-0 z-30 mx-auto flex max-h-[75%] w-full max-w-lg flex-col overflow-hidden shadow-xl"
            : undefined
      }
    >
      {wide && (
        <>
          <div className="flex min-h-0 flex-1 flex-col contain-size">
            <NoteList />
          </div>
          <Splitter
            label="Notes panel width"
            controls="lite-notes-panel"
            across={false}
            before
            fold={false}
            resizeOnRelease
            size={panelWidth}
            measure={() => panel.current?.offsetWidth ?? panelWidth}
            min={() => NOTES_MIN_WIDTH}
            max={() => maxWidth}
            set={setWidth}
          />
        </>
      )}
      {!pinned && <ComposeDock />}
    </aside>
  );
}

export function LiteApp() {
  const filmName = useLite((s) => s.film.name);
  const statusPill = useLite((s) => s.statusPill);
  const width = useSyncExternalStore(subscribeWidth, viewportWidth);
  const wide = width >= NOTES_BREAKPOINT;
  const [stageReviewId, setStageReviewId] = useState<string | null>(null);
  const openStageReview = useCallback((id: string) => {
    if (viewportWidth() >= NOTES_BREAKPOINT) focusNoteCard(id);
    else setStageReviewId(id);
  }, []);

  useEffect(() => {
    lite.setNoticeHandler((notice) => {
      if (notice.undo) {
        showUndo(notice.title, notice.undo);
      } else {
        toast.add({
          title: notice.title,
          description: notice.description,
          type: notice.type,
        });
      }
    });
    lite.setSeekHandler((t, clipChanged) => {
      playback.pause();
      if (clipChanged) playback.seekAfterClipChange(t);
      else playback.seek(t);
    });
    void lite.init();

    const unbindHotkeys = bindLiteHotkeys({
      togglePlay: () => {
        if (liteVideoReadyOf(lite.store.getState())) playback.togglePlay();
      },
      step: (dt) => {
        if (!liteVideoReadyOf(lite.store.getState())) return;
        playback.pause();
        playback.seek(playback.t + dt);
      },
      seekBy: (dt) => {
        if (!liteVideoReadyOf(lite.store.getState())) return;
        playback.seek(playback.t + dt);
      },
      seekStart: () => {
        if (!liteVideoReadyOf(lite.store.getState())) return;
        playback.seekLocal(0);
      },
      seekEnd: () => {
        if (!liteVideoReadyOf(lite.store.getState())) return;
        playback.seekLocal(playback.duration);
      },
      toggleMute: () => {
        lite.setMuted(!lite.store.getState().muted);
      },
      openNewNote: () => {
        const s = lite.store.getState();
        if (
          !liteVideoPathOf(s) ||
          s.composeState.status === "create-saving" ||
          s.composeState.status === "edit"
        ) {
          return;
        }
        const wasPlaying = playback.isPlaying;
        if (wasPlaying) playback.pause();
        lite.openCreateNote(null, playback.t, wasPlaying, { autoFocus: true });
      },
      applyFeedbackShortcut: (key, repeat) => {
        const state = lite.store.getState();
        if (state.composeState.status !== "create-editing") return false;
        if (!repeat)
          lite.setFeedback(
            withFeedbackShortcut(
              liteFeedbackOf(state),
              key,
              state.composeState.compose.compareVideo?.category,
            ),
          );
        return true;
      },
      toggleDraw: () => {
        const s = lite.store.getState();
        if (
          !liteVideoPathOf(s) ||
          s.composeState.status === "create-saving" ||
          s.composeState.status === "edit"
        ) {
          return;
        }
        if (liteInkToolOf(s)) {
          lite.setInkTool(null);
          return;
        }
        const wasPlaying = playback.isPlaying;
        if (wasPlaying) playback.pause();
        if (s.composeState.status === "closed") {
          lite.openCreateNote(null, playback.t, wasPlaying, { autoFocus: false });
        }
        lite.setInkTool("pen");
      },
      refresh: () => {
        if (!lite.store.getState().refreshing) void lite.refreshAll();
      },
      jumpNote: (dir) => {
        const s = lite.store.getState();
        if (liteNoteSavingOf(s)) return;
        const list = s.notes
          .filter((n) => noteState(n) !== "done")
          .toSorted((a, b) => a.t - b.t || a.id.localeCompare(b.id));
        if (!list.length) return;
        const now = playback.t;
        const target =
          dir === 1
            ? (list.find((n) => n.t > now + 0.05) ?? list[0]!)
            : (list.findLast((n) => n.t < now - 0.05) ?? list.at(-1)!);
        jumpToNote(target, false);
      },
      hasCompose: () => lite.store.getState().composeState.status !== "closed",
      cancelCompose: () => {
        const resume = lite.cancelCompose();
        if (resume) playback.play();
      },
      hasInkTool: () => liteInkToolOf(lite.store.getState()) !== null,
      stopDraw: () => lite.setInkTool(null),
      canUndoInk: () => {
        const cs = lite.store.getState().composeState;
        return cs.status === "create-editing" && cs.inkMarks.length > 0;
      },
      undoInk: () => {
        lite.undoInk();
      },
      returnFromNote: lite.returnFromNote,
    });

    const onOnline = () => void lite.flushNotes();
    const onVisible = () => {
      if (!document.hidden) void lite.flushNotes();
    };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      unbindHotkeys();
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
      lite.dispose();
    };
  }, []);

  useEffect(() => {
    const sync = () => {
      if (!document.hidden && navigator.onLine) void lite.syncNotes();
    };
    let es: EventSource | null = null;
    let fallbackInterval = 0;
    if (typeof EventSource !== "undefined") {
      es = new EventSource("/api/events");
      es.addEventListener("notes", sync);
    } else {
      fallbackInterval = window.setInterval(sync, 3000);
    }
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("online", sync);
    return () => {
      es?.close();
      if (fallbackInterval) window.clearInterval(fallbackInterval);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("online", sync);
    };
  }, []);

  useEffect(() => {
    document.title = filmName ? `${filmName} · Studio Lite` : "Studio Lite";
  }, [filmName]);

  return (
    <Toaster
      limit={2}
      viewportClassName="inset-x-2 top-11 bottom-auto mx-auto max-w-md [&_[data-slot=toast]]:top-0 [&_[data-slot=toast]]:bottom-auto [&_[data-slot=toast]]:origin-top"
    >
      {statusPill && (
        <div
          role="status"
          aria-live="polite"
          data-lite-status-pill
          className="bg-scrim-strong text-foreground border-hairline-strong pointer-events-none fixed top-11 left-1/2 z-40 max-w-[min(calc(100vw-1rem),28rem)] -translate-x-1/2 truncate rounded-full border px-3 py-1 text-xs font-medium shadow-md backdrop-blur-md"
        >
          {statusPill}
        </div>
      )}
      <div
        data-lite-viewport
        className="bg-background safe-sides phone-h relative flex overflow-hidden text-sm"
      >
        <LiteNotesPanel width={width} />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <VideoBar showNoteButton={width < NOTES_BREAKPOINT} />
          <VideoStage onReviewNote={openStageReview} />
          {!wide && <NoteReviewDialog id={stageReviewId} close={() => setStageReviewId(null)} />}
          <ScrubBar />
        </div>
      </div>
    </Toaster>
  );
}
