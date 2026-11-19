# Geographic heatmap interpolation

Interpolation is a visual measurement field. It never adds regions, provinces, administrative borders or source cell IDs. The original GeoJSON/TopoJSON and the original measurement cells remain separate immutable models.

```ts
import {
  prepareHeatmapLayerGrid,
  createHeatmapOverlay,
} from '@neural-maps/web';

// sourceLayer is the existing prepared GeoHeatmap layer installed in map.
// Its declared cell size and currently applied values remain authoritative.
const prepared = prepareHeatmapLayerGrid(sourceLayer, {
  missing: 'transparent',
  irregular: 'reject',
  wrapLongitude: false,
});
if (prepared.status === 'ok') {
  const overlay = createHeatmapOverlay(map, prepared.value, {
    layerId: sourceLayer.id,
    method: 'bilinear',
    colorScale: {colors: ['#e2edff', '#1559cf']},
    resolution: 1,
    maxPixels: 1_048_576,
  });
  if (overlay.status === 'ok') {
    const ready = await overlay.value.whenReady();
    if (ready.status === 'ok') {
      const svg = map.exportSvg(); // Includes the ready interpolated field.
    }
    // overlay.value.setEnabled(false) restores original vector cell visuals.
    // overlay.value.destroy() releases this owner's images and subscriptions.
  }
}
```

The pure grid functions belong to Core. Web supplies projected pixel rendering, cancellation and the explicit Canvas encoding boundary. Production code resolves the Core functions through package exports.

## Source validation and estimates

Each source ID and coordinate must identify one observation. Repeated coordinates and collisions in the declared lattice fail explicitly; an application must choose its own aggregation rule first. Measured values must be finite. Zero, explicit null and an absent applied row remain distinct. An absent lattice location also remains distinct from an original source cell whose applied measurement is absent. Buffer copies expose source indices, validity masks and `sourceAvailability` codes: 0 absent, 1 null, 2 measured.

`prepareHeatmapLayerGrid` reads coordinates/names from `cellData` and applied values from `layer.values`. Data overrides therefore control interpolation and match the original-cell tooltip. Raw `cellData` measurements remain unchanged. Missing override rows stay absent; unmatched override IDs never become cells. Defaults use the source's immutable `cellSize` metadata, including polar cells whose geometry is clipped; grid steps are not inferred from clipped polygons.

The default alignment tolerance is `1e-7` of a grid step and is configurable from zero to `.01`. `maxAlignmentError` reports the observed error. Source coordinates are retained exactly. Sampling uses the declared lattice after accepting that tolerance. Edge values extend to the original outer cells' half-step footprint; sampling beyond that extent stays transparent.

Regular grids use bilinear numerical interpolation. A required null or absent corner makes the pixel transparent by default. `missing: 'nearest'` explicitly replaces such a sample with the nearest measured original and reports its original contributor. Nearest distances are measured in normalized column/row units, suitable for this data grid. They do not claim geodesic distances. Ties use original source order for indexed fallback queries.

Irregular source centers fail by default. `irregular: 'nearest'` explicitly selects a nearest-source field within the measured extent. Null-source neighborhoods remain transparent unless the nearest-valid fallback is requested. This layout remains marked `irregular`; it does not silently create a rectangular grid of measured observations.

`wrapLongitude: true` selects the shorter continuous longitude arc around a crossing of the antimeridian. A complete 360-degree lattice also interpolates periodically across its seam. Partial grids keep their own extent. `-180` and `180` alias one coordinate when wrapping is enabled, so duplicate observations there fail instead of being merged silently.

`sampleHeatmapGrid`, `sampleHeatmapPixel` and the overlay's `sample(x, y)` expose `kind`, `derived` and original contributors/weights. At original cell centers, the currently applied value and original ID remain available. In between, the derived result is explicitly labeled. Existing `hitTestArea` continues to identify the original measured cell geometry; the numerical image does not replace that picking model. Optional source-ID masks restrict each view to its actually drawn original-cell footprints. Interpolation neighbors remain original measurements, and moving a cell to an inset does not duplicate its visual footprint in the main view.

## Projection, colors and bounded work

Each image uses its selected view's inverse projection and camera. Pixels outside an Orthographic horizon stay transparent. Insets use their own projections/cameras and shaped fields, with higher overlapping inset fields masking lower content. Scanline masks avoid a polygon test for every image pixel.

Colors come from the same Core compiler as vector cells. Gradient stops are parsed once and written directly into RGBA storage without allocating a color array per pixel. Log scales, reversed stops, narrow gradient intervals and constant domains retain exact Core semantics. Class boundaries preserve inclusive first-match precedence through an indexed sweep and binary lookup. `paletteQuantization` is zero. Domains use all original non-null measurements, including those outside the current image.

Default Core budgets allow 100,000 source cells, one million lattice nodes and 64 MiB of reserved typed-array storage. Explicit upper limits are one million sources and 4,194,304 nodes. `bufferBytes` accounts for owned numeric storage and reserved nearest indices; JavaScript object overhead and per-sampler scratch storage are additional. Buffer exports are fresh transferable copies.

