import { existsSync } from "node:fs";

import {
  CHROME_HYGIENE_ARGV,
  createWebViewProfile,
  flushPendingProfileRemovals,
  removeProfileDir,
} from "../../../../scripts/webview-profile.ts";

export const SWIFTSHADER_WEBVIEW_FLAGS = [...CHROME_HYGIENE_ARGV];

let sharedProfileDir = null;
let activeViews = 0;
let needsPipeDrain = false;

const releaseSharedChrome = () => {
  const dir = sharedProfileDir;
  sharedProfileDir = null;
  needsPipeDrain = true;
  try {
    Bun.WebView.closeAll();
  } catch {}
  if (dir) removeProfileDir(dir);
};

const ensureSharedProfileDir = () => {
  if (!sharedProfileDir) {
    sharedProfileDir = createWebViewProfile("live-studio-webview-");
  }
  return sharedProfileDir;
};

export async function profileRemoved(dir, within = 60_000) {
  const deadline = Date.now() + within;
  while (existsSync(dir) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    flushPendingProfileRemovals();
  }
  return !existsSync(dir);
}

export async function createSwiftShaderWebView(options = {}) {
  const { width, height, console: consoleHandler, webgl = false, extraArgv = [], ...rest } =
    options;
  if (needsPipeDrain) {
    needsPipeDrain = false;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  const profileDir = ensureSharedProfileDir();
  const gpuFlags = webgl
    ? ["--use-gl=angle", "--enable-unsafe-swiftshader", "--use-angle=swiftshader"]
    : ["--disable-gpu", "--enable-unsafe-swiftshader", "--use-angle=swiftshader"];
  const argv = [...gpuFlags, ...SWIFTSHADER_WEBVIEW_FLAGS, ...extraArgv];

  let view;
  try {
    view = new Bun.WebView({
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(consoleHandler !== undefined ? { console: consoleHandler } : {}),
      ...rest,
      backend: { type: "chrome", argv },
      dataStore: { directory: profileDir },
    });
  } catch (err) {
    if (activeViews === 0 && sharedProfileDir === profileDir) {
      sharedProfileDir = null;
      removeProfileDir(profileDir);
    }
    throw err;
  }

  activeViews++;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    process.off("exit", close);
    try {
      view.close();
    } catch {}
    activeViews = Math.max(0, activeViews - 1);
    if (activeViews === 0) releaseSharedChrome();
  };
  process.on("exit", close);

  const overrides = {
    view,
    profileDir,
    close,
    async navigate(url) {
      try {
        return await view.navigate(url);
      } catch (err) {
        close();
        throw err;
      }
    },
  };
  return new Proxy(overrides, {
    get(target, prop, receiver) {
      if (Reflect.has(target, prop)) return Reflect.get(target, prop, receiver);
      const val = Reflect.get(view, prop, view);
      return typeof val === "function" ? val.bind(view) : val;
    },
  });
}
