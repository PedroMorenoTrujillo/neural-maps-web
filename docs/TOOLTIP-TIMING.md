# Tooltip timing and contact · 0.0.2

The optional timing fields follow the Highmaps `TooltipOptions` reference pinned in the Core audit. They do not change the normal compact tooltip content, size or placement.

```ts
const tooltip: MapTooltipOptions = {
  showDelay: 150,
  hideDelay: 250,
  stickOnContact: true,
};
```

`showDelay` and `hideDelay` accept integer milliseconds from zero to 60000. Their defaults are both zero, preserving immediate existing behavior. `stickOnContact` defaults to false. These fields must be own data properties; accessors and inherited timing fields are rejected before accepting a scene.

Only the initial pointer hover waits for `showDelay`. Repeated pointer moves over the same item update the eventual position without restarting its deadline or repeatedly formatting content. Switching to another item before the tooltip appears replaces that pending request. Once a tooltip is visible, moving to another item updates it immediately. Shared queries use the latest accepted pointer sample when the timer fires, retaining the source zero/null/absence and owning view contract.

`hideDelay` applies to normal pointer exit. Repeated exits retain one deadline; pointer reentry cancels it. The owner and its `aria-describedby` relationship stay intact until the tooltip actually closes. Focus, keyboard exploration, taps and explicit programmatic selection remain immediate, regardless of `showDelay`. Focus loss and touch pointer exit close immediately.

With `stickOnContact: true`, the last visible tooltip remains while the pointer travels through empty map space toward its text. Entering the tooltip holds that content without switching its source; its text accepts pointer contact. Returning to the drawing allows the next item hover to update it immediately. Leaving the map or leaving the tooltip toward the outside starts the normal hide delay. This contact policy introduces no extra controls, arbitrary HTML, links or interactive component slots.

Accepted options/source/camera/snapshot changes, gesture start, Escape, `hideTooltip()` and destruction cancel pending work immediately, including while the tooltip is in contact. Failed transactions keep the previous accepted state. Each tooltip owner retains at most one timer and one pending show request. Generation checks reject callbacks from canceled timers, including callbacks already queued when canceled. Formatter reentry cannot repaint content after explicitly dismissing, replacing or destroying the map. Controller teardown removes its tooltip contact listeners.

The same options pass through Angular's existing `MapOptions` contract. No framework-specific timer or duplicate tooltip renderer is required.

`tests/tooltip-timing.test.mjs` uses deterministic clocks and the real controller DOM path to verify deadlines, rapid item changes, cancellation, source/inset/shared contexts, focus/taps, contact and reentry. The optional Chromium acceptance tool verifies actual browser events and layout separately. These tests do not certify physical devices, screen readers or every combination of tooltip behavior. Outside/portal positioning, custom positioners and split panels remain separate work in T04 and parity item19.04 remains partial.

Single item content can vary by map, entity kind or layer ID. Set `tooltip.formatter` for the map default, `tooltip.kinds.bubble.formatter` for bubbles and `tooltip.layers.cities.formatter` for a specific layer. Layer formatters take precedence over kind and map formatters. An explicit null searches those same scopes for `nullFormatter` first. Omitted values still use the regular formatter and carry `availability: 'absent'`. Cluster callbacks receive the calculated group and its count. For shared tooltips, `sharedFormatter` continues to receive the complete set of items in the owning view.
