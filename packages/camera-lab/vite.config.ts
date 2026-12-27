import { defineConfig } from "vite";

export default defineConfig({
  build: {
    outDir: "dist",
    emptyOutDir: false,
    lib: {
      entry: "web/engine.ts",
      formats: ["es"],
      fileName: () => "engine.js",
    },
    rolldownOptions: {
      output: {
        inlineDynamicImports: true,
      },
    },
    chunkSizeWarningLimit: 2000,
  },
});
