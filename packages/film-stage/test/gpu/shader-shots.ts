import type * as Three from "three/webgpu";

import type * as Shaders from "../../src/shaders";

export const SHOT_W = 256;
export const SHOT_H = 160;

export interface Shot {
  scene: Three.Scene;
  camera: Three.PerspectiveCamera;
  at?: (t: number) => void;
}

type V3 = [number, number, number];

export function shaderShots(THREE: typeof Three, fx: typeof Shaders) {
  const lens = (fov: number, from: V3, to: V3, far = 80) => {
    const camera = new THREE.PerspectiveCamera(fov, SHOT_W / SHOT_H, 0.1, far);
    camera.position.set(...from);
    camera.lookAt(...to);
    camera.updateMatrixWorld();
    return camera;
  };
  const stage = (background: number, ...objects: Three.Object3D[]) => {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(background);
    if (objects.length > 0) scene.add(...objects);
    return scene;
  };
  const sun = (color: number, intensity: number, from: V3) => {
    const light = new THREE.DirectionalLight(color, intensity);
    light.position.set(...from);
    return light;
  };
  const lights = () => [
    sun(0xfff4e0, 2.5, [4, 6, 5]),
    new THREE.HemisphereLight(0xc8dcf5, 0x3b332b, 0.7),
  ];
  const paint = (options: Three.MeshStandardMaterialParameters) =>
    new THREE.MeshStandardMaterial(options);
  const mesh = (geometry: Three.BufferGeometry, material: Three.Material, at: V3 = [0, 0, 0]) => {
    const made = new THREE.Mesh(geometry, material);
    made.position.set(...at);
    return made;
  };
  const lying = (width: number, depth = width, y = 0) => {
    const floor = new THREE.PlaneGeometry(width, depth);
    floor.rotateX(-Math.PI / 2).translate(0, y, 0);
    return floor;
  };

  const drawn = (
    size: number,
    pixel: (u: number, v: number, x: number, y: number) => readonly number[],
    { repeat = 1, srgb = false } = {},
  ) => {
    const bytes = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++)
        bytes.set(
          pixel(x / size, y / size, x, y).map((v) => Math.round(Math.min(Math.max(v, 0), 1) * 255)),
          (y * size + x) * 4,
        );
    const map = new THREE.DataTexture(bytes, size, size, THREE.RGBAFormat);
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(repeat, repeat);
    map.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    map.generateMipmaps = true;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.magFilter = THREE.LinearFilter;
    map.needsUpdate = true;
    return map;
  };
  const isMortar = (x: number, y: number) =>
    x < 3 || y < 3 || (y > 30 && y < 34) || (y >= 34 && Math.abs(x - 32) < 2);
  const bricks = (repeat: number) => ({
    map: drawn(
      64,
      (u, v, x, y) => {
        if (isMortar(x, y)) return [0.24, 0.23, 0.2, 1];
        const stripe = Math.sin(u * Math.PI * 2) * 0.5 + 0.5;
        const blotch = (x - 42) ** 2 + (y - 18) ** 2 < 64 ? 1 : 0;
        return [
          0.57 + stripe * 0.27 + blotch * 0.14,
          0.36 + v * 0.2 - blotch * 0.12,
          0.25 + (1 - stripe) * 0.18,
          1,
        ];
      },
      { repeat, srgb: true },
    ),
    normalMap: drawn(
      64,
      (u, v, x, y) => {
        const tilt = isMortar(x, y) ? 0.55 : 0.28;
        const nx = Math.cos(u * Math.PI * 4) * tilt;
        const ny = Math.sin(v * Math.PI * 4) * tilt;
        const nz = Math.sqrt(Math.max(0.05, 1 - nx * nx - ny * ny));
        return [nx * 0.5 + 0.5, ny * 0.5 + 0.5, nz * 0.5 + 0.5, 1];
      },
      { repeat },
    ),
  });
  const layers = (pixel: (layer: number, u: number, v: number) => readonly number[]) => {
    const size = 32;
    const bytes = new Uint8Array(size * size * 4 * 4);
    for (let i = 0; i < size * size * 4; i++) {
      const [x, y, layer] = [i % size, Math.floor(i / size) % size, Math.floor(i / size / size)];
      bytes.set(
        pixel(layer, x / size, y / size).map((v) => Math.round(v * 255)),
        i * 4,
      );
    }
    const map = new THREE.DataArrayTexture(bytes, size, size, 4);
    map.format = THREE.RGBAFormat;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.minFilter = map.magFilter = THREE.LinearFilter;
    map.needsUpdate = true;
    return map;
  };
  const room = () => {
    const width = 64;
    const height = 32;
    const texels = new Float32Array(width * height * 4);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const up = y / height;
        const lamp = x > 10 && x < 18 && y > 18 && y < 26 ? 9 : 0;
        const door = x > 40 && x < 48 && y > 8 && y < 20 ? 3 : 0;
        texels.set(
          [0.2 + up * 0.5 + lamp, 0.25 + up * 0.4 + lamp * 0.8, 0.3 + door, 1],
          (y * width + x) * 4,
        );
      }
    const map = new THREE.DataTexture(texels, width, height, THREE.RGBAFormat, THREE.FloatType);
    map.mapping = THREE.EquirectangularReflectionMapping;
    map.colorSpace = THREE.LinearSRGBColorSpace;
    map.minFilter = map.magFilter = THREE.LinearFilter;
    map.needsUpdate = true;
    return map;
  };

  const tiled = (apply?: (material: Three.MeshStandardMaterial) => void): Shot => {
    const material = paint({ ...bricks(6), roughness: 0.65, metalness: 0.05 });
    apply?.(material);
    return {
      scene: stage(0x161a20, ...lights(), mesh(lying(8), material)),
      camera: lens(45, [0, 4.2, 5.4], [0, 0, 0]),
    };
  };
  const crate = (weathering?: Shaders.SurfaceWeatheringOptions): Shot => {
    const material = paint({ color: 0xc8c0b4, roughness: 0.72, metalness: 0.02 });
    if (weathering) fx.applySurfaceWeathering(material, weathering);
    return {
      scene: stage(
        0x101318,
        sun(0xffffff, 2.4, [2.5, 6, 4]),
        new THREE.HemisphereLight(0xd8e4f0, 0x403830, 0.9),
        mesh(new THREE.BoxGeometry(2.2, 2, 1.4), material, [0, 1, 0]),
      ),
      camera: lens(42, [0, 3.1, 3.8], [0, 0.95, 0]),
      at: (t) => {
        if (weathering) fx.updateSurfaceWeatheringTime(material, t);
      },
    };
  };
  const ball = (
    options: Three.MeshStandardMaterialParameters,
    apply?: (material: Three.MeshStandardMaterial) => void,
  ): Shot => {
    const material = paint(options);
    apply?.(material);
    return {
      scene: stage(
        0x0c0e12,
        sun(0xfff4e4, 2.8, [4.5, 1.8, 1.6]),
        new THREE.HemisphereLight(0x9ab0cc, 0x26221e, 0.35),
        mesh(new THREE.SphereGeometry(1.05, 32, 24), material),
      ),
      camera: lens(40, [0, 0.2, 3.1], [0, 0, 0]),
    };
  };
  const relief = (mode?: Shaders.ProceduralReliefMode) =>
    ball({ color: 0xc4beb4, roughness: 0.45, metalness: 0.1 }, (material) => {
      if (mode)
        fx.applyProceduralRelief(material, {
          mode,
          scale: mode === "cracks" ? 4 : 12,
          strength: 0.45,
          roughnessJitter: 0.14,
        });
    });
  const farBoxes = (at: V3[], fog?: Shaders.HeightFogOptions): Shot => ({
    scene: stage(
      0x0a0d12,
      ...lights(),
      ...at.map((place) => {
        const material = paint({ color: 0x26282e, roughness: 0.8 });
        if (fog) fx.applyHeightFog(material, fog);
        return mesh(new THREE.BoxGeometry(5, 5, 1), material, place);
      }),
    ),
    camera: lens(45, [0, 4.2, 4], [0, 3.8, -18]),
  });
  const fog: Shaders.HeightFogOptions = {
    baseY: 0,
    density: 0.2,
    heightFalloff: 0.55,
    color: "#b8d6f5",
    maxOpacity: 0.95,
    sunDir: [0.75, 0.35, 0.55],
    sunColor: "#ffe2b0",
    sunScatter: 0.35,
  };
  const backlit = (color: number, behind: Three.Object3D[], preset?: Shaders.SssPresetId): Shot => {
    const material = paint({ color, roughness: 0.65, metalness: 0 });
    if (preset) fx.applySubsurfaceTranslucency(material, { preset });
    return {
      scene: stage(
        0x05070a,
        ...behind,
        mesh(new THREE.PlaneGeometry(1.8, 1.8), material, [0, 1, 0]),
      ),
      camera: lens(40, [0, 1, 3.2], [0, 1, 0]),
    };
  };
  const backSun = () => [
    sun(0xfff4df, 4.2, [0, 1, -5]),
    new THREE.HemisphereLight(0x182028, 0x0c0c10, 0.15),
  ];
  const lamps = () => {
    const bulb = new THREE.PointLight(0xffdca8, 22, 12, 1.5);
    bulb.position.set(-0.5, 1, -2.2);
    const spot = new THREE.SpotLight(0xffe6ba, 26, 14, Math.PI / 4, 0.5, 1.5);
    spot.position.set(0.6, 1.2, -2.6);
    spot.target.position.set(0, 1, 0);
    return [bulb, spot, spot.target];
  };
  const reeds = (mode: Shaders.FoliageWindMode, dome = false): Shot => {
    const blade = new THREE.BoxGeometry(0.22, 2, 0.08, 1, 12, 1).translate(0, 1, 0);
    const material = paint({ color: mode === "wind" ? 0x4ca644 : 0x2a8e7c, roughness: 0.6 });
    const wind = fx.applyFoliageWind(material, {
      mode,
      strength: 0.72,
      speed: 1.4,
      heightScale: 1.9,
      anchorY: 0,
      windDir: [1, 0.2],
      gustiness: 0.9,
      period: 4,
      ...(dome && { domeNormalCenter: [0, 0.6, 0] as V3 }),
    });
    const field = new THREE.InstancedMesh(blade, material, 6);
    const place = new THREE.Object3D();
    for (let i = 0; i < 6; i++) {
      place.position.set((i - 2.5) * 0.55, 0, i % 2 === 0 ? -0.3 : 0.3);
      place.rotation.y = i * 0.35;
      place.updateMatrix();
      field.setMatrixAt(i, place.matrix);
    }
    return {
      scene: stage(0x0b1016, ...lights(), field),
      camera: lens(45, [0, 1.3, 4.6], [0, 1.1, 0]),
      at: (t) => wind.update(t),
    };
  };
  const pool = (mode?: Shaders.WaterCausticsMode): Shot => {
    const material = paint({ color: 0x263844, roughness: 0.75 });
    const caustics =
      mode &&
      fx.applyWaterCaustics(material, {
        mode,
        surfaceY: 0,
        maxDepth: 6,
        scale: 1.8,
        speed: 1.5,
        intensity: 1.6,
      });
    return {
      scene: stage(0x061018, ...lights(), mesh(lying(8, 8, -1.1), material)),
      camera: lens(45, [0, 3, 5.2], [0, -0.5, 0]),
      at: (t) => caustics?.update(t),
    };
  };
  const mirrorFloor = (project: boolean): Shot => {
    const material = paint({ color: 0xffffff, roughness: 0.12, metalness: 1 });
    if (project)
      fx.applyBoxProjectedIBL(material, {
        boxMin: new THREE.Vector3(-3, 0, -3),
        boxMax: new THREE.Vector3(3, 3, 3),
        probePos: new THREE.Vector3(0, 1.4, 0),
      });
    const scene = stage(0x000000, mesh(lying(6), material));
    scene.environment = room();
    return { scene, camera: lens(50, [0, 1.6, 3.4], [0, 0, -0.5]) };
  };
  const unfiltered = <T extends Three.Texture>(map: T): T => {
    map.generateMipmaps = false;
    map.minFilter = map.magFilter = THREE.NearestFilter;
    return map;
  };
  const bumpyWall = (
    options?: Shaders.ParallaxOcclusionOptions,
    treat: (map: Three.Texture) => Three.Texture = (map) => map,
  ): Shot => {
    const { map } = bricks(3);
    const height = drawn(
      64,
      (_u, _v, x, y) => {
        const h = isMortar(x, y) ? 0.1 : 0.9;
        return options?.heightChannel ? [1, 1, 1, h] : [h, h, h, 1];
      },
      { repeat: 3 },
    );
    treat(height);
    const aoMap = options?.heightChannel ? height : null;
    const material = paint({ map, aoMap, roughness: 0.8 });
    if (options) fx.applyParallaxOcclusion(material, aoMap ? null : height, options);
    return {
      scene: stage(0x101318, ...lights(), mesh(lying(5), material)),
      camera: lens(40, [0, 1.7, 3.6], [0, 0, 0]),
    };
  };
  const hill = (
    options?: Partial<Shaders.TriplanarSplatOptions>,
    treat: (map: Three.DataArrayTexture) => Three.DataArrayTexture = (map) => map,
  ): Shot => {
    const colours: V3[] = [
      [0.35, 0.5, 0.2],
      [0.5, 0.46, 0.42],
      [0.45, 0.3, 0.18],
      [0.8, 0.8, 0.85],
    ];
    const material = paint({ color: 0xffffff, roughness: 0.9 });
    if (options)
      fx.applyTriplanarSplat(material, {
        albedoArray: treat(
          layers((layer, u, v) => {
            const wave = 0.5 + 0.5 * Math.sin((u + layer * 0.2) * 12.566) * Math.cos(v * 12.566);
            return [...colours[layer]!.map((c) => c * (0.6 + 0.4 * wave)), wave];
          }),
        ),
        splatWeights: [0.6, 0.2, 0.5, 0.1],
        worldScale: 0.9,
        ...options,
      });
    return {
      scene: stage(
        0x101318,
        ...lights(),
        mesh(new THREE.TorusKnotGeometry(0.9, 0.34, 96, 16), material),
      ),
      camera: lens(42, [0, 1.2, 3.9], [0, 0, 0]),
    };
  };
  const film = (options?: Shaders.PatchIridescenceOptions): Shot => {
    const material = new THREE.MeshPhysicalMaterial({
      color: 0x302830,
      roughness: 0.18,
      metalness: 0.4,
      iridescence: 1,
      iridescenceIOR: 1.6,
      iridescenceThicknessMinimum: 100,
      iridescenceThicknessMaximum: 420,
    });
    if (options) fx.patchIridescence(material, options);
    const scene = stage(
      0x0c0e12,
      sun(0xffffff, 3, [3, 4, 4]),
      mesh(new THREE.SphereGeometry(1.05, 48, 32), material),
    );
    scene.environment = room();
    return { scene, camera: lens(40, [0, 0.2, 3.1], [0, 0, 0]) };
  };
  const under = (apply?: (material: Three.MeshStandardMaterial) => void): Shot => {
    const material = paint({ color: 0xa09890, roughness: 0.9 });
    apply?.(material);
    return {
      scene: stage(
        0x202428,
        new THREE.HemisphereLight(0xffffff, 0x808080, 2.4),
        mesh(lying(6), material),
      ),
      camera: lens(45, [0, 3, 4], [0, 0, 0]),
    };
  };

  return {
    tilesPlain: () => tiled(),
    tilesStochastic: () =>
      tiled((m) => fx.applyStochasticTiling(m, { scale: 1.4, rotationStrength: 1 })),
    tilesPatchy: () => tiled((m) => fx.applyPatchyAntiTiling(m, { scale: 0.6 })),
    cratePlain: () => crate(),
    crateWeathered: () =>
      crate({
        topCoat: {
          color: "#3aa632",
          strength: 0.95,
          slopeMin: 0.5,
          slopeMax: 0.85,
          scale: 1.6,
          roughness: 0.9,
        },
        wetBand: {
          height: 0.85,
          fadeHeight: 0.2,
          darken: 0.68,
          roughness: 0.12,
          noiseHeight: 0.04,
          scale: 1.8,
        },
        grime: { strength: 0.22, scale: 1.2, color: "#2b241d", roughnessSpread: 0.12 },
      }),
    crateRain: () => crate({ rainRipples: {}, porosity: 0.7, waterF0: true }),
    crateSnow: () => crate({ snow: {} }),
    crateWorn: () => crate({ edgeWear: {}, peelingPaint: {} }),
    crateSoaked: () => crate({ capillaryDarken: 0.8, capillaryRoughness: 0.2, glaze: 0.5 }),
    ballPlain: () => relief(),
    reliefGrain: () => relief("grain"),
    reliefPlaster: () => relief("plaster"),
    reliefBrushed: () => relief("brushed"),
    reliefStone: () => relief("stone"),
    reliefCracks: () => relief("cracks"),
    fogNone: () =>
      farBoxes([
        [-3.2, 0.4, -18],
        [3.2, 7.6, -18],
      ]),
    fogHeight: () =>
      farBoxes(
        [
          [-3.2, 0.4, -18],
          [3.2, 7.6, -18],
        ],
        fog,
      ),
    fogSun: () =>
      farBoxes([[0, 1.2, -18]], {
        ...fog,
        sunDir: [0, 0.05, -1],
        sunScatter: 0.45,
        anisotropy: 0.92,
      }),
    leafPlain: () => backlit(0x5c9638, backSun()),
    leafSss: () => backlit(0x5c9638, backSun(), "foliage"),
    skinSss: () => backlit(0xd4a48a, backSun(), "skin"),
    lampsPlain: () => backlit(0x4c8830, lamps()),
    lampsSss: () => backlit(0x4c8830, lamps(), "foliage"),
    reedsWind: () => reeds("wind"),
    reedsDome: () => reeds("wind", true),
    reedsUnderwater: () => reeds("underwater"),
    poolPlain: () => pool(),
    poolLace: () => pool("lace"),
    poolAnalytic: () => pool("analytic"),
    waterAbsorption: (): Shot => {
      const material = paint({ color: 0xc8b898, roughness: 0.9 });
      fx.applyWaterAbsorption(material, { surfaceY: 0 });
      return {
        scene: stage(
          0x0a2030,
          ...lights(),
          mesh(new THREE.BoxGeometry(6, 6, 1), material, [0, -1.5, 0]),
        ),
        camera: lens(45, [2, 1.6, 7], [0, -0.8, 0]),
      };
    },
    floorPlain: () => under(),
    floorUnderTable: () =>
      under((m) =>
        fx.applyUnderFurnitureAO(m, {
          minX: -1,
          maxX: 1,
          minZ: -0.7,
          maxZ: 0.7,
          height: 0.7,
        }),
      ),
    floorDots: () =>
      under((m) =>
        fx.applySurfaceDotGrid(m, { cellCount: 24, radius: 0.28, color: "#2060ff", emissive: 0.4 }),
      ),
    mirrorInfinite: () => mirrorFloor(false),
    mirrorBox: () => mirrorFloor(true),
    wallFlat: () => bumpyWall(),
    wallParallax: () => bumpyWall({ scale: 0.05, selfShadow: false }),
    wallParallaxShadow: () =>
      bumpyWall({ scale: 0.05, selfShadow: true, lightDir: [0.6, 0.45, 0.2] }),
    wallUnfiltered: () => bumpyWall({ scale: 0.05, selfShadow: false }, unfiltered),
    wallUnfilteredAo: () =>
      bumpyWall({ scale: 0.05, selfShadow: false, heightChannel: "aoMap.a" }, unfiltered),
    hillPlain: () => hill(),
    hillSplat: () => hill({}),
    hillUnfiltered: () => hill({}, unfiltered),
    hillSplatFull: () =>
      hill({
        slopeThreshold: 0.6,
        slopeBlend: 0.8,
        roughnessArray: layers((layer, u) => [0.3 + 0.2 * layer * u, 0, 0, 1]),
        normalArray: layers((_layer, u, v) => [
          0.5 + 0.2 * Math.sin(u * 12.566),
          0.5 + 0.2 * Math.sin(v * 12.566),
          0.95,
          1,
        ]),
      }),
    filmPlain: () => film(),
    filmSpectral: () => film({}),
    glintsPlain: () => ball({ ...bricks(14), roughness: 0.12 }),
    glintsCalmed: () => ball({ ...bricks(14), roughness: 0.12 }, (m) => fx.applySpecularAA(m)),
    glintsLinear: () =>
      ball({ ...bricks(14), roughness: 0.12 }, (m) => fx.applySpecularAA(m, { mode: "linear" })),
    cutout: (): Shot => {
      const material = paint({ color: 0x4ca644, roughness: 0.8 });
      fx.applyFoliageCutout(material, {
        radius: 0.3,
        maxOpen: 0.95,
        resolution: [SHOT_W, SHOT_H],
      }).update([0.4, 0.62], 8, -5, SHOT_W, SHOT_H);
      return {
        scene: stage(0x301018, ...lights(), mesh(new THREE.PlaneGeometry(5, 4), material)),
        camera: lens(45, [0, 0, 4], [0, 0, 0]),
      };
    },
    scan: (): Shot => {
      const statue = mesh(
        new THREE.BoxGeometry(1.4, 1.8, 1, 2, 3, 2),
        paint({ color: 0xb0a898, roughness: 0.7 }),
      );
      const scene = stage(0x05070c, ...lights(), statue);
      const reveal = fx.applyWireframeScanReveal(statue, {
        origin: [0, -0.9, 0.5],
        maxRadius: 2.6,
        color: "#4fd8ff",
      });
      return {
        scene,
        camera: lens(42, [1.4, 0.8, 3.2], [0, 0, 0]),
        at: (t) => reveal.update(t),
      };
    },
  } satisfies Record<string, () => Shot>;
}

export type ShotName = keyof ReturnType<typeof shaderShots>;
