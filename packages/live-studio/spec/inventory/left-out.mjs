// Prints the ids that are in the first inventory and not in the second: what the Minecraft removal takes away.
// usage: bun inventory/left-out.mjs inventory/items.jsonl <items of the original after the removal> > inventory/left-out.txt
import { readFileSync } from "node:fs";

const ids = (file) => readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line).id);
const [all, kept] = [process.argv[2], process.argv[3]].map(ids);
if (kept.length < all.length * 0.9) throw new Error(`only ${kept.length} of ${all.length} items are left: the second inventory is not whole`);
const still = new Set(kept);
console.log("# Written by left-out.mjs: what the original has and no longer has after the Minecraft removal. The sounds are not among it.");
for (const id of all) if (!still.has(id)) console.log(id);
