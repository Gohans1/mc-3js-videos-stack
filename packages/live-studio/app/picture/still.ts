import { S } from "../core/state";
import { get, say } from "../core/store";
import { stamp } from "../core/time";
import { setPlaying } from "../playback/transport";

type Format = "image/png" | "image/jpeg";
// Chrome's File System Access save dialog, which TypeScript's DOM types leave out (not in every browser)
declare global {
  interface Window {
    showSaveFilePicker?: (o: {
      id?: string;
      startIn?: string;
      suggestedName?: string;
      types?: { description: string; accept: Record<string, string[]> }[];
    }) => Promise<FileSystemFileHandle>;
  }
}

type Place = { format: Format; save: (b: Blob) => Promise<void> };
const download = (name: string): Place => ({
  format: "image/png",
  save: async (b) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(b);
    a.download = `${name}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  },
});
const pickPlace = async (name: string): Promise<Place | null> => {
  if (!window.showSaveFilePicker) return download(name);
  try {
    const file = await window.showSaveFilePicker({
      id: "still-frame",
      startIn: "pictures",
      suggestedName: `${name}.png`,
      types: [
        { description: "PNG image", accept: { "image/png": [".png"] } },
        { description: "JPEG image", accept: { "image/jpeg": [".jpg", ".jpeg"] } },
      ],
    });
    return {
      format: /\.jpe?g$/i.test(file.name) ? "image/jpeg" : "image/png",
      save: async (b) => {
        const w = await file.createWritable();
        await w.write(b);
        await w.close();
      },
    };
  } catch (e) {
    return (e as DOMException).name === "AbortError" ? null : download(name);
  }
};

let stillExportInFlight = false;
let stillFinalLeaseCount = 0;
let stillFinalLeaseOwnsTemp = false;

export const exportStill = async () => {
  if (S.clipExporting) {
    say("Finish or cancel the clip export before exporting a still frame");
    return;
  }
  if (stillExportInFlight) {
    say("A still frame export is already in progress");
    return;
  }
  stillExportInFlight = true;
  try {
    if (S.playing) setPlaying(false);
    const t = S.t,
      place = await pickPlace(`${S.film}_${stamp(t).replace(":", "-")}`);
    if (!place) return;
    if (S.clipExporting) {
      say("Finish or cancel the clip export before exporting a still frame");
      return;
    }
    const { buildFinal, captureFinalFrame, disposeFinal } = await import("./render");
    const keepFinalAfter = () =>
      Boolean(get().final || (S.tools?.free?.on && get().filmView === "split"));
    stillFinalLeaseCount++;
    try {
      const wasIdle = S.finalRenderer.kind === "idle";
      try {
        await buildFinal();
        if (wasIdle) stillFinalLeaseOwnsTemp = true;
      } catch (error) {
        if (S.clipExporting) {
          say("Finish or cancel the clip export before exporting a still frame");
          return;
        }
        say(
          `Could not build the still frame: ${error instanceof Error ? error.message : String(error)}`,
          6000,
        );
        return;
      }
      if (S.clipExporting) {
        say("Finish or cancel the clip export before exporting a still frame");
        return;
      }
      if (S.t !== t) {
        say("The playhead moved before the frame was drawn: export it again");
        return;
      }
      const snapshot: { canvas: HTMLCanvasElement | null; width: number; height: number } = {
        canvas: null,
        width: 0,
        height: 0,
      };
      try {
        await captureFinalFrame(t, (from) => {
          const w = from.width;
          const h = from.height;
          if (w <= 0 || h <= 0) return;
          const copy = document.createElement("canvas");
          copy.width = w;
          copy.height = h;
          const ctx = copy.getContext("2d");
          if (!ctx) {
            copy.width = 0;
            copy.height = 0;
            return;
          }
          try {
            ctx.drawImage(from, 0, 0, w, h);
          } catch {
            copy.width = 0;
            copy.height = 0;
            return;
          }
          snapshot.canvas = copy;
          snapshot.width = w;
          snapshot.height = h;
        });
        const encodedCanvas = snapshot.canvas;
        if (!encodedCanvas) {
          say(
            S.clipExporting
              ? "Finish or cancel the clip export before exporting a still frame"
              : "Couldn't export the still frame: nothing was rendered",
          );
          return;
        }
        const blob = await new Promise<Blob | null>((done) =>
          encodedCanvas.toBlob(done, place.format, 0.95),
        );
        if (!blob) {
          say("Couldn't export the still frame: the browser couldn't encode it");
          return;
        }
        try {
          await place.save(blob);
        } catch {
          say("Couldn't export the still frame: the file couldn't be written");
          return;
        }
        say(`Still frame exported (${snapshot.width}×${snapshot.height}, ${stamp(t)})`);
      } finally {
        if (snapshot.canvas) {
          snapshot.canvas.width = 0;
          snapshot.canvas.height = 0;
          snapshot.canvas = null;
        }
      }
    } finally {
      stillFinalLeaseCount = Math.max(0, stillFinalLeaseCount - 1);
      if (stillFinalLeaseCount === 0) {
        const shouldDispose = stillFinalLeaseOwnsTemp && !keepFinalAfter();
        stillFinalLeaseOwnsTemp = false;
        if (shouldDispose) disposeFinal();
      }
    }
  } finally {
    stillExportInFlight = false;
  }
};
