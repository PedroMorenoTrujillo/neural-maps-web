# Labels and accessible map exploration

Labels use the accepted source identity and view. The same plan supplies live SVG and exports. Region and area labels may use an interior anchor, while point and cluster labels follow their planned glyph. Existing per-kind and per-layer options cover rotation, alignment, offsets, candidate positions, halos, connectors and collision priority. `labels.units: 'root'` keeps inset text sizes in root pixels.

```ts
const labels: MapLabelOptions = {
  format: '{name} · {value}',
  contrast: 'auto',
  units: 'root',
  kinds: { cluster: { format: '{name}', rotation: 12 } },
};
```

A format can use `name`, `value`, `id`, `kind`, `layerId`, `viewId`, `availability` and shallow scalar `properties.foo` tokens. Zero prints as `0`, explicit null as `null` and missing measurements as empty text. Cluster values are computed aggregates. Unknown tokens stay literal. Own scalar metadata is interpolated as text and trimmed to the 4,096-character label budget. A format takes precedence over the formatter. Set `format: false` in a more specific rule to use a formatter instead. The existing entity resolver can supply explicit text or rich runs.

For text-only markers, set the ordinary point radius to zero and enable `showWithoutGlyph` in its label rule. Per-entity styles can still choose text, font, alignment and offset. A measured bubble filtered by its size threshold keeps its label hidden. Labels do not intercept pointer events. Use an interactive label annotation when the text itself needs an activation target.

Automatic contrast uses the planned base fill and opacity over the map background to choose black or white text and the opposite halo. Explicit colors take precedence. Patterns, raster images, displaced labels and alpha blending can mix backgrounds. For those cases, use a visible halo or application-selected text and halo colors. Scene collision continues to use configurable host metrics or deterministic estimates, with crop and connector decisions recorded in the placed label.

```ts
import {createMapAccessibility} from '@neural-maps/web/accessibility';

const explorer = createMapAccessibility(map, {
  title: 'Observation map',
  itemFormat: '{name}: {value} · {viewId}',
  keyboard: { order: ['regions', 'points', 'routes'] },
  announcements: { navigation: true },
  table: { pageSize: 20 },
});
```

The explorer takes the map title and description by default. Its item format supports `name`, `value`, `availability`, `kind`, `id`, `layerId`, `viewId` and `description` for the full default wording. The default descriptions distinguish measured zero, explicit null and absent measurements, including in point layers. Title and labels are inserted as text. The order applies within each owning view and can skip entire sections without materializing their point arrays. Allowed sections are `regions`, `areas`, `tiles`, `routes`, `markers`, `points` and `annotations`. Points includes bubbles and clusters. `focusItem` resolves the exact source identity in its owning view.

Arrow keys navigate the bounded window by default, Home and End reach its ends and Tab leaves it. Enter and Space activate the focused map item through the same controller path as native input. An application can provide `onActivate` to manage activation itself or handle an annotation. Focus follows a surviving item across a scene update. Removing the explorer returns its focus to the map if the map still exists. At either end of the original data table, focus moves to the enabled pagination control when the current button becomes disabled. Original rows remain available separately from visible symbols, including geometry-free rows and originals behind clusters. Rate-limited announcements cover accepted data and visibility events. Set `navigation: true` to include accepted camera events.

Live map and inset SVGs expose named groups so assistive technology can reach interactive glyphs. The explorer keeps a visible focus outline during roving keyboard focus. Its table caption and headers describe the original fields, and a polite live status announces the current page and source row count when they change. Use the existing status if you embed the original-data table. Screen readers may coalesce competing live announcements from the same action.

The optional Chromium check uses authored synthetic shapes and the public module imports.

```sh
NEURAL_MAPS_CHROMIUM_PATH=/usr/bin/chromium node tooling/verify-label-accessibility-browser.mjs
```

Install Playwright Core or provide its module path through `NEURAL_MAPS_PLAYWRIGHT_MODULE`. The check exercises source holes, inset labels, cluster text, live and exported SVG, keyboard navigation, focus restoration, announcements, original table paging, larger text and forced colors. Standard headless Chromium and emulation results cover browser behavior. Speech output, physical devices, assistive technology and WCAG acceptance require their own verification.
