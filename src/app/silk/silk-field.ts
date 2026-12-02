import type { DitherPaletteColors, SilkFieldSettings, StreakSettings } from "../dither-types";

export type SilkFrameRequest = {
  /** Output pixel width of the final image. */
  width: number;
  /** Output pixel height of the final image. */
  height: number;
  silk: SilkFieldSettings;
  streaks: StreakSettings;
  /** Five hex colours, darkest first. */
  palette: DitherPaletteColors;
  /** Animation time; the field drifts by silk.drift * time. */
  timeSeconds: number;
};

export type SilkFrame = {
  /** 2D canvas, smooth coloured silk field (palette gradient map), opaque. */
  source: HTMLCanvasElement;
  /** 2D canvas, transparent, rainbow streak lines; null when streaks.amount === 0. */
  streaks: HTMLCanvasElement | null;
};

const SOURCE_MAX_SIDE = 1536;
const STREAK_MAX_SIDE = 4096;
/** Noise-domain units per unit of motion phase: calm flow, folds travel over ~5-10 s at drift 100. */
const PHASE_TO_FIELD = 0.045;

function capSize(width: number, height: number, maxSide: number) {
  const w = Number.isFinite(width) && width > 0 ? width : 1;
  const h = Number.isFinite(height) && height > 0 ? height : 1;
  const scale = Math.min(1, maxSide / Math.max(w, h));
  return {
    height: Math.max(1, Math.min(maxSide, Math.round(h * scale))),
    width: Math.max(1, Math.min(maxSide, Math.round(w * scale))),
  };
}

/** Source canvas size: long side capped at 1536, aspect kept. */
export function getSilkSourceSize(width: number, height: number): { width: number; height: number } {
  return capSize(width, height, SOURCE_MAX_SIDE);
}

/** Streak layer size: long side capped at 4096, aspect kept. */
export function getStreakLayerSize(width: number, height: number): { width: number; height: number } {
  return capSize(width, height, STREAK_MAX_SIDE);
}

export function isSilkAnimated(silk: SilkFieldSettings): boolean {
  return Number.isFinite(silk.drift) && silk.drift > 0;
}

// ---------------------------------------------------------------------------
// Shaders
// ---------------------------------------------------------------------------

const VERTEX_SHADER = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

