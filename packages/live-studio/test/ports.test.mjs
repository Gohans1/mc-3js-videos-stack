import { describe, expect, test } from "bun:test";

import {
  countNotes,
  createPortsService,
  parseLiveHosts,
  parseNetstatListeners,
  parsePosixListeners,
  parseTailscaleServe,
  parseWindowsListeners,
  parseWorktreeList,
} from "../src/ports.mjs";

describe("ports parsers", () => {
  test("parseWindowsListeners and parseNetstatListeners deduplicate dual-stack sockets and handle single-object fallback", () => {
    const raw = JSON.stringify({
      conns: [
        { LocalAddress: "127.0.0.1", LocalPort: 4325, OwningProcess: 7864 },
        { LocalAddress: "::1", LocalPort: 4325, OwningProcess: 7864 },
        { LocalAddress: "127.0.0.1", LocalPort: 4390, OwningProcess: 972 },
      ],
      procs: [
        null,
        { ProcessId: 7864, CommandLine: "bun node_modules/live-studio/src/live.mjs 4325" },
      ],
    });
    expect(parseWindowsListeners(raw)).toEqual([
      { pid: 7864, port: 4325, cmdline: "bun node_modules/live-studio/src/live.mjs 4325" },
    ]);
    expect(
      parseWindowsListeners(
        JSON.stringify({
          conns: { LocalAddress: "127.0.0.1", LocalPort: 0, OwningProcess: 4200 },
          procs: { ProcessId: 4200, CommandLine: "bun ..\\src\\live.mjs 4852" },
        }),
      ),
    ).toEqual([{ pid: 4200, port: 4852, cmdline: "bun ..\\src\\live.mjs 4852" }]);
    expect(parseWindowsListeners("not-json")).toEqual([]);

    const netstat = [
      "  TCP    127.0.0.1:4325         0.0.0.0:0              LISTENING       7864",
      "  TCP    [::1]:4325             [::]:0                 LISTENING       7864",
      "  TCP    127.0.0.1:4325         127.0.0.1:59100        ESTABLISHED     7864",
    ].join("\r\n");
    expect(parseNetstatListeners(netstat)).toEqual([{ port: 4325, pid: 7864 }]);
  });

  test("parsePosixListeners, parseWorktreeList, parseTailscaleServe, parseLiveHosts, and countNotes", () => {
    const psOut =
      "  101 bun node_modules/live-studio/src/live.mjs 4325\n  202 bun /repo/packages/live-studio/src/live.mjs 4583\n  303 node server.ts";
    expect(
      parsePosixListeners(
        "p101\nn127.0.0.1:4325\nn[::1]:4325\np303\nn127.0.0.1:4390",
        psOut,
        "lsof",
      ),
    ).toEqual([
      { pid: 101, port: 4325, cmdline: "bun node_modules/live-studio/src/live.mjs 4325" },
    ]);
    expect(
      parsePosixListeners(
        'LISTEN 0 128 127.0.0.1:4583 0.0.0.0:* users:(("bun",pid=202,fd=12))',
        psOut,
        "ss",
      ),
    ).toEqual([
      { pid: 202, port: 4583, cmdline: "bun /repo/packages/live-studio/src/live.mjs 4583" },
    ]);

    expect(
      parseWorktreeList(
        "worktree C:/repo\nHEAD a\nbranch refs/heads/master\n\nworktree C:\\wt\\\nHEAD b\ndetached\n",
      ),
    ).toEqual([
      { path: "C:/repo", name: "repo", branch: "master", isMain: true },
      { path: "C:/wt", name: "wt", branch: null, isMain: false },
    ]);

    const tsRaw = JSON.stringify({
      TCP: { 443: { HTTPS: true }, 8451: { HTTP: true } },
      Web: {
        "Anphat.taild3d41b.ts.net:443": { Handlers: { "/": { Proxy: "http://127.0.0.1:3773" } } },
        "anphat.taild3d41b.ts.net:8451": { Handlers: { "/": { Proxy: "http://localhost:4327" } } },
        "ignored.ts.net:9000": { Handlers: { "/": { Proxy: "http://192.168.1.50:4325" } } },
      },
    });
    expect(parseTailscaleServe(tsRaw)).toEqual([
      {
        url: "https://anphat.taild3d41b.ts.net",
        host: "anphat.taild3d41b.ts.net",
        targetPort: 3773,
      },
      {
        url: "http://anphat.taild3d41b.ts.net:8451",
        host: "anphat.taild3d41b.ts.net",
        targetPort: 4327,
      },
    ]);
    expect(parseLiveHosts("  Anphat.ts.net   PHONE.ts.net\n")).toEqual([
      "anphat.ts.net",
      "phone.ts.net",
    ]);
    expect(
      countNotes([
        { id: "n1", state: "open" },
        { id: "n2", state: "check", fixes: [{ ask: true }] },
        { id: "n3", done: true },
        { id: "n4", removed: true },
        { id: "n5", purpose: "always" },
        { id: "n6", purpose: "rule", state: "open" },
      ]),
    ).toEqual({ open: 1, check: 1, done: 1, total: 3 });
  });
});

