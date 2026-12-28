// node blood/lib/js/path_cases.mjs > blood/lib/js/path_cases.json
import { win32 } from "node:path";

process.chdir("C:\\");
const whole = [
  "C:\\", "C:/", "c:\\a", "C:\\a", "C:\\a\\", "C:\\A\\b", "C:\\a\\b\\c.txt", "C:\\ab", "C:\\a\\..\\x", "C:\\É\\b",
  "C:\\é\\B", "C:\\İ\\b", "C:\\i\\b", "D:\\", "D:\\a\\b", "\\\\srv\\share", "\\\\srv\\share\\", "\\\\srv\\share\\a\\b",
  "\\\\SRV\\share\\a", "\\\\srv\\other\\a", "\\\\box\\share\\a", "\\\\?\\C:\\a", "\\\\?\\C:\\a\\b", "\\\\.\\pipe\\x",
];
const parts = [
  "", ".", "..", "a", "a\\", "a/b", "a\\\\b", "./a", "../a", "..\\..\\..\\..\\x", "a/./b/../c", "a/..", ".a", "a.", "a b.json",
  "/", "\\", "/a", "\\a\\b", "//", "//a", "//a/", "//a//b", "C:", "C:a", "C:..", "D:", "D:y", "d:\\y", "C:.", "...", "a:b",
];
const rows = [];
for (const f of ["resolve", "relative"])
  for (const a of whole) for (const b of f === "relative" ? whole : [...parts, ...whole]) rows.push([f, a, b, win32[f](a, b)]);
for (const a of [...parts, ...whole]) {
  for (const b of parts) rows.push(["join", a, b, win32.join(a, b)]);
  rows.push(["parent", a, "", win32.dirname(a)], ["name", a, "", win32.basename(a)]);
}
process.stdout.write(`[\n${rows.map((r) => JSON.stringify(r)).join(",\n")}\n]\n`);
