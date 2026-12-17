import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

import { CHROME_HYGIENE_ARGV, createWebViewProfile, removeProfileDir } from "../../../scripts/webview-profile.ts";

const CHROME_ARGV = [
  "--enable-unsafe-swiftshader",
  "--use-angle=swiftshader",
  ...CHROME_HYGIENE_ARGV,
];

let sharedProfileDir: string | null = null;
let exitHooksRegistered = false;

function resolveChromePath(): string | undefined {
  const repoRoot = resolve(import.meta.dir, "../../..");
  const exe = process.platform === "win32" ? "chrome-headless-shell.exe" : "chrome-headless-shell";
  const candidate = join(repoRoot, "vault/tools/chrome-headless-shell", exe);
  return existsSync(candidate) ? candidate : undefined;
}

function releaseSharedChrome() {
  const dir = sharedProfileDir;
  sharedProfileDir = null;
  try {
    Bun.WebView.closeAll();
  } catch {
    void 0;
  }
  if (dir) removeProfileDir(dir);
}

function registerExitHooks() {
  if (exitHooksRegistered) return;
  exitHooksRegistered = true;
  process.once("beforeExit", releaseSharedChrome);
  process.once("exit", releaseSharedChrome);
}

function ensureSharedProfileDir(): string {
  if (!sharedProfileDir) {
    sharedProfileDir = createWebViewProfile("film-stage-chrome-");
    registerExitHooks();
  }
  return sharedProfileDir;
}

export async function openPage(
  entry: string,
  extra?: (req: Request) => Response | undefined,
  options?: { plugins?: Bun.BunPlugin[] },
) {
  const built = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    plugins: options?.plugins,
  });
  if (!built.success) throw new AggregateError(built.logs, `could not bundle ${entry}`);
  const files = new Map(built.outputs.map((o) => [o.path.replace(/^\.\//, "/"), o]));
  const entryJs = built.outputs.find((o) => o.kind === "entry-point")!.path.replace(/^\.\//, "/");
  const links = [...files.keys()]
    .filter((p) => p.endsWith(".css"))
    .map((p) => `<link rel="stylesheet" href="${p}">`);
  const server = Bun.serve({
    port: 0,
    fetch: (req) => {
      const response = extra?.(req);
      if (response) return response;
      const file = files.get(new URL(req.url).pathname);
      if (file) return new Response(file);
      return new Response(
        `<!doctype html>${links.join("")}<script type="module" src="${entryJs}"></script>`,
        {
          headers: { "content-type": "text/html" },
        },
      );
    },
  });
  let closed = false;
  let closeView = () => {};
  const close = () => {
    if (closed) return;
    closed = true;
    try {
      closeView();
    } finally {
      server.stop(true);
    }
  };
  try {
    const profileDir = ensureSharedProfileDir();
    const chromePath = resolveChromePath();
    const backend: { type: "chrome"; argv: string[]; path?: string } = chromePath
      ? { type: "chrome", path: chromePath, argv: CHROME_ARGV }
      : { type: "chrome", argv: CHROME_ARGV };
    const view = new Bun.WebView({
      backend,
      dataStore: { directory: profileDir },
    });
    closeView = () => view.close();
    await view.navigate(server.url.href);
    return {
      run: <T>(expr: string) => view.evaluate(expr) as Promise<T>,
      close,
    };
  } catch (err) {
    close();
    throw err;
  }
}
