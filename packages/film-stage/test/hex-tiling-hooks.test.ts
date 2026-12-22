import { describe, expect, it } from "bun:test";
import * as THREE from "three";

import { applyHexTiling } from "../src/assets";
import { addMaterialHook } from "../src/material-hooks";

describe("hex tiling with later material hooks", () => {
  it("lets a later hook on a stock include survive hex tiling, and says so when a hook takes the map away", () => {
    const paintedAfter = (replacement: string) => {
      const mat = new THREE.MeshStandardMaterial({ map: new THREE.Texture() });
      applyHexTiling(mat);
      addMaterialHook(mat, {
        key: `paint-${replacement.length}`,
        priority: 10,
        onBeforeCompile(shader) {
          shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", replacement);
        },
      });
      const shader = {
        uniforms: {} as Record<string, THREE.IUniform>,
        vertexShader: "#include <common>\n#include <uv_vertex>\n#include <worldpos_vertex>",
        fragmentShader: "#include <common>\n#include <map_fragment>",
      };
      mat.onBeforeCompile(shader as never, {} as THREE.WebGLRenderer);
      return shader.fragmentShader;
    };
    const warned: string[] = [];
    const warn = console.warn;
    console.warn = (...args: unknown[]) => void warned.push(args.join(" "));
    try {
      const added = paintedAfter("#include <map_fragment>\ndiffuseColor.r *= 0.5;");
      expect(added.indexOf("hexMap( map")).toBeGreaterThan(-1);
      expect(added.indexOf("diffuseColor.r *= 0.5;")).toBeGreaterThan(added.indexOf("hexMap( map"));
      expect(warned).toEqual([]);

      expect(paintedAfter("diffuseColor.rgb = vec3(1.0);")).toContain("diffuseColor.rgb = vec3(1.0);");
      expect(warned.join(" ")).toContain("#include <map_fragment>");
    } finally {
      console.warn = warn;
    }
  });

  it("warns about the material being compiled, so a clone that got its own map is named", () => {
    const template = new THREE.MeshStandardMaterial();
    applyHexTiling(template);
    addMaterialHook(template, {
      key: "paint",
      onBeforeCompile(shader) {
        shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", "");
      },
    });
    const clone = template.clone();
    clone.name = "asphalt";
    clone.map = new THREE.Texture();
    const warned: string[] = [];
    const warn = console.warn;
    console.warn = (...args: unknown[]) => void warned.push(args.join(" "));
    try {
      const shader = { uniforms: {}, vertexShader: "", fragmentShader: "#include <map_fragment>" };
      clone.onBeforeCompile(shader as never, {} as THREE.WebGLRenderer);
    } finally {
      console.warn = warn;
    }
    expect(warned.join(" ")).toContain('map of "asphalt"');
  });
});
