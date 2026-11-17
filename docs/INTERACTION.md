# Object interaction policy

`MapOptions.interaction` configures Web object interaction independently from
geography, measurements, colors, visibility and the Core picking APIs.

```ts
const mapResult = createMap(host, source, {
  interaction: {
    cursor: 'grab',
    regions: {selection: false},
    layers: {
      referenceBoundaries: {tracking: false},
      stations: {tooltip: false, cursor: 'crosshair'},
      measurements: {hover: false}
    }
  }
});
```

The optional policy supports these boolean capabilities:

| Capability | When false |
| --- | --- |
| `tracking` | The object's native pointer/focus inspection and user activation are disabled; its hover, tooltip and selection capabilities are also false. |
| `hover` | The object does not become the native hover context or receive hover/inactive visual states. |
| `tooltip` | The Web tooltip owner does not include the object, including in shared tooltips. |
| `selection` | Native object activation is disabled: region/area selection, point/route/tile/marker callbacks, annotation callbacks and cluster activation/automatic cluster zoom. |

All switches default to true. `selection: false` can retain hover and tooltip
inspection. `tracking: false` blocks object editing through `createPointEditor`;
`selection: false` alone still permits the explicitly installed point editor.

Camera navigation is independent. Map pan, two-finger pinch, wheel and keyboard
camera controls remain available. A feature double click that cannot activate a
region uses the normal navigation zoom rather than selecting/focusing that
region. The policy does not hide an object, change opacity or replace source
geometry. It does not remove original source information from the accessible
explorer or data table.

## Global, group and layer rules

The same `MapInteractionRule` fields can be applied globally, to `regions`,
`markers`, `annotations`, or to `layers[originalLayerId]`. Layer IDs refer to the
original prepared point, bubble, route/flow, area/geoheatmap, cartogram or
annotation layer. Rules can be prepared before a dynamically loaded layer exists.

Boolean inheritance is **restrictive**. A false global switch is a master switch;
a group/layer true cannot reactivate it. Annotation group restrictions and its
layer restrictions both apply. For example, global `tracking: false` keeps every
object untracked even if a layer says `tracking: true`. To disable one layer while
retaining the others, set `layers.layerId.tracking: false` and leave global
tracking enabled. Setting the policy to `undefined` restores the default policy.

Cursor keywords inherit in the opposite direction: an explicit layer cursor
wins over its group cursor, then the global cursor. When no cursor is configured,
tracked objects use the existing pointer cursor and the background uses grab.
The exported `mapInteractionCursors` list contains the accepted keywords:
`auto`, `default`, `pointer`, `crosshair`, `grab`, `grabbing`, `move`, `help`,
`not-allowed`, `wait`, `progress`, `zoom-in`, `zoom-out`, `cell`, `text`, `none`.
URLs, arbitrary CSS declarations and unsupported strings are rejected.

`resolveMapInteraction(policy, target?)` validates a policy and returns a typed
`MapResult<ResolvedMapInteractionRule>` for a target `{kind, layerId?}`. The Web
renderer validates policy updates before accepting the replacement scene.
Rules accept plain objects without accessors, unknown keys or callbacks. There
are at most 1,000 layer overrides; layer IDs are nonempty strings of at most
2,048 characters. IDs such as `__proto__` and `constructor` are handled as own
source keys rather than inherited object properties.

## Pointer and keyboard behavior

Without an interaction policy, the renderer retains its existing DOM/picking
inspection path. When the top item is explicitly untracked, coordinate pointer
input can reach a real eligible item underneath it. The fallback query stays in
Core's topmost owning view, including shaped and overlapping insets. It never
selects geometry underneath an inset viewport. An untracked annotation also lets
coordinate pointer input reach eligible geometry underneath. A tracked annotation
with `selection: false` remains a tracked annotation; it does not activate an
underlying item.

