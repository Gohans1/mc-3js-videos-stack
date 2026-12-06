import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openSharedArchive } from "../src/voice-playground-archive.mjs";
import { createCloneLibrary } from "../src/voice-playground-clone-library.mjs";

const withCloneDir = async (prefix, fn) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const stores = [];
  const open = (sub = "") => {
    const target = sub ? join(dir, sub) : dir;
    const store = openSharedArchive(target);
    stores.push(store);
    return store;
  };
  try {
    return await fn({ dir, open });
  } finally {
    for (const s of stores) s.close();
    rmSync(dir, { recursive: true, force: true });
  }
};

const makeLib = (dir, store, opts = {}) =>
  createCloneLibrary({
    dir,
    scope: opts.scope ?? "global",
    ...(opts.projectKey ? { projectKey: opts.projectKey } : {}),
    store,
    registry: opts.registry ?? store,
    probe: opts.probe ?? (async () => ({ hasAudio: true, durationSeconds: 12 })),
    ...(opts.archiveSample ? { archiveSample: opts.archiveSample } : {}),
    request: opts.request,
  });

test.each(["processing", "done"])(
  "a Clone claimant cannot spend after another process gets %s",
  (status) =>
    withCloneDir("clone-retry-claim-", async ({ dir, open }) => {
      const globalDir = join(dir, "global"),
        projectDir = join(dir, "project");
      const shared = open("global"),
        project = open("project");
      const voice = { id: "voice", status: "done", updated_at: "2026-12-01T00:00:00Z" };
      let beforeClaim,
        winner,
        losingPosts = 0;
      const registry = {
        ...shared,
        mutate(name, mutate) {
          if (name === "clone-runs" && beforeClaim) {
            const advance = beforeClaim;
            beforeClaim = undefined;
            winner = advance();
          }
          return shared.mutate(name, mutate);
        },
      };
      const global = makeLib(globalDir, shared, { request: async () => ({ voices: [voice] }) });
      const contender = makeLib(projectDir, project, {
        scope: "project",
        projectKey: dir,
        registry,
        request: async (_, options) => {
          if (options?.method === "POST") losingPosts++;
          return { status };
        },
      });
      const saved = await global.adopt({ remoteId: voice.id, permissionConfirmed: true });
      const copy = await global.copyTo(saved.id, contender);
      const libraryUrl = new URL("../src/voice-playground-clone-library.mjs", import.meta.url).href;
      const storeUrl = new URL("../src/voice-playground-archive.mjs", import.meta.url).href;
      const child = `import { createCloneLibrary } from ${JSON.stringify(libraryUrl)};
      import { openSharedArchive } from ${JSON.stringify(storeUrl)};
      const store = openSharedArchive(process.argv[1]);
      let posts = 0;
      const library = createCloneLibrary({ dir: process.argv[1], scope: "global", store, registry: store,
        request: async (_, o) => { if (o?.method === "POST") posts++; return { status: process.argv[2] }; } });
      const result = await library.retry(process.argv[3]);
      console.log(JSON.stringify({ posts, phase: result.phase }));
      store.close();`;
      beforeClaim = () =>
        JSON.parse(
          execFileSync(process.execPath, ["-e", child, globalDir, status, saved.id], {
            encoding: "utf8",
            timeout: 10000,
            windowsHide: true,
          }),
        );
      await expect(contender.retry(copy.id)).rejects.toMatchObject({ status: 409 });
      expect(winner).toEqual({ posts: 1, phase: status === "done" ? "ready" : "processing" });
      expect(losingPosts).toBe(0);
    }),
);

