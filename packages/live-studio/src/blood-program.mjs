import { fileURLToPath } from "node:url";

export const bloodProgram = (name) =>
  fileURLToPath(new URL(`../../../dist/bin/${name}.exe`, import.meta.url));
