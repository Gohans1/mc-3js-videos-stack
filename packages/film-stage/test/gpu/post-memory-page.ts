import { uniform } from "three/tsl";
import * as THREE from "three/webgpu";

import { bakeContactShade } from "../../src/contact";
import { createPostPipeline, type PostPreRenderHook } from "../../src/post";
import { bed, empty, H, litRoom, perspective, shoot, W } from "./bed";

const camera = perspective(45, [0, 1.6, 3.6], [0, 0.7, -0.8]);

const watched = () => {
  const texture = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  texture.needsUpdate = true;
  const seen = { texture, freed: 0 };
  texture.addEventListener("dispose", () => seen.freed++);
  return seen;
};

Object.assign(window, {
  async lifecycle() {
    const renderer = await bed;
    const { memory } = renderer.info;
    const { scene, key } = litRoom();
    const [skin, dirt, solar] = [watched(), watched(), watched()];
    const make = () =>
      createPostPipeline(renderer, scene, camera, {
        profile: "photoreal",
        dither: 0,
        bloom: { intensity: 0.3 },
        dof: true,
        skinSSS: { strength: 0.4 },
        skinMaskTexture: skin.texture,
        volumetricFog: { intensity: 0.3, density: 0.04, steps: 12 },
        godraysLight: key,
        physicalHalation: { intensity: 0.25 },
        lensFlare: { intensity: 0.2 },
        lensDirtTexture: dirt.texture,
        anamorphicStreak: { intensity: 0.2 },
      });
    const warm = await make();
    warm.volumetricFog!.setShadowMap(solar.texture, new THREE.Matrix4());
    await shoot(renderer, warm, camera);
    await shoot(renderer, warm, camera);
    warm.dispose();
    const before = memory.textures;

    const pipeline = await make();
    pipeline.setContactShadowSun(key);
    pipeline.volumetricFog!.setShadowMap(solar.texture, new THREE.Matrix4());
    const wake = (on: boolean) => {
      const level = on ? 1 : 0;
      pipeline.dof!.update({ fstop: on ? 2 : 0, focusDistance: 4, mm: 50, widthPx: W });
      pipeline.godrays!.update({
        enabled: on,
        density: 0.02,
        maxDensity: 0.5,
        weight: 0.6,
        edgeStrength: 2,
        edgeRadius: 2,
        raymarchSteps: 16,
        blur: true,
        color: "#ffffff",
      });
      pipeline.skinSSS!.strength = 0.4 * level;
      pipeline.volumetricFog!.intensity = 0.3 * level;
      pipeline.bloom!.intensity = 0.3 * level;
      pipeline.physicalHalation!.intensity = 0.25 * level;
      pipeline.lensFlare!.intensity = 0.2 * level;
      pipeline.anamorphicStreak!.intensity = 0.2 * level;
      pipeline.adjust(0, on ? { basic: { sharpen: 30, clarity: 30 } } : undefined, 0);
    };
    const draw = async () => {
      const rgb = await shoot(renderer, pipeline, camera);
      return { rgb, textures: memory.textures, bytes: memory.texturesSize };
    };
    wake(true);
    const full = await draw();
    wake(false);
    const quiet = await draw();
    const { programs } = memory;
    wake(true);
    const again = await draw();
    const compiled = memory.programs - programs;
    pipeline.setSize(W * 2, H * 2);
    await draw();
    const large = await draw();
    pipeline.setSize(W, H);
    await draw();
    const back = await draw();
    pipeline.dispose();
    pipeline.dispose();
    await renderer.settled();
    const left = memory.textures - before;
    const borrowed = [skin, dirt, solar].map(({ freed }) => freed);
    empty(scene);
    return { full, quiet, again, compiled, large, back, left, borrowed };
  },

  async shadowPasses() {
    const renderer = await bed;
    const { scene, key } = litRoom();
    const still = new THREE.SpotLight(0xffffff, 1);
    still.position.set(0, 4, 2);
    still.castShadow = true;
    still.shadow.autoUpdate = false;
    still.shadow.needsUpdate = true;
    scene.add(still, still.target);
    const drawn = { key: 0, still: 0 };
    for (const [name, light] of Object.entries({ key, still })) {
      const { shadow } = light;
      const { updateMatrices } = shadow;
      shadow.updateMatrices = function (...args: [THREE.Light]) {
        drawn[name as keyof typeof drawn]++;
        return updateMatrices.apply(this, args as never);
      };
    }
    const pipeline = await createPostPipeline(renderer, scene, camera, {
      ao: false,
      smaa: false,
      dither: 0,
    });
    const mirror = new THREE.RenderTarget(64, 64);
    const reflect: PostPreRenderHook = (into, from, view) => {
      const target = into.getRenderTarget();
      into.setRenderTarget(mirror);
      into.render(from, view);
      into.setRenderTarget(target);
    };
    const frame = async (hooks: PostPreRenderHook[], beforeRender?: PostPreRenderHook) => {
      const remove = hooks.map((hook) => pipeline.addPreRender(hook));
      const start = { ...drawn };
      const rgb = await shoot(renderer, pipeline, camera, { beforeRender });
      for (const off of remove) off();
      return { key: drawn.key - start.key, still: drawn.still - start.still, rgb };
    };
    const first = await frame([]);
    const plain = await frame([]);
    const hooked = await frame([reflect, reflect], reflect);
    const failed = await frame([], () => {
      throw new Error("no mirror");
    }).catch((error: Error) => error.message);
    const kept = [key.shadow.autoUpdate, still.shadow.autoUpdate, scene.matrixWorldAutoUpdate];
    const after = await frame([]);
    pipeline.dispose();
    mirror.dispose();
    empty(scene);
    return { first, plain, hooked, failed, kept, after };
  },

  async contactBakeThatFails() {
    const renderer = await bed;
    const scene = new THREE.Scene();
    const glass = new THREE.Mesh(
      new THREE.BoxGeometry(),
      new THREE.MeshStandardMaterial({ name: "glass_pane" }),
    );
    const own = new THREE.MeshBasicNodeMaterial();
    own.colorNode = uniform(new THREE.Color(1, 1, 1));
    scene.add(glass);
    scene.overrideMaterial = own;
    const target = renderer.getRenderTarget();
    const before = renderer.info.memory.textures;
    const render = renderer.render.bind(renderer);
    let calls = 0;
    renderer.render = ((...args: Parameters<typeof render>) => {
      if (++calls === 2) throw new Error("the second drawing fails");
      return render(...args);
    }) as typeof renderer.render;
    let message = "";
    try {
      bakeContactShade(renderer, scene, [
        { name: "floor", parent: scene, at: [0, 0, 0], w: 2, d: 2, reach: 0.5, px: 32 },
      ]);
    } catch (error) {
      message = (error as Error).message;
    } finally {
      renderer.render = render;
    }
    await renderer.settled();
    const result = {
      message,
      calls,
      override: scene.overrideMaterial === own,
      visible: glass.visible,
      target: renderer.getRenderTarget() === target,
      left: renderer.info.memory.textures - before,
      films: scene.children.length - 1,
    };
    scene.overrideMaterial = null;
    own.dispose();
    empty(scene);
    return result;
  },
});
