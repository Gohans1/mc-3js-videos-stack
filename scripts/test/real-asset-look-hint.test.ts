import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = join(import.meta.dir, "../real-asset.ts");
const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const run = async (args: string[], env: Record<string, string>) => {
  const child = Bun.spawn(["bun", CLI, ...args], {
    env: { ...process.env, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  expect(code, err).toBe(0);
  return out;
};

test("search hands back the same command with --look only when a row has a picture", async () => {
  const asset = { authors: { Tester: "All" }, download_count: 1, categories: [] };
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () =>
      Response.json({
        mossy_rock: {
          ...asset,
          name: "Mossy Rock",
          tags: ["rock"],
          thumbnail_url: "https://example.test/rock.png",
        },
        bare_stump: { ...asset, name: "Bare Stump", tags: ["stump"] },
      }),
  });
  const env = { POLYHAVEN_API_BASE: server.url.toString().replace(/\/$/, "") };
  const search = (...rest: string[]) => run(["search", ...rest, "--source", "polyhaven"], env);
  try {
    expect(await search("mossy rock", "-n", "3")).toContain(
      "bun run real-asset search 'mossy rock' -n 3 --source polyhaven --look\n",
    );
    expect(await search("$mossy rock")).toContain(
      "bun run real-asset search '$mossy rock' --source polyhaven --look\n",
    );
    expect(await search("@mossy's rock")).toContain(
      `bun run real-asset search "@mossy's rock" --source polyhaven --look\n`,
    );
    const unquotable = await search('mossy "rock"');
    expect(unquotable).toContain("add --look to the same command");
    expect(unquotable).not.toContain("bun run real-asset search");
    expect(await search("stump")).not.toContain("--look");
    expect(await search("mossy rock", "--json")).not.toContain("--look");
  } finally {
    server.stop(true);
  }
});

test("shelf hands back the same command with --look", async () => {
  const vault = mkdtempSync(join(tmpdir(), "ra-look-hint-"));
  dirs.push(vault);
  mkdirSync(join(vault, "real"));
  writeFileSync(
    join(vault, "real/catalog.json"),
    JSON.stringify({
      "polyhaven:mossy_rock": {
        id: "polyhaven:mossy_rock",
        name: "Mossy Rock",
        type: "model",
        res: "2k",
        categories: ["nature"],
        tags: ["rock"],
        license: "CC0 1.0",
        author: "Tester",
        url: "https://polyhaven.com/a/mossy_rock",
        files: [],
        MB: 1,
      },
    }),
  );
  const env = { MC_VAULT_EXTERNAL: vault, REAL_ASSET_MEANING: "off" };
  expect(await run(["shelf", "rock", "--type", "model"], env)).toContain(
    "bun run real-asset shelf rock --type model --look\n",
  );
  expect(await run(["shelf", "rock", "--json"], env)).not.toContain("--look");
});