test.each([
  "current",
  "pre-upgrade",
  "acknowledged without provider timestamps",
  "acknowledged between polls",
  "acknowledged immediately done",
  "acknowledged at same provider timestamp",
])("an unchanged clone in %s state cannot authorize a second paid retry", (format) =>
  withCloneDir("clone-retry-history-", async ({ dir, open }) => {
    const store = open();
    const acknowledged = format.startsWith("acknowledged");
    const immediate = format.endsWith("done");
    const sameTime = format.endsWith("timestamp");
    const quick = immediate || sameTime || format.endsWith("between polls");
    let remote = {
      id: "voice",
      status: "done",
      ...(acknowledged && !sameTime
        ? { created_at: "2026-11-17T02:00:00Z" }
        : { updated_at: "2026-11-17T02:00:00Z" }),
      ...(quick ? { sample_audio_url: "https://cdn.invalid/old.mp3?sig=old" } : {}),
      voice_name: "Fixture",
    };
    let paid = 0;
    const library = makeLib(dir, store, {
      archiveSample: async (url) => ({ audioFile: new URL(url).pathname.slice(1) }),
      request: async (_, init = {}) => {
        if (init.method === "POST") {
          paid++;
          if (acknowledged) return { id: remote.id, status: immediate ? "done" : "processing" };
          throw Error("Lost acknowledgement");
        }
        return { voices: [remote] };
      },
    });
    const original = await library.adopt({ remoteId: remote.id, permissionConfirmed: true });
    if (acknowledged) await library.retry(original.id);
    else await expect(library.retry(original.id)).rejects.toThrow("Lost acknowledgement");
    if (format === "pre-upgrade") {
      for (const collection of ["clones", "clone-runs"]) {
        store.mutate(collection, (rows) => {
          for (const row of rows) {
            delete row.retryObservation;
            delete row.remoteUpdatedAt;
          }
        });
      }
    }
    const phase = immediate ? "ready" : acknowledged ? "processing" : "uncertain";
    const observed = await library.refresh(original.id);
    expect(observed.phase).toBe(phase);
    if (quick) expect(observed.previewStale).toBe(true);
    await expect(library.retry(original.id)).rejects.toThrow(/refresh/);
    expect(paid).toBe(1);
    if (quick) {
      remote = { ...remote, sample_audio_url: "https://cdn.invalid/old.mp3?sig=refreshed" };
      expect((await library.refresh(original.id)).phase).toBe(phase);
      remote = { ...remote, sample_audio_url: "https://cdn.invalid/new.mp3" };
      expect((await library.observeAll([remote]))[0]).toMatchObject({
        phase: "ready",
        sampleAudioFile: "new.mp3",
        previewStale: false,
      });
      return;
    }
    const tick = (status, ts) => ({
      ...remote,
      status,
      ...(acknowledged ? {} : { updated_at: ts }),
    });
    remote = tick("processing", "2026-11-17T02:00:03Z");
    expect((await library.refresh(original.id)).phase).toBe("processing");
    remote = tick("done", "2026-11-17T02:00:05Z");
    expect((await library.refresh(original.id)).phase).toBe("ready");
  }),
);

test("a copied clone respects a pre-upgrade unresolved retry in its original scope", () =>
  withCloneDir("clone-retry-legacy-copy-", async ({ dir, open }) => {
    const registry = open("global"),
      store = open("project");
    const voice = { id: "shared-voice", status: "done", voice_name: "Sample" };
    let paid = 0;
    const request = async (_, init = {}) => {
      if (init.method === "POST") {
        paid++;
        throw Error("Lost acknowledgement");
      }
      return { voices: [voice] };
    };
    const original = makeLib(join(dir, "project"), store, {
      scope: "project",
      projectKey: dir,
      registry,
      request,
    });
    const shared = makeLib(join(dir, "global"), registry, { request });
    const clone = await original.adopt({ remoteId: voice.id, permissionConfirmed: true });
    const copy = await original.copyTo(clone.id, shared);
    await expect(original.retry(clone.id)).rejects.toThrow("Lost acknowledgement");
    registry.mutate("clone-runs", (rows) => {
      for (const row of rows) delete row.retryObservation;
    });
    expect((await shared.refresh(copy.id)).phase).toBe("uncertain");
    await expect(shared.retry(copy.id)).rejects.toThrow(/refresh/);
    expect(paid).toBe(1);
  }));

test.each([true, false])(
  "an older Clone read cannot borrow progress from another Studio (provider timestamps: %s)",
  (timestamps) =>
    withCloneDir("clone-observation-", async ({ dir, open }) => {
      const first = open(),
        second = open();
      const reply = Promise.withResolvers(),
        entered = Promise.withResolvers();
      const previous = {
        id: "voice",
        status: "done",
        voice_name: "Fixture",
        ...(timestamps ? { updated_at: "2026-11-17T02:00:00Z" } : {}),
      };
      let hold = false,
        paid = 0;
      const cfg = (store, read) =>
        makeLib(dir, store, {
          request: async (_, init = {}) => {
            if (init.method === "POST") {
              paid++;
              throw Error("Lost acknowledgement");
            }
            return read();
          },
        });
      const a = cfg(first, () => {
        if (!hold) return { voices: [previous] };
        entered.resolve();
        return reply.promise;
      });
      const b = cfg(second, () => ({
        voices: [
          {
            ...previous,
            status: "processing",
            ...(timestamps ? { updated_at: "2026-11-17T02:02:00Z" } : {}),
          },
        ],
      }));
      try {
        const original = await a.adopt({ remoteId: previous.id, permissionConfirmed: true });
        await expect(a.retry(original.id)).rejects.toThrow("Lost acknowledgement");
        hold = true;
        const older = a.refresh(original.id);
        await entered.promise;
        expect((await b.refresh(original.id)).phase).toBe("processing");
        reply.resolve({
          voices: [
            {
              ...previous,
              ...(timestamps ? { status: "failed", updated_at: "2026-11-17T02:01:00Z" } : {}),
            },
          ],
        });
        expect((await older).phase).toBe("processing");
        await expect(b.retry(original.id)).rejects.toThrow(/refresh/);
        expect(paid).toBe(1);
      } finally {
        reply.resolve({ voices: [previous] });
      }
    }),
);

