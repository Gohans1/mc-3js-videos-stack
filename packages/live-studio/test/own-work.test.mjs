import assert from "node:assert/strict";
import { test } from "node:test";

import { fieldsOf, isOwnFx, otherKeys, ownWork } from "../app/own/own-work.ts";

const dissolve = {
  id: "dissolve",
  title: "Dissolve",
  tip: "built in",
  glsl: "vec4 transition(vec2 uv){}",
};
const fade = { id: "fade", title: "Fade", cat: "Basic", tip: "built in", len: 0.5 };
const builtins = {
  transitions: [dissolve],
  anims: { in: [fade], out: [], combo: [] },
  voices: {
    text: { in: [{ id: "up", title: "Slide up", len: 0.5 }], out: [] },
    shape: { in: [], out: [] },
  },
  eases: { linear: (x) => x },
  velocityEffects: ["flash"],
  rowKeys: { Shot: ["t", "name", "anim"], Text: ["kind", "text", "from", "to"] },
};
const none = { shots: [], texts: [] };
const group = (groups, id) => groups.find((g) => g.id === id);

test("excludes unmodified built-ins and render hooks while keeping film-owned or modified items with used times", () => {
  const groups = ownWork(
    {
      transitions: [
        dissolve,
        { ...dissolve, glsl: "vec4 transition(vec2 uv){ return vec4(1.); }" },
        { id: "glitch", title: "Glitch" },
      ],
      anims: { in: [{ ...fade }, { id: "rise", title: "Rise" }], out: [], combo: [] },
      eases: { linear: builtins.eases.linear, bounce: (x) => x * x },
    },
    builtins,
    {
      shots: [
        { t: 0, anim: { in: { fx: "rise" } } },
        { t: 4.5, transition: { fx: "glitch" } },
      ],
      texts: [],
    },
  );
  assert.equal(
    group(groups, "animation")
      .items.map((x) => x.id)
      .join(","),
    "rise,bounce",
  );
  assert.deepEqual(
    group(groups, "transitions").items.map((x) => [x.id, !!x.changes, x.used]),
    [
      ["dissolve", true, []],
      ["glitch", false, [4.5]],
    ],
  );
  assert.deepEqual(
    otherKeys({
      renderFrame: async () => {},
      prepareFrame: async () => {},
      disposeOpenFilm: () => {},
      particles: { count: 1 },
    }),
    ["particles"],
  );
  assert.deepEqual(ownWork({ transitions: [dissolve], anims: builtins.anims }, builtins, none), []);
});

test("handles circular scene objects, lazy huge values, and empty checks without crashing", () => {
  const node = { name: "rig", children: [] };
  node.children.push({ parent: node });
  const rig = fieldsOf({ rig: node })[0];
  assert.match(rig.code(), /points back at itself/);

  let read = 0;
  const engine = {
    get passes() {
      read++;
      return Array.from({ length: 5000 }, (_, i) => ({ name: `pass ${i}`, enabled: true }));
    },
  };
  const [f] = fieldsOf({ engine });
  assert.equal(read, 0);
  const code = f.code();
  assert.ok(code.length < 20_100);
  assert.match(code, /first 20,000 of [\d,]+ characters/);

  const loop = { id: "fade", title: "Fade" };
  loop.self = loop;
  assert.equal(isOwnFx(loop, builtins.anims.in), true);
  assert.equal(
    group(ownWork({ checks: { gone: undefined, feet: () => [] } }, builtins, none), "checks").items
      .length,
    2,
  );
});
