import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ROOT } from "../vault.mjs";

const BUILD_PY = join(ROOT, "scripts", "real-cast", "build.py");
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

const PY_BUILD_HARNESS = `
import os, runpy, sys, types

asset_root, script_path, spec_json, out_path = sys.argv[1:5]

class FakeObj(dict):
    type = "EMPTY"
    def __init__(self):
        super().__init__()
        self.data = types.SimpleNamespace(vertices=[], materials=[])
        self.matrix_world = types.SimpleNamespace(
            to_3x3=lambda: None,
            inverted=lambda: None,
        )
    def evaluated_get(self, _graph):
        return types.SimpleNamespace(to_mesh=lambda: None, to_mesh_clear=lambda: None)
    def select_set(self, _val):
        pass

class FakeBMesh:
    def __init__(self):
        self.verts = []
        self.faces = []
    def from_mesh(self, _m): pass
    def transform(self, _m): pass
    def to_mesh(self, _m): pass
    def free(self): pass

class FakeKDTree:
    def __init__(self, _n): pass
    def insert(self, _co, _i): pass
    def balance(self): pass

class FakeObjects(list):
    def remove(self, o, do_unlink=True):
        if o in self:
            super().remove(o)

def export_gltf(filepath="", **_kw):
    with open(filepath, "wb") as f:
        f.write(b"glb")

bmesh = types.ModuleType("bmesh")
bmesh.new = FakeBMesh
bmesh.ops = types.SimpleNamespace(delete=lambda *_a, **_kw: None)

bpy = types.ModuleType("bpy")
bpy.data = types.SimpleNamespace(objects=FakeObjects(), materials=[], images=[])
bpy.context = types.SimpleNamespace(
    evaluated_depsgraph_get=lambda: None,
    view_layer=types.SimpleNamespace(objects=types.SimpleNamespace(active=None)),
)
bpy.ops = types.SimpleNamespace(
    object=types.SimpleNamespace(select_all=lambda **_kw: None),
    export_scene=types.SimpleNamespace(gltf=export_gltf),
)

mathutils = types.ModuleType("mathutils")
mathutils.Matrix = types.SimpleNamespace(Rotation=lambda *_a, **_kw: None)
bvhtree = types.ModuleType("mathutils.bvhtree")
bvhtree.BVHTree = types.SimpleNamespace(FromBMesh=lambda _s: None)
kdtree = types.ModuleType("mathutils.kdtree")
kdtree.KDTree = FakeKDTree

def find_asset(filename, asset_subdir=""):
    stem = os.path.splitext(filename)[0]
    p = os.path.join(asset_root, asset_subdir, stem, filename)
    return p if os.path.exists(p) else None

services = {
    "humanservice": types.SimpleNamespace(
        HumanService=types.SimpleNamespace(
            create_human=lambda **_kw: FakeObj(),
            set_character_skin=lambda *_a, **_kw: None,
            add_builtin_rig=lambda *_a, **_kw: None,
            add_mhclo_asset=lambda *_a, **_kw: FakeObj(),
        )
    ),
    "targetservice": types.SimpleNamespace(
        TargetService=types.SimpleNamespace(
            get_default_macro_info_dict=lambda: {"race": {}},
            bake_targets=lambda *_a, **_kw: None,
            target_full_path=lambda *_a, **_kw: "ok",
        )
    ),
    "assetservice": types.SimpleNamespace(
        AssetService=types.SimpleNamespace(find_asset_absolute_path=find_asset)
    ),
    "exportservice": types.SimpleNamespace(
        ExportService=types.SimpleNamespace(
            create_character_copy=lambda *_a, **_kw: FakeObj(),
            bake_modifiers_remove_helpers=lambda *_a, **_kw: None,
        )
    ),
    "faceservice": types.SimpleNamespace(
        FaceService=types.SimpleNamespace(
            load_targets=lambda *_a, **_kw: None,
            interpolate_targets=lambda *_a, **_kw: None,
        )
    ),
    "objectservice": types.SimpleNamespace(
        ObjectService=types.SimpleNamespace(
            find_object_of_type_amongst_nearest_relatives=lambda root, _k: root,
            get_list_of_children=lambda _root: [],
        )
    ),
}

sys.modules["bmesh"] = bmesh
sys.modules["bpy"] = bpy
sys.modules["mathutils"] = mathutils
sys.modules["mathutils.bvhtree"] = bvhtree
sys.modules["mathutils.kdtree"] = kdtree
for name, mod in services.items():
    sys.modules[f"bl_ext.user_default.mpfb.services.{name}"] = mod

sys.argv = ["blender", "--", spec_json, out_path]
runpy.run_path(script_path, run_name="__main__")
`;

