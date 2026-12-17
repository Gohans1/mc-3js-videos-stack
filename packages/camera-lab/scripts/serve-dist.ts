import { statSync } from "node:fs";
import path from "node:path";

const DIST_DIR = path.resolve(import.meta.dir, "..", "dist");
const RAW_PORT = Number(process.env.PORT ?? 4395);
const PORT =
  Number.isInteger(RAW_PORT) && RAW_PORT >= 1 && RAW_PORT <= 65535 ? RAW_PORT : 4395;

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".bin": "application/octet-stream",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
};

function cacheControlFor(urlPath: string): string {
  if (urlPath.startsWith("/assets/") || urlPath.startsWith("/dances/")) {
    return "public, max-age=31536000, immutable";
  }
  if (urlPath.startsWith("/thumbs/") || urlPath === "/icon.svg" || urlPath === "/manifest.webmanifest") {
    return "public, max-age=86400";
  }
  return "no-cache";
}

function isRegularFile(filePath: string): boolean {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function serveFile(filePath: string, urlPath: string, headOnly: boolean): Response {
  const ext = path.extname(filePath).toLowerCase();
  const headers = new Headers({
    "Content-Type": MIME_TYPES[ext] ?? "application/octet-stream",
    "Cache-Control": cacheControlFor(urlPath),
  });
  const file = Bun.file(filePath);
  headers.set("Content-Length", String(file.size));
  return headOnly
    ? new Response(null, { status: 200, headers })
    : new Response(file, { status: 200, headers });
}

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: PORT,
  fetch(req) {
    if (req.method !== "GET" && req.method !== "HEAD") {
      return new Response("Method Not Allowed", { status: 405 });
    }
    const headOnly = req.method === "HEAD";
    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(new URL(req.url).pathname);
    } catch {
      return new Response("Bad Request", { status: 400 });
    }
    const relPath = decodedPath.replace(/^\/+/, "");
    const normalizedPath = `/${relPath}`;
    const candidate = relPath ? path.resolve(DIST_DIR, relPath) : path.join(DIST_DIR, "index.html");
    if (candidate !== DIST_DIR && !candidate.startsWith(DIST_DIR + path.sep)) {
      return new Response("Forbidden", { status: 403 });
    }
    if (isRegularFile(candidate)) {
      return serveFile(candidate, normalizedPath, headOnly);
    }
    if (
      normalizedPath.startsWith("/assets/") ||
      normalizedPath.startsWith("/dances/") ||
      normalizedPath.startsWith("/thumbs/")
    ) {
      return new Response("Not Found", { status: 404 });
    }
    const indexPath = path.join(DIST_DIR, "index.html");
    if (!isRegularFile(indexPath)) {
      return new Response("Not Found", { status: 404 });
    }
    return serveFile(indexPath, "/", headOnly);
  },
});

console.log(`[camera-lab] serving ${DIST_DIR} at http://${server.hostname}:${server.port}`);
