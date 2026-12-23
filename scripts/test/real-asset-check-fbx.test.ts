import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import sharp from "sharp";

import type { ModelCheckReport } from "../real-asset/check";

const CLI = join(import.meta.dir, "../real-asset.ts");
const temps: string[] = [];
const makeTemp = () => {
  const dir = mkdtempSync(join(tmpdir(), "real-asset-maps-test-"));
  temps.push(dir);
  return dir;
};

afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

const redOverBlue = async (size: number) => {
  const half = (b: number) =>
    sharp({ create: { width: size, height: size / 2, channels: 4, background: { r: 230 - b, g: 20, b: 20 + b, alpha: 1 } } })
      .png()
      .toBuffer();
  return sharp({ create: { width: size, height: size, channels: 4, background: "#000" } }).composite([
    { input: await half(0), top: 0, left: 0 },
    { input: await half(210), top: size / 2, left: 0 },
  ]);
};

function check(model: string, out: string): ModelCheckReport {
  const run = Bun.spawnSync([process.execPath, CLI, "check", model, "--out", out, "--json"], { timeout: 150_000 });
  const stdout = run.stdout.toString();
  if (!stdout.startsWith("{")) throw new Error(`check printed no report: ${stdout}${run.stderr.toString()}`);
  return JSON.parse(stdout) as ModelCheckReport;
}

async function pixels(path: string) {
  const { data, info } = await sharp(path).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const rows = (match: (r: number, g: number, b: number) => boolean) => {
    const found: number[] = [];
    for (let y = 0; y < info.height; y++) {
      let hits = 0;
      for (let x = 0; x < info.width; x++) {
        const i = (y * info.width + x) * 3;
        if (match(data[i]!, data[i + 1]!, data[i + 2]!)) hits++;
      }
      if (hits > 40) found.push(y);
    }
    return found;
  };
  return {
    red: rows((r, g, b) => r > 120 && g < 70 && b < 70),
    blue: rows((r, g, b) => b > 120 && r < 70 && g < 70),
  };
}

describe("real-asset check .fbx textures", () => {
  test("shows an .fbx texture from an outside file in both sheets", async () => {
    const dir = makeTemp();
    await (await redOverBlue(64)).png().toFile(join(dir, "atlas.png"));
    const model = join(dir, "quad.fbx");
    writeFileSync(
      model,
      `; FBX 7.4.0 project file
FBXHeaderExtension:  {
	FBXVersion: 7400
}
Objects:  {
	Geometry: 1000, "Geometry::", "Mesh" {
		Vertices: *12 {
			a: 0,0,0,1,0,0,1,1,0,0,1,0
		}
		PolygonVertexIndex: *4 {
			a: 0,1,2,-4
		}
		LayerElementUV: 0 {
			MappingInformationType: "ByPolygonVertex"
			ReferenceInformationType: "Direct"
			UV: *8 {
				a: 0,0,1,0,1,1,0,1
			}
		}
		Layer: 0 {
			LayerElement:  {
				Type: "LayerElementUV"
				TypedIndex: 0
			}
		}
	}
	Model: 2000, "Model::quad", "Mesh" {
		Version: 232
	}
	Material: 3000, "Material::poster", "" {
		ShadingModel: "phong"
	}
	Video: 5000, "Video::v", "Clip" {
		RelativeFilename: "atlas.png"
	}
	Texture: 4000, "Texture::t", "" {
		FileName: "atlas.png"
		RelativeFilename: "atlas.png"
	}
}
Connections:  {
	C: "OO",2000,0
	C: "OO",1000,2000
	C: "OO",3000,2000
	C: "OP",4000,3000, "DiffuseColor"
	C: "OO",5000,4000
}
`,
    );

    const report = check(model, join(dir, "quad.jpg"));

    expect(report.colourMaps).toEqual([{ materials: ["poster"], width: 64, height: 64 }]);
    for (const sheet of [report.sheet!, report.mapSheet!]) {
      const { red, blue } = await pixels(sheet);
      expect(red.length).toBeGreaterThan(10);
      expect(blue.length).toBeGreaterThan(10);
    }
  }, 180_000);
});
