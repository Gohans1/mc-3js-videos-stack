import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { strToU8, unzipSync, zipSync, type UnzipOptions } from "fflate";

import {
  buildMcSoundVault,
  scanPackDescriptors,
  writePackEntries,
} from "../build_mc_sound_vault.mjs";
import {
  runFfmpegAudioCheck,
  type FfmpegSpawnOptions,
  type FfmpegSpawnResult,
} from "../review/qc.ts";

const sha1 = (buf: Uint8Array) => createHash("sha1").update(buf).digest("hex");

const temps: string[] = [];
const makeTemp = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
};

const makeOgg = (dir: string, name: string, freq: number, durationSec: number): Buffer => {
  const out = join(dir, name);
  const res = spawnSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=${freq}:sample_rate=44100:duration=${durationSec}`,
      "-c:a",
      "libvorbis",
      out,
    ],
    { encoding: "utf8", timeout: 15_000 },
  );
  expect(res.status, res.stderr).toBe(0);
  return readFileSync(out);
};

const makeAudioMp4 = (outPath: string): void => {
  const res = spawnSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=black:s=64x64:r=10:d=0.5",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=48000:duration=0.5",
      "-af",
      "volume=-12dB",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-shortest",
      outPath,
    ],
    { encoding: "utf8", timeout: 15_000 },
  );
  expect(res.status, res.stderr).toBe(0);
};

afterEach(() => {
  while (temps.length > 0) {
    const dir = temps.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("wave19 scripts fixes", () => {
  test(
    "runFfmpegAudioCheck passes 64 MiB maxBuffer, skips only ENOENT, and fails on other spawn errors",
    () => {
      const noAudio = runFfmpegAudioCheck("missing.mp4", false, () => {
        throw new Error("should not spawn ffmpeg when hasAudio=false");
      });
      expect(noAudio).toEqual({
        id: "audio",
        status: "skip",
        summary: "skipped: video has no audio stream",
      });

      const recordedOpts: FfmpegSpawnOptions[] = [];
      const makeErrRunner =
        (code: string | undefined, message: string) =>
        (_cmd: string, _args: string[], opts: FfmpegSpawnOptions): FfmpegSpawnResult => {
          recordedOpts.push(opts);
          const err = Object.assign(new Error(message), code ? { code } : {});
          return { error: err, status: null, stderr: "" };
        };

      const enoentRes = runFfmpegAudioCheck(
        "clip.mp4",
        true,
        makeErrRunner("ENOENT", "spawnSync ffmpeg ENOENT"),
      );
      expect(enoentRes).toEqual({
        id: "audio",
        status: "skip",
        summary: "skipped: ffmpeg not found on PATH",
      });
      expect(recordedOpts[0]!.maxBuffer).toBeGreaterThanOrEqual(64 * 1024 * 1024);

      const enobufsRes = runFfmpegAudioCheck(
        "clip.mp4",
        true,
        makeErrRunner("ENOBUFS", "spawnSync ffmpeg ENOBUFS"),
      );
      expect(enobufsRes.status).toBe("fail");
      expect(enobufsRes.summary).toContain("spawnSync ffmpeg ENOBUFS");

      const etimedoutRes = runFfmpegAudioCheck(
        "clip.mp4",
        true,
        makeErrRunner("ETIMEDOUT", "spawnSync ffmpeg ETIMEDOUT"),
      );
      expect(etimedoutRes.status).toBe("fail");
      expect(etimedoutRes.summary).toContain("spawnSync ffmpeg ETIMEDOUT");

      const eaccesRes = runFfmpegAudioCheck(
        "clip.mp4",
        true,
        makeErrRunner("EACCES", "spawnSync ffmpeg EACCES"),
      );
      expect(eaccesRes.status).toBe("fail");
      expect(eaccesRes.summary).toContain("spawnSync ffmpeg EACCES");

      const unknownErrRes = runFfmpegAudioCheck(
        "clip.mp4",
        true,
        makeErrRunner(undefined, "unexpected kernel error"),
      );
      expect(unknownErrRes.status).toBe("fail");
      expect(unknownErrRes.summary).toContain("unexpected kernel error");

      const passRes = runFfmpegAudioCheck("clip.mp4", true, () => ({
        status: 0,
        stderr: "  Summary:\n    I: -14.2 LUFS\n    LRA: 4.5 LU\n    Peak: -1.5 dBFS\n",
      }));
      expect(passRes.status).toBe("pass");
      expect(passRes.metrics).toEqual({ lufs: -14.2, lra: 4.5, truePeakDbfs: -1.5 });

      const clippedRes = runFfmpegAudioCheck("clip.mp4", true, () => ({
        status: 0,
        stderr: "  Summary:\n    I: -10.0 LUFS\n    LRA: 3.0 LU\n    Peak: 0.4 dBFS\n",
      }));
      expect(clippedRes.status).toBe("fail");

      const dir = makeTemp("w19-qc-audio-");
      const mp4 = join(dir, "tone.mp4");
      makeAudioMp4(mp4);
      const realRes = runFfmpegAudioCheck(mp4, true);
      expect(["pass", "warn"]).toContain(realRes.status);
      expect(typeof realRes.metrics?.lufs).toBe("number");
    },
    20_000,
  );

  test(
    "scanPackDescriptors and writePackEntries avoid retaining bytes on descriptors",
    () => {
      const dir = makeTemp("w19-scan-pack-");
      const oggA = makeOgg(dir, "a.ogg", 330, 0.2);
      const oggB = makeOgg(dir, "b.ogg", 440, 0.2);
      const jarPath = join(dir, "spooky.jar");
      writeFileSync(
        jarPath,
        zipSync({
          "assets/spooky/sounds/steps/wood1.ogg": oggA,
          "assets/spooky/sounds/steps/wood2.ogg": oggB,
          "assets/spooky/sounds/steps/corrupt.ogg": strToU8("not-an-ogg"),
          "assets/spooky/sounds/music/skip_me.ogg": oggA,
          "assets/spooky/sounds.json": strToU8(
            JSON.stringify({
              "step.wood": { subtitle: "subtitles.spooky.wood", sounds: ["steps/wood1"] },
            }),
          ),
          "assets/spooky/lang/en_us.json": strToU8(
            JSON.stringify({ "subtitles.spooky.wood": "Wood creaks" }),
          ),
        }),
      );

      const captions = new Map<string, Set<string>>();
      const descriptors = scanPackDescriptors(
        jarPath,
        {
          file: "spooky.jar",
          source: "spooky",
          packTitle: "Spooky Pack",
          license: "MIT",
          credits: undefined,
          url: "https://example.test/spooky",
        },
        {},
        captions,
      );

      expect(descriptors.map((d) => d.entryName)).toEqual([
        "assets/spooky/sounds/steps/wood1.ogg",
        "assets/spooky/sounds/steps/wood2.ogg",
      ]);
      for (const desc of descriptors) {
        expect("bytes" in desc).toBe(false);
        expect(Object.values(desc).some((v) => v instanceof Uint8Array)).toBe(false);
      }
      expect([...(captions.get("spooky:steps/wood1") ?? [])]).toEqual(["Wood creaks"]);

      const outA = join(dir, "out/mc/blocks/wood-1.ogg");
      const outB = join(dir, "out/mc/blocks/wood-2.ogg");
      const writes = [
        { entryName: descriptors[0]!.entryName, target: outA },
        { entryName: descriptors[1]!.entryName, target: outB },
      ];
      expect(writePackEntries(jarPath, writes)).toBe(2);
      expect(readFileSync(outA).equals(oggA)).toBe(true);
      expect(readFileSync(outB).equals(oggB)).toBe(true);
      expect(writePackEntries(jarPath, writes)).toBe(0);
    },
    20_000,
  );

  test(
    "buildMcSoundVault writes packs one-by-one and releases pack buffers before vanillaFetchQueue",
    async () => {
      const root = makeTemp("w19-sound-vault-");
      const audioDir = join(root, "audio");
      const external = join(root, "external");
      const cacheDir = join(external, "mc-sound/.cache");
      const packsDir = join(external, "packs");
      mkdirSync(audioDir, { recursive: true });
      mkdirSync(join(root, "scripts"), { recursive: true });
      mkdirSync(cacheDir, { recursive: true });
      mkdirSync(packsDir, { recursive: true });

      const vanillaOgg = makeOgg(audioDir, "vanilla.ogg", 280, 0.2);
      const pack1a = makeOgg(audioDir, "pack1a.ogg", 350, 0.2);
      const pack1b = makeOgg(audioDir, "pack1b.ogg", 410, 0.2);
      const pack2a = makeOgg(audioDir, "pack2a.ogg", 520, 0.2);
      const bossOgg = makeOgg(audioDir, "boss.ogg", 190, 0.25);

      const vanillaHash = sha1(vanillaOgg);
      const pack1Jar = Buffer.from(
        zipSync({
          "assets/packone/sounds/cricket/chirp.ogg": pack1a,
          "assets/packone/sounds/cricket/chirp2.ogg": pack1b,
        }),
      );
      const pack2Jar = Buffer.from(
        zipSync({
          "assets/packtwo/sounds/bell/ring.ogg": pack2a,
          "assets/packtwo/sounds.json": strToU8(
            JSON.stringify({ "bell.ring": { subtitle: "subtitles.packtwo.bell", sounds: ["bell/ring"] } }),
          ),
          "assets/packtwo/lang/en_us.json": strToU8(
            JSON.stringify({ "subtitles.packtwo.bell": "Bell rings" }),
          ),
        }),
      );
      const witherJar = Buffer.from(
        zipSync({
          "assets/witherstormmod/sounds/music/boss_theme.ogg": bossOgg,
        }),
      );

      writeFileSync(join(packsDir, "pack-one.jar"), pack1Jar);
      writeFileSync(join(packsDir, "pack-two.jar"), pack2Jar);
      writeFileSync(
        join(packsDir, "crackers-wither-storm-mod-v-sides-soundtrack.jar"),
        witherJar,
      );

      let packBuffersLiveAtVanillaFetch = -1;
      const packBufferRefs: Array<WeakRef<Uint8Array>> = [];
      const packFilterSizes: number[] = [];

      const trackedUnzip = (data: Uint8Array, opts?: UnzipOptions) => {
        const out = unzipSync(data, opts);
        const oggKeys = Object.keys(out).filter((k) => k.toLowerCase().endsWith(".ogg"));
        if (oggKeys.length > 0) {
          packFilterSizes.push(oggKeys.length);
          for (const k of oggKeys) {
            packBufferRefs.push(new WeakRef(out[k]!));
          }
        }
        return out;
      };

      const server = createServer((req, res) => {
        if (req.url === `/${vanillaHash.slice(0, 2)}/${vanillaHash}`) {
          Bun.gc(true);
          packBuffersLiveAtVanillaFetch = packBufferRefs.filter(
            (ref) => ref.deref() !== undefined,
          ).length;
          res.end(vanillaOgg);
          return;
        }
        res.statusCode = 404;
        res.end("not found");
      });
      await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));

      try {
        const addr = server.address();
        const port = typeof addr === "object" && addr ? addr.port : 0;
        const baseUrl = `http://127.0.0.1:${port}`;

        writeFileSync(
          join(root, "scripts/vault-assets.json"),
          JSON.stringify({ minecraft: { version: "26.3", metadata: `${baseUrl}/26.3.json` } }),
        );
        writeFileSync(join(cacheDir, "version-26.3.json"), JSON.stringify({ assetIndex: { id: "34" } }));
        writeFileSync(
          join(cacheDir, "asset-index-34.json"),
          JSON.stringify({
            objects: {
              "minecraft/sounds/step/stone1.ogg": {
                hash: vanillaHash,
                size: vanillaOgg.length,
              },
            },
          }),
        );
        writeFileSync(
          join(root, "scripts/mc-sound-packs.json"),
          JSON.stringify({
            packs: [
              {
                file: "pack-one.jar",
                source: "pack-one",
                title: "Pack One",
                license: "MIT",
                downloadUrl: `${baseUrl}/packs/pack-one.jar`,
                sha1: sha1(pack1Jar),
              },
              {
                file: "pack-two.jar",
                source: "pack-two",
                title: "Pack Two",
                license: "MIT",
                downloadUrl: `${baseUrl}/packs/pack-two.jar`,
                sha1: sha1(pack2Jar),
              },
              {
                file: "crackers-wither-storm-mod-v-sides-soundtrack.jar",
                source: "wither-storm",
                title: "Wither Storm Mod",
                license: "MIT",
                downloadUrl: `${baseUrl}/packs/wither.jar`,
                sha1: sha1(witherJar),
              },
            ],
          }),
        );

        const summary = await buildMcSoundVault({
          root,
          external,
          mcAssetsDir: join(root, "empty-mc-assets"),
          resourcesBaseUrl: baseUrl,
          skipPeaks: true,
          clientJar: join(root, "missing-client.jar"),
          unzip: trackedUnzip,
        });

        expect(summary.total).toBe(5);
        expect(summary.vanillaFetched).toBe(1);
        expect(packBuffersLiveAtVanillaFetch).toBe(0);
        expect(packFilterSizes).toEqual([2, 1, 1, 2, 1, 1]);

        const outDir = join(external, "mc-sound");
        const sources = JSON.parse(readFileSync(join(outDir, "SOURCES.json"), "utf8")) as Record<
          string,
          { family?: string; variant?: number; heard?: string[]; kind: string; source: string }
        >;
        expect(Object.keys(sources)).toEqual([
          "bgm-wither-storm-music-boss-theme",
          "mc-pack-one-cricket-chirp-1",
          "mc-pack-one-cricket-chirp-2",
          "mc-pack-two-bell-ring",
          "mc-step-stone1",
        ]);
        expect(sources["mc-pack-one-cricket-chirp-1"]!.family).toBe("mc-pack-one-cricket-chirp");
        expect(sources["mc-pack-one-cricket-chirp-2"]!.variant).toBe(2);
        expect(sources["mc-pack-two-bell-ring"]!.heard).toEqual(["Bell rings"]);

        expect(
          readFileSync(join(outDir, "bgm/boss/bgm-wither-storm-music-boss-theme.ogg")).equals(
            bossOgg,
          ),
        ).toBe(true);
        expect(
          readFileSync(join(outDir, "mc/blocks/mc-pack-one-cricket-chirp-1.ogg")).equals(pack1a),
        ).toBe(true);
        expect(
          readFileSync(join(outDir, "mc/blocks/mc-pack-one-cricket-chirp-2.ogg")).equals(pack1b),
        ).toBe(true);
        expect(
          readFileSync(join(outDir, "mc/blocks/mc-pack-two-bell-ring.ogg")).equals(pack2a),
        ).toBe(true);
        expect(
          readFileSync(join(outDir, "mc/footsteps/mc-step-stone1.ogg")).equals(vanillaOgg),
        ).toBe(true);
        expect(existsSync(join(outDir, "SOURCES.json"))).toBe(true);
      } finally {
        await new Promise<void>((done) => server.close(() => done()));
      }
    },
    20_000,
  );
});