test.each([
  "older response arrives last",
  "no provider timestamps",
  "newer response arrives last",
  "completion at the same timestamp",
  "processing is replayed after same-timestamp completion",
])("a first-generation Clone keeps the confirmed preview (%s)", (scenario) =>
  withCloneDir("clone-first-observation-", async ({ dir, open }) => {
    const first = open(),
      second = open();
    const held = Promise.withResolvers(),
      entered = Promise.withResolvers();
    let pause = false;
    const timestamps = scenario !== "no provider timestamps";
    const replayed = scenario.startsWith("processing is replayed");
    const equalTime = scenario === "completion at the same timestamp" || replayed;
    const newerLast = scenario === "newer response arrives last" || (equalTime && !replayed);
    const older = {
      id: "voice",
      status: "processing",
      ...(timestamps ? { updated_at: "2026-11-17T02:01:00Z" } : {}),
    };
    const ready = {
      id: "voice",
      status: "done",
      sample_audio_url: "https://cdn.invalid/voice.mp3",
      ...(timestamps
        ? { updated_at: equalTime ? "2026-11-17T02:01:00Z" : "2026-11-17T02:02:00Z" }
        : {}),
    };
    const a = makeLib(dir, first, {
      archiveSample: async () => ({ audioFile: "saved.mp3" }),
      request: async () => {
        if (!pause) return { voices: [older] };
        entered.resolve();
        return held.promise;
      },
    });
    const b = makeLib(dir, second, {
      archiveSample: async () => ({ audioFile: "saved.mp3" }),
      request: async () => ({ voices: [newerLast ? older : ready] }),
    });
    try {
      const imported = await a.adopt({ remoteId: older.id, permissionConfirmed: true });
      pause = true;
      const delayed = a.refresh(imported.id);
      await entered.promise;
      const preview = { phase: "ready", sampleAudioFile: "saved.mp3" };
      expect(await b.refresh(imported.id)).toMatchObject(
        newerLast ? { phase: "processing" } : preview,
      );
      held.resolve({ voices: [newerLast ? ready : older] });
      expect(await delayed).toMatchObject(preview);
      if (replayed) {
        pause = false;
        expect(await a.refresh(imported.id)).toMatchObject(preview);
      }
      expect(a.get(imported.id)).toMatchObject(preview);
    } finally {
      held.resolve({ voices: [older] });
    }
  }),
);

test("a late unversioned response cannot reinstall an older signed Clone preview", () =>
  withCloneDir("clone-signed-preview-", async ({ dir, open }) => {
    const a = open(),
      b = open();
    const entered = Promise.withResolvers(),
      release = Promise.withResolvers();
    const original = {
      id: "shared",
      status: "done",
      updated_at: "2026-11-30T12:00:00Z",
      credits_deducted: 11,
      sample_audio_url: "https://cdn.invalid/preview.wav?take=previous",
    };
    const latest = {
      ...original,
      updated_at: "2026-11-30T12:02:00Z",
      sample_audio_url: "https://cdn.invalid/preview.wav?take=new",
    };
    let hold = false,
      pending;
    const mk = (store, getCloud) =>
      makeLib(dir, store, {
        archiveSample: async (url) => ({
          audioFile: `${new URL(url).searchParams.get("take")}.wav`,
        }),
        request: async (_, options = {}) =>
          options.method === "POST" ? { status: "processing" } : getCloud(),
      });
    const first = mk(a, () => {
      if (!hold) return { voices: [original] };
      entered.resolve();
      return release.promise;
    });
    const second = mk(b, () => ({ voices: [latest] }));
    const stale = { ...original, updated_at: undefined };
    try {
      const clone = await first.adopt({ remoteId: original.id, permissionConfirmed: true });
      await first.retry(clone.id);
      hold = true;
      pending = first.refresh(clone.id);
      await entered.promise;
      const verified = {
        phase: "ready",
        sampleAudioFile: "new.wav",
        remoteUpdatedAt: latest.updated_at,
      };
      expect(await second.refresh(clone.id)).toMatchObject(verified);
      release.resolve({ voices: [stale] });
      expect(await pending).toMatchObject(verified);
      expect(first.get(clone.id)).toMatchObject(verified);
    } finally {
      release.resolve({ voices: [stale] });
      await pending?.catch(() => {});
    }
  }));

