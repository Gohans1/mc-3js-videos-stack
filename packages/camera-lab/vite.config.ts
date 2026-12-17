import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { type Plugin, defineConfig } from "vite";

const stripCssComments = (): Plugin => ({
  name: "strip-css-comments",
  generateBundle(_options, bundle) {
    for (const item of Object.values(bundle)) {
      if (item.type === "asset" && item.fileName.endsWith(".css") && typeof item.source === "string") {
        item.source = item.source.replace(/\/\*[\s\S]*?\*\//g, "");
      }
    }
  },
});

const isReactModule = (id: string): boolean =>
  /node_modules[\\/](?:react|react-dom|scheduler)[\\/]/.test(id);

const isThreeCoreModule = (id: string): boolean =>
  /node_modules[\\/]three[\\/]build[\\/]/.test(id);

const isEagerUiSdkModule = (id: string): boolean => {
  const norm = id.replace(/\\/g, "/");
  return (
    norm.includes("node_modules/@ui-sdk/") &&
    !norm.includes("/dist/page/") &&
    !norm.includes("/components/drawer") &&
    !norm.includes("/foundation/popups/sheet") &&
    !norm.includes("/react/drawer")
  );
};

const isCloudflareBuild = process.env.CLOUDFLARE_VITE_FORCE_BUILD_OUTPUT === "true";

export default defineConfig({
  plugins: isCloudflareBuild
    ? [react(), tailwindcss(), stripCssComments(), cloudflare({ types: { generate: false } })]
    : [react(), tailwindcss(), stripCssComments()],
  build: {
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "react", test: isReactModule, priority: 30 },
            { name: "three", test: isThreeCoreModule, priority: 25 },
            { name: "ui-sdk", test: isEagerUiSdkModule, priority: 20 },
          ],
        },
      },
    },
  },
});
