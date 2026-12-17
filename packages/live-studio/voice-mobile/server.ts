import { randomBytes } from "node:crypto";
import { isIPv4 } from "node:net";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { PlaygroundTts } from "../src/voice-playground-contract";
import type { PlaygroundProvider, VoicePlaygroundController } from "../src/voice-playground.d.mts";
import { openVoicePlayground } from "../src/voice-playground.mjs";

const runPattern = /^mobile_[a-f0-9]{32}$/;
const runPath = /^api\/runs\/(mobile_[a-f0-9]{32})(\/audio)?$/;
const maxTextLength = 5_000;
const assets = new Map([
  ["", Bun.file(new URL("./index.html", import.meta.url))],
  ["style.css", Bun.file(new URL("./style.css", import.meta.url))],
]);
let browserBundle: Promise<Blob> | undefined;
const headers = {
  "Cache-Control": "no-store",
  "Content-Security-Policy":
    "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};
const json = (data: unknown, status = 200) => Response.json(data, { status, headers });
const fail = (message: string, status: number) => json({ error: message }, status);
const recording = (
  id: string,
  item: NonNullable<ReturnType<VoicePlaygroundController["getItem"]>>,
) => ({ id, name: item.voiceName, text: item.text, createdAt: item.createdAt });

export async function startVoiceMobile(
  opts: {
    port?: number;
    hostname?: string;
    accessKey?: string;
    playground?: VoicePlaygroundController;
    openPlayground?: () => VoicePlaygroundController;
    buildBrowser?: () => Promise<Blob>;
  } = {},
) {
  const port = opts.port ?? 4370;
  const hostname = opts.hostname ?? "127.0.0.1";
  const accessKey =
    opts.accessKey ?? (hostname === "127.0.0.1" ? "" : randomBytes(24).toString("hex"));
  const ownsPlayground = !opts.playground;
  const playground =
    opts.playground ??
    (opts.openPlayground ?? (() => openVoicePlayground({ scope: "global" })))();
  const prefix = accessKey ? `/${accessKey}/` : "/";
  async function availableVoices() {
    const { defaultVoices } = await playground.getCatalog();
    const voices = new Map<string, { id: string; provider: PlaygroundProvider; name: string }>();
    for (const voice of [...playground.listVoiceFavorites(), ...defaultVoices]) {
      if (
        (voice.connection ?? "genvoice") !== "genvoice" ||
        !PlaygroundTts.shape.voiceId.safeParse(voice.id).success
      )
        continue;
      const provider = voice.provider ?? "elevenlabs";
      const key = `${provider}:${voice.id}`;
      if (!voices.has(key)) voices.set(key, { id: voice.id, provider, name: voice.name });
    }
    return voices;
  }

  const loadBrowserBundle = () => {
    if (!browserBundle) {
      const pending = Promise.resolve()
        .then(() =>
          opts.buildBrowser
            ? opts.buildBrowser()
            : Bun.build({
                entrypoints: [fileURLToPath(new URL("./app.js", import.meta.url))],
                target: "browser",
                minify: true,
              }).then((res) => {
                const output = res.outputs[0];
                if (!res.success || !output) {
                  throw new Error("Failed to build voice-mobile browser bundle.");
                }
                return output;
              }),
        )
        .catch((err) => {
          if (browserBundle === pending) browserBundle = undefined;
          throw err;
        });
      browserBundle = pending;
    }
    return browserBundle;
  };

  let app: Blob;
  let server: ReturnType<typeof Bun.serve>;
  try {
    app = await loadBrowserBundle();
    server = Bun.serve({
    hostname,
    port,
    idleTimeout: 55,
    maxRequestBodySize: 32 * 1024,
    async fetch(req, server) {
      const url = new URL(req.url);
      const host = req.headers.get("Host");
      const local = hostname === "127.0.0.1" && host === `localhost:${server.port}`;
      const origin = req.headers.get("Origin");
      if (
        (!local && host !== server.url.host) ||
        (origin !== null && origin !== `http://${host}`)
      ) {
        return fail("Truy cập bị từ chối.", 403);
      }
      if (!url.pathname.startsWith(prefix)) return fail("Không tìm thấy trang.", 404);
      const path = url.pathname.slice(prefix.length);
      try {
        if (req.method === "GET") {
          const asset = assets.get(path);
          if (asset) return new Response(asset, { headers });
          if (path === "app.js") return new Response(app, { headers });
          if (path === "api/runs") {
            const items = new Map(playground.listItems().map((item) => [item.id, item]));
            const recordings = playground
              .listSpeechRuns("mobile_")
              .flatMap(({ id, jobs: [job] }) => {
                if (!runPattern.test(id) || job?.status !== "completed" || !job.itemId) return [];
                const item = items.get(job.itemId);
                return item && playground.audioFile(item.audioFile) ? [recording(id, item)] : [];
              });
            recordings.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
            return json({ recordings });
          }
          if (path === "api/voices") {
            if (!(await playground.getStatus()).configured) {
              return fail("Máy chủ chưa có GenVoice API key.", 503);
            }
            const voices = await availableVoices();
            if (!voices.size) return fail("Chưa tải được danh sách giọng từ GenVoice.", 502);
            return json({
              voices: Array.from(voices, ([key, { name, provider }]) => ({ key, name, provider })),
            });
          }
        }

        const match = path.match(runPath);
        if (match && (req.method === "GET" || (req.method === "HEAD" && match[2]))) {
          const job = playground.getSpeechRun(match[1])?.jobs[0];
          if (!job) return fail("Chưa tìm thấy lượt tạo giọng.", 404);
          if (job.status === "failed") {
            return json({ status: "failed", error: job.error });
          }
          if (job.status !== "completed") return json({ status: "processing" });
          const item = job.itemId ? playground.getItem(job.itemId) : null;
          const file = item && playground.audioFile(item.audioFile);
          if (!item || !file) return fail("Bản thu không còn trong kho.", 410);
          if (match[2]) {
            const mediaHeaders = new Headers(headers);
            if (item.mimeType) mediaHeaders.set("Content-Type", item.mimeType);
            if (url.searchParams.has("download")) {
              mediaHeaders.set("Content-Disposition", `attachment; filename="${basename(file)}"`);
            }
            return new Response(Bun.file(file), { headers: mediaHeaders });
          }
          return json({ status: "completed", ...recording(match[1], item) });
        }

        if (req.method === "POST" && path === "api/runs") {
          const deadline = Date.now() + 50_000;
          if (!origin) return fail("Truy cập bị từ chối.", 403);
          if (req.headers.get("Content-Type")?.split(";")[0] !== "application/json") {
            return fail("Yêu cầu phải dùng JSON.", 415);
          }
          const body = await req.json().catch(() => null);
          const runId: unknown = body?.runId;
          const voice: unknown = body?.voice;
          const input: unknown = body?.text;
          const text = typeof input === "string" ? input.trim() : "";
          if (typeof runId !== "string" || !runPattern.test(runId) || typeof voice !== "string") {
            return fail("Lượt tạo giọng không hợp lệ.", 400);
          }
          if (!text || text.length > maxTextLength) {
            return fail("Nhập nội dung từ 1 đến 5.000 ký tự.", 400);
          }
          if (!playground.getSpeechRun(runId)) {
            const chosen = (await availableVoices()).get(voice);
            if (!chosen) return fail("Giọng này không còn khả dụng.", 400);
            await playground.startTts(
              {
                connection: "genvoice",
                provider: chosen.provider,
                voiceId: chosen.id,
                voiceName: chosen.name,
                text,
              },
              { runId, deadline, signal: req.signal },
            );
          }
          return json({ status: "accepted" }, 202);
        }
        return fail("Không tìm thấy trang.", 404);
      } catch {
        return fail("Máy chủ chưa xử lý xong yêu cầu. Hãy kiểm tra lại.", 502);
      }
    },
  });
  } catch (err) {
    if (ownsPlayground) {
      try {
        playground.close();
      } catch {}
    }
    throw err;
  }
  let closePromise: Promise<void> | undefined;
  const close = () => {
    if (!closePromise) {
      closePromise = (async () => {
        try {
          await server.stop(true);
        } finally {
          if (ownsPlayground) {
            try {
              playground.close();
            } catch {}
          }
        }
      })();
    }
    return closePromise;
  };
  return { server, url: new URL(prefix, server.url), close };
}

if (import.meta.main) {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: { host: { type: "string" }, port: { type: "string" }, help: { type: "boolean" } },
  });
  if (values.help) {
    console.log(`Usage: bun run voice:mobile [--host IPv4] [--port 4370]

Default: 127.0.0.1. For a phone, bind your PC's LAN IPv4 address and open the printed private link on the same trusted Wi-Fi.
Set GENVOICE_MOBILE_ACCESS_KEY to the existing 48-digit hex key to keep the same private link after restart.
Uses the existing GenVoice configuration and saves takes to the Global voice archive (voice/playground/).
Each generation can spend GenVoice credits. Ctrl+C stops the server.`);
  } else {
    const hostname = values.host ?? "127.0.0.1";
    const port = Number(values.port ?? 4370);
    const accessKey = process.env.GENVOICE_MOBILE_ACCESS_KEY || undefined;
    if (
      !isIPv4(hostname) ||
      hostname === "0.0.0.0" ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535
    ) {
      throw new Error("Use a specific IPv4 address and a port from 1 to 65535.");
    }
    if (accessKey && !/^[a-f0-9]{48}$/.test(accessKey)) {
      throw new Error("GENVOICE_MOBILE_ACCESS_KEY must have 48 lowercase hex digits.");
    }
    const { url, close } = await startVoiceMobile({ hostname, port, accessKey });
    let shuttingDown = false;
    const shutdown = () => {
      if (shuttingDown) return;
      shuttingDown = true;
      void close()
        .catch(() => {})
        .finally(() => process.exit(0));
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
    console.log(`GenVoice · ${url}`);
  }
}
