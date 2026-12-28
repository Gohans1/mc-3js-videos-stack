import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadKillProcess } from "../../../scripts/kill-process.ts";
import {
  CHROME_HYGIENE_ARGV,
  createWebViewProfile,
  removeProfileDir,
} from "../../../scripts/webview-profile.ts";

const CHROME_ARGV = [
  "--headless",
  "--enable-unsafe-webgpu",
  "--use-webgpu-adapter=swiftshader",
  "--remote-debugging-port=0",
  "--disable-background-timer-throttling",
  "--disable-renderer-backgrounding",
  ...CHROME_HYGIENE_ARGV,
  "about:blank",
];

let sharedChrome: Promise<string> | null = null;

function resolveChromePath(): string {
  const found = [
    process.env.CHROME,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    process.env.LOCALAPPDATA && `${process.env.LOCALAPPDATA}/Google/Chrome/Application/chrome.exe`,
    Bun.which("google-chrome"),
    Bun.which("chromium"),
  ].find((path): path is string => !!path && existsSync(path));
  if (!found) throw new Error("GPU tests need full Chrome: install it or set CHROME to its path");
  return found;
}

function readPort(file: string): string[] {
  try {
    return readFileSync(file, "utf8").split("\n");
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "EBUSY") return [];
    throw error;
  }
}

async function launchChrome(): Promise<string> {
  const { attachChildToKillOnExit, killProcessTree } = await loadKillProcess();
  const profileDir = createWebViewProfile("film-stage-chrome-");
  const chrome = Bun.spawn([resolveChromePath(), `--user-data-dir=${profileDir}`, ...CHROME_ARGV], {
    stdio: ["ignore", "ignore", "ignore"],
  });
  attachChildToKillOnExit(chrome.pid);
  chrome.unref();
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    try {
      Bun.WebView.closeAll();
    } catch {
      void 0;
    }
    killProcessTree(chrome.pid, () => chrome.kill());
    removeProfileDir(profileDir);
  };
  process.once("beforeExit", release);
  process.once("exit", release);
  const portFile = join(profileDir, "DevToolsActivePort");
  for (let waited = 0; waited < 30_000; waited += 25) {
    const [port, path] = readPort(portFile);
    if (port && path) return `ws://127.0.0.1:${port}${path.trim()}`;
    if (chrome.exitCode !== null) throw new Error(`Chrome exited with ${chrome.exitCode}`);
    await Bun.sleep(25);
  }
  throw new Error("Chrome opened no debugging port in 30s");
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
        `<!doctype html>${links.join("")}<script>const pageErrors = [];addEventListener("error", (e) => pageErrors.push(String(e.error?.stack ?? e.message)));addEventListener("unhandledrejection", (e) => pageErrors.push(String(e.reason?.stack ?? e.reason)));</script><script type="module" src="${entryJs}"></script>`,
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
    sharedChrome ??= launchChrome();
    const view = new Bun.WebView({ backend: { type: "chrome", url: await sharedChrome } });
    closeView = () => view.close();
    await view.navigate(server.url.href);
    const errors = (await view.evaluate("pageErrors")) as string[];
    if (errors.length > 0) throw new Error(`${entry} failed to load:\n${errors.join("\n")}`);
    return {
      run: <T>(expr: string) => view.evaluate(expr) as Promise<T>,
      close,
    };
  } catch (err) {
    close();
    throw err;
  }
}
