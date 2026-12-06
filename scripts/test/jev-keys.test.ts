import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const JEV_DIR = join(import.meta.dir, "../../packages/clip-catalog");

let answers: Record<string, "ok" | "spent" | "refused" | "busy" | "down" | "badjson"> = {};
let burst = "1";
const asked: string[] = [];
const ok = () => Response.json({ answers: { q: { noul: 0.9 } }, usage: { cost: 0 } });
const server = Bun.serve({
  port: 0,
  async fetch(req) {
    await req.text();
    const key = req.headers.get("authorization")?.replace("Bearer ", "") ?? "";
    asked.push(key);
    const a = answers[key];
    const again = asked.filter((k) => k === key).length > 1;
    if (a === "ok" || ((a === "busy" || a === "down" || a === "badjson") && again)) return ok();
    return a === "busy"
      ? new Response("RateLimitError", { status: 429, headers: { "Retry-After": burst } })
      : a === "down"
        ? new Response("Bad Gateway", { status: 503 })
        : a === "badjson"
          ? new Response("<html>bad gateway</html>", { status: 200 })
          : a === "refused"
            ? new Response("This API key can't call models", { status: 403 })
            : new Response("FreeUsageLimitError", {
                status: 429,
                headers: { "Retry-After": "3600" },
              });
  },
});
let connections = 0;
const handledSockets = new WeakSet();
const flaky = Bun.listen({
  hostname: "127.0.0.1",
  port: 0,
  socket: {
    async data(socket) {
      if (handledSockets.has(socket)) return;
      handledSockets.add(socket);
      if (connections++ === 0) return void socket.end();
      const res = await ok().text();
      socket.end(
        `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${res.length}\r\nConnection: close\r\n\r\n${res}`,
      );
    },
  },
});
const temps: string[] = [];
afterAll(() => {
  server.stop(true);
  flaky.stop(true);
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

const home = (zen: string, paid = "") => {
  const dir = mkdtempSync(join(tmpdir(), "jev-home-"));
  temps.push(dir);
  mkdirSync(join(dir, ".secrets"));
  writeFileSync(join(dir, ".secrets/zen.env"), zen);
  if (paid) writeFileSync(join(dir, ".secrets/paid.env"), paid);
  return dir;
};
const ask = async (dir: string, url = server.url.href) => {
  const py = `import sys, json; sys.path.insert(0, ${JSON.stringify(JEV_DIR)}); import jev
nap = jev.time.sleep
jev.time.sleep = lambda s: nap(min(s, 0.01)) if s >= 0 else nap(s)
jev.ROUTES = [("Zen", "${url}systemone", "jev", "JEV_TEST_ZEN", "zen.env"),
              ("Paid", "${url}systemone", "jev", "JEV_TEST_PAID", "paid.env")]
print(json.dumps(jev.Jev().ask("state", {})))`;
  const env = { ...process.env, HOME: dir, USERPROFILE: dir };
  delete env.JEV_TEST_ZEN;
  delete env.JEV_TEST_PAID;
  const p = Bun.spawn(["python", "-I", "-c", py], { env, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([
    new Response(p.stdout).text(),
    new Response(p.stderr).text(),
    p.exited,
  ]);
  return { code, out, err };
};

test("quota exhaustion redacts keys, fails over across routes, remembers spent routes, and tries them last", async () => {
  answers = { z1: "spent", z2: "ok", p1: "ok" };
  asked.length = 0;
  const dir = home("OPENCODE_API_KEY=z1\nOPENCODE_API_KEY=z2\n", "p1\n");
  const r1 = await ask(dir);
  expect(r1.code).toBe(0);
  expect(JSON.parse(r1.out)).toEqual({ q: { noul: 0.9 } });
  expect(asked).toEqual(["z1", "p1"]);
  expect(r1.err).toContain("Jev: Zen quota spent");
  expect(r1.err).not.toContain("z1");

  answers = { z1: "ok", p1: "spent" };
  asked.length = 0;
  const r2 = await ask(dir);
  expect(r2.code).toBe(0);
  expect(asked).toEqual(["p1", "z1"]);
}, 15000);

test("refused keys advance within the route and exhausted routes report wait time", async () => {
  answers = { z1: "refused", z2: "ok" };
  asked.length = 0;
  const r1 = await ask(home("z1\nz2\n"));
  expect(r1.code).toBe(0);
  expect(asked).toEqual(["z1", "z2"]);

  answers = { z1: "spent", z2: "ok", p1: "spent", p2: "ok" };
  asked.length = 0;
  const r2 = await ask(home("z1\nz2\n", "p1\np2\n"));
  expect(r2.code).not.toBe(0);
  expect(r2.err).toContain("Zen quota is exhausted");
  expect(r2.err).toContain("Paid quota is exhausted");
  expect(asked).toEqual(["z1", "p1"]);
}, 15000);

test.each([
  ["HTTP-date Retry-After", "busy", "Wed, 21 Oct 2015 07:28:00 GMT"],
  ["server 503", "down", ""],
  ["non-JSON 200 body", "badjson", ""],
] as const)("transient fault retried on same key (%s)", async (_, fault, after) => {
  answers = { z1: fault };
  burst = after;
  asked.length = 0;
  const r = await ask(home("z1\n"));
  expect(r.code, r.err).toBe(0);
  expect(asked).toEqual(["z1", "z1"]);
}, 15000);

test("connection dropped before response headers is retried", async () => {
  connections = 0;
  answers = { z1: "ok" };
  const r = await ask(home("z1\n"), `http://127.0.0.1:${flaky.port}/`);
  expect(r.code, r.err).toBe(0);
  expect(connections).toBe(2);
}, 15000);
