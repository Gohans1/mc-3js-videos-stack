import * as programs from "node:child_process";
import { promisify } from "node:util";
import { note } from "./note.mjs";

export * from "node:child_process";
const told = (run) => (program, ...rest) => {
  const began = Date.now(), child = run(program, ...rest);
  const words = [String(program), ...(Array.isArray(rest[0]) ? rest[0] : [])].map((w) => String(w).slice(0, 300).replaceAll("\\", "/"));
  if (child?.once) {
    note({ program: words, child: child.pid });
    child.once("exit", (code) => note({ ended: child.pid, code, ms: Date.now() - began }));
  } else note({ program: words, blocking: true, ms: Date.now() - began });
  return child;
};
export const spawn = told(programs.spawn);
export const spawnSync = told(programs.spawnSync);
export const execFile = told(programs.execFile);
// `promisify(execFile)` answers with both outputs, which only the program's own version knows.
execFile[promisify.custom] = (program, args, options) =>
  new Promise((done, fail) =>
    execFile(program, args, options, (error, stdout, stderr) => (error ? fail(Object.assign(error, { stdout, stderr })) : done({ stdout, stderr }))));
