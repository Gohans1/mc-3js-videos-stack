import { join } from "node:path";

import { z } from "zod";

import { isAllowedOrigin } from "./origin";
import { DeskError, openDesk } from "./store";
import { deskChange, newScript } from "./validation";

const dist = join(import.meta.dir, "dist");
const index = Bun.file(join(dist, "index.html"));
if (!(await index.exists())) throw new Error("Run bun run --filter script-desk build first.");

const port = Number(process.env.SCRIPT_DESK_PORT || 4360);
const tailnetOrigin = process.env.SCRIPT_DESK_TAILNET_ORIGIN
  ? new URL(process.env.SCRIPT_DESK_TAILNET_ORIGIN)
  : undefined;
if (
  tailnetOrigin &&
  (tailnetOrigin.protocol !== "https:" ||
    !tailnetOrigin.hostname.endsWith(".ts.net") ||
    tailnetOrigin.href !== `${tailnetOrigin.origin}/`)
) {
  throw new Error("SCRIPT_DESK_TAILNET_ORIGIN must be an HTTPS Tailscale origin.");
}

const desk = openDesk();
const revisionBody = z.object({ revision: z.number().int().nonnegative() });
const changeBody = revisionBody.extend({ change: deskChange });
const restoreBody = z.object({ snapshotId: z.string().uuid() });

const server = Bun.serve({
  port,
  hostname: "127.0.0.1",
  maxRequestBodySize: 2 * 1024 * 1024,
  async fetch(request) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    if (!isAllowedOrigin(url, origin, tailnetOrigin)) {
      return new Response("Forbidden", { status: 403 });
    }

    if (!url.pathname.startsWith("/api/")) {
      if (request.method !== "GET") return new Response(null, { status: 405 });
      if (url.pathname === "/") return new Response(index);
      if (/^\/assets\/[\w.-]+$/.test(url.pathname)) {
        const asset = Bun.file(join(dist, url.pathname));
        if (await asset.exists()) return new Response(asset);
      }
      return new Response(null, { status: 404 });
    }

    try {
      const [, id, action] =
        /^\/api\/scripts\/([a-f0-9-]+)(?:\/(change|restore|delete))?$/.exec(url.pathname) ?? [];
      if (request.method === "GET") {
        if (url.pathname === "/api/scripts") return Response.json(desk.list());
        if (id && !action) return Response.json(desk.get(id));
      }
      if (request.method === "POST") {
        if (request.headers.get("Content-Type")?.split(";")[0] !== "application/json") {
          return Response.json({ error: "Cần gửi JSON." }, { status: 415 });
        }
        if (url.pathname === "/api/scripts") {
          const body = newScript.parse(await request.json());
          return Response.json(desk.create(body.title, body.text), { status: 201 });
        }
        if (action === "change") {
          const { revision, change } = changeBody.parse(await request.json());
          return Response.json(desk.change(id, change, revision));
        }
        if (action === "restore") {
          const { snapshotId } = restoreBody.parse(await request.json());
          return Response.json(desk.restore(id, snapshotId), { status: 201 });
        }
        if (action === "delete") {
          const { revision } = revisionBody.parse(await request.json());
          return Response.json(desk.removeScript(id, revision));
        }
      }
      return Response.json({ error: "Không tìm thấy đường dẫn." }, { status: 404 });
    } catch (error) {
      if (error instanceof DeskError)
        return Response.json({ error: error.message }, { status: error.status });
      if (error instanceof z.ZodError || error instanceof SyntaxError) {
        return Response.json(
          { error: "Nội dung trống, quá dài hoặc sai định dạng." },
          { status: 400 },
        );
      }
      console.error(error);
      return Response.json({ error: "Không lưu được dữ liệu." }, { status: 500 });
    }
  },
});

let shuttingDown = false;
const shutdown = () => {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    server.stop(true);
  } catch {}
  try {
    desk[Symbol.dispose]();
  } catch {}
  process.exit(0);
};
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

console.log(`Script Desk · ${server.url}`);
