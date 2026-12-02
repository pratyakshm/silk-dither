import { describe, expect, it } from "vitest";

import { getDitherSettingsFromValues } from "../dither-settings";
import {
  imageLuminanceRange,
  quantizeImageColor,
  bayerThreshold,
  createPaletteBayerPlan,
  getBayerIndexMatrix,
  getDotSpans,
  getPaletteBayerCellCount,
  getPaletteBayerGrid,
  getPaletteBayerSubsample,
  nearestPaletteIndex,
  normalizeTone,
  paletteLuminanceRange,
  parseHexColor,
  pickPaletteIndex,
  resolvePaletteBayerGapFill,
} from "./palette-bayer";

const sand = ["#5b4637", "#8f7766", "#c9ae99", "#e6d3c2", "#f9f4ec"] as const;

describe("bayer matrix", () => {
  it("matches the classic 2x2 and 4x4 matrices", () => {
    expect(Array.from(getBayerIndexMatrix(2))).toEqual([0, 2, 3, 1]);
    expect(Array.from(getBayerIndexMatrix(4))).toEqual([
      0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5,
    ]);
  });

  it.each([2, 4, 8])("holds every index once for n=%i", (n) => {
    const sorted = Array.from(getBayerIndexMatrix(n)).sort((a, b) => a - b);
    expect(sorted).toEqual(Array.from({ length: n * n }, (_, index) => index));
  });

  it("normalises thresholds to (i + 0.5) / n² and wraps coordinates", () => {
    expect(bayerThreshold(0, 0, 2)).toBeCloseTo(0.125);
    expect(bayerThreshold(1, 0, 2)).toBeCloseTo(2.5 / 4);
    expect(bayerThreshold(0, 1, 2)).toBeCloseTo(3.5 / 4);
    expect(bayerThreshold(1, 1, 2)).toBeCloseTo(1.5 / 4);
    expect(bayerThreshold(1, 0, 4)).toBeCloseTo(8.5 / 16);
    expect(bayerThreshold(0, 0, 8)).toBeCloseTo(0.5 / 64);
    expect(bayerThreshold(5, 7, 4)).toBe(bayerThreshold(1, 3, 4));
    expect(bayerThreshold(-1, -1, 4)).toBe(bayerThreshold(3, 3, 4));
  });

  it("keeps every threshold strictly inside 0..1", () => {
    for (const n of [2, 4, 8]) {
      for (let y = 0; y < n; y += 1) {
        for (let x = 0; x < n; x += 1) {
          const value = bayerThreshold(x, y, n);
          expect(value).toBeGreaterThan(0);
          expect(value).toBeLessThan(1);
        }
      }
    }
  });
});

describe("pickPaletteIndex", () => {
  it("hits the end tones at 0 and 1", () => {
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        expect(pickPaletteIndex(0, x, y, "8")).toBe(0);
        expect(pickPaletteIndex(1, x, y, "8")).toBe(4);
      }
    }
  });

  it("puts exact palette steps on a single tone", () => {
    for (let level = 0; level <= 4; level += 1) {
      for (let y = 0; y < 4; y += 1) {
        for (let x = 0; x < 4; x += 1) {
          expect(pickPaletteIndex(level / 4, x, y, "4")).toBe(level);
        }
      }
    }
  });

  it("is monotonic in tone for every cell", () => {
    for (const n of ["2", "4", "8"] as const) {
      for (let y = 0; y < 8; y += 1) {
        for (let x = 0; x < 8; x += 1) {
          let previous = 0;
          for (let step = 0; step <= 200; step += 1) {
            const index = pickPaletteIndex(step / 200, x, y, n);
            expect(index).toBeGreaterThanOrEqual(previous);
            previous = index;
          }
        }
      }
    }
  });

  it("mixes the two neighbouring tones in proportion to the fraction", () => {
    // t halfway between tone 1 and 2 → half of a 4x4 tile uses each.
    const counts = [0, 0, 0, 0, 0];
    for (let y = 0; y < 4; y += 1) {
      for (let x = 0; x < 4; x += 1) {
        counts[pickPaletteIndex(0.375, x, y, "4")] += 1;
      }
    }
    expect(counts).toEqual([0, 8, 8, 0, 0]);
  });

  it("shifts tones with bias", () => {
    let darker = 0;
    let neutral = 0;
    let lighter = 0;
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        darker += pickPaletteIndex(0.4, x, y, "8", -30);
        neutral += pickPaletteIndex(0.4, x, y, "8", 0);
        lighter += pickPaletteIndex(0.4, x, y, "8", 30);
      }
    }
    expect(darker).toBeLessThan(neutral);
    expect(lighter).toBeGreaterThan(neutral);
    // +50 is one full palette step.
    expect(pickPaletteIndex(0.5, 0, 0, "4", 50)).toBe(3);
    expect(pickPaletteIndex(0.5, 0, 0, "4", -50)).toBe(1);
  });
});

