import { Clock } from "../clock";
import type { Control } from "../messages";
import { type Opener, type ViewCommand, ViewerError } from "../session";
import { download, range, unknownControl } from "./common";

const VERTEX = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0., 1.); }`;
const LOOP_SECONDS = 3;
const POSTER_SECONDS = 1.2;
const PIXELS = 480_000;

const CHOICES: { id: string; label: string; options: string[] }[] = [
  { id: "uLightMode", label: "Light", options: ["Studio", "Neutral", "Grazing", "Backlit"] },
  { id: "uLightPreset", label: "Light", options: ["Hero", "Front", "Grazing", "Backlit"] },
  { id: "uCamMode", label: "Camera", options: ["Hero", "Macro"] },
];
const VIEWS = { sculpt: ["Hero", "Grazing", "Cutaway", "Close"], other: ["Hero", "Close", "Reverse"] };
const RANGES: { id: string; label: string; min: number }[] = [
  { id: "uOpen", label: "Open", min: 0 },
  { id: "uDilation", label: "Pupil", min: 0 },
  { id: "uPressure", label: "Pressure", min: -1 },
];

type Value = number | number[];
type Uniform = { type: number; location: WebGLUniformLocation };

const FIBRE_CAMERAS: Record<string, [eye: number[], target: number[], fov: number, glow: number]> = {
  "fibres/01": [[0, 0.18, 2.55], [0, 0.12, 0], 35, 0.65],
  "fibres/02": [[0.15, 0.1, 2.35], [0, 0, 0], 36, 0.4],
  "fibres/03": [[0.25, 0.32, 2.45], [0, 0, 0], 36, 0.85],
  "fibres/04": [[0.1, 0.42, 2.25], [0, 0, 0], 34, 0.5],
  "fibres/05": [[0.2, 0.22, 2.45], [0.05, 0, 0], 35, 1.15],
  "fibres/06": [[0.15, 0.25, 2.3], [0, 0, 0], 35, 0.35],
  "fibres/07": [[0.3, 1.05, 3.45], [0.08, 0, 0], 35, 0.3],
  "fibres/08": [[0.15, 0.25, 2.55], [0, 0.1, 0], 35, 0.45],
  "fibres/09": [[0.22, 0.28, 2.4], [0.05, 0, 0], 35, 0.35],
  "fibres/10": [[0, 1.05, 2.45], [0, -0.08, 0], 36, 0.9],
};

function startValues(uid: string): Record<string, Value> {
  const values: Record<string, Value> = { uLoop: 1 };
  if (uid.startsWith("shader:fur/")) values.uBgColor = [-1, -1, -1];
  const camera = FIBRE_CAMERAS[uid.replace("shader:", "")];
  if (camera) Object.assign(values, { uCamPos: camera[0], uCamTarget: camera[1], uCamFov: camera[2], uLightMask: 7, uInternalLight: camera[3] });
  return values;
}

async function link(gl: WebGL2RenderingContext, source: string, signal: AbortSignal): Promise<Map<string, Uniform>> {
  const parallel = gl.getExtension("KHR_parallel_shader_compile");
  const program = gl.createProgram()!;
  const shaders = ([[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, source]] as const).map(([type, text]) => {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    return shader;
  });
  gl.linkProgram(program);
  while (parallel && !gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR)) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    signal.throwIfAborted();
  }
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = shaders.map((shader) => gl.getShaderInfoLog(shader)).find(Boolean) ?? gl.getProgramInfoLog(program);
    throw new ViewerError("This shader has a mistake in its code, so it cannot be drawn.", { cause: log });
  }
  gl.useProgram(program);
  const uniforms = new Map<string, Uniform>();
  for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
    const { name, type } = gl.getActiveUniform(program, i)!;
    uniforms.set(name, { type, location: gl.getUniformLocation(program, name)! });
  }
  return uniforms;
}

export const open: Opener = async (context) => {
  const { host } = context.surface;
  const source = new TextDecoder().decode(await download(context, "model"));
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "display:block;width:100%;height:100%;object-fit:contain";
  const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true, powerPreference: "high-performance" });
  if (!gl) throw new ViewerError("This computer could not start 3D graphics.\nClose other heavy programs and open the item again.");
  const release = () => {
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    canvas.remove();
  };
  let uniforms: Map<string, Uniform>;
  try {
    uniforms = await link(gl, source, context.signal);
  } catch (error) {
    release();
    throw error;
  }
  host.append(canvas);

  const values = startValues(context.record.uid);
  const views = VIEWS[context.record.uid.startsWith("shader:sculpt/") ? "sculpt" : "other"];
  const choices = [...CHOICES, { id: "uView", label: "Camera", options: views }];
  const clock = new Clock(uniforms.has("uTime") ? LOOP_SECONDS : 0, context.options.autoplay !== false);
  clock.time = Math.min(POSTER_SECONDS, clock.duration);
  let active = true;
  let request = 0;
  let last = 0;
  let fence: WebGLSync | null = null;

  const draw = () => {
    const shape = host.clientWidth / Math.max(1, host.clientHeight);
    const height = Math.round(Math.min(host.clientHeight, Math.sqrt(PIXELS / shape)));
    const width = Math.round(height * shape);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
    }
    for (const [id, value] of Object.entries({ ...values, uTime: clock.time, uResolution: [width, height] })) {
      const uniform = uniforms.get(id);
      if (!uniform) continue;
      if (uniform.type === gl.FLOAT_VEC2) gl.uniform2fv(uniform.location, value as number[]);
      else if (uniform.type === gl.FLOAT_VEC3) gl.uniform3fv(uniform.location, value as number[]);
      else if (uniform.type === gl.FLOAT) gl.uniform1f(uniform.location, value as number);
      else gl.uniform1i(uniform.location, value as number);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  const invalidate = () => {
    if (request === 0 && active) request = requestAnimationFrame(frame);
  };
  const frame = (now: number) => {
    request = 0;
    if (fence && gl.getSyncParameter(fence, gl.SYNC_STATUS) !== gl.SIGNALED) return invalidate();
    if (fence) gl.deleteSync(fence);
    if (clock.advance(last ? Math.min(0.1, (now - last) / 1000) : 0)) context.changed();
    last = clock.playing ? now : 0;
    draw();
    fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    context.ticked(clock.time, clock.playing);
    if (clock.playing) invalidate();
  };
  const observer = new ResizeObserver(invalidate);
  observer.observe(host);
  draw();
  invalidate();

  return {
    snapshot() {
      const controls: Control[] = choices.filter(({ id }) => uniforms.has(id)).map(({ id, label, options }) => ({
        type: "choice",
        id,
        label,
        value: String(values[id] ?? 0),
        options: options.map((text, i) => ({ id: String(i), label: text })),
      }));
      for (const { id, label, min } of RANGES) if (uniforms.has(id)) controls.push(range(id, label, Number(values[id] ?? 0), min, 1, 0.01));
      return { ...clock.playback(), angle: "", angles: [], controls, facts: [{ key: "lines", value: String(source.split("\n").length) }] };
    },
    command(command: ViewCommand) {
      if (command.type === "set") {
        if (![...choices, ...RANGES].some(({ id }) => id === command.id && uniforms.has(id))) unknownControl(command.id);
        values[command.id] = Number(command.value);
      } else clock.apply(command);
      invalidate();
    },
    setTheme: () => {},
    setActive(next) {
      active = next;
      last = 0;
      if (next) return invalidate();
      cancelAnimationFrame(request);
      request = 0;
    },
    capture() {
      draw();
      return { dataUrl: canvas.toDataURL("image/png"), width: canvas.width, height: canvas.height };
    },
    dispose() {
      cancelAnimationFrame(request);
      active = false;
      observer.disconnect();
      release();
    },
  };
};
