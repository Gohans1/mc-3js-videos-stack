import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { avatarsOf } from "../real-cast/rocketbox";
import { ROOT } from "../vault.mjs";

const blob = (path: string, size = 1) => ({ path, type: "blob", size });
const police = "Assets/Avatars/Professions/Police_Male_01";
const ROCKETBOX_PY = join(ROOT, "scripts", "real-cast", "rocketbox.py");
const PYTHON = Bun.which("python") ?? Bun.which("python3") ?? "python";

const tempDirs: string[] = [];
const makeTempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const PY_ROCKETBOX_HARNESS = `
import json, runpy, sys, types

script_path, fbx_path, tex_dir, out_path, poly, key_names_json = sys.argv[1:7]
key_names = json.loads(key_names_json)

class FakeBlock:
    def __init__(self, name):
        self.name = name

class FakeObjects(list):
    def remove(self, o, do_unlink=True):
        if o in self:
            super().remove(o)

class FakeMesh:
    def __init__(self, name, names):
        self.name = name
        self.type = "MESH"
        if names is None:
            shape_keys = None
        else:
            shape_keys = types.SimpleNamespace(key_blocks=[FakeBlock("Basis"), *[FakeBlock(n) for n in names]])
        self.data = types.SimpleNamespace(shape_keys=shape_keys)
    def shape_key_remove(self, block):
        self.data.shape_keys.key_blocks.remove(block)
    def select_set(self, _val):
        pass

class FakeRig:
    def __init__(self):
        self.name = "Armature"
        self.type = "ARMATURE"
        self.data = types.SimpleNamespace(bones=[types.SimpleNamespace(name="Bip01 Pelvis")])
    def select_set(self, _val):
        pass

objects = FakeObjects()

def import_fbx(filepath=""):
    objects.append(FakeRig())
    objects.append(FakeMesh("hipoly_body", key_names))

def export_gltf(filepath="", **_kw):
    with open(filepath, "wb") as f:
        f.write(b"glb")

bpy = types.ModuleType("bpy")
bpy.data = types.SimpleNamespace(objects=objects, materials=[], images=[])
bpy.context = types.SimpleNamespace(
    view_layer=types.SimpleNamespace(objects=types.SimpleNamespace(active=None)),
)
bpy.ops = types.SimpleNamespace(
    wm=types.SimpleNamespace(read_factory_settings=lambda **_kw: None),
    import_scene=types.SimpleNamespace(fbx=import_fbx),
    object=types.SimpleNamespace(select_all=lambda **_kw: None),
    export_scene=types.SimpleNamespace(gltf=export_gltf),
)
sys.modules["bpy"] = bpy
sys.argv = ["blender", "--", fbx_path, tex_dir, out_path, poly]
runpy.run_path(script_path, run_name="__main__")
`;

function runRocketboxPy(keyNames: string[] | null) {
  const work = makeTempDir("real-cast-rocketboxpy-");
  const out = join(work, "out.glb");
  const res = spawnSync(
    PYTHON,
    [
      "-c",
      PY_ROCKETBOX_HARNESS,
      ROCKETBOX_PY,
      join(work, "actor_facial.fbx"),
      work,
      out,
      "hipoly",
      JSON.stringify(keyNames),
    ],
    { encoding: "utf8", timeout: 15_000 },
  );
  return {
    status: res.status,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
    wroteOut: existsSync(out),
  };
}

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

  test("a folder with a facial FBX but no TGA textures is left out", () => {
    expect(
      avatarsOf([
        blob("Assets/Avatars/Professions/Female_Party_02/Export/Female_Party_02_facial.fbx"),
      ]),
    ).toEqual([]);
  });

  test("keeps Adults/Female_Party_02 and ignores stray texture-less Professions/Female_Party_02 duplicate", () => {
    const adults = "Assets/Avatars/Adults/Female_Party_02";
    const professions = "Assets/Avatars/Professions/Female_Party_02";
    const result = avatarsOf([
      blob(`${adults}/Female_Party_02.png`, 40_000),
      blob(`${adults}/Export/Female_Party_02_facial.fbx`, 2_569_136),
      blob(`${adults}/Export/Female_Party_02.fbx`, 657_232),
      blob(`${adults}/Textures/f022_body_color.tga`, 12_582_956),
      blob(`${professions}/Export/Female_Party_02_facial.fbx`, 657_232),
    ]);

    expect(result).toHaveLength(1);
    expect(result[0]!.group).toBe("Adults");
    expect(result[0]!.folder).toBe(adults);
    expect(result[0]!.fbx.path).toBe(`${adults}/Export/Female_Party_02_facial.fbx`);
    expect(result[0]!.textures.map((t) => t.path)).toEqual([
      `${adults}/Textures/f022_body_color.tga`,
    ]);
    expect(result[0]!.preview?.path).toBe(`${adults}/Female_Party_02.png`);
  });
});

describe("rocketbox.py refuses to export a facial FBX with zero mapped face shapes", () => {
  test("fails loudly with CAST_NO_SHAPES and writes no GLB when the mesh has no shape keys", () => {
    const res = runRocketboxPy(null);
    expect(res.status).not.toBe(0);
    expect(`${res.stdout}\n${res.stderr}`).toContain("CAST_NO_SHAPES");
    expect(res.wroteOut).toBe(false);
  });

  test("fails loudly with CAST_NO_SHAPES when shape keys contain no ARKit or viseme names", () => {
    const res = runRocketboxPy(["SomeOtherMorph_01", "RandomKey"]);
    expect(res.status).not.toBe(0);
    expect(`${res.stdout}\n${res.stderr}`).toContain("CAST_NO_SHAPES");
    expect(res.wroteOut).toBe(false);
  });

  test("exports GLB and reports CAST_OK when ARKit or viseme shape keys are mapped", () => {
    const res = runRocketboxPy(["AK_01_EyeBlinkLeft", "AA_VI_01_Sil", "UnusedMorph"]);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("CAST_OK");
    expect(res.wroteOut).toBe(true);
  });
});