describe("tone normalisation", () => {
  it("parses hex colours", () => {
    expect(parseHexColor("#5b4637")).toEqual({ b: 0x37, g: 0x46, r: 0x5b });
    expect(parseHexColor("#fff")).toEqual({ b: 255, g: 255, r: 255 });
  });

  it("stretches the palette luminance range to 0..1 in silk mode only", () => {
    const range = paletteLuminanceRange(sand);
    expect(range.min).toBeGreaterThan(0.2);
    expect(range.max).toBeGreaterThan(0.9);
    expect(normalizeTone(range.min, "silk", range)).toBeCloseTo(0);
    expect(normalizeTone(range.max, "silk", range)).toBeCloseTo(1);
    expect(normalizeTone(range.min, "image", range)).toBeCloseTo(range.min);
  });
});

describe("palette-bayer plan", () => {
  const settings = {
    ...getDitherSettingsFromValues({}),
    bayerCell: 8.5,
    style: "palette-bayer" as const,
  };
  const css = { cssHeight: 852, cssWidth: 790 };

  it("snaps cells to whole counts at preview scale", () => {
    const dims = { ...css, pixelHeight: 852, pixelWidth: 790 };
    const grid = getPaletteBayerGrid(8.5, dims);
    expect(grid.cellsX).toBe(93);
    expect(grid.cellsY).toBe(100);
    expect(dims.pixelWidth / grid.cellsX).toBeCloseTo(8.5, 1);

    const plan = createPaletteBayerPlan({ ...dims, renderMode: "preview", settings });
    expect(plan.sampleWidth).toBe(grid.cellsX * grid.subsample);
    expect(plan.sampleHeight).toBe(grid.cellsY * grid.subsample);
    expect(plan.outputWidth).toBe(790);
    expect(plan.contextScaleX).toBe(1);
  });

  it("keeps the same grid when exporting at a larger size", () => {
    const preview = getPaletteBayerGrid(8.5, { ...css, pixelHeight: 1704, pixelWidth: 1580 });
    const exportDims = { ...css, pixelHeight: 4141, pixelWidth: 3840 };
    const exported = getPaletteBayerGrid(8.5, exportDims);
    expect(preview.cellsX).toBe(93);
    expect(exported.cellsX).toBe(93);
    expect(exported.cellsY).toBe(preview.cellsY);
    expect(3840 / exported.cellsX).toBeCloseTo(8.5 * (3840 / 790), 0);
    expect(exported.subsample).toBe(8);

    const plan = createPaletteBayerPlan({ ...exportDims, renderMode: "export", settings });
    expect(plan.outputWidth).toBe(3840);
    expect(plan.sampleWidth).toBe(93 * 8);
  });

  it("never returns zero cells", () => {
    expect(getPaletteBayerCellCount(80, 10, 10)).toBe(1);
    expect(getPaletteBayerCellCount(2, 0, 0)).toBe(1);
    expect(getPaletteBayerSubsample(1)).toBe(1);
  });

  it("gives every dot the same integer size inside its cell", () => {
    const { dotSize, starts } = getDotSpans(93, 790 / 93, 18);
    expect(dotSize).toBe(7);
    for (let index = 0; index < starts.length; index += 1) {
      const cellStart = (index * 790) / 93;
      expect(starts[index]).toBeGreaterThanOrEqual(Math.floor(cellStart));
      expect(starts[index] + dotSize).toBeLessThanOrEqual(Math.ceil(cellStart + 790 / 93));
    }
  });
});

describe("gap fill", () => {
  it("posterizes to the nearest tone without dithering", () => {
    expect(nearestPaletteIndex(0.1)).toBe(0);
    expect(nearestPaletteIndex(0.13)).toBe(1);
    expect(nearestPaletteIndex(1)).toBe(4);
    expect(nearestPaletteIndex(0.5, 50)).toBe(3);
  });

  it("defaults to posterize and accepts an optional setting", () => {
    expect(resolvePaletteBayerGapFill({})).toBe("posterize");
    expect(resolvePaletteBayerGapFill({ bayerGapFill: "paper" })).toBe("paper");
    expect(resolvePaletteBayerGapFill({ bayerGapFill: "nope" })).toBe("posterize");
  });

  it("auto-levels uploaded images to their 2..98 percentile luminance", () => {
    const pixels = (values: number[]) =>
      Uint8ClampedArray.from(values.flatMap((v) => [v, v, v, 255]));
    const ramp = pixels(Array.from({ length: 100 }, (_, i) => 100 + i));
    const range = imageLuminanceRange(ramp);
    expect(range.min).toBeCloseTo(101 / 255, 2);
    expect(range.max).toBeCloseTo(197 / 255, 2);
    expect(imageLuminanceRange(pixels([128, 129, 130]))).toEqual({ max: 1, min: 0 });
    expect(imageLuminanceRange(new Uint8ClampedArray([9, 9, 9, 0]))).toEqual({ max: 1, min: 0 });
  });
});

describe("quantizeImageColor", () => {
  it("snaps RGB channels to the level grid", () => {
    const [r, g, b] = quantizeImageColor(200, 100, 10, 0.5, "rgb", 2, 0.5);
    expect([r, g, b]).toEqual([255, 0, 0]);
  });

  it("keeps the source hue in Luma mode and stays inside the given span", () => {
    const span = { max: 0.9, min: 0.3 };
    const [r, g, b] = quantizeImageColor(180, 140, 110, 0, "luma", 4, 0.1, span);
    const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    expect(lum).toBeCloseTo(0.3, 2);
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(b);
  });
});
