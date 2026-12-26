import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const answers: Record<string, (ask: any) => unknown> = {
  pixels: async ({ pictures }: { pictures: { path: string; to: string }[] }) => {
    const { default: sharp } = await import("sharp");
    return Promise.all(
      pictures.map(async ({ path, to }) => {
        const { data, info } = await sharp(path, { ignoreIcc: true })
          .removeAlpha()
          .toColourspace("srgb")
          .raw()
          .toBuffer({ resolveWithObject: true });
        writeFileSync(to, data);
        return { width: info.width, height: info.height };
      }),
    );
  },
  picture: async ({ from, to, width, height, channels, quality }) => {
    const { default: sharp } = await import("sharp");
    const picture = sharp(readFileSync(from), { raw: { width, height, channels } });
    if (channels === 1) picture.toColourspace("b-w");
    const how = to.toLowerCase().match(/\.(webp|jpg)$/)?.[1];
    mkdirSync(dirname(to), { recursive: true });
    const { size } = await (
      how === "webp"
        ? picture.webp({ quality, effort: 6, exact: true })
        : how === "jpg"
          ? picture.jpeg({ quality, optimiseCoding: false })
          : picture.png({ compressionLevel: 9, adaptiveFiltering: true })
    ).toFile(to);
    return { bytes: size };
  },
  trees: async (ask) => (await import("./trees")).bakeTrees(ask),
  physics: async ({ config, out, compact, ...overrides }) => {
    const track = await (await import("./physics")).bakePhysicsConfig(config, overrides);
    if (out) {
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, compact ? JSON.stringify(track) : `${JSON.stringify(track, null, 2)}\n`);
    }
    return {
      bodies: Object.keys(track.bodies).length,
      frames: track.frames,
      hz: track.hz,
      events: track.events.length,
      out: out ?? null,
    };
  },
};

const { write } = console;
console.log = console.info = console.debug = console.error;
const say = (it: unknown) => write(`${JSON.stringify(it)}\n`);
try {
  const ask = JSON.parse(await Bun.stdin.text());
  say({ answer: await answers[process.argv[2]!]!(ask) });
} catch (e) {
  say({ error: e instanceof Error ? e.message : String(e) });
}
