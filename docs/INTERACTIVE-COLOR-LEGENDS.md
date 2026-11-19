# Color class visibility and hover feedback

Color class controls are an explicit Web opt-in. Classification, first-match inclusive boundaries, source membership and numerical sampling belong to Core. Web renders the controls and forwards declarative visibility without changing measurements or geographic source data.

```ts
const result = createMap(host, mapData, {
  data: measurements,
  colorScale: {classes: [
    {to: 25, color: '#dbeafe', name: 'At most 25'},
    {from: 25, color: '#1e40af', name: 'Above 25'}
  ]},
  colorLegend: {enabled: true, classToggle: 'automatic', indicator: true},
  hiddenColorClasses: {regions: []}
});
```

Both bounds are inclusive; a value of 25 belongs to the first class. Hiding that class does not reassign 25 to the next matching class. Explicit per-item colors do not change classification. A null, absent or unmatched class value remains outside the hidden numeric classes.

`hiddenColorClasses` accepts `{regions?: number[], layers?: Record<string, number[]>}`. It is a presentation state independent of legend enablement. Main views and insets use the same class indices and full original scale domains. Core applies it to source regions, areas/geographic cells, tiles, routes and points/bubbles with numeric color scales. Point and route membership uses the configured `colorKey`, including an independent `colorValue`. Eligible cluster members regroup without deleting their original source rows. Source geometries, scalar values, identities, zero/null/absence and original CSV/JSON exports remain intact.

Unknown layers, nonexistent classes and malformed state are rejected before the accepted scene changes. New visibility records, arrays and accessors are checked before Web snapshots them; accessors are not executed. Clearing with `{}` restores the normal presentation. A replacement source or color scale must also receive visibility state valid for that replacement.

## Automatic, controlled and explicit actions

`MapColorLegendRule.classToggle` accepts `disabled` (default), `automatic`, or `controlled`, with root defaults and optional per-layer overrides. A visible class row exposes an ordinary HTML button with `aria-pressed="true"`. Hidden rows remain available with a dimmed swatch and struck-through text; native keyboard activation and retained focus let users restore them. Interactive rows have a minimum height of 24 logical pixels before any host scaling. Their HTML hit area shares the SVG panel's scaled coordinates.

Normal legends show all classes together, without automatic pagination. Horizontal classes wrap by their measured text width; vertical classes remain a compact list. Swatches, text and hit areas share the same planned rectangles in the live DOM and SVG exports. More than 100 classes require an explicit presentation budget and otherwise return a diagnostic before accepting the scene. The existing `pageSize` API remains an explicit application choice; a screen resize never enables it automatically. The showcase presents its complete class legends without page controls.

`getColorLegends(frame, options)` supplies immutable `classRows`, `hiddenClasses`, `classToggle` and `indicator` metadata per panel. `classRows` contain the actual index, label, visible state and rectangle. Optional `classIndex`/`opacity` on swatches and `classIndex`/`opacity`/`textDecoration` on text support custom views and Angular's static SVG without another classifier.

Automatic native clicks apply `hiddenColorClasses` transactionally. Controlled native clicks only emit a proposal:

```ts
const options: MapOptions = {
  colorLegend: {enabled: true, classToggle: 'controlled'},
  onColorClassVisibilityChange: event => {
    if (!event.applied) {
      // Application policy can accept now, defer, or decline this proposal.
      controller.updateOptions({hiddenColorClasses: event.hiddenClasses});
    }
  }
};
```

The observer receives `MapColorClassVisibilityEvent`:

- `legendId`, `context`, `classIndex`, `visible` identify the requested change.
- `hiddenClasses` is the **complete** proposed or accepted Core state.
- `hiddenClassIndices` is the list for this panel only.
- `applied` is false for a controlled native proposal and true after an accepted automatic or explicit command.

`controller.setColorClassVisibility(legendId, classIndex, visible)` is an explicit command and always applies valid state, even for a controlled legend. It requires an existing displayed class legend. The stable legend ID is available from the public panel or callback. Declarative `updateOptions({hiddenColorClasses})` works even if the legend is disabled. Snapshot/restore retains class state and pagination. Observers do not need to infer class ownership from names or DOM text.

## Hover, focus and touch indicator

`indicator: true` enables transient feedback on a gradient or the currently displayed class row. It uses Core's `createColorScaleSampler` and the accepted legend domain, including logarithmic, reversed-palette and constant-domain behavior. Pointer/focus/touch updates do not plan another frame, traverse source geography or materialize a dense point collection. Repeated feedback for the same value reuses its glyph. Normal motion uses a short position transition; reduced-motion preference removes it.

Each update uses the original owning view and layer. A bubble's size value never substitutes for its independent color value. Missing route measurements do not become the default visual flow weight. Null, absent and unclassified values clear the indicator. Cluster aggregates do not invent a scalar color measurement. A class on another pagination page clears feedback without moving the page. Hiding a hovered item, replacing data or removing a layer clears stale feedback and tooltip ownership.

The cursor is ephemeral DOM state. SVG/map/bitmap exports retain accepted class visibility and static row styling, and exclude hover cursor nodes. Angular's initial static SVG likewise has no fabricated hover state. Original records are still available in source exports when their display class is hidden.

## Verification and scope

`tests/color-legend-interaction.test.mjs` exercises automatic/controlled commands, first-match boundaries, full hidden-state proposals, source/domain preservation, static SVG styling, unsafe-input rollback, pagination/focus, zero/log/reversed/constant feedback, independent color metrics and inset scope, absent route measurements, eligible clusters, SVG/Canvas/WebGL source streams, stale-state cleanup, touch and reduced motion. Canvas/GPU calls in these Node DOM tests use renderer mocks; they are not physical-device, GPU/FPS or browser certification.

Shared-axis ownership/extremes, series-legend grouping and broader hover/selected/inactive entity styles remain separate work. The optional interpolation owner follows both source-cell eligibility and the original palette mask on derived pixels, including when image colors use a different palette. See HEATMAP-COLOR-VISIBILITY.md for image keys, sampling, cancellation and export readiness; typed-buffer tests do not certify physical-device graphics performance.

### Multiple color axes and source categories

A region scale belongs to the source map. Prepared areas, tiles, points, bubbles and routes can each declare an independent color scale. Use `colorLegend.regions` for the source axis and `colorLegend.layers[layerId]` for a layer axis. Set `title`, `tickValues`, `tickCount`, `formatValue` or `orientation` per axis. Each axis inherits the enclosing legend options for settings it omits. A scene can show a horizontal logarithmic map axis and a vertical reversed point axis together. Each independently prepared layer retains its own domain and classes. To coordinate domains for several layers, give their preparations the same explicit domain.

`prepareCategoricalAreaLayer` binds a source geometry property to named class rows. A categorical layer can show its legend without a numeric observation. Hover indicates the original category label, and focus exposes the source properties and applied observation in the tooltip context. The numeric class index identifies only the legend row. The category property and measurement remain independently available to the application.

Use `tooling/verify-color-fields-browser.mjs` for the Chromium acceptance covering multiple rendered axes, labels and class selection, a planar heatmap with fractional cells, and geographic heatmap clipping, original-cell interaction and live/exported image decoding.

### Tile states

Set `appearance.tileHover: {}` for a theme-colored outline around the hovered or focused tile. `stroke` and `strokeWidth` customize the outline. It follows the camera-transformed cell from the accepted frame and clears on focus leave, gesture, camera change or layer replacement. Select tiles with the existing selection owner to retain an outline in exported SVG. Focusing a tile keeps labels, values and the axis for its own layer.
