// Puts the four parts of measure.mjs into one file and prints them as tables.
//   bun report.mjs <folder of measure.mjs> <file to write>
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [folder, target] = process.argv.slice(2);
const parts = Object.fromEntries(["full-deep", "full-plain", "lite-deep", "lite-plain"].map((n) => [n, JSON.parse(readFileSync(join(folder, `${n}.json`), "utf8"))]));
writeFileSync(target, `${JSON.stringify(parts, null, 1)}\n`);
const kb = (n) => `${Math.round((n ?? 0) / 1000)} kB`;
const middle = (list) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)];
for (const server of ["full", "lite"]) {
  const deep = parts[`${server}-deep`], plain = parts[`${server}-plain`];
  console.log(`\n# ${server}\nserver started in ${plain.started} ms`);
  for (const mark of Object.keys(plain.visits[0].marks)) {
    const all = plain.visits.map((v) => v.marks[mark]);
    console.log(`${mark}: first ${Math.round(plain["first visit"].marks[mark])} ms, then median ${Math.round(middle(all))} ms (${Math.round(Math.min(...all))} - ${Math.round(Math.max(...all))}, ${all.length} visits)`);
  }
  const blocks = (v) => v.long.reduce((n, l) => n + l.ms - 50, 0);
  console.log(`main thread blocked over 50 ms: median ${middle(plain.visits.map(blocks))} ms, longest block median ${middle(plain.visits.map((v) => Math.max(0, ...v.long.map((l) => l.ms))))} ms`);
  for (const which of ["first visit", "second visit"]) {
    const v = deep[which], ready = Math.max(...Object.values(v.marks));
    const groups = Object.groupBy(v.requests, (r) => `${r.at <= ready ? "until ready" : "after"} ${r.url.startsWith("/api/") ? "api" : r.type}`);
    console.log(`\n## ${which}`);
    for (const [name, list] of Object.entries(groups)) console.log(`${name}: ${list.length}, ${kb(list.reduce((n, r) => n + (r.bytes ?? 0), 0))} unpacked, ${kb(list.reduce((n, r) => n + (r.sent ?? 0), 0))} sent, ${list.filter((r) => r.cache).length} from the cache`);
    console.log(`workers ${v.workers.length}, streams ${v.streams.length}, sound contexts ${v.audio.length}, sounds decoded ${v.decoded.length} (${kb(v.decoded.reduce((n, d) => n + (d.memory ?? 0), 0))} in memory)`);
    console.log(`graphics contexts ${v.contexts.map((c) => `${c.type} ${c.size} at ${c.at} ms`).join("; ") || "none"}; ${JSON.stringify(v.graphics)}; elements ${v.elements}; ${JSON.stringify(v.script)}`);
    for (const l of v.long) console.log(`block at ${l.at} ms for ${l.ms} ms: ${l.functions?.slice(0, 3).join("; ")}`);
    for (const [when, m] of [["ready", v.usable], ["after 30 s", v.rest.memory]]) console.log(`memory ${when}: ${["page", "graphics", "browser", "server", "server's programs"].map((p) => `${p} ${m[p].own} MB own, ${m[p].mb} MB held`).join("; ")}`);
    const { memory: _, ...rest } = v.rest;
    console.log(`at rest: ${JSON.stringify(rest)}`);
  }
  console.log("\n## the server");
  for (const l of deep.server) if (l.watch) console.log(`${l.at} ms watches ${l.watch}${l.recursive ? " and all below" : ""}`); else if (l.program) console.log(`${l.at} ms starts ${l.program.join(" ").slice(0, 160)}`);
}
