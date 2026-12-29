import sharp from "sharp";

import { acquireGpuRenderLock } from "../../../../live-studio/src/gpu-lock.mjs";
import { type Browser, type CdpParams, findChrome, launchChrome } from "../../../perf/cdp";
import type { Item } from "../store";
import type { PictureRequest } from "./request";
import { serveStage, type StageServer } from "./server";

const WORK_PER_BROWSER = 1200;
const WORK: Partial<Record<PictureRequest["recipe"], number>> = { view: 6, preset: 6 };
const LONGEST_MS = 90_000;

type Page = { browser: Browser; session: string; work: number; leave: () => void };

export class PictureStage {
  readonly #items: readonly Item[];
  #server: StageServer | null = null;
  #page: Page | null = null;

  constructor(items: readonly Item[]) {
    this.#items = items;
  }

  async draw(request: PictureRequest): Promise<sharp.Sharp> {
    if (this.#page && this.#page.work >= WORK_PER_BROWSER) await this.#closePage();
    this.#page ??= await this.#open();
    const page = this.#page;
    page.work += WORK[request.recipe] ?? 1;
    try {
      const { result, exceptionDetails } = await page.browser.cdp.send(
        "Runtime.evaluate",
        { expression: `window.draw(${JSON.stringify(request)})`, awaitPromise: true, returnByValue: true } satisfies CdpParams,
        page.session,
        LONGEST_MS,
      );
      if (exceptionDetails) throw new DrawError(exceptionDetails.exception?.description?.split("\n")[0] ?? exceptionDetails.text);
      return sharp(Buffer.from(result.value.slice(result.value.indexOf(",") + 1), "base64"));
    } catch (error) {
      if (!(error instanceof DrawError)) await this.#closePage();
      throw error;
    }
  }

  async close(): Promise<void> {
    await this.#closePage();
    this.#server?.close();
    this.#server = null;
  }

  async #open(): Promise<Page> {
    this.#server ??= await serveStage(this.#items);
    const { release } = await acquireGpuRenderLock({ film: "blood-studio", what: "pictures", log: console.log });
    try {
      return await this.#launch(this.#server.url, release);
    } catch (error) {
      release();
      throw error;
    }
  }

  async #launch(url: string, leave: () => void): Promise<Page> {
    const browser = await launchChrome({ chrome: findChrome(), headed: false, width: 760, height: 560 });
    const { cdp } = browser;
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId: session } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    await cdp.send("Page.enable", {}, session);
    await cdp.send("Runtime.enable", {}, session);
    if (process.env.BLOOD_PICTURES_LOG) {
      cdp.on("Runtime.consoleAPICalled", ({ type, args }) => console.log(`[page ${type}]`, ...args.map((arg: any) => String(arg.value ?? arg.description).slice(0, 300))));
      await cdp.send("Network.enable", {}, session);
      cdp.on("Network.responseReceived", ({ response }) => response.status >= 400 && console.log(`[page ${response.status}] ${response.url}`));
    }
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 720, height: 450, deviceScaleFactor: 1, mobile: false }, session);
    const loaded = new Promise<boolean>((resolve) => cdp.on("Page.loadEventFired", () => resolve(true)));
    await cdp.send("Page.navigate", { url }, session);
    if (!(await Promise.race([loaded, Bun.sleep(LONGEST_MS)]))) {
      await browser.close();
      throw new Error("the drawing page did not load");
    }
    return { browser, session, work: 0, leave };
  }

  async #closePage(): Promise<void> {
    const page = this.#page;
    this.#page = null;
    await page?.browser.close();
    page?.leave();
  }
}

export class DrawError extends Error {}