function runBuildPy(
  spec: { who: string; skin: string; assets: [string, string][] },
  files: Record<string, string>,
): { status: number | null; stdout: string; stderr: string } {
  const work = makeTempDir("real-cast-buildpy-");
  const assetsDir = join(work, "assets");
  for (const [rel, content] of Object.entries(files)) {
    const full = join(assetsDir, rel);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
  const out = join(work, "out.glb");
  const res = spawnSync(
    PYTHON,
    ["-c", PY_BUILD_HARNESS, assetsDir, BUILD_PY, JSON.stringify(spec), out],
    { encoding: "utf8", timeout: 15_000 },
  );
  return { status: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}

describe("build.py emits CAST_CREDIT lines for skins from .mhmat headers", () => {
  test("reports explicit CC0 skins as CC0", () => {
    const res = runBuildPy(
      { who: "test", skin: "young_caucasian_male", assets: [["clothes", "shoes02"]] },
      {
        "skins/young_caucasian_male/young_caucasian_male.mhmat":
          "# This is a material file for MakeHuman\n# This asset was explicitly released as CC0 in september 2020.\nname young_caucasian_male\n",
        "clothes/shoes02/shoes02.mhclo": "# author MakeHuman\n# license CC0\nname shoes02\n",
      },
    );
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("CAST_CREDIT skins/young_caucasian_male|unknown|CC0");
    expect(res.stdout).toContain("CAST_CREDIT clothes/shoes02|MakeHuman|CC0");
  });

  test("reports AGPLv3 skin header as unknown license so the build gate blocks it", () => {
    const res = runBuildPy(
      {
        who: "test",
        skin: "blindsaypatten_uniform_skin_texture",
        assets: [["clothes", "shoes02"]],
      },
      {
        "skins/blindsaypatten_uniform_skin_texture/blindsaypatten_uniform_skin_texture.mhmat":
          "# This is a material file for MakeHuman\n# This file is licensed AGPLv3\nname agpl\n",
        "clothes/shoes02/shoes02.mhclo": "# author MakeHuman\n# license CC0\nname shoes02\n",
      },
    );
    expect(res.status).toBe(0);
    expect(res.stdout).toContain(
      "CAST_CREDIT skins/blindsaypatten_uniform_skin_texture|unknown|unknown",
    );
  });

  test("reports CC-BY author and license from skin .mhmat header", () => {
    const res = runBuildPy(
      { who: "test", skin: "custom_ccby_skin", assets: [["clothes", "shoes02"]] },
      {
        "skins/custom_ccby_skin/custom_ccby_skin.mhmat":
          "# author Jane Doe\n# license CC BY 4.0\nname custom_ccby_skin\n",
        "clothes/shoes02/shoes02.mhclo": "# author MakeHuman\n# license CC0\nname shoes02\n",
      },
    );
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("CAST_CREDIT skins/custom_ccby_skin|Jane Doe|CC BY 4.0");
  });

  test("ignores empty # license: line after explicit CC0 release to match browse.ts", () => {
    const res = runBuildPy(
      { who: "test", skin: "cc0_blank_key", assets: [["clothes", "shoes02"]] },
      {
        "skins/cc0_blank_key/cc0_blank_key.mhmat":
          "# This asset was explicitly released as CC0\n# license:\n# author:\nname cc0_blank_key\n",
        "clothes/shoes02/shoes02.mhclo": "# license CC0\nname shoes02\n",
      },
    );
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("CAST_CREDIT skins/cc0_blank_key|unknown|CC0");
  });

  test("parses # <author> - CC0 header lines and keeps AGPL3/CC-BY-NC-SA blocked", () => {
    const res = runBuildPy(
      {
        who: "test",
        skin: "young_asian_female",
        assets: [
          ["clothes", "cortu_cargo_pants"],
          ["clothes", "agpl_cc0_url"],
          ["clothes", "nc_sa_suit"],
        ],
      },
      {
        "skins/young_asian_female/young_asian_female.mhmat":
          "# This asset was explicitly released as CC0\nname skin\n",
        "clothes/cortu_cargo_pants/cortu_cargo_pants.mhclo":
          "# Cortu Johnstone - CC0\n\nuuid dd9913f2\nname cargo_pants\n",
        "clothes/agpl_cc0_url/agpl_cc0_url.mhclo":
          "# author Tio Megaman X\n# license AGPL3 (see also http://www.CC0\nname bodysuit\n",
        "clothes/nc_sa_suit/nc_sa_suit.mhclo":
          "# author grinsegold\n# Licensed under CC-BY-NC-SA (https://en.wikipedia.org/wiki/Creative_Commons_license)\nname suit\n",
      },
    );
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("CAST_CREDIT clothes/cortu_cargo_pants|Cortu Johnstone|CC0");
    expect(res.stdout).toContain(
      "CAST_CREDIT clothes/agpl_cc0_url|Tio Megaman X|AGPL3 (see also http://www.CC0",
    );
    expect(res.stdout).toContain("CAST_CREDIT clothes/nc_sa_suit|grinsegold|unknown");
  });
});
