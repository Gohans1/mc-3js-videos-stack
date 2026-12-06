import { S } from "../core/state";

export type ClientRect = { x0: number; x1: number; y0: number; y1: number };
export const isSelectionModifier = (e: Pick<PointerEvent, "shiftKey" | "ctrlKey" | "metaKey">) =>
  e.shiftKey || e.ctrlKey || e.metaKey;
export const canGrabPlayhead = (add: boolean, onHead: boolean) => !add && onHead;
export const boxPick = {
  pick: (_r: ClientRect, _base: unknown) => {},
  picked: (): unknown => null,
  none: (): unknown => null,
  done: () => {},
  clear: () => {},
  seek: (_x: number) => {},
};

type BoxState = {
  x: number;
  y: number;
  base: unknown;
  moved: boolean;
  add: boolean;
  scroller: HTMLElement;
  rect: DOMRect | null;
  scrollHeight: number;
  scrollTop: number;
  rects: WeakMap<Element, DOMRect>;
  cleanup: () => void;
};

let box: BoxState | null = null;
const scroller = () => S.el.rowbox.parentElement!;

export const boxRect = (el: Element): DOMRect => {
  if (!box) return el.getBoundingClientRect();
  let r = box.rects.get(el);
  if (!r) {
    r = el.getBoundingClientRect();
    box.rects.set(el, r);
  }
  return r;
};

export const boxStart = (e: PointerEvent, add: boolean) => {
  box?.cleanup();
  const s = scroller(),
    r = s.getBoundingClientRect();
  const state: BoxState = {
    x: e.clientX - r.left,
    y: e.clientY - r.top + s.scrollTop,
    base: add ? boxPick.picked() : boxPick.none(),
    moved: false,
    add,
    scroller: s,
    rect: r,
    scrollHeight: s.scrollHeight,
    scrollTop: s.scrollTop,
    rects: new WeakMap(),
    cleanup: () => {},
  };
  const onScroll = () => {
    state.scrollTop = s.scrollTop;
    state.rects = new WeakMap();
  };
  const onResize = () => {
    state.rect = null;
    state.scrollHeight = -1;
    state.rects = new WeakMap();
  };
  const hasScrollListener = typeof s.addEventListener === "function";
  const hasWindow = typeof window !== "undefined";
  if (hasScrollListener) s.addEventListener("scroll", onScroll, { passive: true });
  if (hasWindow) window.addEventListener("resize", onResize, { passive: true });
  state.cleanup = () => {
    if (hasScrollListener) s.removeEventListener("scroll", onScroll);
    if (hasWindow) window.removeEventListener("resize", onResize);
  };
  box = state;
};
export const boxOn = () => box !== null;

export const boxMove = (e: PointerEvent) => {
  if (!box) return false;
  const s = box.scroller;
  let r = box.rect;
  if (!r) {
    r = s.getBoundingClientRect();
    box.rect = r;
    box.scrollHeight = s.scrollHeight;
  }
  let scrollTop = box.scrollTop;
  if (e.clientY > r.bottom - 18) {
    const prev = s.scrollTop;
    s.scrollTop = prev + 10;
    scrollTop = s.scrollTop;
    if (scrollTop !== prev) {
      box.scrollTop = scrollTop;
      box.rects = new WeakMap();
    }
  } else if (e.clientY < r.top + 18) {
    const prev = s.scrollTop;
    s.scrollTop = prev - 10;
    scrollTop = s.scrollTop;
    if (scrollTop !== prev) {
      box.scrollTop = scrollTop;
      box.rects = new WeakMap();
    }
  }
  const scrollHeight = box.scrollHeight >= 0 ? box.scrollHeight : (box.scrollHeight = s.scrollHeight);
  const x = Math.max(0, Math.min(r.width, e.clientX - r.left)),
    y = Math.max(0, Math.min(scrollHeight, e.clientY - r.top + scrollTop));
  if (!box.moved && Math.hypot(x - box.x, y - box.y) < 4) return false;
  box.moved = true;
  const x0 = Math.min(box.x, x),
    x1 = Math.max(box.x, x),
    y0 = Math.min(box.y, y),
    y1 = Math.max(box.y, y);
  const top = r.top - scrollTop;
  boxPick.pick({ x0: r.left + x0, x1: r.left + x1, y0: top + y0, y1: top + y1 }, box.base);
  Object.assign(S.el.rowbox.style, {
    display: "block",
    left: `${x0}px`,
    top: `${y0}px`,
    width: `${x1 - x0}px`,
    height: `${y1 - y0}px`,
  });
  return true;
};

export const boxEnd = (e?: PointerEvent) => {
  const b = box;
  box = null;
  b?.cleanup();
  S.el.rowbox.style.display = "";
  if (b?.moved) {
    boxPick.done();
    return true;
  }
  if (b && e?.type === "pointerup" && !b.add) {
    boxPick.clear();
    boxPick.seek(e.clientX);
  }
  return false;
};
