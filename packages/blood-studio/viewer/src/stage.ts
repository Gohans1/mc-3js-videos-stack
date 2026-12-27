
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

import { ContactShadow } from "./contact-shadow";
import { fitDistance } from "./framing";
import { LOOK } from "./look";
import type { Choice, Theme, ViewerStats } from "./messages";
import type { Capture } from "./session";

/** The lamps of the scene; the vectors point from the scene to the light. */
export interface SkyLight {
  readonly keyDir: THREE.Vector3;
  readonly keyColor: THREE.Color;
  readonly keyIntensity: number;
  readonly rimDir: THREE.Vector3;
  readonly rimColor: THREE.Color;
  readonly rimIntensity: number;
  readonly hemiSky: THREE.Color;
  readonly hemiGround: THREE.Color;
  readonly hemiIntensity: number;
}

export interface StageView {
  tick?(seconds: number): boolean;
  render?(renderer: THREE.WebGLRenderer, scene: THREE.Scene, width: number, height: number): void;
}

export const ANGLES: readonly (Choice & { from: readonly [number, number, number] })[] = [
  { id: "three-quarter", label: "3/4", from: [0.62, 0.2, 0.76] },
  { id: "front", label: "Front", from: [0, 0.08, 1] },
  { id: "side", label: "Side", from: [1, 0.08, 0] },
  { id: "back", label: "Back", from: [0, 0.12, -1] },
  { id: "top", label: "Top", from: [0, 1, 0.02] },
];

export const angleDirection = (id: string) =>
  new THREE.Vector3(...(ANGLES.find((a) => a.id === id) ?? ANGLES[0]!).from).normalize();

