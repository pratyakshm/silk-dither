import type { DitherPaletteColors, DitherPalettePreset } from "./dither-types";

export type PalettePresetColors = {
  colors: DitherPaletteColors;
  paper: string;
};

/** Named five-tone ramps, darkest first. "sand" matches docs/reference/target.png. */
export const palettePresets: Record<Exclude<DitherPalettePreset, "custom">, PalettePresetColors> = {
  ash: {
    colors: ["#2f2f33", "#5c5d63", "#9a9ba0", "#cfd0d2", "#f4f4f2"],
    paper: "#ecebe8",
  },
  dusk: {
    colors: ["#3a2a3f", "#6f4f6b", "#b4848f", "#e3b9ae", "#fbebe0"],
    paper: "#f6e2d8",
  },
  moss: {
    colors: ["#2e3527", "#55604a", "#8e977a", "#c9cdb3", "#f2f1e6"],
    paper: "#e9e8da",
  },
  sand: {
    colors: ["#5b4637", "#8f7766", "#c9ae99", "#e6d3c2", "#f9f4ec"],
    paper: "#f3e8dc",
  },
};

export function resolvePalette(
  preset: DitherPalettePreset,
  custom: PalettePresetColors,
): PalettePresetColors {
  return preset === "custom" ? custom : palettePresets[preset];
}
