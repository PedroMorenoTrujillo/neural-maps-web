# Route measurements and visual defaults (0.x)

An omitted flow weight has an existing visual default of 1. This remains the `PreparedRouteLayer`/`PlannedRoute` rendering value and continues to determine the normal width. It is not proof that the original source contained a measurement of 1. The prepared source availability flag distinguishes an omitted weight, explicit null, real zero and real numeric values, including a measured 1.

Source-aware Web `MapItemContext` objects now expose optional `availability: 'absent' | 'null' | 'value'`. Their `value` is null for absence and explicit null, and the original number otherwise. The flag distinguishes the two null cases. This applies to route label/priority/resolver contexts, pointer/focus/keyboard hover contexts and single-tooltip formatter contexts when their original prepared route source is known. Candidate label planning uses the candidate options, without reading stale accepted source data during an update.

The default single/shared tooltip, accessibility route description, CSV/table exports and sonification source use original availability. Omitted flow measurements no longer become fabricated numeric notes. With sonification `missing: 'rest'`, absence and null produce null-valued rests; with `missing: 'skip'` they are omitted. Measured zero and one remain real numbers. Audio source projection caches minimal scalar rows once per immutable prepared layer, without copying route coordinates or member records on camera refreshes.

Native SVG titles also omit unknown measurements. A source default does not mutate original coordinates, availability or prepared models; plotting widths, picking and rendering still use the established visual value.

## Explicit compatibility boundaries

`onRouteSelect` continues to return the `PlannedRoute` visual model. Its `value` can still be 1 for an omitted flow weight. A source-aware context retains that same visual model in `context.route`; inspect `context.value` and `context.availability` for original measurement semantics instead.

Core query results, including items delivered to a custom shared-tooltip formatter, retain their existing `value` contract. Use `item.sourceValue` together with `item.availability` for exact original measurement semantics. An omitted source value is undefined there; explicit null stays null. The default shared tooltip already uses these flags.

Pattern callbacks continue their existing rendering-value contract as well. They are not newly certified as original-data callbacks. Code needing source availability in such a callback can look up its prepared route layer and use the public O(1) `getPreparedRouteAvailability(layer, id)` getter. A value of 1 alone must never be used to infer that a measurement is absent.

Internal route-context construction without an original prepared source or explicit availability metadata retains its legacy visual fallback. No heuristic can distinguish a real measured 1 from an omitted weight's visual 1 from that number alone.

These changes cover route measurement availability in Web adapters. They do not add new animation/state behavior, change Core visual values, or certify browser/audio-device behavior from injected host tests.
