import { ViewerError } from "./session";

export type FilePart = "file" | "thumb" | "audio" | "video" | "model";

export function fileUrl(apiBase: string, uid: string, part: FilePart, rel?: string): string {
  const query = new URLSearchParams({ uid, part });
  if (rel !== undefined) query.set("rel", rel);
  return `${apiBase}/api/file?${query}`;
}

const STATUS_REASON: Record<number, string> = {
  403: "the server refused this file",
  404: "the server has no file for this item",
  416: "the file is shorter than the server said",
};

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
    throw new ViewerError(`cannot reach the server (${(error as Error).message})`);
  }
  if (!response.ok)
    throw new ViewerError(STATUS_REASON[response.status] ?? `the server answered ${response.status} for this file`);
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
  if (loaded !== length) throw new ViewerError("the download stopped before the end of the file");
  return bytes.buffer;
}
