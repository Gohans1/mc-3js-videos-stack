import { readFileSync, writeFileSync } from "node:fs";

import { filmFiles } from "./usage";

const answers: Record<string, (ask: any) => unknown> = {
  "film-code": ({ film }) => filmFiles(film),
  meaning: async ({ entries, query }) => {
    const { openMeaning } = await import("./meaning");
    return [...(await (await openMeaning(entries)).scores(query))];
  },
  "metal-rough": async ({ path }) => (await import("./glb")).toMetalRough(path),
  slim: async ({ path, folder }) => {
    const { slimChange, slimModel } = await import("./glb");
    const made = await slimModel(path, folder);
    return { ...made, change: slimChange(made.facesAfter) };
  },
  "wire-alpha": async ({ path, folder, alphas }) =>
    (await import("./compress")).wireModelAlphaFiles(path, folder, alphas),
  "surface-warnings": async ({ folder }) =>
    (await (await import("./check")).inspectSurfaceDir(folder)).warnings,
  "unity-sheet": async ({ zip, effect, to }) => {
    const { webp, ...made } = await (await import("./unity")).unitySheet(readFileSync(zip), effect);
    writeFileSync(to, webp);
    return made;
  },
  "measure-clip": async ({ path }) => {
    const { fbxClipFacts } = await import("../../packages/real-actor/src/clip-facts");
    return fbxClipFacts(new Uint8Array(readFileSync(path)).buffer);
  },
};

const ask = JSON.parse(await Bun.stdin.text());
const answer = async () => {
  try {
    return { answer: await answers[process.argv[2]!]!(ask) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
};
console.log(JSON.stringify(await answer()));
