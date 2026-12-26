import { createInterface } from "node:readline";

import { BrowserBlocked, closeActiveBrowsers, LoginNeeded, loginNeeded, openLoggedInTab, type Tab } from "./browser";
import { claimAndLink } from "./fab";
import { exportMixamo, MIXAMO, onMixamo } from "./mixamo";

const FAB = "https://www.fab.com";
const tabs = new Map<string, Tab>();
let keepBrowser = false;

const tabOf = async (site: string) => {
  const open = tabs.get(site) ?? (await openLoggedInTab(site));
  tabs.set(site, open);
  return open;
};
const mixamoTab = async (fresh: boolean) => {
  const stale = fresh ? tabs.get(MIXAMO) : undefined;
  if (stale) tabs.delete(MIXAMO);
  const tab = await tabOf(MIXAMO);
  await stale?.close();
  return tab;
};

const answers: Record<string, (ask: any) => Promise<unknown>> = {
  "fab-link": async ({ uid, offer, file }) => {
    const got = await claimAndLink(await tabOf(FAB), uid, offer ?? null, file);
    if (got.login) throw loginNeeded("fab.com");
    return got;
  },
  "mixamo-export": ({ id, inplace }) => onMixamo(mixamoTab, (tab) => exportMixamo(tab, id, inplace)),
};

let closing: Promise<void> | undefined;
const close = (keep: boolean) =>
  (closing ??= (async () => {
    for (const tab of tabs.values()) await tab.close(keep).catch(() => undefined);
    if (!keep) await closeActiveBrowsers().catch(() => undefined);
  })());
process.on("SIGINT", () => void close(false).finally(() => process.exit(130)));
process.on("SIGTERM", () => void close(false).finally(() => process.exit(143)));

for await (const line of createInterface({ input: process.stdin })) {
  const ask = JSON.parse(line);
  try {
    keepBrowser = false;
    console.log(JSON.stringify({ answer: await answers[ask.work]!(ask) }));
  } catch (e) {
    keepBrowser = e instanceof BrowserBlocked && e.keepOpen;
    console.log(
      JSON.stringify({
        error: e instanceof Error ? e.message : String(e),
        blocked: e instanceof BrowserBlocked,
        login: e instanceof LoginNeeded,
      }),
    );
  }
}
await close(keepBrowser);
process.exit(0);
