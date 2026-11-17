# Responsive presentation rules

`createMapResponsive` is an optional Web owner. It changes presentation when the
map's **planned logical width and height** cross a rule boundary. It listens to
`resize` and `render` on the existing map event channel. It creates no
`ResizeObserver`, media-query listener, timer or polling loop. Host measurement
continues to belong to `createMap`; explicit `width`/`height` still take priority.

```ts
import {createMapResponsive} from '@neural-maps/web';

const result = createMapResponsive(map, {
  rules: [
    {
      id: 'compact',
      condition: {maxWidth: 520},
      options: {
        showControls: false,
        labels: {enabled: false},
        colorLegend: false,
        tooltip: {maxWidth: 240}
      }
    },
    {
      id: 'short',
      condition: {maxHeight: 360},
      options: {showLegend: false}
    }
  ]
});
if (result.status === 'invalid') throw Error(result.diagnostic.message);
const responsive = result.value;
// responsive.setEnabled(false) restores the presentation it still owns.
// responsive.updateRules(nextRules) validates before replacing the rules.
// responsive.refresh() explicitly retries after a reported controller error.
// responsive.destroy() restores owned presentation and removes subscriptions.
```

This API is a presentation subset of Highcharts responsive rules. It does not
claim complete responsive-option parity or physical device acceptance.

## Matching and precedence

All condition bounds are inclusive. Conditions support `minWidth`, `maxWidth`,
`minHeight` and `maxHeight`; omitted bounds impose no restriction. Every matching
rule applies in array order. Later rules replace an earlier rule's **complete
option property**, following the shallow semantics of `map.updateOptions`.
For example, a later `labels: {enabled: false}` replaces an earlier
`labels: {fontSize: 12, enabled: true}`. It does not retain `fontSize: 12`.
An empty condition matches every size. IDs must be unique and nonempty.

The map's current frame is authoritative, including the minimum view dimensions
and any explicit application dimensions. A stale event whose frame has already
been replaced is ignored. Rendering the same effective configuration performs
no additional map update. Rule input is copied and frozen; subsequent caller
mutation cannot change the accepted rules.

## Allowed presentation properties

`MapResponsivePatch` is derived from these `MapOptions` properties:

- `theme`, `appearance`, `navigation`
- `labels`, `tooltip`, `colorLegend`, `bubbleLegend`
- `showLegend`, `legendPosition`, `showLabels`, `showControls`
- `canvasThreshold`, `title`, `description`, `wheel`, `touchInteraction`

Callback properties are excluded recursively from the TypeScript patch type and
rejected at runtime, including label/tooltip formatters, legend value formatters
and custom text measurement. Configure callbacks on the map's base options.
A responsive rule can temporarily replace an entire property containing a base
callback; the original complete property, including its callback reference, is
restored when the rule releases ownership.

Data, source models, layers, selection, cameras, projections, `width`, `height`,
point-renderer selection, prepared patterns and application callbacks are not
responsive patches. This prevents source replacement, camera resets and size
feedback loops from a presentation rule. Rule predicates are fixed dimension
conditions; arbitrary condition callbacks are not supported.

The normal map option validators still validate an effective patch before it is
accepted. A structurally valid but inactive patch with an invalid style value can
therefore report a controller rejection when its rule first becomes active.

## Ownership and application updates

The owner retains a base and its last applied value **per complete option
property**. A different external value becomes the new base; the active rule is
then reapplied. When the rule stops matching, is disabled, or is destroyed, the
owner restores that base only if the current value still equals its last applied
value. Unrelated properties and later external changes remain intact.

For example, if compact mode supplies `theme: 'dark'` and the application calls
`map.updateOptions({theme: 'high-contrast'})`, compact mode continues to display
its dark theme. Leaving compact mode restores `high-contrast`, not the theme
from initial construction. An external write structurally identical to the
owner's current value is indistinguishable from no change; it does not replace
the saved base.

Source replacement is an ownership boundary. The owner drops old source leases
without restoring them into the new map, then evaluates the rules against the
new source's current options. Even an identical new-source value is its new
base. If the application passes inherited responsive options to the new source,
those inherited values become authoritative; the owner does not infer an older
application configuration.

