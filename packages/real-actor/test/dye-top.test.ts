import { describe, expect, spyOn, test } from "bun:test";
import * as THREE from "three";
import { dyeTop, type DyeTopOptions } from "../src/wardrobe";

const SIZE = 100;
type Rgb = [number, number, number];
type At = [number, number];
type Box = [number, number, number, number];
type Patch = [Box, "LeftHand" | "LeftForeArm" | "Spine" | "LeftUpLeg"];
const BONES: Patch[1][] = ["LeftHand", "LeftForeArm", "Spine", "LeftUpLeg"];
const SLEEVE: Patch = [[0, 0.34, 0.36, 0.66], "LeftForeArm"];
const FOREARM: Patch = [[0, 0.55, 0.3, 0.85], "LeftForeArm"];
const LEG: At = [0.1, 0.8];
const HIP_CORNER: At = [0.1, 0.2];
const SHIRT: At = [0.5, 0.4];
const NECK: At = [0.5, 0.15];
const ARM: At = [0.1, 0.4];
const HAND: Rgb = [207, 157, 132];
const SKIN: Rgb = [200, 148, 122];
const TAN: Rgb = [115, 95, 85];
const PALE: Rgb = [215, 170, 149];
const PINK: Rgb = [230, 180, 170];
const GREY: Rgb = [90, 90, 90];

function row(v: number, from: number, to: number, rgb: Rgb): [At, Rgb][] {
  return Array.from({ length: Math.round((to - from) * SIZE) }, (_, i) => [[from + i / SIZE, v], rgb]);
}

function block([u0, v0, u1, v1]: Box, rgb: Rgb): [At, Rgb][] {
  return Array.from({ length: Math.round((v1 - v0) * SIZE) }, (_, i) => row(v0 + i / SIZE, u0, u1, rgb)).flat();
}

