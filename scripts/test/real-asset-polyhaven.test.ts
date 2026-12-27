import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import sharp from "sharp";

import { MC } from "./mc";

test("get fetches again a shelved blended model that was stocked before its opacity map", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ph-glass-"));
  mkdirSync(join(dir, "film/src"), { recursive: true });
  writeFileSync(join(dir, "film/package.json"), "{}");
  writeFileSync(join(dir, "film/src/scene.ts"), "");
  const flat = (v: number) =>
    sharp({ create: { width: 4, height: 4, channels: 3, background: { r: v, g: v, b: v } } })
      .png()
      .toBuffer();
  const gltf = {
    asset: { version: "2.0" },
    images: [{ uri: "textures/lamp_diff_1k.png" }],
    textures: [{ source: 0 }],
    materials: [
      { name: "lamp_glass", alphaMode: "BLEND", pbrMetallicRoughness: { baseColorTexture: { index: 0 } } },
    ],
  };
  const served: Record<string, Uint8Array | string> = {
    "/dl/lamp_1k.gltf": JSON.stringify(gltf),
    "/dl/lamp_diff_1k.png": await flat(200),
    "/dl/lamp_opacity_1k.png": await flat(60),
  };
  let offersOpacity = false;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname;
      const url = (name: string) => ({ url: new URL(`/dl/${name}`, request.url).href, size: served[`/dl/${name}`]!.length });
      if (path === "/info/cannon_01") return Response.json({ name: "Lamp", type: 2, authors: {}, dimensions: [100, 100, 100] });
      if (path === "/files/cannon_01")
        return Response.json({
          gltf: { "1k": { gltf: { ...url("lamp_1k.gltf"), include: { "textures/lamp_diff_1k.png": url("lamp_diff_1k.png") } } } },
          ...(offersOpacity && { opacity: { "1k": { png: url("lamp_opacity_1k.png") } } }),
        });
      return path in served ? new Response(served[path]) : new Response("", { status: 404 });
    },
  });
  const env = { ...process.env, POLYHAVEN_API_BASE: server.url.href.replace(/\/$/, ""), MC_VAULT_EXTERNAL: join(dir, "shelf") };
  mkdirSync(env.MC_VAULT_EXTERNAL);
  const get = async () => {
    const p = Bun.spawn(
      [MC, "real-asset", "get", "polyhaven:cannon_01", "--film", join(dir, "film"), "--res", "1k"],
      { env, stdout: "pipe", stderr: "pipe" },
    );
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    expect(code, out + err).toBe(0);
  };
  const alpha = async () => {
    const folder = join(dir, "film/assets/public/models/cannon_01");
    const uri = JSON.parse(readFileSync(join(folder, "lamp_1k.gltf"), "utf8")).images[0].uri;
    return (await sharp(readFileSync(join(folder, uri))).stats()).channels[3]?.min;
  };
  try {
    await get();
    expect(await alpha()).toBeUndefined();

    offersOpacity = true;
    await get();
    expect(await alpha()).toBe(60);

    server.stop(true);
    await get();
    expect(await alpha()).toBe(60);
  } finally {
    server.stop(true);
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);
