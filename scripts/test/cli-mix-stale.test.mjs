import assert from "node:assert/strict";
import { test } from "node:test";

import { film, python } from "./mix-film.mjs";

test("a cache folder removed during a mix does not stop it", (t) => {
  const got = python(
    film(t).dir,
    `import mix, mix_cache, shutil
from pathlib import Path
store = mix_cache.MixCache(Path("gone"))
store.put("a", b"x")
shutil.rmtree("gone")
store.prune()
print(json.dumps("pruned"))`,
  );
  assert.equal(got, "pruned");
});
