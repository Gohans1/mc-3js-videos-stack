export type License = { name: string; url?: string };

const CC0: License = { name: "CC0 1.0", url: "https://creativecommons.org/publicdomain/zero/1.0/" };

export function licenseOf(header: string): License | undefined {
  const words = header
    .toLowerCase()
    .replace(/[\s_-]+/g, " ")
    .trim();
  if (/^(cc ?0|creative commons zero)\b/.test(words)) return CC0;
  const by = /^cc ?by\b(?! (sa|nc|nd)\b)(?: (\d\.\d))?/.exec(words);
  if (!by) return undefined;
  const version = by[2];
  return version
    ? { name: `CC BY ${version}`, url: `https://creativecommons.org/licenses/by/${version}/` }
    : { name: "CC BY" };
}

export function personLicense(parts: License[]): { license: string; licenseUrl?: string } {
  const by = [
    ...new Map(parts.filter((p) => p.name !== CC0.name).map((p) => [p.name, p])).values(),
  ].sort((a, b) => a.name.localeCompare(b.name));
  if (!by.length) return { license: CC0.name, licenseUrl: CC0.url };
  const urls = by.flatMap((p) => (p.url ? [p.url] : []));
  return {
    license: by.map((p) => p.name).join(", "),
    ...(urls.length ? { licenseUrl: urls.join(" ") } : {}),
  };
}
