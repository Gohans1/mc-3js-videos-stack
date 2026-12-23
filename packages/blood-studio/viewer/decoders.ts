import { cpSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const FILES = [
  "basis/basis_transcoder.js",
  "basis/basis_transcoder.wasm",
  "draco/gltf/draco_decoder.wasm",
  "draco/gltf/draco_wasm_wrapper.js",
  "draco/gltf/draco_decoder.js",
];

export function copyDecoders(out: string): void {
  const three = dirname(Bun.resolveSync("three/package.json", import.meta.dir));
  for (const file of FILES) cpSync(join(three, "examples/jsm/libs", file), join(out, basename(file)));
}
