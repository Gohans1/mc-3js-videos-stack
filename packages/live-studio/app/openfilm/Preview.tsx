import { makeOpenFilmLayers } from "film-stage/openfilm";
import { makeTransitions } from "film-stage/transitions";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import * as THREE from "three";

import type { Recipe } from "./state";

export function OpenFilmPreview({
  recipe,
  props,
}: {
  recipe: Recipe;
  props: Record<string, unknown>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const paint = useRef<((t: number) => void) | null>(null);
  const [progress, setProgress] = useState(0.4);
  const [errorState, setErrorState] = useState<{ recipe: Recipe; message: string } | null>(null);
  const error = errorState?.recipe === recipe ? errorState.message : "";
  const progressRef = useRef(0.4);
  const propsRef = useRef(props);
  const lastPaintedPropsRef = useRef<Record<string, unknown> | null>(null);
  useLayoutEffect(() => {
    propsRef.current = props;
  }, [props]);
  useEffect(() => {
    const container = host.current;
    if (!container || ["look", "group"].includes(recipe.render)) {
      return;
    }
    const el = document.createElement("canvas");
    el.setAttribute("aria-label", `${recipe.title} preview in Three.js`);
    el.className = "block size-full";
    container.replaceChildren(el);
    type PreviewLoopState =
      | { kind: "idle" }
      | { kind: "running"; queued: number | null }
      | { kind: "disposed" };
    let loop: PreviewLoopState = { kind: "idle" };
    let renderer: THREE.WebGLRenderer | undefined;
    let layers: ReturnType<typeof makeOpenFilmLayers> | undefined;
    let transition: ReturnType<typeof makeTransitions> | undefined;
    let glReleased = false;
    const releaseGl = (options?: { contextAlreadyLost?: boolean }) => {
      if (glReleased) return;
      glReleased = true;
      const activeLayers = layers;
      const activeTransition = transition;
      const activeRenderer = renderer;
      layers = undefined;
      transition = undefined;
      renderer = undefined;
      try {
        activeLayers?.dispose();
      } catch {}
      try {
        activeTransition?.disposeTransitions();
      } catch {}
      if (activeRenderer) {
        let alreadyLost = options?.contextAlreadyLost === true;
        if (!alreadyLost) {
          try {
            alreadyLost = Boolean(activeRenderer.getContext?.()?.isContextLost?.());
          } catch {}
        }
        try {
          activeRenderer.dispose();
        } catch {}
        if (!alreadyLost) {
          try {
            activeRenderer.forceContextLoss();
          } catch {}
        }
      }
    };
    try {
      renderer = new THREE.WebGLRenderer({
        canvas: el,
        preserveDrawingBuffer: true,
      });
      renderer.setSize(320, 180, false);
      layers = makeOpenFilmLayers(renderer, [recipe]);
      transition = makeTransitions(
        renderer,
        (_t, shot = 0) => {
          if (!renderer || glReleased) return;
          renderer.setClearColor(shot ? 0x2966ac : 0xb98035);
          renderer.clear();
        },
        () => [
          { t: 0 },
          { t: 1, transition: { fx: `of:${recipe.id}`, len: 1, props: propsRef.current } },
        ],
        () => 2,
        { on: false },
      );
    } catch (e) {
      let unmounted = false;
      const message =
        e instanceof Error && e.message ? e.message : "Could not open OpenFilm preview.";
      loop = { kind: "disposed" };
      paint.current = null;
      releaseGl();
      el.remove();
      queueMicrotask(() => {
        if (!unmounted) setErrorState({ recipe, message });
      });
      return () => {
        unmounted = true;
      };
    }
    const onContextLost = (event: Event) => {
      if (loop.kind === "disposed" || glReleased) return;
      event.preventDefault();
      loop = { kind: "disposed" };
      paint.current = null;
      releaseGl({ contextAlreadyLost: true });
      setErrorState({ recipe, message: "OpenFilm preview lost its graphics context." });
    };
    el.addEventListener("webglcontextlost", onContextLost);
    const currentLoop = () => loop;
    const renderFrame = async (p: number) => {
      if (currentLoop().kind === "disposed" || glReleased) return;
      const activeRenderer = renderer;
      const activeLayers = layers;
      const activeTransition = transition;
      if (!activeRenderer || !activeLayers || !activeTransition) return;
      if (recipe.cat === "transition") {
        await activeTransition.prepareFrame(0.5 + p * 0.999);
        if (currentLoop().kind === "disposed" || glReleased) return;
        activeTransition(0.5 + p * 0.999);
      } else {
        activeRenderer.setClearColor(0x30343c);
        activeRenderer.clear();
        const duration = (recipe.durationMs ?? 3000) / 1000;
        await activeLayers.render(
          [{ id: "preview", asset: recipe.id, from: 0, to: duration, ...propsRef.current }],
          Math.min(p, 0.999999) * duration,
        );
        if (currentLoop().kind === "disposed" || glReleased) return;
      }
    };
    const startLoop = (initial: number) => {
      loop = { kind: "running", queued: initial };
      void (async () => {
        try {
          while (true) {
            const state = currentLoop();
            if (state.kind !== "running" || state.queued === null || glReleased) break;
            const p = state.queued;
            state.queued = null;
            await renderFrame(p);
            if (currentLoop().kind !== "disposed" && !glReleased) {
              setErrorState((cur) => (cur?.recipe === recipe ? null : cur));
            }
          }
        } catch (e) {
          if (currentLoop().kind !== "disposed" && !glReleased) {
            setErrorState({
              recipe,
              message: e instanceof Error && e.message ? e.message : String(e),
            });
          }
        } finally {
          const state = currentLoop();
          if (state.kind === "running" && !glReleased) {
            const nextQueued = state.queued;
            loop = { kind: "idle" };
            if (nextQueued !== null) startLoop(nextQueued);
          }
        }
      })();
    };
    paint.current = (p) => {
      if (loop.kind === "disposed" || glReleased) return;
      if (loop.kind === "running") {
        loop.queued = p;
        return;
      }
      startLoop(p);
    };
    lastPaintedPropsRef.current = propsRef.current;
    paint.current(progressRef.current);
    return () => {
      loop = { kind: "disposed" };
      paint.current = null;
      el.removeEventListener("webglcontextlost", onContextLost);
      releaseGl();
      el.remove();
    };
  }, [recipe]);
  useEffect(() => {
    if (lastPaintedPropsRef.current === props) return;
    lastPaintedPropsRef.current = props;
    if (!paint.current) return;
    paint.current(progressRef.current);
  }, [props]);
  return (
    <figure className="space-y-2">
      {recipe.render === "look" ? (
        <img
          alt={`${recipe.title} color sample`}
          className="max-h-44 w-full object-contain"
          src={`/_openfilm/library/${recipe.sample}`}
        />
      ) : recipe.render === "group" ? (
        <video
          aria-label={`${recipe.title} template preview`}
          className="max-h-44 w-full"
          src={`/_openfilm/library/${recipe.id}/preview.mp4`}
          controls
          muted
          preload="metadata"
        />
      ) : (
        <>
          <div
            ref={host}
            className="bg-picture aspect-video w-full overflow-hidden rounded"
          />
          <label className="text-muted-foreground flex items-center gap-2 text-xs">
            Preview time
            <input
              className="min-w-0 flex-1"
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={progress}
              onChange={(e) => {
                const value = Number(e.target.value);
                progressRef.current = value;
                setProgress(value);
                paint.current?.(value);
              }}
            />
          </label>
        </>
      )}
      {error && (
        <figcaption role="alert" className="text-destructive text-xs">
          {error}
        </figcaption>
      )}
    </figure>
  );
}
