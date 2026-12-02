import * as React from "react";

import {
  createToolcraftPngExportCanvas,
  shouldIncludeToolcraftPreviewBackground,
  type ToolcraftState,
} from "@/toolcraft/runtime";
import { useToolcraft } from "@/toolcraft/runtime/react";

import {
  createDitherPreviewRenderPhases,
  DitherRenderEngine,
  drawDitherOutput,
  getDitherExportExtension,
  getDitherExportMimeType,
  getDitherSettingsFromValues,
  renderDitherImageToCanvas,
} from "./dither-effect";
import { ditherSourceImageTarget } from "./dither-defaults";
import type { DitherRenderSettings } from "./dither-types";
import { isSourceAnimated, SourceFrameBuilder } from "./source-frame";

const renderScaleTarget = "canvas.renderScale";
const previewRenderIntervalMs = 40;

type DitherPreviewRenderRequest = Omit<
  Parameters<typeof renderDitherImageToCanvas>[0],
  "sourceImage" | "sourceRevision" | "streakImage"
> & {
  image: HTMLImageElement | null;
  timeSeconds: number;
};

/** Keep the same settings object while values are equal, so effects only rerun on real change. */
function useStableSettings(settings: DitherRenderSettings): DitherRenderSettings {
  const ref = React.useRef<{ json: string; value: DitherRenderSettings } | null>(null);
  const json = JSON.stringify(settings);
  if (!ref.current || ref.current.json !== json) {
    ref.current = { json, value: settings };
  }
  return ref.current.value;
}

/** Silk time for the animated drift. Pauses while the tab is hidden or a pointer is down. */
function useSilkClock(settings: DitherRenderSettings): number {
  const animated = isSourceAnimated(settings);
  const speed = settings.silk.drift / 100;
  const [time, setTime] = React.useState(0);
  const timeRef = React.useRef(0);

  React.useEffect(() => {
    if (!animated) return undefined;
    let frame = 0;
    let last = window.performance.now();
    let pointerDown = false;
    const onDown = () => {
      pointerDown = true;
    };
    const onUp = () => {
      pointerDown = false;
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onUp, true);
    const tick = (now: number) => {
      const elapsed = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (!pointerDown && !document.hidden) {
        timeRef.current += elapsed * speed;
        setTime(timeRef.current);
      }
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onUp, true);
    };
  }, [animated, speed]);

  // Drift 0 freezes on the current frame instead of snapping back to the start.
  return time;
}

let lastSilkTimeSeconds = 0;

/** Time of the frame currently on screen, so PNG export matches what the user sees. */
export function getCurrentSilkTimeSeconds(): number {
  return lastSilkTimeSeconds;
}

function getSourceMediaAsset(state: ToolcraftState) {
  return (
    state.mediaAssets.find((asset) => asset.sourceTarget === ditherSourceImageTarget) ??
    null
  );
}

function getRenderScale(state: ToolcraftState): number {
  const value = Number(
    state.values[renderScaleTarget] ?? state.schema.canvas.renderScale.defaultValue ?? 1,
  );

  return Number.isFinite(value)
    ? Math.min(state.schema.canvas.renderScale.max, Math.max(state.schema.canvas.renderScale.min, value))
    : 1;
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    let settled = false;

    const finish = () => {
      if (settled) {
        return;
      }

      settled = true;
      resolve(image);
    };
    const fail = () => {
      if (settled) {
        return;
      }

      settled = true;
      reject(new Error("Could not load source image."));
    };

    image.addEventListener("load", finish, { once: true });
    image.addEventListener("error", fail, { once: true });
    image.decoding = "async";
    image.src = dataUrl;

    if (typeof image.decode === "function") {
      void image.decode().then(finish, () => {
        if (image.complete && image.naturalWidth > 0) {
          finish();
        }
      });
    }
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
          return;
        }

        reject(new Error("Could not encode exported image."));
      },
      mimeType,
      quality,
    );
  });
}

