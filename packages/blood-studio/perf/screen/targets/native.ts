import { dirname, resolve } from "node:path";

import type { ScreenTarget } from "../types";

export default ({ exe }: { exe?: string }): ScreenTarget => {
  if (!exe) throw new Error("--target native needs --exe <path to the app>");
  return {
    id: "native",
    size: [1600, 900],
    gpu: true,
    command: () => `"${resolve(exe)}"`,
    payload: [dirname(resolve(exe))],
    plan: [
      "until launch.usableMs 0 0 480 722 60000 launch @usable",
      "sleep 3000",
      "mem afterLoad",
      "idle idle.cpuMsPerS 10000",
    ],
  };
};
