import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { closeStaleTailscaleRoutes } from "../src/tailscale-route.mjs";
import { openVoicePlayground } from "../src/voice-playground.mjs";
import { startVoiceMobile } from "../voice-mobile/server";

const tmpDirs: string[] = [];

const makeTempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
};

afterAll(() => {
  for (const dir of tmpDirs) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

const makeTrackedPlayground = (root: string) => {
  const real = openVoicePlayground({
    scope: "global",
    globalDir: root,
    env: {},
    configFile: join(root, "missing.json"),
    secretsFile: join(root, "missing.env"),
  });
  let closeCalls = 0;
  const wrapped = Object.assign(Object.create(Object.getPrototypeOf(real)), real, {
    close() {
      closeCalls += 1;
      real.close();
    },
  });
  return { playground: wrapped, getCloseCalls: () => closeCalls };
};

const expectUnreachable = async (url: URL) => {
  let failed = false;
  try { await fetch(url); } catch { failed = true; }
  expect(failed).toBe(true);
};

describe("Wave-18 Fix 2: stale-PID Tailscale route cleanup", () => {
  test(
    "closeStaleTailscaleRoutes closes only recorded ports still proxying to info.port",
    async () => {
      const closed: number[] = [];
      const status = {
        Web: {
          "box.tail1.ts.net:8443": { Handlers: { "/": { Proxy: "http://127.0.0.1:5321" } } },
          "box.tail1.ts.net:8444": { Handlers: { "/": { Proxy: "http://127.0.0.1:5999" } } },
          "box.tail1.ts.net:8445": { Handlers: { "/": { Proxy: "http://127.0.0.1:5321" } } },
        },
      };

      const result = await closeStaleTailscaleRoutes(
        { port: 5321, openedTailscalePorts: [8443, 8444, 8443, 8446] },
        {
          readStatus: async () => status,
          closeRouteFn: async (p: number) => {
            closed.push(p);
            return true;
          },
        },
      );
      expect(result).toEqual([8443]);
      expect(closed).toEqual([8443]);

      const offline = await closeStaleTailscaleRoutes(
        { port: 5321, openedTailscalePorts: [8443] },
        {
          readStatus: async () => null,
          closeRouteFn: async (p: number) => {
            closed.push(p);
            return true;
          },
        },
      );
      expect(offline).toEqual([]);
      expect(closed).toEqual([8443]);
    },
    20_000,
  );
});

describe("Wave-18 Fix 3: voice-mobile server close(), EADDRINUSE rollback, and browserBundle recovery", () => {
  test(
    "startVoiceMobile close() is idempotent, closes owned playground only, rolls back on EADDRINUSE, and recovers from failed browserBundle",
    async () => {
      const expectRejects = async (fn: () => Promise<unknown>) => {
        try {
          await fn();
          return undefined;
        } catch (err) {
          return err;
        }
      };

      const failOwned = makeTrackedPlayground(makeTempDir("voice-mobile-w18-fail-"));
      const buildErr = await expectRejects(() =>
        startVoiceMobile({
          port: 0,
          openPlayground: () => failOwned.playground,
          buildBrowser: () => Promise.reject(new Error("transient build failure")),
        }),
      );
      expect(buildErr).toBeInstanceOf(Error);
      expect((buildErr as Error).message).toBe("transient build failure");
      expect(failOwned.getCloseCalls()).toBe(1);

      const owned = makeTrackedPlayground(makeTempDir("voice-mobile-w18-owned-"));
      const started = await startVoiceMobile({ port: 0, openPlayground: () => owned.playground });
      const appUrl = new URL("app.js", started.url);
      const appRes = await fetch(appUrl);
      expect(appRes.status).toBe(200);
      expect((await appRes.text()).length).toBeGreaterThan(0);

      const occupiedPort = started.server.port!;
      const conflictOwned = makeTrackedPlayground(makeTempDir("voice-mobile-w18-conflict-"));
      const bindErr = await expectRejects(() =>
        startVoiceMobile({ port: occupiedPort, hostname: "127.0.0.1", openPlayground: () => conflictOwned.playground }),
      );
      expect(bindErr).toBeDefined();
      expect(conflictOwned.getCloseCalls()).toBe(1);

      const external = makeTrackedPlayground(makeTempDir("voice-mobile-w18-external-"));
      try {
        const externalBindErr = await expectRejects(() =>
          startVoiceMobile({ port: occupiedPort, hostname: "127.0.0.1", playground: external.playground }),
        );
        expect(externalBindErr).toBeDefined();
        expect(external.getCloseCalls()).toBe(0);

        const extServer = await startVoiceMobile({ port: 0, playground: external.playground });
        const extAppUrl = new URL("app.js", extServer.url);
        expect((await fetch(extAppUrl)).status).toBe(200);
        await extServer.close();
        await extServer.close();
        await expectUnreachable(extAppUrl);
        expect(external.getCloseCalls()).toBe(0);
      } finally {
        external.playground.close();
      }

      await Promise.all([started.close(), started.close()]);
      await started.close();
      await expectUnreachable(appUrl);
      expect(owned.getCloseCalls()).toBe(1);
    },
    20_000,
  );
});
