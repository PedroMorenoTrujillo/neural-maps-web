# Item appearance

Use `itemAppearance` for normal, hovered, selected and inactive paint on points, bubbles, clusters, markers, tiles and routes. Flow styling changes the ribbon fill, the physical edge and inherited endpoint fills. Point styling changes the accepted glyph, including custom vectors and PNG opacity and borders. The PNG retains its original pixel colors.

```ts
const map = createMap(container, geography, {
  pointLayers: [cities, populations],
  routeLayers: [flights],
  selectedId: null,
  selectedArea: null,
  itemAppearance: {
    inactiveWhen: 'selection',
    inactiveOpacity: 0.34,
    kinds: {
      point: {states: {hover: {radiusScale: 1.16, strokeWidth: 2}}},
      bubble: {states: {hover: {stroke: '#2257a2', strokeWidth: 2}}},
      cluster: {states: {hover: {fill: '#174474', labelColor: '#ffffff'}}},
    },
    classes: {
      major: {states: {selected: {fill: '#123975', stroke: '#ffffff'}}},
    },
    layers: {
      flights: {
        classNames: {'outbound-1': 'major'},
        style: {states: {hover: {fill: '#2f6799', strokeWidth: 2}}},
        items: {'outbound-1': {states: {selected: {stroke: '#123975'}}}},
      },
    },
  },
});

if (map.status === 'ok') {
  createMapSelection(map.value, {mode: 'multiple', behavior: 'modifier'});
}
```

Kind, shared class, layer, layer class and original item ID rules apply in that order. Supply point classes in source rows or assign classes by original ID with `layers[id].classNames`. Use `markerClasses` for standalone marker IDs. SVG exposes the corresponding `nm-style-*` tokens. Selected paint takes precedence over hover. `inactiveWhen` accepts `hover`, `selection` and `both`. Tracking-disabled items keep their normal paint.

`fillOpacity` affects vector fill and PNG pixels. `opacity` is an overall multiplier. `radiusScale` applies to point, bubble, cluster and marker glyphs. `labelColor` paints the cluster count. General labels and tooltip values use the map's existing label and tooltip options.

Geometry, measurements, color and size legend domains, hit testing and CSV values retain the accepted Core model. SVG updates the hovered and selected shapes in place. Dense Canvas and WebGL layers stream updated paint through their current renderer. SVG and PNG exports preserve applied selection and its inactive state. Pointer and keyboard hover are transient. Each inset uses its own glyph geometry and view-scoped cluster IDs.
