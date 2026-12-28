import { readFileSync } from "node:fs";
import { join } from "node:path";

import { parseFileJson } from "../../packages/live-studio/src/file-json.ts";
import { heardLength } from "../../packages/live-studio/src/film.mjs";
import { clockForTimeline } from "../../packages/live-studio/src/timing-state.mjs";
import { openToolEdit } from "../../packages/live-studio/src/tool-write.ts";

const writeSolvedKeys = (film, name, solvedKeys) => {
  const conf = parseFileJson(readFileSync(join(film, "package.json"), "utf8"))["live-studio"] ?? {};
  if (!conf.camTimeline) {
    console.error(
      'reference solve: package.json has no "live-studio".camTimeline; the keys stay in solve.json',
    );
    process.exit(1);
  }
  const camera = openToolEdit(film, conf.camTimeline);
  const data = camera.data() ?? [];
  const list = Array.isArray(data) ? data : data?.keys;
  if (!Array.isArray(list)) {
    console.error(`reference solve: ${conf.camTimeline} is neither a key list nor {keys}`);
    process.exit(1);
  }
  const camClock = heardLength(film, conf) ? clockForTimeline("cam") : null;
  const keys = solvedKeys.map((k) => ({
    ...k,
    t: +(camClock ? camClock.sourceAt(k.t) : k.t).toFixed(4),
  }));
  const [from, to] = [keys[0].t, keys.at(-1).t];
  const own = `mm-${name}-`;
  const replaced = list.filter(
    (k) => String(k?.id ?? "").startsWith(own) || (k?.t >= from - 1e-6 && k?.t <= to + 1e-6),
  );
  const cut = replaced.find((k) => k?.cut && k.t > from + 1e-6 && !String(k.id).startsWith(own));
  if (cut) {
    console.error(
      `reference solve: the shot runs into the cut ${JSON.stringify(cut.id ?? `t ${cut.t}`)} at ${cut.t} s in ${conf.camTimeline}; end "to" a frame before that shot. The camera timeline is unchanged`,
    );
    process.exit(1);
  }
  const merged = [...list.filter((k) => !replaced.includes(k)), ...keys].toSorted(
    (a, b) => a.t - b.t,
  );
  const written = Array.isArray(data) ? merged : { ...data, keys: merged };
  camera.write(() => written);
  const gone = replaced.map((k) => k.id ?? `t ${k.t}`);
  const wrote = `wrote ${keys.length} keys to ${conf.camTimeline} (camera seconds ${from}–${to})${gone.length ? `; replaced ${gone.length}: ${gone.join(", ")}` : ""}`;
  return [wrote, ...camera.notes].join("\n");
};

const [film, name, solved] = process.argv.slice(2);
console.log(writeSolvedKeys(film, name, parseFileJson(readFileSync(solved, "utf8")).keys));