test.each([true, false])(
  "the initial Clone submission keeps metadata changed during the request (acknowledged: %s)",
  (acknowledged) =>
    withCloneDir("clone-initial-metadata-", async ({ dir, open }) => {
      const store = open();
      const entered = Promise.withResolvers(),
        reply = Promise.withResolvers();
      const library = makeLib(dir, store, {
        request: () => {
          entered.resolve();
          return reply.promise;
        },
      });
      let pending;
      try {
        const clone = await library.prepare(new File(["recorded sample"], "voice.wav"), {
          name: "Original recipe",
          permissionConfirmed: true,
        });
        pending = Promise.allSettled([library.submit(clone.id)]);
        await entered.promise;
        library.patch(clone.id, { favorite: true, name: "New title" });
        if (acknowledged) reply.resolve({ id: "voice", status: "processing" });
        else reply.reject(new Error("Connection lost"));
        const [result] = await pending;
        const expected = {
          displayName: "New title",
          favorite: true,
          phase: acknowledged ? "processing" : "uncertain",
          settings: { name: "Original recipe" },
        };
        expect(library.get(clone.id)).toMatchObject(expected);
        expect(result).toMatchObject({
          status: acknowledged ? "fulfilled" : "rejected",
          ...(acknowledged ? { value: expected } : {}),
        });
      } finally {
        reply.resolve({ id: "voice", status: "processing" });
        await pending;
      }
    }),
);

test.each(["adopt", "link"])("a delayed Clone %s keeps a newer Global observation", (action) =>
  withCloneDir("clone-stale-import-", async ({ dir, open }) => {
    const registry = open("global"),
      store = open("project");
    const started = Promise.withResolvers(),
      reply = Promise.withResolvers();
    const processing = { id: "shared", status: "processing", voice_name: "Narrator" };
    let remote = processing,
      pending;
    const global = makeLib(join(dir, "global"), registry, {
      request: async () => ({ voices: [remote] }),
      archiveSample: async () => ({ audioFile: "generated.mp3" }),
    });
    const project = makeLib(join(dir, "project"), store, {
      scope: "project",
      projectKey: "film",
      registry,
      request: () => {
        started.resolve();
        return reply.promise;
      },
    });
    try {
      const input = { remoteId: processing.id, permissionConfirmed: true };
      const saved = await global.adopt(input);
      if (action === "link") {
        const local = await project.prepare(new File(["sample"], "voice.wav"), {
          name: "Narrator",
          permissionConfirmed: true,
        });
        pending = project.link(local.id, input);
      } else pending = project.adopt(input);
      await started.promise;
      remote = { ...processing, status: "done", sample_audio_url: "https://cdn.invalid/new.mp3" };
      await global.refresh(saved.id);
      reply.resolve({ voices: [processing] });
      expect(await pending).toMatchObject({ phase: "ready", remoteId: processing.id });
      expect(global.get(saved.id)).toMatchObject({
        phase: "ready",
        sampleAudioFile: "generated.mp3",
      });
    } finally {
      reply.resolve({ voices: [processing] });
      await pending?.catch(() => {});
    }
  }),
);

test.each([false, true])(
  "settling a clone retry preserves metadata edited during the request (fails=%s)",
  (fails) =>
    withCloneDir("clone-retry-metadata-", async ({ dir, open }) => {
      const store = open();
      const reply = Promise.withResolvers();
      store.mutate("clones", (rows) =>
        rows.push({
          id: "local",
          remoteId: "cloud",
          phase: "ready",
          favorite: false,
          settings: { name: "Original" },
        }),
      );
      const library = makeLib(dir, store, {
        scope: "project",
        projectKey: "film",
        request: () => reply.promise,
      });
      const pending = Promise.allSettled([library.retry("local")]);
      library.patch("local", { favorite: true, name: "New title" });
      if (fails) reply.reject(Object.assign(new Error("Provider rejected retry"), { status: 400 }));
      else reply.resolve({ status: "done" });
      await pending;
      expect(library.get("local")).toMatchObject({
        phase: fails ? "failed" : "ready",
        favorite: true,
        displayName: "New title",
      });
    }),
);

