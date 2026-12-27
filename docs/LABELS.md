# Neural map labels

The same immutable label scene drives live SVG, standalone SVG, image export and the Angular fallback. Labels retain the original item ID, kind, layer, view and measurement. Moving a label never moves its source or creates geographic coordinates.

Existing `showLabels`, plain-text formatters, multiline text, priorities and placement alternatives keep their defaults. Advanced options are opt-in:

```ts
import type {MapLabelOptions} from '@neural-maps/web';

const labels: MapLabelOptions = {
  units: 'root' as const,
  fontSize: 12,
  positions: ['above', 'below', 'right'] as const,
  rotation: 20,
  align: 'center' as const,
  verticalAlign: 'middle' as const,
  offset: {x: 8, y: -4},
  connector: {stroke: '#334155', strokeWidth: 1, gap: 3},
  resolve: context => context.id === 'priority-region'
    ? {priority: 1000, rotation: 0}
    : undefined
};
```

`align` and `verticalAlign` select the unrotated block's attachment point. Rotation uses that point as its pivot. Placement alternatives translate the rotated envelope to the requested side of the source anchor, keeping the configured distance. Rotation is in degrees; finite turns are normalized.

`units: 'view'` is the default and preserves existing font sizes, offsets, distances, halos and connector widths in logical pixels of each view. `units: 'root'` uses logical pixels of the root map, preserving physical label sizes in small insets. Returned drawing coordinates remain local to the owning view. Advanced labels expose `sourceViewId` and `rootAnchor`; the resolver receives both local `anchor` and `rootAnchor` as immutable values.

Rules merge in this order: global, item kind, layer, entity `resolve` result. Return `false` from the resolver to hide one entity; return `undefined` to keep its rule. Its `text` override replaces the formatter for that item. Resolver overrides contain values, without nested callbacks. Enable additional item kinds explicitly through `kinds` or `layers`.

Return an array of identified variants to place more than one label on the same source entity.

```ts
const labels: MapLabelOptions = {
  kinds: {point: true},
  resolve: item => item.kind === 'point' ? [
    {id: 'name', format: '{name}', positions: ['above'], fontSize: 13},
    {id: 'value', format: '{value}', positions: ['below'], fontSize: 10},
  ] : undefined,
};
```

Each variant inherits the entity's existing rules and uses its own placement alternatives, priority and style. Variants participate independently in collision planning. `MapLabel.labelId` identifies the variant while `label.context.id` preserves the source ID. Each entity can return up to 16 variants with unique IDs, and every candidate counts toward the existing `maxCandidates` budget. Return an empty array to hide the entity's labels.

Structured content uses text runs:

```ts
import type {MapLabelOptions} from '@neural-maps/web';

const labels: MapLabelOptions = {
  formatter: context => ({
    lines: [
      {runs: [{text: context.name, fontWeight: 'bold' as const}]},
      {runs: [{text: String(context.value), color: '#0f766e', fontSize: 14}]}
    ]
  })
};
```

Each run supports text, font size, font family, normal/bold weight, normal/italic style and hexadecimal color. Content is copied into owned text/tspan primitives and escaped; it does not accept HTML, arbitrary CSS, links or external images. Newlines belong between structured lines. Plain strings still support newlines. Caller objects remain mutable and unfrozen.

Connectors are straight screen-space segments from the original anchor to the nearest edge of the rotated text body. `gap` stops the line before the body; `minLength` suppresses short connectors. An anchor inside the body has no connector. Connector paths and labels use `pointer-events="none"` and retain their original view clipping. Connector lines do not participate in text-body collision tests.

## Text along routes

Enable `routePath` on the route rule to place a single line of text along a visible route or flow.

```ts
const labels: MapLabelOptions = {
  kinds: {route: {enabled: true, routePath: {startOffset: 50, offset: -6}}},
  format: '{name}',
};
```

The text follows the longest continuous route fragment in its view. `startOffset` locates the centre of the text as a percentage along that fragment. `offset` adjusts its perpendicular displacement in the selected label units. The route keeps text upright by default, and `keepUpright: false` preserves the route direction. Source geometry and values stay intact.

Labels use the tangent at the anchor for collision planning. A label that is too long for the available path uses straight placement. Multiline labels continue to use their configured ordinary placement. Path guides are bounded to 4,096 segments per route. Live SVG, Angular's initial SVG and SVG or image exports share the same accepted path guide.

Collision planning uses an AABB broad phase and rectangle SAT for rotated bodies. The accepted-label index uses immutable STR blocks with a bounded insertion buffer. Ellipse and polygon fields test body containment, including concave notches, while placement alternatives remain available. Source anchors covered by another view or outside their own field do not create labels in a different view. `allowOutside` allows cropped text; the SVG field still clips its content.

Limits are explicit: 100,000 candidates, 10,000 accepted labels, 2,048 text characters, 32 lines and 64 runs per label. Aggregate defaults are 1,000,000 characters and 100,000 runs. `maxVisits` defaults to 4,000,000 and `maxComparisons` to 1,000,000; exceeding a work or text budget returns a diagnostic. Normal `maxCandidates` and `maxLabels` limits remain successful partial scenes with limit flags. Label fonts accept sizes from 1 to 256 in the selected units.

The default Unicode width estimate is deterministic. Supply `measureText(text, fontSize, font)` for host font metrics; `font` contains the family, weight and style. Existing two-argument measurement callbacks remain valid. Font shaping and browser font availability are supplied by the host.

Creation, updates and camera changes plan every view before accepting a scene. Invalid callback results or callback exceptions retain the previous valid scene. A reentrant camera, selection, update or destruction invalidates obsolete outer planning; a successful inner action remains authoritative. Painting and export consume the accepted scene without invoking label callbacks again. `getMapLabels(frame)` reads that scene. Explicit standalone rules are copied and revalidated without copying unrelated map measurements.
