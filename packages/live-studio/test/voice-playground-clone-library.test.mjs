import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openSharedArchive } from "../src/voice-playground-archive.mjs";
import { createCloneLibrary } from "../src/voice-playground-clone-library.mjs";

test.each(["processing", "done"])(
  "a Clone claimant cannot spend after another process gets %s",
  async (status) => {
    const root = mkdtempSync(join(tmpdir(), "clone-retry-claim-"));
    const globalDir = join(root, "global");
    const projectDir = join(root, "project");
    const shared = openSharedArchive(globalDir);
    const project = openSharedArchive(projectDir);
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
    const global = createCloneLibrary({
      dir: globalDir,
      scope: "global",
      store: shared,
      registry: shared,
      request: async () => ({ voices: [voice] }),
    });
    const contender = createCloneLibrary({
      dir: projectDir,
      scope: "project",
      projectKey: root,
      store: project,
      registry,
      request: async (_, options) => {
        if (options?.method === "POST") losingPosts++;
        return { status };
      },
    });
    try {
      const saved = await global.adopt({ remoteId: voice.id, permissionConfirmed: true });
      const copy = await global.copyTo(saved.id, contender);
      const libraryUrl = new URL("../src/voice-playground-clone-library.mjs", import.meta.url).href;
      const storeUrl = new URL("../src/voice-playground-archive.mjs", import.meta.url).href;
      const child = `import { createCloneLibrary } from ${JSON.stringify(libraryUrl)};
      import { openSharedArchive } from ${JSON.stringify(storeUrl)};
      const dir = process.argv[1];
      const store = openSharedArchive(dir);
      let posts = 0;
      const library = createCloneLibrary({ dir, scope: "global", store, registry: store,
        request: async (_, options) => { if (options?.method === "POST") posts++;
          return { status: process.argv[2] }; } });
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
    } finally {
      project.close();
      shared.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test.each([
  "current",
  "pre-upgrade",
  "acknowledged without provider timestamps",
  "acknowledged between polls",
  "acknowledged immediately done",
  "acknowledged at same provider timestamp",
])("an unchanged clone in %s state cannot authorize a second paid retry", async (format) => {
  const dir = mkdtempSync(join(tmpdir(), "clone-retry-history-"));
  const store = openSharedArchive(dir);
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
  const library = createCloneLibrary({
    dir,
    scope: "global",
    store,
    registry: store,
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
  try {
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
      const [ready] = await library.observeAll([remote]);
      expect(ready).toMatchObject({
        phase: "ready",
        sampleAudioFile: "new.mp3",
        previewStale: false,
      });
      return;
    }
    remote = {
      ...remote,
      status: "processing",
      ...(acknowledged ? {} : { updated_at: "2026-11-17T02:00:03Z" }),
    };
    expect((await library.refresh(original.id)).phase).toBe("processing");
    remote = {
      ...remote,
      status: "done",
      ...(acknowledged ? {} : { updated_at: "2026-11-17T02:00:05Z" }),
    };
    expect((await library.refresh(original.id)).phase).toBe("ready");
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a copied clone respects a pre-upgrade unresolved retry in its original scope", async () => {
  const dir = mkdtempSync(join(tmpdir(), "clone-retry-legacy-copy-"));
  const registry = openSharedArchive(join(dir, "global"));
  const store = openSharedArchive(join(dir, "project"));
  const voice = { id: "shared-voice", status: "done", voice_name: "Sample" };
  let paid = 0;
  const request = async (_, init = {}) => {
    if (init.method === "POST") {
      paid++;
      throw Error("Lost acknowledgement");
    }
    return { voices: [voice] };
  };
  const original = createCloneLibrary({
    dir: join(dir, "project"),
    scope: "project",
    projectKey: dir,
    store,
    registry,
    request,
  });
  const shared = createCloneLibrary({
    dir: join(dir, "global"),
    scope: "global",
    store: registry,
    registry,
    request,
  });
  try {
    const clone = await original.adopt({ remoteId: voice.id, permissionConfirmed: true });
    const copy = await original.copyTo(clone.id, shared);
    await expect(original.retry(clone.id)).rejects.toThrow("Lost acknowledgement");
    registry.mutate("clone-runs", (rows) => {
      for (const row of rows) delete row.retryObservation;
    });
    expect((await shared.refresh(copy.id)).phase).toBe("uncertain");
    await expect(shared.retry(copy.id)).rejects.toThrow(/refresh/);
    expect(paid).toBe(1);
  } finally {
    store.close();
    registry.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a recreated voice without a returned demo does not present its previous demo as the new voice", async () => {
  const dir = mkdtempSync(join(tmpdir(), "clone-no-preview-")),
    store = openSharedArchive(dir);
  store.mutate("clones", (rows) =>
    rows.push({
      id: "local",
      remoteId: "cloud",
      phase: "processing",
      sampleAudioFile: "old.wav",
      previewStale: true,
      settings: { name: "Me" },
    }),
  );
  const library = createCloneLibrary({
    dir,
    scope: "project",
    projectKey: "film",
    store,
    registry: store,
    request: async () => ({ voices: [{ id: "cloud", status: "done" }] }),
  });
  try {
    const ready = await library.refresh("local");
    expect(ready.phase).toBe("ready");
    expect(ready.sampleAudioFile).toBeUndefined();
    expect(ready.previewStale).toBe(false);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each([true, false])(
  "an older Clone read cannot borrow progress from another Studio (provider timestamps: %s)",
  async (timestamps) => {
    const dir = mkdtempSync(join(tmpdir(), "clone-observation-"));
    const first = openSharedArchive(dir);
    const second = openSharedArchive(dir);
    const reply = Promise.withResolvers();
    const entered = Promise.withResolvers();
    const previous = {
      id: "voice",
      status: "done",
      voice_name: "Fixture",
      ...(timestamps ? { updated_at: "2026-11-17T02:00:00Z" } : {}),
    };
    let hold = false;
    let paid = 0;
    const configure = (store, read) =>
      createCloneLibrary({
        dir,
        scope: "global",
        store,
        registry: store,
        request: async (_, init = {}) => {
          if (init.method === "POST") {
            paid++;
            throw Error("Lost acknowledgement");
          }
          return read();
        },
      });
    const a = configure(first, () => {
      if (!hold) return { voices: [previous] };
      entered.resolve();
      return reply.promise;
    });
    const b = configure(second, () => ({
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
      first.close();
      second.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

test.each([
  "older response arrives last",
  "no provider timestamps",
  "newer response arrives last",
  "completion at the same timestamp",
  "processing is replayed after same-timestamp completion",
])("a first-generation Clone keeps the confirmed preview (%s)", async (scenario) => {
  const dir = mkdtempSync(join(tmpdir(), "clone-first-observation-"));
  const first = openSharedArchive(dir);
  const second = openSharedArchive(dir);
  const held = Promise.withResolvers();
  const entered = Promise.withResolvers();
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
  const library = (store, request) =>
    createCloneLibrary({
      dir,
      scope: "global",
      store,
      registry: store,
      request,
      archiveSample: async () => ({ audioFile: "saved.mp3" }),
    });
  const a = library(first, async () => {
    if (!pause) return { voices: [older] };
    entered.resolve();
    return held.promise;
  });
  const b = library(second, async () => ({ voices: [newerLast ? older : ready] }));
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
    first.close();
    second.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a late unversioned response cannot reinstall an older signed Clone preview", async () => {
  const dir = mkdtempSync(join(tmpdir(), "clone-signed-preview-"));
  const a = openSharedArchive(dir);
  const b = openSharedArchive(dir);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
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
  const library = (store, getCloud) =>
    createCloneLibrary({
      dir,
      scope: "global",
      store,
      registry: store,
      archiveSample: async (url) => ({
        audioFile: `${new URL(url).searchParams.get("take")}.wav`,
      }),
      request: async (_, options = {}) =>
        options.method === "POST" ? { status: "processing" } : getCloud(),
    });
  const first = library(a, () => {
    if (!hold) return { voices: [original] };
    entered.resolve();
    return release.promise;
  });
  const second = library(b, () => ({ voices: [latest] }));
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
    a.close();
    b.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each([true, false])(
  "the initial Clone submission keeps metadata changed during the request (acknowledged: %s)",
  async (acknowledged) => {
    const dir = mkdtempSync(join(tmpdir(), "clone-initial-metadata-"));
    const store = openSharedArchive(dir);
    const entered = Promise.withResolvers();
    const reply = Promise.withResolvers();
    const library = createCloneLibrary({
      dir,
      scope: "global",
      store,
      registry: store,
      probe: async () => ({ hasAudio: true, durationSeconds: 12 }),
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
      if (acknowledged) expect(result).toMatchObject({ status: "fulfilled", value: expected });
      else expect(result).toMatchObject({ status: "rejected" });
    } finally {
      reply.resolve({ id: "voice", status: "processing" });
      await pending;
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

test.each(["adopt", "link"])(
  "a delayed Clone %s keeps a newer Global observation",
  async (action) => {
    const dir = mkdtempSync(join(tmpdir(), "clone-stale-import-"));
    const registry = openSharedArchive(join(dir, "global"));
    const store = openSharedArchive(join(dir, "project"));
    const started = Promise.withResolvers();
    const reply = Promise.withResolvers();
    const processing = { id: "shared", status: "processing", voice_name: "Narrator" };
    let remote = processing,
      pending;
    const global = createCloneLibrary({
      dir: join(dir, "global"),
      scope: "global",
      store: registry,
      registry,
      request: async () => ({ voices: [remote] }),
      archiveSample: async () => ({ audioFile: "generated.mp3" }),
    });
    const project = createCloneLibrary({
      dir: join(dir, "project"),
      scope: "project",
      projectKey: "film",
      store,
      registry,
      probe: async () => ({ hasAudio: true, durationSeconds: 12 }),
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
      store.close();
      registry.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

for (const fails of [false, true]) {
  test(`settling a clone retry preserves metadata edited during the request (fails=${fails})`, async () => {
    const dir = mkdtempSync(join(tmpdir(), "clone-retry-metadata-"));
    const store = openSharedArchive(dir);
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
    const library = createCloneLibrary({
      dir,
      scope: "project",
      projectKey: "film",
      store,
      registry: store,
      request: () => reply.promise,
    });
    try {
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
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

test("reopening an interrupted submission shows an unconfirmed response and can recover without another paid request", async () => {
  const dir = mkdtempSync(join(tmpdir(), "clone-interrupted-")),
    store = openSharedArchive(dir);
  let posts = 0;
  store.mutate("clones", (rows) =>
    rows.push({
      id: "saved",
      remoteId: "existing",
      phase: "submitting",
      submittedAt: new Date().toISOString(),
      settings: { name: "Me" },
    }),
  );
  const library = createCloneLibrary({
    dir,
    scope: "project",
    projectKey: "film",
    store,
    registry: store,
    request: async (path, init = {}) => {
      if (init.method === "POST") posts++;
      return { voices: [{ id: "existing", status: "done" }] };
    },
  });
  try {
    expect(library.get("saved").phase).toBe("uncertain");
    expect((await library.refresh("saved")).phase).toBe("ready");
    expect(posts).toBe(0);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("finishing a delayed preview preserves a favorite and library name changed while it downloads", async () => {
  const dir = mkdtempSync(join(tmpdir(), "clone-preview-metadata-")),
    store = openSharedArchive(dir);
  let enter, release;
  const entered = new Promise((resolve) => (enter = resolve)),
    gate = new Promise((resolve) => (release = resolve));
  const clones = createCloneLibrary({
    dir,
    scope: "project",
    projectKey: "film",
    store,
    registry: store,
    probe: async () => ({ hasAudio: true, durationSeconds: 12 }),
    request: async (path, init = {}) =>
      init.method === "POST"
        ? { id: "remote_preview", status: "processing" }
        : {
            voices: [
              {
                id: "remote_preview",
                status: "done",
                sample_audio_url: "https://fixture.invalid/sample.wav",
              },
            ],
          },
    archiveSample: async () => {
      enter();
      await gate;
      return { audioFile: "preview.wav" };
    },
  });
  try {
    const prepared = await clones.prepare(new File(["voice"], "me.wav"), {
      name: "Original",
      permissionConfirmed: true,
    });
    await clones.submit(prepared.id);
    const refresh = clones.refresh(prepared.id);
    await entered;
    clones.patch(prepared.id, { favorite: true, name: "My narrator" });
    release();
    expect(await refresh).toMatchObject({
      phase: "ready",
      favorite: true,
      displayName: "My narrator",
      settings: { name: "Original" },
    });
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a prepared clone retains source, permission and remote identity across restart; observation never resubmits", async () => {
  const dir = mkdtempSync(join(tmpdir(), "clone-library-"));
  let store = openSharedArchive(dir);
  const requests = [];
  const request = async (path, init = {}) => {
    requests.push({ path, method: init.method ?? "GET" });
    return init.method === "POST"
      ? { id: "remote_123", status: "processing" }
      : {
          voices: [
            {
              id: "remote_123",
              voice_name: "Me",
              language_tag: "English",
              status: "done",
              sample_audio_url: "https://fixture.invalid/sample.mp3",
            },
          ],
        };
  };
  const args = {
    dir,
    scope: "project",
    projectKey: "film-a",
    request,
    probe: async () => ({ durationSeconds: 12, hasAudio: true }),
    archiveSample: async () => ({ audioFile: "sample.mp3" }),
  };
  try {
    let clones = createCloneLibrary({ ...args, store, registry: store });
    const prepared = await clones.prepare(new File(["source recording"], "sample.wav"), {
      name: "Me",
      language: "English",
      gender: "Male",
      noiseReduction: true,
      previewText: "Hello",
      permissionConfirmed: true,
    });
    const submitted = await clones.submit(prepared.id);
    expect(submitted).toMatchObject({
      phase: "processing",
      remoteId: "remote_123",
      permission: { confirmed: true },
      settings: { name: "Me" },
    });
    expect(existsSync(join(dir, "sources", submitted.sourceFile))).toBe(true);
    store.close();
    store = openSharedArchive(dir);
    clones = createCloneLibrary({ ...args, store, registry: store });
    expect(clones.list()[0].remoteId).toBe("remote_123");
    const ready = await clones.refresh(prepared.id);
    expect(ready).toMatchObject({
      phase: "ready",
      sampleAudioFile: "sample.mp3",
      remoteId: "remote_123",
    });
    expect(requests.filter((request) => request.method === "POST")).toHaveLength(1);
    await expect(clones.submit(prepared.id)).rejects.toThrow("already submitted");
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test("invalid voice samples and missing permission are rejected before saving a clone or spending", async () => {
  const dir = mkdtempSync(join(tmpdir(), "clone-validation-"));
  const store = openSharedArchive(dir);
  let submitted = 0;
  const clones = createCloneLibrary({
    dir,
    scope: "project",
    projectKey: "film-a",
    store,
    registry: store,
    request: async () => {
      submitted++;
    },
    probe: async () => ({ durationSeconds: 5, hasAudio: false }),
  });
  try {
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
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("simultaneous clone submissions spend once and preserve the attempt recipe", async () => {
  const dir = mkdtempSync(join(tmpdir(), "clone-claim-"));
  const store = openSharedArchive(dir);
  const secondStore = openSharedArchive(dir);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  let posts = 0;
  const make = (store) =>
    createCloneLibrary({
      dir,
      scope: "project",
      projectKey: "film-a",
      store,
      registry: store,
      probe: async () => ({ hasAudio: true, durationSeconds: 12 }),
      request: async () => {
        posts++;
        entered.resolve();
        await release.promise;
        return { id: "remote_claim", status: "processing" };
      },
    });
  const clones = make(store),
    second = make(secondStore);
  let pending;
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
      second.link(prepared.id, {
        remoteId: "remote_claim",
        permissionConfirmed: true,
      }),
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
    store.close();
    secondStore.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("linking an uncertain submission to its existing cloud voice never creates another clone", async () => {
  const dir = mkdtempSync(join(tmpdir(), "clone-link-")),
    store = openSharedArchive(dir);
  let posts = 0;
  const request = async (path, init = {}) => {
    if (init.method === "POST") {
      posts++;
      throw new Error("Response lost");
    }
    return {
      voices: [
        { id: "remote_existing", voice_name: "Me", language_tag: "English", status: "done" },
      ],
    };
  };
  const clones = createCloneLibrary({
    dir,
    scope: "project",
    projectKey: "film-a",
    store,
    registry: store,
    probe: async () => ({ hasAudio: true, durationSeconds: 12 }),
    request,
  });
  try {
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
    expect(linked.permission.confirmed).toBe(true);
    expect(linked.rights).toBeUndefined();
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a library rename preserves the original cloning recipe, and paid retry does not reuse an old actual fee", async () => {
  const dir = mkdtempSync(join(tmpdir(), "clone-retry-fees-")),
    store = openSharedArchive(dir);
  let posts = 0;
  const clones = createCloneLibrary({
    dir,
    scope: "project",
    projectKey: "film-a",
    store,
    registry: store,
    probe: async () => ({ hasAudio: true, durationSeconds: 12 }),
    request: async (path, init = {}) => {
      if (init.method === "POST") {
        posts++;
        return posts === 1
          ? { id: "remote_fee", status: "done", credits_deducted: 25 }
          : { id: "remote_fee", status: "processing" };
      }
      return { voices: [] };
    },
  });
  try {
    const prepared = await clones.prepare(new File(["voice"], "source.wav"), {
      name: "Original clone",
      permissionConfirmed: true,
    });
    const ready = await clones.submit(prepared.id);
    const renamed = clones.patch(ready.id, { name: "My narrator" });
    expect(renamed.settings.name).toBe("Original clone");
    expect(renamed.displayName).toBe("My narrator");
    const retry = await clones.retry(ready.id);
    expect(retry.creditsDeducted).toBeUndefined();
    expect(retry.attempts[0].creditsDeducted).toBe(25);
    expect(retry.attempts.at(-1).settings.name).toBe("Original clone");
    expect(posts).toBe(2);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

for (const seconds of [10, 300]) {
  test(`a permitted ${seconds}-second sample is accepted at the duration boundary`, async () => {
    const dir = mkdtempSync(join(tmpdir(), "clone-boundary-"));
    const store = openSharedArchive(dir);
    const clones = createCloneLibrary({
      dir,
      scope: "project",
      projectKey: "film",
      store,
      registry: store,
      probe: async () => ({ hasAudio: true, durationSeconds: seconds }),
      request: async () => {
        throw new Error("Validation must not contact GenVoice");
      },
    });
    try {
      const saved = await clones.prepare(new File(["sample"], "voice.wav"), {
        name: "Me",
        permissionConfirmed: true,
      });
      expect(saved.durationSeconds).toBe(seconds);
      expect(existsSync(join(dir, "sources", saved.sourceFile))).toBe(true);
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
for (const seconds of [9.999, 300.001]) {
  test(`a ${seconds}-second sample outside the supported duration is rejected without saving`, async () => {
    const dir = mkdtempSync(join(tmpdir(), "clone-boundary-"));
    const store = openSharedArchive(dir);
    const clones = createCloneLibrary({
      dir,
      scope: "project",
      projectKey: "film",
      store,
      registry: store,
      probe: async () => ({ hasAudio: true, durationSeconds: seconds }),
      request: async () => {
        throw new Error("Validation must not contact GenVoice");
      },
    });
    try {
      await expect(
        clones.prepare(new File(["sample"], "voice.wav"), {
          name: "Me",
          permissionConfirmed: true,
        }),
      ).rejects.toThrow("10 seconds to 5 minutes");
      expect(clones.list()).toEqual([]);
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
