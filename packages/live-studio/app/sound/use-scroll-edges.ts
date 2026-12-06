import "./scroll-edges.css";
import { type RefObject, useEffect, useState } from "react";

export interface HorizontalScrollEdges {
  canLeft: boolean;
  canRight: boolean;
}

const EDGE_THRESHOLD_PX = 2;

export function useHorizontalScrollEdges(
  ref: RefObject<HTMLElement | null>,
  depsKey: string | number,
): HorizontalScrollEdges {
  const [edges, setEdges] = useState<HorizontalScrollEdges>({ canLeft: false, canRight: false });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const sync = () => {
      if (el.clientWidth <= 0) return;
      const max = el.scrollWidth - el.clientWidth;
      let canLeft = false;
      let canRight = false;
      if (max > EDGE_THRESHOLD_PX) {
        const isRtl =
          el.closest("[dir]")?.getAttribute("dir") === "rtl" ||
          document.documentElement.dir === "rtl";
        const position = el.scrollLeft + (isRtl ? max : 0);
        canLeft = position > EDGE_THRESHOLD_PX;
        canRight = position < max - EDGE_THRESHOLD_PX;
      }
      setEdges((prev) =>
        prev.canLeft === canLeft && prev.canRight === canRight ? prev : { canLeft, canRight },
      );
    };
    const rafId = typeof requestAnimationFrame === "function" ? requestAnimationFrame(sync) : 0;
    if (!rafId) sync();
    el.addEventListener("scroll", sync, { passive: true });
    if (typeof ResizeObserver === "undefined") {
      return () => {
        if (rafId) cancelAnimationFrame(rafId);
        el.removeEventListener("scroll", sync);
      };
    }
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      el.removeEventListener("scroll", sync);
      ro.disconnect();
    };
  }, [ref, depsKey]);

  return edges;
}

export function scrollEdgeMaskProps(edges: HorizontalScrollEdges): {
  "data-edge-left"?: "true";
  "data-edge-right"?: "true";
} {
  return {
    "data-edge-left": edges.canLeft ? "true" : undefined,
    "data-edge-right": edges.canRight ? "true" : undefined,
  };
}

export function scrollHorizontalRail(el: HTMLElement | null, direction: -1 | 1): void {
  if (!el) return;
  const step = Math.max(120, Math.round(el.clientWidth * 0.65));
  const reduced =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollBy({
    left: direction * step,
    behavior: reduced ? "auto" : "smooth",
  });
}
