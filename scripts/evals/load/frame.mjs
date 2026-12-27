import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { cliArgs, needFilm } from "../../../packages/live-studio/src/cli.mjs";
import { acquireGpuRenderLock } from "../../../packages/live-studio/src/gpu-lock.mjs";
import { CHROME_HYGIENE_ARGV, createWebViewProfile, removeProfileDir } from "../../webview-profile.ts";

const here = dirname(fileURLToPath(import.meta.url));
const args = cliArgs(
  `Measure frame scheduling in a real browser.
  bun scripts/evals/load/frame.mjs [--film <path>]
--film selects a film directory. Defaults to the current directory.
Writes scripts/evals/load/runs/frame-*/ evidence; stops after 180 seconds. No paid requests.`,
  ["--film <path>"],
  0,
);
const filmArg = args.indexOf("--film");
const film = needFilm(filmArg === -1 ? process.cwd() : resolve(args[filmArg + 1]));
const dir = join(here, "runs", `frame-${new Date().toISOString().replaceAll(/[:.]/g, "-")}`);
mkdirSync(dir, { recursive: true });
const result = {
  complete: false,
  scope: "Film at 960x540 draft; paired shadow scheduling in one renderer",
  trials: [],
};
const save = () => writeFileSync(join(dir, "results.json"), JSON.stringify(result, null, 2));
const WebViewCtor = globalThis.__frameWebView ?? Bun.WebView;
let server, view, gpuLock, tmpProfile;
let cleaned = false;
let stop;
const cleanup = () => {
  if (cleaned) return;
  cleaned = true;
  clearTimeout(stop);
  const hadView = Boolean(view);
  try {
    view?.close();
  } catch {}
  view = null;
  if (hadView && typeof WebViewCtor?.closeAll === "function") {
    try {
      WebViewCtor.closeAll();
    } catch {}
  }
  try {
    server?.stop(true);
  } catch {}
  try {
    gpuLock?.release();
  } catch {}
  gpuLock = null;
  if (tmpProfile) {
    const profileDir = tmpProfile;
    tmpProfile = null;
    removeProfileDir(profileDir);
  }
};
const onSignal = (code) => {
  try {
    save();
  } catch {}
  cleanup();
  process.exit(code);
};
process.on("SIGINT", () => onSignal(130));
process.on("SIGTERM", () => onSignal(143));
stop = setTimeout(() => {
  save();
  cleanup();
  process.exit(1);
}, 180000);
try {
  const built = await Bun.build({
    entrypoints: [join(here, "frame-page.ts")],
    target: "browser",
    plugins: [
      {
        name: "film",
        setup(build) {
          build.onResolve({ filter: /^film\/(edit|scene)$/ }, ({ path }) => ({
            path: join(film, "src", `${path.slice("film/".length)}.ts`),
          }));
        },
      },
    ],
  });
  if (!built.success) throw new AggregateError(built.logs, "Could not bundle frame eval");
  const files = new Map(built.outputs.map((o) => [o.path.replace(/^\.\//, "/"), o]));
  const entry = built.outputs.find((o) => o.kind === "entry-point").path.replace(/^\.\//, "/");
  const css = [...files.keys()]
    .filter((p) => p.endsWith(".css"))
    .map((p) => `<link rel="stylesheet" href="${p}">`)
    .join("");
  const publicDir = join(film, "assets/public");
  const serveFn = globalThis.__frameServe ?? Bun.serve;
  server = serveFn({
    port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname,
        output = files.get(path);
      if (output) return new Response(output);
      if (path === "/")
        return new Response(`<!doctype html>${css}<script type="module" src="${entry}"></script>`, {
          headers: { "content-type": "text/html" },
        });
      const file = resolve(publicDir, `.${decodeURIComponent(path)}`),
        rel = relative(publicDir, file);
      if (isAbsolute(rel) || rel.startsWith("..")) return new Response(null, { status: 403 });
      const asset = Bun.file(file);
      return (await asset.exists()) ? new Response(asset) : new Response(null, { status: 404 });
    },
  });
  gpuLock = await acquireGpuRenderLock({
    film,
    what: "eval:load:frame",
    handleSignals: false,
  });
  tmpProfile = createWebViewProfile("frame-eval-chrome-");
  view = new WebViewCtor({
    backend: {
      type: "chrome",
      argv: [
        "--use-gl=angle",
        "--use-angle=d3d11",
        "--enable-gpu",
        "--ignore-gpu-blocklist",
        ...CHROME_HYGIENE_ARGV,
      ],
    },
    dataStore: { directory: tmpProfile },
  });
  await view.navigate(server.url.href);
  for (let i = 0; !(await view.evaluate("!!window.frameReady")); i++) {
    if (i > 300) throw new Error("Frame scene not ready after 60 seconds");
    await Bun.sleep(200);
  }
  result.environment = await view.evaluate("window.frameEnvironment");
  for (let i = 0; i < 3; i++) {
    result.trials.push(await view.evaluate("shadowTrial()"));
    save();
  }
  result.complete = true;
  save();
  console.log(
    JSON.stringify({
      file: join(dir, "results.json"),
      environment: result.environment,
      same: result.trials[0]?.same,
    }),
  );
} catch (error) {
  result.error = String(error);
  save();
  throw error;
} finally {
  cleanup();
}
