import { ViewerError } from "./session";

export type FilePart = "file" | "thumb" | "audio" | "video" | "model";

export function fileUrl(apiBase: string, uid: string, part: FilePart, rel?: string): string {
  const query = new URLSearchParams({ uid, part });
  if (rel !== undefined) query.set("rel", rel);
  return `${apiBase}/api/file?${query}`;
}

export const NOT_RUNNING = "Blood Studio is not running.\nStart it again, then open the item again.";

export function refusal(status: number): string {
  if (status === 404) return "The file of this item is not on this computer.";
  if (status === 403) return "This file is outside the folders Blood Studio may read.";
  return `This file could not be read (answer ${status}).`;
}

export async function fetchBytes(
  url: string,
  signal: AbortSignal,
  progress: (loaded: number, total: number) => void,
): Promise<ArrayBuffer> {
  let response: Response;
  try {
    response = await fetch(url, { signal });
  } catch (error) {
    signal.throwIfAborted();
    throw new ViewerError(NOT_RUNNING, { cause: error });
  }
  if (!response.ok) throw new ViewerError(refusal(response.status), { cause: url });
  const length = Number(response.headers.get("content-length"));
  const encoded = response.headers.get("content-encoding");
  if (!response.body || !length || encoded) {
    const all = await response.arrayBuffer();
    progress(all.byteLength, all.byteLength);
    return all;
  }
  const bytes = new Uint8Array(length);
  let loaded = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes.set(value, loaded);
    loaded += value.byteLength;
    progress(loaded, length);
  }
  if (loaded !== length) throw new ViewerError("The file stopped arriving half-way.\nOpen the item again.");
  return bytes.buffer;
}
