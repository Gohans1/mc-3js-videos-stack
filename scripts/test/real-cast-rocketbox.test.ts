import { describe, expect, test } from "bun:test";

import { avatarsOf } from "../real-cast/rocketbox";

const blob = (path: string, size = 1) => ({ path, type: "blob", size });
const police = "Assets/Avatars/Professions/Police_Male_01";

describe("avatarsOf picks what one Rocketbox person needs from the repo tree", () => {
  test("the facial FBX and its TGA textures, not the plain FBX, previews or Unity files", () => {
    const [avatar, ...rest] = avatarsOf([
      blob(`${police}/Police_Male_01.png`),
      blob(`${police}/Export/Police_Male_01_facial.fbx`),
      blob(`${police}/Export/Police_Male_01.fbx`),
      blob(`${police}/Textures/m220_body_color.tga`),
      blob(`${police}/Textures/m220_head_normal.tga`),
      blob(`${police}/Textures/head.mat`),
    ]);
    expect(rest).toEqual([]);
    expect(avatar!.fbx.path).toBe(`${police}/Export/Police_Male_01_facial.fbx`);
    expect(avatar!.textures.map((t) => t.path.split("/").pop())).toEqual([
      "m220_body_color.tga",
      "m220_head_normal.tga",
    ]);
    expect(avatar!.who).toBe("police male");
  });

  test("a folder without a facial FBX is left out", () => {
    expect(
      avatarsOf([blob("Assets/Avatars/Adults/Male_Adult_01/Textures/m001_body_color.tga")]),
    ).toEqual([]);
  });
});
