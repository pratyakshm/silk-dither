import { describe, expect, it } from "vitest";

import { createToolcraftState, toolcraftReducer, type ToolcraftMediaAsset } from "@/toolcraft/runtime";
import { appSchema } from "./app-schema";
import { ditherDefaultCanvasSize, ditherSourceImageTarget } from "./dither-defaults";
import { getDitherSettingsFromValues } from "./dither-settings";

const uploadedAsset: ToolcraftMediaAsset = {
  assetKind: "image",
  dataUrl: "data:image/svg+xml,<svg/>",
  fileName: "upload.svg",
  id: "uploaded-source",
  layerId: "uploaded-source-layer",
  mimeType: "image/svg+xml",
  position: { x: 0, y: 0 },
  size: ditherDefaultCanvasSize,
  sourceTarget: ditherSourceImageTarget,
};

function imageModeState() {
  return toolcraftReducer(createToolcraftState(appSchema), {
    target: "source.mode",
    type: "controls.setValue",
    value: "image",
  });
}

describe("Silk Dither source", () => {
  it("starts in Silk mode with no bundled media and no undo entry", () => {
    const state = createToolcraftState(appSchema);
    expect(state.values["source.mode"]).toBe("silk");
    expect(getDitherSettingsFromValues(state.values).sourceMode).toBe("silk");
    expect(state.mediaAssets).toEqual([]);
    expect(state.values[ditherSourceImageTarget]).toEqual([]);
    expect(state.history.undo).toEqual([]);
  });

  it("switches to Image mode and back with undo", () => {
    const image = imageModeState();
    expect(getDitherSettingsFromValues(image.values).sourceMode).toBe("image");
    const silk = toolcraftReducer(image, { type: "history.undo" });
    expect(getDitherSettingsFromValues(silk.values).sourceMode).toBe("silk");
  });

  it("imports, removes, undoes, and redoes an uploaded image", () => {
    const imported = toolcraftReducer(imageModeState(), {
      asset: uploadedAsset,
      type: "media.import",
    });
    expect(imported.mediaAssets).toHaveLength(1);
    expect(imported.mediaAssets[0]?.fileName).toBe("upload.svg");

    const removed = toolcraftReducer(imported, { mediaId: uploadedAsset.id, type: "media.delete" });
    expect(removed.mediaAssets).toEqual([]);
    const undone = toolcraftReducer(removed, { type: "history.undo" });
    expect(undone.mediaAssets).toHaveLength(1);
    const redone = toolcraftReducer(undone, { type: "history.redo" });
    expect(redone.mediaAssets).toEqual([]);
  });

  it("clears the upload and returns to Silk on Source reset and global reset", () => {
    const imported = toolcraftReducer(imageModeState(), {
      asset: uploadedAsset,
      type: "media.import",
    });

    const sectionReset = toolcraftReducer(imported, {
      targets: [ditherSourceImageTarget, "source.mode"],
      type: "controls.resetTargets",
    });
    expect(sectionReset.mediaAssets).toEqual([]);
    expect(sectionReset.values["source.mode"]).toBe("silk");

    const globalReset = toolcraftReducer(imported, { type: "controls.reset" });
    expect(globalReset.mediaAssets).toEqual([]);
    expect(globalReset.values["source.mode"]).toBe("silk");
  });
});
