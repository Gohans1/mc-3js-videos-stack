import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type Picture = { width: number; url: string };

export const pickPicture = (images: Picture[] = [], want = 720) =>
  [...images].sort((a, b) => a.width - b.width).findLast((i) => i.width <= want)?.url ??
  images.reduce<Picture | undefined>((s, i) => (!s || i.width < s.width ? i : s), undefined)?.url;

const EXT: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};
const fileSafe = (id: string) => id.replace(/[^\w.-]+/g, " ").trim();

export const cachedPicture = (dir: string, id: string) => {
  const stem = fileSafe(id);
  const hit =
    existsSync(dir) && readdirSync(dir).find((f) => f.slice(0, f.lastIndexOf(".")) === stem);
  return hit ? join(dir, hit) : undefined;
};

export async function savePicture(url: string, dir: string, id: string) {
  const r = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  const ext = EXT[r.headers.get("content-type")?.split(";")[0] ?? ""];
  if (!r.ok || !ext)
    throw new Error(`${url} answered ${r.status} ${r.headers.get("content-type")}`);
  mkdirSync(dir, { recursive: true });
  const at = join(dir, `${fileSafe(id)}${ext}`);
  writeFileSync(at, new Uint8Array(await r.arrayBuffer()));
  return at;
}

export function contactSheet(
  root: string,
  pictures: { id: string; path: string; row: number }[],
  out: string,
) {
  mkdirSync(out, { recursive: true });
  const names = pictures.map(({ id, path, row }) => {
    const name = `${String(row).padStart(2, "0")} ${fileSafe(id)}${path.slice(path.lastIndexOf("."))}`;
    copyFileSync(path, join(out, name));
    return name;
  });
  const run = spawnSync(
    process.platform === "win32" ? "python" : "python3",
    [
      join(root, "scripts", "review", "sheet.py"),
      ...names,
      "--out",
      "sheet.jpg",
      "--per-sheet",
      "12",
    ],
    { cwd: out, encoding: "utf8", timeout: 120_000, windowsHide: true },
  );
  if (run.status !== 0) throw new Error(`sheet.py: ${run.stderr || run.error?.message}`);
  return readdirSync(out)
    .filter((f) => /^sheet(_\d+)?\.jpg$/.test(f))
    .map((f) => join(out, f));
}
