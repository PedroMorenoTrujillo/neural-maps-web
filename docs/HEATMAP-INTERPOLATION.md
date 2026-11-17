# Geographic heatmap interpolation

Interpolation is a visual measurement field. It never adds regions, provinces, administrative borders or source cell IDs. The original GeoJSON/TopoJSON and the original measurement cells remain separate immutable models.

```ts
import {
  prepareHeatmapGrid,
  renderHeatmapImage,
  encodeHeatmapImage,
  serializeHeatmapImage,
} from '@neural-maps/web';

// Use the same original cells and explicitly declared steps as prepareGeoHeatmapLayer.
const prepared = prepareHeatmapGrid(originalCells, {
  colSize: 2,
  rowSize: 2,
  missing: 'transparent',
  irregular: 'reject',
  wrapLongitude: false,
});
if (prepared.status === 'ok') {
  const cancellation = new AbortController();
  const image = await renderHeatmapImage(map.getFrame(), prepared.value, {
    viewId: 'main',
    method: 'bilinear',
    colorScale: {colors: ['#e2edff', '#1559cf']},
    resolution: 1,
    maxPixels: 1_048_576,
    signal: cancellation.signal,
  });
  if (image.status === 'ok') {
    const png = encodeHeatmapImage(image.value, map.getElement().ownerDocument);
    if (png.status === 'ok') {
      const svgElement = serializeHeatmapImage(png.value, 'root');
      // An owning renderer inserts this checked image into its intended layer.
      // Image placement and current-frame identity are available in image.value.
    }
  }
}
```

The pure grid functions belong to Core. Web supplies projected pixel rendering, cancellation and the explicit Canvas encoding boundary. Production code resolves the Core functions through package exports.

## Source validation and estimates

Each source ID and coordinate must identify one observation. Repeated coordinates and collisions in the declared lattice fail explicitly; an application must choose its own aggregation rule first. Values must be finite or explicit null. Zero remains a measured value. An absent lattice node remains distinct from a source node whose value is null. Returned buffer copies expose that distinction through source indices and validity masks.

The default alignment tolerance is `1e-7` of a grid step and is configurable from zero to `.01`. `maxAlignmentError` reports the observed error. Source coordinates are retained exactly. Sampling uses the declared lattice after accepting that tolerance. Edge values extend to the original outer cells' half-step footprint; sampling beyond that extent stays transparent.

Regular grids use bilinear numerical interpolation. A required null or absent corner makes the pixel transparent by default. `missing: 'nearest'` explicitly replaces such a sample with the nearest measured original and reports its original contributor. Nearest distances are measured in normalized column/row units, suitable for this data grid. They do not claim geodesic distances. Ties use original source order for indexed fallback queries.

Irregular source centers fail by default. `irregular: 'nearest'` explicitly selects a nearest-source field within the measured extent. Null-source neighborhoods remain transparent unless the nearest-valid fallback is requested. This layout remains marked `irregular`; it does not silently create a rectangular grid of measured observations.

`wrapLongitude: true` selects the shorter continuous longitude arc around a crossing of the antimeridian. A complete 360-degree lattice also interpolates periodically across its seam. Partial grids keep their own extent. `-180` and `180` alias one coordinate when wrapping is enabled, so duplicate observations there fail instead of being merged silently.

`sampleHeatmapGrid` and `sampleHeatmapPixel` expose `kind`, `derived` and original contributors/weights. At original cell centers, the original value and ID remain available. In between, the derived result is explicitly labeled. Existing `hitTestArea` continues to identify the original measured cell geometry; the numerical image does not replace that picking model.

## Projection, colors and bounded work

Each image uses its selected view's inverse projection and camera. Pixels outside an Orthographic horizon stay transparent. Insets use their own projections/cameras and shaped fields, with higher overlapping inset fields masking lower content. Scanline masks avoid a polygon test for every image pixel.

Colors come from the same Core compiler as vector cells. Gradient stops are parsed once and written directly into RGBA storage without allocating a color array per pixel. Log scales, reversed stops, narrow gradient intervals and constant domains retain exact Core semantics. Class boundaries preserve inclusive first-match precedence through an indexed sweep and binary lookup. `paletteQuantization` is zero. Domains use all original non-null measurements, including those outside the current image.

Default Core budgets allow 100,000 source cells, one million lattice nodes and 64 MiB of reserved typed-array storage. Explicit upper limits are one million sources and 4,194,304 nodes. `bufferBytes` accounts for owned numeric storage and reserved nearest indices; JavaScript object overhead and per-sampler scratch storage are additional. Buffer exports are fresh transferable copies.

Web defaults to one image pixel per logical view pixel and one million output pixels. Density is explicit; exceeding a requested pixel/byte budget fails rather than silently reducing detail. RGBA uses four bytes per pixel, or twelve with the optional numerical value buffer. Transparent pixels have no numerical sample even though the corresponding numerical storage slot is zero. The caller owns these output arrays.

Rendering yields between bounded row chunks and accepts `AbortSignal`. Progress callbacks report completed rows. A latest-request owner should abort prior renders and compare the captured frame before installing a result. Canvas encoding allocates a temporary bitmap only when explicitly requested and releases it on success or failure. PNG images are self-contained data URLs, so SVG/raster export needs no external image provider for this field.

The rendering and inspection APIs are available independently. Automatic mounting into an existing heatmap layer and its lifecycle must be provided by the owning renderer. Worker dispatch and custom-projection serialization remain pending. Canvas/image encoding, fonts and visual acceptance require real-browser/device checks.

## Local numerical measurement

A local Node CPU run used 100,000 original cells, three warmups and seven measured batches. Preparing the regular grid took 277 ms and reserved 3.9 MB of typed buffers. A batch of 100,000 bilinear value/color writes took a median 14.9 ms and p90 24.9 ms. Producing a projected 400 × 240 RGBA image took a median 31.9 ms and p90 35.9 ms, using 384 KB of output storage. This measures numerical CPU work in this environment; browser paint, GPU, memory overhead and mobile interaction require separate measurements.
