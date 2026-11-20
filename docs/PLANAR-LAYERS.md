# Planar point, route and marker adapters (0.x)

A planar source uses literal source X/Y units. It does not imply a CRS, longitude/latitude, geographic distance, map reprojection or Y-axis conversion. For example `[190, 95]` and `[4000, 2000]` are preserved as original source pairs.

Prepare the map with `coordinateSpace: 'planar'` (or `preparePlanarMap`) and explicitly prepare each point/bubble/cluster, route or flow layer in that same space:

```ts
const result = preparePointLayer([
  { id: 'station', coordinate: [190, 95], value: 0 }
], { id: 'stations', coordinateSpace: 'planar' });

const route = prepareRouteLayer([
  { id: 'connection', coordinates: [[190, 95], [4000, 2000]] }
], { id: 'connections', coordinateSpace: 'planar' });

// MapMarker input defaults to geographic: planar markers require the explicit tag.
const marker = {
  id: 'reference', name: 'Original reference',
  coordinateSpace: 'planar' as const, coordinate: [190, 95] as const
};
```

Check each preparation `MapResult` before mounting the owned models. Source and layer coordinate spaces must match; hiding a geographic layer does not convert it to planar. The Core remains responsible for projections, fitting, picking and cluster/flow geometry. The Web painters consume the actual frame's projected pixels and preserve original source identities. Geographic insets, geographic raster providers and geographic tile layers remain unsupported on planar maps in this phase. The region-anchored bubble helper also returns an explicit unsupported diagnostic for planar sources; explicit planar bubble coordinates are supported.

## Original-data exports

`controller.exportPointsCsv()` preserves the existing geographic header when all prepared point layers are geographic. With planar layers it uses `x`, `y` and an appended `coordinateSpace` column. The route CSV keeps its literal `coordinates` JSON cell and adds `coordinateSpace` for planar data. Low-level CSV helpers supplied with mixed spaces use neutral X/Y headers and identify each row's original space; they never transform or merge coordinate systems. A valid mounted map still enforces a single source space.

`buildMapDataTable` supports `{ source: { type: 'points' | 'routes' | 'areas' } }` and the original-marker source `{ source: { type: 'markers' } }`. Planar point/marker positions use columns `x` and `y`, not `longitude` and `latitude`. Planar rows append `coordinateSpace`. Route arrays remain unsplit original source pairs. Original records behind clusters, offscreen records, IDs and zero/null/absent measurement flags remain source data, not generated aggregate rows. The rendering default of weight 1 for an omitted flow weight is not exported as an original measurement.

Built tables include top-level `coordinateSpace` for their captured map source; JSON row and column layouts always emit that provenance. Legacy manually constructed scalar tables can omit it, in which case JSON explicitly emits `null` (unknown), rather than guessing geographic units. Tile tables retain their explicitly labelled grid columns; their table metadata identifies the map source space rather than claiming that grid indices are geographic positions.

HTML, SpreadsheetML and accessibility tables use the same typed table columns. Geographic CSV headers and geographic table columns retain their existing order and names. No marker-specific controller method is added: marker rows are available through the existing table/JSON/HTML/spreadsheet export functions.

## Interaction scope

Shared tooltip/query contexts identify planar `coordinateSpace` and expose `sourceCoordinate` X/Y. Their WGS84-only `coordinate` field stays undefined. Default tooltip and accessibility item labels display original names and values, without adding longitude/latitude claims. Sonification uses original numeric values and names; it does not interpret X/Y as geographic panning or angles. Browser audio playback itself is still explicitly initiated by the application.

`createPointEditor` currently supports geographic editing only. A planar map returns `POINT_EDITOR_COORDINATE_SPACE_UNSUPPORTED` before installing listeners, subscriptions or owner state. An existing geographic editor cancels its drag/preview when an accepted source update changes to planar, then skips planar input; it never clamps metric coordinates to geographic limits. It can operate again after a valid return to geographic data. A rejected map update leaves the previous geographic frame and editor transaction intact. Editing X/Y directly remains future work.

`preparePositionedPointLayer` accepts projected pairs with an explicit source projection and placements by original region ID. These glyphs participate in normal selection and export. `createPointEditor` edits direct geographic coordinates. Rebuild the positioned layer when its input XY pair or referenced geometry changes.

Run `node tooling/verify-positioned-geography-browser.mjs` with Chromium to check placement, picking, SVG export and Orthographic latitude-band fill. The check uses SVG and Canvas at DPR 1 and 2.

Validation uses source pairs beyond WGS84 bounds, metric coordinates, original marker/flow values, CSV/row/column JSON and typed table checks, actual SDK DOM interaction and rollback. It does not claim a CRS conversion, physical browser/device acceptance or planar editor support.
