import { appendFileSync } from "node:fs";

export const note = (what) =>
  appendFileSync(process.env.SPEC_ENTRY_NOTES, `${JSON.stringify({ at: Date.now(), pid: process.pid, ...what })}\n`);
