import { filmFiles } from "./usage";

const answers: Record<string, (ask: any) => unknown> = {
  "film-code": ({ film }) => filmFiles(film),
  meaning: async ({ entries, query }) => {
    const { openMeaning } = await import("./meaning");
    return [...(await (await openMeaning(entries)).scores(query))];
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
