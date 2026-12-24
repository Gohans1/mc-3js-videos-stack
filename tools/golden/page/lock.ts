/** Waits for free memory, then holds the machine's one GPU lock until stdin closes: prints `held` when it is ours. */
import { freemem } from "node:os";

// @ts-expect-error gpu-lock.d.mts does not declare it
import { acquireGpuRenderLock } from "../../../packages/live-studio/src/gpu-lock.mjs";

const NEEDED = 3 * 2 ** 30;

for (let told = false; freemem() < NEEDED; told = true) {
  if (!told) console.error(`waiting for 3 GB of free memory, ${(freemem() / 2 ** 30).toFixed(1)} GB now`);
  await Bun.sleep(5000);
}
const lock = await acquireGpuRenderLock({ film: "golden", what: process.argv[2] ?? "capture", command: "tools/golden capture", log: (line: string) => console.error(line) });
console.log("held");
for await (const _chunk of process.stdin);
await lock.release();
process.exit(0);
