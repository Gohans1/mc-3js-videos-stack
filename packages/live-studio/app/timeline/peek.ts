import { S } from "../core/state";
import { get, say, setPref } from "../core/store";
import { AUDIO_TIME_STEP } from "../core/time";
import { resumeAudio } from "../sound/clock";
import { skimSound } from "../sound/skim";
import { studioPlaybackEnd } from "../sound/sound";
import { fineTimelineZoom, getCachedRect, timeAt, timelineCursorTime } from "./timeline";

let peek: { t: number; at: number } | null = null;

const allowed = () => {
  const s = get();
  return (
    s.previewAxis &&
    !S.playing &&
    !S.dragging &&
    !s.free &&
    s.composeState.status === "closed" &&
    !s.ink
  );
};
export const peekTime = () => {
  if (peek && (peek.at !== S.t || !allowed())) end();
  return peek?.t ?? null;
};
const end = () => {
  if (!peek) return;
  peek = null;
  S.el.peek.hidden = true;
  S.dirty = true;
};

export const togglePreviewAxis = () => {
  const on = !get().previewAxis;
  setPref("previewAxis", on);
  if (!on) end();
  say(on ? "Preview axis on: point at the timeline to see that frame" : "Preview axis off");
};
export const togglePreviewAudio = () => {
  const on = !get().previewAudio;
  setPref("previewAudio", on);
  if (on) {
    resumeAudio();
    if (!get().previewAxis) setPref("previewAxis", true);
  }
  say(
    on
      ? "Preview axis with sound: point at the timeline to hear that moment (Shift+S for picture only)"
      : "Preview axis: picture only",
  );
};

export const attachPreviewAxis = () => {
  const { timeline, ruler, detail, camrow, textrow, keyrows, lanes, peek: line } = S.el;
  const rows = [ruler, camrow, textrow, detail, keyrows, lanes];
  const scroller = detail.closest<HTMLElement>("[data-tracks-scroll]")!;
  timeline.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" || e.buttons || !allowed()) return end();
    const target = e.target as Element | null;
    let c: Element | null =
      rows.find((r) => r === e.target) ??
      (target instanceof HTMLCanvasElement && target.hasAttribute("data-timeline-row")
        ? target
        : null);
    if (!c) {
      const dr = getCachedRect(detail);
      if (
        !!target &&
        scroller.contains(target) &&
        !target.closest("button, input, canvas, [role=separator]") &&
        dr.width > 0 &&
        e.clientX >= dr.left &&
        e.clientX <= dr.right
      ) {
        c = detail;
      }
    }
    if (!c) return end();
    const r = getCachedRect(c),
      x = Math.max(0, Math.min(r.width, e.clientX - r.left));
    const fine = fineTimelineZoom();
    const endInset = fine ? AUDIO_TIME_STEP : 0.01;
    const t = Math.max(
      0,
      Math.min(studioPlaybackEnd() - endInset, timelineCursorTime(timeAt(x, r.width), fine)),
    );
    const box = getCachedRect(timeline),
      top = getCachedRect(ruler).top;
    line.style.top = `${top - box.top}px`;
    line.style.height = `${getCachedRect(scroller).bottom - top}px`;
    line.style.translate = `${r.left + x - box.left}px`;
    line.hidden = false;
    if (peek?.t !== t) {
      peek = { t, at: S.t };
      S.dirty = true;
      skimSound(t);
    }
  });
  timeline.addEventListener("pointerleave", end);
  timeline.addEventListener("pointerdown", end, { capture: true });
  scroller.addEventListener("scroll", end, { passive: true });
  timeline.addEventListener("wheel", end, { passive: true });
};
