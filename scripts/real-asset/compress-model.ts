import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

import { Logger, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, KHRTextureBasisu } from "@gltf-transform/extensions";
import { dedup, meshopt, metalRough, prune, textureCompress } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import sharp from "sharp";

import { isKtx2Bytes } from "./check";
import { bleedPngBuffer, encodeImageToKtx2, needKtx2, scratchDir, shouldKeepRawForReadback } from "./compress";
import { reduceToTriangles, SPEC_GLOSS } from "./glb";
import { parseJsonSafe, partPath, renameWithRetrySync, writeAtomic } from "./ledger";
import { UsageError } from "./usage-error";

const gltfUriPaths = (gltfPath: string, list: "images" | "buffers") =>
  ((parseJsonSafe(readFileSync(gltfPath, "utf8"))[list] ?? []) as { uri?: string }[])
    .map((i) => i.uri)
    .filter((u): u is string => Boolean(u && !u.startsWith("data:")))
    .map((u) => resolve(dirname(gltfPath), decodeURIComponent(u)));

const fileId = (file: string) => {
  const stat = statSync(file, { bigint: true, throwIfNoEntry: false });
  return stat && `${stat.dev}:${stat.ino}`;
};

export async function compressModel(ask: {
  input: string;
  output: string;
  maxSize: number;
  maxDataSize: number;
  triangles?: number;
  ktx2: boolean;
  keepRawManifest: boolean;
  keepRaw: string[];
}) {
  const { input, output, maxSize, maxDataSize, triangles, ktx2, keepRawManifest, keepRaw } = ask;
  if (triangles !== undefined && fileId(output) === fileId(input))
    throw new UsageError(
      "--triangles is lossy, so name an output other than the input: compress <in.glb> <out.glb> --triangles <n>",
    );
  const hasToktx =
    ktx2 && (await needKtx2("; omit --ktx2 for WebP + meshopt compression"));
  await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
  const io = new NodeIO()
    .setLogger(new Logger(Logger.Verbosity.ERROR))
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      "meshopt.decoder": MeshoptDecoder,
      "meshopt.encoder": MeshoptEncoder,
    });

  const sidecars = /\.gltf$/i.test(input)
    ? [...gltfUriPaths(input, "buffers"), ...gltfUriPaths(input, "images")]
    : [];
  const doc = await io.read(input);
  const bytesBefore = [...new Set([input, ...sidecars])].reduce((sum, f) => sum + statSync(f).size, 0);
  doc.setLogger(new Logger(Logger.Verbosity.ERROR));
  if (doc.getRoot().listExtensionsUsed().some((e) => e.extensionName === SPEC_GLOSS)) {
    await doc.transform(metalRough());
  }
  await doc.transform(dedup(), prune({ keepLeaves: true }));
  const faces = triangles === undefined ? undefined : await reduceToTriangles(doc, triangles);

  const colorSlots = new Set([
    "baseColorTexture",
    "emissiveTexture",
    "specularColorTexture",
    "sheenColorTexture",
    "diffuseTexture",
  ]);
  const cutoutTextures = new Set(
    doc
      .getRoot()
      .listMaterials()
      .filter((m) => m.getAlphaMode() === "MASK" || m.getAlphaMode() === "BLEND")
      .map((m) => m.getBaseColorTexture())
      .filter((t): t is NonNullable<typeof t> => Boolean(t)),
  );
  const textures = doc.getRoot().listTextures();

  const manifestKeepSet = new Set<string>();
  const rawManifestPath = `${output}.raw-manifest.json`;
  if (keepRawManifest && existsSync(rawManifestPath)) {
    try {
      const existing = parseJsonSafe(readFileSync(rawManifestPath, "utf8")) as {
        textures?: { name?: string; uri?: string; keepRaw?: boolean }[];
      };
      for (const item of existing.textures ?? []) {
        if (item.keepRaw) {
          if (item.name) manifestKeepSet.add(item.name.toLowerCase());
          if (item.uri) manifestKeepSet.add(item.uri.toLowerCase());
        }
      }
    } catch {
    }
  }

  const rawEntries: {
    index: number;
    name: string;
    uri: string;
    slots: string[];
    rawFile: string;
    width: number;
    height: number;
    readbackSafe: boolean;
    keptRaw: boolean;
  }[] = [];
  const rawDir = `${output}.raw`;

  for (let i = 0; i < textures.length; i++) {
    const tex = textures[i]!;
    const img = tex.getImage();
    if (!img || tex.getMimeType() === "image/ktx2" || isKtx2Bytes(img)) continue;
    const slots = tex
      .getGraph()
      .listParentEdges(tex)
      .map((e) => e.getName());
    const srgb = slots.some((s) => colorSlots.has(s));
    const isCutout = srgb && cutoutTextures.has(tex);
    if (isCutout) {
      const bled = await bleedPngBuffer(img);
      if (bled !== img) tex.setImage(bled).setMimeType("image/png");
    }
    if (keepRawManifest) {
      const label = tex.getURI() || tex.getName() || `texture_${i}`;
      const meta = await sharp(tex.getImage()!).metadata();
      const rawName = `${String(i).padStart(2, "0")}_${basename(label).replace(/[^\w.-]+/g, "_").replace(/\.[^.]+$/, "")}.png`;
      mkdirSync(rawDir, { recursive: true });
      await sharp(tex.getImage()!).png().toFile(join(rawDir, rawName));
      const keptRaw =
        shouldKeepRawForReadback(label, keepRaw, manifestKeepSet) ||
        (keepRaw.length === 0 &&
          manifestKeepSet.size === 0 &&
          /(?:canvas|readback|skin|face|screen|sign|label|paper|poster)/i.test(label));
      rawEntries.push({
        index: i,
        name: tex.getName() || `texture_${i}`,
        uri: tex.getURI(),
        slots,
        rawFile: relative(dirname(output), join(rawDir, rawName)).replaceAll("\\", "/"),
        width: meta.width ?? 0,
        height: meta.height ?? 0,
        readbackSafe: true,
        keptRaw: ktx2 ? keptRaw : true,
      });
    }
  }

  if (ktx2) {
    const scratch = scratchDir("ra-ktx2-");
    const whole4 = (n: number) => Math.max(4, Math.round(n / 4) * 4);
    let ktx2Count = 0;
    try {
      for (let i = 0; i < textures.length; i++) {
        const tex = textures[i]!;
        const img = tex.getImage();
        if (!img) continue;
        if (tex.getMimeType() === "image/ktx2" || isKtx2Bytes(img)) {
          ktx2Count++;
          continue;
        }
        const label = tex.getURI() || tex.getName() || `texture_${i}`;
        const keptEntry = rawEntries.find((e) => e.index === i);
        const skipKtx2 =
          shouldKeepRawForReadback(label, keepRaw, manifestKeepSet) ||
          Boolean(keptEntry?.keptRaw);
        const slots = tex
          .getGraph()
          .listParentEdges(tex)
          .map((e) => e.getName());
        const srgb = slots.some((s) => colorSlots.has(s));
        const cap = srgb ? maxSize : maxDataSize;
        if (skipKtx2) {
          const pic = sharp(img);
          const meta = await pic.metadata();
          const w = meta.width ?? 4;
          const h = meta.height ?? 4;
          const scale = Math.min(1, cap / Math.max(w, h));
          const rw = whole4(Math.max(4, Math.round(w * scale)));
          const rh = whole4(Math.max(4, Math.round(h * scale)));
          const rawPng = await pic.resize(rw, rh, { fit: "fill" }).png().toBuffer();
          tex.setImage(new Uint8Array(rawPng)).setMimeType("image/png").setURI("");
          continue;
        }
        const { bytes } = await encodeImageToKtx2(img, {
          maxPx: cap,
          srgb,
          hasToktx,
          scratchDir: scratch,
          tag: `t_${i}`,
        });
        tex.setImage(bytes).setMimeType("image/ktx2").setURI("");
        ktx2Count++;
      }
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
    if (ktx2Count > 0) doc.createExtension(KHRTextureBasisu).setRequired(true);
    for (const ext of doc.getRoot().listExtensionsUsed()) {
      if (ext.extensionName === "EXT_texture_webp") ext.dispose();
    }
  } else {
    await doc.transform(
      textureCompress({
        encoder: sharp,
        targetFormat: "webp",
        resize: [maxSize, maxSize],
        quality: 88,
        slots: /^(baseColorTexture|emissiveTexture|specularColorTexture|sheenColorTexture|diffuseTexture)$/,
      }),
      textureCompress({
        encoder: sharp,
        targetFormat: "webp",
        resize: [maxDataSize, maxDataSize],
        quality: 88,
        slots: /^(?!baseColorTexture$|emissiveTexture$|specularColorTexture$|sheenColorTexture$|diffuseTexture$)/,
      }),
    );
  }

  await doc.transform(meshopt({ encoder: MeshoptEncoder, level: "medium" }));
  mkdirSync(dirname(output), { recursive: true });
  const stageOut = partPath(output, ".glb");
  try {
    await io.write(stageOut, doc);
    renameWithRetrySync(stageOut, output);
  } catch (err) {
    rmSync(stageOut, { force: true });
    throw err;
  }
  if (keepRawManifest) {
    writeAtomic(
      rawManifestPath,
      `${JSON.stringify({ model: basename(output), textures: rawEntries }, null, 2)}\n`,
    );
  }
  return {
    bytesBefore,
    bytesAfter: statSync(output).size,
    textures: doc.getRoot().listTextures().length,
    ...(faces ? { facesBefore: faces.facesBefore, facesAfter: faces.facesAfter } : {}),
  };
}
