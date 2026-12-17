import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { strToU8, zipSync } from "fflate";
import sharp from "sharp";

import { packArmChannelsToPng } from "../real-asset";
import { acgMaps, acgMapsFromFile } from "../real-asset/ambientcg";
import { downloadToFile } from "../real-asset/get-json";
import { readTorrent } from "../torrent.mjs";

const ROOT = resolve(import.meta.dir, "../..");
const LLAMA_PY = join(ROOT, "scripts/media/llama.py");
const TIGHTEN_PY = join(ROOT, "scripts/voice/tighten.py");
const REAL_ASSET_TS = join(ROOT, "scripts/real-asset.ts");
const PYTHON = Bun.which("python") ?? Bun.which("python3") ?? "python";

const temps: string[] = [];
const makeTemp = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
};

afterEach(() => {
  while (temps.length > 0) {
    const dir = temps.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

const benc = (v: unknown): Buffer =>
  typeof v === "number"
    ? Buffer.from(`i${v}e`)
    : Array.isArray(v)
      ? Buffer.concat([Buffer.from("l"), ...v.map(benc), Buffer.from("e")])
      : typeof v === "object" && v !== null && !Buffer.isBuffer(v)
        ? Buffer.concat([
            Buffer.from("d"),
            ...Object.keys(v)
              .sort()
              .flatMap((k) => [benc(k), benc((v as Record<string, unknown>)[k])]),
            Buffer.from("e"),
          ])
        : Buffer.concat([
            Buffer.from(`${Buffer.byteLength(v as string | Buffer)}:`),
            Buffer.from(v as string | Buffer),
          ]);

describe("wave17 scripts fixes", () => {
  test(
    "llama.py health poll respects deadline and sleeps 0.1s on non-200 HTTP responses",
    () => {
      const dir = makeTemp("w17-llama-");
      const media = join(dir, "frame.png");
      writeFileSync(media, Buffer.from([137, 80, 78, 71]));
      const outDir = join(dir, "out");
      mkdirSync(outDir, { recursive: true });
      const fakeServer = join(dir, "fake_server.py");
      writeFileSync(
        fakeServer,
        [
          "import http.server, sys, time",
          "port = int(sys.argv[sys.argv.index('--port') + 1])",
          "class H(http.server.BaseHTTPRequestHandler):",
          "    def do_GET(self):",
          "        self.send_response(204)",
          "        self.end_headers()",
          "    def log_message(self, *args):",
          "        pass",
          "srv = http.server.HTTPServer(('127.0.0.1', port), H)",
          "srv.serve_forever()",
        ].join("\n"),
      );

      const pyCode = [
        "import importlib.util, os, sys, time",
        "from pathlib import Path",
        "spec = importlib.util.spec_from_file_location('llama_mod', sys.argv[1])",
        "mod = importlib.util.module_from_spec(spec)",
        "spec.loader.exec_module(mod)",
        "os.environ['MC_MEDIA_TIMEOUT_SECONDS'] = '0.4'",
        "orig_open = mod.urllib.request.OpenerDirector.open",
        "hits = [0]",
        "def counted_open(self, fullurl, data=None, timeout=None):",
        "    hits[0] += 1",
        "    return orig_open(self, fullurl, data=data, timeout=timeout)",
        "mod.urllib.request.OpenerDirector.open = counted_open",
        "t0 = time.monotonic()",
        "try:",
        "    mod.infer(sys.executable, sys.argv[2], 'proj', 'vision', sys.argv[3], 'hi', 8, 64, 1, Path(sys.argv[4]))",
        "    raise AssertionError('expected TimeoutError')",
        "except TimeoutError:",
        "    elapsed = time.monotonic() - t0",
        "assert elapsed >= 0.35 and elapsed < 5.0, f'bad elapsed {elapsed}'",
        "assert 1 <= hits[0] <= 12, f'busy spin detected: {hits[0]} polls'",
      ].join("\n");

      const run = spawnSync(
        PYTHON,
        ["-c", pyCode, LLAMA_PY, fakeServer, media, outDir],
        { encoding: "utf8", timeout: 20_000 },
      );
      expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
    },
    20_000,
  );

  test(
    "downloadToFile streams with transient retries, size check, fatal 404, and cleans .part files",
    async () => {
      const dir = makeTemp("w17-dl-");
      const okFile = join(dir, "nested", "asset.bin");
      let tries = 0;
      const flaky = async () => {
        tries++;
        if (tries === 1) return new Response("busy", { status: 503 });
        if (tries === 2) {
          return new Response(
            new ReadableStream<Uint8Array>({
              start(ctrl) {
                ctrl.enqueue(strToU8("short"));
                ctrl.close();
              },
            }),
            { status: 200 },
          );
        }
        return new Response(
          new ReadableStream<Uint8Array>({
            start(ctrl) {
              ctrl.enqueue(strToU8("hello-"));
              ctrl.enqueue(strToU8("world"));
              ctrl.close();
            },
          }),
          { status: 200 },
        );
      };

      await expect(
        downloadToFile("https://example.test/a.bin", okFile, {
          size: 11,
          ask: flaky,
          retryDelayMs: 0,
        }),
      ).rejects.toThrow(/expected 11/);
      expect(existsSync(okFile)).toBe(false);
      expect(readdirSync(join(dir, "nested")).filter((f) => f.includes(".part"))).toEqual([]);

      let retryOkCalls = 0;
      const recover = async () => {
        retryOkCalls++;
        if (retryOkCalls === 1) return new Response("wait", { status: 503 });
        return new Response(strToU8("hello-world"), { status: 200 });
      };
      await downloadToFile("https://example.test/ok.bin", okFile, {
        size: 11,
        ask: recover,
        retryDelayMs: 0,
      });
      expect(retryOkCalls).toBe(2);
      expect(readFileSync(okFile, "utf8")).toBe("hello-world");
      expect(readdirSync(join(dir, "nested")).filter((f) => f.includes(".part"))).toEqual([]);

      const missingFile = join(dir, "nested", "missing.bin");
      let missingCalls = 0;
      await expect(
        downloadToFile("https://example.test/404.bin", missingFile, {
          ask: async () => {
            missingCalls++;
            return new Response("nope", { status: 404 });
          },
          retryDelayMs: 0,
        }),
      ).rejects.toThrow(/download failed \(404\)/);
      expect(missingCalls).toBe(1);
      expect(existsSync(missingFile)).toBe(false);
    },
    20_000,
  );

  test(
    "acgMapsFromFile streams only THREE_MAPS from disk, handles alreadyHeld/corrupt zips, and getAmbientCg works off shelf",
    async () => {
      const dir = makeTemp("w17-acg-");
      const zipPath = join(dir, "Brick001_1K-JPG.zip");
      const rawZip = zipSync({
        "Brick001_1K-JPG_Color.jpg": strToU8("color-bytes"),
        "Brick001_1K-JPG_NormalGL.jpg": strToU8("normal-gl"),
        "Brick001_1K-JPG_NormalDX.jpg": strToU8("normal-dx"),
        "Brick001_1K-JPG_Roughness.jpg": strToU8("rough-bytes"),
        "Brick001_1K-JPG.blend": strToU8("blend-ignored"),
        "Brick001_preview.png": strToU8("preview-ignored"),
      });
      writeFileSync(zipPath, rawZip);

      const memMaps = acgMaps(rawZip, "brick");
      expect(Object.keys(memMaps).sort()).toEqual([
        "brick_Color.jpg",
        "brick_NormalGL.jpg",
        "brick_Roughness.jpg",
      ]);

      const dest = join(dir, "extracted");
      const res = await acgMapsFromFile(zipPath, dest, "brick");
      expect(res.downloaded).toBe(true);
      expect(res.files.sort()).toEqual(["brick_Color.jpg", "brick_NormalGL.jpg", "brick_Roughness.jpg"]);
      expect(readdirSync(dest).sort()).toEqual(["brick_Color.jpg", "brick_NormalGL.jpg", "brick_Roughness.jpg"]);
      expect(readFileSync(join(dest, "brick_Color.jpg"), "utf8")).toBe("color-bytes");
      expect(readFileSync(join(dest, "brick_NormalGL.jpg"), "utf8")).toBe("normal-gl");

      const heldRes = await acgMapsFromFile(zipPath, dest, "brick", {
        alreadyHeld: (files) => files.length === 3 && files.every((f) => existsSync(join(dest, f.file))),
      });
      expect(heldRes.downloaded).toBe(false);

      const noColorZip = join(dir, "NoColor.zip");
      writeFileSync(noColorZip, zipSync({ "X_1K-JPG_NormalDX.jpg": strToU8("dx") }));
      await expect(acgMapsFromFile(noColorZip, join(dir, "nocolor"), "x")).rejects.toThrow(
        /no Color map.*NormalDX/,
      );
      expect(existsSync(join(dir, "nocolor"))).toBe(false);

      const corruptBytes = Uint8Array.from(
        zipSync({
          "Bad_1K-JPG_Color.jpg": [strToU8("hello-corrupt-".repeat(500)), { level: 0 }],
        }),
      );
      const dataStart = corruptBytes.indexOf(0x68);
      corruptBytes[dataStart] = (corruptBytes[dataStart]! ^ 0xff) & 0xff;
      const corruptZip = join(dir, "Corrupt.zip");
      writeFileSync(corruptZip, corruptBytes);
      const corruptDest = join(dir, "corrupt-out");
      await expect(acgMapsFromFile(corruptZip, corruptDest, "bad")).rejects.toThrow(/corrupt zip entry/);
      expect(readdirSync(corruptDest)).toEqual([]);

      const largeErrZip = join(dir, "LargeErr.zip");
      writeFileSync(
        largeErrZip,
        zipSync({ "Big_1K-JPG_Color.jpg": [randomBytes(256 * 1024), { level: 0 }] }),
      );
      const largeErrDest = join(dir, "large-err-out");
      await expect(acgMapsFromFile(largeErrZip, largeErrDest, "missing_sub/big")).rejects.toThrow(
        /ENOENT/,
      );
      rmSync(largeErrZip);
      expect(existsSync(largeErrZip)).toBe(false);
      expect(readdirSync(largeErrDest)).toEqual([]);

      const ext = join(dir, "ext");
      const shelf = join(ext, "real");
      const shelfRel = "ambientcg/Brick001_1K-JPG.zip";
      mkdirSync(join(shelf, "ambientcg"), { recursive: true });
      writeFileSync(join(shelf, shelfRel), rawZip);
      writeFileSync(
        join(shelf, "catalog.json"),
        JSON.stringify({
          "ambientcg:Brick001": {
            id: "ambientcg:Brick001",
            name: "Brick 001",
            type: "texture",
            res: "1k",
            categories: ["material"],
            tags: ["brick"],
            size: "1.00 x 1.00 m",
            license: "CC0 1.0",
            author: "ambientCG",
            url: "https://ambientcg.com/view?id=Brick001",
            files: [shelfRel],
            MB: 0.1,
          },
        }),
      );
      const film = join(dir, "film");
      mkdirSync(join(film, "src"), { recursive: true });
      writeFileSync(join(film, "src/scene.ts"), "");
      const cli = spawnSync(
        "bun",
        [REAL_ASSET_TS, "get", "ambientcg:Brick001", "--film", film, "--json"],
        {
          env: { ...process.env, MC_VAULT_EXTERNAL: ext },
          encoding: "utf8",
          timeout: 20_000,
        },
      );
      expect(cli.status, cli.stderr).toBe(0);
      const report = JSON.parse(cli.stdout);
      expect(report.id).toBe("ambientcg:Brick001");
      expect(report.downloaded).toBe(true);
      expect(existsSync(join(film, "assets/public/textures/Brick001/Brick001_Color.jpg"))).toBe(true);
      expect(existsSync(join(film, "assets/public/textures/Brick001/surface.json"))).toBe(true);
    },
    20_000,
  );

  test(
    "torrent.mjs bdecode rejects truncated, negative-length, non-numeric, and over-nested inputs cleanly",
    () => {
      const validInfo = { name: "pack", "piece length": 16384, pieces: "a".repeat(20), length: 10 };
      const validBytes = benc({ announce: "udp://tracker", info: validInfo });
      const parsed = readTorrent(validBytes);
      expect(parsed.btih).toBe(createHash("sha1").update(benc(validInfo)).digest("hex"));
      expect(parsed.name).toBe("pack");

      const malformed: (string | Buffer)[] = [
        Buffer.alloc(0),
        "i42",
        "ie",
        "iabce",
        "l4:test",
        "d4:infod4:name4:test",
        "d4:info-5:helloe",
        "d4:info+5:helloe",
        "d4:info1e2:ae",
        "d4:info999999999:abce",
        "di1e4:valee",
        `${"l".repeat(80)}${"e".repeat(80)}`,
        "i42e",
      ];
      for (const bad of malformed) {
        expect(() => readTorrent(Buffer.from(bad))).toThrow("not a .torrent file");
      }
    },
    20_000,
  );

  test(
    "tighten.py splice returns float32 with single-allocation accuracy across middle, lead, tail, and empty cuts",
    () => {
      const pyCode = [
        "import importlib.util, os, sys",
        "import numpy as np",
        "sys.path.insert(0, os.path.dirname(sys.argv[1]))",
        "spec = importlib.util.spec_from_file_location('tighten_mod', sys.argv[1])",
        "mod = importlib.util.module_from_spec(spec)",
        "spec.loader.exec_module(mod)",
        "def ref_splice(x, cuts):",
        "    if not cuts: return x",
        "    fade = int(mod.XFADE * mod.SR)",
        "    pieces, last = [], 0",
        "    for c0, c1, *_ in cuts:",
        "        end = max(last, min(len(x), int(c0 * mod.SR) + (0 if c0 == 0 else fade // 2)))",
        "        pieces.append(x[last:end])",
        "        last = max(0, min(len(x), int(c1 * mod.SR) - (0 if c1 >= len(x) / mod.SR else fade // 2)))",
        "    pieces.append(x[last:])",
        "    y = pieces[0]",
        "    for p in pieces[1:]:",
        "        n = min(fade, len(y), len(p))",
        "        if n > 0:",
        "            ramp = np.sin(np.linspace(0, np.pi / 2, n)) ** 2",
        "            y = np.concatenate([y[:-n], y[-n:] * ramp[::-1] + p[:n] * ramp, p[n:]])",
        "        else:",
        "            y = np.concatenate([y, p])",
        "    if cuts[0][0] == 0 and len(y) > 0:",
        "        n = min(fade, len(y))",
        "        ramp = np.sin(np.linspace(0, np.pi / 2, n)) ** 2",
        "        y[:n] = y[:n] * ramp",
        "    if cuts[-1][1] >= len(x) / mod.SR and len(y) > 0:",
        "        n = min(fade, len(y))",
        "        ramp = np.sin(np.linspace(0, np.pi / 2, n)) ** 2",
        "        y[-n:] = y[-n:] * ramp[::-1]",
        "    return y.astype(np.float32)",
        "sr = mod.SR",
        "t = np.arange(int(3.0 * sr), dtype=np.float32) / np.float32(sr)",
        "x = (0.5 * np.sin(2 * np.pi * 220 * t)).astype(np.float32)",
        "x_orig = x.copy()",
        "cases = [",
        "    [],",
        "    [(0.4, 0.9, 'a', 'b'), (1.5, 2.1, 'b', 'c')],",
        "    [(0.0, 0.3, '<start>', 'a'), (0.8, 1.4, 'a', 'b'), (2.2, 3.0, 'b', '<end>')],",
        "    [(0.002, 0.004, 'tiny', 'piece'), (0.5, 1.0, 'p1', 'p2')],",
        "]",
        "for cuts in cases:",
        "    got = mod.splice(x, cuts)",
        "    ref = ref_splice(x, cuts)",
        "    assert got.dtype == np.float32, f'expected float32, got {got.dtype}'",
        "    assert len(got) == len(ref), f'len mismatch {len(got)} vs {len(ref)}'",
        "    assert np.allclose(got, ref, atol=1e-5, rtol=0), f'max diff {np.max(np.abs(got - ref))}'",
        "    if cuts: assert not np.shares_memory(got, x)",
        "assert np.array_equal(x, x_orig)",
      ].join("\n");

      const run = spawnSync(PYTHON, ["-c", pyCode, TIGHTEN_PY], {
        encoding: "utf8",
        timeout: 20_000,
      });
      expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
    },
    20_000,
  );

  test(
    "packArmChannelsToPng and pack-surface downscale channels to maxDataSize before ARM packing",
    async () => {
      const dir = makeTemp("w17-arm-");
      const makeChannel = (w: number, h: number, val: number) =>
        sharp({
          create: { width: w, height: h, channels: 3, background: { r: val, g: val, b: val } },
        })
          .png()
          .toBuffer();

      const aoPath = join(dir, "brick_AmbientOcclusion.png");
      const roughPath = join(dir, "brick_Roughness.png");
      const metalPath = join(dir, "brick_Metalness.png");
      const colorPath = join(dir, "brick_Color.png");
      writeFileSync(aoPath, await makeChannel(400, 200, 120));
      writeFileSync(roughPath, await makeChannel(400, 200, 180));
      writeFileSync(metalPath, await makeChannel(400, 200, 40));
      writeFileSync(colorPath, await makeChannel(400, 200, 200));

      const downscaled = await packArmChannelsToPng(
        { ao: aoPath, rough: roughPath, metal: metalPath },
        100,
      );
      expect(downscaled.width).toBe(100);
      expect(downscaled.height).toBe(50);
      const downMeta = await sharp(downscaled.png).metadata();
      expect(downMeta.width).toBe(100);
      expect(downMeta.height).toBe(50);
      const { data: downRaw } = await sharp(downscaled.png).raw().toBuffer({ resolveWithObject: true });
      expect(downRaw[0]).toBe(120);
      expect(downRaw[1]).toBe(180);
      expect(downRaw[2]).toBe(40);

      const noEnlarge = await packArmChannelsToPng({ ao: aoPath, rough: roughPath }, 1024);
      expect(noEnlarge.width).toBe(400);
      expect(noEnlarge.height).toBe(200);
      const { data: fallbackRaw } = await sharp(noEnlarge.png).raw().toBuffer({ resolveWithObject: true });
      expect(fallbackRaw[0]).toBe(120);
      expect(fallbackRaw[1]).toBe(180);
      expect(fallbackRaw[2]).toBe(0);

      const cli = spawnSync(
        "bun",
        [REAL_ASSET_TS, "pack-surface", dir, "--max-data-size", "64", "--json"],
        { encoding: "utf8", timeout: 20_000 },
      );
      expect(cli.status, cli.stderr).toBe(0);
      const outArm = join(dir, "brick_arm.jpg");
      expect(existsSync(outArm)).toBe(true);
      const armMeta = await sharp(outArm).metadata();
      expect(armMeta.width).toBe(64);
      expect(armMeta.height).toBe(32);
    },
    20_000,
  );
});