function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");

  anchor.href = url;
  anchor.download = fileName;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function DitherRenderer(): React.JSX.Element {
  const { state } = useToolcraft();
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const engineRef = React.useRef<DitherRenderEngine | null>(null);
  const latestPreviewRequestRef = React.useRef<DitherPreviewRenderRequest | null>(null);
  const previewFrameRef = React.useRef<number | null>(null);
  const previewTimeoutRef = React.useRef<number | null>(null);
  const lastPreviewPaintAtRef = React.useRef(Number.NEGATIVE_INFINITY);
  if (!engineRef.current) {
    engineRef.current = new DitherRenderEngine();
  }
  const sourceAsset = getSourceMediaAsset(state);
  const [sourceImage, setSourceImage] = React.useState<HTMLImageElement | null>(null);
  const includePreviewBackground = shouldIncludeToolcraftPreviewBackground({ state });
  const settings = useStableSettings({
    ...getDitherSettingsFromValues(state.values),
    includeBackground: includePreviewBackground,
  });
  const timeSeconds = useSilkClock(settings);
  const sourceBuilderRef = React.useRef<SourceFrameBuilder | null>(null);
  const renderScale = getRenderScale(state);
  const cssWidth = Math.max(1, state.canvas.size.width);
  const cssHeight = Math.max(1, state.canvas.size.height);
  const pixelWidth = Math.max(1, Math.round(cssWidth * renderScale));
  const pixelHeight = Math.max(1, Math.round(cssHeight * renderScale));

  React.useEffect(() => {
    let active = true;

    if (!sourceAsset?.dataUrl || settings.sourceMode !== "image") {
      setSourceImage(null);
      return () => {
        active = false;
      };
    }

    void loadImage(sourceAsset.dataUrl).then(
      (image) => {
        if (active) {
          setSourceImage(image);
        }
      },
      () => {
        if (active) {
          setSourceImage(null);
        }
      },
    );

    return () => {
      active = false;
    };
  }, [settings.sourceMode, sourceAsset?.dataUrl]);

  React.useEffect(() => {
    const canvas = canvasRef.current;

    if (!canvas) {
      return undefined;
    }

    latestPreviewRequestRef.current = {
      cssHeight,
      cssWidth,
      engine: engineRef.current ?? undefined,
      pixelHeight,
      image: sourceImage,
      pixelWidth,
      settings,
      target: canvas,
      timeSeconds,
    };

    if (previewFrameRef.current !== null || previewTimeoutRef.current !== null) {
      return undefined;
    }

    const paintLatestPreview = () => {
      previewFrameRef.current = null;
      const request = latestPreviewRequestRef.current;

      if (!request) {
        return;
      }

      const { image, timeSeconds: frameTime, ...renderRequest } = request;
      // Created lazily: StrictMode's unmount/remount disposes the previous builder.
      sourceBuilderRef.current ??= new SourceFrameBuilder();
      const frame = sourceBuilderRef.current.build({
        height: renderRequest.pixelHeight,
        image,
        settings: renderRequest.settings,
        timeSeconds: frameTime,
        width: renderRequest.pixelWidth,
      });
      lastSilkTimeSeconds = frameTime;
      const phases = createDitherPreviewRenderPhases({
        ...renderRequest,
        sourceImage: frame.sourceImage,
        sourceRevision: frame.revision,
        streakImage: frame.streakImage,
      });
      const paintNextPhase = () => {
        previewFrameRef.current = null;

        const phase = phases.next();
        if (!phase.done) {
          phase.value();
          previewFrameRef.current = window.requestAnimationFrame(paintNextPhase);
          return;
        }

        lastPreviewPaintAtRef.current = window.performance.now();
        if (latestPreviewRequestRef.current !== request) {
          previewFrameRef.current = window.requestAnimationFrame(paintLatestPreview);
        }
      };

      paintNextPhase();
    };
    const requestPreviewFrame = () => {
      previewTimeoutRef.current = null;
      previewFrameRef.current = window.requestAnimationFrame(paintLatestPreview);
    };
    const elapsed = window.performance.now() - lastPreviewPaintAtRef.current;
    const delay = Math.max(0, previewRenderIntervalMs - elapsed);

    if (delay === 0) {
      requestPreviewFrame();
    } else {
      previewTimeoutRef.current = window.setTimeout(requestPreviewFrame, delay);
    }

    return undefined;
  }, [cssHeight, cssWidth, pixelHeight, pixelWidth, settings, sourceImage, timeSeconds]);

  React.useEffect(
    () => () => {
      latestPreviewRequestRef.current = null;
      if (previewTimeoutRef.current !== null) {
        window.clearTimeout(previewTimeoutRef.current);
        previewTimeoutRef.current = null;
      }
      if (previewFrameRef.current !== null) {
        window.cancelAnimationFrame(previewFrameRef.current);
        previewFrameRef.current = null;
      }
      lastPreviewPaintAtRef.current = Number.NEGATIVE_INFINITY;
      sourceBuilderRef.current?.dispose();
      sourceBuilderRef.current = null;
    },
    [],
  );

  return (
    <canvas
      aria-label="Dither output"
      className="block h-full w-full"
      data-dither-output-canvas=""
      data-dither-source={
        settings.sourceMode === "silk" ? "silk" : sourceAsset ? "custom" : "empty"
      }
      data-toolcraft-product-output=""
      ref={canvasRef}
      style={{
        height: "100%",
        imageRendering: settings.style === "characters" ? "auto" : "pixelated",
        width: "100%",
      }}
    />
  );
}

