
import { parseCommand, type ViewerCommand, type Theme, type ViewerEvent, type ViewerStats } from "./messages";
import { KINDS } from "./registry";
import { createSession, type Surfaces, ViewerError } from "./session";
import type { Stage } from "./stage";

export type * from "./messages";

export interface ViewerOptions {
  apiBase?: string;
  onEvent(event: ViewerEvent): void;
}

export interface Viewer {
  send(command: ViewerCommand): void;
  dispose(): void;
}

const NO_STATS: ViewerStats = {
  geometries: 0,
  textures: 0,
  programs: 0,
  contexts: 0,
  frames: 0,
  pixelRatio: 1,
};

function surfacesIn(root: HTMLElement, onEvent: (event: ViewerEvent) => void): Surfaces {
  const host = document.createElement("div");
  host.style.cssText = "position:absolute;inset:0;overflow:hidden";
  const notice = document.createElement("div");
  notice.setAttribute("role", "status");
  notice.style.cssText =
    "position:absolute;inset:0;display:none;place-items:center;padding:24px;text-align:center;font:14px/1.5 system-ui,sans-serif;pointer-events:none;overflow:auto";
  root.append(host, notice);
  let stage: Stage | null = null;
  let own = false;
  let visible = true;
  let theme: Theme = "dark";

  const releaseStage = () => {
    stage?.release();
    stage = null;
  };

  const ensureStage = async (signal: AbortSignal) => {
    const { Stage } = await import("./stage");
    signal.throwIfAborted();
    if (stage) return stage;
    try {
      stage = new Stage(host, {
        lost: () => {
          const reason = "the graphics context was lost (the GPU reset or ran out of memory); waiting for it";
          surfaces.notice(reason);
          onEvent({ type: "error", uid: "", reason });
        },
        restored: () => surfaces.notice(null),
      });
    } catch (error) {
      throw new ViewerError(`this device cannot open WebGL: ${(error as Error).message}`);
    }
    stage.setTheme(theme);
    return stage;
  };

  const surfaces: Surfaces = {
    async prepare(name, signal) {
      own = name === "own";
      if (name === "stage") {
        const current = await ensureStage(signal);
        current.renderer.domElement.style.display = "block";
        current.reset();
        current.setActive(visible);
        return { host, stage: current };
      }
      if (name === "own") releaseStage();
      else if (stage) {
        stage.reset();
        stage.setActive(false);
        stage.renderer.domElement.style.display = "none";
      }
      return { host, stage: null };
    },
    setTheme(next) {
      theme = next;
      root.style.background = theme === "dark" ? "#1d1e22" : "#e6e7ea";
      notice.style.color = theme === "dark" ? "#d8d9de" : "#2b2d33";
      stage?.setTheme(theme);
    },
    setVisible(next) {
      visible = next;
      stage?.setActive(next && stage.renderer.domElement.style.display !== "none");
    },
    notice(text) {
      notice.textContent = text ?? "";
      notice.style.display = text ? "grid" : "none";
      host.style.visibility = text ? "hidden" : "visible";
    },
    stats: () => (stage ? stage.stats() : { ...NO_STATS, contexts: own && host.childElementCount > 0 ? 1 : 0 }),
    dispose() {
      releaseStage();
      host.remove();
      notice.remove();
    },
  };
  surfaces.setTheme("dark");
  return surfaces;
}

export function createViewer(element: HTMLElement, options: ViewerOptions): Viewer {
  if (getComputedStyle(element).position === "static") element.style.position = "relative";
  element.style.overflow = "hidden";
  const session = createSession({
    kinds: KINDS,
    surfaces: surfacesIn(element, options.onEvent),
    apiBase: options.apiBase ?? "",
    emit: options.onEvent,
  });

  const keep = (event: Event) => event.stopPropagation();
  const owned = ["pointerdown", "wheel"];
  for (const type of owned) element.addEventListener(type, keep);

  let inView = true;
  let wanted = true;
  let effective = true;
  const update = () => {
    const next = wanted && inView && !document.hidden;
    if (next === effective) return;
    effective = next;
    session.setActive(next);
  };
  const observer = new IntersectionObserver((entries) => {
    inView = entries.at(-1)!.isIntersecting;
    update();
  });
  observer.observe(element);
  document.addEventListener("visibilitychange", update);
  update();
  queueMicrotask(() => options.onEvent({ type: "ready" }));

  return {
    send(command) {
      if (command.type === "visible") {
        wanted = command.visible;
        update();
      } else session.send(command);
    },
    dispose() {
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
      for (const type of owned) element.removeEventListener(type, keep);
      session.dispose();
    },
  };
}

interface WebViewBridge {
  addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  postMessage(message: string): void;
}

export function connectWebView(element: HTMLElement, apiBase = ""): Viewer {
  const bridge = (window as unknown as { chrome?: { webview?: WebViewBridge } }).chrome?.webview;
  if (!bridge) throw new Error("this page is not inside a WebView2");
  const post = (event: ViewerEvent) => bridge.postMessage(JSON.stringify(event));
  const viewer = createViewer(element, { apiBase, onEvent: post });
  bridge.addEventListener("message", ({ data }) => {
    let command: ViewerCommand;
    try {
      command = parseCommand(data);
    } catch (error) {
      post({ type: "warning", uid: "", reason: (error as Error).message });
      return;
    }
    viewer.send(command);
  });
  return viewer;
}
