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

/**
 * Low-res tone pass for the streak layer: R = tone (same as the source), G = ridge light.
 * Rendered at a fraction of the streak size; uRes is the virtual (streak) size and
 * uFieldScale maps this pass's pixels onto it, so both passes share field coordinates.
 */
const TONE_FRAGMENT = `${FIELD_GLSL}
uniform vec2 uFieldScale;

void main() {
  vec2 p = fieldCoord(gl_FragCoord.xy * uFieldScale);
  vec2 w;
  float lit;
  float t = toneCurve(shadeAt(p, w, lit));
  outColor = vec4(t, lit, 0.0, 1.0);
}
`;

const STREAK_FRAGMENT = `${FIELD_GLSL}
uniform float uAmount;
uniform float uDensity;
uniform float uLength;
uniform float uSpread;
uniform float uLineWidth;
uniform sampler2D uTone;
uniform vec2 uToneTexel;

const float BAND_HW = 7.5;
const float BAND_SPREAD = 22.0;
const float EDGE_LO = 0.03;
const float EDGE_HI = 0.12;
const float PATCH_THR_LO = 0.1;
const float PATCH_THR_HI = -0.25;
const float PASTEL = 0.12;
const float PEAK_ALPHA = 0.5;
const float FRINGE_TEXELS = 2.5;
const float FRINGE_ALPHA = 0.24;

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
  vec2 uv = gl_FragCoord.xy / uRes;

  // Tone and its gradient (per output pixel) from the low-res tone pass.
  vec4 f0 = texture(uTone, uv);
  float t = f0.r;
  float lit = f0.g;
  vec2 du = vec2(uToneTexel.x, 0.0);
  vec2 dv = vec2(0.0, uToneTexel.y);
  vec2 pxPerTexel = uRes * uToneTexel;
  vec2 g = vec2(
    (texture(uTone, uv + du).r - texture(uTone, uv - du).r) / (2.0 * pxPerTexel.x),
    (texture(uTone, uv + dv).r - texture(uTone, uv - dv).r) / (2.0 * pxPerTexel.y));
  float gl = max(length(g), 1e-6);
  vec2 n = g / gl;

  // Band geometry (px): each spectral copy is a soft gaussian; spread fans the copies out.
  float hw = uLineWidth * BAND_HW;
  float spreadPx = uSpread * uLineWidth * BAND_SPREAD;
  float reach = hw * 1.3 + 0.5 * spreadPx;

  // Streaks sit on tone contours, i.e. along the light/dark edges of the folds.
  float K = mix(2.0, 4.5, uDensity);
  float v = t * K;
  float spacing = 1.0 / (gl * K); // px between neighbouring contours

  // Only real edges: the tone must change noticeably across the band.
  float edge = smoothstep(EDGE_LO, EDGE_HI, gl * reach * 2.0);
  // Contours that wander across the flow (curls, verticals) are dropped.
  float align = abs(dot(n, vec2(-uFlow.y, uFlow.x)));
  float alignMask = smoothstep(0.62, 0.88, align);
  float litMask = 0.3 + 0.7 * smoothstep(0.15, 0.6, lit);
  // Contours packed tighter than the band would smear into a rainbow sheet.
  float crowd = smoothstep(reach * 0.2, reach * 0.55, spacing);
  float base = uAmount * edge * alignMask * litMask * crowd;

  vec2 q = flowSpace(p) - vec2(0.8 * uTime, 0.0);
  float sat = smoothstep(0.0, 0.25, uSpread);

  // The two contours either side of this pixel, so bands never get cut where the
  // nearest contour switches.
  vec4 acc = vec4(0.0);

  // Faint chromatic fringe along strong fold edges (driven by spread): warm at the
  // foot of an edge, cool on its bright shoulder, read from the tone curvature.
  vec2 o = n * uToneTexel * FRINGE_TEXELS;
  float curv = texture(uTone, uv + o).r + texture(uTone, uv - o).r - 2.0 * t;
  float fringeA = uAmount * uSpread * FRINGE_ALPHA * smoothstep(0.015, 0.07, abs(curv))
    * smoothstep(0.3, 0.7, align) * litMask;
  vec3 fringeCol = curv > 0.0 ? vec3(1.0, 0.62, 0.42) : vec3(0.55, 0.7, 1.0);
  acc = vec4(fringeCol * fringeA, fringeA);

  float l0 = floor(v);
  for (int j = 0; j < 2; j++) {
    float lvl = l0 + float(j);
    float level = lvl / K;
    float dPx = (v - lvl) * spacing; // signed, + toward the brighter side
    if (abs(dPx) > reach * 1.6) continue;
    // Mid-to-bright contours only.
    float levelMask = smoothstep(0.25, 0.42, level) * smoothstep(1.0, 0.88, level);
    // Streaks come and go along each contour: soft patches stretched along the flow,
    // drifting with the folds.
    float segX = mix(6.0, 1.4, uLength);
    float nz = gnoise(q * vec2(segX, 4.0) + uSeedB + vec2(lvl * 7.31, lvl * 3.17));
    float thr = mix(PATCH_THR_LO, PATCH_THR_HI, uDensity);
    float patchMask = smoothstep(thr, thr + 0.2, nz);
    float strength = base * levelMask * patchMask;
    if (strength <= 0.0) continue;

    // Dispersion: spectral copies fan out across the band, red on the bright side and
    // violet toward the shadow, like light split by a prism.
    vec3 col = vec3(0.0);
    vec3 norm = vec3(0.0);
    for (int k = 0; k < 7; k++) {
      float x = float(k) / 6.0;
      vec3 sc = mix(vec3(1.0), spectrum(x), sat);
      col += sc * profile(dPx - (0.5 - x) * spreadPx, hw);
      norm += sc;
    }
    col /= norm;
    float lum = max(col.r, max(col.g, col.b));
    vec3 tint = mix(col / max(lum, 1e-4), vec3(1.0), PASTEL);
    float a = clamp(lum * strength * PEAK_ALPHA, 0.0, 1.0);
    // Premultiplied "over" of the second band onto the first.
    acc = vec4(tint * a, a) + acc * (1.0 - a);
  }
  outColor = acc;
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
  tone: ProgramInfo;
  toneFbo: WebGLFramebuffer | null;
  toneTex: WebGLTexture | null;
  toneSize: { width: number; height: number };
  /** Half-float tone target when renderable, else RGBA8. */
  toneHalfFloat: boolean;
  vao: WebGLVertexArrayObject | null;
};

/** The streak tone field is rendered at 1/TONE_DIVISOR of the streak size. */
const TONE_DIVISOR = 4;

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
      gl.deleteProgram(state.tone.program);
      if (state.toneFbo) gl.deleteFramebuffer(state.toneFbo);
      if (state.toneTex) gl.deleteTexture(state.toneTex);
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
    const tone = createProgram(gl, TONE_FRAGMENT);
    const toneHalfFloat = gl.getExtension("EXT_color_buffer_float") !== null;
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

    this.state = {
      buffer,
      gl,
      maxViewport,
      source,
      streak,
      tone,
      toneFbo: gl.createFramebuffer(),
      toneHalfFloat,
      toneSize: { height: 0, width: 0 },
      toneTex: gl.createTexture(),
      vao,
    };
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
      // Tone pass: the expensive field at 1/4 size into a filterable texture.
      const toneW = Math.max(1, Math.ceil(streakGpu.width / TONE_DIVISOR));
      const toneH = Math.max(1, Math.ceil(streakGpu.height / TONE_DIVISOR));
      if (!this.ensureToneTarget(state, toneW, toneH)) return null;
      gl.bindFramebuffer(gl.FRAMEBUFFER, state.toneFbo);
      setCommon(state.tone, streakGpu.width, streakGpu.height);
      gl.uniform2f(uniform(gl, state.tone, "uFieldScale"), streakGpu.width / toneW, streakGpu.height / toneH);
      gl.viewport(0, 0, toneW, toneH);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (gl.isContextLost()) return null;

      setCommon(state.streak, streakGpu.width, streakGpu.height);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, state.toneTex);
      gl.uniform1i(uniform(gl, state.streak, "uTone"), 0);
      gl.uniform2f(uniform(gl, state.streak, "uToneTexel"), 1 / toneW, 1 / toneH);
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
    gl.bindTexture(gl.TEXTURE_2D, null);

    return { source: this.sourceCanvas, streaks };
  }

  /** (Re)allocates the tone texture; falls back to RGBA8 if half-float is not renderable. */
  private ensureToneTarget(state: GlState, width: number, height: number): boolean {
    const { gl } = state;
    if (!state.toneTex || !state.toneFbo) return false;
    if (state.toneSize.width === width && state.toneSize.height === height) return true;
    gl.bindTexture(gl.TEXTURE_2D, state.toneTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, state.toneFbo);
    const allocate = (halfFloat: boolean) => {
      if (halfFloat) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
      } else {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      }
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, state.toneTex, 0);
      return gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    };
    let ok = state.toneHalfFloat && allocate(true);
    if (!ok) {
      state.toneHalfFloat = false;
      ok = allocate(false);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    if (!ok) return false;
    state.toneSize = { height, width };
    return true;
  }
}