describe("createPortsService", () => {
  const worktreesPorcelain = [
    "worktree C:/repo",
    "HEAD aaa",
    "branch refs/heads/master",
    "",
    "worktree C:/wt-ports",
    "HEAD bbb",
    "branch refs/heads/feat/ports-tab",
    "",
    "worktree C:/wt-lessons",
    "HEAD ccc",
    "branch refs/heads/feat/lessons",
    "",
  ].join("\n");

  const makeHarness = (overrides = {}) => {
    let clock = 10_000;
    const files = {
      "C:/repo/films/cell-break/package.json": '{"name":"cell-break"}',
      "C:/repo/films/cell-break/renders/live/studio.json": '{"port":4325}',
      "C:/repo/films/rapier/package.json": '{"name":"rapier"}',
      "C:/repo/films/rapier/renders/live/studio.json": '{"port":4327}',
      "C:/repo/films/rapier/.live_hosts": "anphat.ts.net\n",
      "C:/wt-lessons/films/cell-break/package.json": '{"name":"cell-break"}',
      "C:/wt-lessons/films/cell-break/renders/live/studio.json": '{"port":4325}',
      "C:/wt-ports/films/sealed/package.json": '{"name":"sealed"}',
      ...overrides.files,
    };
    const dirs = {
      "C:/repo/films": ["cell-break", "rapier"],
      "C:/wt-ports/films": ["sealed"],
      "C:/wt-lessons/films": ["cell-break"],
    };
    const calls = { commands: [] };
    const service = createPortsService({
      repoRoot: "C:/wt-ports",
      platform: "win32",
      now: () => clock,
      runCommand: async (cmd) => {
        calls.commands.push(cmd);
        if (cmd === "netstat") return { ok: true, code: 0, stdout: "", stderr: "" };
        if (cmd === "powershell.exe")
          return {
            ok: true,
            code: 0,
            stdout: JSON.stringify(
              overrides.listeners ?? {
                conns: [
                  { LocalAddress: "127.0.0.1", LocalPort: 4325, OwningProcess: 101 },
                  { LocalAddress: "127.0.0.1", LocalPort: 4327, OwningProcess: 102 },
                  { LocalAddress: "127.0.0.1", LocalPort: 4600, OwningProcess: 104 },
                ],
                procs: [
                  { ProcessId: 101, CommandLine: "bun live.mjs 4325" },
                  { ProcessId: 102, CommandLine: "bun live.mjs 4327" },
                  { ProcessId: 104, CommandLine: "bun live.mjs 4600" },
                ],
              },
            ),
            stderr: "",
          };
        if (cmd === "git") return { ok: true, code: 0, stdout: worktreesPorcelain, stderr: "" };
        if (cmd === "tailscale")
          return {
            ok: true,
            code: 0,
            stdout: JSON.stringify({
              TCP: { 8447: { HTTPS: true }, 8451: { HTTPS: true } },
              Web: {
                "anphat.ts.net:8447": { Handlers: { "/": { Proxy: "http://127.0.0.1:4325" } } },
                "anphat.ts.net:8451": { Handlers: { "/": { Proxy: "http://127.0.0.1:4327" } } },
              },
            }),
            stderr: "",
          };
        return { ok: false, code: 1, stdout: "", stderr: "" };
      },
      fetchJson: async (url) => {
        if (overrides.probes && url in overrides.probes) {
          if (overrides.probes[url] instanceof Error) throw overrides.probes[url];
          return overrides.probes[url];
        }
        if (url.endsWith("/api/film.json")) {
          if (url.includes(":4325"))
            return { ok: true, status: 200, data: { name: "cell-break", ratio: "16:9" } };
          if (url.includes(":4327"))
            return { ok: true, status: 200, data: { name: "rapier", ratio: "16:9" } };
          return {
            ok: true,
            status: 200,
            data: { name: "sealed", ratio: "16:9", project: "C:/wt-ports/films/sealed" },
          };
        }
        return { ok: true, status: 200, data: [] };
      },
      readText: (p) => {
        const key = p.replaceAll("\\", "/");
        if (overrides.readErrors && key in overrides.readErrors) throw overrides.readErrors[key];
        return files[key] ?? null;
      },
      readdir: (p) => dirs[p.replaceAll("\\", "/")] ?? null,
    });
    return { service, calls, advance: (ms) => (clock += ms) };
  };

  test("attributes exact/inferred/ambiguous worktrees, Tailscale .live_hosts allowed state, and unreachable/error studios", async () => {
    const { service } = makeHarness({
      readErrors: {
        "C:/repo/films/rapier/.live_hosts": Object.assign(new Error("EACCES"), { code: "EACCES" }),
      },
    });
    const snap = await service.getSnapshot({ currentPort: 4600 });
    expect(snap.studios.map((s) => s.port)).toEqual([4600, 4325, 4327]);
    expect(snap.studios[0]).toMatchObject({ current: true, matchConfidence: "exact" });
    expect(snap.studios[1]).toMatchObject({ matchConfidence: "ambiguous", worktree: null });
    expect(snap.studios[2]).toMatchObject({ matchConfidence: "inferred" });
    expect(snap.studios[2].tailscale[0].allowed).toBeNull();

    const errHarness = makeHarness({
      listeners: {
        conns: [
          { LocalAddress: "127.0.0.1", LocalPort: 4991, OwningProcess: 201 },
          { LocalAddress: "127.0.0.1", LocalPort: 4992, OwningProcess: 202 },
        ],
        procs: [
          { ProcessId: 201, CommandLine: "bun live.mjs 4991" },
          { ProcessId: 202, CommandLine: "bun live.mjs 4992" },
        ],
      },
      probes: {
        "http://127.0.0.1:4991/api/film.json": new Error("ECONNREFUSED"),
        "http://127.0.0.1:4992/api/film.json": { ok: false, status: 503, data: null },
      },
    });
    const errSnap = await errHarness.service.getSnapshot({ currentPort: null });
    expect(errSnap.studios.map((s) => s.status)).toEqual(["unreachable", "error"]);
  });

  test("coalesces concurrent calls, caches 2000ms, prevents stale normal scan overwriting forced scan, and joins POSIX fallback", async () => {
    const { service, calls, advance } = makeHarness();
    await Promise.all([
      service.getSnapshot({ currentPort: 4325 }),
      service.getSnapshot({ currentPort: 4327 }),
    ]);
    expect(calls.commands).toHaveLength(4);
    advance(1500);
    await service.getSnapshot({ currentPort: 4600 });
    expect(calls.commands).toHaveLength(4);
    advance(2001);
    await service.getSnapshot({ currentPort: null });
    expect(calls.commands).toHaveLength(8);

    let releaseSlowNormal;
    let scanCount = 0;
    const raceSvc = createPortsService({
      repoRoot: "C:/Temp/repo",
      platform: "darwin",
      runCommand: async (cmd) => {
        if (cmd === "lsof") {
          scanCount++;
          if (scanCount === 1) {
            await new Promise((r) => {
              releaseSlowNormal = r;
            });
            return { ok: true, code: 0, stdout: "p100\nn127.0.0.1:4111\n", stderr: "" };
          }
          return { ok: true, code: 0, stdout: "p200\nn127.0.0.1:4222\n", stderr: "" };
        }
        if (cmd === "ps")
          return {
            ok: true,
            code: 0,
            stdout: "100 bun live.mjs 4111\n200 bun live.mjs 4222\n",
            stderr: "",
          };
        return { ok: true, code: 0, stdout: "", stderr: "" };
      },
      fetchJson: async (url) => ({
        ok: true,
        status: 200,
        data: {
          name: url.includes(":4222") ? "fresh" : "stale",
          ratio: "16:9",
          project: "C:/Temp/repo/films/x",
        },
      }),
      readText: () => null,
      readdir: () => null,
    });
    const slowP = raceSvc.getSnapshot({ currentPort: null });
    const forced = await raceSvc.getSnapshot({ currentPort: null, forceRefresh: true });
    expect(forced.studios[0]?.port).toBe(4222);
    releaseSlowNormal();
    await slowP;
    expect((await raceSvc.getSnapshot({ currentPort: null })).studios[0]?.port).toBe(4222);
  });

  test("handles Windows PowerShell/Tailscale timeouts with selfPort fallback and POSIX lsof->ss fallback", async () => {
    const winSvc = createPortsService({
      repoRoot: "C:/wt-ports",
      platform: "win32",
      selfPort: 4599,
      runCommand: async (cmd) => {
        if (cmd === "netstat")
          return {
            ok: true,
            code: 0,
            stdout:
              "  TCP    127.0.0.1:4599         0.0.0.0:0              LISTENING       8888\r\n",
            stderr: "",
          };
        if (cmd === "powershell.exe" || cmd === "tailscale")
          return { ok: false, code: -1, stdout: "", stderr: "", timedOut: true };
        return {
          ok: true,
          code: 0,
          stdout: "worktree C:/wt-ports\nHEAD abc\nbranch refs/heads/main\n\n",
          stderr: "",
        };
      },
      fetchJson: async (url) =>
        url.endsWith("/api/film.json")
          ? {
              ok: true,
              status: 200,
              data: { name: "cell", ratio: "16:9", project: "C:/wt-ports/films/cell" },
            }
          : { ok: true, status: 200, data: [] },
      readText: () => null,
      readdir: () => null,
    });
    const winSnap = await winSvc.getSnapshot({ currentPort: 4599 });
    expect(winSnap.warnings).toEqual([
      "Listener process scan timed out (showing active studio only)",
    ]);
    expect(winSnap.tailscale.error).toBe("Tailscale status timed out");
    expect(winSnap.studios[0]).toMatchObject({ port: 4599, pid: 8888, matchConfidence: "exact" });

    const posixSvc = createPortsService({
      repoRoot: "/repo",
      platform: "linux",
      runCommand: async (cmd) => {
        if (cmd === "lsof") return { ok: false, code: 1, stdout: "", stderr: "missing" };
        if (cmd === "ss")
          return {
            ok: true,
            code: 0,
            stdout: 'LISTEN 0 128 127.0.0.1:4325 0.0.0.0:* users:(("bun",pid=55,fd=9))\n',
            stderr: "",
          };
        if (cmd === "ps")
          return {
            ok: true,
            code: 0,
            stdout: "  55 bun /repo/packages/live-studio/src/live.mjs 4325\n",
            stderr: "",
          };
        if (cmd === "git")
          return {
            ok: true,
            code: 0,
            stdout: "worktree /repo\nHEAD 111\nbranch refs/heads/master\n\n",
            stderr: "",
          };
        return { ok: true, code: 0, stdout: "bad-json", stderr: "" };
      },
      fetchJson: async (url) =>
        url.endsWith("/api/film.json")
          ? {
              ok: true,
              status: 200,
              data: { name: "demo", ratio: "16:9", project: "/repo/films/demo" },
            }
          : { ok: true, status: 200, data: [] },
      readText: () => null,
      readdir: () => null,
    });
    const posixSnap = await posixSvc.getSnapshot({ currentPort: 4325 });
    expect(posixSnap.tailscale.error).toBe("Invalid JSON from tailscale serve status");
    expect(posixSnap.studios[0]?.port).toBe(4325);
  });
});
