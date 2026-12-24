// Stands in for the `tailscale` program (LIVE_TAILSCALE_BIN): keeps routes in a file and logs every call, so a recording never touches the real tailnet.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.env.SPEC_TAILSCALE_DIR;
const args = process.argv.slice(2);
appendFileSync(join(dir, "calls.log"), `${args.join(" ")}\n`);
const file = join(dir, "routes.json");
const status = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { TCP: {}, Web: {} };
const HOST = "spec-pc.tail0000.ts.net";
if (args[0] === "status") console.log(JSON.stringify({ Self: { DNSName: `${HOST}.` } }));
else if (args.join(" ") === "serve status --json") console.log(JSON.stringify(status));
else if (args[0] === "serve") {
  const port = /^--https=(\d+)$/.exec(args.find((a) => a.startsWith("--https=")) ?? "")?.[1];
  if (args.includes("off")) {
    delete status.TCP[port];
    delete status.Web[`${HOST}:${port}`];
  } else {
    status.TCP[port] = { HTTPS: true };
    status.Web[`${HOST}:${port}`] = { Handlers: { "/": { Proxy: args.at(-1) } } };
  }
  writeFileSync(file, JSON.stringify(status));
} else process.exit(1);
