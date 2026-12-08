import { describe, expect, test } from "bun:test";

import { licenseOf, personLicense } from "../real-cast/license";

const CC0 = { name: "CC0 1.0", url: "https://creativecommons.org/publicdomain/zero/1.0/" };
const BY3 = { name: "CC BY 3.0", url: "https://creativecommons.org/licenses/by/3.0/" };
const BY4 = { name: "CC BY 4.0", url: "https://creativecommons.org/licenses/by/4.0/" };

describe("licenseOf reads the license line of a MakeHuman asset header", () => {
  test.each(["CC0", "CC-0", "cc0", "creative commons zero (public domain)"])("%s is CC0", (h) => {
    expect(licenseOf(h)).toEqual(CC0);
  });

  test.each(["CC BY 3.0", "CC  BY 3.0", "CC BY 3.0 (based on female_skinsuit01 of Freehunter)"])(
    "%s keeps version 3.0",
    (h) => expect(licenseOf(h)).toEqual(BY3),
  );

  test.each(["CC BY 4.0", "CC-BY 4.0"])("%s keeps version 4.0", (h) => {
    expect(licenseOf(h)).toEqual(BY4);
  });

  test.each(["CC-BY", "CC_by", "CCBY", "cc-by"])("%s with no version stays unversioned", (h) => {
    expect(licenseOf(h)).toEqual({ name: "CC BY" });
  });

  test.each([
    "CC-BY-NC-SA",
    "CC BY-SA 4.0",
    "CC-BY-ND",
    "AGPL3 (see also http://www.CC0",
    "unknown",
  ])("%s is refused", (h) => expect(licenseOf(h)).toBeUndefined());
});

describe("personLicense names every license a built person carries", () => {
  test("all CC0 parts make a CC0 person", () => {
    expect(personLicense([CC0, CC0])).toEqual({ license: CC0.name, licenseUrl: CC0.url });
  });

  test("one CC BY part makes the person that CC BY version", () => {
    expect(personLicense([CC0, BY3])).toEqual({ license: BY3.name, licenseUrl: BY3.url });
  });

  test("mixed CC BY versions are all named instead of rounded to one", () => {
    expect(personLicense([BY4, CC0, BY3, BY4, { name: "CC BY" }])).toEqual({
      license: "CC BY, CC BY 3.0, CC BY 4.0",
      licenseUrl: `${BY3.url} ${BY4.url}`,
    });
  });
});
