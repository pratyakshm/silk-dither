import { describe, expect, it } from "vitest";

import { getToolcraftControlOrderTargets } from "./app-acceptance";
import { appPerformance } from "./app-performance";
import { appSchema } from "./app-schema";

function getProductControlDefaults(): Record<string, unknown> {
  return Object.fromEntries(
    (appSchema.panels.controls?.sections ?? []).flatMap((section) =>
      Object.values(section.controls)
        .filter((control) => Boolean(control.target))
        .map((control) => [control.target, control.defaultValue]),
    ),
  );
}

describe("appSchema", () => {
  it("publishes the Silk Dither Toolcraft product contract", () => {
    expect(appSchema.canvas.draggable).toBe(true);
    expect(appSchema.canvas.enabled).toBe(true);
    expect(appSchema.canvas.size).toEqual({ height: 2048, unit: "px", width: 1896 });
    expect(appSchema.canvas.sizing).toEqual({ mode: "editable-output" });
    expect(appSchema.canvas.renderScale.enabled).toBe(true);
    expect(appSchema.canvas.upload).toBe(true);
    expect(appSchema.panels.controls?.title).toBe("Silk Dither");
    expect(appSchema.panels.layers).toBeUndefined();
    expect(appSchema.panels.timeline).toBeUndefined();
    expect(appSchema.settingsTransfer.enabled).toBe(true);
    expect(appSchema.persistence.storage).toBe("localStorage");
    if (appSchema.persistence.storage !== "localStorage") {
      throw new Error("Silk Dither persistence must use localStorage.");
    }
    expect(appSchema.persistence.key).toBe("toolcraft:silk-dither:state:v1");
    expect(appSchema.persistence.version).toBe(1);
    expect(appSchema.toolbar).toEqual({
      history: true,
      radar: true,
      theme: true,
      zoom: true,
    });
    expect(appSchema.assembly.components).toEqual([
      "canvas",
      "controlsPanel",
      "toolbar",
    ]);
    expect(appSchema.assembly.capabilities).toEqual(
      expect.arrayContaining([
        "canvas.renderScale",
        "canvas.draggable",
        "canvas.upload",
        "controls.panel",
        "controls.defaults",
        "history.undoRedo",
        "panels.draggable",
        "panels.snap",
        "panels.doubleClickReset",
        "toolbar.history",
        "toolbar.radar",
        "toolbar.theme",
        "toolbar.zoom",
      ]),
    );
    expect(appSchema.assembly.capabilities).not.toContain("timeline.playback");
    expect(appSchema.assembly.capabilities).not.toContain("timeline.keyframes");
    expect(appSchema.assembly.commands).toEqual(
      expect.arrayContaining([
        "canvas.center",
        "canvas.setViewport",
        "canvas.zoomIn",
        "controls.reset",
        "controls.setValue",
        "history.undo",
        "media.delete",
        "media.import",
      ]),
    );
    expect(appSchema.assembly.commands).not.toContain("timeline.setCurrentTime");
  });

  it("uses the Silk Dither defaults tuned toward the reference image", () => {
    expect(getProductControlDefaults()).toMatchObject({
      "appearance.background": { hex: "#F3E8DC" },
      "bayer.bias": 0,
      "bayer.cell": 10,
      "bayer.gap": 0,
      "bayer.gapFill": "posterize",
      "bayer.matrix": "4",
      "bayer.shape": "square",
      "canvas.renderScale": 2,
      "canvas.size.height": 2048,
      "canvas.size.width": 1896,
      "chroma.angle": 25,
      "chroma.split": 0,
      "duotone.base": { hex: "#090A13" },
      "duotone.pixels": { hex: "#F7C66C" },
      "duotone.preset": "off",
      "effect.ascii.customGlyphs": "",
      "effect.ascii.glyphs": "hacker",
      "effect.ascii.mode": "filled",
      "effect.density": 8,
      "effect.exposure": 189,
      "effect.fill": 81,
      "effect.layer.blend": "source-over",
      "effect.layer.opacity": 100,
      "effect.scatter": 66,
      "effect.seed": 999,
      "effect.size": 1,
      "effect.style": "palette-bayer",
      "export.image.format": "png",
      "export.image.resolution": "4k",
      "export.includeBackground": true,
      "finish.glow": 0,
      "finish.grain": 12,
      "finish.noise": 0,
      "finish.vignette": 0,
      "palette.c1": { hex: "#5B4637" },
      "palette.c2": { hex: "#8F7766" },
      "palette.c3": { hex: "#C9AE99" },
      "palette.c4": { hex: "#E6D3C2" },
      "palette.c5": { hex: "#F9F4EC" },
      "palette.paper": { hex: "#F3E8DC" },
      "palette.preset": "sand",
      "silk.angle": 200,
      "silk.contrast": 60,
      "silk.drift": 0,
      "silk.folds": 55,
      "silk.scale": 38,
      "silk.seed": 4217,
      "silk.softness": 58,
      "silk.warp": 62,
      "source.image": [],
      "source.mode": "silk",
      "streak.amount": 30,
      "streak.density": 40,
      "streak.length": 60,
      "streak.spread": 50,
      "tone.brightness": 100,
      "tone.contrast": 100,
      "tone.hue": 0,
      "tone.saturation": 100,
    });
  });

  it("gates mode-specific controls with visibleWhen", () => {
    const controls = Object.fromEntries(
      (appSchema.panels.controls?.sections ?? []).flatMap((section) =>
        Object.values(section.controls).map((control) => [control.target, control]),
      ),
    );
    const silkSection = appSchema.panels.controls?.sections.find((section) => section.title === "Silk");
    const dotsSection = appSchema.panels.controls?.sections.find((section) => section.title === "Palette Bayer");

    expect(controls["source.image"]?.visibleWhen).toEqual({ equals: "image", target: "source.mode" });
    expect(silkSection?.visibleWhen).toEqual({ equals: "silk", target: "source.mode" });
    expect(dotsSection?.visibleWhen).toEqual({ equals: "palette-bayer", target: "effect.style" });
    expect(controls["bayer.gapFill"]?.visibleWhen).toEqual({ greaterThan: 0, target: "bayer.gap" });
    expect(controls["chroma.angle"]?.visibleWhen).toEqual({ greaterThan: 0, target: "chroma.split" });
    for (const target of ["palette.c1", "palette.c2", "palette.c3", "palette.c4", "palette.c5", "palette.paper"]) {
      expect(controls[target]?.visibleWhen).toEqual({ equals: "custom", target: "palette.preset" });
    }
    for (const target of ["effect.size", "effect.density", "effect.exposure"]) {
      expect(controls[target]?.visibleWhen).toEqual({ notEquals: "palette-bayer", target: "effect.style" });
    }
  });

  it("groups controls by product entity and workflow stage", () => {
    expect(appSchema.panels.controls?.sections.map((section) => section.title)).toEqual([
      "Setup",
      "Source",
      "Image",
      "Silk",
      "Palette",
      "Pixel Effect",
      "Palette Bayer",
      "Streaks",
      "ASCII",
      "Tone",
      "Texture & Lens",
      "Duotone",
      "Layer",
      "Background",
      "Image Export",
      "Export",
    ]);
    expect(appSchema.panels.layers).toBeUndefined();
    expect(appSchema.panels.timeline).toBeUndefined();
  });

  it("keeps the app still-output only", () => {
    expect(appSchema.assembly.capabilities).not.toContain("timeline.playback");
    expect(appSchema.assembly.capabilities).not.toContain("timeline.keyframes");
    expect(appSchema.assembly.commands).not.toContain("timeline.toggleControlKeyframes");
    expect(appSchema.assembly.commands).not.toContain("timeline.moveKeyframe");
  });

  it("publishes the exact visible control order", () => {
    expect(getToolcraftControlOrderTargets(appSchema)).toEqual([
      "runtime.settingsTransfer",
      "canvas.aspectRatio",
      "canvas.size.width",
      "canvas.size.height",
      "canvas.renderScale",
      "source.mode",
      "source.image",
      "silk.seed",
      "silk.randomize",
      "silk.scale",
      "silk.warp",
      "silk.folds",
      "silk.softness",
      "silk.angle",
      "silk.contrast",
      "silk.drift",
      "palette.preset",
      "palette.c1",
      "palette.c2",
      "palette.c3",
      "palette.c4",
      "palette.c5",
      "palette.paper",
      "effect.style",
      "effect.size",
      "effect.fill",
      "effect.density",
      "effect.exposure",
      "effect.toneOpacity",
      "effect.toneOpacityFrom",
      "effect.scatter",
      "effect.seed",
      "bayer.cell",
      "bayer.gap",
      "bayer.gapFill",
      "bayer.matrix",
      "bayer.shape",
      "bayer.bias",
      "bayer.color",
      "bayer.levels",
      "streak.amount",
      "streak.density",
      "streak.length",
      "streak.spread",
      "effect.ascii.mode",
      "effect.ascii.glyphs",
      "effect.ascii.customGlyphs",
      "tone.brightness",
      "tone.contrast",
      "tone.saturation",
      "tone.hue",
      "finish.glow",
      "finish.noise",
      "finish.grain",
      "finish.vignette",
      "chroma.split",
      "chroma.angle",
      "duotone.preset",
      "duotone.pixels",
      "duotone.base",
      "effect.layer.opacity",
      "effect.layer.blend",
      "export.includeBackground",
      "appearance.background",
      "export.image.format",
      "export.image.resolution",
    ]);
  });

  it("declares product performance workload coverage", () => {
    expect(appPerformance.usesCustomRenderer).toBe(true);
    expect(appPerformance.rendererStrategy).toBe("webgl");
    expect(appPerformance.rendererWorkload).toBe("pixel-output");
    expect(appPerformance.scenarios.length).toBeGreaterThan(0);
    expect(appPerformance.workloadTargets).toEqual(
      expect.arrayContaining([
        "source.image",
        "source.mode",
        "silk.scale",
        "silk.drift",
        "bayer.cell",
        "bayer.gapFill",
        "bayer.matrix",
        "streak.amount",
        "streak.density",
        "chroma.split",
        "canvas.aspectRatio",
        "canvas.size.width",
        "canvas.size.height",
        "effect.style",
        "effect.size",
        "effect.fill",
        "effect.density",
        "finish.glow",
        "export.image.resolution",
        "canvas.renderScale",
      ]),
    );
  });
});
