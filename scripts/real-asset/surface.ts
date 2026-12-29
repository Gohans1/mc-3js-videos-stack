export type Surface = {
  tile?: [number, number];
  map: string;
  colors?: string[];
  decal?: true;
  normalMap?: string;
  aoMap?: string;
  roughnessMap?: string;
  metalnessMap?: string;
  alphaMap?: string;
  displacementMap?: string;
  emissiveMap?: string;
};

const role = (tokens: string) => new RegExp(`_(?:${tokens})(?:_\\d+[kK])?\\.[^.]+$`);

const COLOR = role("diff|diffuse|albedo|col|coll?_?\\d+|Color|B|B-O");
const ROLES: [keyof Surface, RegExp][] = [
  ["normalMap", role("nor_gl|NormalGL|N")],
  ["aoMap", role("arm|AmbientOcclusion|ORM|ao")],
  ["roughnessMap", role("arm|Roughness|ORM|rough")],
  ["metalnessMap", role("arm|Metalness|ORM")],
  ["alphaMap", role("Opacity")],
  ["displacementMap", role("disp|[dD]isplacement|D")],
  ["emissiveMap", role("Emission|emit")],
];
const DECAL_COLOR = role("B-O");
const GLOSS_ONLY = role("MR|R|Roughness|rough|Gloss|G");

export function surfaceOf(
  files: string[],
  tile?: [number, number],
  { decal = false } = {},
): Surface {
  const colors = files
    .filter((f) => COLOR.test(f))
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  if (!colors.length)
    throw new Error(
      `no colour map among ${files.join(", ")}${files.every((f) => GLOSS_ONLY.test(f)) ? ": roughness or gloss only (an imperfection map), loadSurface needs a colour map, so pick another surface (real-asset search <words> --type texture)" : ""}`,
    );
  const surface: Surface = { ...(tile ? { tile } : {}), map: colors[0]! };
  if (colors.length > 1) surface.colors = colors;
  for (const [role, pattern] of ROLES) {
    const file = files.find((f) => pattern.test(f));
    if (file) Object.assign(surface, { [role]: file });
  }
  if ((decal && surface.alphaMap) || DECAL_COLOR.test(surface.map)) surface.decal = true;
  return surface;
}

export const megascanTile = (meta: { maps?: { physicalSize?: string | null }[] }) => {
  const size = meta.maps
    ?.find((m) => m.physicalSize)
    ?.physicalSize?.split("x")
    .map(Number);
  return size?.length === 2 && size.every((n) => n > 0) ? (size as [number, number]) : undefined;
};
