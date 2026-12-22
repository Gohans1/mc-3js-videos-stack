import { describe, expect, spyOn, test } from "bun:test";
import * as THREE from "three";
import { dyeTop, type DyeTopOptions } from "../src/wardrobe";

const SIZE = 100;
type Rgb = [number, number, number];
type At = [number, number];
const LEG: At = [0.1, 0.8];
const HIP_CORNER: At = [0.1, 0.2];
const SHIRT: At = [0.5, 0.4];
const NECK: At = [0.5, 0.15];
const ARM: At = [0.1, 0.4];
const HAND: Rgb = [207, 157, 132];
const SKIN: Rgb = [200, 148, 122];
const TAN: Rgb = [115, 95, 85];
const PINK: Rgb = [230, 180, 170];
const GREY: Rgb = [90, 90, 90];

function row(v: number, from: number, to: number, rgb: Rgb): [At, Rgb][] {
  return Array.from({ length: Math.round((to - from) * SIZE) }, (_, i) => [[from + i / SIZE, v], rgb]);
}

function dress(
  material: string,
  handAt: At,
  paint: [At, Rgb][],
  opts: Partial<DyeTopOptions> = {},
  hand = HAND,
) {
  const bone = new THREE.Bone();
  bone.name = "mixamorigLeftHand";
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute([...handAt, ...handAt, ...handAt], 2));
  geo.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(new Uint16Array(12), 4));
  geo.setAttribute(
    "skinWeight",
    new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4),
  );
  const map = new THREE.Texture({ width: SIZE, height: SIZE } as unknown as HTMLImageElement);
  const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial({ name: material, map }));
  mesh.add(bone);
  mesh.bind(new THREE.Skeleton([bone]));

  const offset = ([u, v]: At) => (Math.round(v * SIZE) * SIZE + Math.round(u * SIZE)) * 4;
  const pixels = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (const [at, rgb] of [[handAt, hand] as [At, Rgb], [SHIRT, GREY] as [At, Rgb], ...paint])
    pixels.set(rgb, offset(at));
  const photographed = pixels.slice();
  dyeTop(new THREE.Group().add(mesh), {
    top: [200, 20, 20],
    bottom: [20, 200, 20],
    ...opts,
    createCanvas: () => ({
      width: SIZE,
      height: SIZE,
      getContext: () => ({
        drawImage: () => {},
        getImageData: () => ({ data: pixels }),
        putImageData: () => {},
      }),
    }),
  });
  return (at: At) => {
    const i = offset(at);
    if (pixels[i] === photographed[i] && pixels[i + 1] === photographed[i + 1])
      return "as photographed";
    return pixels[i]! > pixels[i + 1]! ? "top colour" : "bottom colour";
  };
}

describe("dyeTop", () => {
  test("finds the legs and hands of an atlas with the hands on top, as most Rocketbox women have", () => {
    const at = dress("f012_body", [0.05, 0.1], []);
    expect(at(SHIRT)).toBe("top colour");
    expect(at(LEG)).toBe("bottom colour");
    expect(at([0.05, 0.1])).toBe("as photographed");
  });

  test("keeps the trousers in the top corners when the hands are at the bottom", () => {
    const at = dress("m014_body", [0.05, 0.9], []);
    expect(at(SHIRT)).toBe("top colour");
    expect(at(HIP_CORNER)).toBe("bottom colour");
    expect(at([0.05, 0.9])).toBe("as photographed");
  });

  test("a plain { top } leaves a woman's bare arms and neckline as photographed", () => {
    const at = dress("f008_body", [0.05, 0.1], [
      [ARM, SKIN],
      [NECK, SKIN],
    ]);
    expect(at(ARM)).toBe("as photographed");
    expect(at(NECK)).toBe("as photographed");
    expect(at(SHIRT)).toBe("top colour");
  });

  test("a tan or pink sleeve is cloth, with shortSleeves or without", () => {
    for (const shortSleeves of [false, true])
      for (const cloth of [TAN, PINK]) {
        const at = dress("f016_body", [0.05, 0.1], [[ARM, cloth]], { shortSleeves });
        expect(at(ARM)).toBe("top colour");
      }
  });

  test("a woman's bare legs are not trousers, in the light or under a hem, but a tan skirt is", () => {
    for (const tone of [1, 0.45]) {
      const shade = (rgb: Rgb, k: number) => rgb.map((c) => Math.round(c * k)) as Rgb;
      const hand = shade(HAND, tone);
      for (const skin of [shade(SKIN, tone), shade(SKIN, tone * 0.45)])
        expect(dress("f012_body", [0.05, 0.1], [[LEG, skin]], {}, hand)(LEG)).toBe("as photographed");
    }
    expect(dress("f016_body", [0.05, 0.1], [[LEG, TAN]])(LEG)).toBe("bottom colour");
  });

  test("a watch on a bare arm stays, the sleeve above the arm does not", () => {
    const at = dress("f008_body", [0.05, 0.1], [
      ...row(0.4, 0.02, 0.22, SKIN),
      ...row(0.4, 0.08, 0.1, GREY),
      ...row(0.4, 0.22, 0.32, GREY),
    ]);
    expect(at([0.09, 0.4])).toBe("as photographed");
    expect(at([0.27, 0.4])).toBe("top colour");
  });

  test("a chest the colour of the hand is left as photographed and said once", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    const chest = [0.3, 0.35, 0.4, 0.45].flatMap((v) => row(v, 0.34, 0.66, SKIN));
    dress("f021_body", [0.05, 0.1], chest);
    const at = dress("f021_body", [0.05, 0.1], chest);
    expect(at([0.4, 0.35])).toBe("as photographed");
    expect(warn.mock.calls.map(String)).toEqual([expect.stringContaining("f021_body")]);
    warn.mockRestore();
  });
});