Keyboard activation uses the actual focused identity. It does not invent a
coordinate to activate an object underneath an untracked focused item. The
native point `[`/`]` cursor skips untracked layers. Enter/Space activation,
region traversal selection and annotation shortcuts respect the same effective
capabilities as pointer activation. A policy change clears the native traversal
cursor so that an old index cannot silently refer to a different eligible source.

`onHover` receives no disabled object. Disabling hover for an already hovered
object clears its visual state and sends one undefined hover notification, after
the accepted scene has painted. Disabling selection does not clear an existing
selection; subsequent user input cannot activate the disabled object.

Pointer events still describe real input coordinates and the owning view. Their
`item` is the actual tracked item, or undefined when none is tracked. The policy
does not fabricate a selection event for an activation that it rejected. If an
application pointer observer replaces the scene before activation, the obsolete
activation is discarded. Input callbacks that throw are isolated and reported
through the existing `onEventError` hook as `EVENT_LISTENER_FAILED`; an error
observer cannot interrupt later input. Source replacement/destruction from an
activation callback is respected before emitting selection for the old source.

## Shared tooltips and pure queries

Shared tooltip filtering happens **before** the configured `maxItems` limit.
An eligible lower layer can appear even if many higher layers have tracking or
tooltip disabled. Ineligible layers do not consume the item limit or cause a
false truncation report. The tooltip owner cache includes policy identity, and
changing policy invalidates the old presentation.

Core `MapQueryOptions.excludeLayers` is a general, policy-independent filter.
Exclusion wins over `layers` inclusion, applies before item limits and leaves
unlayered base regions and markers alone. Kinds can filter those unlayered
sources. Each inclusion/exclusion list is unique and bounded to 1,000 IDs. A
shared tooltip's explicit exclusions and its effective policy exclusions share
that combined exclusion budget. `tooltip.shared.excludeLayers` has the same
runtime validation as its TypeScript type.

Public `queryMapItems` and `querySharedTooltip` remain pure queries. They return
actual source geometry even when a Web policy disables native interaction.
Semantic SVG `<title>` and ARIA source labels also remain descriptive metadata;
the tooltip switch controls Neural's tooltip UI, not a browser's interpretation
of SVG metadata. Static exports retain source descriptions.

## Explicit application APIs and other owners

The policy controls **user interaction**, not application authority. Explicit
`map.select`, `map.selectArea`, `map.focus`, `map.activateTile`, point patches and
selection-owner `select`, `toggle`, `setSelected` or `clear` keep their normal
programmatic semantics. They do not become silently unavailable because a layer
is untracked. An application can intentionally implement a different interaction
using these APIs.

The default accessible explorer and a custom `onActivate` handler are both gated
when the explorer's user clicks or presses its activation key. Source reading,
focus movement, descriptions and original data remain available. The selection
owner receives accepted native activations and independently gates its annotation
shortcut, so installing it does not bypass object policy. Explicit calls to its
programmatic methods retain application authority.

The cursor owns only the drawing surface's inline `cursor` property. It records
its prior value and priority, adopts a different external value as the new base,
and restores only a value/priority pair still matching its last write. Removing
the policy, replacing the source or destroying the map releases that lease.
Unrelated inline styles are untouched. An external write identical to the last
owned value and priority is indistinguishable from no change.

## Verification and scope

`tests/interaction.test.mjs` exercises restrictive inheritance, safe cursors,
invalid-update rollback, actual multi-layer hit fallthrough, independent
capabilities, filtering before shared-tooltip limits, native keyboard activation,
point traversal, insets, selection/accessibility integration, callback source
replacement, exceptions, cursor priority/external takeover, pan/pinch and editor
policy. `tests/query-exclude-layers.test.mjs` verifies exclusion semantics in Core.
Existing selection, accessibility, navigation, gesture, tooltip, event, inset and
editor suites remain applicable. LinkeDOM tests verify controller/DOM behavior;
physical browser cursor rendering, native SVG metadata hints, touch hardware and
screen-reader acceptance still require physical browser/device review.