export async function exportDitherImage(
  state: ToolcraftState,
  reportProgress: (progress: number) => void,
): Promise<void> {
  const settings = getDitherSettingsFromValues(state.values);
  const imageResolution =
    state.values["export.image.resolution"] === "2k" ||
    state.values["export.image.resolution"] === "4k" ||
    state.values["export.image.resolution"] === "8k"
      ? state.values["export.image.resolution"]
      : settings.imageResolution;
  const sourceAsset = settings.sourceMode === "image" ? getSourceMediaAsset(state) : null;
  const image = sourceAsset ? await loadImage(sourceAsset.dataUrl) : null;
  const sourceBuilder = new SourceFrameBuilder();
  const exportTimeSeconds = getCurrentSilkTimeSeconds();

  reportProgress(0.2);

  const exportCanvas = createToolcraftPngExportCanvas({
    background: settings.background,
    includeBackground: settings.includeBackground,
    resolution: imageResolution,
    state,
    render: ({ context, cssHeight, cssWidth, pixelHeight, pixelWidth }) => {
      const frame = sourceBuilder.build({
        height: pixelHeight,
        image,
        settings,
        timeSeconds: exportTimeSeconds,
        width: pixelWidth,
      });
      context.save();
      context.setTransform(1, 0, 0, 1, 0, 0);
      drawDitherOutput({
        cssHeight,
        cssWidth,
        pixelHeight,
        pixelWidth,
        renderMode: "export",
        settings: {
          ...settings,
          includeBackground: settings.includeBackground,
        },
        sourceImage: frame.sourceImage,
        sourceRevision: frame.revision,
        streakImage: frame.streakImage,
        targetContext: context,
      });
      context.restore();
    },
  });
  sourceBuilder.dispose();

  reportProgress(0.72);

  const mimeType = getDitherExportMimeType(settings.imageFormat);
  const blob = await canvasToBlob(
    exportCanvas,
    mimeType,
    settings.imageFormat === "jpg" ? 0.92 : undefined,
  );
  exportCanvas.width = 1;
  exportCanvas.height = 1;

  reportProgress(0.92);
  downloadBlob(blob, `silk-dither-${settings.silk.seed}.${getDitherExportExtension(settings.imageFormat)}`);
  reportProgress(1);
}
