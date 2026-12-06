import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openSharedArchive } from "../src/voice-playground-archive.mjs";
import { createCloneLibrary } from "../src/voice-playground-clone-library.mjs";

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
  const dir = mkdtempSync(join(tmpdir(), "clone-claim-")),
    store = openSharedArchive(dir);
  let posts = 0;
  let release;
  const gate = new Promise((r) => {
    release = r;
  });
  const clones = createCloneLibrary({
    dir,
    scope: "project",
    projectKey: "film-a",
    store,
    registry: store,
    probe: async () => ({ hasAudio: true, durationSeconds: 12 }),
    request: async () => {
      posts++;
      await gate;
      return { id: "remote_claim", status: "processing" };
    },
  });
  try {
    const prepared = await clones.prepare(new File(["voice"], "me.wav"), {
      name: "Me",
      permissionConfirmed: true,
    });
    const pending = Promise.allSettled([clones.submit(prepared.id), clones.submit(prepared.id)]);
    release();
    const results = await pending;
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(posts).toBe(1);
    expect(clones.get(prepared.id).attempts).toHaveLength(1);
  } finally {
    release?.();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("linking an uncertain submission to its existing cloud voice never creates another clone", async () => {
  const dir = mkdtempSync(join(tmpdir(), "clone-link-")),
    store = openSharedArchive(dir);
  let posts = 0;
  const clones = createCloneLibrary({
    dir,
    scope: "project",
    projectKey: "film-a",
    store,
    registry: store,
    probe: async () => ({ hasAudio: true, durationSeconds: 12 }),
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
    await expect(clones.submit(linked.id)).rejects.toThrow("already submitted");
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each([10, 300])(
  "a permitted %s-second sample is accepted at the duration boundary",
  async (seconds) => {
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
  },
);

test.each([9.999, 300.001])(
  "a %s-second sample outside the supported duration is rejected without saving",
  async (seconds) => {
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
  },
);
