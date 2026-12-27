import { readFileSync, readdirSync } from "node:fs";
import { cloudflare } from "@cloudflare/vite-plugin";
import { type Plugin, defineConfig } from "vite";

const SURFACE = new URL("./.surface/", import.meta.url);

const surfaceFiles = (): Plugin => ({
  name: "surface-files",
  apply: "build",
  buildStart() {
    for (const fileName of readdirSync(SURFACE)) {
      this.emitFile({ type: "asset", fileName, source: readFileSync(new URL(fileName, SURFACE)) });
    }
  },
});

const isThreeCoreModule = (id: string): boolean =>
  /node_modules[\\/]three[\\/]build[\\/]/.test(id);

const isCloudflareBuild = process.env.CLOUDFLARE_VITE_FORCE_BUILD_OUTPUT === "true";

export default defineConfig({
  plugins: isCloudflareBuild
    ? [surfaceFiles(), cloudflare({ types: { generate: false } })]
    : [surfaceFiles()],
  build: {
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      input: { engine: "src/page.ts" },
      preserveEntrySignatures: "strict",
      output: {
        entryFileNames: "[name].js",
        codeSplitting: {
          groups: [{ name: "three", test: isThreeCoreModule, priority: 25 }],
        },
      },
    },
  },
});