Web defaults to one image pixel per logical view pixel and one million output pixels. Density is explicit; exceeding a requested pixel/byte budget fails rather than silently reducing detail. RGBA uses four bytes per pixel, or twelve with the optional numerical value buffer. A source-ownership mask reserves one byte per original cell when needed. Transparent pixels have no numerical sample even though the corresponding numerical storage slot is zero. The caller owns these output arrays.

The default `maxWork` budget is 16,777,216 estimated pixel, source-ownership and scanline field-edge visits. Its preflight also bounds expensive field masks when the output image is small. Polygon preprocessing yields and accepts cancellation before image rows are allocated. Output flags and the original cancellation signal are captured before asynchronous work, so incidental caller mutations cannot increase the accepted buffer allocation.

Rendering yields between bounded row chunks and accepts `AbortSignal`. Progress callbacks report completed rows. A latest-request owner should abort prior renders and compare the captured frame before installing a result. Canvas encoding allocates a temporary bitmap only when explicitly requested and releases it on success or failure. PNG images are self-contained data URLs, so SVG/raster export needs no external image provider for this field.

## Existing-layer ownership and exports

`createHeatmapOverlay` binds to an existing prepared GeoHeatmap layer. It validates grid identities, coordinates, declared sizes and currently applied values before changing visuals. A source update creates a new grid while preserving older immutable models. Changes to the declared cell size use that metadata directly. Individual source color overrides require an explicit numerical interpolation palette so colors are not silently discarded.

The owner hides only that layer's native DOM content. Core geometry, original-cell picking and source data remain available. A ready image occupies that exact area drawing slot, so a later area layer remains above it. It is a sibling of the hidden native content, rather than inheriting its zero opacity. View-pixel image coordinates cancel the committed camera transform of source-layout slots, including inset cameras. Insets retain their own projection, camera, clipping and source assignment. Same-view appearance updates reuse the image; actual data, palette, projection, camera, dimensions and field changes schedule a replacement. Latest requests abort older chunks and wait for them to settle before allocating new buffers.

`getState()` reports pending, ready, error, hidden, disabled or destroyed. `whenReady()` resolves the current request with `MapResult`; superseded requests resolve with a cancellation diagnostic. The owner never silently shows vector source cells underneath a pending or failed interpolation. Disabling or destroying it restores the original source styles and removes its image nodes, subscriptions and export hooks.

Geometry export hooks anchor the image to the same original area slot and replace the native vector layer only when the corresponding image is ready. Export applies the same inverse camera transform as live rendering; it does not insert every interpolated layer into one global before-routes phase. A guard rejects pending, stale or failed exports explicitly. SVG, PNG/JPEG/WebP, PDF and printing therefore use the same current field. Call `whenReady()` before requesting a download. Hidden/removed source layers do not block exports of another view. Invalid option/grid updates preserve the previous accepted image; actual rendering errors expose diagnostics and support explicit `refresh()` recovery.

Aggregate defaults bound all views to 4,194,304 pixels, 64 MiB of typed buffers and 32 million encoded PNG characters. Ready image budgets reserve ownership masks used by cached derived-value inspection. Starting a replacement or reporting an error releases those inspector caches. Source polygon planning and existing vector DOM are still retained for original-cell behavior; this owner does not claim to remove their baseline cost.

The low-level `renderHeatmapImage`, `sampleHeatmapPixel`, `encodeHeatmapImage` and `serializeHeatmapImage` APIs remain available independently. Worker dispatch and custom-projection serialization remain pending. Canvas/image encoding, fonts and visual acceptance require real-browser/device checks.

## Local numerical measurement

A local Node CPU run used 100,000 original cells, three warmups and seven measured batches. A cold preparation took 517 ms and reserved 3.9 MB of typed buffers. A batch of 100,000 bilinear value/color writes took a median 16.5 ms and p90 18.3 ms. Producing a projected 640 × 320 RGBA image took a median 51.6 ms and p90 150.6 ms, using 819,200 bytes of output storage. The tail includes environment/GC variability. This measures numerical CPU work; Canvas encoding, browser paint, GPU, JavaScript object memory and mobile interaction require separate measurements.

### Optional visual smoothing

Pass `blur` to `renderHeatmapImage` or `createHeatmapOverlay` to smooth the colors of an interpolated image. Its range is zero through eight logical view pixels. The effective integer radius rounds `blur × resolution` to the nearest image pixel. With zero blur, the image uses the numeric palette directly.

Smoothing leaves the original cell values, sampled scalar buffer and alpha mask intact. Empty cells, clipped horizons, inset boundaries and hidden classes retain their transparent pixels. Two linear passes use a temporary four-byte buffer per output pixel. Work and memory budgets account for that buffer and both passes before rendering. The pass can yield or cancel between bounded batches. Live and exported images share the same accepted bytes.

`preparePlanarHeatmapLayer`, available through `@neural-maps/web/heatmap`, is the rectangular XY alternative for a planar map. It uses the same normal area rendering, picking and export as planar geometry. Geographic interpolation still takes a geographic grid.
