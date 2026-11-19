# Composing Neural Maps with Neural Charts

Maps owns geography, view transforms and geographic picking. Charts owns the mathematical plan and interaction of each miniature. Neither engine imports the other. Applications inject the `createChart` function from their installed `@neural-charts/web` package.

```ts
import {createChart} from '@neural-charts/web';
import type {ChartData} from '@neural-charts/web';
import {createNeuralChartsComposition} from '@neural-maps/web';

// `map` is an existing MapController. The anchor ID must already exist in its source.
const breakdown: ChartData = {
  type: 'donut',
  data: [
    {id: 'residential', label: 'Residential', value: 24},
    {id: 'commercial', label: 'Commercial', value: 16},
  ],
};
const result = createNeuralChartsComposition(map, createChart, [{
  id: 'regional-breakdown',
  anchor: {type: 'region', id: 'existing-region-id'},
  data: breakdown,
  width: 80,
  height: 80,
  offset: {x: 58, y: -25},
  connector: {},
  label: 'Regional breakdown',
}], {
  resolve: context => ({
    data: context.data,
    options: {
      animation: {enabled: false},
      legend: {visible: false},
      appearance: {dataLabels: false},
      tooltip: {enabled: false},
    },
    mount: {instanceId: 'regional-breakdown-chart'},
  }),
});
if (result.status === 'ok') {
  // result.value.setItems(nextItems) applies a validated source replacement.
  // result.value.destroy() releases only these mounted charts.
}
```

The numbers in this example are an explicit application breakdown. They are not generated from the region boundary, inferred administrative subdivisions or additional geographic features. The caller supplies genuine measurements and their domain meaning.

`context.source` contains the original entity ID, name, value, availability, prepared entity and properties when an anchor identifies a source entity. A missing measurement remains `undefined`; an explicit null remains null and zero remains zero. Coordinate/pixel anchors have no invented source entity. A displayed aggregate cluster is not passed off as an original point. `context.data` is the caller's payload reference, and the library does not freeze it. Replace payloads or items when changing their contents.

Core resolves coordinate, region, point, area, tile, route and fixed-pixel anchors. An absent/hidden/offscreen/occluded anchor hides its miniature while retaining its owner and original item. `getState()` exposes visible, unresolved and failed items. Insets use their own camera and field clipping. Geographic miniatures inherit the same affine gesture preview as the map; fixed-pixel miniatures stay fixed. Chart events are isolated from map gestures and selection. Mount callbacks may explicitly synchronize chart activation with application map selection.

Set `offset` to position the center of a miniature relative to its resolved anchor. Set `connector: {}` to draw the straight line from that anchor to the first edge of the miniature it reaches. A connector is omitted while the anchor is inside the miniature or the source entity is hidden. Its optional `stroke`, `strokeWidth`, `opacity` and `dash` fields provide the appearance controls. The default stroke uses the map theme's muted text color.

The chart and connector share the same owning view, map/preview transform and inset clip. Connectors draw beneath the miniatures and do not take pointer or keyboard focus. SVG and image export use the same endpoints in map coordinates.

The Charts adapter supports its actual four-argument factory contract and typed data/options/mount configuration. It plans into a virtual surface of at least 160 logical pixels and scales uniformly into smaller map miniatures. This respects Charts' size contract rather than bypassing it. Extremely elongated sizes that cannot fit Charts' 160–10000 range fail explicitly. Do not pass `title: ''`: Charts requires valid title text when supplied. Compact mode hides visual card headings and removes card padding; its SVG title and accessibility metadata remain available.

Camera-only changes reposition existing DOM and skip chart replanning. New original values, items, payloads or dimensions update the chart. `updateOnViewChange: true` also invokes the resolver on view changes when content depends on the view. Keep mount capabilities stable to preserve chart state; changing mount callbacks/content/synchronization remounts that chart because those capabilities are not part of `ChartController.update`. Changing a mounted `instanceId` requires a new composition item ID.

For another DOM owner, `createMapComposition(map, items, {mount})` supplies a real `HTMLElement` and typed context. Return `{update(context), destroy(), exportSvg?()}`. The bridge never interprets an application HTML string. IDs are unique, sizes and offsets are finite, and validation is transactional. Defaults allow 128 items; explicitly configured budgets range from 1 to 1000. Each item is at most 2048 root-map logical pixels per side.

Live rendering uses HTML inside SVG `foreignObject`. Export automatically registers a layer with the map controller and substitutes the mounted Charts owner's own vector SVG. Consequently `map.exportSvg()`, `exportMapImage(map)`, `exportMapPdf(map)` and browser printing use the same composed map. `composition.exportSvg()` exposes this complete export through `MapResult<string>`. Compact Charts export their plot composition, keeping visual card headings out of the miniature while retaining SVG titles. Exports preserve the current anchors, map viewport and shaped inset clipping; main charts and lower insets remain occluded by higher inset fields. Clipping uses sequential subtraction so overlapping fields do not reveal content underneath.

SVG IDs and local `href`, `url(...)` and accessible label references are scoped independently for every miniature. Export accepts a bounded, self-contained vector vocabulary with finite view boxes, coordinates, lengths and standard transforms. Scripts, HTML/foreignObject, images, animation, document/entity declarations, event attributes, base URLs, stylesheets and external resources are rejected. A custom visible renderer without an `exportSvg()` capability fails explicitly rather than silently disappearing from the export. Unresolved/offscreen items remain in the source model and do not block export of the visible map. Each vector source is bounded to two million characters and 50,000 elements; the controller also bounds registered export layers and combined output. Map legends and credits remain above the composed charts, and inset borders remain visible above their contents.

An export synchronizes chart values even when invoked by another map subscriber before this owner's render notification. Export from inside a composition's own render callback or mutation of the map while preparing export fails explicitly to prevent a mixed snapshot. Destroying the composition unregisters its export layer without affecting other map owners.

The optional Chromium fixture `tooling/verify-composition-browser.mjs` mounts the installed Neural Charts package for pie, donut and line charts on synthetic geography. It verifies source-aware selection, annotation activation, camera-only placement updates, fixed screen anchors, shaped inset ownership and the same connector geometry in SVG and PNG. Native fonts, screen readers and physical devices need their own acceptance. PDF output uses the composed raster page and SSR maps do not instantiate DOM charts.
