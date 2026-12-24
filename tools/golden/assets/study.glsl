#version 300 es
precision highp float;
uniform vec2 uResolution;
uniform float uTime;
out vec4 color;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}

// A stone ball with moss, lit from the upper left.
void main() {
  vec2 p = (gl_FragCoord.xy * 2.0 - uResolution) / uResolution.y;
  vec3 wall = mix(vec3(0.10, 0.12, 0.16), vec3(0.34, 0.38, 0.44), 0.5 + 0.5 * p.y);
  float r2 = dot(p, p);
  if (r2 > 0.64) { color = vec4(wall, 1.0); return; }
  vec3 n = vec3(p, sqrt(0.64 - r2)) / 0.8;
  float grain = noise(n.xy * 9.0 + uTime * 0.2) * 0.6 + noise(n.xy * 27.0) * 0.4;
  vec3 stone = mix(vec3(0.42, 0.38, 0.33), vec3(0.22, 0.36, 0.14), smoothstep(0.45, 0.65, grain) * smoothstep(-0.2, 0.5, n.y));
  float light = max(dot(normalize(n + (grain - 0.5) * 0.3), normalize(vec3(-0.6, 0.7, 0.5))), 0.0);
  color = vec4(pow(stone * (0.12 + light * 1.6), vec3(1.0 / 2.2)), 1.0);
}
