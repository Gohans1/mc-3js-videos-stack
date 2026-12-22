import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { lightingWarnings } from "../checks/lighting.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const CHECK_SCRIPT = resolve(HERE, "../check.mjs");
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
  conf: Record<string, unknown> = { lightsTimeline: "src/timeline/lights.json" },
): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "lighting-check-"));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "t", "live-studio": conf }));
  writeFileSync(
    join(dir, "src/edit.json"),
    JSON.stringify({ end: 10, voice: { edits: {}, warp: [] }, beats: {} }),
  );
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

describe("lightingWarnings", () => {
  test("clean photoreal film with area ceiling light, shadow key, low indoor env, and safe albedo produces zero warnings", () => {
    const { dir, cleanup } = makeTempFilm({
      "src/scene.ts": `
        import * as THREE from "three";
        import { loadSky, loadModel } from "film-stage/assets";
        import { bakeBounceLight } from "film-stage/bounce";
        const wall = new THREE.MeshStandardMaterial({ color: "#cfc9be", roughness: 0.85 });
        const glass = new THREE.MeshPhysicalMaterial({ color: 0xffffff, transmission: 0.9, roughness: 0.05 });
        const sky = loadSky(renderer, "hdri/kloofendal_48d_partly_cloudy_puresky_4k.hdr", { sun: "key" });
        const prop = loadModel("models/room.glb", { sanitize: true });
        void wall; void glass; void sky; void prop; void bakeBounceLight;
      `,
      "src/timeline/lights.json": JSON.stringify({
        keys: [
          {
            id: "office",
            t: 0,
            key: { enabled: true, intensity: 1.8, castShadow: true },
            world: { ambientIntensity: 0.12, environmentIntensity: 0.12 },
            practicals: [
              { id: "ceil-1", name: "Ceiling panel", kind: "area", at: [0, 2.7, 0], intensity: 6, width: 1.2, height: 0.6 },
            ],
          },
        ],
      }),
    });
    try {
      expect(lightingWarnings(dir, { lightsTimeline: "src/timeline/lights.json" })).toEqual([]);
    } finally {
      cleanup();
    }
  });

  test("flags stacked practical soup, ceiling PointLight hotspot, high indoor env leak, and unsafe area lights", () => {
    const clusterPracticals = Array.from({ length: 8 }, (_, i) => ({
      id: `lamp-${i}`,
      name: `Room lamp ${i}`,
      kind: "point",
      at: [i * 0.4, 2.5, 0],
      intensity: 3,
      distance: 6,
    }));
    const { dir, cleanup } = makeTempFilm({
      "src/scene.ts": "export {};\n",
      "src/timeline/lights.json": JSON.stringify({
        keys: [
          {
            id: "office-soup",
            t: 0,
            key: { enabled: true, intensity: 0.5, castShadow: true },
            world: { ambientIntensity: 0.1 },
            practicals: clusterPracticals,
          },
          {
            id: "doya-corridor",
            t: 4,
            key: { enabled: true, intensity: 3.2, castShadow: true },
            world: { ambientIntensity: 1.0 },
            practicals: [
              { id: "hall-tube-0", name: "Corridor tube 1", kind: "point", at: [0, 5.6, 5.6], intensity: 4, distance: 5 },
              { id: "hall-tube-1", name: "Corridor tube 2", kind: "point", at: [0, 5.6, 8.6], intensity: 4, distance: 5 },
            ],
          },
          {
            id: "area-oops",
            t: 8,
            key: { enabled: false, intensity: 0, castShadow: false },
            world: { ambientIntensity: 0.1 },
            practicals: [
              { id: "panel-1", name: "Panel", kind: "area", at: [0, 2.7, 0], intensity: 80, width: 1, height: 1 },
            ],
          },
        ],
      }),
    });
    try {
      const warns = lightingWarnings(dir, { lightsTimeline: "src/timeline/lights.json" });
      const text = warns.join("\n");
      expect(text).toContain("office-soup");
      expect(text).toContain("stacked");
      expect(text).toContain("hall-tube-0");
      expect(text).toContain('kind:"area"');
      expect(text).toContain("doya-corridor");
      expect(text).toContain("leaks outdoor HDRI");
      expect(text).toContain("panel-1");
      expect(text).toContain("nits");
      expect(text).toContain("area-oops");
      expect(text).toContain("shadow-casting");
    } finally {
      cleanup();
    }
  });

  test("a white instanced base that setColorAt tints is not a blown-out albedo", () => {
    const { dir, cleanup } = makeTempFilm({
      "src/set.ts": `
        import * as THREE from "three";
        const door = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.35 });
        const doors = new THREE.InstancedMesh(new THREE.BoxGeometry(), door, 2);
        doors.setColorAt(0, new THREE.Color("#203b2c"));
        const pots = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ color: "#ffffff" }), 2);
        pots.setColorAt(0, new THREE.Color("#7a3b2c"));
        const wall = new THREE.MeshStandardMaterial({ color: "#ffffff" });
      `,
    });
    try {
      const white = lightingWarnings(dir).filter((w) => w.includes("pure-white"));
      expect(white.map((w) => /set\.ts:(\d+)/.exec(w)?.[1])).toEqual(["8"]);
    } finally {
      cleanup();
    }
  });

  test("flags double-sun HDRI, low bloom luminanceThreshold, extreme non-PBR albedos, transmission+transparent, misaligned light cut, and GLB baked emissive poison", () => {
    const { dir, cleanup } = makeTempFilm(
      {
        "src/scene.ts": `
          import * as THREE from "three";
          import { loadSky, loadModel } from "film-stage/assets";
          const sky = loadSky(renderer, "hdri/kloofendal_48d_partly_cloudy_puresky_4k.hdr", { sun: "sky" });
          const post = setupLookdev({ post: { bloom: { luminanceThreshold: 1.1 } } });
          const whiteWall = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.9 });
          const blackBox = new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 0.8 });
          const badGlass = new THREE.MeshPhysicalMaterial({ color: 0xdfe8ee, transmission: 1, transparent: true, opacity: 0.25 });
          const office = loadModel("models/ceo-office.glb");
          void sky; void post; void whiteWall; void blackBox; void badGlass; void office;
        `,
        "assets/public/models/ceo-office.glb": makeGlbBytes({
          asset: { version: "2.0" },
          materials: [
            { name: "Structure", emissiveFactor: [1, 1, 1] },
            { name: "Lobby_Baked", emissiveFactor: [1, 1, 1], extensions: { KHR_materials_emissive_strength: { emissiveStrength: 5.1 } } },
          ],
        }),
        "src/timeline/shots.json": JSON.stringify([{ t: 0, name: "s1" }, { t: 6, name: "s2" }]),
        "src/timeline/lights.json": JSON.stringify({
          keys: [
            { id: "day", t: 0, key: { enabled: true, intensity: 3.2 }, world: { ambientIntensity: 0.9 }, practicals: [] },
            { id: "teleport", t: 3.0, cut: true, key: { enabled: true, intensity: 0.2 }, world: { ambientIntensity: 0.1 }, practicals: [] },
          ],
        }),
      },
      { lightsTimeline: "src/timeline/lights.json", shotsTimeline: "src/timeline/shots.json" },
    );
    try {
      const warns = lightingWarnings(dir, {
        lightsTimeline: "src/timeline/lights.json",
        shotsTimeline: "src/timeline/shots.json",
      });
      const text = warns.join("\n");
      expect(text).toContain("double-sun");
      expect(text).toContain("luminanceThreshold");
      expect(text).toContain("#ffffff");
      expect(text).toContain("0x000000");
      expect(text).toContain("transmission");
      expect(text).toContain("teleport");
      expect(text).toContain("ceo-office.glb");
    } finally {
      cleanup();
    }

    const sanitized = makeTempFilm({
      "src/scene.ts": `
        import { loadModel } from "film-stage/assets";
        const office = loadModel("models/ceo-office.glb", { sanitize: { convertUnlit: true } });
        void office;
      `,
      "assets/public/models/ceo-office.glb": makeGlbBytes({
        asset: { version: "2.0" },
        materials: [{ name: "Structure", emissiveFactor: [1, 1, 1] }],
      }),
    });
    try {
      expect(lightingWarnings(sanitized.dir, {})).toEqual([]);
    } finally {
      sanitized.cleanup();
    }
  });

  test("approved films and templates/real-film produce zero lighting warnings, and check.mjs surfaces lighting warnings as non-blocking", () => {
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

    const { dir, cleanup } = makeTempFilm({
      "src/scene.ts": `
        import { EDIT } from "./edit";
        import { setupLookdev } from "./lookdev";
        export async function buildScene() {
          const lookdev = setupLookdev({});
          return (t: number) => lookdev.updateLighting(EDIT.lights, t);
        }
      `,
      "src/timeline/lights.json": JSON.stringify({
        keys: [
          {
            id: "doya-morning",
            t: 0,
            key: { enabled: true, color: "#fff1dc", intensity: 3.2, azimuth: -160, elevation: 48, shadowRadius: 2, castShadow: true },
            world: { skyColor: "#dfe6f0", groundColor: "#6b6a52", ambientIntensity: 1.0, background: null },
            practicals: [
              { id: "hall-tube-0", name: "Corridor tube 1", kind: "point", at: [0, 5.6, 5.6], color: "#eef3ff", intensity: 4, distance: 5, decay: 2 },
              { id: "hall-tube-1", name: "Corridor tube 2", kind: "point", at: [0, 5.6, 8.6], color: "#eef3ff", intensity: 4, distance: 5, decay: 2 },
            ],
          },
        ],
      }),
    });
    try {
      const checkRes = spawnSync(process.execPath, [CHECK_SCRIPT, "--json"], {
        cwd: dir,
        encoding: "utf8",
        timeout: 20_000,
      });
      expect(checkRes.status).toBe(0);
      const report = JSON.parse(checkRes.stdout) as { ok: boolean; warnings: string[] };
      expect(report.ok).toBe(true);
      const joined = report.warnings.join("\n");
      expect(joined).toContain("doya-morning");
      expect(joined).toContain("hall-tube-0");
      expect(joined).toContain("leaks outdoor HDRI");
    } finally {
      cleanup();
    }
  });

  test("warns when interior close-up lights rely solely on shadowless RectAreaLight with contactShadow: false", () => {
    const { dir, cleanup } = makeTempFilm({
      "src/scene.ts": `
        import * as THREE from "three";
        const cfg = { post: { contactShadow: false } };
        const panel = new THREE.RectAreaLight(0xffffff, 5, 1.2, 0.6);
        void cfg; void panel;
      `,
      "src/timeline/lights.json": JSON.stringify({
        keys: [
          {
            id: "close-up",
            t: 0,
            key: { enabled: false, intensity: 0, castShadow: false },
            world: { ambientIntensity: 0 },
            practicals: [
              { id: "panel-1", name: "Panel", kind: "area", at: [0, 2.5, 0], intensity: 5, width: 1, height: 1 },
            ],
          },
        ],
      }),
    });
    try {
      const warns = lightingWarnings(dir, { lightsTimeline: "src/timeline/lights.json" });
      const text = warns.join("\n");
      expect(text).toContain("RectAreaLight");
      expect(text).toContain("contactShadow: false");
    } finally {
      cleanup();
    }
  });
});
