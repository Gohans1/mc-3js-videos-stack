
import type {
  ShowOptions,
  Theme,
  ViewerCommand,
  ViewerEvent,
  ViewerRecord,
  ViewerStats,
  ViewSnapshot,
} from "./messages";
import { NOT_RUNNING } from "./files";
import type { Stage } from "./stage";

/** Its message is for the person looking; `cause` is what a developer would want to copy. */
export class ViewerError extends Error {}

export type SurfaceName = "stage" | "own" | "dom";

export interface Surface {
  host: HTMLElement;
  stage: Stage | null;
}

export interface Surfaces {
  prepare(name: SurfaceName, signal: AbortSignal): Promise<Surface>;
  setTheme(theme: Theme): void;
  setVisible(visible: boolean): void;
  notice(text: string | null, details?: string): void;
  poster(url: string | null): void;
  /** Nothing is looked at that needs a graphics card: what holds one goes, unless somebody comes back soon. */
  rest(): void;
  stats(): ViewerStats;
  dispose(): void;
}

export type ViewCommand = Extract<
  ViewerCommand,
  { type: "motion" | "set" | "play" | "pause" | "seek" | "rate" | "loop" | "angle" | "reset" }
>;

export interface Capture {
  dataUrl: string;
  width: number;
  height: number;
}

export interface View {
  snapshot(): ViewSnapshot;
  command(command: ViewCommand): void | Promise<void>;
  setTheme(theme: Theme): void;
  setActive(active: boolean): void;
  capture(): Capture;
  dispose(): void;
}

export interface OpenContext {
  record: ViewerRecord;
  options: ShowOptions;
  theme: Theme;
  signal: AbortSignal;
  surface: Surface;
  apiBase: string;
  progress(stage: "download" | "prepare", loaded: number, total: number): void;
  warn(reason: string): void;
  changed(): void;
  ticked(time: number, playing: boolean): void;
  fail(reason: string): void;
}

export type Opener = (context: OpenContext) => Promise<View>;

export interface Kind {
  id: string;
  surface: SurfaceName;
  matches(record: ViewerRecord): boolean;
  load(): Promise<Opener>;
}

export interface SessionOptions {
  kinds: readonly Kind[];
  surfaces: Surfaces;
  apiBase: string;
  emit(event: ViewerEvent): void;
}

export interface Session {
  send(command: ViewerCommand): void;
  setActive(active: boolean): void;
  dispose(): void;
}

type Slot =
  | { at: "empty" }
  | { at: "loading"; uid: string; abort: AbortController; queued: ViewCommand[] }
  | { at: "shown"; uid: string; view: View; abort: AbortController }
  | { at: "failed"; uid: string };

const THROTTLE_MS = 100;

/** The file a loader did not find: three throws a message for a fetch and a bare event for a picture. */
function missingFile(error: unknown, message: string): string | null {
  const address = message.match(/fetch for "([^"]+)" responded with 404/)?.[1] ?? (error instanceof Event && error.target instanceof HTMLImageElement ? error.target.src : null);
  return address && decodeURIComponent(new URL(address, "http://localhost").pathname.slice(1));
}

