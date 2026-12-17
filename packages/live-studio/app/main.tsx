import "./core/boot";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

import { afterPaint } from "./core/afterPaint";
import { PHONE } from "./core/device";
import { onEvent, onHello } from "./core/events";
import { stored } from "./core/storage";
import { warmBootRequests } from "./core/warmup";

const root = document.getElementById("root")!;
let hasUnpersistedDocs = () => false;
const reloadWhenSafe = () => {
  if (!hasUnpersistedDocs()) location.reload();
};
const showFailure = (why: string, error: unknown) => {
  console.error("[live-studio fatal]", why, error);
  document.getElementById("studio-boot")?.remove();
  document.getElementById("studio-fatal-overlay")?.remove();
  const overlay = document.createElement("div");
  overlay.id = "studio-fatal-overlay";
  overlay.setAttribute("role", "alert");
  overlay.className =
    "fixed inset-0 z-50 flex flex-col gap-3 overflow-auto bg-alarm-bg p-4 font-mono text-sm text-foreground";
  const box = document.createElement("pre");
  box.className = "studio-start-error min-h-0 flex-1 overflow-auto whitespace-pre-wrap";
  box.textContent = `${why}\n\n${error instanceof Error ? (error.stack ?? error.message) : String(error)}`;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = "Reload";
  btn.className =
    "self-end rounded-md border border-border bg-background px-3 py-1.5 text-xs font-sans text-foreground";
  btn.addEventListener("click", () => location.reload());
  overlay.append(box, btn);
  document.body.append(overlay);
  for (const event of ["code", "edit"]) onEvent(event, reloadWhenSafe);
  onHello((current) => {
    if (!current) reloadWhenSafe();
  });
};

class StudioErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[live-studio boundary]", error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div
          role="alert"
          className="bg-alarm-bg text-foreground fixed inset-0 z-50 flex flex-col gap-3 overflow-auto p-4 font-mono text-sm"
        >
          <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap">
            {"The studio crashed. Reload the page; if it happens again, send the AI the text below.\n\n"}
            {this.state.error.stack ?? this.state.error.message}
          </pre>
          <button
            type="button"
            onClick={() => location.reload()}
            className="border-border bg-background text-foreground self-end rounded-md border px-3 py-1.5 font-sans text-xs"
          >
            Reload
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

try {
  warmBootRequests();
  const bootModules = Promise.all([
    PHONE ? import("./PhoneApp") : import("./App"),
    import("./core/doc"),
  ]);
  await afterPaint();
  const [{ App }, docs] = await bootModules;
  hasUnpersistedDocs = docs.hasUnpersistedDocs;
  window.addEventListener("beforeunload", docs.warnBeforeLeaving);
  stored.remove("pageTries", sessionStorage);
  createRoot(root, {
    onUncaughtError: (e) =>
      showFailure(
        "The studio crashed. Reload the page; if it happens again, send the AI the text below.",
        e,
      ),
  }).render(
    <StudioErrorBoundary>
      <App />
    </StudioErrorBoundary>,
  );
} catch (e) {
  const notDownloaded =
    e instanceof Error &&
    /dynamically imported module|Importing a module script failed|Unable to preload CSS/.test(
      e.message,
    );
  const tries = Number(stored.get("pageTries", sessionStorage)) || 0;
  let recovered = false;
  if (notDownloaded && tries < 2 && stored.set("pageTries", String(tries + 1), sessionStorage)) {
    try {
      recovered = (await fetch("/api/edit.json", { cache: "no-store" })).ok;
    } catch {
      recovered = false;
    }
  }
  if (recovered) location.reload();
  else
    showFailure(
      notDownloaded
        ? "Couldn't load the studio. Check your connection, then reload."
        : "The film failed to load. The page reloads once it's fixed.",
      e,
    );
}