Only one responsive owner can be installed per map. Destroying it always removes
the guard and subscriptions, even if a controller rejects restoration. Map
destruction releases ownership without writing to a dead controller. Destruction
from a map callback also restores fields from an update already in flight, while
checking source identity and the last intended value before writing.

## Errors, callbacks and budgets

All mutating owner methods return `MapResult<MapResponsiveState>` except
`destroy()`, whose restoration errors go to `onError`. Rule validation failure
leaves the prior rules in place. A controller rejection leaves its atomic map
state and the prior rule configuration intact. If a controller throws after
acceptance, the owner attempts one selective rollback: only properties still
holding its intended value, and only on the same source. It never restores an
entire map snapshot over application changes. Rollback and destruction recovery
are bounded single update calls and can themselves report failure.

An application can observe immutable state through `getState()` and `onState`.
Reentrant state callbacks queue another reconciliation of the latest owner
configuration; a nested method returns the state available at that point. Errors
from `onState` or `onError` become diagnostics without recursively invoking an
error observer. Recovery methods called inside `onError` are rejected; retry
explicitly after the callback returns. After an operational failure, automatic
rule application pauses until `refresh`, `setEnabled` or `updateRules` is called.

There are at most 64 rules. `maxUpdates` is an integer from 1 to 64, default 64.
It bounds reconciliation passes and responsive writes in a synchronous event
chain, including queued `render` feedback. Writes in the same JavaScript turn
share that budget. A single microtask resets the counter; it performs no map
update and never retries work. This prevents an application event callback and a
responsive rule from fighting indefinitely. A budget error pauses the owner.
Selective rollback/restoration remains a bounded recovery operation.

Each rule's options allow at most 16,384 structural nodes, depth 16, arrays of
4,096 items, strings of 65,536 characters and 1,000,000 string characters in total.
Conditions are finite values from 0 through 1,000,000. Cycles, accessors, sparse
arrays, platform objects, functions and nonfinite numbers are rejected. Structural
comparison is bounded and never traverses geography or point models because
those are not responsive option properties.

## Verification

`tests/responsive.test.mjs` exercises inclusive boundaries and precedence,
complete-property replacement, no-op render events, immutable rule inputs,
external option takeover, enable/disable/exit restoration, source replacement,
atomic rejection and selective exception rollback, observer reentrancy, queued
feedback budgets, cleanup failure, destruction during an in-flight update and a
real `createMap` controller in LinkeDOM. That integration changes logical mobile
and desktop dimensions and checks original source identity and configuration
restoration. It is not a physical browser, mobile gesture or visual acceptance
result.

## Rounded viewport and reproducible Chromium checks

The fixed map stage clips all geometry, point bitmaps and annotations with the configured rounded radius; camera previews transform its contents, not this viewport mask. The frame border is painted in an untransformed foreground above SVG/Canvas/WebGL points. Root SVG clips are identified independently of image/pattern resource definitions, so changing the radius cannot update the wrong resource. SVG export retains its own final border and rounded frame.

`npm run check:browser` is an optional local acceptance command. Install Playwright Core in the private development tooling or set `NEURAL_MAPS_PLAYWRIGHT_MODULE` to its module path, and optionally `NEURAL_MAPS_CHROMIUM_PATH` to the Chromium executable. It serves a temporary SDK fixture only on loopback and checks screenshot pixels for rounded corners/foreground borders across three renderers, default/custom order and two radii after zoom. It also checks Chromium CDP-emulated pan/pinch at DPR 3 and horizontal overflow at 320/390/549/768 pixels. The report is written to ignored `artifacts/browser-verification.json`. The default Node suite does not require a browser installation.

A Chromium 156 headless run exercises real browser compositing and input events; its WebGL backend may be software. It does not establish physical mobile behavior, hardware GPU speed, Safari/Firefox compatibility, screen-reader acceptance or universal FPS. In particular, implicit touch capture transfer from an SVG child must not be confused with loss of the map surface's capture. The gesture regression suite covers that distinction.