function dress(
  material: string,
  handAt: At,
  paint: [At, Rgb][],
  opts: Partial<DyeTopOptions> = {},
  hand = HAND,
  parts: Patch[] = [],
) {
  const bones = BONES.map((name) => Object.assign(new THREE.Bone(), { name: `mixamorig${name}` }));
  const uv = [...handAt, ...handAt, ...handAt];
  const joints = new Uint16Array(12 + parts.length * 24);
  for (const [n, [[u0, v0, u1, v1], bone]] of parts.entries()) {
    uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
    for (let i = 0; i < 6; i++) joints[12 + n * 24 + i * 4] = BONES.indexOf(bone);
  }
  const corners = uv.length / 2;
  const weights = Float32Array.from({ length: corners * 4 }, (_, i) => (i % 4 === 0 ? 1 : 0));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(corners * 3), 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute("skinIndex", new THREE.BufferAttribute(joints, 4));
  geo.setAttribute("skinWeight", new THREE.BufferAttribute(weights, 4));
  const map = new THREE.Texture({ width: SIZE, height: SIZE } as unknown as HTMLImageElement);
  const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial({ name: material, map }));
  mesh.add(...bones);
  mesh.bind(new THREE.Skeleton(bones));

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
    const painted: [At, Rgb][] = [...row(0.4, 0.02, 0.22, SKIN), ...row(0.4, 0.08, 0.1, GREY), ...row(0.4, 0.22, 0.32, GREY)];
    const at = dress("f008_body", [0.05, 0.1], painted, {}, HAND, [SLEEVE]);
    expect(at([0.09, 0.4])).toBe("as photographed");
    expect(at([0.27, 0.4])).toBe("top colour");
  });

  test("a sleeve that hangs below the trouser line is a sleeve, by its skin weights", () => {
    const painted: [At, Rgb][] = [[[0.1, 0.6], GREY], [LEG, GREY]];
    const at = dress("f011_body", [0.05, 0.1], painted, {}, HAND, [SLEEVE]);
    expect(at([0.1, 0.6])).toBe("top colour");
    expect(at(LEG)).toBe("bottom colour");
  });

  test("a robe that spreads past the waist is dyed whole, trousers are trousers up to the hip", () => {
    const painted: [At, Rgb][] = [[[0.1, 0.6], GREY], [[0.1, 0.72], GREY], [[0.8, 0.6], GREY]];
    const at = dress("f010_body", [0.05, 0.1], painted, {}, HAND, [
      [[0, 0.55, 0.5, 0.64], "Spine"],
      [[0.75, 0.55, 0.95, 0.66], "Spine"],
      [[0, 0.7, 0.3, 0.74], "Spine"],
      [[0, 0.74, 0.3, 0.86], "LeftUpLeg"],
      [[0, 0.86, 0.3, 0.95], "LeftUpLeg"],
    ]);
    expect(at([0.1, 0.6])).toBe("top colour");
    expect(at([0.1, 0.72])).toBe("bottom colour");
    expect(at([0.8, 0.6])).toBe("bottom colour");
  });

  test("a plain { top } leaves a man's bare forearm and his watch as photographed", () => {
    const painted = [
      ...block([0, 0.55, 0.3, 0.6], GREY),
      ...block([0, 0.68, 0.3, 0.8], SKIN),
      ...block([0, 0.72, 0.3, 0.74], GREY),
      ...block([0, 0.8, 0.3, 0.83], PALE),
    ];
    const at = dress("m001_body", [0.05, 0.9], painted, {}, HAND, [FOREARM]);
    expect(at([0.1, 0.7])).toBe("as photographed");
    expect(at([0.1, 0.73])).toBe("as photographed");
    expect(at([0.1, 0.81])).toBe("as photographed");
    expect(at([0.1, 0.57])).toBe("top colour");
    expect(at(SHIRT)).toBe("top colour");
  });

  test("the bare shoulder of a man's arm is skin where its weights go over to the torso", () => {
    const at = dress("m009_body", [0.05, 0.9], block([0, 0.5, 0.3, 0.6], SKIN), {}, HAND, [
      [[0, 0.5, 0.3, 0.55], "Spine"],
      [[0, 0.55, 0.3, 0.7], "LeftForeArm"],
      [[0, 0.7, 0.3, 0.85], "LeftForeArm"],
    ]);
    expect(at([0.1, 0.52])).toBe("as photographed");
  });

  test("a woman's shoulder strap is not a watch, though skin lies on both sides of it", () => {
    const painted = [...row(0.4, 0.02, 0.1, SKIN), ...row(0.4, 0.1, 0.15, GREY), ...row(0.4, 0.15, 0.28, SKIN)];
    const at = dress("f031_body", [0.05, 0.1], painted, {}, HAND, [
      [[0, 0.35, 0.1, 0.45], "LeftForeArm"],
      [[0.1, 0.35, 0.15, 0.45], "Spine"],
      [[0.15, 0.35, 0.3, 0.45], "LeftForeArm"],
    ]);
    expect(at([0.12, 0.4])).toBe("top colour");
  });

  test("black gloves are not skin, so a dark sleeve in their colour is dyed, and that is said", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    const at = dress("m041_body", [0.05, 0.9], [[[0.1, 0.7], [34, 33, 33]]], {}, [31, 30, 30], [FOREARM]);
    expect(at([0.1, 0.7])).toBe("top colour");
    expect(warn.mock.calls.map(String)).toEqual([expect.stringContaining("not skin-coloured")]);
    warn.mockRestore();
  });

  test("a mostly bare chest says nothing when the top on it was dyed", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    const chest = [0.3, 0.35, 0.4, 0.45].flatMap((v) => row(v, 0.34, 0.66, SKIN));
    const at = dress("f003_body", [0.05, 0.1], [...chest, ...row(0.48, 0.4, 0.62, GREY)]);
    expect(at([0.5, 0.48])).toBe("top colour");
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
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
