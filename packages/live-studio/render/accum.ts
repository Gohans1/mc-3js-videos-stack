const VERT = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0., 1.); }`;
const ADD_PINGPONG = `#version 300 es
precision highp float;
uniform sampler2D sum, pic;
out vec4 o;
float dec(float c) { return c <= .04045 ? c / 12.92 : pow((c + .055) / 1.055, 2.4); }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 c = texelFetch(pic, p, 0).rgb;
  o = texelFetch(sum, p, 0) + vec4(dec(c.r), dec(c.g), dec(c.b), 1.);
}`;
const ADD_BLEND = `#version 300 es
precision highp float;
uniform sampler2D pic;
out vec4 o;
float dec(float c) { return c <= .04045 ? c / 12.92 : pow((c + .055) / 1.055, 2.4); }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 c = texelFetch(pic, p, 0).rgb;
  o = vec4(dec(c.r), dec(c.g), dec(c.b), 1.);
}`;
const RESOLVE = `#version 300 es
precision highp float;
uniform sampler2D sum;
out vec4 o;
float enc(float c) { return c <= .0031308 ? 12.92 * c : 1.055 * pow(c, 1. / 2.4) - .055; }
void main() {
  vec2 fc = gl_FragCoord.xy;
  vec4 s = texelFetch(sum, ivec2(fc), 0);
  vec3 c = clamp(s.rgb / max(s.a, 1.), 0., 1.);
  vec3 rgb = vec3(enc(c.r), enc(c.g), enc(c.b));
  float u1 = fract(52.9829189 * fract(dot(fc, vec2(0.06711056, 0.00583715))));
  float u2 = fract(52.9829189 * fract(dot(fc + vec2(17.0, 29.0), vec2(0.00583715, 0.06711056))));
  float lum = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  float gate = smoothstep(0.0, 0.015, lum) * (1.0 - smoothstep(0.985, 1.0, lum));
  o = vec4(clamp(rgb + (u1 + u2 - 1.0) * (0.49 / 255.0) * gate, 0.0, 1.0), 1.);
}`;

export const makeAccumulator = (
  w: number,
  h: number,
  shared?: WebGL2RenderingContext,
  after: () => void = () => {},
) => {
  const canvas = shared ? null : document.createElement("canvas");
  if (canvas) {
    canvas.width = w;
    canvas.height = h;
  }
  const gl =
    shared ??
    canvas!.getContext("webgl2", {
      antialias: false,
      depth: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
    });
  const releaseOwnedContext = () => {
    if (!canvas) return;
    try {
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {}
    canvas.width = 0;
    canvas.height = 0;
  };
  const createdTextures: WebGLTexture[] = [];
  const createdFramebuffers: WebGLFramebuffer[] = [];
  const createdPrograms: WebGLProgram[] = [];
  let add: { p: WebGLProgram; locs: (WebGLUniformLocation | null)[] };
  let resolve: { p: WebGLProgram; locs: (WebGLUniformLocation | null)[] };
  let pic: { t: WebGLTexture; fb: WebGLFramebuffer };
  let sums: { t: WebGLTexture; fb: WebGLFramebuffer }[];
  let useFloatBlend = false;
  try {
    if (!gl?.getExtension("EXT_color_buffer_float"))
      throw new Error(
        "motion blur (--samples over 1) needs WebGL2 float render targets in this Chrome",
      );
    useFloatBlend = Boolean(gl.getExtension("EXT_float_blend"));
    const program = (frag: string, uniformNames: string[]) => {
      const p = gl.createProgram()!;
      createdPrograms.push(p);
      for (const [type, src] of [
        [gl.VERTEX_SHADER, VERT],
        [gl.FRAGMENT_SHADER, frag],
      ] as const) {
        const s = gl.createShader(type)!;
        try {
          gl.shaderSource(s, src);
          gl.compileShader(s);
          if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)!);
          gl.attachShader(p, s);
        } finally {
          gl.deleteShader(s);
        }
      }
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)!);
      const locs = uniformNames.map((name) => gl.getUniformLocation(p, name));
      return { p, locs };
    };
    add = useFloatBlend ? program(ADD_BLEND, ["pic"]) : program(ADD_PINGPONG, ["sum", "pic"]);
    resolve = program(RESOLVE, ["sum"]);
    const target = (format: number) => {
      const t = gl.createTexture()!;
      createdTextures.push(t);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, 1, format, w, h);
      // a float32 texture left on the default (linear) filter is incomplete, and reads as black
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      const fb = gl.createFramebuffer()!;
      createdFramebuffers.push(fb);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      return { t, fb };
    };
    pic = target(gl.RGBA8);
    // EXT_float_blend accumulates into one RGBA32F target (ONE+ONE); fall back to ping-pong otherwise
    sums = useFloatBlend ? [target(gl.RGBA32F)] : [target(gl.RGBA32F), target(gl.RGBA32F)];
    after();
  } catch (err) {
    if (gl) {
      for (const t of createdTextures) gl.deleteTexture(t);
      for (const fb of createdFramebuffers) gl.deleteFramebuffer(fb);
      for (const p of createdPrograms) gl.deleteProgram(p);
    }
    releaseOwnedContext();
    if (shared) {
      try {
        after();
      } catch {}
    }
    throw err;
  }
  let cur = 0;
  let disposed = false;
  const ready = (
    prog: { p: WebGLProgram; locs: (WebGLUniformLocation | null)[] },
    t0: WebGLTexture,
    t1?: WebGLTexture,
  ) => {
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.CULL_FACE);
    gl.colorMask(true, true, true, true);
    gl.bindVertexArray(null);
    gl.viewport(0, 0, w, h);
    gl.useProgram(prog.p);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t0);
    gl.uniform1i(prog.locs[0], 0);
    if (t1 !== undefined) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, t1);
      gl.uniform1i(prog.locs[1], 1);
    }
  };
  return {
    mode: (useFloatBlend ? "float-blend" : "ping-pong") as "float-blend" | "ping-pong",
    targetCount: sums.length,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const { t, fb } of [pic, ...sums]) {
        gl.deleteTexture(t);
        gl.deleteFramebuffer(fb);
      }
      gl.deleteProgram(add.p);
      gl.deleteProgram(resolve.p);
      releaseOwnedContext();
      after();
    },
    reset() {
      gl.bindFramebuffer(gl.FRAMEBUFFER, sums[cur]!.fb);
      gl.colorMask(true, true, true, true);
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.BLEND);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      after();
    },
    // texel rows count from the bottom, as gl_FragCoord does: the canvas's picture is drawn that way, a copied one flipped
    add(source?: TexImageSource) {
      if (shared) {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, pic.fb);
        gl.disable(gl.SCISSOR_TEST);
        gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      } else {
        gl.bindTexture(gl.TEXTURE_2D, pic.t);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, source!);
      }
      if (useFloatBlend) {
        ready(add, pic.t);
        gl.enable(gl.BLEND);
        gl.blendEquation(gl.FUNC_ADD);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.bindFramebuffer(gl.FRAMEBUFFER, sums[0]!.fb);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.disable(gl.BLEND);
      } else {
        ready(add, sums[cur]!.t, pic.t);
        cur ^= 1;
        gl.bindFramebuffer(gl.FRAMEBUFFER, sums[cur]!.fb);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      after();
    },
    resolve() {
      ready(resolve, sums[cur]!.t);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      after();
      return gl.canvas as HTMLCanvasElement;
    },
  };
};