/** Shared field code: integer-hash gradient noise, fbm, iq-style domain warp. */
const FIELD_GLSL = `#version 300 es
precision highp float;
precision highp int;

uniform vec2 uRes;
uniform vec2 uSeedA;
uniform vec2 uSeedB;
uniform vec2 uSeedC;
uniform vec2 uSeedD;
uniform vec2 uSeedE;
uniform vec2 uSeedF;
uniform float uTime;
uniform float uFreq;
uniform float uWarp;
uniform float uFolds;
uniform float uSoft;
uniform float uContrast;
uniform float uOctaves;
uniform vec2 uFlow;

out vec4 outColor;

uint hashU(uvec2 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * 1664525u;
  v.y += v.x * 1664525u;
  v ^= v >> 16u;
  v.x += v.y * 1664525u;
  v.y += v.x * 1664525u;
  v ^= v >> 16u;
  return v.x ^ v.y;
}

vec2 gradAt(ivec2 c) {
  float a = float(hashU(uvec2(c)) >> 8u) * (6.28318530718 / 16777216.0);
  return vec2(cos(a), sin(a));
}

// Quintic gradient noise, roughly in [-0.7, 0.7].
float gnoise(vec2 p) {
  vec2 fl = floor(p);
  ivec2 i = ivec2(fl);
  vec2 f = p - fl;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = dot(gradAt(i), f);
  float b = dot(gradAt(i + ivec2(1, 0)), f - vec2(1.0, 0.0));
  float c = dot(gradAt(i + ivec2(0, 1)), f - vec2(0.0, 1.0));
  float d = dot(gradAt(i + ivec2(1, 1)), f - vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

const mat2 OCT_ROT = mat2(0.8, 0.6, -0.6, 0.8);

// fbm normalised to about [-1, 1]; fractional octave count fades the last one in.
float fbm(vec2 p, float octaves) {
  float sum = 0.0;
  float amp = 0.5;
  float norm = 0.0;
  for (int i = 0; i < 7; i++) {
    float fi = float(i);
    float w = clamp(octaves - fi, 0.0, 1.0);
    if (w <= 0.0) break;
    sum += amp * w * gnoise(p);
    norm += amp * w;
    p = OCT_ROT * p * 2.03 + vec2(17.3, -9.1);
    amp *= 0.5;
  }
  return 1.45 * sum / max(norm, 1e-4);
}

// Field point in flow space: rotated so x runs along the folds, stretched along them.
vec2 flowSpace(vec2 p) {
  vec2 q = vec2(dot(p, uFlow), dot(p, vec2(-uFlow.y, uFlow.x)));
  q.x *= 0.36;
  return q * uFreq;
}

// Domain-warped fbm (two warp levels + final). Returns raw value ~[-1,1]; w = final warped coords.
float rawField(vec2 p, out vec2 w) {
  float t = uTime;
  // Folds glide along the flow while the warp layers evolve underneath.
  vec2 q = flowSpace(p) - vec2(0.8 * t, 0.0);
  float wo = min(uOctaves, 4.0);
  vec2 a = vec2(
    fbm(q + uSeedA + vec2(0.0, 0.70 * t), wo),
    fbm(q + uSeedB + vec2(0.55 * t, 0.0), wo));
  vec2 qa = q + uWarp * 1.3 * a;
  vec2 b = vec2(
    fbm(qa + uSeedC + vec2(0.35 * t, -0.25 * t), wo),
    fbm(qa + uSeedD + vec2(-0.30 * t, 0.40 * t), wo));
  w = q + uWarp * 1.7 * b;
  // Very low frequency mass term: big soft dark / bright regions.
  float mass = gnoise(q * vec2(0.8, 1.0) + 0.35 * uWarp * a + uSeedF + vec2(0.2 * t, 0.0));
  return fbm(w + uSeedE, uOctaves) * 0.6 + mass * 1.0;
}

// Height profile: blend fbm toward a sharp-crested ridge profile.
float heightOf(float f) {
  float base = 0.5 + 0.5 * f;
  // Asymmetric ridge: sharp crest where f crosses a level, soft falloff either side.
  float k = mix(0.04, 0.3, uSoft);
  float d = f - 0.15;
  float ridge = 1.0 - sqrt(d * d + k * k) + k;
  ridge = ridge * ridge;
  float sharp = mix(base, ridge * 0.9 + base * 0.25, uFolds);
  return sharp;
}

float heightAt(vec2 p, out vec2 w) {
  return heightOf(rawField(p, w));
}

// Pixel -> field coordinates: centred, y up, normalised by the long side.
vec2 fieldCoord(vec2 fragCoord) {
  vec2 px = vec2(fragCoord.x, uRes.y - fragCoord.y);
  vec2 c = (px - 0.5 * uRes) / max(uRes.x, uRes.y);
  return vec2(c.x, -c.y);
}

// Lit luminance 0..1 for a field point; also returns the warped coords and the ridge light.
float shadeAt(vec2 p, out vec2 w, out float lit) {
  float eps = mix(0.003, 0.02, uSoft) / max(uFreq, 0.5);
  vec2 w1;
  vec2 w2;
  float h0 = heightAt(p, w);
  float hx = heightAt(p + vec2(eps, 0.0), w1);
  float hy = heightAt(p + vec2(0.0, eps), w2);
  vec2 g = vec2(hx - h0, hy - h0) / eps;
  // Normalise slope to the feature frequency so lighting reads the same at any scale.
  float bump = mix(0.07, 0.16, uFolds) / max(uFreq, 0.5);
  vec3 n = normalize(vec3(-g * bump, 1.0));
  // Light rakes in diagonally across the folds (from the upper right at the default angle).
  vec2 lightDir = normalize(vec2(uFlow.y, -uFlow.x) - uFlow * 0.8);
  vec3 L = normalize(vec3(lightDir, 0.55));
  float diff = dot(n, L);
  lit = clamp(diff, 0.0, 1.0);
  float flat0 = dot(vec3(0.0, 0.0, 1.0), L);
  float shade = 0.5 + (diff - flat0) * 0.9;
  float t = mix(h0, shade, 0.35 + 0.35 * uFolds);
  t = mix(t, h0, uSoft * 0.25);
  // Levels: widen the tonal range so big dark masses and creamy highlights both appear.
  t = 0.55 + (t - 0.62) * 1.4;
  // Broad falloff away from the light: one side of the frame sits in a soft shadow mass.
  t += 0.36 * dot(p, lightDir);
  return t;
}

// Contrast: 0 flat, 100 hard bright ridges with deep shadows.
float toneCurve(float t) {
  float c = uContrast;
  t = 0.5 + (t - 0.5) * mix(0.55, 1.9, c);
  // Soft clip instead of a hard clamp so big masses keep a little form at both ends.
  float x = 2.0 * t - 1.0;
  x = x / pow(1.0 + pow(abs(x), 4.0), 0.25);
  t = clamp(0.5 + 0.5 * x * 1.08, 0.0, 1.0);
  float s = t * t * (3.0 - 2.0 * t);
  t = mix(t, s, c);
  // Highlights bloom toward cream at high contrast.
  t += c * 0.18 * smoothstep(0.62, 1.0, t);
  return clamp(t, 0.0, 1.0);
}
`;

