export interface Surface {
  tile?: [number, number];
  map: string;
  decal?: boolean;
  normalMap?: string;
  aoMap?: string;
  roughnessMap?: string;
  metalnessMap?: string;
  alphaMap?: string;
  displacementMap?: string;
  emissiveMap?: string;
}

const role = (endings: string) => new RegExp(`_(?:${endings})(?:_\\d+[kK])?\\.[^.]+$`);

const COLOUR = role("diff|diffuse|albedo|col|coll?_?\\d+|Color|B|B-O");
const ROLES = {
  normalMap: role("nor_gl|NormalGL|N"),
  aoMap: role("arm|AmbientOcclusion|ORM|ao"),
  roughnessMap: role("arm|Roughness|ORM|rough"),
  metalnessMap: role("arm|Metalness|ORM"),
  alphaMap: role("Opacity"),
  displacementMap: role("disp|[dD]isplacement|D"),
  emissiveMap: role("Emission|emit"),
};
const CUT_OUT = role("B-O");

export function surfaceOf(files: readonly string[], tile?: [number, number], decal = false): Surface | null {
  const colours = files.filter((file) => COLOUR.test(file));
  const [map] = colours.toSorted((a, b) => a.localeCompare(b, "en", { numeric: true }));
  if (!map) return null;
  const roles = Object.fromEntries(Object.entries(ROLES).map(([name, ending]) => [name, files.find((file) => ending.test(file))]));
  return { tile, map, ...roles, decal: (decal && roles.alphaMap !== undefined) || CUT_OUT.test(map) };
}
