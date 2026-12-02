import type { DitherRenderSettings } from "./dither-types";
import { createCanvas, get2dContext, stableSettingsKey } from "./dither-utils";
import { SilkFieldRenderer, type SilkFrame } from "./silk/silk-field";

export type SourceFrame = {
  revision: number;
  sourceImage: CanvasImageSource | null;
  streakImage: CanvasImageSource | null;
};

/** True when the silk field is needed: as the source, or for streaks over an image. */
export function needsSilkField(settings: DitherRenderSettings): boolean {
  return settings.sourceMode === "silk" || settings.streaks.amount > 0;
}

export function isSourceAnimated(settings: DitherRenderSettings): boolean {
  return needsSilkField(settings) && settings.silk.drift > 0;
}

/** Draw an image into a canvas of the given size, cropped to fill (CSS object-fit: cover). */
export function drawCover(
  image: CanvasImageSource & { height: number | SVGAnimatedLength; width: number | SVGAnimatedLength },
  target: HTMLCanvasElement,
  width: number,
  height: number,
): void {
  const candidate = image as { naturalHeight?: number; naturalWidth?: number; height: unknown; width: unknown };
  const sourceWidth = Number(candidate.naturalWidth || candidate.width) || width;
  const sourceHeight = Number(candidate.naturalHeight || candidate.height) || height;
  target.width = width;
  target.height = height;
  const context = get2dContext(target);
  if (!context) return;
  const scale = Math.max(width / sourceWidth, height / sourceHeight);
  const drawWidth = sourceWidth * scale;
  const drawHeight = sourceHeight * scale;
  context.drawImage(
    image,
    (width - drawWidth) / 2,
    (height - drawHeight) / 2,
    drawWidth,
    drawHeight,
  );
}

/**
 * Builds the picture the dither reads: the GPU silk field, or the uploaded image cropped to the
 * canvas, plus the streak layer. Caches by settings + time so unchanged frames cost nothing.
 */
export class SourceFrameBuilder {
  private readonly silk = new SilkFieldRenderer();
  private readonly coverCanvas = createCanvas();
  private coverKey = "";
  private coverImage: CanvasImageSource | null = null;
  private silkKey = "";
  private silkFrame: SilkFrame | null = null;
  private frame: SourceFrame = { revision: 0, sourceImage: null, streakImage: null };
  private frameKey = "";

  build({
    height,
    image,
    settings,
    timeSeconds,
    width,
  }: {
    height: number;
    image: HTMLImageElement | null;
    settings: DitherRenderSettings;
    timeSeconds: number;
    width: number;
  }): SourceFrame {
    let silkFrame: SilkFrame | null = null;
    if (needsSilkField(settings)) {
      const key = stableSettingsKey([
        width,
        height,
        settings.silk.angle,
        settings.silk.contrast,
        settings.silk.drift,
        settings.silk.folds,
        settings.silk.scale,
        settings.silk.seed,
        settings.silk.softness,
        settings.silk.warp,
        settings.streaks.amount,
        settings.streaks.density,
        settings.streaks.length,
        settings.streaks.spread,
        settings.palette.join(","),
        settings.silk.drift > 0 ? timeSeconds : 0,
      ]);
      if (key !== this.silkKey) {
        this.silkFrame = this.silk.render({
          height,
          palette: settings.palette,
          silk: settings.silk,
          streaks: settings.streaks,
          timeSeconds,
          width,
        });
        this.silkKey = key;
      }
      silkFrame = this.silkFrame;
    }

    let sourceImage: CanvasImageSource | null = null;
    if (settings.sourceMode === "silk") {
      sourceImage = silkFrame?.source ?? null;
    } else if (image) {
      const key = `${width}x${height}`;
      if (this.coverImage !== image || this.coverKey !== key) {
        drawCover(image, this.coverCanvas, width, height);
        this.coverImage = image;
        this.coverKey = key;
      }
      sourceImage = this.coverCanvas;
    }

    const streakImage = settings.streaks.amount > 0 ? (silkFrame?.streaks ?? null) : null;
    const frameKey = `${this.silkKey}|${settings.sourceMode}|${this.coverKey}`;
    if (
      frameKey !== this.frameKey ||
      sourceImage !== this.frame.sourceImage ||
      streakImage !== this.frame.streakImage
    ) {
      this.frame = { revision: this.frame.revision + 1, sourceImage, streakImage };
      this.frameKey = frameKey;
    }
    return this.frame;
  }

  dispose(): void {
    this.silk.dispose();
    this.silkFrame = null;
    this.silkKey = "";
  }
}
