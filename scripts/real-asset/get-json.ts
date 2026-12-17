import { existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import { writeResponseToFile } from "./stream";

export class HttpError extends Error {
  constructor(
    url: string,
    readonly status: number,
    statusText: string,
  ) {
    super(`${url} answered ${status} ${statusText}`);
  }
}

class FatalDownloadError extends Error {}

const TRIES_MS = [20_000, 60_000];
const TRANSIENT_STATUSES = new Set([429, 502, 503, 504]);

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export async function getJson(
  url: string,
  headers: Record<string, string> = {},
  ask: Fetch = fetch,
  retryDelayMs = 250,
): Promise<any> {
  let last: unknown;
  for (let i = 0; i < TRIES_MS.length; i++) {
    try {
      const r = await ask(url, { headers, signal: AbortSignal.timeout(TRIES_MS[i]!) });
      if (!r.ok) throw new HttpError(url, r.status, r.statusText);
      return await r.json();
    } catch (e) {
      if (e instanceof HttpError && !TRANSIENT_STATUSES.has(e.status)) throw e;
      last = e;
      if (i + 1 < TRIES_MS.length && e instanceof HttpError && retryDelayMs > 0) {
        await new Promise((done) => setTimeout(done, retryDelayMs));
      }
    }
  }
  const why = last instanceof Error ? last.message : String(last);
  throw new Error(
    `${new URL(url).host} did not answer in ${TRIES_MS.length} tries (${why}). Try again in a minute; what is already downloaded needs no network: bun run real-asset shelf <words>`,
  );
}

export type DownloadOpts = {
  headers?: Record<string, string>;
  size?: number;
  ask?: Fetch;
  timeoutMs?: number;
  retryDelayMs?: number;
};

async function fetchWithRetry<T>(
  url: string,
  opts: DownloadOpts,
  handle: (response: Response) => Promise<T>,
): Promise<T> {
  const { headers = {}, ask = fetch, timeoutMs = 600_000, retryDelayMs = 250 } = opts;
  let last: unknown;
  for (let i = 0; i < TRIES_MS.length; i++) {
    try {
      const r = await ask(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) {
        if (!TRANSIENT_STATUSES.has(r.status))
          throw new FatalDownloadError(`download failed (${r.status}): ${url}`);
        throw new HttpError(url, r.status, r.statusText);
      }
      return await handle(r);
    } catch (e) {
      if (e instanceof FatalDownloadError) throw new Error(e.message, { cause: e });
      last = e;
      if (i + 1 < TRIES_MS.length && retryDelayMs > 0) {
        await new Promise((done) => setTimeout(done, retryDelayMs));
      }
    }
  }
  if (last instanceof HttpError) throw new Error(`download failed (${last.status}): ${url}`);
  throw last instanceof Error ? last : new Error(String(last));
}

export async function downloadBytes(url: string, opts: DownloadOpts = {}): Promise<Uint8Array> {
  const { size } = opts;
  return fetchWithRetry(url, opts, async (r) => {
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (size !== undefined && bytes.length !== size) {
      throw new Error(`download of ${url} came ${bytes.length} bytes, expected ${size}`);
    }
    return bytes;
  });
}

export async function downloadToFile(
  url: string,
  to: string,
  opts: DownloadOpts = {},
): Promise<void> {
  const { size } = opts;
  mkdirSync(dirname(to), { recursive: true });
  await fetchWithRetry(url, opts, (r) => writeResponseToFile(r, to, url, size));
}

export async function stockSketchfabEntry(
  uid: string,
  shareAlike: boolean,
  deps: {
    shelfDir: string;
    sfLicenses: readonly string[];
    sketchfab: (path: string) => Promise<any>;
    shelve: (url: string, key: string, size?: number) => Promise<string>;
    prefetched?: { m?: any; dl?: any };
  },
) {
  const m = deps.prefetched?.m ?? (await deps.sketchfab(`/models/${uid}`));
  const slug = m.license?.slug;
  if (slug === "by-sa" && !shareAlike)
    throw new Error(
      `${m.name} is CC BY-SA; not shelved unless its list entry has "shareAlike": true`,
    );
  if (!deps.sfLicenses.includes(slug))
    throw new Error(`${m.name} is under ${m.license?.label ?? "an unknown license"}; not shelved`);
  let at = join(deps.shelfDir, "sketchfab", `${uid}.glb`);
  if (!existsSync(at)) {
    const dl = deps.prefetched?.dl ?? (await deps.sketchfab(`/models/${uid}/download`));
    if (!dl.glb?.url) throw new Error(`${m.name} offers no GLB download`);
    at = await deps.shelve(dl.glb.url, `sketchfab/${uid}.glb`, dl.glb.size);
  }
  return {
    id: `sketchfab:${uid}`,
    name: String(m.name),
    type: "model" as const,
    categories: (m.categories ?? []).map((c: { name: string }) => c.name),
    tags: (m.tags ?? []).map((t: { name: string }) => t.name),
    polycount: typeof m.faceCount === "number" ? m.faceCount : undefined,
    license: String(m.license.fullName ?? m.license.label),
    licenseUrl: typeof m.license.url === "string" ? m.license.url : undefined,
    author: typeof m.user?.displayName === "string" ? m.user.displayName : undefined,
    url: String(m.viewerUrl ?? `https://sketchfab.com/3d-models/${uid}`),
    files: [relative(deps.shelfDir, at).replaceAll("\\", "/")],
    MB: +(statSync(at).size / 1e6).toFixed(1),
  };
}

export async function searchSketchfabPages(
  query: string,
  n: number,
  opts: {
    allowShareAlike?: boolean;
    fetchPage: (path: string) => Promise<any>;
    pickPicture: (images?: any[]) => string | undefined;
    warn?: (msg: string) => void;
  },
) {
  const licenses = opts.allowShareAlike ? (["cc0", "by", "by-sa"] as const) : (["cc0", "by"] as const);
  const settled = await Promise.allSettled(
    licenses.map((license) =>
      opts.fetchPage(
        `/search?type=models&downloadable=true&count=${n}&license=${license}&q=${encodeURIComponent(query)}`,
      ),
    ),
  );
  const pages: any[] = [];
  let firstError: unknown;
  for (let i = 0; i < settled.length; i++) {
    const res = settled[i]!;
    if (res.status === "fulfilled") pages.push(res.value);
    else {
      if (firstError === undefined) firstError = res.reason;
      const msg = res.reason instanceof Error ? res.reason.message : String(res.reason);
      (opts.warn ?? console.error)(`Sketchfab ${licenses[i]} search skipped: ${msg}`);
    }
  }
  if (!pages.length) throw firstError instanceof Error ? firstError : new Error(String(firstError));
  const rows = [];
  for (let i = 0; i < n; i++)
    for (const page of pages) {
      const r = page.results?.[i];
      if (r)
        rows.push({
          id: `sketchfab:${r.uid}`,
          name: r.name,
          type: "model" as const,
          license: r.license?.label,
          author: r.user?.displayName,
          faces: r.faceCount,
          glbMB: r.archives?.glb?.size ? +(r.archives.glb.size / 1e6).toFixed(1) : undefined,
          likes: r.likeCount,
          thumb: opts.pickPicture(r.thumbnails?.images),
        });
    }
  return rows.slice(0, n);
}
