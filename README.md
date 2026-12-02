# Silk Dither

Procedural generator for dithered silk / dune graphics like `docs/reference/target.png`.
Built on Pixel Point's Toolcraft `dither-lab` template, with the GPU shader approach from `mesh-fx`.

## Run

```bash
npx -y pnpm@10 install
npx -y pnpm@10 dev        # http://localhost:3002
```

## How the picture is made

1. **Source** (`src/app/silk/silk-field.ts`, WebGL2): domain-warped noise shaped into satin folds,
   gradient-mapped through the 5-tone palette. Or an uploaded photo, cropped to fill.
2. **Dots** (`src/app/dither-effects/palette-bayer.ts`, canvas 2D): ordered Bayer dither across the
   5 palette tones. Uploaded photos are auto-levelled (2–98 % luminance) first.
3. **Finish** (`src/app/dither-effect.ts`): rainbow streak bands, RGB split, grain, vignette.

## Controls

| Section | Sliders |
|---|---|
| Source | Silk / Image, image upload |
| Silk | Seed + Randomize, Scale, Warp, Folds, Softness, Angle, Light, Drift (0 = still) |
| Palette | Sand / Ash / Dusk / Moss / Custom (5 tones + paper) |
| Palette Bayer | Cell, Gap, Gap Fill, Matrix 2/4/8, Square/Round, Bias |
| Streaks | Amount, Density, Length, Spread |
| Texture & Lens | Glow, Noise, Grain, Vignette, RGB Split, Split Angle |

Export PNG saves 2K / 4K / 8K. With Drift on, it saves the frame on screen.

## Tests

```bash
npx -y pnpm@10 exec vitest run src
npx -y pnpm@10 test:feature -- --list
```

Known template failure: `app-performance.test.ts > publishes a sequential browser performance gate`
expects an old script string, but `verify:delivery` is hash-pinned by `toolcraft-release.json`.