interface Reason {
  text: string;
  details?: string;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** A part of the page that no longer loads: either the server is gone, or it serves a newer build. */
const isLostPart = (error: unknown) => /dynamically imported module|module script failed/i.test(messageOf(error));

function reasonOf(error: unknown): Reason {
  if (error instanceof ViewerError) return { text: error.message, details: error.cause === undefined ? undefined : messageOf(error.cause) };
  const details = messageOf(error);
  if (isLostPart(error)) return { text: "Blood Studio was updated while this page was open.\nReload the page to see this item.", details };
  const missing = missingFile(error, details);
  if (missing) return { text: "A file this item needs is not on this computer.", details: missing };
  return { text: "This item could not be shown.", details };
}

const isServed = (apiBase: string) =>
  fetch(`${apiBase}/`, { method: "HEAD", cache: "no-store" }).then(
    () => true,
    () => false,
  );

export function createSession({ kinds, surfaces, apiBase, emit }: SessionOptions): Session {
  let slot: Slot = { at: "empty" };
  let theme: Theme = "dark";
  let active = true;

  const emitState = () => {
    if (slot.at === "shown") emit({ type: "state", state: { uid: slot.uid, ...slot.view.snapshot() } });
  };

  const close = () => {
    const closing = slot;
    slot = { at: "empty" };
    if (closing.at === "loading") closing.abort.abort();
    if (closing.at === "shown") {
      closing.abort.abort();
      closing.view.dispose();
    }
    surfaces.notice(null);
    surfaces.poster(null);
  };

  const fail = (uid: string, { text, details }: Reason) => {
    emit({ type: "error", uid, reason: text });
    surfaces.notice(text, details);
  };

  const run = async (view: View, uid: string, command: ViewCommand) => {
    try {
      await view.command(command);
    } catch (error) {
      if ((error as Error)?.name !== "AbortError") emit({ type: "warning", uid, reason: reasonOf(error).text });
    }
    if (slot.at === "shown" && slot.view === view) emitState();
  };

  const show = async (record: ViewerRecord, options: ShowOptions) => {
    close();
    const uid = record.uid;
    const abort = new AbortController();
    const queued: ViewCommand[] = [];
    slot = { at: "loading", uid, abort, queued };
    surfaces.poster(options.poster ?? null);
    const { signal } = abort;
    let progressAt = 0;
    let tickedAt = 0;
    try {
      const kind = kinds.find((k) => k.matches(record));
      if (!kind) {
        if (!options.poster) throw new ViewerError("There is nothing to look at here yet.", { cause: record.cli || record.import_path || undefined });
        if (options.large) surfaces.poster(options.large);
        surfaces.rest();
        slot = { at: "empty" };
        emit({ type: "still", uid });
        return;
      }
      surfaces.notice("Loading…");
      const open = await kind.load();
      signal.throwIfAborted();
      const surface = await surfaces.prepare(kind.surface, signal);
      signal.throwIfAborted();
      const view = await open({
        record,
        options,
        theme,
        signal,
        surface,
        apiBase,
        progress(stage, loaded, total) {
          const now = performance.now();
          if (signal.aborted || (now - progressAt < THROTTLE_MS && loaded < total)) return;
          progressAt = now;
          emit({ type: "progress", uid, stage, loaded, total });
          if (slot.at === "loading" && total > 0)
            surfaces.notice(`Loading… ${Math.round((100 * loaded) / total)}%`);
        },
        warn: (reason) => {
          if (!signal.aborted) emit({ type: "warning", uid, reason });
        },
        changed: () => {
          if (!signal.aborted) emitState();
        },
        ticked(time, playing) {
          const now = performance.now();
          if (signal.aborted || (now - tickedAt < THROTTLE_MS && playing)) return;
          tickedAt = now;
          emit({ type: "time", uid, time, playing });
        },
        fail: (reason) => {
          if (!signal.aborted) fail(uid, { text: reason });
        },
      });
      if (!signal.aborted) await surface.stage?.compile();
      if (signal.aborted) {
        view.dispose();
        return;
      }
      slot = { at: "shown", uid, view, abort };
      surfaces.notice(null);
      surfaces.poster(null);
      view.setTheme(theme);
      view.setActive(active);
      for (const command of queued) {
        await run(view, uid, command);
        if (signal.aborted) return;
      }
      if (queued.length === 0) emitState();
    } catch (error) {
      if (signal.aborted) return;
      const gone = isLostPart(error) && !(await isServed(apiBase));
      if (signal.aborted) return;
      slot = { at: "failed", uid };
      fail(uid, gone ? { text: NOT_RUNNING, details: messageOf(error) } : reasonOf(error));
    }
  };

  const setActive = (next: boolean) => {
    active = next;
    surfaces.setVisible(next);
    if (slot.at === "shown") slot.view.setActive(next);
  };

  return {
    setActive,
    send(command) {
      switch (command.type) {
        case "show":
          void show(command.record, command.options ?? {});
          return;
        case "clear":
          close();
          surfaces.rest();
          emit({ type: "state", state: null });
          return;
        case "theme":
          theme = command.theme;
          surfaces.setTheme(theme);
          if (slot.at === "shown") slot.view.setTheme(theme);
          return;
        case "visible":
          setActive(command.visible);
          return;
        case "stats":
          emit({ type: "stats", stats: surfaces.stats(), request: command.request });
          return;
        case "capture": {
          if (slot.at !== "shown") {
            emit({ type: "warning", uid: "", reason: "there is nothing to capture" });
            return;
          }
          try {
            emit({ type: "captured", uid: slot.uid, ...slot.view.capture(), request: command.request });
          } catch (error) {
            emit({ type: "warning", uid: slot.uid, reason: reasonOf(error).text });
          }
          return;
        }
        default:
          if (slot.at === "loading") slot.queued.push(command);
          else if (slot.at === "shown") void run(slot.view, slot.uid, command);
          else emit({ type: "warning", uid: "", reason: `nothing is shown, so ${command.type} does nothing` });
      }
    },
    dispose() {
      close();
      surfaces.dispose();
    },
  };
}