const SOURCE_FRAGMENT = `${FIELD_GLSL}
uniform vec3 uPalette[5];

vec3 gradientMap(float t) {
  float x = clamp(t, 0.0, 1.0) * 4.0;
  if (x < 1.0) return mix(uPalette[0], uPalette[1], x);
  if (x < 2.0) return mix(uPalette[1], uPalette[2], x - 1.0);
  if (x < 3.0) return mix(uPalette[2], uPalette[3], x - 2.0);
  return mix(uPalette[3], uPalette[4], x - 3.0);
}

void main() {
  vec2 p = fieldCoord(gl_FragCoord.xy);
  vec2 w;
  float lit;
  float t = toneCurve(shadeAt(p, w, lit));
  outColor = vec4(gradientMap(t), 1.0);
}
`;

const STREAK_FRAGMENT = `${FIELD_GLSL}
uniform float uAmount;
uniform float uDensity;
uniform float uLength;
uniform float uSpread;
uniform float uLineWidth;

float hash1(float n, float salt) {
  uint h = hashU(uvec2(uint(int(n) + 65536), uint(salt * 977.0) + 11u));
  return float(h >> 8u) / 16777216.0;
}

vec3 spectrum(float x) {
  // Red -> violet hue ramp.
  float h = clamp(x, 0.0, 1.0) * 0.78;
  vec3 c = clamp(abs(fract(h + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
  return c;
}

float profile(float d, float halfWidth) {
  float x = d / max(halfWidth, 1e-3);
  return exp(-x * x * 1.6);
}

void main() {
  vec2 p = fieldCoord(gl_FragCoord.xy);
  vec2 w;
  float lit;
  float t = toneCurve(shadeAt(p, w, lit));

  // Lines run along a half-warped flow coordinate: they follow the folds without curling.
  vec2 lw = mix(flowSpace(p) - vec2(0.8 * uTime, 0.0), w, 0.5);
  float lineFreq = mix(10.0, 44.0, uDensity);
  float v = lw.y * lineFreq;
  vec2 gv = vec2(dFdx(v), dFdy(v));
  float unitsPerPx = max(length(gv), 1e-5);
  float id = floor(v);
  float keep = step(hash1(id, 1.0), mix(0.3, 0.95, uDensity));
  float center = 0.5 + (hash1(id, 2.0) - 0.5) * 0.6;
  float dPx = (fract(v) - center) / unitsPerPx;

  // Only keep stretches where the line runs roughly along the flow (no curls / verticals).
  // dFdx/dFdy work in gl_FragCoord space, which is y-up like the field coordinates.
  vec2 perpScreen = vec2(-uFlow.y, uFlow.x);
  float align = abs(dot(gv / unitsPerPx, perpScreen));
  float alignMask = smoothstep(0.75, 0.92, align);

  // Segments along the line.
  float segFreq = mix(11.0, 2.0, uLength);
  float u = lw.x * segFreq + hash1(id, 3.0) * 7.0;
  float segId = floor(u);
  float fu = fract(u);
  float segKeep = step(hash1(id * 31.0 + segId, 4.0), mix(0.45, 0.85, uDensity));
  float duty = mix(0.3, 0.85, uLength);
  float start = hash1(id * 17.0 + segId, 5.0) * (1.0 - duty);
  float s = (fu - start) / duty;
  float fade = smoothstep(0.0, 0.4, s) * smoothstep(1.0, 0.6, s);

  // Concentrate on bright, light-facing ridges.
  float mask = smoothstep(0.25, 0.55, t) * (1.0 - 0.5 * smoothstep(0.9, 1.0, t))
    * (0.5 + 0.5 * smoothstep(0.15, 0.7, lit));

  float strength = uAmount * keep * segKeep * fade * mask * alignMask * (0.6 + 0.4 * hash1(id, 6.0));

  // Dispersion: spectral copies of the line fan out across its width (pastel, like
  // light split by a satin sheen), around a bright white core.
  float hw = uLineWidth * 0.5;
  float spreadPx = uSpread * uLineWidth * 7.0;
  float bandHw = hw * (1.0 + 1.6 * uSpread);
  vec3 col = vec3(0.0);
  for (int k = 0; k < 7; k++) {
    float x = float(k) / 6.0;
    vec3 sc = mix(vec3(1.0), spectrum(x), 0.75);
    col += sc * profile(dPx - (x - 0.5) * spreadPx, bandHw);
  }
  col *= 2.2 / 7.0 * uSpread;
  float core = profile(dPx, hw);
  float glow = profile(dPx, hw * 5.0) * 0.3;
  col += vec3(core * mix(1.2, 0.95, uSpread) + glow);
  col *= strength;
  float a = clamp(max(col.r, max(col.g, col.b)), 0.0, 1.0);
  col = min(col, vec3(a));
  outColor = vec4(col, a);
}
`;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function clamp01(value: number) {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

function parseHexColor(hex: string): [number, number, number] {
  let h = (hex ?? "").trim().replace(/^#/, "");
  if (h.length === 3 || h.length === 4) {
    h = h
      .slice(0, 3)
      .split("")
      .map((ch) => ch + ch)
      .join("");
  }
  const n = Number.parseInt(h.slice(0, 6), 16);
  if (h.length < 6 || Number.isNaN(n)) return [0, 0, 0];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Salt picked so the default seed lands on a reference-like composition (dark lower-left mass). */
const SEED_SALT = 162012;

/** Deterministic seed -> small offsets (kept below 64 to preserve float precision). */
function seedOffsets(seed: number): number[] {
  let state = ((Math.floor(Number.isFinite(seed) ? seed : 1) * 2654435761) ^ SEED_SALT) >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return Array.from({ length: 12 }, () => next() * 64);
}

type ProgramInfo = {
  program: WebGLProgram;
  uniforms: Map<string, WebGLUniformLocation | null>;
};

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("silk-field: createShader failed");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`silk-field: shader compile failed: ${log ?? ""}`);
  }
  return shader;
}

