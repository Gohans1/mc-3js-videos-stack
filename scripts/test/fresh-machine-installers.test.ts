import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { strToU8, zipSync } from "fflate";

import {
  chromeBinaryName,
  extractChromeHeadlessZip,
  findChromeHeadlessShell,
  runSetupChrome,
} from "../setup_chrome.ts";
import {
  buildGlslStudiesIndex,
  installOpticsGroup,
  loadOpticsManifest,
  OPTICS_ASSET_GROUPS,
  type OpticsManifest,
  writeGlslStudiesIndex,
} from "../setup_optics.ts";
import { packRealAssets, packVault, restoreRealAssets } from "../sound_zip.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../..");
const temps: string[] = [];

const mkTemp = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
};

const put = (file: string, body: string | Uint8Array): void => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body);
};

afterEach(() => {
  while (temps.length > 0) {
    rmSync(temps.pop()!, { recursive: true, force: true, maxRetries: 3 });
  }
});

describe("setup_optics, optics.json & shader studies", () => {
  test("optics.json defines valid URLs, 64-hex SHA-256 hashes, and pinned glslStudies commit", () => {
    const manifest = loadOpticsManifest();
    for (const group of OPTICS_ASSET_GROUPS) {
      const spec = manifest.groups[group];
      expect(spec.assets.length).toBeGreaterThan(0);
      for (const asset of spec.assets) {
        expect(asset.sourceUrl).toMatch(/^https:\/\//);
        expect(asset.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(asset.bytes).toBeGreaterThan(0);
      }
    }
    expect(manifest.glslStudies.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(manifest.glslStudies.repo).toMatch(/^https:\/\//);
  });

  test("installOpticsGroup writes assets + ATTRIBUTION.json on valid SHA-256 and cleans up on mismatch", async () => {
    const local = mkTemp("optics-install-");
    const payload = strToU8("LUT_3D_SIZE 2\n0 0 0\n1 1 1\n");
    const validSha = createHash("sha256").update(payload).digest("hex");
    const makeManifest = (sha256: string): OpticsManifest => ({
      groups: {
        gobos: {
          dir: "gobos",
          license: "CC0-1.0",
          assets: [{ file: "gobo.png", sourceUrl: "https://example.invalid/gobo.png", bytes: payload.length, sha256, license: "CC0-1.0" }],
        },
        ies: { dir: "ies", license: "MIT", assets: [] },
        luts: { dir: "luts/spectral-film", license: "MIT", assets: [] },
        optics: { dir: "optics", license: "MIT", assets: [] },
      },
      glslStudies: { dir: "glsl-studies", repo: "https://example.invalid/glsl.git", source: "https://example.invalid/glsl", commit: "c740fe3fe53a4b3d12ccdbfa1c15ad8a6470ada6", license: "MIT" },
    });
    const fetchFn = (async () => new Response(payload, { status: 200 })) as unknown as typeof fetch;

    const bad = await installOpticsGroup("gobos", { local, manifest: makeManifest("0".repeat(64)), fetchFn, log: () => {} });
    expect(bad.ok).toBe(false);
    expect(bad.error).toContain("SHA-256 mismatch");
    expect(existsSync(join(local, "gobos", "gobo.png"))).toBe(false);
    expect((existsSync(join(local, "gobos")) ? readdirSync(join(local, "gobos")) : []).some((f) => f.includes(".part"))).toBe(false);

    const good = await installOpticsGroup("gobos", { local, manifest: makeManifest(validSha), fetchFn, log: () => {} });
    expect(good.ok).toBe(true);
    expect(good.downloaded).toBe(1);
    expect(readFileSync(join(local, "gobos", "gobo.png"))).toEqual(Buffer.from(payload));
    const attribution = JSON.parse(readFileSync(join(local, "gobos", "ATTRIBUTION.json"), "utf8")) as {
      license: string;
      assets: Array<{ file: string; sha256: string }>;
    };
    expect(attribution.license).toBe("CC0-1.0");
    expect(attribution.assets[0]?.sha256).toBe(validSha);
  });

  test("installOpticsGroup glsl-studies handles checkOnly, stub gitRunner install, and pinned fetch failure", async () => {
    const local = mkTemp("optics-glsl-");
    const manifest = loadOpticsManifest();

    const missingCheck = await installOpticsGroup("glsl-studies", { local, manifest, checkOnly: true, log: () => {} });
    expect(missingCheck.ok).toBe(false);
    expect(missingCheck.missing).toEqual(["glsl-studies"]);

    const failFetch = await installOpticsGroup("glsl-studies", {
      local,
      manifest,
      log: () => {},
      gitRunner: (args, cwd) => {
        if (args[0] === "clone") {
          const dest = args[args.length - 1]!;
          put(join(dest, ".git", "HEAD"), "ref: refs/heads/main\n");
          put(join(dest, "water", "lib", "01_wave.glsl"), "#version 300 es\nvoid main(){}\n");
          return { status: 0, stdout: "", stderr: "" };
        }
        if (args[0] === "rev-parse") return { status: 0, stdout: "0000000000000000000000000000000000000000\n", stderr: "" };
        if (args[0] === "fetch") return { status: 128, stdout: "", stderr: "fatal: upload-pack error" };
        return { status: 0, stdout: cwd, stderr: "" };
      },
    });
    expect(failFetch.ok).toBe(false);
    expect(failFetch.error).toContain("git fetch pinned commit");
    expect(existsSync(join(local, manifest.glslStudies.dir))).toBe(false);

    const calls: string[][] = [];
    const okInstall = await installOpticsGroup("glsl-studies", {
      local,
      manifest,
      log: () => {},
      gitRunner: (args) => {
        calls.push(args);
        if (args[0] === "clone") {
          const dest = args[args.length - 1]!;
          put(join(dest, ".git", "HEAD"), "ref: refs/heads/main\n");
          put(join(dest, "water", "lib", "01_wave.glsl"), "#version 300 es\nvoid main(){}\n");
          return { status: 0, stdout: "", stderr: "" };
        }
        if (args[0] === "rev-parse") return { status: 0, stdout: `${manifest.glslStudies.commit}\n`, stderr: "" };
        return { status: 0, stdout: "", stderr: "" };
      },
    });
    expect(okInstall.ok).toBe(true);
    expect(okInstall.downloaded).toBe(1);
    expect(okInstall.indexCount).toBe(1);
    expect(calls[0]?.[0]).toBe("clone");

    const okCheck = await installOpticsGroup("glsl-studies", { local, manifest, checkOnly: true, log: () => {} });
    expect(okCheck.ok).toBe(true);
    expect(okCheck.indexCount).toBe(1);
  });

  test("buildGlslStudiesIndex + writeGlslStudiesIndex produce valid schema and shader CLI hints missing index", () => {
    const studiesDir = mkTemp("glsl-studies-");
    put(join(studiesDir, "water", "README.md"), "- [Calm Ripples](lib/01_ripples.glsl)\n");
    put(join(studiesDir, "water", "lib", "01_ripples.glsl"), "// Gentle water wave\nfloat w() { return 1.0; }\n");
    put(join(studiesDir, "water", "animated", "01_ripples.glsl"), "#version 300 es\nvoid main(){}\n");
    put(join(studiesDir, "raymarch", "lib", "02_box_sdf.glsl"), "#version 300 es\n// Signed distance box\nfloat sdBox() { return 0.0; }\n");

    const built = buildGlslStudiesIndex(studiesDir);
    expect(built.count).toBe(2);
    expect(built.categories).toEqual(["raymarch", "water"]);
    const waterStudy = built.studies.find((s) => s.id === "water/01");
    expect(waterStudy?.name).toBe("Calm Ripples");
    expect(waterStudy?.standalone).toBe(false);
    expect(waterStudy?.live).toBe("water/animated/01_ripples.glsl");
    expect(built.studies.find((s) => s.id === "raymarch/02")?.standalone).toBe(true);

    const written = writeGlslStudiesIndex(studiesDir);
    expect(JSON.parse(readFileSync(join(studiesDir, "index.json"), "utf8"))).toEqual(written);

    const shaderScript = join(REPO_ROOT, "scripts", "shader.ts");
    const helpRes = spawnSync(process.execPath, [shaderScript, "--help"], { cwd: REPO_ROOT, encoding: "utf8", timeout: 20_000 });
    expect(helpRes.status).toBe(0);
    expect(helpRes.stdout).toContain("studies");

    const emptyVault = mkTemp("shader-missing-vault-");
    const missRes = spawnSync(process.execPath, [shaderScript, "studies", "list"], {
      cwd: REPO_ROOT,
      env: { ...process.env, MC_VAULT_ROOT: emptyVault },
      encoding: "utf8",
      timeout: 20_000,
    });
    expect(missRes.status).toBe(1);
    expect(missRes.stderr).toContain("bun run setup:optics --only glsl-studies");
  }, 30_000);

  test("setup_optics CLI rejects empty --only and unknown group with exit 2", () => {
    const opticsScript = join(REPO_ROOT, "scripts", "setup_optics.ts");
    const runOptics = (args: string[]) =>
      spawnSync(process.execPath, [opticsScript, ...args], {
        cwd: REPO_ROOT,
        encoding: "utf8",
        timeout: 15_000,
      });

    const emptyRes = runOptics(["--only", ""]);
    expect(emptyRes.status).toBe(2);
    expect(emptyRes.stderr).toContain("unknown optics group");

    const bogusRes = runOptics(["--only", "bogus"]);
    expect(bogusRes.status).toBe(2);
    expect(bogusRes.stderr).toContain("bogus");
  }, 30_000);
});

describe("setup_chrome & real-film zip packing", () => {
  test("extractChromeHeadlessZip strips top folder, rejects zip-slip, and runSetupChrome stays idempotent", async () => {
    const root = mkTemp("setup-chrome-");
    const extractDest = join(root, "extracted");
    const zipBytes = zipSync({
      "chrome-headless-shell-win64/chrome-headless-shell.exe": strToU8("MZ-fake-chrome"),
      "chrome-headless-shell-win64/locales/en-US.pak": strToU8("pak-data"),
    });
    const zipPath = join(root, "chrome.zip");
    writeFileSync(zipPath, zipBytes);

    const extracted = await extractChromeHeadlessZip(zipPath, extractDest, { platformTag: "win64", platform: "win32" });
    expect(extracted.files).toBe(2);
    expect(readFileSync(join(extractDest, "chrome-headless-shell.exe"), "utf8")).toBe("MZ-fake-chrome");
    expect(readFileSync(join(extractDest, "locales", "en-US.pak"), "utf8")).toBe("pak-data");
    expect(existsSync(join(extractDest, "chrome-headless-shell-win64"))).toBe(false);

    const slipRel = join(root, "slip-rel.zip");
    writeFileSync(slipRel, zipSync({ "../evil.exe": strToU8("bad") }));
    await expect(extractChromeHeadlessZip(slipRel, join(root, "slip-out-1"))).rejects.toThrow(
      /unsafe zip entry|invalid (?:relative|absolute) path/i,
    );
    expect(existsSync(join(root, "evil.exe"))).toBe(false);

    const slipAbs = join(root, "slip-abs.zip");
    writeFileSync(slipAbs, zipSync({ "/abs.exe": strToU8("bad") }));
    await expect(extractChromeHeadlessZip(slipAbs, join(root, "slip-out-2"))).rejects.toThrow(
      /unsafe zip entry|(?:invalid relative|absolute) path/i,
    );

    const local = join(root, "vault");
    let currentVersion = "149.0.7790.0";
    let downloads = 0;
    const fetchFn = (async () =>
      new Response(
        JSON.stringify({
          channels: { Stable: { version: currentVersion, downloads: { "chrome-headless-shell": [{ platform: "win64", url: "https://example.invalid/win64.zip" }] } } },
        }),
        { status: 200 },
      )) as unknown as typeof fetch;
    const downloadZip = async (_url: string, destZip: string) => {
      downloads++;
      writeFileSync(destZip, zipBytes);
    };

    const first = await runSetupChrome({ local, platform: "win32", arch: "x64", fetchFn, downloadZip, log: () => {} });
    expect(first.ok).toBe(true);
    expect(first.downloaded).toBe(true);
    expect(readFileSync(join(first.installDir, ".version"), "utf8").trim()).toBe("149.0.7790.0");
    expect(findChromeHeadlessShell({ local, platform: "win32", arch: "x64" }).version).toBe("149.0.7790.0");
    expect(readdirSync(join(local, "tools")).filter((n) => n.startsWith(".chrome"))).toEqual([]);

    const second = await runSetupChrome({ local, platform: "win32", arch: "x64", fetchFn, downloadZip, log: () => {} });
    expect(second.ok).toBe(true);
    expect(second.downloaded).toBe(false);
    expect(downloads).toBe(1);

    currentVersion = "150.0.0.1";
    const forced = await runSetupChrome({ local, force: true, platform: "win32", arch: "x64", fetchFn, downloadZip, log: () => {} });
    expect(forced.ok).toBe(true);
    expect(forced.downloaded).toBe(true);
    expect(forced.version).toBe("150.0.0.1");
    expect(downloads).toBe(2);
  });

  test("setup_chrome CLI verifies temp MC_VAULT_ROOT missing vs seeded and rejects --check --force", () => {
    const chromeScript = join(REPO_ROOT, "scripts", "setup_chrome.ts");
    const runChrome = (args: string[], vaultRoot: string) =>
      spawnSync(process.execPath, [chromeScript, ...args], {
        cwd: REPO_ROOT,
        env: { ...process.env, MC_VAULT_ROOT: vaultRoot },
        encoding: "utf8",
        timeout: 20_000,
      });

    const vault = mkTemp("chrome-cli-vault-");
    expect(runChrome(["--check", "--force"], vault).status).toBe(2);

    const missing = runChrome(["--check", "--json"], vault);
    expect(missing.status, missing.stderr).toBe(1);
    const missingParsed = JSON.parse(missing.stdout) as { ok: boolean; installed: boolean };
    expect(missingParsed.ok).toBe(false);
    expect(missingParsed.installed).toBe(false);

    const installDir = join(vault, "tools", "chrome-headless-shell");
    put(join(installDir, chromeBinaryName()), "stub-chrome");
    put(join(installDir, ".version"), "149.0.7790.0\n");

    const seeded = runChrome(["--check", "--json"], vault);
    expect(seeded.status, seeded.stderr).toBe(0);
    const seededParsed = JSON.parse(seeded.stdout) as { ok: boolean; installed: boolean; version: string | null };
    expect(seededParsed.ok).toBe(true);
    expect(seededParsed.installed).toBe(true);
    expect(seededParsed.version).toBe("149.0.7790.0");
  }, 30_000);

  test("packRealAssets/restoreRealAssets roundtrip, reject traversal, and core pack includes optics & studies", async () => {
    const root = mkTemp("real-pack-");
    const srcLocal = join(root, "src-vault");
    const srcExt = join(root, "src-ext");
    const dstLocal = join(root, "dst-vault");
    const dstExt = join(root, "dst-ext");

    put(join(srcExt, "real", "catalog.json"), '{"items":1}');
    put(join(srcLocal, "tools", "mpfb", "pack1.zip"), "zipbytes");
    for (const dir of ["gobos", "ies", "luts", "optics", "glsl-studies"]) {
      put(join(srcLocal, dir, "sample.txt"), dir);
    }

    const realZip = join(root, "real.zip");
    const packed = await packRealAssets({ local: srcLocal, external: srcExt, out: realZip, log: () => {} });
    expect(packed.files).toBe(2);
    expect(packed.parts).toEqual(["mpfb", "real"]);

    expect(await restoreRealAssets({ zip: realZip, local: dstLocal, external: dstExt, log: () => {} })).toEqual({
      written: 2,
      kept: 0,
      parts: ["mpfb", "real"],
    });
    expect(readFileSync(join(dstExt, "real", "catalog.json"), "utf8")).toBe('{"items":1}');
    expect(readFileSync(join(dstLocal, "tools", "mpfb", "pack1.zip"), "utf8")).toBe("zipbytes");
    expect(await restoreRealAssets({ zip: realZip, local: dstLocal, external: dstExt, log: () => {} })).toEqual({
      written: 0,
      kept: 2,
      parts: ["mpfb", "real"],
    });

    const traversalZip = join(root, "traversal.zip");
    writeFileSync(traversalZip, zipSync({ "real/../../escape.txt": strToU8("bad") }));
    await expect(
      restoreRealAssets({ zip: traversalZip, local: join(root, "bad-l"), external: join(root, "bad-e"), log: () => {} }),
    ).rejects.toThrow(/outside|not a real-film|invalid/i);

    const foreignZip = join(root, "foreign.zip");
    writeFileSync(foreignZip, zipSync({ "notes/escape.txt": strToU8("bad") }));
    await expect(
      restoreRealAssets({ zip: foreignZip, local: join(root, "bad-l2"), external: join(root, "bad-e2"), log: () => {} }),
    ).rejects.toThrow(/not a real-film/i);

    const core = await packVault({ local: srcLocal, out: join(root, "core.zip"), part: "core", log: () => {} });
    expect(core.parts).toEqual(["glsl-studies", "gobos", "ies", "luts", "optics"]);
  });
});
