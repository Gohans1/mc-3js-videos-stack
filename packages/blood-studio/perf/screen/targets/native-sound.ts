import { resolve } from "node:path";

import type { ScreenTarget } from "../types";

export default ({ exe }: { exe?: string }): ScreenTarget => {
  if (!exe) throw new Error("--target native-sound needs --exe <path to the app>");
  return {
    id: "native-sound",
    size: [1600, 900],
    gpu: true,
    command: () => `"${resolve(exe)}" --port 8792`,
    plan: [
      "sleep 4000",
      "click 1400 32",
      "sleep 300",
      "type chest open",
      "sleep 1500",
      "listen",
      "click 350 140",
      "heard input.playSound.heardMs 5000",
      "sleep 1500",
      "mem afterSound",
    ],
  };
};
