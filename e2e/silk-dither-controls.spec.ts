import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { appPerformance } from "../src/app/app-performance";
import {
  applyToolcraftPerformanceWorkloadFixture,
  dragToolcraftSliderToPerformanceStressValue,
  dragToolcraftSliderToValue,
  expectToolcraftScenarioPerformanceBudget,
  expectToolcraftSegmentedControlCellsPreservePadding,
  getToolcraftControlSection,
  getToolcraftFieldByLabel,
  getToolcraftPerformanceStressValue,
  measureToolcraftInteraction,
  waitForToolcraftAnimationFrames,
  withToolcraftControlSection,
  type ToolcraftStressFixtureAppliers,
} from "./performance-helpers";
import {
  expectToolcraftProductObservableToChange,
  getToolcraftProductObservableSnapshot,
} from "./product-observable-helpers";

/*
 * Browser acceptance and performance coverage for the Silk Dither additions:
 * Source mode, Silk, Palette, Dots (palette Bayer), Streaks, RGB split and the
 * editable canvas size. Every test drives the real controls panel and reads
 * the product canvas ([data-dither-output-canvas]).
 */

const productCanvasSelector = "[data-dither-output-canvas]";
const sourcePngFixturePath = join(
  dirname(fileURLToPath(import.meta.url)),
  "fixtures/source-gradient.png",
);

const paletteColorLabels = ["Shadow", "Dark", "Mid", "Light", "Highlight", "Paper"] as const;

const gapFillLabels: Record<string, string> = {
  paper: "Paper",
  posterize: "Tone",
  source: "Smooth",
};

const matrixLabels: Record<string, string> = {
  "2": "2×2",
  "4": "4×4",
  "8": "8×8",
};

const shapeLabels: Record<string, string> = {
  round: "Round",
  square: "Square",
};

const palettePresetLabels: Record<string, string> = {
  ash: "Ash",
  custom: "Custom",
  dusk: "Dusk",
  moss: "Moss",
  sand: "Sand",
};

type MediaFixture = {
  height: number;
  width: number;
};

async function openSilkDither(page: Page): Promise<void> {
  await page.goto("/");
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();

  await expect(page.locator('[data-slot="toolcraft-runtime-app"]')).toBeVisible();
  await expect(page.getByRole("application", { name: "Canvas viewport" })).toBeVisible();
  await expect(page.locator(productCanvasSelector)).toBeVisible();
  await expect(page.locator(productCanvasSelector)).toHaveAttribute("data-dither-source", "silk");
  await waitForDitherRender(page, 12);
}

async function waitForDitherRender(page: Page, frameCount = 6): Promise<void> {
  await waitForToolcraftAnimationFrames(page, frameCount);
  await expect(page.locator(productCanvasSelector)).toBeVisible();
}

/** Pixel hash of the product canvas from the shared product observable snapshot. */
async function readCanvasPixelHash(page: Page): Promise<string> {
  const snapshot = JSON.parse(
    await getToolcraftProductObservableSnapshot(page, { selector: productCanvasSelector }),
  ) as { canvases: Array<{ hash?: string }> };

  return snapshot.canvases[0]?.hash ?? "";
}

async function readCanvasBackingSize(page: Page): Promise<{ height: number; width: number }> {
  return page.locator(productCanvasSelector).evaluate((element) => ({
    height: (element as HTMLCanvasElement).height,
    width: (element as HTMLCanvasElement).width,
  }));
}

async function sectionField(page: Page, section: string, label: string): Promise<Locator> {
  return withToolcraftControlSection(page, section, () => getToolcraftFieldByLabel(page, label));
}

async function dragSectionSlider(
  page: Page,
  section: string,
  label: string,
  value: number,
): Promise<void> {
  await withToolcraftControlSection(page, section, () =>
    dragToolcraftSliderToValue(page, label, value),
  );
  await waitForDitherRender(page);
}

async function readSectionSliderValue(page: Page, section: string, label: string): Promise<number> {
  const field = await sectionField(page, section, label);

  return field
    .locator('input[type="range"], [role="slider"]')
    .first()
    .evaluate((element) =>
      Number(element.getAttribute("aria-valuenow") ?? (element as HTMLInputElement).value),
    );
}

async function expectSectionFieldHidden(page: Page, section: string, label: string): Promise<void> {
  await expect(
    getToolcraftControlSection(page, section)
      .locator('[data-slot="field"]')
      .filter({
        has: page.locator(`[data-slot="template-field-label-text"][title="${label}"]`),
      }),
  ).toHaveCount(0);
}

async function chooseSelectOption(page: Page, field: Locator, optionLabel: string): Promise<void> {
  await field.locator('[data-slot="select-trigger"]').first().click();
  await clickOpenSelectItem(page, optionLabel);
  await waitForDitherRender(page);
}

/** Clicks an item in the currently open select popup (closed popups stay mounted). */
async function clickOpenSelectItem(page: Page, optionLabel: string): Promise<void> {
  const escaped = optionLabel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  await page
    .locator('[data-slot="select-item"]')
    .filter({ hasText: new RegExp(`^\\s*${escaped}\\s*$`) })
    .filter({ visible: true })
    .first()
    .click();
}

async function selectSectionOption(
  page: Page,
  section: string,
  label: string,
  optionLabel: string,
): Promise<void> {
  await chooseSelectOption(page, await sectionField(page, section, label), optionLabel);
}

async function clickSegment(
  page: Page,
  section: string,
  label: string,
  optionLabel: string,
): Promise<void> {
  const field = await sectionField(page, section, label);
  const item = field.getByRole("button", { exact: true, name: optionLabel });

  await item.click();
  await expect(item).toHaveAttribute("aria-pressed", "true");
  await waitForDitherRender(page);
}

async function setPaletteColor(page: Page, label: string, hex: string): Promise<void> {
  const input = getToolcraftControlSection(page, "Palette").getByLabel(`${label} hex`, {
    exact: true,
  });

  await expect(input).toBeVisible();
  await input.fill(hex);
  await input.press("Enter");
  await waitForDitherRender(page);
}

async function uploadSourcePng(page: Page): Promise<void> {
  const chooserPromise = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: /Browse image file|Replace image file/ }).click();
  const chooser = await chooserPromise;

  await chooser.setFiles({
    buffer: await readFile(sourcePngFixturePath),
    mimeType: "image/png",
    name: "source-gradient.png",
  });
  await waitForDitherRender(page, 12);
}

