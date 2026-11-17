# Flow ribbon bodies

Flow layers retain their existing schematic quadratic centerlines, original IDs/endpoints and weight-to-width mapping. Their default `body.shape: 'stroke'` keeps the existing line rendering. Opt into `body.shape: 'ribbon'` for a filled body with an independent outline:

```ts
const flows = prepareFlowLayer([
  {id: 'original-link', from: [-3.7, 40.4], to: [2.35, 48.85], weight: 12}
], {
  id: 'flows', minWidth: 2, maxWidth: 20,
  body: {
    shape: 'ribbon', growTowards: true,
    fillOpacity: 0.6, stroke: '#ffffff', strokeWidth: 1,
    tolerance: 0.25, maxVertices: 4096
  },
  endMarker: {type: 'arrow', width: 20, height: 16}
});
```

Body fields resolve from layer to row, independently of endpoint markers. Omitted fill inherits the final route color or pattern; explicit fill takes precedence. `fill: 'none'` with a visible stroke creates a hollow ribbon. Fill opacity multiplies route opacity; the border uses route opacity independently. Width continues to encode original weight. `growTowards: true` increases width linearly from zero to that width in the original link parameter; it is not a measurement of transport time or speed. A constant-width body uses `growTowards: false`.

Core plans the same evenodd contour and physical border consumed by Web, selection, SVG export and Angular fallback. Tapered picking tests the actual ribbon rather than its maximum-width centerline tracker. Hollow ribbons track only the outline. Dash gaps retain continuous geometric tracking on that outline. Original end caps use the route's cap rule; antimeridian/horizon cuts create neither new end caps nor transverse border bars. Source progress survives those cuts, so a growing body does not restart from zero after a seam.

Hemisphere bodies use an exact per-view disk clip in drawing and picking; tracking tolerance does not select body ink outside it. This clip is specific to ribbon bodies and does not assert a new general projection-domain clipping policy for all symbols. Insets consume local planned coordinates and own SVG namespaces. Selection owns its clip definitions and exported references; removing a clip or dash also removes obsolete live attributes.

The mesh bounds the error of its own offset quadratic contour analytically, including floating-point and round-cap reservations. Default tolerance is 0.25 view pixels, configurable from 0.05 to 4; this is separate from geographic source-segment sampling. Default per-route limits are 4,096 vertices and 100,000 work units, with hard limits of 16,384 and one million. Each planned view also enforces aggregate limits of one million vertices and one million work units. Failure returns a diagnostic before Web replaces the accepted scene; geometry is never silently truncated. Construction/object overhead and actual browser paint require separate measurement.

These ribbons are derived flow presentation, not administrative polygons or measured road geometry. Wide self-crossing contours use the declared evenodd rule consistently; no source geometry is repaired. Original flow data, zero/null/absent weight provenance and source-only camera fitting retain their own contracts. The Core source archive includes `docs/FLOW-RIBBON-DESIGN.md` and numerical/source-lineage regressions. Browser, GPU and physical mobile acceptance remain separate from Node/Angular DOM tests.
