import { createViewer, type Viewer, type ViewerEvent, type ViewerState } from "../../../viewer/src/blood-viewer";
import type { PictureRequest } from "./request";
import { settled } from "./settle";

type Listener = (event: ViewerEvent) => void;

let viewer: Viewer | null = null;
const listeners = new Set<Listener>();

function viewerIn(host: HTMLElement): Viewer {
  viewer ??= createViewer(host, { transport: false, apiBase: location.pathname.replace(/\/$/, ""), onEvent: (event) => listeners.forEach((listen) => listen(event)) });
  return viewer;
}

function next<T>(pick: (event: ViewerEvent) => T | undefined): Promise<T> {
  return new Promise((resolve, reject) => {
    const listen: Listener = (event) => {
      if (event.type === "error") {
        listeners.delete(listen);
        reject(new Error([event.reason, event.details].filter(Boolean).join(" ")));
        return;
      }
      const found = pick(event);
      if (found === undefined) return;
      listeners.delete(listen);
      resolve(found);
    };
    listeners.add(listen);
  });
}

export async function drawView(host: HTMLElement, request: Extract<PictureRequest, { recipe: "view" }>): Promise<string> {
  const shown = viewerIn(host);
  const { record, actor, angle, at = 0, commands = [] } = request;
  const opened = next<ViewerState>((event) => (event.type === "state" && event.state?.uid === record.uid ? event.state : undefined));
  shown.send({ type: "show", record, options: { autoplay: false, actor, angle } });
  const state = await opened;
  if (at > 0 && state.duration > 0) shown.send({ type: "seek", time: state.duration * at });
  for (const command of commands) shown.send(command);
  await settled();
  const captured = next((event) => (event.type === "captured" ? event.dataUrl : undefined));
  shown.send({ type: "capture" });
  const picture = await captured;
  shown.send({ type: "clear" });
  return picture;
}
