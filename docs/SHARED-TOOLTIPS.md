# Shared tooltips

`tooltip.shared` opts into a bounded query of the visible items beneath one position. The default single-item tooltip, its `formatter`, selection callbacks and pointer events retain their existing behavior. Shared presentation has a separate typed formatter; it does not change source data or selection policy.

```ts
createMap(host, preparedMap, {
  pointLayers: [preparedPoints],
  tooltip: {
    shared: {maxItems: 16, tolerance: 3},
    sharedFormatter(context) {
      return {
        title: context.primary?.name,
        lines: [
          ...context.items.map(item =>
            `${item.layerName}: ${item.availability === 'absent'
              ? 'Missing'
              : item.availability === 'null'
                ? 'Null'
                : item.sourceValue}`),
          ...(context.truncated ? ['More overlapping layers were found.'] : [])
        ]
      };
    },
    onError(diagnostic) {
      console.info(diagnostic.code);
    }
  }
});
```

`shared: true` uses the default query options and safe text formatting. `shared: false` or omitting it uses the existing `formatter`. All content is rendered with text nodes; returning markup does not create HTML elements. Null or false suppresses either tooltip. A shared formatter receives at most the configured number of items, plus the explicit `truncated` flag; the engine does not claim an exact count of omitted hits.

## Query contract

`querySharedTooltip(frame, x, y, options)` is also exported for custom interfaces and returns `MapResult<MapSharedTooltipContext>`. It delegates picking to Core's public `queryMapItems`, without cloning a frame, reading the lazy complete point array, or recreating hit-testing geometry.

The query returns one topmost hit per source/layer in only the topmost owning view, ordered from the front of the owning Core stack. Default priority is point/bubble/cluster layers, markers, routes, tilemaps, areas/geoheatmaps, base regions; `layerOrder` can change it. Raster and labels remain hit-through for geometric queries. It never combines a foreground inset with geography underneath it. Hidden layers do not enter the query. `kinds` and `layers` filter the query; a layer filter excludes unlayered base regions and markers. This is not a geographic nearest-neighbor search or expansion of every overlapping point inside one layer. A cluster is an aggregate item, with its existing identity and payload; its members are not expanded.

The context includes `primary`, `items`, `truncated`, `limit`, `viewId`, `pixel`, original `source` metadata, and an explicit coordinate space. Each item retains its source identity, layer name/type, typed original payload, `ref`, `aggregate`, `sourceValue` and `availability`. `value` remains the legacy normalized render value; availability and sourceValue preserve the distinction between numeric zero, explicit null and an omitted measurement. Original point/cell source coordinates are available on the item. Routes and areas do not acquire a fabricated single source coordinate.

For a geographic primary item, context `sourceCoordinate` and `coordinate` are the pointer's WGS84 inverse. For planar maps, `sourceCoordinate` is the pointer's original planar inverse and `coordinate` is undefined. When the primary is a tile, `coordinateSpace` is `grid`, `sourceCoordinate` is that original tile's `[column, row]`, and `coordinate` is undefined. Grid coordinates are never labelled longitude/latitude. Inspect the individual item's `coordinateSpace` when mixing layer kinds. Insets keep their owning view ID and map coordinates; planned payload positions are already placed into root pixels.

## Bounds and lifecycle

`maxItems` defaults to16 and accepts1–256; tolerance defaults to3 root pixels and accepts0–128. Unique known `kinds` and at most1,000 unique original layer IDs are accepted. Invalid configuration rejects an option update before replacing the mounted frame. The tooltip owner caches one position/configuration/frame combination and clears that entry on hide, data/camera changes or destruction. There is no global position cache or render loop.

The default shared content explicitly reports truncation. DOM presentation also exposes `data-tooltip-count` and `data-tooltip-truncated`. A custom formatter receives the same explicit state and controls its wording. Shared text is limited to65,536 UTF-16 code units. Structured content accepts up to257 lines, allowing256 returned items and an explicit truncation line; each line/title is at most4,000 code units and the total remains65,536. Single-toolip limits remain unchanged. Over-budget or malformed content is rejected in full, with `tooltip.onError` diagnostics; it is not silently shortened. Formatter failure hides the tooltip and removes its aria association. Formatter callbacks that replace or destroy the map cannot paint a stale tooltip afterward.

Current Node/linkedom tests cover original zero/null/absence, safe structured text, malformed/throwing formatters, one-entry caching, transactional validation, truncation at the maximum item budget, hidden layers, inset focus/touch behavior, grid/planar coordinate separation and reentrant source updates/destruction. Physical browser and screen-reader acceptance remain separate work.
