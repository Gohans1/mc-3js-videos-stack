import { S } from "../core/state";
import { getCachedRect, view } from "./timeline";

export const snapLine = (t: number | null) => {
  const { snap: line, timeline, ruler, detail } = S.el;
  const rows = getCachedRect(detail),
    { a, v } = view(),
    x = t === null ? -1 : ((t - a) / v) * rows.width;
  if (t === null || !rows.width || x < 0 || x > rows.width) {
    line.hidden = true;
    return;
  }
  const box = getCachedRect(timeline),
    top = getCachedRect(ruler).top;
  const foot = getCachedRect(detail.closest<HTMLElement>("[data-tracks-scroll]")!).bottom;
  line.style.top = `${top - box.top}px`;
  line.style.height = `${foot - top}px`;
  line.style.translate = `${Math.round(rows.left + x - box.left)}px`;
  line.hidden = false;
};
