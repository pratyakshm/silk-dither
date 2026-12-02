import type {
  DitherBayerMatrixSize,
  DitherColorMode,
  DitherPaletteColors,
} from "../dither-types";
import { blitSampleImage, clamp, luminance } from "../dither-utils";
import type {
  DitherEffectPlan,
  DitherEffectPlanInput,
  DitherEffectRenderContext,
} from "./types";

/** Number of tones the ordered dither steps through (the palette length). */
export const paletteBayerLevels = 5;

/**
 * What shows between the dots.
 * - "posterize": the source snapped to its nearest palette tone, at sub-cell
 *   resolution. Matches docs/reference/target.png: dots that equal the local
 *   tone melt into flat areas, off-tone dots read as squares.
 * - "paper": an opaque palettePaper grid.
 * - "source": transparent, so the smooth source under the dither layer shows.
 */
export const paletteBayerGapFills = ["posterize", "paper", "source"] as const;
export type PaletteBayerGapFill = (typeof paletteBayerGapFills)[number];
export const paletteBayerDefaultGapFill: PaletteBayerGapFill = "posterize";

/** Reads an optional `bayerGapFill` setting, falling back to the default. */
export function resolvePaletteBayerGapFill(settings: object): PaletteBayerGapFill {
  const value = (settings as { bayerGapFill?: unknown }).bayerGapFill;
  return paletteBayerGapFills.includes(value as PaletteBayerGapFill)
    ? (value as PaletteBayerGapFill)
    : paletteBayerDefaultGapFill;
}

const bayerIndexCache = new Map<number, Int32Array>();

function buildBayerIndices(size: number): Int32Array {
  if (size <= 1) return Int32Array.of(0);
  const half = size / 2;
  const previous = buildBayerIndices(half);
  const matrix = new Int32Array(size * size);
  for (let y = 0; y < half; y += 1) {
    for (let x = 0; x < half; x += 1) {
      const value = previous[y * half + x] * 4;
      matrix[y * size + x] = value;
      matrix[y * size + x + half] = value + 2;
      matrix[(y + half) * size + x] = value + 3;
      matrix[(y + half) * size + x + half] = value + 1;
    }
  }
  return matrix;
}

/** Raw Bayer index matrix (0..n²-1), row-major. n must be a power of two. */
export function getBayerIndexMatrix(size: number): Int32Array {
  let matrix = bayerIndexCache.get(size);
  if (!matrix) {
    matrix = buildBayerIndices(size);
    bayerIndexCache.set(size, matrix);
  }
  return matrix;
}

export function parseBayerMatrixSize(size: DitherBayerMatrixSize | number): number {
  const parsed = typeof size === "number" ? size : Number(size);
  return parsed === 2 || parsed === 8 ? parsed : 4;
}

/** Ordered-dither threshold in (0, 1) for cell (x, y): (index + 0.5) / n². */
export function bayerThreshold(x: number, y: number, size: number): number {
  const n = parseBayerMatrixSize(size);
  const matrix = getBayerIndexMatrix(n);
  const mx = ((Math.floor(x) % n) + n) % n;
  const my = ((Math.floor(y) % n) + n) % n;
  return (matrix[my * n + mx] + 0.5) / (n * n);
}

/** Bias slider (-50..50) as a tone offset (-0.25..0.25, i.e. one palette step). */
export function bayerBiasOffset(bias: number): number {
  return clamp(bias, -50, 50) / 200;
}

/**
 * Palette index (0 = darkest) for tone t in 0..1 at cell (x, y).
 * Monotonic in t for a fixed cell.
 */
export function pickPaletteIndex(
  t: number,
  x: number,
  y: number,
  matrixSize: DitherBayerMatrixSize | number,
  bias = 0,
  levels = paletteBayerLevels,
): number {
  const steps = Math.max(1, levels - 1);
  const value = clamp((Number.isFinite(t) ? t : 0) + bayerBiasOffset(bias), 0, 1) * steps;
  const base = Math.floor(value);
  if (base >= steps) return steps;
  const frac = value - base;
  return frac > bayerThreshold(x, y, parseBayerMatrixSize(matrixSize)) ? base + 1 : base;
}

/** Nearest palette index (no dither) for tone t, used for the posterized gaps. */
export function nearestPaletteIndex(t: number, bias = 0, levels = paletteBayerLevels): number {
  const steps = Math.max(1, levels - 1);
  return Math.round(clamp((Number.isFinite(t) ? t : 0) + bayerBiasOffset(bias), 0, 1) * steps);
}

export type RgbColor = { b: number; g: number; r: number };

