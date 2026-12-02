import { ditherDefaultValues } from "./dither-defaults";
import {
  ditherAsciiGlyphSets,
  ditherAsciiModes,
  ditherBayerMatrixSizes,
  ditherBlendModes,
  ditherDotShapes,
  ditherDuotonePresets,
  ditherEffectStyles,
  ditherColorModes,
  ditherGapFills,
  ditherToneOpacitySources,
  ditherPalettePresets,
  ditherSourceModes,
  type DitherImageExportFormat,
  type DitherPaletteColors,
  type DitherPalettePreset,
  type DitherRenderSettings,
  type SilkFieldSettings,
  type StreakSettings,
} from "./dither-types";
import { clamp } from "./dither-utils";
import { resolvePalette } from "./palette-presets";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asNumber(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function asStringOption<const T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function asHexColor(value: unknown, fallback: string): string {
  if (typeof value === "string" && /^#[0-9a-f]{3,8}$/i.test(value)) {
    return value;
  }

  if (isRecord(value) && typeof value.hex === "string" && /^#[0-9a-f]{3,8}$/i.test(value.hex)) {
    return value.hex;
  }

  return fallback;
}

function readSilkSettings(values: Record<string, unknown>): SilkFieldSettings {
  const d = ditherDefaultValues;
  return {
    angle: clamp(asNumber(values["silk.angle"], d.silkAngle), 0, 360),
    contrast: clamp(asNumber(values["silk.contrast"], d.silkContrast), 0, 100),
    drift: clamp(asNumber(values["silk.drift"], d.silkDrift), 0, 100),
    folds: clamp(asNumber(values["silk.folds"], d.silkFolds), 0, 100),
    scale: clamp(asNumber(values["silk.scale"], d.silkScale), 1, 100),
    seed: Math.round(clamp(asNumber(values["silk.seed"], d.silkSeed), 1, 9999)),
    softness: clamp(asNumber(values["silk.softness"], d.silkSoftness), 0, 100),
    warp: clamp(asNumber(values["silk.warp"], d.silkWarp), 0, 100),
  };
}

function readStreakSettings(values: Record<string, unknown>): StreakSettings {
  const d = ditherDefaultValues;
  return {
    amount: clamp(asNumber(values["streak.amount"], d.streakAmount), 0, 100),
    density: clamp(asNumber(values["streak.density"], d.streakDensity), 0, 100),
    length: clamp(asNumber(values["streak.length"], d.streakLength), 0, 100),
    spread: clamp(asNumber(values["streak.spread"], d.streakSpread), 0, 100),
  };
}

function readPalette(values: Record<string, unknown>): {
  palette: DitherPaletteColors;
  palettePaper: string;
  palettePreset: DitherPalettePreset;
} {
  const d = ditherDefaultValues;
  const preset = asStringOption(values["palette.preset"], ditherPalettePresets, "sand");
  const resolved = resolvePalette(preset, {
    colors: [
      asHexColor(values["palette.c1"], d.paletteC1.hex),
      asHexColor(values["palette.c2"], d.paletteC2.hex),
      asHexColor(values["palette.c3"], d.paletteC3.hex),
      asHexColor(values["palette.c4"], d.paletteC4.hex),
      asHexColor(values["palette.c5"], d.paletteC5.hex),
    ],
    paper: asHexColor(values["palette.paper"], d.palettePaper.hex),
  });
  return { palette: resolved.colors, palettePaper: resolved.paper, palettePreset: preset };
}

export function getDitherSettingsFromValues(
  values: Record<string, unknown>,
): DitherRenderSettings {
  const d = ditherDefaultValues;
  return {
    ...readPalette(values),
    bayerBias: clamp(asNumber(values["bayer.bias"], d.bayerBias), -50, 50),
    bayerCell: clamp(asNumber(values["bayer.cell"], d.bayerCell), 2, 80),
    bayerColor: asStringOption(values["bayer.color"], ditherColorModes, "palette"),
    bayerLevels: clamp(Math.round(asNumber(values["bayer.levels"], d.bayerLevels)), 2, 16),
    toneOpacity: clamp(asNumber(values["effect.toneOpacity"], d.toneOpacity), 0, 100),
    toneOpacityFrom: asStringOption(
      values["effect.toneOpacityFrom"],
      ditherToneOpacitySources,
      "light",
    ),
    bayerGap: clamp(asNumber(values["bayer.gap"], d.bayerGap), 0, 70),
    bayerGapFill: asStringOption(values["bayer.gapFill"], ditherGapFills, "posterize"),
    bayerMatrix: asStringOption(values["bayer.matrix"], ditherBayerMatrixSizes, "4"),
    bayerShape: asStringOption(values["bayer.shape"], ditherDotShapes, "square"),
    chromaAngle: clamp(asNumber(values["chroma.angle"], d.chromaAngle), 0, 360),
    chromaSplit: clamp(asNumber(values["chroma.split"], d.chromaSplit), 0, 100),
    silk: readSilkSettings(values),
    sourceMode: asStringOption(values["source.mode"], ditherSourceModes, "silk"),
    streaks: readStreakSettings(values),
    asciiCustomGlyphs: String(values["effect.ascii.customGlyphs"] ?? ""),
    asciiGlyphs: asStringOption(values["effect.ascii.glyphs"], ditherAsciiGlyphSets, "classic"),
    asciiMode: asStringOption(values["effect.ascii.mode"], ditherAsciiModes, "uniform"),
    background: asHexColor(values["appearance.background"], "#050505"),
    blend: asStringOption(values["effect.layer.blend"], ditherBlendModes, "source-over"),
    density: clamp(asNumber(values["effect.density"], 5), 1, 10),
    duotoneBase: asHexColor(values["duotone.base"], "#090A13"),
    duotonePixels: asHexColor(values["duotone.pixels"], "#F7C66C"),
    duotonePreset: asStringOption(values["duotone.preset"], ditherDuotonePresets, "off"),
    exposure: clamp(asNumber(values["effect.exposure"], 100), 0, 200),
    fill: clamp(asNumber(values["effect.fill"], 50), 0, 100),
    finishGlow: clamp(asNumber(values["finish.glow"], 0), 0, 100),
    finishGrain: clamp(asNumber(values["finish.grain"], 0), 0, 100),
    finishNoise: clamp(asNumber(values["finish.noise"], 0), 0, 100),
    finishVignette: clamp(asNumber(values["finish.vignette"], 0), 0, 100),
    imageFormat: asStringOption(values["export.image.format"], ["jpg", "png"], "png"),
    imageResolution: asStringOption(
      values["export.image.resolution"],
      ["2k", "4k", "8k", "current"],
      "4k",
    ),
    includeBackground: asBoolean(values["export.includeBackground"], true),
    layerOpacity: clamp(asNumber(values["effect.layer.opacity"], 100), 0, 100),
    scatter: clamp(asNumber(values["effect.scatter"], 0), 0, 100),
    seed: Math.round(clamp(asNumber(values["effect.seed"], 37), 1, 999)),
    size: clamp(asNumber(values["effect.size"], 10), 1, 100),
    style: asStringOption(values["effect.style"], ditherEffectStyles, "dither-blend"),
    toneBrightness: clamp(asNumber(values["tone.brightness"], 100), 0, 200),
    toneContrast: clamp(asNumber(values["tone.contrast"], 100), 0, 200),
    toneHue: clamp(asNumber(values["tone.hue"], 0), -180, 180),
    toneSaturation: clamp(asNumber(values["tone.saturation"], 100), 0, 200),
  };
}

export function getDitherExportMimeType(format: DitherImageExportFormat): string {
  return format === "jpg" ? "image/jpeg" : "image/png";
}

export function getDitherExportExtension(format: DitherImageExportFormat): string {
  return format === "jpg" ? "jpg" : "png";
}

