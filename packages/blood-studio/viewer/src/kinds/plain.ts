import { fetchBytes, type FilePart, fileUrl } from "../files";
import type { Control, ViewSnapshot } from "../messages";
import { type OpenContext, ViewerError } from "../session";

// Nothing here may import three: a sound opens with this file.

export async function download(context: OpenContext, part: FilePart, uid = context.record.uid) {
  const bytes = await fetchBytes(fileUrl(context.apiBase, uid, part), context.signal, (loaded, total) =>
    context.progress("download", loaded, total),
  );
  context.signal.throwIfAborted();
  return bytes;
}

export function unknownControl(id: string): never {
  throw new ViewerError(`this item has no setting called ${id}`);
}

export const still: Pick<ViewSnapshot, "duration" | "time" | "playing" | "loop" | "rate"> = {
  duration: 0,
  time: 0,
  playing: false,
  loop: true,
  rate: 1,
};

export function range(
  id: string,
  label: string,
  value: number,
  min: number,
  max: number,
  step: number,
): Control {
  return { type: "range", id, label, value, min, max, step };
}