function makeGradientSvg(width: number, height: number, label: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#f83b75"/>
        <stop offset="0.5" stop-color="#f4d35e"/>
        <stop offset="1" stop-color="#1e40af"/>
      </linearGradient>
    </defs>
    <rect width="${width}" height="${height}" fill="url(#g)"/>
    <circle cx="${width * 0.3}" cy="${height * 0.4}" r="${Math.min(width, height) * 0.18}" fill="#111111"/>
    <text x="${width * 0.08}" y="${height * 0.86}" fill="#101010" font-family="monospace" font-size="${Math.max(22, Math.round(width / 18))}">${label}</text>
  </svg>`;
}

function mediaFixtureFromValue(value: unknown): MediaFixture {
  const record = value as Partial<MediaFixture>;
  const width = Number(record.width);
  const height = Number(record.height);

  return {
    height: Number.isFinite(height) && height > 0 ? Math.round(height) : 1080,
    width: Number.isFinite(width) && width > 0 ? Math.round(width) : 1920,
  };
}

const allWorkloadAppliers: ToolcraftStressFixtureAppliers = {
  renderScale: async (value, { page }) => {
    await dragToolcraftSliderToValue(page, "Resolution scale", Number(value));
    await waitForDitherRender(page);
  },
  sourceMedia: async (value, { page, scenarioId }) => {
    const { height, width } = mediaFixtureFromValue(value);

    await clickSegment(page, "Source", "Source", "Image");
    const chooserPromise = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: /Browse image file|Replace image file/ }).click();
    const chooser = await chooserPromise;

    await chooser.setFiles({
      buffer: Buffer.from(makeGradientSvg(width, height, scenarioId)),
      mimeType: "image/svg+xml",
      name: `${scenarioId}-${width}x${height}.svg`,
    });
    await waitForDitherRender(page, 12);
    await expect(page.locator(productCanvasSelector)).toHaveAttribute(
      "data-dither-source",
      "custom",
    );
  },
  sourceMode: async (value, { page }) => {
    await clickSegment(page, "Source", "Source", value === "image" ? "Image" : "Silk");
  },
};

function workloadAppliers(...keys: string[]): ToolcraftStressFixtureAppliers {
  return Object.fromEntries(keys.map((key) => [key, allWorkloadAppliers[key]!]));
}

// ---------------------------------------------------------------------------
// Browser acceptance: Source and Silk
// ---------------------------------------------------------------------------

test("browser: source mode switches between silk and image output", async ({ page }) => {
  await openSilkDither(page);
  await withToolcraftControlSection(page, "Source", () =>
    expectToolcraftSegmentedControlCellsPreservePadding(page, "Source"),
  );
  const silkBaseline = await readCanvasPixelHash(page);
  await expect(page.getByRole("button", { name: /Browse image file/ })).toHaveCount(0);

  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await clickSegment(page, "Source", "Source", "Image");
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );
  await expect(page.locator(productCanvasSelector)).toHaveAttribute("data-dither-source", "empty");
  await expect(page.getByRole("button", { name: /Browse image file/ })).toBeVisible();

  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await uploadSourcePng(page);
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );
  await expect(page.locator(productCanvasSelector)).toHaveAttribute("data-dither-source", "custom");
  const imageHash = await readCanvasPixelHash(page);
  expect(imageHash).not.toBe(silkBaseline);

  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await clickSegment(page, "Source", "Source", "Silk");
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );
  await expect(page.locator(productCanvasSelector)).toHaveAttribute("data-dither-source", "silk");
  await expect(page.getByRole("button", { name: /Browse image file|Replace image file/ })).toHaveCount(0);
  await expect.poll(() => readCanvasPixelHash(page), { timeout: 10000 }).toBe(silkBaseline);
});

test("browser: silk seed changes product output", async ({ page }) => {
  await openSilkDither(page);
  const baseline = await readCanvasPixelHash(page);
  const seedSlider = (await sectionField(page, "Silk", "Seed"))
    .locator('input[type="range"], [role="slider"]')
    .first();
  const startSeed = await readSectionSliderValue(page, "Silk", "Seed");

  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await seedSlider.focus();
      await page.keyboard.press("ArrowRight");
      await waitForDitherRender(page);
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );
  expect(await readSectionSliderValue(page, "Silk", "Seed")).toBe(startSeed + 1);

  // Same seed, same image: stepping back reproduces the original arrangement.
  await seedSlider.focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => readSectionSliderValue(page, "Silk", "Seed")).toBe(startSeed);
  await expect.poll(() => readCanvasPixelHash(page), { timeout: 10000 }).toBe(baseline);

  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await dragSectionSlider(page, "Silk", "Seed", 1200);
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );
});

test("browser: silk randomize changes seed and product output", async ({ page }) => {
  await openSilkDither(page);
  const seedBefore = await readSectionSliderValue(page, "Silk", "Seed");

  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await getToolcraftControlSection(page, "Silk")
        .getByRole("button", { exact: true, name: "Randomize" })
        .click();
      await waitForDitherRender(page);
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );
  await expect
    .poll(() => readSectionSliderValue(page, "Silk", "Seed"))
    .not.toBe(seedBefore);

  const seedAfterFirst = await readSectionSliderValue(page, "Silk", "Seed");
  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await getToolcraftControlSection(page, "Silk")
        .getByRole("button", { exact: true, name: "Randomize" })
        .click();
      await waitForDitherRender(page);
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );
  await expect
    .poll(() => readSectionSliderValue(page, "Silk", "Seed"))
    .not.toBe(seedAfterFirst);
});

test("browser: silk scale changes product output", async ({ page }) => {
  await openSilkDither(page);
  await getToolcraftProductObservableSnapshot(page, { selector: productCanvasSelector });
  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await dragSectionSlider(page, "Silk", "Scale", 90);
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );
});

test("browser: silk warp changes product output", async ({ page }) => {
  await openSilkDither(page);
  await getToolcraftProductObservableSnapshot(page, { selector: productCanvasSelector });
  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await dragSectionSlider(page, "Silk", "Warp", 5);
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );
});

test("browser: silk folds changes product output", async ({ page }) => {
  await openSilkDither(page);
  await getToolcraftProductObservableSnapshot(page, { selector: productCanvasSelector });
  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await dragSectionSlider(page, "Silk", "Folds", 100);
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );
});

test("browser: silk softness changes product output", async ({ page }) => {
  await openSilkDither(page);
  await getToolcraftProductObservableSnapshot(page, { selector: productCanvasSelector });
  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await dragSectionSlider(page, "Silk", "Softness", 0);
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );
});

test("browser: silk angle changes product output", async ({ page }) => {
  await openSilkDither(page);
  await getToolcraftProductObservableSnapshot(page, { selector: productCanvasSelector });
  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await dragSectionSlider(page, "Silk", "Angle", 60);
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );
});

test("browser: silk light changes product output", async ({ page }) => {
  await openSilkDither(page);
  await getToolcraftProductObservableSnapshot(page, { selector: productCanvasSelector });
  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await dragSectionSlider(page, "Silk", "Light", 100);
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );
});

test("browser: silk drift animates output while zero stays still", async ({ page }) => {
  // Drift re-renders the full 3792x4096 preview every frame, so allow extra time.
  test.setTimeout(90_000);
  await openSilkDither(page);
  await getToolcraftProductObservableSnapshot(page, { selector: productCanvasSelector });
  expect(await readSectionSliderValue(page, "Silk", "Drift")).toBe(0);

  // Drift 0: no transport and no motion, consecutive frames are identical.
  await page.waitForTimeout(500);
  const stillA = await readCanvasPixelHash(page);
  await page.waitForTimeout(1000);
  const stillB = await readCanvasPixelHash(page);
  expect(stillB, "Drift 0 must keep the silk output still").toBe(stillA);

  // Drift above 0: frames keep changing over time without any user input.
  await dragSectionSlider(page, "Silk", "Drift", 100);
  expect(await readSectionSliderValue(page, "Silk", "Drift")).toBeGreaterThan(0);
  await page.mouse.move(0, 0);
  const movingA = await readCanvasPixelHash(page);
  await page.waitForTimeout(1000);
  const movingB = await readCanvasPixelHash(page);
  expect(movingB, "Drift above 0 must animate the silk output").not.toBe(movingA);
  await page.waitForTimeout(1000);
  const movingC = await readCanvasPixelHash(page);
  expect(movingC, "Drift must keep animating without user input").not.toBe(movingB);

  // Back to 0: the slider really reaches 0 and the output freezes again.
  await dragSectionSlider(page, "Silk", "Drift", 0);
  await expect.poll(() => readSectionSliderValue(page, "Silk", "Drift")).toBe(0);
  await page.waitForTimeout(1000);
  const frozenA = await readCanvasPixelHash(page);
  await page.waitForTimeout(1000);
  const frozenB = await readCanvasPixelHash(page);
  expect(frozenB, "Drift 0 must freeze the silk output again").toBe(frozenA);
});

// ---------------------------------------------------------------------------
// Browser acceptance: Palette
// ---------------------------------------------------------------------------

test("browser: palette preset changes product output", async ({ page }) => {
  await openSilkDither(page);
  const sandBaseline = await readCanvasPixelHash(page);
  for (const label of paletteColorLabels) {
    await expectSectionFieldHidden(page, "Palette", label);
  }

  for (const preset of ["ash", "dusk", "moss", "custom"]) {
    await expectToolcraftProductObservableToChange(
      page,
      async () => {
        await selectSectionOption(page, "Palette", "Preset", palettePresetLabels[preset]!);
      },
      { selector: productCanvasSelector, timeoutMs: 10000 },
    );
  }

  for (const label of paletteColorLabels) {
    await expect(
      getToolcraftControlSection(page, "Palette").getByLabel(`${label} hex`, { exact: true }),
    ).toBeVisible();
  }

  // Custom starts from the Sand colours, so choosing Sand again restores the
  // Sand baseline pixels and hides the six colour controls.
  await selectSectionOption(page, "Palette", "Preset", palettePresetLabels.sand!);
  for (const label of paletteColorLabels) {
    await expectSectionFieldHidden(page, "Palette", label);
  }
  await expect.poll(() => readCanvasPixelHash(page), { timeout: 10000 }).toBe(sandBaseline);
});

test("browser: custom palette colors change product output", async ({ page }) => {
  await openSilkDither(page);
  for (const label of paletteColorLabels) {
    await expectSectionFieldHidden(page, "Palette", label);
  }
  await selectSectionOption(page, "Palette", "Preset", "Custom");
  // Paper only shows between dots, so open a gap filled with the paper colour.
  await dragSectionSlider(page, "Palette Bayer", "Gap", 40);
  await clickSegment(page, "Palette Bayer", "Gap Fill", "Paper");
  await getToolcraftProductObservableSnapshot(page, { selector: productCanvasSelector });

  const colors: Record<(typeof paletteColorLabels)[number], string> = {
    Dark: "#1F7A3A",
    Highlight: "#FFE600",
    Light: "#00C2FF",
    Mid: "#E0218A",
    Paper: "#101820",
    Shadow: "#2A0F5C",
  };

  for (const label of paletteColorLabels) {
    await expectToolcraftProductObservableToChange(
      page,
      async () => {
        await setPaletteColor(page, label, colors[label]);
      },
      {
        message: `Changing the custom ${label} colour should recolour the product output.`,
        selector: productCanvasSelector,
        timeoutMs: 10000,
      },
    );
  }

  await selectSectionOption(page, "Palette", "Preset", "Sand");
  for (const label of paletteColorLabels) {
    await expectSectionFieldHidden(page, "Palette", label);
  }
});

// ---------------------------------------------------------------------------
// Browser acceptance: Dots (palette Bayer)
// ---------------------------------------------------------------------------

test("browser: bayer cell changes product output", async ({ page }) => {
  await openSilkDither(page);
  await getToolcraftProductObservableSnapshot(page, { selector: productCanvasSelector });
  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await dragSectionSlider(page, "Palette Bayer", "Cell", 30);
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );

  await selectSectionOption(page, "Pixel Effect", "Style", "Pixel Art");
  await expect(getToolcraftControlSection(page, "Palette Bayer")).toHaveCount(0);
  await expect(
    page.locator('[data-slot="template-field-label-text"][title="Cell"]'),
  ).toHaveCount(0);
});

test("browser: bayer gap changes product output", async ({ page }) => {
  await openSilkDither(page);
  await getToolcraftProductObservableSnapshot(page, { selector: productCanvasSelector });
  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await dragSectionSlider(page, "Palette Bayer", "Gap", 45);
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );
  expect(await readSectionSliderValue(page, "Palette Bayer", "Gap")).toBeGreaterThan(0);
});

test("browser: bayer gap fill changes product output", async ({ page }) => {
  await openSilkDither(page);
  await expectSectionFieldHidden(page, "Palette Bayer", "Gap Fill");
  await dragSectionSlider(page, "Palette Bayer", "Gap", 45);
  await expect(await sectionField(page, "Palette Bayer", "Gap Fill")).toBeVisible();
  await withToolcraftControlSection(page, "Palette Bayer", () =>
    expectToolcraftSegmentedControlCellsPreservePadding(page, "Gap Fill"),
  );
  await getToolcraftProductObservableSnapshot(page, { selector: productCanvasSelector });

  for (const option of ["paper", "source", "posterize"]) {
    await expectToolcraftProductObservableToChange(
      page,
      async () => {
        await clickSegment(page, "Palette Bayer", "Gap Fill", gapFillLabels[option]!);
      },
      { selector: productCanvasSelector, timeoutMs: 10000 },
    );
  }
});

test("browser: bayer matrix changes product output", async ({ page }) => {
  await openSilkDither(page);
  await withToolcraftControlSection(page, "Palette Bayer", () =>
    expectToolcraftSegmentedControlCellsPreservePadding(page, "Matrix"),
  );
  await getToolcraftProductObservableSnapshot(page, { selector: productCanvasSelector });

  for (const option of ["2", "8", "4"]) {
    await expectToolcraftProductObservableToChange(
      page,
      async () => {
        await clickSegment(page, "Palette Bayer", "Matrix", matrixLabels[option]!);
      },
      { selector: productCanvasSelector, timeoutMs: 10000 },
    );
  }
});

test("browser: bayer shape changes product output", async ({ page }) => {
  await openSilkDither(page);
  // Shape is only visible between dots, so open a gap first.
  await dragSectionSlider(page, "Palette Bayer", "Gap", 45);
  await withToolcraftControlSection(page, "Palette Bayer", () =>
    expectToolcraftSegmentedControlCellsPreservePadding(page, "Shape"),
  );
  await getToolcraftProductObservableSnapshot(page, { selector: productCanvasSelector });

  for (const option of ["round", "square"]) {
    await expectToolcraftProductObservableToChange(
      page,
      async () => {
        await clickSegment(page, "Palette Bayer", "Shape", shapeLabels[option]!);
      },
      { selector: productCanvasSelector, timeoutMs: 10000 },
    );
  }
});

test("browser: bayer bias changes product output", async ({ page }) => {
  await openSilkDither(page);
  await getToolcraftProductObservableSnapshot(page, { selector: productCanvasSelector });
  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await dragSectionSlider(page, "Palette Bayer", "Bias", 40);
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );
  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await dragSectionSlider(page, "Palette Bayer", "Bias", -40);
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );
});

// ---------------------------------------------------------------------------
// Browser acceptance: Streaks and RGB split
// ---------------------------------------------------------------------------

test("browser: streak amount changes product output", async ({ page }) => {
  await openSilkDither(page);
  await getToolcraftProductObservableSnapshot(page, { selector: productCanvasSelector });
  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await dragSectionSlider(page, "Streaks", "Amount", 0);
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );
  expect(await readSectionSliderValue(page, "Streaks", "Amount")).toBe(0);
  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await dragSectionSlider(page, "Streaks", "Amount", 100);
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );
});

test("browser: streak density changes product output", async ({ page }) => {
  await openSilkDither(page);
  await getToolcraftProductObservableSnapshot(page, { selector: productCanvasSelector });
  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await dragSectionSlider(page, "Streaks", "Density", 100);
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );
});

test("browser: streak length changes product output", async ({ page }) => {
  await openSilkDither(page);
  await getToolcraftProductObservableSnapshot(page, { selector: productCanvasSelector });
  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await dragSectionSlider(page, "Streaks", "Length", 100);
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );
});

test("browser: streak spread changes product output", async ({ page }) => {
  await openSilkDither(page);
  await getToolcraftProductObservableSnapshot(page, { selector: productCanvasSelector });
  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await dragSectionSlider(page, "Streaks", "Spread", 100);
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );
});

test("browser: chroma split changes product output", async ({ page }) => {
  await openSilkDither(page);
  await getToolcraftProductObservableSnapshot(page, { selector: productCanvasSelector });
  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await dragSectionSlider(page, "Texture & Lens", "RGB Split", 80);
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );
  expect(await readSectionSliderValue(page, "Texture & Lens", "RGB Split")).toBeGreaterThan(0);
});

test("browser: chroma split angle changes product output", async ({ page }) => {
  await openSilkDither(page);
  await expectSectionFieldHidden(page, "Texture & Lens", "Split Angle");
  await dragSectionSlider(page, "Texture & Lens", "RGB Split", 70);
  await expect(await sectionField(page, "Texture & Lens", "Split Angle")).toBeVisible();
  await getToolcraftProductObservableSnapshot(page, { selector: productCanvasSelector });

  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await dragSectionSlider(page, "Texture & Lens", "Split Angle", 200);
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );

  await dragSectionSlider(page, "Texture & Lens", "RGB Split", 0);
  await expectSectionFieldHidden(page, "Texture & Lens", "Split Angle");
});

// ---------------------------------------------------------------------------
// Browser acceptance: editable canvas size
// ---------------------------------------------------------------------------

test("browser: canvas size controls change output dimensions", async ({ page }) => {
  await openSilkDither(page);
  const baseline = await readCanvasBackingSize(page);
  const renderScale = Number(
    await (await getToolcraftFieldByLabel(page, "Resolution scale"))
      .locator('input[type="range"]')
      .first()
      .inputValue(),
  );
  // Reference default output is 1896x2048 at the default render scale.
  expect(baseline).toEqual({ height: 2048 * renderScale, width: 1896 * renderScale });

  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await chooseSelectOption(page, await getToolcraftFieldByLabel(page, "Aspect ratio"), "1:1");
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );
  const square = await readCanvasBackingSize(page);
  expect(square.width).toBe(square.height);
  expect(square).not.toEqual(baseline);

  const widthInput = (await getToolcraftFieldByLabel(page, "Canvas width")).locator("input").first();
  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await widthInput.fill("1200");
      await widthInput.press("Enter");
      await waitForDitherRender(page);
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );
  await expect
    .poll(async () => (await readCanvasBackingSize(page)).width)
    .toBe(1200 * renderScale);

  const heightInput = (await getToolcraftFieldByLabel(page, "Canvas height")).locator("input").first();
  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await heightInput.fill("900");
      await heightInput.press("Enter");
      await waitForDitherRender(page);
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );
  await expect
    .poll(async () => (await readCanvasBackingSize(page)).height)
    .toBe(900 * renderScale);
  await expect(page.locator(productCanvasSelector)).toHaveAttribute("data-dither-source", "silk");
});

// ---------------------------------------------------------------------------
// Browser performance: Source and Silk
// ---------------------------------------------------------------------------

test("browser perf: source mode workload changes preview", async ({ page }) => {
  await openSilkDither(page);
  await applyToolcraftPerformanceWorkloadFixture(
    page,
    appPerformance,
    "source-mode-change",
    workloadAppliers("renderScale", "sourceMedia"),
  );

  const mode = getToolcraftPerformanceStressValue<string>(appPerformance, "source-mode-change");
  const result = await measureToolcraftInteraction(page, async () => {
    await getToolcraftControlSection(page, "Source")
      .getByRole("button", { exact: true, name: mode === "image" ? "Image" : "Silk" })
      .click();
    await waitForDitherRender(page);
  });

  await expect(page.locator(productCanvasSelector)).toHaveAttribute("data-dither-source", mode);
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "source-mode-change");
});

test("browser perf: silk seed change remains responsive", async ({ page }) => {
  await openSilkDither(page);
  const seed = getToolcraftPerformanceStressValue<number>(appPerformance, "silk-seed-change");
  const silkSection = getToolcraftControlSection(page, "Silk");

  const result = await measureToolcraftInteraction(page, async () => {
    await silkSection.getByRole("button", { exact: true, name: "Edit Seed value" }).click();
    const editor = silkSection.getByRole("textbox", { exact: true, name: "Seed value" });
    await editor.fill(String(seed));
    await editor.press("Enter");
    await waitForDitherRender(page);
  });

  await expect.poll(() => readSectionSliderValue(page, "Silk", "Seed")).toBe(seed);
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "silk-seed-change");
});

test("browser perf: silk randomize click remains responsive", async ({ page }) => {
  await openSilkDither(page);
  const seedBefore = await readSectionSliderValue(page, "Silk", "Seed");

  const result = await measureToolcraftInteraction(page, async () => {
    await getToolcraftControlSection(page, "Silk")
      .getByRole("button", { exact: true, name: "Randomize" })
      .click();
    await waitForDitherRender(page);
  });

  await expect.poll(() => readSectionSliderValue(page, "Silk", "Seed")).not.toBe(seedBefore);
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "silk-randomize-click");
});

test("browser perf: silk scale drag workload stays responsive", async ({ page }) => {
  await openSilkDither(page);
  await applyToolcraftPerformanceWorkloadFixture(
    page,
    appPerformance,
    "silk-scale-drag",
    workloadAppliers("renderScale", "sourceMode"),
  );

  const result = await measureToolcraftInteraction(page, async () => {
    await withToolcraftControlSection(page, "Silk", () =>
      dragToolcraftSliderToPerformanceStressValue(
        page,
        "Scale",
        appPerformance,
        "silk-scale-drag",
      ),
    );
  });

  await expect(page.locator(productCanvasSelector)).toBeVisible();
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "silk-scale-drag");
});

test("browser perf: silk warp drag remains responsive", async ({ page }) => {
  await openSilkDither(page);
  const result = await measureToolcraftInteraction(page, async () => {
    await withToolcraftControlSection(page, "Silk", () =>
      dragToolcraftSliderToPerformanceStressValue(page, "Warp", appPerformance, "silk-warp-drag"),
    );
  });

  await expect(page.locator(productCanvasSelector)).toBeVisible();
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "silk-warp-drag");
});

test("browser perf: silk folds drag remains responsive", async ({ page }) => {
  await openSilkDither(page);
  const result = await measureToolcraftInteraction(page, async () => {
    await withToolcraftControlSection(page, "Silk", () =>
      dragToolcraftSliderToPerformanceStressValue(page, "Folds", appPerformance, "silk-folds-drag"),
    );
  });

  await expect(page.locator(productCanvasSelector)).toBeVisible();
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "silk-folds-drag");
});

test("browser perf: silk softness drag remains responsive", async ({ page }) => {
  await openSilkDither(page);
  const result = await measureToolcraftInteraction(page, async () => {
    await withToolcraftControlSection(page, "Silk", () =>
      dragToolcraftSliderToPerformanceStressValue(
        page,
        "Softness",
        appPerformance,
        "silk-softness-drag",
      ),
    );
  });

  await expect(page.locator(productCanvasSelector)).toBeVisible();
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "silk-softness-drag");
});

test("browser perf: silk angle drag remains responsive", async ({ page }) => {
  await openSilkDither(page);
  const result = await measureToolcraftInteraction(page, async () => {
    await withToolcraftControlSection(page, "Silk", () =>
      dragToolcraftSliderToPerformanceStressValue(page, "Angle", appPerformance, "silk-angle-drag"),
    );
  });

  await expect(page.locator(productCanvasSelector)).toBeVisible();
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "silk-angle-drag");
});

test("browser perf: silk light drag remains responsive", async ({ page }) => {
  await openSilkDither(page);
  const result = await measureToolcraftInteraction(page, async () => {
    await withToolcraftControlSection(page, "Silk", () =>
      dragToolcraftSliderToPerformanceStressValue(
        page,
        "Light",
        appPerformance,
        "silk-contrast-drag",
      ),
    );
  });

  await expect(page.locator(productCanvasSelector)).toBeVisible();
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "silk-contrast-drag");
});

test("browser perf: silk drift drag workload stays responsive", async ({ page }) => {
  await openSilkDither(page);
  await applyToolcraftPerformanceWorkloadFixture(
    page,
    appPerformance,
    "silk-drift-drag",
    workloadAppliers("renderScale", "sourceMode"),
  );

  const result = await measureToolcraftInteraction(page, async () => {
    await withToolcraftControlSection(page, "Silk", () =>
      dragToolcraftSliderToPerformanceStressValue(
        page,
        "Drift",
        appPerformance,
        "silk-drift-drag",
      ),
    );
  });

  expect(await readSectionSliderValue(page, "Silk", "Drift")).toBeGreaterThan(0);
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "silk-drift-drag");
});

// ---------------------------------------------------------------------------
// Browser performance: Palette
// ---------------------------------------------------------------------------

test("browser perf: palette preset change remains responsive", async ({ page }) => {
  await openSilkDither(page);
  const preset = getToolcraftPerformanceStressValue<string>(
    appPerformance,
    "palette-preset-change",
  );
  const presetField = await sectionField(page, "Palette", "Preset");

  const result = await measureToolcraftInteraction(page, async () => {
    await presetField.getByRole("combobox").click();
    await clickOpenSelectItem(page, palettePresetLabels[preset] ?? preset);
    await waitForDitherRender(page);
  });

  await expect(presetField.locator('[data-slot="select-trigger"]')).toContainText(
    palettePresetLabels[preset] ?? preset,
  );
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "palette-preset-change");
});

async function preparePaletteColorPerf(page: Page, label: string): Promise<Locator> {
  await openSilkDither(page);
  await selectSectionOption(page, "Palette", "Preset", "Custom");
  const input = getToolcraftControlSection(page, "Palette").getByLabel(`${label} hex`, {
    exact: true,
  });

  await expect(input).toBeVisible();

  return input;
}

test("browser perf: palette shadow color change remains responsive", async ({ page }) => {
  const input = await preparePaletteColorPerf(page, "Shadow");
  const color = getToolcraftPerformanceStressValue<string>(appPerformance, "palette-c1-change");
  const result = await measureToolcraftInteraction(page, async () => {
    await input.fill(color);
    await input.press("Enter");
    await waitForDitherRender(page);
  });

  await expect(input).toHaveValue(color);
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "palette-c1-change");
});

test("browser perf: palette dark color change remains responsive", async ({ page }) => {
  const input = await preparePaletteColorPerf(page, "Dark");
  const color = getToolcraftPerformanceStressValue<string>(appPerformance, "palette-c2-change");
  const result = await measureToolcraftInteraction(page, async () => {
    await input.fill(color);
    await input.press("Enter");
    await waitForDitherRender(page);
  });

  await expect(input).toHaveValue(color);
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "palette-c2-change");
});

test("browser perf: palette mid color change remains responsive", async ({ page }) => {
  const input = await preparePaletteColorPerf(page, "Mid");
  const color = getToolcraftPerformanceStressValue<string>(appPerformance, "palette-c3-change");
  const result = await measureToolcraftInteraction(page, async () => {
    await input.fill(color);
    await input.press("Enter");
    await waitForDitherRender(page);
  });

  await expect(input).toHaveValue(color);
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "palette-c3-change");
});

test("browser perf: palette light color change remains responsive", async ({ page }) => {
  const input = await preparePaletteColorPerf(page, "Light");
  const color = getToolcraftPerformanceStressValue<string>(appPerformance, "palette-c4-change");
  const result = await measureToolcraftInteraction(page, async () => {
    await input.fill(color);
    await input.press("Enter");
    await waitForDitherRender(page);
  });

  await expect(input).toHaveValue(color);
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "palette-c4-change");
});

test("browser perf: palette highlight color change remains responsive", async ({ page }) => {
  const input = await preparePaletteColorPerf(page, "Highlight");
  const color = getToolcraftPerformanceStressValue<string>(appPerformance, "palette-c5-change");
  const result = await measureToolcraftInteraction(page, async () => {
    await input.fill(color);
    await input.press("Enter");
    await waitForDitherRender(page);
  });

  await expect(input).toHaveValue(color);
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "palette-c5-change");
});

test("browser perf: palette paper color change remains responsive", async ({ page }) => {
  const input = await preparePaletteColorPerf(page, "Paper");
  const color = getToolcraftPerformanceStressValue<string>(appPerformance, "palette-paper-change");
  const result = await measureToolcraftInteraction(page, async () => {
    await input.fill(color);
    await input.press("Enter");
    await waitForDitherRender(page);
  });

  await expect(input).toHaveValue(color);
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "palette-paper-change");
});

// ---------------------------------------------------------------------------
// Browser performance: Dots (palette Bayer)
// ---------------------------------------------------------------------------

test("browser perf: bayer cell drag workload stays responsive", async ({ page }) => {
  await openSilkDither(page);
  await applyToolcraftPerformanceWorkloadFixture(
    page,
    appPerformance,
    "bayer-cell-drag",
    workloadAppliers("renderScale", "sourceMode"),
  );

  const result = await measureToolcraftInteraction(page, async () => {
    await withToolcraftControlSection(page, "Palette Bayer", () =>
      dragToolcraftSliderToPerformanceStressValue(page, "Cell", appPerformance, "bayer-cell-drag"),
    );
  });

  await expect(page.locator(productCanvasSelector)).toBeVisible();
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "bayer-cell-drag");
});

test("browser perf: bayer gap drag remains responsive", async ({ page }) => {
  await openSilkDither(page);
  const result = await measureToolcraftInteraction(page, async () => {
    await withToolcraftControlSection(page, "Palette Bayer", () =>
      dragToolcraftSliderToPerformanceStressValue(page, "Gap", appPerformance, "bayer-gap-drag"),
    );
  });

  expect(await readSectionSliderValue(page, "Palette Bayer", "Gap")).toBeGreaterThan(0);
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "bayer-gap-drag");
});

test("browser perf: bayer gap fill workload changes preview", async ({ page }) => {
  await openSilkDither(page);
  await applyToolcraftPerformanceWorkloadFixture(
    page,
    appPerformance,
    "bayer-gap-fill-change",
    workloadAppliers("renderScale", "sourceMode"),
  );
  await dragSectionSlider(page, "Palette Bayer", "Gap", 40);

  const gapFill = getToolcraftPerformanceStressValue<string>(
    appPerformance,
    "bayer-gap-fill-change",
  );
  const gapFillField = await sectionField(page, "Palette Bayer", "Gap Fill");
  const result = await measureToolcraftInteraction(page, async () => {
    await gapFillField
      .getByRole("button", { exact: true, name: gapFillLabels[gapFill] ?? gapFill })
      .click();
    await waitForDitherRender(page);
  });

  await expect(
    gapFillField.getByRole("button", { exact: true, name: gapFillLabels[gapFill] ?? gapFill }),
  ).toHaveAttribute("aria-pressed", "true");
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "bayer-gap-fill-change");
});

test("browser perf: bayer matrix workload changes preview", async ({ page }) => {
  await openSilkDither(page);
  await applyToolcraftPerformanceWorkloadFixture(
    page,
    appPerformance,
    "bayer-matrix-change",
    workloadAppliers("renderScale", "sourceMode"),
  );

  const matrix = getToolcraftPerformanceStressValue<string>(appPerformance, "bayer-matrix-change");
  const matrixField = await sectionField(page, "Palette Bayer", "Matrix");
  const result = await measureToolcraftInteraction(page, async () => {
    await matrixField
      .getByRole("button", { exact: true, name: matrixLabels[matrix] ?? matrix })
      .click();
    await waitForDitherRender(page);
  });

  await expect(
    matrixField.getByRole("button", { exact: true, name: matrixLabels[matrix] ?? matrix }),
  ).toHaveAttribute("aria-pressed", "true");
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "bayer-matrix-change");
});

test("browser perf: bayer shape change remains responsive", async ({ page }) => {
  await openSilkDither(page);
  const shape = getToolcraftPerformanceStressValue<string>(appPerformance, "bayer-shape-change");
  const shapeField = await sectionField(page, "Palette Bayer", "Shape");
  const result = await measureToolcraftInteraction(page, async () => {
    await shapeField
      .getByRole("button", { exact: true, name: shapeLabels[shape] ?? shape })
      .click();
    await waitForDitherRender(page);
  });

  await expect(
    shapeField.getByRole("button", { exact: true, name: shapeLabels[shape] ?? shape }),
  ).toHaveAttribute("aria-pressed", "true");
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "bayer-shape-change");
});

test("browser perf: bayer bias drag remains responsive", async ({ page }) => {
  await openSilkDither(page);
  const result = await measureToolcraftInteraction(page, async () => {
    await withToolcraftControlSection(page, "Palette Bayer", () =>
      dragToolcraftSliderToPerformanceStressValue(page, "Bias", appPerformance, "bayer-bias-drag"),
    );
  });

  expect(await readSectionSliderValue(page, "Palette Bayer", "Bias")).toBeGreaterThan(0);
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "bayer-bias-drag");
});

// ---------------------------------------------------------------------------
// Browser performance: Streaks and RGB split
// ---------------------------------------------------------------------------

test("browser perf: streak amount drag workload stays responsive", async ({ page }) => {
  await openSilkDither(page);
  await applyToolcraftPerformanceWorkloadFixture(
    page,
    appPerformance,
    "streak-amount-drag",
    workloadAppliers("renderScale", "sourceMode"),
  );

  const result = await measureToolcraftInteraction(page, async () => {
    await withToolcraftControlSection(page, "Streaks", () =>
      dragToolcraftSliderToPerformanceStressValue(
        page,
        "Amount",
        appPerformance,
        "streak-amount-drag",
      ),
    );
  });

  await expect(page.locator(productCanvasSelector)).toBeVisible();
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "streak-amount-drag");
});

test("browser perf: streak density drag workload stays responsive", async ({ page }) => {
  await openSilkDither(page);
  await applyToolcraftPerformanceWorkloadFixture(
    page,
    appPerformance,
    "streak-density-drag",
    workloadAppliers("renderScale", "sourceMode"),
  );

  const result = await measureToolcraftInteraction(page, async () => {
    await withToolcraftControlSection(page, "Streaks", () =>
      dragToolcraftSliderToPerformanceStressValue(
        page,
        "Density",
        appPerformance,
        "streak-density-drag",
      ),
    );
  });

  await expect(page.locator(productCanvasSelector)).toBeVisible();
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "streak-density-drag");
});

test("browser perf: streak length drag remains responsive", async ({ page }) => {
  await openSilkDither(page);
  const result = await measureToolcraftInteraction(page, async () => {
    await withToolcraftControlSection(page, "Streaks", () =>
      dragToolcraftSliderToPerformanceStressValue(
        page,
        "Length",
        appPerformance,
        "streak-length-drag",
      ),
    );
  });

  await expect(page.locator(productCanvasSelector)).toBeVisible();
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "streak-length-drag");
});

test("browser perf: streak spread drag remains responsive", async ({ page }) => {
  await openSilkDither(page);
  const result = await measureToolcraftInteraction(page, async () => {
    await withToolcraftControlSection(page, "Streaks", () =>
      dragToolcraftSliderToPerformanceStressValue(
        page,
        "Spread",
        appPerformance,
        "streak-spread-drag",
      ),
    );
  });

  await expect(page.locator(productCanvasSelector)).toBeVisible();
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "streak-spread-drag");
});

test("browser perf: chroma split drag workload stays responsive", async ({ page }) => {
  await openSilkDither(page);
  await applyToolcraftPerformanceWorkloadFixture(
    page,
    appPerformance,
    "chroma-split-drag",
    workloadAppliers("renderScale", "sourceMode"),
  );

  const result = await measureToolcraftInteraction(page, async () => {
    await withToolcraftControlSection(page, "Texture & Lens", () =>
      dragToolcraftSliderToPerformanceStressValue(
        page,
        "RGB Split",
        appPerformance,
        "chroma-split-drag",
      ),
    );
  });

  expect(await readSectionSliderValue(page, "Texture & Lens", "RGB Split")).toBeGreaterThan(0);
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "chroma-split-drag");
});

test("browser perf: chroma split angle drag remains responsive", async ({ page }) => {
  await openSilkDither(page);
  await dragSectionSlider(page, "Texture & Lens", "RGB Split", 60);

  const result = await measureToolcraftInteraction(page, async () => {
    await withToolcraftControlSection(page, "Texture & Lens", () =>
      dragToolcraftSliderToPerformanceStressValue(
        page,
        "Split Angle",
        appPerformance,
        "chroma-angle-drag",
      ),
    );
  });

  await expect(page.locator(productCanvasSelector)).toBeVisible();
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "chroma-angle-drag");
});

// ---------------------------------------------------------------------------
// Browser performance: editable canvas size
// ---------------------------------------------------------------------------

test("browser perf: canvas aspect ratio workload changes preview", async ({ page }) => {
  await openSilkDither(page);
  await applyToolcraftPerformanceWorkloadFixture(
    page,
    appPerformance,
    "canvas-aspect-ratio-change",
    workloadAppliers("renderScale", "sourceMode"),
  );
  const before = await readCanvasBackingSize(page);

  const ratio = getToolcraftPerformanceStressValue<string>(
    appPerformance,
    "canvas-aspect-ratio-change",
  );
  const aspectField = await getToolcraftFieldByLabel(page, "Aspect ratio");
  const result = await measureToolcraftInteraction(page, async () => {
    await aspectField.getByRole("combobox").first().click();
    await clickOpenSelectItem(page, ratio);
    await waitForDitherRender(page);
  });

  await expect.poll(() => readCanvasBackingSize(page)).not.toEqual(before);
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "canvas-aspect-ratio-change");
});

test("browser perf: canvas width workload changes preview", async ({ page }) => {
  await openSilkDither(page);
  await applyToolcraftPerformanceWorkloadFixture(
    page,
    appPerformance,
    "canvas-width-change",
    workloadAppliers("renderScale", "sourceMode"),
  );

  const width = getToolcraftPerformanceStressValue<number>(appPerformance, "canvas-width-change");
  const input = (await getToolcraftFieldByLabel(page, "Canvas width")).locator("input").first();
  const result = await measureToolcraftInteraction(page, async () => {
    await input.fill(String(width));
    await input.press("Enter");
    await waitForDitherRender(page);
  });

  await expect(input).toHaveValue(String(width));
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "canvas-width-change");
});

test("browser perf: canvas height workload changes preview", async ({ page }) => {
  await openSilkDither(page);
  await applyToolcraftPerformanceWorkloadFixture(
    page,
    appPerformance,
    "canvas-height-change",
    workloadAppliers("renderScale", "sourceMode"),
  );

  const height = getToolcraftPerformanceStressValue<number>(appPerformance, "canvas-height-change");
  const input = (await getToolcraftFieldByLabel(page, "Canvas height")).locator("input").first();
  const result = await measureToolcraftInteraction(page, async () => {
    await input.fill(String(height));
    await input.press("Enter");
    await waitForDitherRender(page);
  });

  await expect(input).toHaveValue(String(height));
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "canvas-height-change");
});

// ---------------------------------------------------------------------------
// Dots colour mode / levels and Pixel Effect tone opacity
// ---------------------------------------------------------------------------

const bayerColorLabels: Record<string, string> = {
  luma: "Luma",
  palette: "Palette",
  rgb: "RGB",
};

const toneOpacityFromLabels: Record<string, string> = {
  dark: "Dark",
  light: "Light",
};

test("browser: bayer color changes product output", async ({ page }) => {
  await openSilkDither(page);
  await withToolcraftControlSection(page, "Palette Bayer", () =>
    expectToolcraftSegmentedControlCellsPreservePadding(page, "Color"),
  );
  await getToolcraftProductObservableSnapshot(page, { selector: productCanvasSelector });

  for (const option of ["luma", "rgb", "palette"]) {
    await expectToolcraftProductObservableToChange(
      page,
      async () => {
        await clickSegment(page, "Palette Bayer", "Color", bayerColorLabels[option]!);
      },
      { selector: productCanvasSelector, timeoutMs: 10000 },
    );
  }
});

test("browser: bayer levels changes product output", async ({ page }) => {
  await openSilkDither(page);
  await expectSectionFieldHidden(page, "Palette Bayer", "Levels");
  await clickSegment(page, "Palette Bayer", "Color", "RGB");
  await expect(await sectionField(page, "Palette Bayer", "Levels")).toBeVisible();
  await getToolcraftProductObservableSnapshot(page, { selector: productCanvasSelector });

  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await dragSectionSlider(page, "Palette Bayer", "Levels", 2);
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );
  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await dragSectionSlider(page, "Palette Bayer", "Levels", 16);
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );

  await clickSegment(page, "Palette Bayer", "Color", "Palette");
  await expectSectionFieldHidden(page, "Palette Bayer", "Levels");
});

test("browser: tone opacity changes product output", async ({ page }) => {
  await openSilkDither(page);
  await getToolcraftProductObservableSnapshot(page, { selector: productCanvasSelector });
  await expectToolcraftProductObservableToChange(
    page,
    async () => {
      await dragSectionSlider(page, "Pixel Effect", "Tone Opacity", 80);
    },
    { selector: productCanvasSelector, timeoutMs: 10000 },
  );
  expect(await readSectionSliderValue(page, "Pixel Effect", "Tone Opacity")).toBeGreaterThan(0);
});

test("browser: tone opacity source changes product output", async ({ page }) => {
  await openSilkDither(page);
  await expectSectionFieldHidden(page, "Pixel Effect", "Opaque In");
  await dragSectionSlider(page, "Pixel Effect", "Tone Opacity", 80);
  await expect(await sectionField(page, "Pixel Effect", "Opaque In")).toBeVisible();
  await withToolcraftControlSection(page, "Pixel Effect", () =>
    expectToolcraftSegmentedControlCellsPreservePadding(page, "Opaque In"),
  );
  await getToolcraftProductObservableSnapshot(page, { selector: productCanvasSelector });

  for (const option of ["dark", "light"]) {
    await expectToolcraftProductObservableToChange(
      page,
      async () => {
        await clickSegment(page, "Pixel Effect", "Opaque In", toneOpacityFromLabels[option]!);
      },
      { selector: productCanvasSelector, timeoutMs: 10000 },
    );
  }

  await dragSectionSlider(page, "Pixel Effect", "Tone Opacity", 0);
  await expectSectionFieldHidden(page, "Pixel Effect", "Opaque In");
});

test("browser perf: bayer color workload changes preview", async ({ page }) => {
  await openSilkDither(page);
  await applyToolcraftPerformanceWorkloadFixture(
    page,
    appPerformance,
    "bayer-color-change",
    workloadAppliers("renderScale", "sourceMode"),
  );

  const color = getToolcraftPerformanceStressValue<string>(appPerformance, "bayer-color-change");
  const colorField = await sectionField(page, "Palette Bayer", "Color");
  const result = await measureToolcraftInteraction(page, async () => {
    await colorField
      .getByRole("button", { exact: true, name: bayerColorLabels[color] ?? color })
      .click();
    await waitForDitherRender(page);
  });

  await expect(
    colorField.getByRole("button", { exact: true, name: bayerColorLabels[color] ?? color }),
  ).toHaveAttribute("aria-pressed", "true");
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "bayer-color-change");
});

test("browser perf: bayer levels drag remains responsive", async ({ page }) => {
  await openSilkDither(page);
  await clickSegment(page, "Palette Bayer", "Color", "RGB");

  const result = await measureToolcraftInteraction(page, async () => {
    await withToolcraftControlSection(page, "Palette Bayer", () =>
      dragToolcraftSliderToPerformanceStressValue(
        page,
        "Levels",
        appPerformance,
        "bayer-levels-drag",
      ),
    );
  });

  await expect(page.locator(productCanvasSelector)).toBeVisible();
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "bayer-levels-drag");
});

test("browser perf: tone opacity drag remains responsive", async ({ page }) => {
  await openSilkDither(page);
  const result = await measureToolcraftInteraction(page, async () => {
    await withToolcraftControlSection(page, "Pixel Effect", () =>
      dragToolcraftSliderToPerformanceStressValue(
        page,
        "Tone Opacity",
        appPerformance,
        "tone-opacity-drag",
      ),
    );
  });

  expect(await readSectionSliderValue(page, "Pixel Effect", "Tone Opacity")).toBeGreaterThan(0);
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "tone-opacity-drag");
});

test("browser perf: tone opacity source change remains responsive", async ({ page }) => {
  await openSilkDither(page);
  await dragSectionSlider(page, "Pixel Effect", "Tone Opacity", 80);

  const from = getToolcraftPerformanceStressValue<string>(
    appPerformance,
    "tone-opacity-from-change",
  );
  const fromField = await sectionField(page, "Pixel Effect", "Opaque In");
  const result = await measureToolcraftInteraction(page, async () => {
    await fromField
      .getByRole("button", { exact: true, name: toneOpacityFromLabels[from] ?? from })
      .click();
    await waitForDitherRender(page);
  });

  await expect(
    fromField.getByRole("button", { exact: true, name: toneOpacityFromLabels[from] ?? from }),
  ).toHaveAttribute("aria-pressed", "true");
  expectToolcraftScenarioPerformanceBudget(result, appPerformance, "tone-opacity-from-change");
});
