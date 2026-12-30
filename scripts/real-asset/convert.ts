import sharp from "sharp";
import * as THREE from "three";
import { EXRLoader } from "three/examples/jsm/loaders/EXRLoader.js";

const HDR_HEADER = "#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n";

export function exrToHdr(exr: Uint8Array): Uint8Array {
  const { data, width, height } = new EXRLoader()
    .setDataType(THREE.FloatType)
    .parse(exr.slice().buffer);
  if (!data || !width || !height || data.length !== width * height * 4)
    throw new Error("the EXR holds no colour picture");
  const header = Buffer.from(`${HDR_HEADER}-Y ${height} +X ${width}\n`, "ascii");
  const out = new Uint8Array(header.length + width * height * 4);
  out.set(header);
  let to = header.length;
  for (let row = height - 1; row >= 0; row--) {
    for (let from = row * width * 4, end = from + width * 4; from < end; from += 4, to += 4) {
      const [r, g, b] = [data[from]!, data[from + 1]!, data[from + 2]!];
      const most = Math.max(r, g, b);
      if (!(most > 1e-32)) continue;
      const exponent = Math.floor(Math.log2(most)) + 1;
      const scale = 256 / 2 ** exponent;
      out[to] = Math.max(0, r * scale);
      out[to + 1] = Math.max(0, g * scale);
      out[to + 2] = Math.max(0, b * scale);
      out[to + 3] = exponent + 128;
    }
  }
  return out;
}

export async function turnGreen(normal: Uint8Array): Promise<Uint8Array> {
  const { format } = await sharp(normal).metadata();
  const { data, info } = await sharp(normal)
    .removeAlpha()
    .toColourspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  for (let i = 1; i < data.length; i += info.channels) data[i] = 255 - data[i]!;
  const picture = sharp(data, {
    raw: { width: info.width, height: info.height, channels: info.channels },
  });
  return format === "jpeg"
    ? picture.jpeg({ quality: 95, chromaSubsampling: "4:4:4" }).toBuffer()
    : picture.png().toBuffer();
}
