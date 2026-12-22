import { createHash } from "node:crypto";

export const renderStamp = (filesHash, cfg, { fps, entry, swiftshader }, clip) => {
  const h = createHash("sha256");
  h.update(filesHash);
  const { W, H, draft, list, choices, inspect, lab, hide, isolate } = cfg;
  h.update(
    JSON.stringify({
      W,
      H,
      fps,
      draft,
      list,
      choices,
      inspect,
      lab,
      entry,
      hide,
      isolate,
      ...clip,
      only: null,
      ...(swiftshader ? { renderer: "swiftshader" } : {}),
    }),
  );
  return h.digest("hex").slice(0, 16);
};