export function parseHexColor(hex: string): RgbColor {
  let value = hex.trim().replace(/^#/, "");
  if (value.length === 3 || value.length === 4) {
    value = value
      .slice(0, 3)
      .split("")
      .map((char) => char + char)
      .join("");
  }
  const parsed = Number.parseInt(value.slice(0, 6), 16);
  if (!Number.isFinite(parsed) || value.length < 6) return { b: 0, g: 0, r: 0 };
  return { b: parsed & 255, g: (parsed >> 8) & 255, r: (parsed >> 16) & 255 };
}

function colorLuminance({ b, g, r }: RgbColor): number {
  return (r * 0.299 + g * 0.587 + b * 0.114) / 255;
}

/** Luminance of the darkest and lightest palette colours (0..1). */
export function paletteLuminanceRange(palette: readonly string[]): {
  max: number;
  min: number;
} {
  let min = 1;
  let max = 0;
  for (const color of palette) {
    const lum = colorLuminance(parseHexColor(color));
    min = Math.min(min, lum);
    max = Math.max(max, lum);
  }
  return max > min ? { max, min } : { max: 1, min: 0 };
}

/** Maps a sample luminance to the 0..1 tone that feeds pickPaletteIndex. */
export function normalizeTone(
  lum: number,
  sourceMode: "image" | "silk",
  range: { max: number; min: number },
): number {
  if (sourceMode !== "silk") return clamp(lum, 0, 1);
  return clamp((lum - range.min) / (range.max - range.min), 0, 1);
}

/**
 * Auto-levels for uploaded images: the 2nd..98th luminance percentile of the
 * visible pixels, so any photo spreads across all five palette tones.
 */
export function imageLuminanceRange(
  data: Uint8ClampedArray,
  lowPercent = 0.02,
  highPercent = 0.98,
): { max: number; min: number } {
  const histogram = new Uint32Array(256);
  let count = 0;
  for (let index = 0; index < data.length; index += 4) {
    if (data[index + 3] < 8) continue;
    const value = Math.round(luminance(data, index) * 255);
    histogram[Math.min(255, Math.max(0, value))] += 1;
    count += 1;
  }
  if (count === 0) return { max: 1, min: 0 };
  const pick = (fraction: number): number => {
    const goal = fraction * count;
    let seen = 0;
    for (let bin = 0; bin < 256; bin += 1) {
      seen += histogram[bin];
      if (seen >= goal) return bin / 255;
    }
    return 1;
  };
  const min = pick(lowPercent);
  const max = pick(highPercent);
  // Near-flat images: keep plain luminance instead of amplifying noise.
  return max - min < 0.08 ? { max: 1, min: 0 } : { max, min };
}

/** Cell size in output pixels: bayerCell is in CSS px of the artboard. */
export function getPaletteBayerCellSize(
  bayerCell: number,
  cssSize: number,
  pixelSize: number,
): number {
  return Math.max(1, bayerCell * (pixelSize / Math.max(1, cssSize)));
}

/** Cell count along one axis, snapped so whole cells tile the output exactly. */
export function getPaletteBayerCellCount(
  bayerCell: number,
  cssSize: number,
  pixelSize: number,
): number {
  const cell = getPaletteBayerCellSize(bayerCell, cssSize, pixelSize);
  return Math.max(1, Math.round(Math.max(1, pixelSize) / cell));
}

/**
 * Samples per cell along each axis. The posterized gap fill is drawn from these
 * sub-samples so tone edges follow the source instead of the cell grid.
 */
export function getPaletteBayerSubsample(cellSize: number): number {
  return Math.round(clamp(cellSize / 2, 1, 8));
}

export type PaletteBayerGrid = {
  cellsX: number;
  cellsY: number;
  subsample: number;
};

export function getPaletteBayerGrid(
  bayerCell: number,
  dimensions: { cssHeight: number; cssWidth: number; pixelHeight: number; pixelWidth: number },
): PaletteBayerGrid {
  const { cssHeight, cssWidth, pixelHeight, pixelWidth } = dimensions;
  const cellsX = getPaletteBayerCellCount(bayerCell, cssWidth, pixelWidth);
  const cellsY = getPaletteBayerCellCount(bayerCell, cssHeight, pixelHeight);
  const cellSize = Math.min(pixelWidth / cellsX, pixelHeight / cellsY);
  return { cellsX, cellsY, subsample: getPaletteBayerSubsample(cellSize) };
}

export function createPaletteBayerPlan({
  cssHeight,
  cssWidth,
  pixelHeight,
  pixelWidth,
  settings,
}: DitherEffectPlanInput): DitherEffectPlan {
  const { cellsX, cellsY, subsample } = getPaletteBayerGrid(settings.bayerCell, {
    cssHeight,
    cssWidth,
    pixelHeight,
    pixelWidth,
  });
  return {
    contextScaleX: 1,
    contextScaleY: 1,
    outputHeight: pixelHeight,
    outputWidth: pixelWidth,
    renderSize: settings.size,
    sampleHeight: cellsY * subsample,
    sampleWidth: cellsX * subsample,
  };
}

/**
 * Integer pixel spans [start, end) of each dot along one axis. Every dot gets the
 * same integer size so the grid stays even when the cell size is fractional.
 */
export function getDotSpans(
  count: number,
  cellSize: number,
  gapPercent: number,
): { dotSize: number; starts: Int32Array } {
  const dotSize = Math.max(1, Math.round(cellSize * (1 - clamp(gapPercent, 0, 100) / 100)));
  const starts = new Int32Array(count);
  const inset = (cellSize - dotSize) / 2;
  for (let index = 0; index < count; index += 1) {
    starts[index] = Math.round(index * cellSize + inset);
  }
  return { dotSize, starts };
}

function addGapStripes(
  context: CanvasRenderingContext2D,
  vertical: boolean,
  count: number,
  cellSize: number,
  gapPercent: number,
  length: number,
  extent: number,
): void {
  const { dotSize, starts } = getDotSpans(count, cellSize, gapPercent);
  let previousEnd = 0;
  for (let index = 0; index <= count; index += 1) {
    const start = index < count ? starts[index] : Math.max(extent, previousEnd);
    const width = start - previousEnd;
    if (width > 0) {
      if (vertical) context.rect(previousEnd, 0, width, length);
      else context.rect(0, previousEnd, length, width);
    }
    if (index < count) previousEnd = start + dotSize;
  }
}

type RoundTileCache = {
  canvas: HTMLCanvasElement;
  gap: number;
  size: number;
};

let roundTileCache: RoundTileCache | null = null;

/** One cell: opaque everywhere except a transparent circular dot. */
function getRoundTile(size: number, gapPercent: number): HTMLCanvasElement | null {
  if (roundTileCache && roundTileCache.size === size && roundTileCache.gap === gapPercent) {
    return roundTileCache.canvas;
  }
  const canvas = roundTileCache?.canvas ?? document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const tile = canvas.getContext("2d");
  if (!tile) return null;
  tile.clearRect(0, 0, size, size);
  tile.fillStyle = "#000";
  tile.fillRect(0, 0, size, size);
  tile.globalCompositeOperation = "destination-out";
  tile.beginPath();
  tile.arc(size / 2, size / 2, (size * (1 - gapPercent / 100)) / 2, 0, Math.PI * 2);
  tile.fill();
  tile.globalCompositeOperation = "source-over";
  roundTileCache = { canvas, gap: gapPercent, size };
  return canvas;
}

type GapMaskOptions = {
  cellsX: number;
  cellsY: number;
  gapPercent: number;
  height: number;
  shape: "round" | "square";
  width: number;
};

/** Fills every pixel outside the dots with an opaque colour, using the context's current composite op. */
function fillGapMask(
  context: CanvasRenderingContext2D,
  options: GapMaskOptions,
  squareFill = "#000",
): void {
  const { cellsX, cellsY, gapPercent, height, shape, width } = options;
  const cellX = width / cellsX;
  const cellY = height / cellsY;
  context.fillStyle = squareFill;
  if (shape === "square") {
    context.beginPath();
    addGapStripes(context, true, cellsX, cellX, gapPercent, height, width);
    addGapStripes(context, false, cellsY, cellY, gapPercent, width, height);
    context.fill();
    return;
  }
  // Oversized tile, scaled down by the pattern transform, keeps circle edges smooth
  // and lets the tile follow a fractional cell size.
  const tileSize = Math.max(32, Math.ceil(Math.max(cellX, cellY)));
  const tile = getRoundTile(tileSize, gapPercent);
  const pattern = tile ? context.createPattern(tile, "repeat") : null;
  if (!pattern) return;
  pattern.setTransform(new DOMMatrix().scale(cellX / tileSize, cellY / tileSize));
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.fillStyle = pattern;
  context.fillRect(0, 0, width, height);
}

let gapLayerCanvas: HTMLCanvasElement | null = null;
let gapSampleCanvas: HTMLCanvasElement | null = null;

function getScratchCanvas(
  current: HTMLCanvasElement | null,
  width: number,
  height: number,
): HTMLCanvasElement {
  const canvas = current ?? document.createElement("canvas");
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  return canvas;
}

/**
 * Covers everything outside the dots. "paper" and "posterize" are opaque;
 * "source" clears the gaps so the layer under the dither shows.
 */
export function applyPaletteBayerGap(
  context: CanvasRenderingContext2D,
  options: GapMaskOptions & {
    gapFill: PaletteBayerGapFill;
    paper: string;
    posterized?: ImageData | null;
  },
): void {
  const { gapFill, gapPercent, height, paper, posterized, shape, width } = options;
  if (gapPercent <= 0 && shape === "square") return;

  context.save();
  context.globalAlpha = 1;
  context.filter = "none";

  if (gapFill === "source") {
    context.globalCompositeOperation = "destination-out";
    fillGapMask(context, options);
    context.restore();
    return;
  }

  if (gapFill === "paper" || !posterized) {
    context.globalCompositeOperation = "source-over";
    if (shape === "square") {
      fillGapMask(context, options, paper);
    } else {
      gapLayerCanvas = getScratchCanvas(gapLayerCanvas, width, height);
      const layer = gapLayerCanvas.getContext("2d");
      if (layer) {
        layer.globalCompositeOperation = "source-over";
        layer.fillStyle = paper;
        layer.fillRect(0, 0, width, height);
        layer.globalCompositeOperation = "destination-in";
        fillGapMask(layer, options);
        layer.globalCompositeOperation = "source-over";
        context.drawImage(gapLayerCanvas, 0, 0);
      }
    }
    context.restore();
    releaseLargeScratch();
    return;
  }

  gapSampleCanvas = getScratchCanvas(gapSampleCanvas, posterized.width, posterized.height);
  gapLayerCanvas = getScratchCanvas(gapLayerCanvas, width, height);
  const sample = gapSampleCanvas.getContext("2d");
  const layer = gapLayerCanvas.getContext("2d");
  if (sample && layer) {
    sample.putImageData(posterized, 0, 0);
    layer.save();
    layer.globalCompositeOperation = "copy";
    layer.imageSmoothingEnabled = true;
    layer.imageSmoothingQuality = "high";
    layer.drawImage(gapSampleCanvas, 0, 0, width, height);
    layer.globalCompositeOperation = "destination-in";
    fillGapMask(layer, options);
    layer.restore();
    context.globalCompositeOperation = "source-over";
    context.drawImage(gapLayerCanvas, 0, 0);
  }
  context.restore();
  releaseLargeScratch();
}

/** Drops export-sized scratch canvases so a 4k/8k export doesn't pin memory. */
function releaseLargeScratch(): void {
  for (const canvas of [gapLayerCanvas, gapSampleCanvas]) {
    if (canvas && canvas.width * canvas.height > 8_000_000) {
      canvas.width = 1;
      canvas.height = 1;
    }
  }
}

/**
 * Image-colour quantize for one cell. `threshold` is the Bayer value (0..1): 0.5 gives plain
 * posterize. Luma keeps the source hue and dithers brightness into `levels` steps; RGB dithers
 * each channel on its own.
 */
export function quantizeImageColor(
  red: number,
  green: number,
  blue: number,
  tone: number,
  mode: Exclude<DitherColorMode, "palette">,
  levels: number,
  threshold: number,
  /** Raw luminance span the Luma steps cover, so darks stay the image's darkest tone, not black. */
  span: { max: number; min: number } = { max: 1, min: 0 },
): [number, number, number] {
  const steps = Math.max(1, Math.round(levels) - 1);
  const step = (value: number) => clamp(Math.floor(value * steps + threshold) / steps, 0, 1);
  if (mode === "rgb") {
    return [step(red / 255) * 255, step(green / 255) * 255, step(blue / 255) * 255];
  }
  const target = span.min + step(clamp(tone, 0, 1)) * (span.max - span.min);
  const raw = (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255;
  if (raw < 0.02) return [target * 255, target * 255, target * 255];
  const gain = target / raw;
  return [
    clamp(red * gain, 0, 255),
    clamp(green * gain, 0, 255),
    clamp(blue * gain, 0, 255),
  ];
}

export function renderPaletteBayerWith(
  {
    context,
    cssHeight,
    cssWidth,
    outputHeight,
    outputWidth,
    settings,
    snapshot,
  }: DitherEffectRenderContext,
  gapFill: PaletteBayerGapFill,
): void {
  const grid = getPaletteBayerGrid(settings.bayerCell, {
    cssHeight,
    cssWidth,
    pixelHeight: outputHeight,
    pixelWidth: outputWidth,
  });
  // The snapshot is cells * subsample; derive the factor from it so a plan
  // mismatch can't index out of range.
  const subX = Math.max(1, Math.floor(snapshot.width / grid.cellsX));
  const subY = Math.max(1, Math.floor(snapshot.height / grid.cellsY));
  const cellsX = Math.max(1, Math.floor(snapshot.width / subX));
  const cellsY = Math.max(1, Math.floor(snapshot.height / subY));
  const data = snapshot.data;
  const sampleWidth = snapshot.width;
  const palette: DitherPaletteColors = settings.palette;
  const colors = palette.map(parseHexColor);
  const range =
    settings.sourceMode === "silk"
      ? paletteLuminanceRange(palette)
      : imageLuminanceRange(snapshot.data);
  const matrixSize = parseBayerMatrixSize(settings.bayerMatrix);
  const bias = settings.bayerBias;
  const colorMode = settings.bayerColor ?? "palette";
  const levels = settings.bayerLevels ?? 4;
  const biasOffset = bayerBiasOffset(bias);
  const wantsPosterized = gapFill === "posterize" && settings.bayerGap > 0;
  const posterized = wantsPosterized
    ? context.createImageData(snapshot.width, snapshot.height)
    : null;
  const output = context.createImageData(cellsX, cellsY);
  const out = output.data;
  const samplesPerCell = subX * subY;

  for (let cy = 0; cy < cellsY; cy += 1) {
    for (let cx = 0; cx < cellsX; cx += 1) {
      let toneSum = 0;
      let alphaSum = 0;
      let redSum = 0;
      let greenSum = 0;
      let blueSum = 0;
      for (let sy = 0; sy < subY; sy += 1) {
        const row = (cy * subY + sy) * sampleWidth;
        for (let sx = 0; sx < subX; sx += 1) {
          const index = (row + cx * subX + sx) * 4;
          // Both modes stretch by `range`: palette range for silk, auto-levels for images.
          const tone = normalizeTone(luminance(data, index), "silk", range);
          toneSum += tone;
          alphaSum += data[index + 3];
          redSum += data[index];
          greenSum += data[index + 1];
          blueSum += data[index + 2];
          if (posterized && colorMode !== "palette") {
            const [r, g, b] = quantizeImageColor(
              data[index],
              data[index + 1],
              data[index + 2],
              tone + biasOffset,
              colorMode,
              levels,
              0.5,
              range,
            );
            posterized.data[index] = r;
            posterized.data[index + 1] = g;
            posterized.data[index + 2] = b;
            posterized.data[index + 3] = data[index + 3] < 8 ? 0 : 255;
          } else if (posterized) {
            const color = colors[nearestPaletteIndex(tone, bias)] ?? colors[0];
            posterized.data[index] = color.r;
            posterized.data[index + 1] = color.g;
            posterized.data[index + 2] = color.b;
            posterized.data[index + 3] = data[index + 3] < 8 ? 0 : 255;
          }
        }
      }
      if (alphaSum / samplesPerCell < 8) continue;
      if (colorMode !== "palette") {
        const [r, g, b] = quantizeImageColor(
          redSum / samplesPerCell,
          greenSum / samplesPerCell,
          blueSum / samplesPerCell,
          toneSum / samplesPerCell + biasOffset,
          colorMode,
          levels,
          clamp(bayerThreshold(cx, cy, matrixSize), 0, 1),
          range,
        );
        const index = (cy * cellsX + cx) * 4;
        out[index] = r;
        out[index + 1] = g;
        out[index + 2] = b;
        out[index + 3] = 255;
        continue;
      }
      const color =
        colors[pickPaletteIndex(toneSum / samplesPerCell, cx, cy, matrixSize, bias)] ??
        colors[0];
      const index = (cy * cellsX + cx) * 4;
      out[index] = color.r;
      out[index + 1] = color.g;
      out[index + 2] = color.b;
      out[index + 3] = 255;
    }
  }

  // Cells may not cover the output exactly when the snapshot has a remainder.
  const coveredWidth = (cellsX * subX * outputWidth) / snapshot.width;
  const coveredHeight = (cellsY * subY * outputHeight) / snapshot.height;
  blitSampleImage(context, output, coveredWidth, coveredHeight);
  applyPaletteBayerGap(context, {
    cellsX,
    cellsY,
    gapFill,
    gapPercent: settings.bayerGap,
    height: coveredHeight,
    paper: settings.palettePaper,
    posterized,
    shape: settings.bayerShape,
    width: coveredWidth,
  });
}

export function renderPaletteBayer(context: DitherEffectRenderContext): void {
  renderPaletteBayerWith(context, resolvePaletteBayerGapFill(context.settings));
}