test("invalid voice samples and missing permission are rejected before saving a clone or spending", () =>
  withCloneDir("clone-validation-", async ({ dir, open }) => {
    const store = open();
    let submitted = 0;
    const clones = makeLib(dir, store, {
      scope: "project",
      projectKey: "film-a",
      probe: async () => ({ durationSeconds: 5, hasAudio: false }),
      request: async () => {
        submitted++;
      },
    });
    await expect(
      clones.prepare(new File(["source"], "source.mp4"), {
        name: "Me",
        permissionConfirmed: false,
      }),
    ).rejects.toThrow("permission");
    await expect(
      clones.prepare(new File(["source"], "source.mp4"), { name: "Me", permissionConfirmed: true }),
    ).rejects.toThrow("audio");
    expect(clones.list()).toEqual([]);
    expect(submitted).toBe(0);
  }));

test("simultaneous clone submissions spend once and preserve the attempt recipe", () =>
  withCloneDir("clone-claim-", async ({ dir, open }) => {
    const store = open(),
      secondStore = open();
    const entered = Promise.withResolvers(),
      release = Promise.withResolvers();
    let posts = 0,
      pending;
    const mk = (s) =>
      makeLib(dir, s, {
        scope: "project",
        projectKey: "film-a",
        request: async () => {
          posts++;
          entered.resolve();
          await release.promise;
          return { id: "remote_claim", status: "processing" };
        },
      });
    const clones = mk(store),
      second = mk(secondStore);
    try {
      const prepared = await clones.prepare(new File(["voice"], "me.wav"), {
        name: "Me",
        permissionConfirmed: true,
      });
      const attempts = [clones.submit(prepared.id), second.submit(prepared.id)];
      pending = Promise.allSettled(attempts);
      const loser = Promise.race(attempts).catch((error) => error);
      await entered.promise;
      expect(await loser).toMatchObject({ status: 409 });
      expect(second.get(prepared.id).phase).toBe("submitting");
      await expect(
        second.link(prepared.id, { remoteId: "remote_claim", permissionConfirmed: true }),
      ).rejects.toMatchObject({ status: 409 });
      release.resolve();
      const results = await pending;
      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      expect(posts).toBe(1);
      expect(clones.get(prepared.id).attempts).toHaveLength(1);
      expect(clones.get(prepared.id).attempts[0].settings.name).toBe("Me");
    } finally {
      release.resolve();
      await pending;
    }
  }));

test("linking an uncertain submission to its existing cloud voice never creates another clone", () =>
  withCloneDir("clone-link-", async ({ dir, open }) => {
    const store = open();
    let posts = 0;
    const clones = makeLib(dir, store, {
      scope: "project",
      projectKey: "film-a",
      request: async (_path, init = {}) => {
        if (init.method === "POST") {
          posts++;
          throw new Error("Response lost");
        }
        return {
          voices: [
            { id: "remote_existing", voice_name: "Me", language_tag: "English", status: "done" },
          ],
        };
      },
    });
    const prepared = await clones.prepare(new File(["voice"], "me.wav"), {
      name: "Me",
      permissionConfirmed: true,
    });
    await expect(clones.submit(prepared.id)).rejects.toThrow("Response lost");
    const linked = await clones.link(prepared.id, {
      remoteId: "remote_existing",
      permissionConfirmed: true,
    });
    expect(linked).toMatchObject({
      phase: "ready",
      remoteId: "remote_existing",
      sourceFile: prepared.sourceFile,
    });
    expect(posts).toBe(1);
    await expect(clones.submit(linked.id)).rejects.toThrow("already submitted");
  }));

test.each([
  [10, true],
  [300, true],
  [9.999, false],
  [300.001, false],
])("clone duration boundary %ss accepted=%s", (seconds, accepted) =>
  withCloneDir("clone-boundary-", async ({ dir, open }) => {
    const store = open();
    const clones = makeLib(dir, store, {
      scope: "project",
      projectKey: "film",
      probe: async () => ({ hasAudio: true, durationSeconds: seconds }),
      request: async () => {
        throw new Error("Validation must not contact GenVoice");
      },
    });
    const prep = () =>
      clones.prepare(new File(["sample"], "voice.wav"), { name: "Me", permissionConfirmed: true });
    if (accepted) {
      const saved = await prep();
      expect(saved.durationSeconds).toBe(seconds);
      expect(existsSync(join(dir, "sources", saved.sourceFile))).toBe(true);
    } else {
      await expect(prep()).rejects.toThrow("10 seconds to 5 minutes");
      expect(clones.list()).toEqual([]);
    }
  }),
);
