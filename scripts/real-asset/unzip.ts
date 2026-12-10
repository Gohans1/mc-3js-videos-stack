import { unzipSync } from "fflate";

export function unzipInside(zip: Uint8Array, label: string) {
  const files = Object.entries(unzipSync(zip)).filter(([name]) => !name.endsWith("/"));
  const outside = files.find(
    ([name]) => name.split(/[\\/]/).includes("..") || /^([a-z]:|[\\/])/i.test(name),
  );
  if (outside) throw new Error(`${label}: zip entry ${outside[0]} points outside its folder`);
  return files;
}