const BACKGROUND: Record<Theme, string> = { dark: LOOK.backdrop, light: LOOK.light.backdrop };
const FOV = 30;
const ENVIRONMENT_INTENSITY = 0.75;
const KEY_FROM = new THREE.Vector3(-0.9, 1.5, 1.1);
const RIM_FROM = new THREE.Vector3(1.1, 0.7, -1.4);
/** How far a lamp stands from what it lights, in radiuses of that. */
const KEY_REACH = KEY_FROM.length() * 2;
const RIM_REACH = RIM_FROM.length() * 2;
const STUDIO_LIGHT: SkyLight = {
  keyDir: KEY_FROM.normalize(),
  keyColor: new THREE.Color(0xfff4e8),
  keyIntensity: 2.1,
  rimDir: RIM_FROM.normalize(),
  rimColor: new THREE.Color(0xdfe8ff),
  rimIntensity: 1.2,
  hemiSky: new THREE.Color(0xffffff),
  hemiGround: new THREE.Color(0x000000),
  hemiIntensity: 0,
};
const SCALES = [1, 0.8, 0.65, 0.5];
const SLOW_FRAME_MS = 24;

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.01, 200);
  readonly controls: OrbitControls;
  readonly content = new THREE.Group();
  private readonly key = new THREE.DirectionalLight();
  private readonly rim = new THREE.DirectionalLight();
  private readonly hemisphere = new THREE.HemisphereLight();
  private light = STUDIO_LIGHT;
  private readonly lit = new THREE.Box3();
  private relight: (() => void) | null = null;
  /** Moves the camera instead of the orbit controls, and says whether it still moves. */
  drive: ((seconds: number) => boolean) | null = null;
  private readonly contact: ContactShadow;
  private studio: THREE.WebGLRenderTarget | null = null;
  private equirect: THREE.Texture | null = null;
  private equirectTarget: THREE.WebGLRenderTarget | null = null;
  private view: StageView | null = null;
  private theme: Theme = "dark";
  private readonly coarse = window.matchMedia("(pointer: coarse)").matches;
  private readonly observer: ResizeObserver;
  private width = 1;
  private height = 1;
  private frameRequest = 0;
  private lastFrameMs = 0;
  private interval = 16;
  private slowFrames = 0;
  private scaleStep = 0;
  private active = true;
  private lost = false;
  private floorShown = true;
  private shadowDirty = true;
  private frames = 0;

  constructor(
    private readonly host: HTMLElement,
    private readonly hooks: { lost(): void; restored(): void },
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    const canvas = this.renderer.domElement;
    canvas.style.cssText = "display:block;width:100%;height:100%;touch-action:none;outline:none";
    canvas.addEventListener("webglcontextlost", this.onLost);
    canvas.addEventListener("webglcontextrestored", this.onRestored);
    host.append(canvas);

    this.contact = new ContactShadow(this.coarse ? 256 : 512);
    this.useLight(STUDIO_LIGHT);
    this.key.castShadow = true;
    this.key.shadow.mapSize.setScalar(this.coarse ? 1024 : 2048);
    this.key.shadow.radius = 3;
    this.scene.add(this.key, this.key.target, this.rim, this.rim.target, this.hemisphere, this.content, this.contact.group);
    this.buildStudio();

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.addEventListener("change", this.invalidate);

    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.resize();
  }

  private buildStudio() {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.studio?.dispose();
    this.studio = pmrem.fromScene(room, 0.04);
    room.dispose();
    this.equirectTarget?.dispose();
    this.equirectTarget = this.equirect ? pmrem.fromEquirectangular(this.equirect) : null;
    pmrem.dispose();
    this.scene.environment = (this.equirectTarget ?? this.studio).texture;
    this.shadowDirty = true;
  }

  reset() {
    this.view = null;
    this.content.clear();
    this.setEnvironment(null);
    this.scene.environmentIntensity = ENVIRONMENT_INTENSITY;
    this.scene.environmentRotation.set(0, 0, 0);
    this.scene.backgroundRotation.set(0, 0, 0);
    this.scene.backgroundBlurriness = 0;
    this.scene.overrideMaterial = null;
    this.scene.fog = null;
    this.renderer.toneMappingExposure = 1;
    this.setFloor(true);
    this.setLights(true);
    this.setTheme(this.theme);
    this.controls.enabled = true;
    this.controls.autoRotate = false;
    this.scaleStep = 0;
    this.shadowDirty = true;
    this.invalidate();
  }

  setView(view: StageView) {
    this.view = view;
    this.shadowDirty = true;
    this.invalidate();
  }

  async compile() {
    if (!this.lost) await this.renderer.compileAsync(this.scene, this.camera);
  }

  setTheme(theme: Theme) {
    this.theme = theme;
    this.contact.setTheme(theme);
    if (!this.equirect) this.scene.background = new THREE.Color(BACKGROUND[theme]);
    this.invalidate();
  }

  setEnvironment(equirect: THREE.Texture | null) {
    if (equirect === this.equirect) return;
    this.equirect = equirect;
    this.equirectTarget?.dispose();
    this.equirectTarget = null;
    if (equirect) {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this.equirectTarget = pmrem.fromEquirectangular(equirect);
      pmrem.dispose();
      this.scene.background = equirect;
    } else this.scene.background = new THREE.Color(BACKGROUND[this.theme]);
    this.scene.environment = (this.equirectTarget ?? this.studio!).texture;
    this.invalidate();
  }

  /** The lamps of a sky, whose owner sets the surroundings and rebuilds them with `again` when the graphics card came back; `null` is the studio again. */
  lightWith(sky: SkyLight | null, again: (() => void) | null = null) {
    this.relight = again;
    this.useLight(sky ?? STUDIO_LIGHT);
    if (!sky) {
      this.scene.environment = (this.equirectTarget ?? this.studio!).texture;
      this.scene.environmentIntensity = ENVIRONMENT_INTENSITY;
    }
    if (!this.lit.isEmpty()) this.placeLights();
    this.invalidateShadow();
  }

  private useLight(light: SkyLight) {
    this.light = light;
    this.key.color.copy(light.keyColor);
    this.key.intensity = light.keyIntensity;
    this.rim.color.copy(light.rimColor);
    this.rim.intensity = light.rimIntensity;
    this.hemisphere.color.copy(light.hemiSky);
    this.hemisphere.groundColor.copy(light.hemiGround);
    this.hemisphere.intensity = light.hemiIntensity;
  }

  setFloor(shown: boolean) {
    this.floorShown = shown;
    this.contact.group.visible = shown;
    this.shadowDirty = true;
  }

  setLights(shown: boolean) {
    this.key.visible = this.rim.visible = shown;
    this.shadowDirty = true;
  }

  invalidateShadow = () => {
    this.shadowDirty = true;
    this.invalidate();
  };

  invalidate = () => {
    if (this.frameRequest === 0 && this.active && !this.lost)
      this.frameRequest = requestAnimationFrame(this.frame);
  };

  setActive(active: boolean) {
    this.active = active;
    if (active) this.invalidate();
    else {
      cancelAnimationFrame(this.frameRequest);
      this.frameRequest = 0;
      this.lastFrameMs = 0;
    }
  }

  frameBox(box: THREE.Box3, direction: THREE.Vector3) {
    const center = box.getCenter(new THREE.Vector3());
    const radius = box.getSize(new THREE.Vector3()).length() / 2 || 1;
    const distance = fitDistance(box, direction, FOV, this.camera.aspect);
    this.camera.position.copy(center).addScaledVector(direction, distance);
    this.camera.near = Math.max(distance / 200, 0.001);
    this.camera.far = distance * 20 + radius * 20;
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(center);
    this.controls.minDistance = radius * 0.15;
    this.controls.maxDistance = distance * 5;
    this.controls.update();
    this.fitLights(box);
  }

  follow(offset: THREE.Vector3) {
    for (const object of [this.camera, this.contact.group, this.key, this.key.target, this.rim, this.rim.target])
      object.position.add(offset);
    this.controls.target.add(offset);
    this.lit.translate(offset);
  }

  placeFloorShadow(box: THREE.Box3) {
    this.contact.place(box);
    this.invalidateShadow();
  }

  fitLights(box: THREE.Box3) {
    this.contact.place(box);
    this.lit.copy(box);
    this.placeLights();
    this.invalidateShadow();
  }

  private placeLights() {
    const center = this.lit.getCenter(new THREE.Vector3());
    const radius = this.lit.getSize(new THREE.Vector3()).length() / 2 || 1;
    this.key.target.position.copy(center);
    this.key.position.copy(center).addScaledVector(this.light.keyDir, radius * KEY_REACH);
    this.rim.target.position.copy(center);
    this.rim.position.copy(center).addScaledVector(this.light.rimDir, radius * RIM_REACH);
    const shadow = this.key.shadow;
    shadow.camera.left = shadow.camera.bottom = -radius * 1.2;
    shadow.camera.right = shadow.camera.top = radius * 1.2;
    shadow.camera.near = radius * 0.5;
    shadow.camera.far = radius * 8;
    shadow.camera.updateProjectionMatrix();
    shadow.bias = -0.0002;
    shadow.normalBias = radius * 0.004;
  }

  private pixelRatio() {
    const budget = this.coarse ? 1.6e6 : 4e6;
    const base = Math.min(window.devicePixelRatio, 2, Math.sqrt(budget / (this.width * this.height)));
    return Math.max(0.5, base * SCALES[this.scaleStep]!);
  }

  private resize() {
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    this.width = width;
    this.height = height;
    this.renderer.setPixelRatio(this.pixelRatio());
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.draw();
  }

  private rescale(step: number) {
    this.scaleStep = step;
    this.renderer.setPixelRatio(this.pixelRatio());
    this.renderer.setSize(this.width, this.height, false);
  }

  private draw() {
    if (!this.active || this.lost) return;
    if (this.shadowDirty) {
      this.shadowDirty = false;
      if (this.floorShown) this.contact.render(this.renderer, this.scene);
      this.renderer.shadowMap.needsUpdate = true;
    }
    if (this.view?.render) this.view.render(this.renderer, this.scene, this.width, this.height);
    else this.renderer.render(this.scene, this.camera);
    this.frames++;
  }

  private readonly frame = (now: number) => {
    this.frameRequest = 0;
    const elapsed = this.lastFrameMs ? now - this.lastFrameMs : 0;
    this.lastFrameMs = now;
    const seconds = Math.min(0.1, elapsed / 1000);
    const animating = this.view?.tick?.(seconds) ?? false;
    const moving = this.drive ? this.drive(seconds || 1 / 60) : this.controls.enabled && !this.view?.render && this.controls.update();
    this.adapt(elapsed);
    this.draw();
    if (animating || moving) this.invalidate();
    else {
      this.lastFrameMs = 0;
      this.slowFrames = 0;
      if (this.scaleStep > 0) {
        this.rescale(0);
        this.draw();
      }
    }
  };

  private adapt(elapsed: number) {
    if (!elapsed) return;
    this.interval += (Math.min(elapsed, 100) - this.interval) * 0.1;
    this.slowFrames = this.interval > SLOW_FRAME_MS ? this.slowFrames + 1 : 0;
    if (this.slowFrames > 30 && this.scaleStep < SCALES.length - 1) {
      this.slowFrames = 0;
      this.rescale(this.scaleStep + 1);
    }
  }

  capture(): Capture {
    if (this.lost) throw new Error("the graphics context is lost");
    this.draw();
    const canvas = this.renderer.domElement;
    return { dataUrl: canvas.toDataURL("image/png"), width: canvas.width, height: canvas.height };
  }

  stats(): ViewerStats {
    const { memory, programs } = this.renderer.info;
    return {
      geometries: memory.geometries,
      textures: memory.textures,
      programs: programs?.length ?? 0,
      contexts: 1,
      frames: this.frames,
      pixelRatio: this.renderer.getPixelRatio(),
    };
  }

  private readonly onLost = (event: Event) => {
    event.preventDefault();
    this.lost = true;
    cancelAnimationFrame(this.frameRequest);
    this.frameRequest = 0;
    this.hooks.lost();
  };

  private readonly onRestored = () => {
    this.lost = false;
    this.studio = null;
    this.equirectTarget = null;
    this.buildStudio();
    this.relight?.();
    this.hooks.restored();
    this.invalidate();
  };

  release() {
    cancelAnimationFrame(this.frameRequest);
    this.active = false;
    this.observer.disconnect();
    this.controls.dispose();
    const canvas = this.renderer.domElement;
    canvas.removeEventListener("webglcontextlost", this.onLost);
    canvas.removeEventListener("webglcontextrestored", this.onRestored);
    this.contact.dispose();
    this.key.shadow.dispose();
    this.studio?.dispose();
    this.equirectTarget?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    canvas.remove();
  }
}
