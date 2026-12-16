# Self-hosted form fonts

Fonts in this folder appear in the form Appearance tab under "Self-hosted". They are served from this site (no Google requests) and the browser downloads a file only when a page renders text in that font.

## Add a font

1. Download the font as `.woff2` from Google Fonts (via google-webfonts-helper) or Fontsource (https://fontsource.org). Pick the `latin` subset, add `latin-ext` only if you need it.
2. Rename each file to `<Family-Name>-<weight>.woff2`, or `<Family-Name>-<weight>-italic.woff2` for italics. Spaces in the family name become hyphens, weights are 100 to 900.
   - `Lora-400.woff2`, `Lora-700.woff2`, `Lora-400-italic.woff2`
   - `Open-Sans-600.woff2` (family "Open Sans")
   A variable font file can be copied once per weight you want to offer.
3. Put the files in this folder. Add at least one upright file (for example `Lora-400.woff2`).
4. Optional: add `<Family-Name>.meta.json` with `{ "category": "serif" }`. Allowed values are `serif`, `sans-serif` (default), `display`, `handwriting`, `monospace`. It picks the fallback font used while the file loads.
5. Put the font's license text in `LICENSES/<Family-Name>.txt`.
6. Run `pnpm fonts:scan` from the repo root (or apps/web). It regenerates `apps/web/src/lib/formFonts.generated.ts`, `apps/web/src/styles/form-fonts.generated.css` and `apps/api/src/modules/forms/formFonts.generated.ts`.
7. Run `pnpm test` in apps/web, commit the font files and the three generated files, and deploy web and API together. The API must be deployed too, because it validates the chosen font name.

A family name that is also in the Google list (Inter, Roboto, Poppins, Montserrat, Open Sans, Lora, Playfair Display, Source Sans 3) is rejected by the tests. Pick one source for each family.

## Licensing

Only fonts under the SIL Open Font License 1.1 or Apache 2.0 may be added. Keep each family's license text in `LICENSES/`. Do not add commercial or "free for personal use" fonts.

## Included samples

Fraunces (400, 700) and IBM Plex Mono (400, 500) come from files already in `apps/web/public/fonts/`. They prove the mechanism and can be deleted (then run `pnpm fonts:scan`).
