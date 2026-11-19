# Data, updates and map events

Import the data adapters from `@neural-maps/web/data`. They work with the ordinary map controller from `@neural-maps/web/map`.

## Load a map and join observations

`loadMapData(loader, id, rows, options)` uses an existing catalog loader for the geographic JSON asset. The loader verifies pinned length, SHA-256, format and feature counts before returning owned GeoJSON or TopoJSON geometry. The measurement join reads `rows` after the map finishes loading. The result contains the prepared map, matched measurements, original normalized table, row matches and unmatched keys. Source cancellation and newer catalog requests invalidate pending work.

```ts
import {loadMapData} from '@neural-maps/web/data';

const result = await loadMapData(loader, 'regional-map', [
  {code: '001', reading: 0},
  {code: '002', reading: null},
  {code: '003'},
], {
  load: {signal},
  table: {idKey: 'code', valueKey: 'reading', mapKey: 'regionCode'},
});
if (result.status === 'ok') {
  const {map: geography, data, unmatchedKeys} = result.value;
  reportUnmatched(unmatchedKeys);
  controller.update(geography, {data});
}
```

Positional value arrays require a row for every source feature. Keyed tuples, row objects and rectangular tables support explicit field names. `transformMapTable` can select ranges and transpose a metric-by-entity table before joining. Missing measurements stay absent, zero is numeric zero, and explicit null stays null. Unmatched measurements are reported by original key and do not create regions.

`readMapCsv(map, csv, options)` and `readMapHtmlTable(map, tableElement, options)` use the same column mappings and decimal rules. The ID column can contain leading zeroes. The decimal separator is explicit, and an empty field is null. HTML cells supply text, including escaped text inside cells. Map nested or merged tables explicitly before importing them.

## Apply prepared layer changes

```ts
import {updateMapLayers} from '@neural-maps/web/data';

const next = updateMapLayers(controller, [
  {action: 'set', kind: 'point', layer: preparedCities},
  {action: 'patchPoints', id: preparedCities.id, changes: [{id: '001', value: 0}]},
  {action: 'visibility', id: 'comparison', visible: false},
]);
```

A batch is evaluated in order and committed once through the existing controller. Use `set` with a prepared area, point, raster, route or tile layer to add or replace it by ID. To add or remove points, prepare a replacement layer with its new original rows and set it at the same ID. Value and coordinate edits of existing points can use `patchPoints`. For region-derived bubbles, prepare the replacement from its owning geographic source. Point changes rebind ID-based flows. A dangling link rejects the whole batch. Include removal of the dependent route layer in the same batch if it should disappear.

`remove` clears the removed layer's visibility, drawing order and hidden color-class overrides. `visibility` retains original rows. Call `updateOptions` to change other map options or the layer order. Prepared source references for untouched layers remain shared. The controller keeps its subscriptions and reuses the geographic scene when the layout remains compatible.

## Activate a drawn entity and observe the map

`controller.activateItem({kind, id, layerId, viewId})` resolves a currently drawn item by original ID and uses the same interaction policy and native callback as keyboard activation. Omit `layerId` for regions and standalone markers. Provide `viewId` for an inset when you know it. If omitted, lookup starts in the main map and then visits the insets. The returned context identifies the proposed activation. Any controlled selection still needs to be accepted through options. A hidden source, wrong kind, unavailable view or blocked interaction returns a diagnostic.

Use `subscribe` for ordered load, render, resize, data, visibility, camera, selection, pointer and destroy notifications. The render event indicates that the adapter has committed its drawing. A camera or selection event with `applied: false` is a proposal. Observers remain registered across source and projection changes. When updating the same source, measurements and styles preserve a compatible local camera. A new source or projection uses its fitted default unless the caller supplies a camera. An inset retains its local camera while its selector and projection match. Explicit snapshots can restore camera, selection and the prepared sources together.

Pointer coordinates are logical pixels in the map view. The owning view supplies the projection and its inverse. Geographic items expose longitude and latitude in `coordinate`, and `sourceCoordinate` preserves either geographic or planar source units. `projected` represents projection units, including pixels outside an orthographic horizon where the source coordinate has no inverse. Leave and synthetic keyboard-originated activations lack pixel coordinates. `projectedToPixel` and `pixelToProjected` convert the same units in an explicit or owning view. Use `sourceCoordinateToPixel` and `pixelToSourceCoordinate` for the view's source units.

Run the optional local Chromium check with `node tooling/verify-data-lifecycle-browser.mjs` after building Web. It uses a synthetic inset, verifies real pointer coordinates and a controlled camera proposal, imports HTML cells, resizes the host and tears down the map. It makes no external requests.
