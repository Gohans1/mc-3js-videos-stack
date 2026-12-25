/** Holds the machine's one GPU lock until stdin closes: prints `held` when it is ours. */
// @ts-expect-error gpu-lock.d.mts does not declare it
import { acquireGpuRenderLock } from "../../../packages/live-studio/src/gpu-lock.mjs";

const lock = await acquireGpuRenderLock({ film: "golden", what: process.argv[2] ?? "capture", command: "tools/golden capture", log: (line: string) => console.error(line) });
console.log("held");
for await (const _chunk of process.stdin);
await lock.release();
process.exit(0);
