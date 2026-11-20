# Neural Maps appearance

Appearance is owned by the Web adapter. It has no Neural UI runtime dependency and never changes geographic identities, original measurements or Core color domains.

```ts
const result = createMap(host, preparedMap, {
  theme: {base: 'dark', fontFamily: 'Inter,system-ui,sans-serif'},
  appearance: {
    border: {width: 1, radius: 12},
    spacing: 20,
    credits: {enabled: true},
    regions: {
      stroke: '#334155',
      states: {
        hover: {stroke: '#60a5fa', strokeWidth: 2},
        inactive: {opacity: 0.35}
      }
    },
    regionStyles: {
      'source-id': {
        fill: '#334455',
        states: {selected: {stroke: '#ffff00', strokeWidth: 3}}
      }
    }
  },
  onHover(context) {
    // Undefined when the pointer/focus leaves. Values retain zero and null.
  }
});
```

`theme` accepts `light`, `dark`, `high-contrast`, or a partial `MapTheme` with an optional `base`. It supplies background/surface, borders, text, accents, selection, region borders, tooltip colors, count contrast text and a plain font-family list. Scalar and bubble legends, labels, cluster counts, controls and tooltips inherit the theme unless their own options override it. Angular fallback binds the same primitives and values.

`appearance.spacing` is geographic fitting padding in logical view units. Core rejects padding that leaves insufficient viewport space. `border` configures a bounded width/radius and optional color. Live updates patch owned SVG/background/border nodes; source coastline nodes remain intact. Insets inherit theme backgrounds/borders unless their source view options provide explicit values.

`regions` supplies defaults. `regionStyles[id]` overrides individual source identities, including the same identities in insets and area layers. Styles support fill, stroke, stroke width, opacity and a bounded dash array. States merge in this order: defaults, region defaults, ID overrides, selected default, global state, ID state. Selection takes precedence over hover; inactive styles are opt-in. Source lines always retain `fill="none"`. An explicit fill override deliberately changes the visual encoding while the original numerical color/measurement remains available; it is not inserted as a new numerical color-axis class.

### Source and area-layer overrides

Use `source` for the base geography only, and `areaLayers[layerId]` for a particular area layer. Each accepts `{regions, regionStyles}` with the same validated fields and states. Two layers can retain the same original province ID while using different appearance:

```ts
appearance: {
  regionStyles: { 'original-province-id': { stroke: '#ffffff' } },
  source: { regions: { opacity: 0.4 } },
  areaLayers: {
    population: {
      regionStyles: {
        'original-province-id': {
          fill: '#336699',
          states: { selected: { stroke: '#ffff00' } }
        }
      }
    },
    rainfall: { regions: { fill: '#44aa88' } }
  }
}
```

Normal attributes resolve global defaults → global identity → layer defaults → layer identity. A non-normal state then applies the selected default (when selected), followed by global, global-identity, layer and layer-identity state attributes. Omitted fields inherit; explicit zero opacity or stroke width remains zero. Base-source lookup has no layer ID; area lookup uses the original prepared area-layer ID. Insets retain the same distinction. Existing global options keep their previous behavior when scoped options are absent. Unmatched style IDs remain inert configuration and never create features or layers.

The same resolved attributes drive initial SVG, live selected/hover/inactive updates and SVG-based exports. Export captures selection, rather than transient hover. The shared budget is 100,000 configured identity/default styles and 1,024 area-layer scopes. Inputs are copied without freezing callers; nested getters, unsafe colors, invalid states or excess budgets reject an update before changing the accepted frame. `resolveRegionStyle` accepts an optional sixth `layerId` argument for framework adapters. This presentation lookup does not change measurements, scalar domains, geographic bounds, source coordinates or geometric picking tolerances.

`appearance.credits` enables optional source credits, custom text/HTTP(S) link and font size. Disabling it does not hide raster-provider attribution. Original source attribution also remains in the exported description. Credits use text nodes/escaped SVG; links cannot execute scripts.

`resolveMapAppearance` returns an immutable validated model without freezing caller metadata. `resolveRegionStyle` exposes effective attributes for each geometry/state. Updates with invalid colors, dimensions, fonts, links or styles return diagnostics before replacing the current frame.

## Scoped styles and exports

The owner sets scoped `--nm-map-*` tokens and compatible local `--neu-*` surface/text tokens. Region nodes expose `.nm-region`, `.nm-region-area`, `.nm-region-line`, `.nm-region-point`, `data-region-geometry` and `data-region-state`.

Set `appearance.regionClasses` to define reusable paint rules and `appearance.regionClassNames` to assign them to original feature IDs. Each name adds an `nm-style-` class to the SVG node. If an ID has several names, later rules take precedence. A source or area-layer assignment can replace the global class list for that ID. An empty list clears it in that scope.

```ts
appearance: {
  regionClasses: {
    coastal: {stroke: '#24618a', states: {selected: {strokeWidth: 3}}}
  },
  regionClassNames: {'original-id': 'coastal'}
}
```

The class rules apply after general styles and before feature and layer overrides for each state. `itemAppearance.classes` provides reusable rules for classified point glyphs, including bubbles. Live SVG, Canvas and WebGL resolve the same typed point rules. The configured rules are materialized in exported SVG, images and PDF. Angular renders normal point paint and region classes in its initial SVG. External stylesheet overrides apply to the owning page and require an equivalent typed rule to carry into other renderers or exports. Exports retain accepted selection and configured styles.

## Optional export composition

`registerExportLayer(id, serialize, settings?)` captures a callback and immutable settings. The callback receives the root frame and a unique namespace; it returns self-contained SVG through `MapResult<string>`.

- `overlay` (default) is placed after inset scenes and before legends/credits.
- `geometry` is placed in `viewId` local pixels after camera-transformed regions/areas and before routes, labels, points and annotations.
- `screen` is placed after screen annotations for its view and stays outside the camera/gesture geometry group.

Removed/unknown local views skip their callbacks. A geometry layer can set `replaceAreaLayer` to hide that matching vector layer in that view only after a successful replacement export. Original Core data and picking remain available. Unregistering restores vector export automatically. Failed callbacks, export-budget failures and map/camera/selection changes during serialization reject the export rather than mixing snapshots.

`setCamera(camera)` validates root-camera proposals even when the camera is controlled. An uncontrolled proposal is copied into an immutable Core frame; a controlled proposal is reported without applying it. Callback proposals remain mutable, and mutating them cannot change the accepted camera.

### Keep a view during updates

Set `preserveViewOnUpdate: true` when a source, projection or fit changes and you want the same original coordinate to remain at the center. The controller clamps the zoom to the new limits and recalculates the pan against the new geometry. An inset keeps its independent camera when its ID and source selector match. Explicit main or inset cameras take precedence. A different coordinate space or a center outside the new projection fits the new view. Surviving uncontrolled selections retain their original IDs within the same coordinate space.
