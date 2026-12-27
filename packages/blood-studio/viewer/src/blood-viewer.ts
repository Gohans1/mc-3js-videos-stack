
import { LOOK } from "./look";
import { parseCommand, type ViewerCommand, type Theme, type ViewerEvent, type ViewerStats } from "./messages";
import { KINDS } from "./registry";
import { createSession, type Surfaces, ViewerError } from "./session";
import type { Stage } from "./stage";
import { createToolbar } from "./toolbar";
import { createTransport } from "./transport";

export type * from "./messages";

export interface ViewerOptions {
  apiBase?: string;
  transport?: boolean;
  /** Offer to fill the screen; not inside a WebView2, whose window would not follow. */
  canFill?: boolean;
  onEvent(event: ViewerEvent): void;
}

export interface Viewer {
  send(command: ViewerCommand): void;
  dispose(): void;
}

/** Going back to a 3D item within this time does not start 3D again. */
const RETURN_WITHIN_MS = 10_000;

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
  const words = document.createElement("div");
  const copy = document.createElement("button");
  copy.type = "button";
  copy.style.cssText =
    "margin-top:12px;padding:6px 12px;border:1px solid currentColor;border-radius:8px;background:none;color:inherit;font:inherit;opacity:.8;cursor:pointer;pointer-events:auto";
  notice.setAttribute("role", "status");
  notice.style.cssText =
    "position:absolute;inset:0;display:none;place-content:center;justify-items:center;padding:24px;text-align:center;font:14px/1.6 system-ui,sans-serif;white-space:pre-line;overflow-wrap:anywhere;pointer-events:none;overflow:auto";
  notice.append(words, copy);
  const still = (css: string) => {
    const image = document.createElement("img");
    image.alt = "";
    image.decoding = "async";
    image.style.cssText = `position:absolute;inset:0;width:100%;height:100%;display:none;pointer-events:none;${css}`;
    return image;
  };
  // The same picture, blurred, fills what the picture's own shape leaves empty.
  const surround = still("object-fit:cover;filter:blur(28px);transform:scale(1.2)");
  const poster = still("object-fit:contain");
  root.append(host, surround, poster, notice);
  let stage: Stage | null = null;
  let own = false;
  let visible = true;
  let theme: Theme = "dark";

  let leaving = 0;
  const releaseStage = () => {
    window.clearTimeout(leaving);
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
          const reason = "The graphics card stopped answering.\nWaiting for it to come back.";
          surfaces.notice(reason);
          onEvent({ type: "error", uid: "", reason });
        },
        restored: () => surfaces.notice(null),
      });
    } catch (error) {
      throw new ViewerError("This computer could not start 3D graphics.\nClose other heavy programs and open the item again.", { cause: error });
    }
    stage.setTheme(theme);
    return stage;
  };

  const rest = () => {
    if (!stage) return;
    stage.reset();
    stage.setActive(false);
    stage.renderer.domElement.style.display = "none";
    window.clearTimeout(leaving);
    leaving = window.setTimeout(releaseStage, RETURN_WITHIN_MS);
  };

  const surfaces: Surfaces = {
    rest,
    async prepare(name, signal) {
      own = name === "own";
      if (name === "stage") {
        const current = await ensureStage(signal);
        window.clearTimeout(leaving);
        current.renderer.domElement.style.display = "block";
        current.reset();
        current.setActive(visible);
        return { host, stage: current };
      }
      if (name === "own") releaseStage();
      else rest();
      return { host, stage: null };
    },
    setTheme(next) {
      theme = next;
      root.style.background = (theme === "dark" ? LOOK : LOOK.light).backdrop;
      notice.style.color = (theme === "dark" ? LOOK : LOOK.light).ink;
      stage?.setTheme(theme);
    },
    setVisible(next) {
      visible = next;
      stage?.setActive(next && stage.renderer.domElement.style.display !== "none");
    },
    notice(text, details) {
      words.textContent = text ?? "";
      copy.textContent = "Copy details";
      copy.style.display = details ? "block" : "none";
      copy.onclick = async () => {
        copy.textContent = await navigator.clipboard.writeText(details ?? "").then(
          () => "Copied",
          () => "Not copied: allow the clipboard",
        );
      };
      notice.style.display = text ? "grid" : "none";
      host.style.visibility = text ? "hidden" : "visible";
    },
    poster(url) {
      for (const image of [surround, poster]) {
        if (url) image.src = url;
        else image.removeAttribute("src");
        image.style.display = url ? "block" : "none";
      }
      notice.style.alignContent = url ? "end" : "center";
      notice.style.textShadow = url ? "0 1px 3px #000,0 0 8px #000" : "none";
    },
    stats: () => (stage ? stage.stats() : { ...NO_STATS, contexts: own && host.childElementCount > 0 ? 1 : 0 }),
    dispose() {
      releaseStage();
      host.remove();
      surround.remove();
      poster.remove();
      notice.remove();
    },
  };
  surfaces.setTheme("dark");
  return surfaces;
}

export function createViewer(element: HTMLElement, options: ViewerOptions): Viewer {
  if (getComputedStyle(element).position === "static") element.style.position = "relative";
  element.style.overflow = "hidden";
  const emit = (event: ViewerEvent) => {
    transport?.hear(event);
    toolbar?.hear(event);
    options.onEvent(event);
  };
  const session = createSession({ kinds: KINDS, surfaces: surfacesIn(element, emit), apiBase: options.apiBase ?? "", emit });
  const transport = options.transport === false ? null : createTransport(element, (command) => session.send(command));

  const toolbar = options.transport === false ? null : createToolbar(element, (command) => session.send(command), options.canFill ?? true);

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
        return;
      }
      if (command.type === "show") {
        transport?.hide();
        toolbar?.hide();
      }
      session.send(command);
    },
    dispose() {
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
      for (const type of owned) element.removeEventListener(type, keep);
      transport?.dispose();
      toolbar?.dispose();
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
  const viewer = createViewer(element, { apiBase, canFill: false, onEvent: post });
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
