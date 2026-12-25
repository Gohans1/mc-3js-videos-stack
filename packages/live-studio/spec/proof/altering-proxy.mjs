// Stands in front of a studio and changes one thing in its answers, to prove that a replay notices.
// usage: bun proof/altering-proxy.mjs <port> <studio port> <alteration>
import net from "node:net";

const [listen, target, name] = [Number(process.argv[2]), Number(process.argv[3]), process.argv[4]];

const json = (change) => (reply) => {
  if (!reply.headers["content-type"]?.includes("json")) return;
  const value = JSON.parse(reply.body.toString());
  const next = change(value);
  if (next === undefined) return;
  reply.body = Buffer.from(JSON.stringify(next));
};
const onPath = (path, change) => (reply) => reply.path === path && change(reply);
export const ALTERATIONS = {
  none: () => {},
  "status 404 to 200": (r) => { if (r.status === 404) r.status = 200; },
  "one header missing": (r) => { delete r.headers["x-content-type-options"]; },
  "one header's value": (r) => { if (r.headers["cache-control"] === "no-store") r.headers["cache-control"] = "no-cache"; },
  "one header more": (r) => { r.headers["x-powered-by"] = "blood"; },
  "header order": (r) => { r.headers = Object.fromEntries(Object.entries(r.headers).reverse()); },
  "a field renamed": onPath("/api/film.json", json((v) => { const { ratio, ...rest } = v; return { ...rest, aspect: ratio }; })),
  "a number off by a hair": onPath("/api/sound", json((v) => { v.data.lufs += 0.001; return v; })),
  "a number as text": onPath("/api/voice", json((v) => { v.takes[0].t = String(v.takes[0].t); return v; })),
  "null instead of absent": onPath("/api/film.json", json((v) => ({ ...v, extra: null }))),
  "two rows swapped": onPath("/api/shots.json", json((v) => v.reverse())),
  "keys in another order": onPath("/api/film.json", json((v) => Object.fromEntries(Object.entries(v).reverse()))),
  "JSON spacing": onPath("/api/film.json", (r) => { r.body = Buffer.from(JSON.stringify(JSON.parse(r.body), null, 1)); }),
  "one byte of a file": onPath("/img/card.png", (r) => { r.body = Buffer.from(r.body); r.body[r.body.length - 1] ^= 1; }),
  "an error message": (r) => { if (r.status >= 400 && r.body.length) r.body = Buffer.from(r.body.toString().replace(/[a-z](?="?\}?$)/, "!")); },
  "the Minecraft sounds missing": onPath("/api/sound", json((v) => ({ ...v, library: v.library?.filter((x) => x.kind !== "mc") }))),
  "a mod pack's sound as the game's": onPath("/api/sound", json((v) => { for (const x of v.library ?? []) if (x.name === "mc-alexs-caves-spec-moth-idle") x.source = "minecraft"; return v; })),
  "a Minecraft sound not suggested": onPath("/api/sound-kit/similar", (r) => { r.body = Buffer.from(r.body.toString("utf8").replaceAll("mc-ambient-cave", "sfx-ambient-cave")); }),
  "one byte of a Minecraft sound": onPath("/api/sfx/mc-ambient-cave-1.ogg", (r) => { if (r.status === 200) { r.body = Buffer.from(r.body); r.body[r.body.length - 1] ^= 1; } }),
  "a time from the fixture": onPath("/api/notes", json((v) => { if (v[0]) v[0].at = v[0].at.replace("10:00", "10:01"); return v; })),
};

const inWords = (from, to) => (chunk) => Buffer.from(chunk.toString("utf8").replaceAll(from, to));
// These change an event stream as it passes, not a finished answer. A replacement keeps the length, as chunks state theirs.
const STREAMS = {
  "an event's name": inWords("event: cam", "event: cAm"),
  "a word in an event": inWords("Working on the lights", "Working on the Lights"),
};
const inPage = (kind, from, to) => (r) => {
  if (r.headers["content-type"]?.includes(kind) && r.body.includes(from)) r.body = Buffer.from(r.body.toString("utf8").replaceAll(from, to));
};
const PAGE = new Set(["a button's name", "three pixels in the layout", "Include Minecraft missing"]);
Object.assign(ALTERATIONS, {
  "Include Minecraft missing": inPage("javascript", "Include Minecraft (.ogg)", "Include sounds (.ogg)"),
  "a button's name": inPage("javascript", "Note overlays", "Note overlay"),
  "three pixels in the layout": (r) => {
    if (r.path === "/") r.body = Buffer.from(r.body.toString("utf8").replace("</head>", "<style>header,nav,main{padding-top:3px!important}</style></head>"));
  },
});
for (const known of Object.keys(STREAMS)) ALTERATIONS[known] = () => {};

const alter = ALTERATIONS[name];
if (!alter) {
  console.log(Object.keys(ALTERATIONS).join("\n"));
  process.exit(name ? 2 : 0);
}
net.createServer((client) => {
  const server = net.connect(target, "127.0.0.1");
  let path = null;
  client.on("data", (chunk) => {
    if (path === null) path = chunk.toString("latin1").split(" ")[1]?.split("?")[0];
    // The studio checks the port in Host, so it must see its own.
    let text = chunk.toString("latin1").replaceAll(`:${listen}`, `:${target}`);
    // A packed page can't be changed; no recording of a page holds the encoding of its files.
    if (PAGE.has(name)) text = text.replace(/^accept-encoding:.*\r\n/im, "");
    server.write(Buffer.from(text, "latin1"));
  });
  const parts = [];
  let streaming = false;
  server.on("data", (chunk) => {
    if (streaming) return client.write(STREAMS[name]?.(chunk) ?? chunk);
    parts.push(chunk);
    if (Buffer.concat(parts).toString("latin1").includes("text/event-stream")) {
      streaming = true;
      client.write(Buffer.concat(parts));
    }
  });
  server.on("end", () => {
    if (streaming) return client.end();
    const raw = Buffer.concat(parts);
    const cut = raw.indexOf("\r\n\r\n");
    if (cut < 0) return client.end(raw);
    const [first, ...lines] = raw.subarray(0, cut).toString("latin1").split("\r\n");
    const headers = Object.fromEntries(lines.map((l) => [l.slice(0, l.indexOf(":")).toLowerCase(), l.slice(l.indexOf(":") + 1).trim()]));
    const reply = { path, status: Number(first.split(" ")[1]), headers, body: raw.subarray(cut + 4) };
    const before = reply.body;
    if (!headers["content-encoding"] && !headers["transfer-encoding"]) alter(reply);
    if (reply.body !== before) reply.headers["content-length"] = String(reply.body.length);
    const head = Object.entries(reply.headers).map(([k, v]) => `${k}: ${v}`).join("\r\n");
    client.end(Buffer.concat([Buffer.from(`HTTP/1.1 ${reply.status} ${first.split(" ").slice(2).join(" ")}\r\n${head}\r\n\r\n`, "latin1"), reply.body]));
  });
  for (const s of [client, server]) s.on("error", () => { client.destroy(); server.destroy(); });
  client.on("close", () => server.destroy());
}).listen(listen, "127.0.0.1");
