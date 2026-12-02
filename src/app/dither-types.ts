import type { ToolcraftImageExportResolution } from "@/toolcraft/runtime";

export const ditherEffectStyles = [
  "palette-bayer",
  "none",
  "pixel-art",
  "dither-blend",
  "noise-dither",
  "bayer",
  "characters",
  "halftone",
  "lego",
  "dots",
  "led",
  "cross-stitch",
  "voxel",
  "lattice",
  "hex-grid",
] as const;

export type DitherEffectStyle = (typeof ditherEffectStyles)[number];

export const ditherAsciiModes = ["dynamic", "filled", "uniform"] as const;
export type DitherAsciiMode = (typeof ditherAsciiModes)[number];

export const ditherAsciiGlyphSets = [
  "alpha",
  "blocky",
  "brutal",
  "cinematic",
  "classic",
  "custom",
  "hacker",
  "japanese",
  "numbers",
  "pixel",
  "retro",
  "tech",
  "thin",
] as const;
export type DitherAsciiGlyphSet = (typeof ditherAsciiGlyphSets)[number];

export const ditherBlendModes = [
  "color-dodge",
  "multiply",
  "overlay",
  "screen",
  "source-over",
] as const;
export type DitherBlendMode = (typeof ditherBlendModes)[number];

export const ditherDuotonePresets = [
  "off",
  "midnight-gold",
  "royal-cream",
  "deep-sea",
  "neon-violet",
  "ember",
  "custom",
] as const;
export type DitherDuotonePreset = (typeof ditherDuotonePresets)[number];

export type DitherImageExportFormat = "jpg" | "png";
export type DitherRenderMode = "export" | "preview";

/** Where the picture under the dots comes from. */
export const ditherSourceModes = ["silk", "image"] as const;
export type DitherSourceMode = (typeof ditherSourceModes)[number];

export const ditherPalettePresets = ["sand", "ash", "dusk", "moss", "custom"] as const;
export type DitherPalettePreset = (typeof ditherPalettePresets)[number];

/** Five tones, darkest first. */
export type DitherPaletteColors = readonly [string, string, string, string, string];

export const ditherBayerMatrixSizes = ["2", "4", "8"] as const;
export type DitherBayerMatrixSize = (typeof ditherBayerMatrixSizes)[number];

export const ditherDotShapes = ["square", "round"] as const;

/** What fills the gap between dots: nearest palette tone, the paper colour, or the smooth source. */
export const ditherGapFills = ["posterize", "paper", "source"] as const;
export type DitherGapFill = (typeof ditherGapFills)[number];
/** Where dot colours come from: the fixed palette, or the image quantized by luma or per RGB channel. */
export const ditherColorModes = ["palette", "luma", "rgb"] as const;
export type DitherColorMode = (typeof ditherColorModes)[number];
/** Which image tones keep the effect layer opaque. */
export const ditherToneOpacitySources = ["light", "dark"] as const;
export type DitherToneOpacitySource = (typeof ditherToneOpacitySources)[number];
export type DitherDotShape = (typeof ditherDotShapes)[number];

/** Procedural silk / dune field. All 0-100 sliders unless noted. */
export type SilkFieldSettings = {
  /** Flow direction of the folds, degrees 0-360. */
  angle: number;
  /** Highlight contrast: 0 flat, 100 hard bright ridges. */
  contrast: number;
  /** Slow animation speed. 0 = still. */
  drift: number;
  /** Ridge sharpness of the folds. */
  folds: number;
  /** Shape size: low = few big folds, high = many small folds. */
  scale: number;
  /** Integer 1-9999. */
  seed: number;
  /** Blur / softness of the field. */
  softness: number;
  /** Domain-warp strength. */
  warp: number;
};

/** Thin rainbow chromatic streaks laid over highlights. */
export type StreakSettings = {
  amount: number;
  density: number;
  length: number;
  /** Rainbow dispersion width. */
  spread: number;
};

export type DitherRenderSettings = {
  bayerBias: number;
  bayerCell: number;
  bayerColor: DitherColorMode;
  /** Colour levels per channel (RGB) or luma steps (Luma), 2-16. */
  bayerLevels: number;
  /** 0-100: how much image tone drives the effect layer's opacity. */
  toneOpacity: number;
  toneOpacityFrom: DitherToneOpacitySource;
  bayerGap: number;
  bayerGapFill: DitherGapFill;
  bayerMatrix: DitherBayerMatrixSize;
  bayerShape: DitherDotShape;
  /** RGB channel split angle, degrees. */
  chromaAngle: number;
  /** RGB channel split strength 0-100. */
  chromaSplit: number;
  palette: DitherPaletteColors;
  /** Colour shown in the gaps between dots. */
  palettePaper: string;
  palettePreset: DitherPalettePreset;
  silk: SilkFieldSettings;
  sourceMode: DitherSourceMode;
  streaks: StreakSettings;
  asciiCustomGlyphs: string;
  asciiGlyphs: DitherAsciiGlyphSet;
  asciiMode: DitherAsciiMode;
  background: string;
  blend: DitherBlendMode;
  density: number;
  duotoneBase: string;
  duotonePixels: string;
  duotonePreset: DitherDuotonePreset;
  exposure: number;
  fill: number;
  finishGlow: number;
  finishGrain: number;
  finishNoise: number;
  finishVignette: number;
  imageFormat: DitherImageExportFormat;
  imageResolution: ToolcraftImageExportResolution;
  includeBackground: boolean;
  layerOpacity: number;
  scatter: number;
  seed: number;
  size: number;
  style: DitherEffectStyle;
  toneBrightness: number;
  toneContrast: number;
  toneHue: number;
  toneSaturation: number;
};

export type DitherRenderDimensions = {
  cssHeight: number;
  cssWidth: number;
  pixelHeight: number;
  pixelWidth: number;
};

export type RenderDitherImageOptions = DitherRenderDimensions & {
  engine?: import("./dither-effect").DitherRenderEngine;
  settings: DitherRenderSettings;
  sourceImage?: CanvasImageSource | null;
  /** Bump when sourceImage pixels change but the object stays the same (animated silk). */
  sourceRevision?: number;
  /** Transparent full-size layer with rainbow streaks, drawn after the dither. */
  streakImage?: CanvasImageSource | null;
  target: HTMLCanvasElement;
};

export type DrawDitherOutputOptions = DitherRenderDimensions & {
  renderMode?: DitherRenderMode;
  settings: DitherRenderSettings;
  sourceImage?: CanvasImageSource | null;
  sourceRevision?: number;
  streakImage?: CanvasImageSource | null;
  targetContext: CanvasRenderingContext2D;
};

