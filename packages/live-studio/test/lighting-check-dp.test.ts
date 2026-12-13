import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { lightingWarnings } from "../checks/lighting.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../../..");

function makeGlbBytes(doc: object): Uint8Array {
  const jsonText = JSON.stringify(doc);
  const pad = (4 - (Buffer.byteLength(jsonText) % 4)) % 4;
  const jsonBuf = Buffer.from(jsonText + " ".repeat(pad), "utf8");
  const totalLen = 12 + 8 + jsonBuf.length;
  const buf = Buffer.alloc(totalLen);
  buf.write("glTF", 0, "ascii");
  buf.writeUInt32LE(2, 4);
  buf.writeUInt32LE(totalLen, 8);
  buf.writeUInt32LE(jsonBuf.length, 12);
  buf.writeUInt32LE(0x4e4f534a, 16);
  jsonBuf.copy(buf, 20);
  return buf;
}

function makeTempFilm(
  files: Record<string, string | Uint8Array>,
  conf: Record<string, unknown> = {
    lightsTimeline: "src/timeline/lights.json",
    camTimeline: "src/timeline/cam.json",
  },
): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "lighting-dp-"));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "t", "live-studio": conf }));
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

describe("lightingWarnings Phase 2 DP & WebGL2 checks", () => {
  test("flags WebGL2 16-sampler budget overflow risk when too many shadow casters, gobos, area lights, and bounce probes stack", () => {
    const { dir, cleanup } = makeTempFilm({
      "src/scene.ts": `
        import { bakeBounceLight } from "film-stage/bounce";
        void bakeBounceLight;
      `,
      "src/timeline/lights.json": JSON.stringify({
        keys: [
          {
            id: "sampler-overload",
            t: 0,
            key: { enabled: true, intensity: 2.2, azimuth: 110, elevation: 40, castShadow: true },
            world: { ambientIntensity: 0.1, environmentIntensity: 0.1 },
            practicals: [
              { id: "panel", kind: "area", at: [0, 2.7, 0], intensity: 5, width: 1.2, height: 0.6 },
              { id: "s1", kind: "spot", at: [-4, 3, 0], intensity: 40, distance: 12, castShadow: true, gobo: "blinds" },
              { id: "s2", kind: "spot", at: [4, 3, 0], intensity: 40, distance: 12, castShadow: true, gobo: "window" },
              { id: "s3", kind: "spot", at: [0, 3, -6], intensity: 40, distance: 12, castShadow: true },
              { id: "p1", kind: "point", at: [0, 3, 6], intensity: 20, distance: 12, castShadow: true },
            ],
          },
          {
            id: "zero-int-sampler-overload",
            t: 4,
            key: { enabled: false, intensity: 0, azimuth: 110, elevation: 40, castShadow: false },
            world: { ambientIntensity: 0.1, environmentIntensity: 0.1 },
            practicals: [
              { id: "panel0", kind: "area", at: [0, 2.7, 0], intensity: 0, width: 1.2, height: 0.6 },
              { id: "z1", kind: "spot", at: [-4, 3, 0], intensity: 0, distance: 12, castShadow: true, gobo: "blinds" },
              { id: "z2", kind: "spot", at: [4, 3, 0], intensity: 0, distance: 12, castShadow: true, gobo: "window" },
              { id: "z3", kind: "spot", at: [0, 3, -6], intensity: 0, distance: 12, castShadow: true },
              { id: "zp1", kind: "point", at: [0, 3, 6], intensity: 0, distance: 12, castShadow: true },
            ],
          },
        ],
      }),
    });
    try {
      const warns = lightingWarnings(dir, { lightsTimeline: "src/timeline/lights.json" });
      const text = warns.join("\n");
      expect(text).toContain("sampler-overload");
      expect(text).toContain("zero-int-sampler-overload");
      expect(text).toContain("WebGL2");
      expect(text).toContain("16");
    } finally {
      cleanup();
    }
  });

  test("flags flat frontal key behind camera but passes upstage keys, high overhead sun, and practical-dominated night moon", () => {
    const { dir, cleanup } = makeTempFilm({
      "src/scene.ts": "export {};\n",
      "src/timeline/cam.json": JSON.stringify([
        { id: "c0", t: 0, p: [0, 1.6, 5], l: [0, 1.0, 0], fov: 45 },
        { id: "c1", t: 4, p: [0, 1.6, 5], l: [0, 1.0, 0], fov: 45 },
        { id: "c2", t: 8, p: [0, 1.6, 5], l: [0, 1.0, 0], fov: 45 },
      ]),
      "src/timeline/lights.json": JSON.stringify({
        keys: [
          {
            id: "headlight-flat",
            t: 0,
            key: { enabled: true, color: "#fff1dc", intensity: 2.8, azimuth: 8, elevation: 32, castShadow: true },
            world: { skyColor: "#dfe6f0", ambientIntensity: 0.4 },
            practicals: [],
          },
          {
            id: "upstage-good",
            t: 4,
            key: { enabled: true, color: "#fff1dc", intensity: 2.8, azimuth: 112, elevation: 32, castShadow: true },
            world: { skyColor: "#dfe6f0", ambientIntensity: 0.4 },
            practicals: [],
          },
          {
            id: "high-noon",
            t: 8,
            key: { enabled: true, color: "#fff1dc", intensity: 2.8, azimuth: 4, elevation: 62, castShadow: true },
            world: { skyColor: "#dfe6f0", ambientIntensity: 0.4 },
            practicals: [],
          },
        ],
      }),
    });
    try {
      const warns = lightingWarnings(dir, {
        lightsTimeline: "src/timeline/lights.json",
        camTimeline: "src/timeline/cam.json",
      });
      const text = warns.join("\n");
      expect(text).toContain("headlight-flat");
      expect(text).toContain("flat frontal key");
      expect(text).toContain("upstage");
      expect(text).not.toContain("upstage-good");
      expect(text).not.toContain("high-noon");
    } finally {
      cleanup();
    }
  });

  test("flags unmotivated extreme color wash on key/sky, tilted area wall-bleed, and oversized shadowExtent or negative shadow.bias", () => {
    const { dir, cleanup } = makeTempFilm({
      "src/scene.ts": `
        const rig = createLightingRig(scene, { shadowExtent: 85 });
        rig.key.shadow.bias = -0.005;
        void rig;
      `,
      "src/timeline/lights.json": JSON.stringify({
        keys: [
          {
            id: "fake-cyan",
            t: 0,
            key: { enabled: true, color: "#00d4ff", intensity: 2.4, azimuth: 110, elevation: 35, castShadow: true },
            world: { skyColor: "#ff00bb", ambientIntensity: 0.35 },
            practicals: [
              { id: "neon-sign", kind: "point", at: [3, 2.5, -2], color: "#ff00cc", intensity: 5, distance: 12 },
              {
                id: "side-panel",
                kind: "area",
                at: [0, 1.8, 0],
                target: [4, 1.7, 0],
                color: "#fff2df",
                intensity: 6,
                width: 1.5,
                height: 1.0,
              },
              {
                id: "down-panel",
                kind: "area",
                at: [0, 2.7, 0],
                target: [0, 0, 0],
                color: "#fff2df",
                intensity: 5,
                width: 1.2,
                height: 0.6,
              },
              {
                id: "window-east",
                name: "Window Portal",
                kind: "area",
                at: [0, 1.8, -3],
                target: [0, 1.3, 0],
                color: "#eef4ff",
                intensity: 5.5,
                width: 1.8,
                height: 2.2,
              },
              {
                id: "bar-sign",
                name: "Neon Sign",
                kind: "area",
                at: [2, 2.0, -2],
                target: [2, 2.0, 0],
                color: "#ff4d94",
                intensity: 6,
                width: 1.4,
                height: 0.6,
              },
              {
                id: "desk-monitor",
                name: "Monitor Screen",
                kind: "area",
                at: [-1, 1.2, 0],
                target: [-1, 1.2, 1.5],
                color: "#dce8ff",
                intensity: 3.5,
                width: 0.7,
                height: 0.45,
              },
            ],
          },
        ],
      }),
    });
    try {
      const warns = lightingWarnings(dir, { lightsTimeline: "src/timeline/lights.json" });
      const text = warns.join("\n");
      expect(text).toContain("#00d4ff");
      expect(text).toContain("#ff00bb");
      expect(text).not.toContain("neon-sign");
      expect(text).toContain("side-panel");
      expect(text).toContain("bleeds through");
      expect(text).not.toContain("down-panel");
      expect(text).not.toContain("window-east");
      expect(text).not.toContain("bar-sign");
      expect(text).not.toContain("desk-monitor");
      expect(text).toContain("shadowExtent");
      expect(text).toContain("shadow.bias");
    } finally {
      cleanup();
    }
  });

  test("recognizes sanitize: DEFAULT_REAL_SANITIZE while still flagging sanitize: false on poisoned GLBs", () => {
    const poisonedGlb = makeGlbBytes({
      asset: { version: "2.0" },
      materials: [{ name: "Structure", emissiveFactor: [1, 1, 1] }],
    });
    const ok = makeTempFilm({
      "src/scene.ts": `
        import { DEFAULT_REAL_SANITIZE, loadModel } from "film-stage/assets";
        const room = loadModel("models/ceo-office.glb", { sanitize: DEFAULT_REAL_SANITIZE });
        void room;
      `,
      "assets/public/models/ceo-office.glb": poisonedGlb,
    });
    try {
      expect(lightingWarnings(ok.dir, {})).toEqual([]);
    } finally {
      ok.cleanup();
    }

    const disabled = makeTempFilm({
      "src/scene.ts": `
        import { loadModel } from "film-stage/assets";
        const room = loadModel("models/ceo-office.glb", { sanitize: false });
        void room;
      `,
      "assets/public/models/ceo-office.glb": poisonedGlb,
    });
    try {
      expect(lightingWarnings(disabled.dir, {}).join("\n")).toContain("ceo-office.glb");
    } finally {
      disabled.cleanup();
    }
  });

  test("keeps templates/real-film and all 3 approved real-films at zero lighting warnings", () => {
    for (const rel of [
      "templates/real-film",
      "films/speed-cushions-real",
      "films/bee-attack",
      "films/escape-thief",
    ]) {
      const dir = resolve(REPO_ROOT, rel);
      const warns = lightingWarnings(dir, {
        lightsTimeline: "src/timeline/lights.json",
        shotsTimeline: "src/timeline/shots.json",
        camTimeline: "src/timeline/cam.json",
      });
      expect(warns).toEqual([]);
    }
  });
});
