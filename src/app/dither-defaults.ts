import type { ToolcraftCanvasSize, ToolcraftMediaAsset } from "@/toolcraft/runtime";

export const ditherSourceImageTarget = "source.image";

const ditherBaseUrl = import.meta.env ? import.meta.env.BASE_URL : "/";

// Portrait like docs/reference/target.png (790×852).
export const ditherDefaultCanvasSize = {
  height: 2048,
  unit: "px",
  width: 1896,
} as const satisfies ToolcraftCanvasSize;

export const ditherDefaultSourceMediaAsset = {
  assetKind: "image",
  dataUrl: `${ditherBaseUrl}assets/lyonecho-blog-cover-art.png`,
  fileName: "Lyonecho Blog Cover Art.png",
  id: "dither-default-source",
  layerId: "dither-default-source-layer",
  mimeType: "image/png",
  position: { x: 0, y: 0 },
  size: ditherDefaultCanvasSize,
  sourceTarget: ditherSourceImageTarget,
} as const satisfies ToolcraftMediaAsset;

export const ditherDefaultValues = {
  // Silk Dither additions. Tuned toward docs/reference/target.png.
  sourceMode: "silk",
  silkSeed: 4217,
  silkScale: 38,
  silkWarp: 62,
  silkFolds: 55,
  silkSoftness: 58,
  silkAngle: 200,
  silkContrast: 60,
  silkDrift: 0,
  palettePreset: "sand",
  paletteC1: { hex: "#5B4637" },
  paletteC2: { hex: "#8F7766" },
  paletteC3: { hex: "#C9AE99" },
  paletteC4: { hex: "#E6D3C2" },
  paletteC5: { hex: "#F9F4EC" },
  palettePaper: { hex: "#F3E8DC" },
  bayerMatrix: "4",
  // Reference: touching cells ~186 across, no gaps (see palette-bayer.ts notes).
  bayerCell: 10,
  bayerGap: 0,
  bayerGapFill: "posterize",
  bayerShape: "square",
  bayerBias: 0,
  streakAmount: 45,
  streakDensity: 40,
  streakLength: 60,
  streakSpread: 50,
  chromaSplit: 0,
  chromaAngle: 25,
  // Inherited dither-lab values.
  appearanceBackground: { hex: "#F3E8DC" },
  asciiCustomGlyphs: "",
  asciiGlyphs: "hacker",
  asciiMode: "filled",
  duotoneBase: { hex: "#090A13" },
  duotonePixels: { hex: "#F7C66C" },
  duotonePreset: "off",
  effectDensity: 8,
  effectExposure: 189,
  effectFill: 81,
  effectLayerBlend: "source-over",
  effectLayerOpacity: 100,
  effectScatter: 66,
  effectSeed: 999,
  effectSize: 1,
  effectStyle: "palette-bayer",
  exportImageFormat: "png",
  exportImageResolution: "4k",
  exportIncludeBackground: true,
  finishGlow: 0,
  finishGrain: 12,
  finishNoise: 0,
  finishVignette: 0,
  sourceImage: [] as readonly string[],
  toneBrightness: 100,
  toneContrast: 100,
  toneHue: 0,
  toneSaturation: 100,
} as const;
