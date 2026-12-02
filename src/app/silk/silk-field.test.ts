import { describe, expect, it } from "vitest";

import type { SilkFieldSettings } from "../dither-types";
import {
  SilkFieldRenderer,
  getSilkSourceSize,
  getStreakLayerSize,
  isSilkAnimated,
} from "./silk-field";

const silk: SilkFieldSettings = {
  angle: 200,
  contrast: 60,
  drift: 0,
  folds: 55,
  scale: 38,
  seed: 4217,
  softness: 58,
  warp: 62,
};

describe("silk field helpers", () => {
  it("keeps small sizes unchanged", () => {
    expect(getSilkSourceSize(790, 852)).toEqual({ width: 790, height: 852 });
    expect(getStreakLayerSize(790, 852)).toEqual({ width: 790, height: 852 });
  });

  it("caps the source long side at 1536 keeping aspect", () => {
    expect(getSilkSourceSize(3840, 2160)).toEqual({ width: 1536, height: 864 });
    expect(getSilkSourceSize(2160, 3840)).toEqual({ width: 864, height: 1536 });
    expect(getSilkSourceSize(1536, 1536)).toEqual({ width: 1536, height: 1536 });
  });

  it("caps the streak layer long side at 4096 keeping aspect", () => {
    expect(getStreakLayerSize(7680, 4320)).toEqual({ width: 4096, height: 2304 });
    expect(getStreakLayerSize(2048, 2048)).toEqual({ width: 2048, height: 2048 });
  });

  it("never returns zero or non-finite sizes", () => {
    expect(getSilkSourceSize(0, 0)).toEqual({ width: 1, height: 1 });
    expect(getStreakLayerSize(Number.NaN, 100)).toEqual({ width: 1, height: 100 });
    const tall = getSilkSourceSize(1, 100000);
    expect(tall.height).toBe(1536);
    expect(tall.width).toBeGreaterThanOrEqual(1);
  });

  it("is animated only when drift is above zero", () => {
    expect(isSilkAnimated({ ...silk, drift: 0 })).toBe(false);
    expect(isSilkAnimated({ ...silk, drift: 1 })).toBe(true);
    expect(isSilkAnimated({ ...silk, drift: 100 })).toBe(true);
  });
});

describe("SilkFieldRenderer without WebGL", () => {
  it("returns null instead of throwing and disposes cleanly", () => {
    const renderer = new SilkFieldRenderer();
    const frame = renderer.render({
      height: 852,
      palette: ["#5b4637", "#8f7766", "#c9ae99", "#e6d3c2", "#f9f4ec"],
      silk,
      streaks: { amount: 45, density: 40, length: 60, spread: 50 },
      timeSeconds: 0,
      width: 790,
    });
    expect(frame).toBeNull();
    expect(() => renderer.dispose()).not.toThrow();
  });
});
