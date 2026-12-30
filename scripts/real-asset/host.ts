import { readFileSync, writeFileSync } from "node:fs";

import { filmFiles } from "./film-code";
import { UsageError } from "./usage-error";

const answers: Record<string, (ask: any) => unknown> = {
  "film-code": ({ film }) => filmFiles(film),
  meaning: async ({ entries, queries, model }) => {
    const { openMeaning } = await import("./meaning");
    const meaning = await openMeaning(entries, { model });
    const answers: number[][] = [];
    for (const query of queries) answers.push([...(await meaning.scores(query))]);
    return answers;
  },
  "metal-rough": async ({ path }) => (await import("./glb")).toMetalRough(path),
  slim: async ({ path, folder }) => {
    const { slimChange, slimModel } = await import("./glb");
    const made = await slimModel(path, folder);
    return { ...made, change: slimChange(made.facesAfter) };
  },
  "wire-alpha": async ({ path, folder, alphas }) =>
    (await import("./compress")).wireModelAlphaFiles(path, folder, alphas),
  "unity-sheet": async ({ zip, effect, to }) => {
    const { webp, ...made } = await (await import("./unity")).unitySheet(new Uint8Array(readFileSync(zip)), effect);
    writeFileSync(to, webp);
    return made;
  },
  "measure-clips": async ({ paths }: { paths: string[] }) => {
    const { fbxClipFacts } = await import("../../packages/real-actor/src/clip-facts");
    return paths.map((path) => {
      try {
        return { facts: fbxClipFacts(new Uint8Array(readFileSync(path)).buffer) };
      } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) };
      }
    });
  },
  "pose-strips": async ({ clips }: { clips: { path: string; to: string }[] }) => {
    const { fbxPoseStrip } = await import("../../packages/real-actor/src/pose-strip");
    const { default: sharp } = await import("sharp");
    return Promise.all(
      clips.map(async ({ path, to }) => {
        try {
          const strip = fbxPoseStrip(new Uint8Array(readFileSync(path)).buffer);
          await sharp(Buffer.from(strip)).png().toFile(to);
          return {};
        } catch (e) {
          return { error: e instanceof Error ? e.message : String(e) };
        }
      }),
    );
  },
  "exr-to-hdr": async ({ path, to }) => {
    writeFileSync(to, (await import("./convert")).exrToHdr(new Uint8Array(readFileSync(path))));
  },
  "turn-green": async ({ path }) => {
    writeFileSync(path, await (await import("./convert")).turnGreen(new Uint8Array(readFileSync(path))));
  },
  parts: async ({ path }) => (await import("./parts")).modelParts(path),
  "check-model": async ({ path, ...opts }) => (await import("./check")).checkModel(path, opts),
  "check-surface": async ({ folder }) => (await import("./check")).inspectSurfaceDir(folder),
  "code-maps": async ({ maps, ...form }) => (await import("./compress")).codeMaps(maps, form),
  compress: async (ask) => (await import("./compress-model")).compressModel(ask),
};

const ask = JSON.parse(await Bun.stdin.text());
const answer = async () => {
  try {
    return { answer: await answers[process.argv[2]!]!(ask) };
  } catch (e) {
    return {
      error: e instanceof Error ? e.message : String(e),
      usage: e instanceof UsageError,
    };
  }
};
process.on("SIGINT", () => process.exit(130));
console.log(JSON.stringify(await answer()));
