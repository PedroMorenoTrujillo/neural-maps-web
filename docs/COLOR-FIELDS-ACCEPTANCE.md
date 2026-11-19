# Color fields and cell acceptance

Run the optional acceptance with a local Chromium installation and Playwright:

```sh
npm run build
NEURAL_MAPS_CHROMIUM_PATH=/path/to/chromium node tooling/verify-color-fields-browser.mjs
```

Set `NEURAL_MAPS_PLAYWRIGHT_MODULE` for a local installation outside Web's node_modules. The test uses authored shapes and explicit cell identities served on loopback.

| Requirement | Covered behavior |
| --- | --- |
| 08.02 and 17.03 | A categorical area binds an exact source property and preserves its numeric measurement. It renders class colors and labels, supports toggling by mouse and keyboard and retains source CSV. The fixture includes the source string `'0'` with measurement 900 and the numeric property 0. |
| 09.05 | A source line across the antimeridian renders two SVG subpaths. Both parts select the same original ID and no line crosses the middle. A route clipped at the orthographic horizon omits the marker at the hidden physical end. Source segments interpolate linearly in declared degree coordinates before projection. |
| 13.03 | GeoHeatmap cells render missing colors and clip across Mercator, equirectangular and orthographic views. Both sides of the seam retain pickable original IDs. A rear-hemisphere cell stays unselectable. |
| 13.04 and 13.05 | Browser Canvas produces valid PNG images in main and inset views. Optional blur preserves original sampling and transparent masks. Native pointer and selection use the cell under the image. SVG includes the same image bytes with original labels. The scene's PNG also decodes and the original data export stays intact. |
| 14.01 | Fractional planar XY coordinates and independent cell dimensions use the planar area pipeline. Gap picking, explicit null and source zeros remain distinguishable. |
| 14.04 | All four tile shapes retain axis colors, original labels, source tooltips, keyboard focus, hover outlines and selection. SVG carries the persistent selection outline. |
| 17.04 and 17.05 | One scene combines a horizontal logarithmic map axis, category rows and a vertical reversed point axis. Titles, explicit ticks and numeric formatters belong to each axis by layer ID. The color metric for a glyph can differ from its original measurement. |
| 17.07 | Two features of identical value remain visually distinguishable through a dot motif and rotated stripes in high contrast. Visible text identifies both features and SVG export retains both patterns. |

The test reports Chromium version, bundle SHA-256 and the accepted fixture results. It keeps provider and physical-device coverage separate from these synthetic scenes.
