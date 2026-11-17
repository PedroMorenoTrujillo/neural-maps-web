# Layer composition and dense exports

`MapOptions.layerOrder` uses the same typed targets and stable z-index rules as `planMap`. The Web adapter consumes the actual `frame.stack`; it never clones a frame or expands the lazy point collection to rearrange layers.

```ts
createMap(host, source, {
  pointLayers: [observations],
  areaLayers: [districts],
  pointRenderer: 'canvas',
  layerOrder: [
    {target: {kind: 'point', layerId: observations.id}, zIndex: -1},
    {target: {kind: 'area', layerId: districts.id}, zIndex: 2},
    {target: {kind: 'labels'}, zIndex: 3}
  ]
});
```

Targets are `source`, `labels`, `markers`, or `{kind, layerId}` for `raster`, `area` (including geographic heatmaps), `tile`, `route`, and `point` (including bubbles and clusters). Indices are finite from −1,000,000 to 1,000,000. Ties preserve original source-family order. Defaults retain the existing single-SVG plus point-output path. A custom stack that changes order uses interleaved SVG chunks and contiguous point batches. Empty point layers remain in their owning batch without inventing glyphs. All batches receive the real owning frame and an ordered list of original layer IDs.

Main views and insets inherit the same eligible stack. An inset remains above the main view, and later overlapping insets remain above earlier ones. Its shape clips every local SVG/Canvas output. Raster and labels remain hit-through for Core queries; hit testing means geometric priority, not pixel alpha or raster occlusion. Pointer hover, click, tooltips and point-editor acquisition use the topmost eligible Core item. Explicit keyboard/entity references retain that entity's semantics.

## Foreground owners

Annotations, selection halos, point-editor previews and chart compositions are an explicit UI foreground above data layers. Main-view foreground remains below insets. Screen annotations are outside camera preview transforms. This UI phase is separate from the reorderable data stack. Source-only polar coastline paths retain their own boundaries; fill and selection do not turn virtual seam edges into coastlines.

`registerExportLayer(id, serialize, settings)` supports:

- `position: 'geometry'` for existing local-view geometry placement. A `target` and `placement: 'before' | 'after'` anchor a fragment to an exact original slot. Base source/area/tile slots receive an inverse camera wrapper because callbacks return view-local pixels.
- `position: 'foreground'` for local-view UI above data; `position: 'screen'` for fixed-view UI; `position: 'overlay'` for the existing global overlay.
- `viewId` selects the owning main/inset view. Unknown, removed or hidden targets skip their callback.
- `replaceAreaLayer` hides only that original vector layer when a nonempty fragment is accepted. The heatmap owner replaces its exact area slot live and in exports.

A relative point hook may need to split an accepted point batch. Registration prepares the new independent outputs before accepting the hook; a resource/budget failure preserves the old scene and registration. Removing the hook may leave valid extra batches until the next drawing update merges them. Changing export registrations during export fails rather than returning a partial owner set.

## Resource and transaction limits

Across the main view and all insets, the adapter accepts at most 64 runs and 32 point outputs. Known RGBA storage has a 128 MiB peak budget including old accepted outputs, new detached candidates and the largest shared GPU scratch. Each bitmap is at most 8192 pixels per side and 16,777,216 pixels; device ratio is capped at 3. This budget describes known RGBA arrays, not total browser/driver memory. Instance staging plus GPU payload is bounded at 64 MiB in the shared renderer.

Explicit WebGL uses one private GPU scratch owner, draws each point batch and immediately copies it into a separate detached Canvas2D output. Accepted outputs remain immutable while another camera/options update is prepared. Loss, unsupported patterns/images/cluster text, unavailable contexts, or copy failure choose Canvas2D and then bounded SVG independently per batch. Actual backend metadata can be `mixed` within a view. Automatic selection does not acquire GPU contexts. Copying has a cost; physical GPU performance and pixels still require device validation.

Candidate preparation and XML construction finish before accepted frame/options/camera/bitmaps change. A failed later batch discards every detached candidate. Successful commits release previous bitmap storage and reuse released Canvas nodes on following updates. Camera changes retain coastline DOM when source geometry and presentation remain compatible.

## Vector and bitmap exports

`exportSvg()` is vector-only and allows at most 20,000 point/marker glyphs and 32 million XML characters. Standalone `renderMapSvg` has the same vector limits. Exceeding the limit produces `SVG_POINT_BUDGET` or `SVG_EXPORT_BUDGET`; it never samples source rows or silently omits them.

PNG/JPEG/WebP, PDF and print instead capture accepted point outputs as PNG images at their actual backing dimensions, in their exact stack slots. SVG fallback batches retain vector glyphs; source regions, area geometry, routes, labels, markers, legends and supported owner fragments remain complete. A copied point batch is embedded once after its last original point-layer slot. Export does not reconstruct a million-glyph XML string. Requested final image scale affects the exported document size, not the accepted source point detail.

Capture validates owning frame, layer identities, output generations, image resource revisions, dimensions and registry references around each native encoder call. Defaults allow 32 outputs, 32 million total captured pixels and 32 million encoded characters. Tainted Canvas, unavailable encoders or stale/reentrant state fail explicitly; no partial bitmap export escapes. These limits can reject a dense map's export even when its live scene fits the drawing budget. Source CSV remains independent and includes original rows.

Automated checks exercise authentic Core scenes, DOM events, interleaved and fallback batches, insets, camera swaps, relative hooks, raster/heatmap slots, owners, budgets and dense image/PDF/print integration with injected host codecs. They do not certify GPU drivers, browser pixel equivalence, mobile frame rate or screen-reader acceptance.
