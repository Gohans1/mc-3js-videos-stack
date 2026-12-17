import { S } from "../core/state";
import { get, say, set } from "../core/store";
import { stamp } from "../core/time";
import { frameSize } from "./frame";
import { capturePreviewFrame } from "./render";
import type { PinnedAngle } from "./slice";

let stillCanvas: HTMLCanvasElement | null = null;
let lastSnapshotBlobUrl: string | null = null;
const slotEpochs = new Map<number, number>();

const nextSlotEpoch = (slot: number) => {
  const next = (slotEpochs.get(slot) ?? 0) + 1;
  slotEpochs.set(slot, next);
  return next;
};

export const getSnapshotStillCanvas = () => stillCanvas;

const sizeCanvas = (canvas: HTMLCanvasElement | null, w: number, h: number): HTMLCanvasElement => {
  const c = canvas ?? document.createElement("canvas");
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  return c;
};

const encodeSnapshotUrl = async (canvas: HTMLCanvasElement): Promise<string> => {
  if (typeof canvas.toBlob === "function") {
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.9),
    );
    if (blob && typeof URL.createObjectURL === "function") {
      return URL.createObjectURL(blob);
    }
  }
  return canvas.toDataURL("image/jpeg", 0.9);
};

export const clearPinnedAngle = (slot: number) => {
  const pinned = get().pinnedAngles;
  if (slot < 0 || slot >= pinned.length) return;
  nextSlotEpoch(slot);
  const prevUrl = pinned[slot]?.url;
  if (prevUrl?.startsWith("blob:")) URL.revokeObjectURL(prevUrl);
  if (pinned[slot] !== null) {
    set({ pinnedAngles: pinned.map((value, i) => (i === slot ? null : value)) });
  }
};

const CLIP_EXPORT_SNAPSHOT_MSG = "Finish or cancel the clip export before taking a snapshot";

export const takeSnapshot = async (slot?: number) => {
  if (S.clipExporting) return say(CLIP_EXPORT_SNAPSHOT_MSG);
  if (!S.render) return;
  const epoch = slot !== undefined ? nextSlotEpoch(slot) : 0;
  const t = S.t;
  const [w, h] = frameSize(1280);
  let targetCanvas: HTMLCanvasElement | null = null;
  let isolatedCanvas: HTMLCanvasElement | null = null;
  let capturedView: PinnedAngle["view"] | undefined;
  let captured = false;
  try {
    await capturePreviewFrame(t, slot !== undefined, (from, view) => {
      const useNative = slot === undefined && from.width <= w && from.height <= h;
      const cw = useNative ? from.width : w;
      const ch = useNative ? from.height : h;
      if (slot === undefined) {
        stillCanvas = sizeCanvas(stillCanvas, cw, ch);
        targetCanvas = stillCanvas;
      } else {
        isolatedCanvas = sizeCanvas(null, cw, ch);
        targetCanvas = isolatedCanvas;
      }
      targetCanvas.getContext("2d")!.drawImage(from, 0, 0, cw, ch);
      capturedView = view;
      captured = true;
    });
    if (!captured || !targetCanvas)
      return say(
        S.clipExporting
          ? CLIP_EXPORT_SNAPSHOT_MSG
          : "Camera moved during capture. Pin the angle again when it is still.",
      );
    if (slot !== undefined) {
      if (slotEpochs.get(slot) !== epoch) return;
      const url = await encodeSnapshotUrl(targetCanvas);
      if (slotEpochs.get(slot) !== epoch) {
        if (url.startsWith("blob:")) URL.revokeObjectURL(url);
        return;
      }
      const prevUrl = get().pinnedAngles[slot]?.url;
      if (prevUrl?.startsWith("blob:")) URL.revokeObjectURL(prevUrl);
      const pin: PinnedAngle = { url, t, view: capturedView ?? null };
      set({ pinnedAngles: get().pinnedAngles.map((current, i) => (i === slot ? pin : current)) });
      return;
    }
    if (lastSnapshotBlobUrl) {
      URL.revokeObjectURL(lastSnapshotBlobUrl);
      lastSnapshotBlobUrl = null;
    }
    set({ snapshot: { status: "captured", still: { url: "", t }, comparing: false } });
    say(`Snapshot taken at ${stamp(t)}. Make the change, then hold \\ to compare`);
  } finally {
    if (isolatedCanvas) {
      (isolatedCanvas as HTMLCanvasElement).width = 0;
      (isolatedCanvas as HTMLCanvasElement).height = 0;
    }
  }
};
export const compare = (on: boolean) => {
  const current = get().snapshot;
  if (current.status !== "captured") return;
  if (current.comparing !== on) set({ snapshot: { ...current, comparing: on } });
};
