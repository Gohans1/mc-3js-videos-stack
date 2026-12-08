const MAPS = { nor_gl: "nor_gl", arm: "arm", disp: "Displacement" } as const;

export function textureMaps(files: Record<string, unknown>): Record<string, string> {
  const colours =
    "Diffuse" in files ? ["Diffuse"] : Object.keys(files).filter((k) => /^coll?_?\d+$/i.test(k));
  if (!colours.length)
    throw new Error(`no colour map on offer; it has ${Object.keys(files).join(", ")}`);
  const named = colours.map((k) => [k === "Diffuse" ? "diff" : k, k]);
  const rest = Object.entries(MAPS).filter(([, k]) => k in files);
  return Object.fromEntries([...named, ...rest]);
}