function createProgram(gl: WebGL2RenderingContext, fragment: string): ProgramInfo {
  const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragment);
  const program = gl.createProgram();
  if (!program) throw new Error("silk-field: createProgram failed");
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.bindAttribLocation(program, 0, "aPos");
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    const log = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(`silk-field: program link failed: ${log ?? ""}`);
  }
  return { program, uniforms: new Map() };
}

function uniform(gl: WebGL2RenderingContext, info: ProgramInfo, name: string) {
  if (!info.uniforms.has(name)) info.uniforms.set(name, gl.getUniformLocation(info.program, name));
  return info.uniforms.get(name) ?? null;
}

function ensure2dCanvas(canvas: HTMLCanvasElement | null, width: number, height: number) {
  const target = canvas ?? document.createElement("canvas");
  if (target.width !== width) target.width = width;
  if (target.height !== height) target.height = height;
  return target;
}

// ---------------------------------------------------------------------------
// Renderer
// ---------------------------------------------------------------------------

type GlState = {
  buffer: WebGLBuffer | null;
  gl: WebGL2RenderingContext;
  maxViewport: number;
  source: ProgramInfo;
  streak: ProgramInfo;
  vao: WebGLVertexArrayObject | null;
};

export class SilkFieldRenderer {
  private glCanvas: HTMLCanvasElement | null = null;
  private state: GlState | null = null;
  private contextLost = false;
  private unavailable = false;
  private disposed = false;
  private sourceCanvas: HTMLCanvasElement | null = null;
  private streakCanvas: HTMLCanvasElement | null = null;

