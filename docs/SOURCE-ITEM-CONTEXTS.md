# Source-aware item contexts · 0.0.2

SDK-created `MapItemContext` objects use the same scalar contract in the single tooltip formatter, `onHover`, point keyboard cursor, labels and item selection/pointer events. Pointer hit testing, DOM focus and taps retain the owning root/inset view and original item/layer identity. Legacy callbacks such as `onPointSelect` and `onRouteSelect` continue receiving their original planned-model argument.

| Original measurement | `value` | `sourceValue` | `availability` | `aggregate` |
| --- | --- | --- | --- | --- |
| Numeric zero | `0` | `0` | `value` | `false` |
| Explicit null | `null` | `null` | `null` | `false` |
| Omitted | `null` | `undefined` | `absent` | `false` |
| Computed cluster | Computed value | `undefined` | State of computed value | `true` |

SDK contexts own all four fields, including an own `sourceValue: undefined` for absence and aggregates. The public extra fields remain optional so existing user-created contexts still type-check. An internal helper without prepared sources cannot assert an original state; it leaves `availability` unknown instead of inferring absence from a planned null. JSON serialization omits undefined properties, so retain `availability` and `aggregate` when storing a context.

Points and bubbles resolve the prepared source layer and its authoritative original-availability flag through Core's constant-time ID lookup. Preparation may normalize an omitted numeric value to null; that normalized scalar does not override the original flag. Source regions and areas use their applied feature measurement and `feature.availability`, never `feature.properties.value`. Tiles require an explicit number or null; their API does not accept an omitted measurement. Markers currently support a number or omission. Routes use prepared source flags; an unmeasured flow's visual fallback weight of one remains in `context.route.value`, while `context.value` is null and `sourceValue` is undefined. A measured one remains a measured one.

Clusters are computations, not an original source row. Their existing identity, planned payload and computed `value` remain available. Single and shared Web tooltips expose `aggregate: true` with no original scalar claim (`sourceValue: undefined`). Default content labels the value `Agregado`. The lower-level public Core `queryMapItems` API keeps its existing aggregate result contract; Web normalizes only its tooltip contexts. Members are never expanded to manufacture a measurement or a hover row. This does not complete every cluster-content variant in parity item19.05.

Default single and shared content distinguishes `Sin valor`, `Sin datos (null)` and numeric zero across applicable item families. Formatters can use these same flags for their own wording:

```ts
formatter(context) {
  const value = context.aggregate ? `Aggregate: ${context.value}`
    : context.availability === 'absent' ? 'No measurement'
    : context.availability === 'null' ? 'Explicit null'
    : String(context.sourceValue);
  return `${context.name}: ${value}`;
}
```

Immutable accepted layer lists have a weakly held ID index reused across camera/focus/hover operations. Source flags and rows use Core lookups; hover does not scan point arrays, coordinates or cluster members. Caller-owned mutable layer lists are checked anew, so replacing a model with the same layer ID cannot reuse stale flags. Map option snapshots keep accepted sources stable until the next explicit update. Hover deduplication compares measurement state as well as identity, allowing a changed measurement at the same ID to reach `onHover`. Reentrant hover/formatter callbacks cannot paint stale tooltip content after replacing or destroying the map. Selection callbacks that replace a frame cannot emit an old selection item with new source flags or revive its tooltip; cluster navigation retains its deliberate zoom behavior.

`tests/item-source-context.test.mjs` covers the source families, single/default/formatter/onHover contexts, root/inset focus/pointer/tap, keyboard cursor, snapshot restoration, mutable-source replacements, aggregate semantics, bounded lookups and reentrant destruction. Bubbles with null/absent values keep Core's zero-radius presentation; tests inspect their context and keyboard route without fabricating a visible bubble.

The optional `tooling/verify-tooltip-browser.mjs` uses authored synthetic geography and observations. It verifies actual Chromium pointer/focus/keyboard and CDP single taps for zero/null/absence, default text and `onHover`, in root and inset views; it also retains placement, bounded shared queries, truncation, hidden layers, scroll, ARIA cleanup and390px/DPR3 checks. It records its browser version and bundled SDK hash. This is browser acceptance evidence, not certification of physical devices, other browsers or every tooltip timing/sticky/portal/split variant.
