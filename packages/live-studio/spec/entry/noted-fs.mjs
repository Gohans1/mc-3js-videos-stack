import * as fs from "node:fs";
import { note } from "./note.mjs";

export * from "node:fs";
export const watch = (path, ...rest) => {
  const options = typeof rest[0] === "object" ? rest[0] : {};
  const id = `${Date.now()}-${Math.random()}`;
  const watcher = fs.watch(path, ...rest);
  note({ watch: String(path).replaceAll("\\", "/"), recursive: !!options?.recursive, id });
  const close = watcher.close.bind(watcher);
  watcher.close = () => { note({ unwatch: id }); close(); };
  return watcher;
};