  private readonly onLost = (event: Event) => {
    event.preventDefault();
    this.contextLost = true;
    this.state = null;
  };

  private readonly onRestored = () => {
    this.contextLost = false;
    this.state = null; // re-created lazily on next render
  };

  render(request: SilkFrameRequest): SilkFrame | null {
    try {
      return this.renderUnsafe(request);
    } catch {
      return null;
    }
  }

  dispose(): void {
    this.disposed = true;
    const state = this.state;
    if (state && !state.gl.isContextLost()) {
      const { gl } = state;
      gl.deleteProgram(state.source.program);
      gl.deleteProgram(state.streak.program);
      if (state.buffer) gl.deleteBuffer(state.buffer);
      if (state.vao) gl.deleteVertexArray(state.vao);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
    if (this.glCanvas) {
      this.glCanvas.removeEventListener("webglcontextlost", this.onLost);
      this.glCanvas.removeEventListener("webglcontextrestored", this.onRestored);
      this.glCanvas.width = 1;
      this.glCanvas.height = 1;
    }
    this.state = null;
    this.glCanvas = null;
    this.sourceCanvas = null;
    this.streakCanvas = null;
  }

  private getState(): GlState | null {
    if (this.disposed || this.unavailable || this.contextLost) return null;
    if (this.state) return this.state;
    if (typeof document === "undefined") return null;

    if (!this.glCanvas) {
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      canvas.addEventListener("webglcontextlost", this.onLost, false);
      canvas.addEventListener("webglcontextrestored", this.onRestored, false);
      this.glCanvas = canvas;
    }
    let gl: WebGL2RenderingContext | null = null;
    try {
      gl = this.glCanvas.getContext("webgl2", {
        alpha: true,
        antialias: false,
        depth: false,
        premultipliedAlpha: true,
        preserveDrawingBuffer: true,
        stencil: false,
      });
    } catch {
      gl = null;
    }
    if (!gl) {
      this.unavailable = true;
      return null;
    }
    if (gl.isContextLost()) {
      this.contextLost = true;
      return null;
    }

    const source = createProgram(gl, SOURCE_FRAGMENT);
    const streak = createProgram(gl, STREAK_FRAGMENT);
    const vao = gl.createVertexArray();
    const buffer = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    const dims = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array | null;
    const maxTex = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number;
    const maxViewport = Math.max(256, Math.min(dims ? dims[0] : 4096, dims ? dims[1] : 4096, maxTex || 4096));

    this.state = { buffer, gl, maxViewport, source, streak, vao };
    return this.state;
  }

  private renderUnsafe(request: SilkFrameRequest): SilkFrame | null {
    const state = this.getState();
    if (!state || !this.glCanvas) return null;
    const { gl } = state;

    const sourceSize = getSilkSourceSize(request.width, request.height);
    const amount = clamp01(request.streaks.amount / 100);
    const wantStreaks = amount > 0;
    const streakSize = wantStreaks ? getStreakLayerSize(request.width, request.height) : null;

    // GPU render size per pass (may be smaller than the 2D canvas if the GPU caps viewports).
    const fit = (size: { width: number; height: number }) => {
      const s = Math.min(1, state.maxViewport / Math.max(size.width, size.height));
      return {
        height: Math.max(1, Math.floor(size.height * s)),
        width: Math.max(1, Math.floor(size.width * s)),
      };
    };
    const sourceGpu = fit(sourceSize);
    const streakGpu = streakSize ? fit(streakSize) : null;
    const needW = Math.max(sourceGpu.width, streakGpu?.width ?? 0);
    const needH = Math.max(sourceGpu.height, streakGpu?.height ?? 0);
    // Grow-only GL canvas; passes render into its bottom-left corner.
    if (this.glCanvas.width < needW || this.glCanvas.height < needH) {
      this.glCanvas.width = Math.max(this.glCanvas.width, needW);
      this.glCanvas.height = Math.max(this.glCanvas.height, needH);
    }

    const silk = request.silk;
    const softness = clamp01(silk.softness / 100);
    const scale = clamp01(silk.scale / 100);
    const angle = ((Number.isFinite(silk.angle) ? silk.angle : 0) * Math.PI) / 180;
    // timeSeconds is already a drift-scaled phase (1.0/s at drift 100), so it is used as-is.
    const phase = Number.isFinite(request.timeSeconds) ? request.timeSeconds : 0;
    const time = phase * PHASE_TO_FIELD;
    const seeds = seedOffsets(silk.seed);

    const setCommon = (info: ProgramInfo, width: number, height: number) => {
      gl.useProgram(info.program);
      gl.uniform2f(uniform(gl, info, "uRes"), width, height);
      const names = ["uSeedA", "uSeedB", "uSeedC", "uSeedD", "uSeedE", "uSeedF"];
      names.forEach((name, i) => gl.uniform2f(uniform(gl, info, name), seeds[i * 2], seeds[i * 2 + 1]));
      gl.uniform1f(uniform(gl, info, "uTime"), time);
      gl.uniform1f(uniform(gl, info, "uFreq"), 0.45 + 4.2 * Math.pow(scale, 1.5));
      gl.uniform1f(uniform(gl, info, "uWarp"), clamp01(silk.warp / 100) * 1.25);
      gl.uniform1f(uniform(gl, info, "uFolds"), clamp01(silk.folds / 100));
      gl.uniform1f(uniform(gl, info, "uSoft"), softness);
      gl.uniform1f(uniform(gl, info, "uContrast"), clamp01(silk.contrast / 100));
      gl.uniform1f(uniform(gl, info, "uOctaves"), 5.0 - 3.5 * softness);
      gl.uniform2f(uniform(gl, info, "uFlow"), Math.cos(angle), Math.sin(angle));
    };

    gl.bindVertexArray(state.vao);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);

    // Source pass.
    setCommon(state.source, sourceGpu.width, sourceGpu.height);
    const flat: number[] = [];
    for (let i = 0; i < 5; i++) flat.push(...parseHexColor(request.palette[i] ?? "#000000"));
    gl.uniform3fv(uniform(gl, state.source, "uPalette[0]"), new Float32Array(flat));
    gl.viewport(0, 0, sourceGpu.width, sourceGpu.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (gl.isContextLost()) return null;

    const glH = this.glCanvas.height;
    this.sourceCanvas = ensure2dCanvas(this.sourceCanvas, sourceSize.width, sourceSize.height);
    const sctx = this.sourceCanvas.getContext("2d");
    if (!sctx) return null;
    sctx.globalCompositeOperation = "copy";
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = "high";
    sctx.drawImage(
      this.glCanvas,
      0, glH - sourceGpu.height, sourceGpu.width, sourceGpu.height,
      0, 0, sourceSize.width, sourceSize.height,
    );
    sctx.globalCompositeOperation = "source-over";

    let streaks: HTMLCanvasElement | null = null;
    if (streakSize && streakGpu) {
      const st = request.streaks;
      setCommon(state.streak, streakGpu.width, streakGpu.height);
      const longSide = Math.max(streakGpu.width, streakGpu.height);
      gl.uniform1f(uniform(gl, state.streak, "uAmount"), Math.min(1, amount * 2.2));
      gl.uniform1f(uniform(gl, state.streak, "uDensity"), clamp01(st.density / 100));
      gl.uniform1f(uniform(gl, state.streak, "uLength"), clamp01(st.length / 100));
      gl.uniform1f(uniform(gl, state.streak, "uSpread"), clamp01(st.spread / 100));
      gl.uniform1f(uniform(gl, state.streak, "uLineWidth"), Math.max(1.5, (1.8 * longSide) / 2048));
      gl.viewport(0, 0, streakGpu.width, streakGpu.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (gl.isContextLost()) return null;

      this.streakCanvas = ensure2dCanvas(this.streakCanvas, streakSize.width, streakSize.height);
      const kctx = this.streakCanvas.getContext("2d");
      if (!kctx) return null;
      kctx.clearRect(0, 0, streakSize.width, streakSize.height);
      kctx.imageSmoothingEnabled = true;
      kctx.drawImage(
        this.glCanvas,
        0, glH - streakGpu.height, streakGpu.width, streakGpu.height,
        0, 0, streakSize.width, streakSize.height,
      );
      streaks = this.streakCanvas;
    }
    gl.bindVertexArray(null);

    return { source: this.sourceCanvas, streaks };
  }
}
